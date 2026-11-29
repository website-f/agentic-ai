-- Integrity checks (Fauzan, 28 Nov 2026, recheck "Prima recheck: missed workflows and ways to cheat", decision card
-- "All three batches"): one record table for the checks that stop the common ways to fool Prima. Bank result files
-- matched with the approved pay, the HR Director's "real person" check before a first salary, the proof-of-life
-- headcount sample, client slip callbacks by the company manager, clock photo spot checks, the office code for the day,
-- money posts that wait for a second of the CoS, DCoS or CEO, exit clearance, overpayment recovery, client price
-- revisions and the 90-day Prima access review.
-- Separate reviewed module; never run implicitly during startup. NOT registered in db/release-manifest.json: it goes on
-- the after-merge run list and is installed with infra/run-db-migration.sh (staging first). Nothing is deleted.
-- Walls: the company wall of 001_init.sql (own companies, or a group role). Inside the wall the service decides who
-- records what. Kind, company, id and person never change; history is append-only. Full bank account numbers are never
-- kept here (bank result lines keep the last 4 digits only).
BEGIN;
CREATE TABLE IF NOT EXISTS prima.integrity_recs (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (data->>'kind' IN ('bank_result','first_pay','headcount','callback','face_spot','place_code','post_ask','exit','overpay','price_rev','access_review')),
  CHECK (jsonb_typeof(data->'history') = 'array'),
  -- One office code per company per day, one headcount sample per company per quarter.
  CHECK ((data->>'kind' <> 'place_code') OR id = 'ipc-' || company_id || '-' || (data->>'day')),
  CHECK ((data->>'kind' <> 'headcount') OR id = 'ihc-' || company_id || '-' || (data->>'quarter'))
);
CREATE INDEX IF NOT EXISTS integrity_recs_company_idx ON prima.integrity_recs (company_id);
CREATE INDEX IF NOT EXISTS integrity_recs_kind_idx ON prima.integrity_recs ((data->>'kind'));
ALTER TABLE prima.integrity_recs ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.integrity_recs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.integrity_recs;
CREATE POLICY company_wall ON prima.integrity_recs
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));

CREATE OR REPLACE FUNCTION prima.integrity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Integrity check records are never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'kind' IS DISTINCT FROM OLD.data->'kind' OR NEW.data->'personId' IS DISTINCT FROM OLD.data->'personId'
     OR NEW.data->'createdById' IS DISTINCT FROM OLD.data->'createdById' OR NEW.data->'createdAt' IS DISTINCT FROM OLD.data->'createdAt' THEN
    RAISE EXCEPTION 'Integrity check record identity is immutable' USING ERRCODE = '23514';
  END IF;
  -- Every change adds one line to the history; earlier lines never change.
  IF jsonb_array_length(NEW.data->'history') <= jsonb_array_length(OLD.data->'history')
     OR (NEW.data->'history') - (jsonb_array_length(NEW.data->'history') - 1) IS DISTINCT FROM OLD.data->'history' THEN
    RAISE EXCEPTION 'Integrity check history is append-only' USING ERRCODE = '23514';
  END IF;
  -- A decided money-post ask stays decided.
  IF OLD.data->>'kind' = 'post_ask' AND OLD.data->>'status' <> 'waiting' THEN
    RAISE EXCEPTION 'A decided post change ask cannot change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS integrity_guard ON prima.integrity_recs;
CREATE TRIGGER integrity_guard BEFORE UPDATE OR DELETE ON prima.integrity_recs FOR EACH ROW EXECUTE FUNCTION prima.integrity_guard();

GRANT SELECT, INSERT, UPDATE ON prima.integrity_recs TO prima_app;
REVOKE DELETE, TRUNCATE ON prima.integrity_recs FROM prima_app;
COMMIT;

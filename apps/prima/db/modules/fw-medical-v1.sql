-- RM200 yearly medical ledger for each foreign worker (HR Leave / Medical / Billing addendum v3.0, 23 Oct 2026; Fauzan,
-- 3 Dec 2026, decision card "Yes, build all six", fix 6; rule FW-MEDICAL). Receipts only, never a cash allowance.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies, trigger and grants.
-- One row per clinic visit: date, clinic, receipt total and the receipt's document ids; no diagnosis is kept. The
-- application decides who records (FWM, the OM, the company office) and who decides (FWM or HR, never the recorder);
-- the database keeps the row inside the company wall, keeps its identity and amount fixed, lets a decision be made
-- once, never above the receipt, and allows no DELETE.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.fw_medical_claims (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT fw_medical_claims_id_matches CHECK (data->>'id' = id),
  CONSTRAINT fw_medical_claims_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT fw_medical_claims_status_known CHECK (data->>'status' IN ('waiting','approved','refused')),
  CONSTRAINT fw_medical_claims_amount CHECK ((data->>'amount')::numeric > 0),
  CONSTRAINT fw_medical_claims_receipt CHECK (jsonb_typeof(data->'receiptDocIds') = 'array' AND jsonb_array_length(data->'receiptDocIds') >= 1),
  CONSTRAINT fw_medical_claims_covered CHECK (
    data->>'status' <> 'approved' OR (
      (data->>'covered')::numeric >= 0 AND (data->>'covered')::numeric <= (data->>'amount')::numeric
      AND data->>'decidedById' IS DISTINCT FROM data->>'recordedById'))
);
CREATE INDEX IF NOT EXISTS fw_medical_claims_company_idx ON prima.fw_medical_claims (company_id);
CREATE INDEX IF NOT EXISTS fw_medical_claims_person_idx ON prima.fw_medical_claims ((data->>'personId'));
ALTER TABLE prima.fw_medical_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.fw_medical_claims FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.fw_medical_claims;
CREATE POLICY company_wall ON prima.fw_medical_claims
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));

CREATE OR REPLACE FUNCTION prima.fw_medical_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Medical ledger lines are never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'personId' IS DISTINCT FROM OLD.data->'personId' OR NEW.data->'amount' IS DISTINCT FROM OLD.data->'amount'
     OR NEW.data->'visitOn' IS DISTINCT FROM OLD.data->'visitOn' OR NEW.data->'receiptDocIds' IS DISTINCT FROM OLD.data->'receiptDocIds'
     OR NEW.data->'recordedById' IS DISTINCT FROM OLD.data->'recordedById' THEN
    RAISE EXCEPTION 'A clinic visit on the medical ledger cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' <> 'waiting' THEN
    RAISE EXCEPTION 'This clinic visit is already decided' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fw_medical_guard ON prima.fw_medical_claims;
CREATE TRIGGER fw_medical_guard BEFORE UPDATE OR DELETE ON prima.fw_medical_claims FOR EACH ROW EXECUTE FUNCTION prima.fw_medical_guard();

REVOKE ALL ON prima.fw_medical_claims FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.fw_medical_claims TO prima_app;

COMMIT;

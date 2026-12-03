-- Receipt genuineness checks (Agentic Office P174, 3 Dec 2026; go-live checklist item 17, workflow W15). Runs after the
-- base schema; listed in db/office-pending.json. One mark per receipt file kept in the wallet or attached to a staff
-- claim: the file fingerprint, a picture fingerprint that survives resizing, signs of editing, the camera date, the LHDN
-- e-invoice QR link and the figures read off the photo (packages/core/src/receipt-marks.ts).
-- Written once by the app, never changed or deleted. Walls: the company wall of 001_init.sql (own companies, or a group
-- role), so a company head sees their own company's marks and HR, the COO and ACT see the group's. A mark holds no
-- picture, only fingerprints and the few figures read.
BEGIN;
CREATE TABLE IF NOT EXISTS prima.receipt_marks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (id = 'rm-' || (data->>'docId')),
  CHECK (coalesce(data->>'picture', '') ~ '^([0-9a-f]{16})?$'),
  CHECK (jsonb_typeof(data->'edits') = 'array')
);
CREATE INDEX IF NOT EXISTS receipt_marks_company_idx ON prima.receipt_marks (company_id);
CREATE INDEX IF NOT EXISTS receipt_marks_person_idx ON prima.receipt_marks ((data->>'personId'));
ALTER TABLE prima.receipt_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.receipt_marks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.receipt_marks;
CREATE POLICY company_wall ON prima.receipt_marks
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));

CREATE OR REPLACE FUNCTION prima.receipt_marks_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  RAISE EXCEPTION 'Receipt marks are written once and never changed or deleted' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS receipt_marks_guard ON prima.receipt_marks;
CREATE TRIGGER receipt_marks_guard BEFORE UPDATE OR DELETE ON prima.receipt_marks FOR EACH ROW EXECUTE FUNCTION prima.receipt_marks_guard();

GRANT SELECT, INSERT ON prima.receipt_marks TO prima_app;
REVOKE UPDATE, DELETE, TRUNCATE ON prima.receipt_marks FROM prima_app;
COMMIT;

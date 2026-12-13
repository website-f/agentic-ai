-- Ask a colleague on a record (plan "Adding the 11 Slack and Salesforce ideas", idea 8; Fauzan 12 Dec 2026, D6:
-- "install record-notes-v1 after the other ideas merge").
-- Separate reviewed module; never run implicitly during startup. NOT on db/release-manifest.json: run with
-- infra/run-db-migration.sh, staging first, only with Fauzan's go-ahead. It needs only the base schema.
--
-- One row per note on a client, case, site or sales lead. The note's words never change: the app updates only the
-- list of mentioned people who have opened it (seenBy). Nothing is deleted; a correction is a new note.
BEGIN;
CREATE TABLE prima.record_notes (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (data->>'companyId' = company_id),
  CHECK (data->>'kind' IN ('client', 'case', 'site', 'lead')),
  CHECK (length(data->>'text') BETWEEN 1 AND 2000),
  CHECK (jsonb_typeof(data->'mentions') = 'array' AND jsonb_array_length(data->'mentions') <= 3),
  CHECK (jsonb_typeof(data->'seenBy') = 'array')
);
CREATE INDEX record_notes_company_idx ON prima.record_notes (company_id);
CREATE INDEX record_notes_record_idx ON prima.record_notes ((data->>'recordId'));
ALTER TABLE prima.record_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.record_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY company_wall ON prima.record_notes
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
-- The words cannot be changed: only seenBy may differ on an update.
CREATE FUNCTION prima.record_notes_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.data - 'seenBy') IS DISTINCT FROM (OLD.data - 'seenBy') OR NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'A note is never changed; add a new note instead.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_notes_fixed BEFORE UPDATE ON prima.record_notes FOR EACH ROW EXECUTE FUNCTION prima.record_notes_fixed();
-- No DELETE.
GRANT SELECT, INSERT, UPDATE ON prima.record_notes TO prima_app;
COMMIT;

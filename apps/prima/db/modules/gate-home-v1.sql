-- Gate records at Prima Home sites (docs/prima-home/03-gate-record-changes.md; Master Plan V3 Part 4.1 and 4.8 items 3
-- to 8; DEC-035, DEC-036, DEC-041; rule PRIMAHOME-GATE; packages/core/src/service.ts "Prima Home gate records").
--   prima.gate_refusals       a visitor turned away at the gate, never a gate entry: write-once, except that the OM
--                             marks an ID mismatch seen once; no delete before 2 years, as gate entries;
--   prima.gate_inside_checks  the patrol's check of the still-inside list: write-once, never deleted. The gate entry
--                             keeps outAt empty: nobody saw the visitor leave;
--   prima.gate_site_settings  a site's Prima Home gate settings (04): no-ID rule, main gate device, walk-in wait, rider
--                             time, cut-off hour, no-answer rule, the office's call-back list; set by the OM, each
--                             change kept in its history;
--   prima.gate_checks         the OM's daily gate check and weekly spot check (04, W2.18, B34, B41): write-once;
--   prima.guard_duress_pins   a guard's duress PIN (06, B40): only its hash, set by the guard with their own PIN; one row
--                             per guard, changed only by the guard, never deleted;
--   prima.gate_keep_settings  a site's own gate keep period inside SITE-GATE's 2 to 7 years, set by the PDPA officer or
--                             the Chief of Staff with a reason; each change kept in its history. Records already saved
--                             keep their keepUntil.
-- Gate entries (prima.gate_entries) keep the write-once lock of site-log-lock-v1, which this module replaces with the
-- same rules plus two: a Prima Home part (home) is written at entry and only its peopleCountOut and goodsOut are
-- added, each once; and the
-- flag list only grows, by PEOPLE_COUNT_DIFFERS or OVERSTAY. Two indexes serve the still-inside list and the daily
-- gate check.
-- Walls: each company's rows only (prima.visible_companies), as gate entries.
-- Needs db/modules/site-log-lock-v1.sql first. Optional module, preparation only. Apply in a separately authorized
-- migration window with infra/run-db-migration.sh (or the staging catch-up job). NOT yet registered in
-- db/release-manifest.json. Repeat-safe.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('prima.gate_entry_lock()') IS NULL THEN
    RAISE EXCEPTION 'Apply db/modules/site-log-lock-v1.sql before gate-home-v1';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS prima.gate_refusals (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_refusals_id_matches CHECK (data->>'id' = id),
  CONSTRAINT gate_refusals_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_refusals_reason_known CHECK (data->>'reason' IN ('household_no', 'no_answer_estate_rule', 'no_id', 'id_face_mismatch', 'id_name_mismatch', 'pass_expired', 'pass_cancelled', 'pass_used_up', 'watch_list', 'other'))
);
CREATE INDEX IF NOT EXISTS gate_refusals_company ON prima.gate_refusals (company_id);
CREATE INDEX IF NOT EXISTS gate_refusals_site ON prima.gate_refusals ((data->>'siteId'));

CREATE TABLE IF NOT EXISTS prima.gate_inside_checks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_inside_checks_id_matches CHECK (data->>'id' = id),
  CONSTRAINT gate_inside_checks_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_inside_checks_outcome_known CHECK (data->>'outcome' IN ('left_unseen', 'staying', 'not_found', 'unknown'))
);
CREATE INDEX IF NOT EXISTS gate_inside_checks_company ON prima.gate_inside_checks (company_id);
CREATE INDEX IF NOT EXISTS gate_inside_checks_entry ON prima.gate_inside_checks ((data->>'gateEntryId'));

CREATE TABLE IF NOT EXISTS prima.gate_keep_settings (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_keep_settings_id_matches CHECK (data->>'id' = id AND id = 'gks-' || (data->>'siteId')),
  CONSTRAINT gate_keep_settings_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_keep_settings_years CHECK ((data->>'keepYears')::int BETWEEN 2 AND 7)
);

CREATE TABLE IF NOT EXISTS prima.gate_site_settings (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_site_settings_id_matches CHECK (data->>'id' = id AND id = 'gss-' || (data->>'siteId')),
  CONSTRAINT gate_site_settings_company_matches CHECK (data->>'companyId' = company_id)
);

CREATE TABLE IF NOT EXISTS prima.guard_duress_pins (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT guard_duress_pins_id_matches CHECK (data->>'id' = id AND id = 'gdp-' || (data->>'personId')),
  CONSTRAINT guard_duress_pins_company_matches CHECK (data->>'companyId' = company_id)
);

CREATE TABLE IF NOT EXISTS prima.gate_checks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT gate_checks_id_matches CHECK (data->>'id' = id),
  CONSTRAINT gate_checks_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT gate_checks_kind_known CHECK (data->>'kind' IN ('day', 'spot'))
);
CREATE INDEX IF NOT EXISTS gate_checks_company ON prima.gate_checks (company_id);

-- Still inside at a site: the company column is the index key (a plain comparison the wall lets the planner use) and
-- the partial predicate keeps only entries with no exit.
CREATE INDEX IF NOT EXISTS gate_entries_inside ON prima.gate_entries (company_id, (data->>'siteId')) WHERE data->'outAt' = 'null'::jsonb;
-- The daily gate check (W2.18): a site's entries by the time the server received them.
CREATE INDEX IF NOT EXISTS gate_entries_site_received ON prima.gate_entries (company_id, (data->>'siteId'), (data->>'receivedAt'));

CREATE OR REPLACE FUNCTION prima.gate_refusal_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.data->>'deviceAt') IS NULL OR (OLD.data->>'deviceAt')::timestamptz > now() - interval '2 years' THEN
      RAISE EXCEPTION 'A refused-entry record is kept at least 2 years and cannot be deleted before then' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'A refused-entry record keeps its identity' USING ERRCODE = '23514';
  END IF;
  IF (NEW.data - 'omSeenAt' - 'omSeenBy') IS DISTINCT FROM (OLD.data - 'omSeenAt' - 'omSeenBy') THEN
    RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
  END IF;
  IF (NEW.data->'omSeenAt' IS DISTINCT FROM OLD.data->'omSeenAt' OR NEW.data->'omSeenBy' IS DISTINCT FROM OLD.data->'omSeenBy')
     AND coalesce(OLD.data->'omSeenAt', 'null'::jsonb) <> 'null'::jsonb THEN
    RAISE EXCEPTION 'The OM marks a refused entry seen once' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gate_refusal_lock ON prima.gate_refusals;
CREATE TRIGGER gate_refusal_lock BEFORE UPDATE OR DELETE ON prima.gate_refusals
  FOR EACH ROW EXECUTE FUNCTION prima.gate_refusal_lock();

CREATE OR REPLACE FUNCTION prima.gate_inside_check_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  RAISE EXCEPTION 'A still-inside check is written once and kept' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS gate_inside_check_lock ON prima.gate_inside_checks;
CREATE TRIGGER gate_inside_check_lock BEFORE UPDATE OR DELETE ON prima.gate_inside_checks
  FOR EACH ROW EXECUTE FUNCTION prima.gate_inside_check_lock();

CREATE OR REPLACE FUNCTION prima.gate_keep_setting_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A site keep period is changed, never deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId' THEN
    RAISE EXCEPTION 'A site keep period keeps its site' USING ERRCODE = '23514';
  END IF;
  IF jsonb_array_length(NEW.data->'history') <> jsonb_array_length(OLD.data->'history') + 1
     OR (NEW.data->'history') - (jsonb_array_length(NEW.data->'history') - 1) IS DISTINCT FROM OLD.data->'history' THEN
    RAISE EXCEPTION 'Each change of a keep period is added to its history; the history is never changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gate_keep_setting_lock ON prima.gate_keep_settings;
CREATE TRIGGER gate_keep_setting_lock BEFORE UPDATE OR DELETE ON prima.gate_keep_settings
  FOR EACH ROW EXECUTE FUNCTION prima.gate_keep_setting_lock();

CREATE OR REPLACE FUNCTION prima.gate_site_settings_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gate settings are changed, never deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId' THEN
    RAISE EXCEPTION 'Gate settings keep their site' USING ERRCODE = '23514';
  END IF;
  IF jsonb_array_length(NEW.data->'history') <> jsonb_array_length(OLD.data->'history') + 1
     OR (NEW.data->'history') - (jsonb_array_length(NEW.data->'history') - 1) IS DISTINCT FROM OLD.data->'history' THEN
    RAISE EXCEPTION 'Each change of the gate settings is added to its history; the history is never changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gate_site_settings_lock ON prima.gate_site_settings;
CREATE TRIGGER gate_site_settings_lock BEFORE UPDATE OR DELETE ON prima.gate_site_settings
  FOR EACH ROW EXECUTE FUNCTION prima.gate_site_settings_lock();

CREATE OR REPLACE FUNCTION prima.gate_check_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  RAISE EXCEPTION 'A gate check is written once and kept' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS gate_check_lock ON prima.gate_checks;
CREATE TRIGGER gate_check_lock BEFORE UPDATE OR DELETE ON prima.gate_checks
  FOR EACH ROW EXECUTE FUNCTION prima.gate_check_lock();

-- Gate entries: site-log-lock-v1's rules, plus the Prima Home part and growing flags.
CREATE OR REPLACE FUNCTION prima.gate_entry_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE added jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.data->>'inAt') IS NULL OR (OLD.data->>'inAt')::timestamptz > now() - interval '2 years' THEN
      RAISE EXCEPTION 'A gate record is kept at least 2 years and cannot be deleted before then' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'A gate record keeps its identity' USING ERRCODE = '23514';
  END IF;
  IF (NEW.data - 'outAt' - 'outBy' - 'inhouse' - 'home' - 'flags') IS DISTINCT FROM (OLD.data - 'outAt' - 'outBy' - 'inhouse' - 'home' - 'flags') THEN
    RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
  END IF;
  -- The Prima Home part: written at entry; only peopleCountOut is added, once.
  IF coalesce(OLD.data->'home', 'null'::jsonb) = 'null'::jsonb THEN
    IF coalesce(NEW.data->'home', 'null'::jsonb) <> 'null'::jsonb THEN
      RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
    END IF;
  ELSIF (NEW.data->'home') - 'peopleCountOut' - 'goodsOut' IS DISTINCT FROM (OLD.data->'home') - 'peopleCountOut' - 'goodsOut'
     OR (NEW.data->'home'->'peopleCountOut' IS DISTINCT FROM OLD.data->'home'->'peopleCountOut'
         AND coalesce(OLD.data->'home'->'peopleCountOut', 'null'::jsonb) <> 'null'::jsonb)
     OR (NEW.data->'home'->'goodsOut' IS DISTINCT FROM OLD.data->'home'->'goodsOut'
         AND coalesce(OLD.data->'home'->'goodsOut', 'null'::jsonb) <> 'null'::jsonb) THEN
    RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
  END IF;
  -- Flags only grow, and only by a count on the way out or a stay past the time allowed.
  IF NEW.data->'flags' IS DISTINCT FROM OLD.data->'flags' THEN
    IF jsonb_typeof(NEW.data->'flags') <> 'array' OR NOT ((NEW.data->'flags') @> (OLD.data->'flags')) THEN
      RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(jsonb_agg(f), '[]'::jsonb) INTO added FROM jsonb_array_elements(NEW.data->'flags') f WHERE NOT ((OLD.data->'flags') @> jsonb_build_array(f));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(added) a WHERE a NOT IN ('PEOPLE_COUNT_DIFFERS', 'OVERSTAY')) THEN
      RAISE EXCEPTION 'What was written at the gate is never changed' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF (NEW.data->'outAt' IS DISTINCT FROM OLD.data->'outAt' OR NEW.data->'outBy' IS DISTINCT FROM OLD.data->'outBy')
     AND coalesce(OLD.data->'outAt', 'null'::jsonb) <> 'null'::jsonb THEN
    RAISE EXCEPTION 'The exit of a gate record is written once' USING ERRCODE = '23514';
  END IF;
  IF NEW.data->'inhouse' IS DISTINCT FROM OLD.data->'inhouse' AND OLD.data->'inhouse'->>'status' = 'delivered' THEN
    RAISE EXCEPTION 'The in-house delivery note is written once' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gate_refusals', 'gate_inside_checks', 'gate_keep_settings', 'gate_site_settings', 'gate_checks', 'guard_duress_pins'] LOOP
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON prima.%I', t || '_wall', t);
    EXECUTE format('CREATE POLICY %I ON prima.%I USING (company_id = ANY (prima.visible_companies())) WITH CHECK (company_id = ANY (prima.visible_companies()))', t || '_wall', t);
    EXECUTE format('REVOKE ALL ON prima.%I FROM prima_app', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON prima.%I TO prima_app', t);
  END LOOP;
END $$;

COMMIT;

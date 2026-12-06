-- The signed link to Prima Home (Fauzan, 4 Dec 2026 "We prepare md files of instruction to prima secure project
-- folder"; 5 Dec 2026 "Go"; docs/prima-home/01-link-contract.md; rule PRIMAHOME-LINK;
-- packages/core/src/primahome-link.ts).
--   prima.primahome_inbox       one row per message received from Prima Home (id = messageId), write-once except its
--                               status, reason, appliedAt and the held-list close;
--   prima.primahome_outbox      one row per message to Prima Home (id = messageId, kept on every resend), written in
--                               the same transaction as the record that caused it; its envelope never changes except
--                               sentAt and keyId at each send;
--   prima.primahome_link_state  the link's last word each way and the last daily comparison, one row per company;
--   prima.primahome_sites       a site tied to one Prima Home estate for a dated period (docs/prima-home/02): the OM
--                               asks, the company manager decides, the OM switches the device screens, the OM or the
--                               company manager ends it; a row keeps its site, estate, company and request;
--   prima.primahome_nonces      the nonces each key used in the last 10 minutes, read and written only by
--                               prima.primahome_claim_nonce.
--   prima.home_parcel_events    the parcel desk at a Prima Home site (docs/prima-home/05): one row per thing the guard
--                               did with a parcel, write-once, with the guard's details kept here only; deleted only
--                               by the clean-up job after its keep date (rule HOME-PARCEL, 12 months).
--   prima.home_panics           a resident's panic at a Prima Home site (docs/prima-home/06): the urgent message, the
--                               P1 case, the CMS alarm when CMS is on, the five times and every step; never deleted, and
--                               a step once added is never taken away.
--   prima.home_device_seen      when each Prima Home site device was last heard from (06 line-down, 07 device.status).
--   prima.home_figures          each approval of a day's or month's service figures by the OM (docs/prima-home/07),
--                               written once; a correction is a new row with a higher revision.
--   prima.home_reports          the monthly security report per site (07): a draft until the OM checks it, then fixed.
--   prima.home_estate_events    the guard's steps for Prima Home's estate life (link additions 15 to 22: facility
--                               check-in, courier returns, food at the lobby, fire roll call, parked cars, lost and
--                               found) and residents' thanks to the guard on duty; write-once, deleted only by the
--                               clean-up job after its keep date (rule HOME-ESTATE, 12 months; a thanks has none).
--                               Build 4 (additions 25 to 29) adds the guard's task steps, children stopped at the gate
--                               and the guard's face checks to the same table.
--   prima.cms_clips             each camera clip a CMS operator exported for Prima Home, or each "no clip" answer to
--                               Prima Home's request (docs/prima-home/11): what it is for, who exported it and why,
--                               its size and SHA-256, and where it stands (arriving, sent, stored, none, refused). Its
--                               site, estate, company, references and hash never change; the record (not the video)
--                               is deleted only by the clean-up job after its keep date (rule CLIP-KEEP, 6 months).
--   prima.cms_clip_parts        the clip's bytes in parts while Prima Secure relays them: emptied once Prima Home says
--                               it stored the clip (or the clip was refused), deleted by the clean-up job once empty or
--                               past CMS-CLIPS relayDays (14 days). A part's bytes are never changed, only emptied.
-- Walls: a company's rows are seen and written only by sign-ins whose companies include it (prima.visible_companies):
-- the link's system sign-in (u-primahome-link) through the company lines IT gives it for the sites tied to Prima Home,
-- and the OM through their own lines. IT (wall link_watch: the IT Manager, Lead and Executives) watches every company's
-- link and acts on its held list. The app deletes nothing; only the clean-up job removes rows past their keep date.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT yet registered in
-- db/release-manifest.json. Repeat-safe: a second run keeps every row and only replaces this module's own objects.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.primahome_inbox (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT primahome_inbox_id_matches CHECK (data->>'id' = id),
  CONSTRAINT primahome_inbox_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT primahome_inbox_id_shape CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  CONSTRAINT primahome_inbox_status_known CHECK (data->>'status' IN ('saved', 'stale', 'held'))
);
CREATE INDEX IF NOT EXISTS primahome_inbox_company ON prima.primahome_inbox (company_id);
CREATE INDEX IF NOT EXISTS primahome_inbox_subject ON prima.primahome_inbox ((data->>'subjectId'));
CREATE INDEX IF NOT EXISTS primahome_inbox_site ON prima.primahome_inbox ((data->>'siteId'));

CREATE TABLE IF NOT EXISTS prima.primahome_outbox (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT primahome_outbox_id_matches CHECK (data->>'id' = id),
  CONSTRAINT primahome_outbox_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT primahome_outbox_envelope_matches CHECK (data->'envelope'->>'messageId' = id AND data->'envelope'->>'companyId' = company_id),
  CONSTRAINT primahome_outbox_id_shape CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
);
CREATE INDEX IF NOT EXISTS primahome_outbox_company ON prima.primahome_outbox (company_id);
CREATE INDEX IF NOT EXISTS primahome_outbox_subject ON prima.primahome_outbox ((data->>'subjectId'));
CREATE INDEX IF NOT EXISTS primahome_outbox_unsent ON prima.primahome_outbox (company_id) WHERE data->'sentAt' = 'null'::jsonb;

CREATE TABLE IF NOT EXISTS prima.primahome_link_state (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT primahome_link_state_id_matches CHECK (data->>'id' = id AND id = 'ph-' || company_id),
  CONSTRAINT primahome_link_state_company_matches CHECK (data->>'companyId' = company_id)
);

CREATE TABLE IF NOT EXISTS prima.primahome_sites (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT primahome_sites_id_matches CHECK (data->>'id' = id),
  CONSTRAINT primahome_sites_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT primahome_sites_id_shape CHECK (id ~ '^phs-[2-9A-HJKMNP-Z]{8}$'),
  CONSTRAINT primahome_sites_status_known CHECK (data->>'status' IN ('requested', 'refused', 'active', 'ended'))
);
CREATE INDEX IF NOT EXISTS primahome_sites_company ON prima.primahome_sites (company_id);
CREATE INDEX IF NOT EXISTS primahome_sites_site ON prima.primahome_sites ((data->>'siteId'));
-- One open tie per site and one per estate (an ended tie with a last day still to come is checked by the service).
CREATE UNIQUE INDEX IF NOT EXISTS primahome_sites_one_open_site ON prima.primahome_sites ((data->>'siteId')) WHERE data->>'status' IN ('requested', 'active');
CREATE UNIQUE INDEX IF NOT EXISTS primahome_sites_one_open_estate ON prima.primahome_sites ((data->>'estateId')) WHERE data->>'status' IN ('requested', 'active');

CREATE OR REPLACE FUNCTION prima.primahome_sites_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Prima Home ties are never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId'
     OR NEW.data->'estateId' IS DISTINCT FROM OLD.data->'estateId'
     OR NEW.data->'from' IS DISTINCT FROM OLD.data->'from'
     OR NEW.data->'requestedById' IS DISTINCT FROM OLD.data->'requestedById'
     OR NEW.data->'requestedAt' IS DISTINCT FROM OLD.data->'requestedAt'
     OR NEW.data->'reason' IS DISTINCT FROM OLD.data->'reason' THEN
    RAISE EXCEPTION 'A Prima Home tie keeps its site, estate, start and request; ask again for a change' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'refused' AND NEW.data IS DISTINCT FROM OLD.data THEN
    RAISE EXCEPTION 'A refused tie stays refused' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'ended' AND ((NEW.data - 'keyScopeRemovedAt' - 'keyScopeRemovedBy') IS DISTINCT FROM (OLD.data - 'keyScopeRemovedAt' - 'keyScopeRemovedBy')) THEN
    RAISE EXCEPTION 'An ended tie stays ended' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'active' AND NEW.data->>'status' NOT IN ('active', 'ended') THEN
    RAISE EXCEPTION 'An approved tie only ends' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'requested' AND NEW.data->>'status' NOT IN ('requested', 'active', 'refused') THEN
    RAISE EXCEPTION 'A request is approved or refused' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS primahome_sites_guard ON prima.primahome_sites;
CREATE TRIGGER primahome_sites_guard BEFORE UPDATE OR DELETE ON prima.primahome_sites
  FOR EACH ROW EXECUTE FUNCTION prima.primahome_sites_guard();

CREATE TABLE IF NOT EXISTS prima.home_parcel_events (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_parcel_events_id_matches CHECK (data->>'id' = id),
  CONSTRAINT home_parcel_events_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT home_parcel_events_kind_known CHECK (data->>'event' IN ('received', 'collected', 'exception', 'correction', 'shift_count', 'returned', 'refused_rule', 'locked'))
);
CREATE INDEX IF NOT EXISTS home_parcel_events_site ON prima.home_parcel_events (company_id, (data->>'siteId'));

CREATE OR REPLACE FUNCTION prima.home_parcel_events_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.data->>'keepUntil')::date >= current_date THEN
      RAISE EXCEPTION 'A parcel record is kept until its keep date' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A parcel record is written once; a correction is a new record' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS home_parcel_events_guard ON prima.home_parcel_events;
CREATE TRIGGER home_parcel_events_guard BEFORE UPDATE OR DELETE ON prima.home_parcel_events
  FOR EACH ROW EXECUTE FUNCTION prima.home_parcel_events_guard();

CREATE TABLE IF NOT EXISTS prima.home_panics (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_panics_id_matches CHECK (data->>'id' = id),
  CONSTRAINT home_panics_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT home_panics_status_known CHECK (data->>'status' IN ('ringing', 'taken', 'resolved', 'checked', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS home_panics_site ON prima.home_panics (company_id, (data->>'siteId'));

CREATE OR REPLACE FUNCTION prima.home_panics_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A panic record is never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'panicId' IS DISTINCT FROM OLD.data->'panicId'
     OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId'
     OR NEW.data->'unitLabel' IS DISTINCT FROM OLD.data->'unitLabel'
     OR NEW.data->'pressedAt' IS DISTINCT FROM OLD.data->'pressedAt'
     OR NEW.data->'times'->'received' IS DISTINCT FROM OLD.data->'times'->'received'
     OR jsonb_array_length(NEW.data->'steps') < jsonb_array_length(OLD.data->'steps')
     OR (NEW.data->'steps') -> (jsonb_array_length(OLD.data->'steps') - 1) IS DISTINCT FROM (OLD.data->'steps') -> (jsonb_array_length(OLD.data->'steps') - 1) THEN
    RAISE EXCEPTION 'A panic keeps its unit, times and steps; steps are only added' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS home_panics_guard ON prima.home_panics;
CREATE TRIGGER home_panics_guard BEFORE UPDATE OR DELETE ON prima.home_panics
  FOR EACH ROW EXECUTE FUNCTION prima.home_panics_guard();

CREATE TABLE IF NOT EXISTS prima.home_device_seen (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_device_seen_id_matches CHECK (data->>'id' = id AND id = 'hds-' || (data->>'siteId')),
  CONSTRAINT home_device_seen_company_matches CHECK (data->>'companyId' = company_id)
);

-- 07: each approval of a day's or month's figures, written once (a correction is a new row with a higher revision).
CREATE TABLE IF NOT EXISTS prima.home_figures (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_figures_id_matches CHECK (data->>'id' = id),
  CONSTRAINT home_figures_company_matches CHECK (data->>'companyId' = company_id)
);
CREATE INDEX IF NOT EXISTS home_figures_site ON prima.home_figures (company_id, (data->>'siteId'));

CREATE OR REPLACE FUNCTION prima.home_figures_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Approved figures are never deleted' USING ERRCODE = '23514'; END IF;
  RAISE EXCEPTION 'Approved figures are written once; a correction is a new approval' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS home_figures_guard ON prima.home_figures;
CREATE TRIGGER home_figures_guard BEFORE UPDATE OR DELETE ON prima.home_figures
  FOR EACH ROW EXECUTE FUNCTION prima.home_figures_guard();

-- 07: the monthly security report per site; a draft until the OM checks it, then fixed.
CREATE TABLE IF NOT EXISTS prima.home_reports (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_reports_id_matches CHECK (data->>'id' = id AND id = 'hmr-' || (data->>'siteId') || '-' || (data->>'month')),
  CONSTRAINT home_reports_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT home_reports_status_known CHECK (data->>'status' IN ('draft', 'sent'))
);

CREATE OR REPLACE FUNCTION prima.home_reports_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A monthly report is never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId' OR NEW.data->'month' IS DISTINCT FROM OLD.data->'month' THEN
    RAISE EXCEPTION 'A monthly report keeps its site and month' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'sent' THEN RAISE EXCEPTION 'A sent monthly report never changes' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS home_reports_guard ON prima.home_reports;
CREATE TRIGGER home_reports_guard BEFORE UPDATE OR DELETE ON prima.home_reports
  FOR EACH ROW EXECUTE FUNCTION prima.home_reports_guard();

-- Link additions 15 to 22: the guard's estate steps and residents' thanks; written once.
CREATE TABLE IF NOT EXISTS prima.home_estate_events (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT home_estate_events_id_matches CHECK (data->>'id' = id),
  CONSTRAINT home_estate_events_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT home_estate_events_op_known CHECK (data->>'op' IN ('booking_checkin', 'return_dropped', 'return_collected', 'lobby_food', 'rollcall_start', 'rollcall_mark', 'parking_offence', 'lost_item', 'thanks', 'task_step', 'child_stop', 'face_check'))
);
CREATE INDEX IF NOT EXISTS home_estate_events_site ON prima.home_estate_events (company_id, (data->>'siteId'));

CREATE OR REPLACE FUNCTION prima.home_estate_events_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.data->>'keepUntil' IS NULL OR (OLD.data->>'keepUntil')::date >= current_date THEN
      RAISE EXCEPTION 'An estate record is kept until its keep date' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'An estate record is written once' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS home_estate_events_guard ON prima.home_estate_events;
CREATE TRIGGER home_estate_events_guard BEFORE UPDATE OR DELETE ON prima.home_estate_events
  FOR EACH ROW EXECUTE FUNCTION prima.home_estate_events_guard();

-- Piece 11: camera clips CMS exports for Prima Home, and their bytes while relayed.
CREATE TABLE IF NOT EXISTS prima.cms_clips (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT cms_clips_id_matches CHECK (data->>'id' = id),
  CONSTRAINT cms_clips_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT cms_clips_status_known CHECK (data->>'status' IN ('arriving', 'sent', 'stored', 'none', 'refused'))
);
CREATE INDEX IF NOT EXISTS cms_clips_site ON prima.cms_clips (company_id, (data->>'siteId'));

CREATE OR REPLACE FUNCTION prima.cms_clips_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.data->>'keepUntil')::date >= current_date THEN
      RAISE EXCEPTION 'A clip record is kept until its keep date' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR (NEW.data - 'status' - 'sentAt' - 'storedAt' - 'bytesGoneAt' - 'homeKeepUntil' - 'refusedReason')
        IS DISTINCT FROM (OLD.data - 'status' - 'sentAt' - 'storedAt' - 'bytesGoneAt' - 'homeKeepUntil' - 'refusedReason') THEN
    RAISE EXCEPTION 'A clip record keeps what it is for, who exported it and its hash' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cms_clips_guard ON prima.cms_clips;
CREATE TRIGGER cms_clips_guard BEFORE UPDATE OR DELETE ON prima.cms_clips
  FOR EACH ROW EXECUTE FUNCTION prima.cms_clips_guard();

CREATE TABLE IF NOT EXISTS prima.cms_clip_parts (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT cms_clip_parts_id_matches CHECK (data->>'id' = id),
  CONSTRAINT cms_clip_parts_company_matches CHECK (data->>'companyId' = company_id)
);
CREATE INDEX IF NOT EXISTS cms_clip_parts_clip ON prima.cms_clip_parts (company_id, (data->>'clipId'));

CREATE OR REPLACE FUNCTION prima.cms_clip_parts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR (NEW.data - 'data') IS DISTINCT FROM (OLD.data - 'data')
     OR (NEW.data->>'data' IS DISTINCT FROM OLD.data->>'data' AND NEW.data->>'data' <> '') THEN
    RAISE EXCEPTION 'A clip part is only ever emptied' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cms_clip_parts_guard ON prima.cms_clip_parts;
CREATE TRIGGER cms_clip_parts_guard BEFORE UPDATE OR DELETE ON prima.cms_clip_parts
  FOR EACH ROW EXECUTE FUNCTION prima.cms_clip_parts_guard();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['primahome_inbox', 'primahome_outbox', 'primahome_link_state', 'primahome_sites', 'home_parcel_events', 'home_panics', 'home_device_seen', 'home_figures', 'home_reports', 'home_estate_events', 'cms_clips', 'cms_clip_parts'] LOOP
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON prima.%I', t || '_wall', t);
    EXECUTE format('CREATE POLICY %I ON prima.%I USING (company_id = ANY (prima.visible_companies()) OR prima.has_wall(''link_watch'')) WITH CHECK (company_id = ANY (prima.visible_companies()) OR prima.has_wall(''link_watch''))', t || '_wall', t);
    EXECUTE format('REVOKE ALL ON prima.%I FROM prima_app', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON prima.%I TO prima_app', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION prima.primahome_inbox_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Prima Home messages are never deleted' USING ERRCODE = '23514'; END IF;
  IF (NEW.data - 'status' - 'reason' - 'appliedAt' - 'closedAt' - 'closedBy' - 'closedReason')
     IS DISTINCT FROM (OLD.data - 'status' - 'reason' - 'appliedAt' - 'closedAt' - 'closedBy' - 'closedReason')
     OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'A received Prima Home message never changes' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'closedAt' IS NOT NULL AND NEW.data IS DISTINCT FROM OLD.data THEN
    RAISE EXCEPTION 'A closed message stays closed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS primahome_inbox_guard ON prima.primahome_inbox;
CREATE TRIGGER primahome_inbox_guard BEFORE UPDATE OR DELETE ON prima.primahome_inbox
  FOR EACH ROW EXECUTE FUNCTION prima.primahome_inbox_guard();

CREATE OR REPLACE FUNCTION prima.primahome_outbox_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Prima Home messages are never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'kind' IS DISTINCT FROM OLD.data->'kind'
     OR NEW.data->'subjectId' IS DISTINCT FROM OLD.data->'subjectId'
     OR NEW.data->'revision' IS DISTINCT FROM OLD.data->'revision'
     OR ((NEW.data->'envelope') - 'sentAt' - 'keyId') IS DISTINCT FROM ((OLD.data->'envelope') - 'sentAt' - 'keyId') THEN
    RAISE EXCEPTION 'A Prima Home message keeps its kind, subject, revision and contents' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'sentAt' IS NOT NULL AND NEW.data->'sentAt' IS DISTINCT FROM OLD.data->'sentAt' THEN
    RAISE EXCEPTION 'A sent message stays sent' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'closedAt' IS NOT NULL AND NEW.data IS DISTINCT FROM OLD.data THEN
    RAISE EXCEPTION 'A closed message stays closed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS primahome_outbox_guard ON prima.primahome_outbox;
CREATE TRIGGER primahome_outbox_guard BEFORE UPDATE OR DELETE ON prima.primahome_outbox
  FOR EACH ROW EXECUTE FUNCTION prima.primahome_outbox_guard();

-- The nonce book: no app access to the table; the function records a key's nonce and clears entries older than 10
-- minutes. Returns false when the key already used the nonce in that window (a replayed call).
CREATE TABLE IF NOT EXISTS prima.primahome_nonces (
  key_id  text NOT NULL,
  nonce   text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, nonce),
  CONSTRAINT primahome_nonces_shape CHECK (key_id ~ '^[A-Za-z0-9._-]{3,80}$' AND nonce ~ '^[A-Za-z0-9_-]{16,64}$')
);
REVOKE ALL ON prima.primahome_nonces FROM PUBLIC;
REVOKE ALL ON prima.primahome_nonces FROM prima_app;

CREATE OR REPLACE FUNCTION prima.primahome_claim_nonce(p_key_id text, p_nonce text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF coalesce(current_setting('app.user_id', true), '') NOT LIKE 'u-primahome%' THEN
    RAISE EXCEPTION 'Only the Prima Home link records nonces' USING ERRCODE = '42501';
  END IF;
  DELETE FROM prima.primahome_nonces WHERE seen_at < now() - interval '10 minutes';
  INSERT INTO prima.primahome_nonces (key_id, nonce) VALUES (p_key_id, p_nonce) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION prima.primahome_claim_nonce(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.primahome_claim_nonce(text, text) TO prima_app;

COMMIT;

-- Site phone sign-in by a Prima device code (Fauzan, 30 Nov 2026, decision card "Prima device code"; rule
-- SITE-DEVICE-LINK; packages/core/src/site-device-links.ts). One line per phone: the OM's request, IT's decision, the
-- one-time code's fingerprint, the phone key's fingerprint, and the cut-off. No code, key or password is kept.
-- Walls:
--   - the company's own people and group users (PWVSB, where IT sits) read and write a company's lines; the service
--     decides who does which step: the OM asks, the IT Manager or IT Lead decides, the OM shows the code, IT, the CEO
--     or the OM cuts off. The lines hold no secret: only fingerprints;
--   - the phone, before it has an account session, reads only the one line its code names (app.site_device_link);
--   - a signed-in phone reads only its own lines (app.user_id is the site's device account).
-- prima.site_device_account makes the site's device account (role site_device, that site only, no grants) when IT has
-- approved a line, checking every rule again; the app role still never writes prima.users itself.
-- Nothing is deleted: a phone is cut off with its reason. A line's site, company and request never change.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh
-- (or the staging catch-up job). Not startup SQL and not run by 001_init.sql. NOT yet registered in
-- db/release-manifest.json. Repeat-safe: a second run keeps every row and only replaces this module's own objects.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.site_device_links (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT site_device_links_id_matches CHECK (data->>'id' = id),
  CONSTRAINT site_device_links_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT site_device_links_id_shape CHECK (id ~ '^sdl-[2-9A-HJKMNP-Z]{6}$'),
  CONSTRAINT site_device_links_status_known CHECK (data->>'status' IN ('requested', 'refused', 'approved', 'enrolled', 'revoked'))
);
CREATE INDEX IF NOT EXISTS site_device_links_company ON prima.site_device_links (company_id);
CREATE INDEX IF NOT EXISTS site_device_links_user ON prima.site_device_links ((data->>'userId'));

ALTER TABLE prima.site_device_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.site_device_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_device_links_wall ON prima.site_device_links;
CREATE POLICY site_device_links_wall ON prima.site_device_links
  USING (company_id = ANY (prima.visible_companies())
         OR current_setting('app.group_user', true) = 'on'
         OR id = current_setting('app.site_device_link', true)
         OR data->>'userId' = current_setting('app.user_id', true))
  WITH CHECK (company_id = ANY (prima.visible_companies())
         OR current_setting('app.group_user', true) = 'on'
         OR id = current_setting('app.site_device_link', true)
         OR data->>'userId' = current_setting('app.user_id', true));

CREATE OR REPLACE FUNCTION prima.site_device_link_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Site phone lines are never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.data->'siteId' IS DISTINCT FROM OLD.data->'siteId'
     OR NEW.data->'requestedById' IS DISTINCT FROM OLD.data->'requestedById'
     OR NEW.data->'requestedAt' IS DISTINCT FROM OLD.data->'requestedAt'
     OR NEW.data->'reason' IS DISTINCT FROM OLD.data->'reason' THEN
    RAISE EXCEPTION 'A site phone line keeps its site and request' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'revoked' AND NEW.data IS DISTINCT FROM OLD.data THEN
    RAISE EXCEPTION 'A phone that was cut off stays cut off; ask for a new code' USING ERRCODE = '23514';
  END IF;
  IF OLD.data->>'status' = 'refused' AND NEW.data IS DISTINCT FROM OLD.data THEN
    RAISE EXCEPTION 'A refused request stays refused; ask again' USING ERRCODE = '23514';
  END IF;
  -- The device account is set once, by prima.site_device_account.
  IF OLD.data->'userId' IS DISTINCT FROM NEW.data->'userId' AND coalesce(OLD.data->'userId', 'null'::jsonb) <> 'null'::jsonb THEN
    RAISE EXCEPTION 'A site phone line keeps its device account' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS site_device_link_guard ON prima.site_device_links;
CREATE TRIGGER site_device_link_guard BEFORE UPDATE OR DELETE ON prima.site_device_links
  FOR EACH ROW EXECUTE FUNCTION prima.site_device_link_guard();

REVOKE ALL ON prima.site_device_links FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.site_device_links TO prima_app;

-- The site's device account, made or found when IT approves a line. Runs as the owner; checks again that the caller is
-- the IT Manager or IT Lead who approved this line (not its requester), and that an existing account with that id is the
-- same site's device account.
CREATE OR REPLACE FUNCTION prima.site_device_account(link_id text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima, pg_temp AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  approver jsonb;
  l jsonb;
  s jsonb;
  uid text;
  existing jsonb;
BEGIN
  SELECT data INTO l FROM prima.site_device_links WHERE id = link_id FOR UPDATE;
  IF l IS NULL THEN RAISE EXCEPTION 'No such site phone request' USING ERRCODE = '42501'; END IF;
  IF l->>'status' <> 'approved' OR l->>'decidedById' IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'Only the IT Manager or IT Lead who approved this request makes the device account' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO approver FROM prima.users WHERE id = me;
  IF approver IS NULL OR approver->>'department' IS DISTINCT FROM 'it' OR coalesce(approver->>'itRole', '') NOT IN ('manager', 'lead')
     OR approver->>'id' = l->>'requestedById' THEN
    RAISE EXCEPTION 'Only the IT Manager or IT Lead approves a site phone, never their own request' USING ERRCODE = '42501';
  END IF;
  -- The site was checked by the service when the OM asked (the line's site and company never change after that).
  s := jsonb_build_object('id', l->>'siteId', 'companyId', l->>'companyId', 'code', l->>'siteCode', 'name', l->>'siteName');
  IF coalesce(s->>'id', '') !~ '^[A-Za-z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'The site of this request is not valid' USING ERRCODE = '42501'; END IF;
  uid := 'u-dev-' || (s->>'id');
  SELECT data INTO existing FROM prima.users WHERE id = uid;
  IF existing IS NULL THEN
    INSERT INTO prima.users (id, data) VALUES (uid, jsonb_build_object(
      'id', uid,
      'name', 'Site device ' || (s->>'code'),
      'title', 'Shared device at ' || (s->>'name'),
      'role', 'site_device',
      'companyIds', jsonb_build_array(s->>'companyId'),
      'siteIds', jsonb_build_array(s->>'id'),
      'dutyEnrollment', jsonb_build_object('deviceId', 'site-' || (s->>'id'), 'enrollmentId', 'site-' || (s->>'id'))));
  ELSIF existing->>'role' IS DISTINCT FROM 'site_device' OR existing->'siteIds' IS DISTINCT FROM jsonb_build_array(s->>'id')
        OR existing->'companyIds' IS DISTINCT FROM jsonb_build_array(s->>'companyId') THEN
    RAISE EXCEPTION 'Account % is not this site''s device account; IT must fix it first', uid USING ERRCODE = '42501';
  END IF;
  RETURN uid;
END $$;
REVOKE ALL ON FUNCTION prima.site_device_account(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.site_device_account(text) TO prima_app;

COMMIT;

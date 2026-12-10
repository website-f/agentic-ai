-- Heads asked by the HR Administrator (Fauzan, 9 Dec 2026: "So can hr admin do this and cos or hr director approve?").
-- PWVSB HR asks for the head and deputy of a central department or central company; the Chief of Staff, the Deputy
-- Chief of Staff or the CEO approves (which names the head through prima.org_lines, as they always could) or refuses,
-- each with a comment; the one who asked may withdraw. Never decided by the one who asked or the person named.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER org-lines-v1. Repeat-safe.
-- Nothing is deleted.
--
--   read    everyone signed in (as org_lines: the chart is open to office staff; rows hold account ids and a reason).
--   add     PWVSB HR (role pwvsb_officer, department hr), as themselves, waiting.
--   change  the CoS, the DCoS or the CEO (approve or refuse), or the asker (withdraw). The trigger keeps what was asked
--           as asked, lets the status move only once from waiting, and records who decided as the person signed in.
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.org_lines') IS NULL THEN
    RAISE EXCEPTION 'Run org-lines-v1 before head-asks-v1';
  END IF;
END
$need$;

CREATE TABLE IF NOT EXISTS prima.head_asks (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT head_asks_id CHECK (data->>'id' = id AND id ~ '^hda-[0-9a-f]{16}$'),
  CONSTRAINT head_asks_shape CHECK (
    data->>'status' IN ('waiting', 'approved', 'refused', 'withdrawn')
    AND data->>'unit' ~ '^[cd]_[a-z_]+$'
    AND length(coalesce(data->>'reason', '')) BETWEEN 3 AND 300
    AND (data->>'headId' IS NULL OR data->>'deputyId' IS NULL OR data->>'headId' <> data->>'deputyId')
  )
);

CREATE OR REPLACE FUNCTION prima.head_ask_leader(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND ((u.data->>'opsTier' = 'ceo' AND u.data->>'role' IN ('director', 'pwvsb_officer'))
      OR (u.data->>'role' = 'pwvsb_officer' AND u.data->>'leadership' IN ('cos', 'deputy_cos')))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.head_ask_leader(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.head_ask_leader(text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.head_ask_hr(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'hr'
    AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.head_ask_hr(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.head_ask_hr(text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.head_ask_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  f text;
BEGIN
  IF current_user <> 'prima_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.data->>'byId' IS DISTINCT FROM me OR NEW.data->>'status' <> 'waiting' OR NEW.data->'decided' <> 'null'::jsonb
       OR coalesce(NEW.data->>'headId', '') = me OR coalesce(NEW.data->>'deputyId', '') = me THEN
      RAISE EXCEPTION 'A head is asked by HR as themselves, waiting, never naming themselves' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  FOREACH f IN ARRAY ARRAY['id', 'unit', 'headId', 'deputyId', 'until', 'reason', 'byId', 'by', 'at'] LOOP
    IF NEW.data->f IS DISTINCT FROM OLD.data->f THEN
      RAISE EXCEPTION 'What was asked stays as asked' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF OLD.data->>'status' <> 'waiting' OR NEW.data->>'status' = 'waiting' THEN
    RAISE EXCEPTION 'A head change is decided once' USING ERRCODE = '42501';
  END IF;
  IF NEW.data->'decided'->>'byId' IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'The decision is recorded as the person signed in' USING ERRCODE = '42501';
  END IF;
  IF NEW.data->>'status' = 'withdrawn' THEN
    IF OLD.data->>'byId' <> me THEN RAISE EXCEPTION 'Only the one who asked withdraws it' USING ERRCODE = '42501'; END IF;
  ELSIF NOT prima.head_ask_leader(me) OR OLD.data->>'byId' = me
        OR coalesce(OLD.data->>'headId', '') = me OR coalesce(OLD.data->>'deputyId', '') = me THEN
    RAISE EXCEPTION 'The CoS, the DCoS or the CEO decides; never the one who asked or the person named' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS head_ask_guard ON prima.head_asks;
CREATE TRIGGER head_ask_guard BEFORE INSERT OR UPDATE ON prima.head_asks FOR EACH ROW EXECUTE FUNCTION prima.head_ask_guard();

ALTER TABLE prima.head_asks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.head_asks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS head_asks_read ON prima.head_asks;
DROP POLICY IF EXISTS head_asks_add ON prima.head_asks;
DROP POLICY IF EXISTS head_asks_change ON prima.head_asks;
CREATE POLICY head_asks_read ON prima.head_asks FOR SELECT USING (true);
CREATE POLICY head_asks_add ON prima.head_asks FOR INSERT TO prima_app
  WITH CHECK (prima.head_ask_hr(current_setting('app.user_id', true)) AND NOT prima.head_ask_leader(current_setting('app.user_id', true)));
CREATE POLICY head_asks_change ON prima.head_asks FOR UPDATE TO prima_app
  USING (prima.head_ask_leader(current_setting('app.user_id', true)) OR data->>'byId' = current_setting('app.user_id', true))
  WITH CHECK (prima.head_ask_leader(current_setting('app.user_id', true)) OR data->>'byId' = current_setting('app.user_id', true));
REVOKE ALL ON prima.head_asks FROM PUBLIC;
REVOKE ALL ON prima.head_asks FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.head_asks TO prima_app;
COMMIT;

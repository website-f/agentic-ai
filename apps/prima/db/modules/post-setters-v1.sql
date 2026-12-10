-- Who sets staff posts besides the Chief of Staff, the Deputy Chief of Staff and the CEO (Fauzan, 9 Dec 2026: "Let hr
-- admin and it team also can do this. Let act director turn on and off for which person can do this. For now i need hr
-- admin and it team to do this as we have a lot of staff. Once that settle, let act director tune who suppose to enter
-- it"). One row, prima.post_setters 'post-setters': the HR Administrator group on or off, the IT team on or off, and
-- named central staff. It starts with HR and IT on. prima.post_hr_admin (from staff-posts-hr-admin-v1) now reads it, so
-- prima.set_staff_post lets those staff set posts. A money post waits for the CoS, DCoS or CEO only while the ACT
-- Director has the approval on (moneyNeedsSecond; Fauzan, 9 Dec 2026: "Let act director turn on the approval when all
-- settle. For now, no need approval, as to faster the onboard all staff to system"): it starts off, and
-- prima.post_money_keys then answers an empty list.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER staff-posts-hr-admin-v1.
-- Repeat-safe. Nothing is deleted.
--
--   read    everyone signed in (names who may set posts; no personal data).
--   change  only the ACT Director (who sets posts, and the money-post approval on or off) (role pwvsb_officer, department audit, actRole lead, access open), as themselves,
--           never naming themselves, with a reason; the history only grows.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.post_hr_admin(text)') IS NULL THEN
    RAISE EXCEPTION 'Run staff-posts-hr-admin-v1 before post-setters-v1';
  END IF;
END
$need$;

CREATE TABLE IF NOT EXISTS prima.post_setters (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_setters_id CHECK (id = 'post-setters' AND data->>'id' = id),
  CONSTRAINT post_setters_shape CHECK (
    jsonb_typeof(data->'hrAdmin') = 'boolean' AND jsonb_typeof(data->'itTeam') = 'boolean'
    AND jsonb_typeof(data->'moneyNeedsSecond') = 'boolean'
    AND jsonb_typeof(data->'userIds') = 'array' AND jsonb_array_length(data->'userIds') <= 50
    AND jsonb_typeof(data->'history') = 'array'
    AND length(coalesce(data->>'reason', '')) BETWEEN 3 AND 300
  )
);

-- The start: HR and IT on, no money-post approval (stamped as the module, not a person).
INSERT INTO prima.post_setters (id, data) VALUES ('post-setters', jsonb_build_object(
  'id', 'post-setters', 'hrAdmin', true, 'itTeam', true, 'userIds', '[]'::jsonb, 'moneyNeedsSecond', false,
  'by', 'Module post-setters-v1', 'byId', 'module', 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'reason', 'Start: the HR Administrator and the IT team (Fauzan, 9 Dec 2026)', 'history', '[]'::jsonb))
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION prima.post_act_head(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead'
    AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_act_head(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_act_head(text) TO prima_app;

-- Replaces the staff-posts-hr-admin-v1 body: central office staff with access open who are switched on in the row.
CREATE OR REPLACE FUNCTION prima.post_hr_admin(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
 SELECT coalesce(bool_or(
   coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
   AND u.data->>'role' = 'pwvsb_officer'
   AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))
   AND ((coalesce((s.data->>'hrAdmin')::boolean, true) AND u.data->>'department' = 'hr')
     OR (coalesce((s.data->>'itTeam')::boolean, true) AND u.data->>'department' = 'it')
     OR coalesce(s.data->'userIds', '[]'::jsonb) ? u.id)), false)
 FROM prima.users u LEFT JOIN prima.post_setters s ON s.id = 'post-setters' WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_hr_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_hr_admin(text) TO prima_app;

-- Replaces the staff-posts-hr-admin-v1 list: the money posts only while the approval is on.
CREATE OR REPLACE FUNCTION prima.post_money_keys() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT CASE WHEN coalesce((SELECT (s.data->>'moneyNeedsSecond')::boolean FROM prima.post_setters s WHERE s.id = 'post-setters'), true)
    THEN ARRAY['company_manager','admin_exec','hr','finance_staff','finance_leader','finance_deputy','finance_data_entry','finance_account_manager','fwm_manager','fwm_deputy','fwm_executive','proc_manager','proc_executive','proc_storekeeper','act_manager','act_auditor','act_enforcement','arms_control','asset_staff']::text[]
    ELSE ARRAY[]::text[] END
$$;
REVOKE ALL ON FUNCTION prima.post_money_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_money_keys() TO prima_app;

CREATE OR REPLACE FUNCTION prima.post_setters_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
BEGIN
  IF current_user <> 'prima_app' THEN RETURN NEW; END IF;
  IF NOT prima.post_act_head(me) OR NEW.data->>'byId' IS DISTINCT FROM me OR NEW.data->'userIds' ? me THEN
    RAISE EXCEPTION 'Only the ACT Director chooses who sets staff posts, as themselves, never naming themselves' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND jsonb_array_length(NEW.data->'history') < least(jsonb_array_length(OLD.data->'history'), 49) THEN
    RAISE EXCEPTION 'The history only grows' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS post_setters_guard ON prima.post_setters;
CREATE TRIGGER post_setters_guard BEFORE INSERT OR UPDATE ON prima.post_setters FOR EACH ROW EXECUTE FUNCTION prima.post_setters_guard();

ALTER TABLE prima.post_setters ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.post_setters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS post_setters_read ON prima.post_setters;
DROP POLICY IF EXISTS post_setters_change ON prima.post_setters;
CREATE POLICY post_setters_read ON prima.post_setters FOR SELECT USING (true);
CREATE POLICY post_setters_change ON prima.post_setters FOR ALL TO prima_app
  USING (prima.post_act_head(current_setting('app.user_id', true)))
  WITH CHECK (prima.post_act_head(current_setting('app.user_id', true)));
REVOKE ALL ON prima.post_setters FROM PUBLIC;
REVOKE ALL ON prima.post_setters FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.post_setters TO prima_app;
COMMIT;

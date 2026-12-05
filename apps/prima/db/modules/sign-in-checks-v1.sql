-- Sign-in check (Fauzan, 1 Dec 2026: "authenticator requested once a day or a week"; "let hr set what needed for each
-- staff"; decision card "HR sets per staff in Prima"; "Let act director and ceo wont need authenticator. Just done once a
-- month"; rule SIGNIN-CHECK). One line per office person: HR's idle lock time and how often a fresh Microsoft sign-in
-- with the password is needed (daily or weekly). The CEO and the ACT Director are fixed at monthly and have no line.
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json. Needs web-sessions-v1.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies, grants and the one
-- web_sessions constraint it widens.
-- The API's sign-in check reads the person's own line (as prima_app with app.user_id); only HR (the HR Administrator
-- or the HR Director) writes, never their own line and never the CEO's or the ACT Director's. No DELETE: a line is changed with a reason and keeps its history.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.sign_in_checks (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT sign_in_checks_id_matches CHECK (data->>'id' = id AND data->>'userId' = id),
  CONSTRAINT sign_in_checks_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT sign_in_checks_lock CHECK (data->'lockMinutes' IS NULL OR jsonb_typeof(data->'lockMinutes') = 'null' OR (data->>'lockMinutes') IN ('30', '60', '120', '240')),
  CONSTRAINT sign_in_checks_fresh CHECK (data->'fresh' IS NULL OR jsonb_typeof(data->'fresh') = 'null' OR data->>'fresh' IN ('daily', 'weekly')),
  CONSTRAINT sign_in_checks_reason CHECK (length(coalesce(data->>'reason', '')) >= 10)
);
ALTER TABLE prima.sign_in_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.sign_in_checks FORCE ROW LEVEL SECURITY;

-- Who sets the check: the HR Administrator (PWVSB HR) or the HR Director (the Chief of Staff or the Deputy).
CREATE OR REPLACE FUNCTION prima.signin_check_setter() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT EXISTS (
    SELECT 1 FROM prima.users u
     WHERE u.id = current_setting('app.user_id', true)
       AND u.data->>'role' = 'pwvsb_officer'
       AND (u.data->>'department' = 'hr' OR u.data->>'leadership' IN ('cos', 'deputy_cos'))
       AND coalesce((u.data->>'integration')::boolean, false) = false)
$$;
REVOKE ALL ON FUNCTION prima.signin_check_setter() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.signin_check_setter() TO prima_app;

-- The CEO and the ACT Director are fixed at monthly by the owner: no line may be written for them.
CREATE OR REPLACE FUNCTION prima.signin_check_fixed(target text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT EXISTS (
    SELECT 1 FROM prima.users u
     WHERE u.id = target
       AND (u.data->>'opsTier' = 'ceo'
            OR (u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead')))
$$;
REVOKE ALL ON FUNCTION prima.signin_check_fixed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.signin_check_fixed(text) TO prima_app;

-- Read: the person's own line (the sign-in check reads it), HR, and group leaders.
DROP POLICY IF EXISTS sign_in_checks_read ON prima.sign_in_checks;
CREATE POLICY sign_in_checks_read ON prima.sign_in_checks FOR SELECT
  USING (id = current_setting('app.user_id', true) OR prima.signin_check_setter() OR current_setting('app.group_user', true) = 'on');
-- Write: HR only, signed as themselves, never their own line, never the CEO's or the ACT Director's.
DROP POLICY IF EXISTS sign_in_checks_write ON prima.sign_in_checks;
CREATE POLICY sign_in_checks_write ON prima.sign_in_checks FOR INSERT
  WITH CHECK (prima.signin_check_setter() AND id <> current_setting('app.user_id', true)
              AND data->>'byId' = current_setting('app.user_id', true) AND NOT prima.signin_check_fixed(id));
DROP POLICY IF EXISTS sign_in_checks_change ON prima.sign_in_checks;
CREATE POLICY sign_in_checks_change ON prima.sign_in_checks FOR UPDATE
  USING (prima.signin_check_setter() AND id <> current_setting('app.user_id', true))
  WITH CHECK (prima.signin_check_setter() AND id <> current_setting('app.user_id', true)
              AND data->>'byId' = current_setting('app.user_id', true) AND NOT prima.signin_check_fixed(id));
REVOKE ALL ON prima.sign_in_checks FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.sign_in_checks TO prima_app;

-- A tab line can now end because the Microsoft sign-in check is due.
ALTER TABLE prima.web_sessions DROP CONSTRAINT IF EXISTS web_sessions_end_known;
ALTER TABLE prima.web_sessions ADD CONSTRAINT web_sessions_end_known
  CHECK (data->>'endReason' IS NULL OR data->>'endReason' IN ('idle', 'signed_out', 'ended_remotely', 'fresh_sign_in'));

COMMIT;

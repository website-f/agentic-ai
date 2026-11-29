-- Signed-in computers (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK; decision card "Remote sign-out and lock").
-- One line per signed-in browser tab: whose it is, the browser's short label and the times. No screen, keystroke,
-- address or place is kept. The API's sign-in check reads and touches a line on each request (as it does for guard
-- phone sessions); through the app role a person sees and ends only their own lines, and group users see all (the
-- screen narrows that to the CEO and the IT Manager).
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- Until it is applied the API skips the check and the screen says it is not installed.
-- No DELETE: a line is ended with its reason, never removed.
BEGIN;

CREATE TABLE IF NOT EXISTS prima.web_sessions (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT web_sessions_id_matches CHECK (data->>'id' = id),
  CONSTRAINT web_sessions_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT web_sessions_id_shape CHECK (id ~ '^[A-Za-z0-9_-]{20,64}$'),
  CONSTRAINT web_sessions_end_known CHECK (data->>'endReason' IS NULL OR data->>'endReason' IN ('idle', 'signed_out', 'ended_remotely'))
);
CREATE INDEX IF NOT EXISTS web_sessions_user_open ON prima.web_sessions ((data->>'userId')) WHERE (data->>'endedAt') IS NULL;

ALTER TABLE prima.web_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.web_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS web_sessions_people ON prima.web_sessions;
CREATE POLICY web_sessions_people ON prima.web_sessions
  USING (data->>'userId' = current_setting('app.user_id', true) OR current_setting('app.group_user', true) = 'on')
  WITH CHECK (data->>'userId' = current_setting('app.user_id', true) OR current_setting('app.group_user', true) = 'on');
REVOKE ALL ON prima.web_sessions FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.web_sessions TO prima_app;

COMMIT;

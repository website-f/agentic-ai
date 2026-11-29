-- The last five gaps (Fauzan, 29 Nov 2026; rule FIVE-GAPS): acting heads, the keys register, lost and found and
-- mandatory leave for money posts. (Split purchases need no table: the check rides on the purchase request.)
-- Optional module, preparation only. Apply in a separately authorized migration window with infra/run-db-migration.sh.
-- Not startup SQL and not run by 001_init.sql. NOT yet registered in db/release-manifest.json.
-- Repeat-safe: a second run keeps every row and only replaces this module's own policies and grants.
-- Until it is applied the API shows each part as not installed and refuses to save.
-- No DELETE on any table: a line, key or item is ended or closed with its reason, never removed.
BEGIN;

-- Acting heads: a head names who acts for them. The API reads the acting person's own lines before the walls (as on
-- grants), so the acting person carries the head's job fields for the dates. Through the app role only the head, the
-- acting person and group users see or change a line, inside the company wall.
CREATE TABLE IF NOT EXISTS prima.acting_heads (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT acting_heads_id_matches CHECK (data->>'id' = id),
  CONSTRAINT acting_heads_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT acting_heads_dates CHECK (data->>'from' <= data->>'to'),
  CONSTRAINT acting_heads_not_self CHECK (data->>'holderId' IS DISTINCT FROM data->>'actingId')
);
CREATE INDEX IF NOT EXISTS acting_heads_acting_idx ON prima.acting_heads ((data->>'actingId'));
ALTER TABLE prima.acting_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.acting_heads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.acting_heads;
CREATE POLICY company_wall ON prima.acting_heads
  USING (company_id = ANY (prima.visible_companies()))
  WITH CHECK (company_id = ANY (prima.visible_companies()));
DROP POLICY IF EXISTS acting_heads_people ON prima.acting_heads;
CREATE POLICY acting_heads_people ON prima.acting_heads AS RESTRICTIVE
  USING (data->>'holderId' = current_setting('app.user_id', true) OR data->>'actingId' = current_setting('app.user_id', true) OR current_setting('app.group_user', true) = 'on')
  WITH CHECK (data->>'holderId' = current_setting('app.user_id', true) OR current_setting('app.group_user', true) = 'on');
REVOKE ALL ON prima.acting_heads FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.acting_heads TO prima_app;

-- Keys register and lost and found: company records behind the company wall.
CREATE TABLE IF NOT EXISTS prima.site_keys (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT site_keys_id_matches CHECK (data->>'id' = id),
  CONSTRAINT site_keys_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT site_keys_status_known CHECK (data->>'status' IN ('in_office','out','lost','retired'))
);
CREATE INDEX IF NOT EXISTS site_keys_company_idx ON prima.site_keys (company_id);
CREATE TABLE IF NOT EXISTS prima.lost_items (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT lost_items_id_matches CHECK (data->>'id' = id),
  CONSTRAINT lost_items_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT lost_items_status_known CHECK (data->>'status' IN ('held','returned','to_police','disposed'))
);
CREATE INDEX IF NOT EXISTS lost_items_company_idx ON prima.lost_items (company_id);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_keys', 'lost_items'] LOOP
    EXECUTE format($f$
      ALTER TABLE prima.%1$I ENABLE ROW LEVEL SECURITY;
      ALTER TABLE prima.%1$I FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS company_wall ON prima.%1$I;
      CREATE POLICY company_wall ON prima.%1$I
        USING (company_id = ANY (prima.visible_companies()))
        WITH CHECK (company_id = ANY (prima.visible_companies()));
      REVOKE ALL ON prima.%1$I FROM prima_app;
      GRANT SELECT, INSERT, UPDATE ON prima.%1$I TO prima_app;
    $f$, t);
  END LOOP;
END $$;

-- Mandatory leave: one row per year kept by the Chief of Staff under the group employer. Group users and HR (inside
-- the company wall) read it; each listed person reads the row that names them; only group users write.
CREATE TABLE IF NOT EXISTS prima.mandatory_leave (
  id         text PRIMARY KEY,
  company_id text NOT NULL,
  data       jsonb NOT NULL,
  CONSTRAINT mandatory_leave_id_matches CHECK (data->>'id' = id),
  CONSTRAINT mandatory_leave_company_matches CHECK (data->>'companyId' = company_id),
  CONSTRAINT mandatory_leave_year_shape CHECK (data->>'year' ~ '^[0-9]{4}$')
);
ALTER TABLE prima.mandatory_leave ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.mandatory_leave FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_wall ON prima.mandatory_leave;
DROP POLICY IF EXISTS mandatory_leave_read ON prima.mandatory_leave;
CREATE POLICY mandatory_leave_read ON prima.mandatory_leave FOR SELECT
  USING (company_id = ANY (prima.visible_companies())
         OR data->'staff' @> jsonb_build_array(jsonb_build_object('userId', current_setting('app.user_id', true))));
DROP POLICY IF EXISTS mandatory_leave_write ON prima.mandatory_leave;
CREATE POLICY mandatory_leave_write ON prima.mandatory_leave FOR INSERT
  WITH CHECK (current_setting('app.group_user', true) = 'on' AND company_id = ANY (prima.visible_companies()));
DROP POLICY IF EXISTS mandatory_leave_update ON prima.mandatory_leave;
CREATE POLICY mandatory_leave_update ON prima.mandatory_leave FOR UPDATE
  USING (current_setting('app.group_user', true) = 'on' AND company_id = ANY (prima.visible_companies()))
  WITH CHECK (current_setting('app.group_user', true) = 'on' AND company_id = ANY (prima.visible_companies()));
REVOKE ALL ON prima.mandatory_leave FROM prima_app;
GRANT SELECT, INSERT, UPDATE ON prima.mandatory_leave TO prima_app;

COMMIT;

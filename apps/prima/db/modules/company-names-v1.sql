-- Group company names for office staff (Fauzan, 28 Nov 2026: "Ok" to giving central staff the group's company names
-- so forms show a list of names instead of a typed company id; ease-of-work map and PR "Prima fills, staff confirm").
-- prima.companies keeps its company wall (policy company_read): a session still reads only the company rows it may
-- see. This function returns, to a signed-in OFFICE account only (director, PWVSB officer, company manager, admin
-- executive), the id and the name of every company and nothing else: no counts, licence, address, bank or any other
-- field. Supervisors, site devices and guards get no rows. Nothing is written. Repeat-safe.
-- Separate reviewed module; NOT in db/release-manifest.json. Run only with infra/run-db-migration.sh, staging first,
-- with the CEO's go-ahead. Before it is installed, forms keep the companies the person already sees.
BEGIN;
CREATE OR REPLACE FUNCTION prima.company_names() RETURNS TABLE (id text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = prima, pg_temp AS $$
  SELECT c.id, coalesce(c.data->>'name', c.id)
    FROM prima.companies c
   WHERE EXISTS (SELECT 1 FROM prima.users u
                  WHERE u.id = nullif(current_setting('app.user_id', true), '')
                    AND u.data->>'role' IN ('director', 'pwvsb_officer', 'company_manager', 'admin_exec')
                    AND (nullif(u.data->>'accessClosedFrom', '') IS NULL
                         OR (u.data->>'accessClosedFrom')::date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
   ORDER BY 2
$$;
-- prima.companies forces row-level security on its owner too, so the module owner (who runs the function) may read
-- the company rows; the function above returns only their id and name.
DO $$ BEGIN
  EXECUTE 'DROP POLICY IF EXISTS company_names_owner ON prima.companies';
  EXECUTE format('CREATE POLICY company_names_owner ON prima.companies FOR SELECT TO %I USING (true)', current_user);
END $$;
REVOKE ALL ON FUNCTION prima.company_names() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.company_names() TO prima_app;
COMMIT;

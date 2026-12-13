-- IT looks up a guard by name or staff number across the group (lost-features fix F4; Fauzan, 1 Dec 2026 audit fix 5:
-- "Read only names and staff number"; 12 Dec 2026 card "F1, F2, F3 and F4"). IT (Merdeka Network) serves every group
-- company but holds no company access lines, so the company wall on prima.people showed IT nothing. This function
-- returns, to a signed-in IT account only (PWVSB officer in the IT department, not a system sign-in, access not
-- closed), the id, name, staff number and company of guards and officers who have not left, and nothing else: no IC,
-- pay, vetting, papers or contact details. The company wall on prima.people is unchanged. Nothing is written.
-- Repeat-safe. Separate reviewed module; NOT in db/release-manifest.json. Run only with infra/run-db-migration.sh or the
-- staging catch-up job, with the CEO's go-ahead. Before it is installed, IT sees only the companies it already covers.
BEGIN;
CREATE OR REPLACE FUNCTION prima.it_guard_names(q text) RETURNS TABLE (id text, name text, staff_no text, company_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = prima, pg_temp AS $$
  SELECT p.id, p.data->>'name', p.data->>'staffNo', p.company_id
    FROM prima.people p
   WHERE EXISTS (SELECT 1 FROM prima.users u
                  WHERE u.id = nullif(current_setting('app.user_id', true), '')
                    AND u.data->>'role' = 'pwvsb_officer'
                    AND u.data->>'department' = 'it'
                    AND coalesce(u.data->>'integration', '') IN ('', 'false')
                    AND (nullif(u.data->>'accessClosedFrom', '') IS NULL
                         OR (u.data->>'accessClosedFrom')::date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
     AND coalesce(p.data->>'role', '') <> 'office'
     AND coalesce(p.data->>'status', '') <> 'left'
     AND (coalesce(q, '') = ''
          OR lower(p.data->>'name') LIKE '%' || lower(left(q, 100)) || '%'
          OR lower(p.data->>'staffNo') LIKE '%' || lower(left(q, 100)) || '%')
   ORDER BY 2
   LIMIT 500
$$;
-- prima.people forces row-level security on its owner too, so the module owner (who runs the function) may read the
-- rows; the function above returns only id, name, staff number and company.
DO $$ BEGIN
  EXECUTE 'DROP POLICY IF EXISTS it_guard_names_owner ON prima.people';
  EXECUTE format('CREATE POLICY it_guard_names_owner ON prima.people FOR SELECT TO %I USING (true)', current_user);
END $$;
REVOKE ALL ON FUNCTION prima.it_guard_names(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.it_guard_names(text) TO prima_app;
COMMIT;

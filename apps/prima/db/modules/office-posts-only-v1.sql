-- Agentic Office P191 (Fitri, 13 Dec 2026: "all roles follow what is in Staff posts, no more roles from the Agentic side
-- like Group HOD"). From this release Prima never takes an office level as a role, title or department (office-accounts.ts
-- postsOnly). This module clears the office level names still shown as titles on office accounts whose post was never
-- set on Staff posts: "Branch manager" (their access is the company office admin executive's) becomes that post's name,
-- and "Group HOD", "Head of department", "Unit HOD" and "Supervisor" (plain staff access) become "Staff". Access, roles,
-- companies and departments are not touched. Repeat-safe (the marker function makes it run once).
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.post_changes') IS NULL THEN
    RAISE EXCEPTION 'Run staff-posts-v1 before office-posts-only-v1';
  END IF;
END
$need$;

UPDATE prima.users u
   SET data = u.data || jsonb_build_object('title', CASE WHEN u.data->>'role' = 'admin_exec' THEN 'Admin executive (company office)' ELSE 'Staff' END)
 WHERE u.id LIKE 'u-off-%'
   AND ((u.data->>'role' = 'admin_exec' AND u.data->>'title' = 'Branch manager')
     OR (u.data->>'role' = 'pwvsb_officer' AND coalesce(u.data->>'department', '') = ''
         AND u.data->>'title' IN ('Group HOD', 'Head of department', 'Unit HOD', 'Supervisor', 'Branch manager')))
   AND NOT EXISTS (SELECT 1 FROM prima.post_changes c WHERE c.data->>'userId' = u.id);

-- The marker: Staff posts alone decide roles from here on.
CREATE OR REPLACE FUNCTION prima.office_posts_only() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION prima.office_posts_only() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.office_posts_only() TO prima_app;
COMMIT;

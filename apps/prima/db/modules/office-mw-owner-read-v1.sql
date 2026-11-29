-- Agentic Office (P151, 30 Nov 2026). Companion to Fauzan's more-walls-v1, run right after it (db/office-pending.json).
-- more-walls-v1 forces row security on prima.it_access_requests with only the group wall (mw_wall). That table is one
-- of the IT cleanup module's dependencies, and the release readiness check (apps/api/src/it-cleanup-readiness.ts)
-- requires every forced dependency to keep the schema owner's own read (a permissive USING (true) policy for the owner),
-- as it-cleanup-v1 itself does with ic_owner. Without it a second prima-setup calls procurement, rental corrections,
-- cleanup and the IT manual and operations modules not ready, and prima-api stays down. This adds exactly that owner
-- policy, in the same form as ic_owner. The app login (prima_api / prima_app) gains nothing: mw_wall still decides.
BEGIN;
DO $$
BEGIN
  IF to_regclass('prima.it_access_requests') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS mw_owner ON prima.it_access_requests';
    EXECUTE format('CREATE POLICY mw_owner ON prima.it_access_requests FOR ALL TO %I USING(true) WITH CHECK(true)', current_user);
  END IF;
END $$;
COMMIT;

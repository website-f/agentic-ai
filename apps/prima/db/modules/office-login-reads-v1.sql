-- Agentic Office (P151, 30 Nov 2026). Repeat-safe; deploy/prima/prima-setup.cjs runs it on every start, after all modules.
-- Fauzan's five-gaps-v1 adds prima.acting_heads, and apps/api/src/db.ts asUser reads it as the API login (prima_api)
-- BEFORE it drops to prima_app, like prima.users and prima.grants (which db-setup grants to the login). The module grants
-- prima_app only, so after it was installed on live every signed-in Prima request failed with "permission denied for
-- table acting_heads". This gives the login the same SELECT it has on users and grants; row security on the table still
-- decides which rows it sees.
BEGIN;
DO $$
BEGIN
  IF to_regclass('prima.acting_heads') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prima_api') THEN
    EXECUTE 'GRANT SELECT ON prima.acting_heads TO prima_api';
  END IF;
END $$;
COMMIT;

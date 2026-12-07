-- Added posts (Fauzan, 7 Dec 2026, decision card "New post on an existing access": "CoS or DCoS adds a post (name,
-- company or unit, reports to, duties) and picks which existing post's access it uses; no new permissions"). Separate
-- reviewed module; never run implicitly during startup. NOT on db/release-manifest.json. Run AFTER staff-posts-v1
-- (and so after accounts-access-v1: it uses prima.acc_role). Repeat-safe.
--
--   prima.post_customs   one row per added post: name, unit, the company (for a company office post), the existing post
--                        whose access it uses, the post it reports to, its duties, who is in it, and when it ended.
--                        Readable by every signed-in person (job descriptions and ids only, as post_notes). Written only
--                        by the Chief of Staff, the Deputy Chief of Staff or the CEO as themselves. No DELETE: an ended
--                        post is kept with endedAt.
-- It changes no account and grants nothing: a person in an added post keeps exactly the job fields of its base post,
-- which every screen and wall already checks (prima.set_staff_post stays the only way the app changes a post).
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.post_notes') IS NULL OR to_regprocedure('prima.acc_role(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run staff-posts-v1 (after accounts-access-v1) before custom-posts-v1';
  END IF;
END
$need$;

CREATE TABLE IF NOT EXISTS prima.post_customs (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_customs_id CHECK (data->>'id' = id AND id ~ '^cp-[a-f0-9]{12}$'),
  CONSTRAINT post_customs_shape CHECK (
    length(coalesce(data->>'label', '')) BETWEEN 2 AND 80
    AND jsonb_typeof(data->'duties') = 'array' AND jsonb_array_length(data->'duties') BETWEEN 1 AND 12
    AND jsonb_typeof(data->'holderIds') = 'array'
    AND coalesce(data->>'basedOn', '') <> ''
  )
);

DO $install$
BEGIN
  ALTER TABLE prima.post_customs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_customs FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS post_customs_owner ON prima.post_customs;
  DROP POLICY IF EXISTS post_customs_read ON prima.post_customs;
  DROP POLICY IF EXISTS post_customs_insert ON prima.post_customs;
  DROP POLICY IF EXISTS post_customs_update ON prima.post_customs;
  EXECUTE format('CREATE POLICY post_customs_owner ON prima.post_customs FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  REVOKE ALL ON prima.post_customs FROM PUBLIC, prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.post_customs TO prima_app;
  CREATE POLICY post_customs_read ON prima.post_customs FOR SELECT TO prima_app USING (true);
  CREATE POLICY post_customs_insert ON prima.post_customs FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  CREATE POLICY post_customs_update ON prima.post_customs FOR UPDATE TO prima_app
    USING (prima.acc_role(current_setting('app.user_id', true), 'approve'))
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
END
$install$;
COMMIT;

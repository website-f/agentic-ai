-- One person, more than one post (Fauzan, 12 Dec 2026: "Yes proceed. Because some job are done by one person for now";
-- then "Yes add. Make need ceo approval as a button that can turn on and off by ceo. For now, to make sure staff entered
-- all, make no need approval from ceo"). In Accounts and access, IT or HR (or the HR Director or the CEO) links a second
-- Prima account, one with no Microsoft account yet, to the same person as an account that has one. That person then
-- signs in once and picks the post under My post (apps/api/src/posts.ts reads prima.extra_posts at sign-in). At most 3
-- accounts per Microsoft account. The CEO's switch (prima.extra_post_rule) decides whether a link waits for the CEO; it
-- starts OFF. The app role only reads these tables; every write goes through the functions below.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER accounts-access-v1.
-- Repeat-safe. Nothing is deleted.
--
--   read    IT, HR, the HR Director and the CEO (prima.acc_role read); the Microsoft account is kept for sign-in only.
--   ask     IT, HR (prepare) or the HR Director / CEO (approve); links at once unless the CEO's switch is on.
--   decide  only the CEO, with a comment, never on a link they asked for.
--   rule    only the CEO, with a reason.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.acc_role(text,text)') IS NULL THEN RAISE EXCEPTION 'Run accounts-access-v1 before extra-posts-v1'; END IF;
END
$need$;

CREATE TABLE IF NOT EXISTS prima.extra_posts (id text PRIMARY KEY, data jsonb NOT NULL, CONSTRAINT extra_posts_id CHECK (data->>'id' = id));
CREATE TABLE IF NOT EXISTS prima.extra_post_rule (id text PRIMARY KEY, data jsonb NOT NULL, CONSTRAINT extra_post_rule_id CHECK (id = 'rule' AND data->>'id' = id));
INSERT INTO prima.extra_post_rule (id, data) VALUES ('rule', jsonb_build_object('id', 'rule', 'ceoApproves', false,
  'by', 'Module extra-posts-v1', 'byId', 'module', 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'reason', 'Start: no CEO approval while all staff are entered (Fauzan, 12 Dec 2026)'))
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION prima.extra_post_ceo(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(coalesce(u.data->'integration','null'::jsonb) IN ('false'::jsonb,'null'::jsonb)
    AND u.data->>'role' IN ('director','pwvsb_officer') AND u.data->>'opsTier' = 'ceo'
    AND (coalesce(u.data->>'accessClosedFrom','') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.extra_post_ceo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_ceo(text) TO prima_app;

-- The pair check and the link itself, shared by ask and decide.
CREATE OR REPLACE FUNCTION prima.extra_post_link(p_user text, p_same text, do_link boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE tgt jsonb; same jsonb; oid text; today text := to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD');
BEGIN
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  SELECT data INTO same FROM prima.users WHERE id = p_same;
  IF tgt IS NULL OR same IS NULL OR p_user = p_same THEN RAISE EXCEPTION 'Choose two different staff accounts' USING ERRCODE = '42501'; END IF;
  IF coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb) OR tgt->>'role' IN ('guard','site_device')
     OR coalesce(same->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb) OR same->>'role' IN ('guard','site_device')
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= today)
     OR (coalesce(same->>'accessClosedFrom','') <> '' AND same->>'accessClosedFrom' <= today) THEN
    RAISE EXCEPTION 'Both accounts must be open staff accounts' USING ERRCODE = '42501';
  END IF;
  IF coalesce(tgt->>'entraOid','') <> '' THEN RAISE EXCEPTION 'That account is already signed in with a Microsoft account' USING ERRCODE = '42501'; END IF;
  oid := lower(nullif(same->>'entraOid',''));
  IF oid IS NULL THEN RAISE EXCEPTION 'The person has no Microsoft account yet: link it first' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM prima.users WHERE lower(data->>'entraOid') = oid) >= 3 THEN
    RAISE EXCEPTION 'That person already holds 3 posts, the most allowed' USING ERRCODE = '42501';
  END IF;
  IF do_link THEN UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb(oid)) WHERE id = p_user; END IF;
  RETURN oid;
END $$;
REVOKE ALL ON FUNCTION prima.extra_post_link(text,text,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION prima.extra_post_ask(p_id text, p_user text, p_same text, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE me text := current_setting('app.user_id', true); actor jsonb; why text := btrim(coalesce(p_reason,'')); now_ boolean; oid text; row jsonb;
BEGIN
  IF NOT (prima.acc_role(me, 'prepare') OR prima.acc_role(me, 'approve')) THEN
    RAISE EXCEPTION 'Only IT, HR, the HR Director or the CEO links an extra post' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^xpost-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'Id or reason (3 to 300) not allowed' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  IF EXISTS (SELECT 1 FROM prima.extra_posts WHERE data->>'userId' = p_user AND data->>'status' = 'waiting') THEN
    RAISE EXCEPTION 'That account is already waiting for the CEO' USING ERRCODE = '42501';
  END IF;
  now_ := NOT coalesce((SELECT (data->>'ceoApproves')::boolean FROM prima.extra_post_rule WHERE id = 'rule'), true) OR prima.extra_post_ceo(me);
  oid := prima.extra_post_link(p_user, p_same, now_);
  SELECT data INTO actor FROM prima.users WHERE id = me;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'sameAsId', p_same, 'status', CASE WHEN now_ THEN 'linked' ELSE 'waiting' END,
    'reason', why, 'by', actor->>'name', 'byId', me, 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'oid', oid);
  INSERT INTO prima.extra_posts (id, data) VALUES (p_id, row);
  RETURN row - 'oid';
END $$;
REVOKE ALL ON FUNCTION prima.extra_post_ask(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_ask(text,text,text,text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.extra_post_decide(p_id text, p_ok boolean, p_comment text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE me text := current_setting('app.user_id', true); actor jsonb; why text := btrim(coalesce(p_comment,'')); row jsonb; oid text;
BEGIN
  IF NOT prima.extra_post_ceo(me) THEN RAISE EXCEPTION 'Only the CEO approves an extra post' USING ERRCODE = '42501'; END IF;
  IF length(why) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'Comment (3 to 300) needed' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO row FROM prima.extra_posts WHERE id = p_id FOR UPDATE;
  IF row IS NULL OR row->>'status' <> 'waiting' THEN RAISE EXCEPTION 'That link is not waiting' USING ERRCODE = '42501'; END IF;
  IF row->>'byId' = me THEN RAISE EXCEPTION 'Nobody approves their own request' USING ERRCODE = '42501'; END IF;
  IF p_ok THEN oid := prima.extra_post_link(row->>'userId', row->>'sameAsId', true); row := row || jsonb_build_object('oid', oid); END IF;
  SELECT data INTO actor FROM prima.users WHERE id = me;
  row := row || jsonb_build_object('status', CASE WHEN p_ok THEN 'linked' ELSE 'refused' END, 'decidedBy', actor->>'name',
    'decidedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'comment', why);
  UPDATE prima.extra_posts SET data = row WHERE id = p_id;
  RETURN row - 'oid';
END $$;
REVOKE ALL ON FUNCTION prima.extra_post_decide(text,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_decide(text,boolean,text) TO prima_app;

-- Sign-in (apps/api/src/auth.ts) asks only whether this Microsoft account holds a linked extra post; nothing else is shown.
CREATE OR REPLACE FUNCTION prima.extra_post_shared(p_oid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT EXISTS (SELECT 1 FROM prima.extra_posts WHERE lower(data->>'oid') = lower(btrim(coalesce(p_oid,''))) AND data->>'status' = 'linked')
$$;
REVOKE ALL ON FUNCTION prima.extra_post_shared(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_shared(text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.extra_post_set_rule(p_on boolean, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE me text := current_setting('app.user_id', true); actor jsonb; why text := btrim(coalesce(p_reason,'')); row jsonb;
BEGIN
  IF NOT prima.extra_post_ceo(me) THEN RAISE EXCEPTION 'Only the CEO turns the approval for extra posts on or off' USING ERRCODE = '42501'; END IF;
  IF length(why) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'Reason (3 to 300) needed' USING ERRCODE = '42501'; END IF;
  SELECT data INTO actor FROM prima.users WHERE id = me;
  row := jsonb_build_object('id', 'rule', 'ceoApproves', p_on, 'by', actor->>'name', 'byId', me,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'reason', why);
  INSERT INTO prima.extra_post_rule (id, data) VALUES ('rule', row) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data;
  RETURN row;
END $$;
REVOKE ALL ON FUNCTION prima.extra_post_set_rule(boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_set_rule(boolean,text) TO prima_app;

ALTER TABLE prima.extra_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.extra_posts FORCE ROW LEVEL SECURITY;
ALTER TABLE prima.extra_post_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.extra_post_rule FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS extra_posts_owner ON prima.extra_posts;
DROP POLICY IF EXISTS extra_posts_read ON prima.extra_posts;
DROP POLICY IF EXISTS extra_post_rule_owner ON prima.extra_post_rule;
DROP POLICY IF EXISTS extra_post_rule_read ON prima.extra_post_rule;
DO $own$
BEGIN
  EXECUTE format('CREATE POLICY extra_posts_owner ON prima.extra_posts FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY extra_post_rule_owner ON prima.extra_post_rule FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$own$;
CREATE POLICY extra_posts_read ON prima.extra_posts FOR SELECT TO prima_app USING (prima.acc_role(current_setting('app.user_id', true), 'read'));
CREATE POLICY extra_post_rule_read ON prima.extra_post_rule FOR SELECT TO prima_app USING (true);
REVOKE ALL ON prima.extra_posts FROM PUBLIC, prima_app;
REVOKE ALL ON prima.extra_post_rule FROM PUBLIC, prima_app;
GRANT SELECT ON prima.extra_posts TO prima_app;
GRANT SELECT ON prima.extra_post_rule TO prima_app;
COMMIT;

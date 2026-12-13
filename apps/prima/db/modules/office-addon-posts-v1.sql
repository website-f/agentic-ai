-- Agentic Office P192 (Fitri, 13 Dec 2026: "why I cant people in some posts?", then "yes proceed"): the credit officer
-- and a Branch Manager are put in, and taken off, on Staff posts (StaffPosts.setAddOn in packages/core/src/staff-posts.ts).
-- Each is one field on the person's own account on top of their post (creditOfficer, branchId); nothing else changes.
--   prima.set_staff_addon  the CEO, the Chief of Staff or the Deputy (acc_role approve) sets either one, with a reason,
--                          never on their own account, a director's, a full-access account, a guard's, an officer's or a
--                          closed account. A Branch Manager runs one open branch of a company they work for, one to a
--                          branch; the credit officer is not also a Branch Manager. Kept in prima.post_changes.
-- Repeat-safe (CREATE OR REPLACE).
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.post_changes') IS NULL OR to_regprocedure('prima.acc_role(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run accounts-access-v1 and staff-posts-v1 before office-addon-posts-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.set_staff_addon(p_id text, p_user text, p_post text, p_on boolean, p_branch text, p_after text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today text := to_char((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD');
  actor jsonb; tgt jsonb; b jsonb; u jsonb; before jsonb := '{}'; f text; row jsonb; other text;
  why text := btrim(coalesce(p_reason, '')); after_post text := coalesce(nullif(btrim(p_after), ''), 'none');
  fields text[] := ARRAY['role','department','itRole','financeRole','financeAccountManager','fwmRole','procRole','actRole','opsTier',
                         'marketingRole','assetRole','leadership','creditOfficer','financeTeam','actTeam','opsSector','areaStates','regionIds','branchId'];
BEGIN
  IF NOT prima.acc_role(me, 'approve') THEN
    RAISE EXCEPTION 'Only the CEO, the Chief of Staff or the Deputy Chief of Staff sets the credit officer and Branch Managers' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^post-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 OR p_post NOT IN ('credit_officer', 'branch_manager') OR p_on IS NULL
     OR length(after_post) > 80 THEN
    RAISE EXCEPTION 'Change id, post or reason (3 to 300) not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  IF tgt IS NULL OR p_user = me OR coalesce(tgt->'integration', 'null'::jsonb) NOT IN ('false'::jsonb, 'null'::jsonb)
     OR tgt->>'role' IN ('site_device', 'guard', 'supervisor', 'director') OR coalesce(tgt->>'opsTier', '') = 'ceo'
     OR (coalesce(tgt->>'accessClosedFrom', '') <> '' AND tgt->>'accessClosedFrom' <= today) THEN
    RAISE EXCEPTION 'This account cannot be given this post' USING ERRCODE = '42501';
  END IF;
  IF p_post = 'credit_officer' THEN
    IF p_on = (coalesce(tgt->>'creditOfficer', 'false') = 'true') THEN
      RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '42501';
    END IF;
    IF p_on AND coalesce(tgt->>'branchId', '') <> '' THEN
      RAISE EXCEPTION 'A Branch Manager is not also the credit officer' USING ERRCODE = '42501';
    END IF;
    u := CASE WHEN p_on THEN tgt || '{"creditOfficer":true}'::jsonb ELSE tgt - 'creditOfficer' END;
  ELSIF p_on THEN
    SELECT data INTO b FROM prima.branches WHERE id = p_branch;
    IF b IS NULL OR coalesce(b->>'status', 'active') = 'closed' THEN
      RAISE EXCEPTION 'Choose an open branch' USING ERRCODE = '42501';
    END IF;
    IF coalesce(tgt->>'branchId', '') = p_branch OR coalesce(tgt->>'creditOfficer', 'false') = 'true'
       OR NOT coalesce(tgt->'companyIds', '[]'::jsonb) ? (b->>'companyId') THEN
      RAISE EXCEPTION 'This person cannot manage this branch' USING ERRCODE = '42501';
    END IF;
    SELECT id INTO other FROM prima.users
     WHERE id <> p_user AND data->>'branchId' = p_branch
       AND (coalesce(data->>'accessClosedFrom', '') = '' OR data->>'accessClosedFrom' > today) LIMIT 1;
    IF other IS NOT NULL THEN
      RAISE EXCEPTION 'The branch has a manager already' USING ERRCODE = '42501';
    END IF;
    u := tgt || jsonb_build_object('branchId', p_branch);
  ELSE
    IF coalesce(tgt->>'branchId', '') = '' THEN
      RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '42501';
    END IF;
    u := tgt - 'branchId';
  END IF;
  FOREACH f IN ARRAY fields LOOP
    IF tgt ? f AND tgt->f <> 'null'::jsonb THEN before := before || jsonb_build_object(f, tgt->f); END IF;
  END LOOP;
  UPDATE prima.users SET data = u WHERE id = p_user;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
    'before', jsonb_build_object('fields', before, 'title', tgt->>'title'),
    'post', CASE WHEN p_on THEN p_post ELSE after_post END, 'title', tgt->>'title', 'detail', '{}'::jsonb,
    'reason', why, 'by', actor->>'name', 'byId', me,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', '[]'::jsonb);
  INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
  RETURN row;
END
$$;
REVOKE ALL ON FUNCTION prima.set_staff_addon(text, text, text, boolean, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.set_staff_addon(text, text, text, boolean, text, text, text) TO prima_app;
COMMIT;

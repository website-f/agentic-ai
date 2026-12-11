-- Agentic Office P189 (Fitri, 11 Dec 2026: "make it the IT, HR, ACTs, CEO and system dev can do add people in each posts";
-- leader posts too: "Everyone who sets posts"; and "syahirah is act manager but the role is global admin but in staff
-- posts the act is empty"). Runs after staff-posts-hr-admin-v1 and office-post-setters-act-v1 (db/office-pending.json).
--
--   prima.acc_leader_templates()  the leader posts Staff posts may fill (LEADER_TEMPLATES in staff-posts.ts): Chairman,
--                          Vice Chairman, COO, Finance Director, CoS, DCoS, ACT Director, Asset Director, OGM, Ops Director.
--   prima.set_staff_post   also fills those posts, and also changes a leader's account; never the CEO's own record, a
--                          director's account, an officer, a device, a feed or a closed account. An office full-access
--                          account (u-off-, director, CEO tier) only takes the post's name (heldPost); its access stays.
--   prima.clear_staff_post the same accounts; for an office full-access account only heldPost comes off.
-- Who may set or clear is as before (post-setters-v1, office-post-setters-act-v1), except that the IT team's changes are
-- written by the ACT Director (or the CoS, DCoS or CEO) who approves their ask. Repeat-safe. No table or grant changes.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.post_hr_admin(text)') IS NULL OR to_regprocedure('prima.clear_staff_post(text,text,text)') IS NULL
     OR coalesce(obj_description(to_regprocedure('prima.post_hr_admin(text)'), 'pg_proc'), '') NOT LIKE 'office-post-setters-act-v1%' THEN
    RAISE EXCEPTION 'Run staff-posts-hr-admin-v1 and office-post-setters-act-v1 before office-leader-posts-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.acc_leader_templates() RETURNS TABLE(key text, shape jsonb) LANGUAGE sql IMMUTABLE AS $$
 SELECT * FROM (VALUES
  ('chairman', '{"role":"pwvsb_officer","leadership":"chairman"}'::jsonb),
  ('vice_chairman', '{"role":"pwvsb_officer","leadership":"vice_chairman"}'::jsonb),
  ('coo', '{"role":"pwvsb_officer","department":"operations","opsTier":"coo"}'::jsonb),
  ('finance_director', '{"role":"pwvsb_officer","leadership":"finance_director"}'::jsonb),
  ('cos', '{"role":"pwvsb_officer","department":"chief_of_staff","leadership":"cos"}'::jsonb),
  ('deputy_cos', '{"role":"pwvsb_officer","department":"chief_of_staff","leadership":"deputy_cos"}'::jsonb),
  ('act_director', '{"role":"pwvsb_officer","department":"audit","actRole":"lead"}'::jsonb),
  ('asset_director', '{"role":"pwvsb_officer","department":"asset","assetRole":"director"}'::jsonb),
  ('ogm', '{"role":"pwvsb_officer","department":"operations","opsTier":"ogm"}'::jsonb),
  ('ops_director', '{"role":"pwvsb_officer","department":"operations","opsTier":"ops_director"}'::jsonb)
 ) AS t(key, shape)
$$;
REVOKE ALL ON FUNCTION prima.acc_leader_templates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.acc_leader_templates() TO prima_app;

CREATE OR REPLACE FUNCTION prima.set_staff_post(p_id text, p_user text, p_post text, p_detail jsonb, p_title text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  actor jsonb; tgt jsonb; shape jsonb; is_full boolean; u jsonb; before jsonb := '{}'; f text; office boolean; ended jsonb := '[]'; row jsonb;
  ttl text := btrim(coalesce(p_title, '')); why text := btrim(coalesce(p_reason, '')); d jsonb := coalesce(p_detail, '{}');
  fields text[] := ARRAY['role','department','itRole','financeRole','financeAccountManager','fwmRole','procRole','actRole','opsTier',
                         'marketingRole','assetRole','leadership','creditOfficer','financeTeam','actTeam','opsSector','areaStates','regionIds'];
BEGIN
  -- The CoS, the DCoS or the CEO; or the HR Administrator for a post that handles no money, pay, stock or controlled
  -- items (MONEY_POSTS in packages/core/src/integrity.ts). A money post the HR Administrator asks for is confirmed and
  -- written here by one of the CoS, DCoS or CEO.
  IF NOT (prima.acc_role(me, 'approve') OR (prima.post_hr_admin(me) AND NOT p_post = ANY (prima.post_money_keys()))) THEN
    RAISE EXCEPTION 'Only the Chief of Staff, the Deputy Chief of Staff, the CEO or the HR Administrator sets staff posts' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^post-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 OR length(ttl) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'Change id, reason (3 to 300) or title (2 to 160) not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  -- The IT team asks; the ACT Director (or the CoS, DCoS or CEO) writes it (itAsksForPosts in staff-posts.ts).
  IF NOT prima.acc_role(me, 'approve') AND actor->>'department' = 'it' THEN
    RAISE EXCEPTION 'The ACT Director approves the IT team''s post changes' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  is_full := p_user LIKE 'u-off-%' AND tgt->>'role' = 'director' AND tgt->>'opsTier' = 'ceo';
  IF tgt IS NULL OR p_user = me OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
     OR tgt->>'role' IN ('site_device','guard','supervisor')
     OR (NOT is_full AND (tgt->>'role' = 'director' OR coalesce(tgt->>'opsTier','') IN ('ceo','patrol')))
     OR coalesce(tgt->>'creditOfficer','false') = 'true'
     OR coalesce(tgt->>'branchId','') <> '' OR coalesce(tgt->>'corpSecretary','false') = 'true'
     OR EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.data->>'headId' = p_user)
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(today, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'This account''s post is not set here' USING ERRCODE = '42501';
  END IF;
  SELECT t.shape INTO shape FROM prima.acc_templates() t WHERE t.key = p_post;
  IF shape IS NULL THEN SELECT l.shape INTO shape FROM prima.acc_leader_templates() l WHERE l.key = p_post; END IF;
  IF shape IS NULL THEN RAISE EXCEPTION 'Not a post Prima can set (is its add-on module installed?)' USING ERRCODE = '42501'; END IF;
  IF is_full THEN
    -- An office full-access account takes the post's name only (heldPost); its access stays the office's full access.
    IF p_post = 'ceo' THEN RAISE EXCEPTION 'The CEO post stays the CEO''s own' USING ERRCODE = '42501'; END IF;
    u := tgt || jsonb_build_object('heldPost', p_post, 'title', ttl);
    IF u = tgt THEN RAISE EXCEPTION 'Already holds this post' USING ERRCODE = '42501'; END IF;
    UPDATE prima.users SET data = u WHERE id = p_user;
    row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
      'before', jsonb_build_object('fields', jsonb_strip_nulls(jsonb_build_object('heldPost', tgt->'heldPost')), 'title', tgt->>'title'),
      'post', p_post, 'title', ttl, 'detail', d, 'reason', why, 'by', actor->>'name', 'byId', me,
      'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', '[]'::jsonb);
    INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
    RETURN row;
  END IF;
  office := shape->>'role' IN ('company_manager','admin_exec');
  FOREACH f IN ARRAY fields LOOP
    IF tgt ? f THEN before := before || jsonb_build_object(f, tgt->f); END IF;
  END LOOP;
  u := (tgt - fields) || shape || jsonb_build_object('title', ttl);
  IF office THEN
    IF NOT EXISTS (SELECT 1 FROM prima.companies WHERE id = d->>'companyId')
       OR d->>'companyId' IN ('pwvsb','merdeka','goodwill','sasateam','pgl') THEN
      RAISE EXCEPTION 'Choose the licensed company for a company office post' USING ERRCODE = '42501';
    END IF;
    u := u || jsonb_build_object('companyIds', jsonb_build_array(d->>'companyId'));
  ELSIF tgt->>'role' IN ('company_manager','admin_exec') THEN
    u := u || jsonb_build_object('companyIds', '[]'::jsonb);
  END IF;
  IF shape ? 'financeRole' THEN
    IF coalesce(d->>'financeTeam','') !~ '^[1-7]$' THEN RAISE EXCEPTION 'Finance team 1 to 7' USING ERRCODE = '42501'; END IF;
    u := u || jsonb_build_object('financeTeam', (d->>'financeTeam')::int);
  END IF;
  IF shape->>'actRole' IN ('auditor','enforcement') THEN
    IF coalesce(d->>'actTeam','') NOT IN ('1','2') THEN RAISE EXCEPTION 'ACT team 1 or 2' USING ERRCODE = '42501'; END IF;
    u := u || jsonb_build_object('actTeam', (d->>'actTeam')::int);
  END IF;
  IF shape->>'opsTier' IN ('om','regional') THEN
    IF d->>'opsSector' IS NOT NULL THEN
      IF d->>'opsSector' NOT IN ('government','private') THEN RAISE EXCEPTION 'Side' USING ERRCODE = '42501'; END IF;
      u := u || jsonb_build_object('opsSector', d->>'opsSector');
    END IF;
    IF jsonb_typeof(d->'regionIds') <> 'array' OR jsonb_array_length(d->'regionIds') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'regionIds') r WHERE jsonb_typeof(r) <> 'string') THEN
      RAISE EXCEPTION 'Regions' USING ERRCODE = '42501';
    END IF;
    u := u || jsonb_build_object('regionIds', d->'regionIds');
  END IF;
  IF shape->>'opsTier' = 'om' THEN
    IF jsonb_typeof(d->'areaStates') <> 'array' OR jsonb_array_length(d->'areaStates') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'areaStates') r WHERE jsonb_typeof(r) <> 'string') THEN
      RAISE EXCEPTION 'States' USING ERRCODE = '42501';
    END IF;
    u := u || jsonb_build_object('areaStates', d->'areaStates');
  END IF;
  IF u = tgt THEN RAISE EXCEPTION 'Already holds this post' USING ERRCODE = '42501'; END IF;
  UPDATE prima.users SET data = u WHERE id = p_user;
  IF office THEN
    WITH e AS (
      UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', to_jsonb(greatest(to_char(today - 1, 'YYYY-MM-DD'), data->>'validFrom')))
       WHERE data->>'userId' = p_user AND data->>'validTo' >= to_char(today, 'YYYY-MM-DD') RETURNING id)
    SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY id), '[]') INTO ended FROM e;
  END IF;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
    'before', jsonb_build_object('fields', before, 'title', tgt->>'title'), 'post', p_post, 'title', ttl, 'detail', d,
    'reason', why, 'by', actor->>'name', 'byId', me, 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', ended);
  INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
  RETURN row;
END $$;
REVOKE ALL ON FUNCTION prima.set_staff_post(text,text,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.set_staff_post(text,text,text,jsonb,text,text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.clear_staff_post(p_id text, p_user text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  actor jsonb; tgt jsonb; u jsonb; is_full boolean; before jsonb := '{}'; f text; office boolean; ended jsonb := '[]'; row jsonb;
  why text := btrim(coalesce(p_reason, ''));
  fields text[] := ARRAY['role','department','itRole','financeRole','financeAccountManager','fwmRole','procRole','actRole','opsTier',
                         'marketingRole','assetRole','leadership','creditOfficer','financeTeam','actTeam','opsSector','areaStates','regionIds'];
BEGIN
  IF NOT (prima.acc_role(me, 'approve') OR (prima.post_hr_admin(me) AND cardinality(prima.post_money_keys()) = 0)) THEN
    RAISE EXCEPTION 'Only the Chief of Staff, the Deputy Chief of Staff, the CEO or staff the ACT Director switched on take people out of posts' USING ERRCODE = '42501';
  END IF;
  IF p_id !~ '^post-[0-9a-f]{16}$' OR length(why) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Change id or reason (3 to 300) not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  -- The IT team asks; the ACT Director (or the CoS, DCoS or CEO) writes it (itAsksForPosts in staff-posts.ts).
  IF NOT prima.acc_role(me, 'approve') AND actor->>'department' = 'it' THEN
    RAISE EXCEPTION 'The ACT Director approves the IT team''s post changes' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  is_full := p_user LIKE 'u-off-%' AND tgt->>'role' = 'director' AND tgt->>'opsTier' = 'ceo';
  IF tgt IS NULL OR p_user = me OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
     OR tgt->>'role' IN ('site_device','guard','supervisor')
     OR (NOT is_full AND (tgt->>'role' = 'director' OR coalesce(tgt->>'opsTier','') IN ('ceo','patrol')))
     OR coalesce(tgt->>'creditOfficer','false') = 'true'
     OR coalesce(tgt->>'branchId','') <> '' OR coalesce(tgt->>'corpSecretary','false') = 'true'
     OR EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.data->>'headId' = p_user)
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(today, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'This account''s post is not set here' USING ERRCODE = '42501';
  END IF;
  IF is_full THEN
    -- An office full-access account: only its post's name (heldPost) comes off; its full access stays.
    IF NOT tgt ? 'heldPost' THEN RAISE EXCEPTION 'Holds no post' USING ERRCODE = '42501'; END IF;
    UPDATE prima.users SET data = tgt - 'heldPost' WHERE id = p_user;
    row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
      'before', jsonb_build_object('fields', jsonb_build_object('heldPost', tgt->'heldPost'), 'title', tgt->>'title'),
      'post', 'none', 'title', tgt->>'title', 'detail', '{}'::jsonb, 'reason', why, 'by', actor->>'name', 'byId', me,
      'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', '[]'::jsonb);
    INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
    RETURN row;
  END IF;
  office := tgt->>'role' IN ('company_manager','admin_exec');
  FOREACH f IN ARRAY fields LOOP
    IF tgt ? f THEN before := before || jsonb_build_object(f, tgt->f); END IF;
  END LOOP;
  u := (tgt - fields) || jsonb_build_object('role', 'pwvsb_officer', 'title', 'Staff');
  IF office THEN u := u || jsonb_build_object('companyIds', '[]'::jsonb); END IF;
  IF u = tgt THEN RAISE EXCEPTION 'Holds no post' USING ERRCODE = '42501'; END IF;
  UPDATE prima.users SET data = u WHERE id = p_user;
  IF office THEN
    WITH e AS (
      UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', to_jsonb(greatest(to_char(today - 1, 'YYYY-MM-DD'), data->>'validFrom')))
       WHERE data->>'userId' = p_user AND data->>'validTo' >= to_char(today, 'YYYY-MM-DD') RETURNING id)
    SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY id), '[]') INTO ended FROM e;
  END IF;
  row := jsonb_build_object('id', p_id, 'userId', p_user, 'name', tgt->>'name',
    'before', jsonb_build_object('fields', before, 'title', tgt->>'title'), 'post', 'none', 'title', 'Staff', 'detail', '{}'::jsonb,
    'reason', why, 'by', actor->>'name', 'byId', me, 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'endedGrants', ended);
  INSERT INTO prima.post_changes (id, data) VALUES (p_id, row);
  RETURN row;
END $$;
REVOKE ALL ON FUNCTION prima.clear_staff_post(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.clear_staff_post(text,text,text) TO prima_app;
COMMIT;

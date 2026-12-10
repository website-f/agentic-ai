-- The HR Administrator also sets staff posts (Fauzan, 9 Dec 2026: "Let hr admin also do this").
-- Replaces prima.set_staff_post from staff-posts-v1 with one change: besides the Chief of Staff, the Deputy Chief of Staff
-- and the CEO (prima.acc_role 'approve'), the HR Administrator (PWVSB HR, role pwvsb_officer, department hr, access
-- open) may set a post, except a post that handles money, pay, stock or controlled items. Those (MONEY_POSTS in
-- packages/core/src/integrity.ts, listed in prima.post_money_keys below) the HR Administrator only asks for, through
-- the integrity check; one of the CoS, DCoS or CEO confirms and writes it. Every other rule of the function is unchanged:
-- never one's own post, never a leader's, a reason, the post change row and the company access lines ended.
-- Job description lines, planned numbers, sectors and added posts stay with the CoS, DCoS or CEO.
-- Optional module, preparation only. NOT on db/release-manifest.json. Run AFTER staff-posts-v1. Repeat-safe.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.set_staff_post(text,text,text,jsonb,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Run staff-posts-v1 (after accounts-access-v1) before staff-posts-hr-admin-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.post_money_keys() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company_manager','admin_exec','hr','finance_staff','finance_leader','finance_deputy','finance_data_entry','finance_account_manager','fwm_manager','fwm_deputy','fwm_executive','proc_manager','proc_executive','proc_storekeeper','act_manager','act_auditor','act_enforcement','arms_control','asset_staff']::text[]
$$;
REVOKE ALL ON FUNCTION prima.post_money_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_money_keys() TO prima_app;

CREATE OR REPLACE FUNCTION prima.post_hr_admin(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, prima AS $$
 SELECT coalesce(bool_or(
   coalesce(u.data->'integration','null'::jsonb) IN ('false'::jsonb,'null'::jsonb)
   AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'hr'
   AND (coalesce(u.data->>'accessClosedFrom','') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD'))), false)
 FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_hr_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_hr_admin(text) TO prima_app;

CREATE OR REPLACE FUNCTION prima.set_staff_post(p_id text, p_user text, p_post text, p_detail jsonb, p_title text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  actor jsonb; tgt jsonb; shape jsonb; u jsonb; before jsonb := '{}'; f text; office boolean; ended jsonb := '[]'; row jsonb;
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
  SELECT data INTO tgt FROM prima.users WHERE id = p_user FOR UPDATE;
  IF tgt IS NULL OR p_user = me OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
     OR tgt->>'role' IN ('director','site_device','guard','supervisor') OR coalesce(tgt->>'leadership','') <> ''
     OR coalesce(tgt->>'opsTier','') IN ('ceo','coo','ogm','ops_director','patrol')
     OR tgt->>'actRole' = 'lead' OR tgt->>'assetRole' = 'director' OR coalesce(tgt->>'creditOfficer','false') = 'true'
     OR coalesce(tgt->>'branchId','') <> '' OR coalesce(tgt->>'corpSecretary','false') = 'true'
     OR EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.data->>'headId' = p_user)
     OR (coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(today, 'YYYY-MM-DD')) THEN
    RAISE EXCEPTION 'This account''s post is not set here' USING ERRCODE = '42501';
  END IF;
  SELECT t.shape INTO shape FROM prima.acc_templates() t WHERE t.key = p_post;
  IF shape IS NULL THEN RAISE EXCEPTION 'Not a post Prima can set (is its add-on module installed?)' USING ERRCODE = '42501'; END IF;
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
COMMIT;

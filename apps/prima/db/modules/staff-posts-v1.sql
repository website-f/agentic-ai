-- Staff posts (Fauzan, 28 Nov 2026: "Staff mapping so we can set what staff for what post. What it need to do. What
-- staff underhim"; decision card 28 Nov 2026: "HR Director or CEO sets directly"). Separate reviewed module; never run
-- implicitly during startup. NOT on db/release-manifest.json: Fauzan runs it with the other modules after the merge,
-- AFTER accounts-access-v1 (it uses prima.acc_role and prima.acc_templates; run marketing-accounts-v1 and
-- finance-account-manager-v1 first too if those posts should be settable). Repeat-safe.
--
-- A post is the set of job fields on an account (role, department, itRole, financeRole, ...), the same fields every
-- screen and approval already checks; the kinds of post are prima.acc_templates(). This module adds:
--   prima.post_changes     one row per post change, kept for good (who, from what fields, to what post, why, by whom).
--                          The app role reads it (central HR, the HR Director and the group leaders, as the whole
--                          org chart) and never writes it: prima.set_staff_post does.
--   prima.post_notes       HR's own job description lines per post, written by the Chief of Staff, the Deputy Chief of
--                          Staff or the CEO as themselves. Readable by every signed-in person (job descriptions only).
--   prima.post_sectors     company sectors (Fauzan, 28 Nov 2026: "We create sector head direct to ceo. Sector head
--                          cover 5 companies head. Sector head is also companies head"): name, at most 5 licensed
--                          companies, one sector per company, and the head (the Company Manager of one of them). Written
--                          only by the Chief of Staff, the Deputy or the CEO as themselves; readable by every signed-in
--                          person (ids and names only), because the chart lines are read from it.
--   prima.post_plans       planned numbers per post set in the app (structure comparison point 7), same writers.
--   prima.set_staff_post   the ONLY way the app changes a person's post. The Chief of Staff, the Deputy or the CEO sets
--                          it straight away with a reason. Checked here again: never their own account, never the CEO's,
--                          a leader's, a system feed's, a device's, a guard's or an officer's, never a closed account,
--                          never a post set by its own decision (ACT Director, Asset Director, credit officer, branch
--                          manager); only a kind of account from prima.acc_templates(); the details each post needs.
--                          Every job field is cleared and the post's fields set. Moving into a company office post sets
--                          the one company and ends the person's company access lines (office staff see their own
--                          company only). Named unit heads and org chart lines are not changed.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.acc_role(text,text)') IS NULL OR to_regprocedure('prima.acc_templates()') IS NULL THEN
    RAISE EXCEPTION 'Run accounts-access-v1 before staff-posts-v1';
  END IF;
END
$need$;

CREATE TABLE IF NOT EXISTS prima.post_changes (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_changes_id CHECK (data->>'id' = id),
  CONSTRAINT post_changes_not_self CHECK (data->>'userId' <> data->>'byId')
);
CREATE TABLE IF NOT EXISTS prima.post_sectors (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_sectors_id CHECK (data->>'id' = id AND id ~ '^sector-[a-z0-9-]{1,40}$'),
  CONSTRAINT post_sectors_companies CHECK (jsonb_typeof(data->'companyIds') = 'array'
    AND jsonb_array_length(data->'companyIds') BETWEEN 1 AND 5)
);
CREATE TABLE IF NOT EXISTS prima.post_plans (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_plans_id CHECK (data->>'id' = id),
  CONSTRAINT post_plans_numbers CHECK (jsonb_typeof(data->'min') = 'number' AND jsonb_typeof(data->'max') = 'number'
    AND (data->>'min')::numeric >= 0 AND (data->>'max')::numeric >= (data->>'min')::numeric AND (data->>'max')::numeric <= 5000)
);
-- A company sits in one sector only, and a person heads one sector only (checked again by the sector trigger below).
CREATE OR REPLACE FUNCTION prima.post_sectors_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE head jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  IF EXISTS (SELECT 1 FROM prima.post_sectors s, jsonb_array_elements_text(s.data->'companyIds') c
             WHERE s.id <> NEW.id AND c IN (SELECT jsonb_array_elements_text(NEW.data->'companyIds'))) THEN
    RAISE EXCEPTION 'A company sits in one sector only' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(NEW.data->'companyIds') c
             WHERE c IN ('pwvsb','merdeka','goodwill','sasateam','pgl') OR NOT EXISTS (SELECT 1 FROM prima.companies x WHERE x.id = c)) THEN
    RAISE EXCEPTION 'A sector holds licensed companies only' USING ERRCODE = '42501';
  END IF;
  IF coalesce(NEW.data->>'headId', '') <> '' THEN
    SELECT data INTO head FROM prima.users WHERE id = NEW.data->>'headId';
    IF head IS NULL OR head->>'role' <> 'company_manager' OR NOT (NEW.data->'companyIds') ? (head->'companyIds'->>0)
       OR (coalesce(head->>'accessClosedFrom','') <> '' AND head->>'accessClosedFrom' <= to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD')) THEN
      RAISE EXCEPTION 'The sector head must be the Company Manager of one of the sector''s companies' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM prima.post_sectors s WHERE s.id <> NEW.id AND s.data->>'headId' = NEW.data->>'headId') THEN
      RAISE EXCEPTION 'This person already heads another sector' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prima.post_sectors_check() FROM PUBLIC;
DROP TRIGGER IF EXISTS post_sectors_check ON prima.post_sectors;
CREATE TRIGGER post_sectors_check BEFORE INSERT OR UPDATE ON prima.post_sectors FOR EACH ROW EXECUTE FUNCTION prima.post_sectors_check();
CREATE TABLE IF NOT EXISTS prima.post_notes (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_notes_id CHECK (data->>'id' = id),
  CONSTRAINT post_notes_lines CHECK (jsonb_typeof(data->'lines') = 'array' AND jsonb_array_length(data->'lines') <= 20)
);

-- Who may read the post history: the group leaders, the HR Director and central HR (as the whole org chart). Not IT.
CREATE OR REPLACE FUNCTION prima.post_reader(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, prima AS $$
 SELECT coalesce((SELECT bool_or(
   coalesce(u.data->'integration','null'::jsonb) IN ('false'::jsonb,'null'::jsonb)
   AND (coalesce(u.data->>'accessClosedFrom','') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD'))
   AND (u.data->>'role' = 'director' OR (u.data->>'role' = 'pwvsb_officer' AND (u.data->>'opsTier' IN ('ceo','coo') OR coalesce(u.data->>'leadership','') <> ''
        OR u.data->>'department' = 'hr' OR (u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead')))))
   FROM prima.users u WHERE u.id = uid), false)
$$;
REVOKE ALL ON FUNCTION prima.post_reader(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_reader(text) TO prima_app;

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
  IF NOT prima.acc_role(me, 'approve') THEN
    RAISE EXCEPTION 'Only the Chief of Staff, the Deputy Chief of Staff or the CEO sets staff posts' USING ERRCODE = '42501';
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

DO $install$
BEGIN
  ALTER TABLE prima.post_changes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_changes FORCE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_notes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_notes FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS post_changes_owner ON prima.post_changes;
  DROP POLICY IF EXISTS post_changes_read ON prima.post_changes;
  DROP POLICY IF EXISTS post_notes_owner ON prima.post_notes;
  DROP POLICY IF EXISTS post_notes_read ON prima.post_notes;
  DROP POLICY IF EXISTS post_notes_insert ON prima.post_notes;
  DROP POLICY IF EXISTS post_notes_update ON prima.post_notes;
  ALTER TABLE prima.post_sectors ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_sectors FORCE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_plans ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_plans FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS post_sectors_owner ON prima.post_sectors;
  DROP POLICY IF EXISTS post_sectors_read ON prima.post_sectors;
  DROP POLICY IF EXISTS post_sectors_insert ON prima.post_sectors;
  DROP POLICY IF EXISTS post_sectors_update ON prima.post_sectors;
  DROP POLICY IF EXISTS post_plans_owner ON prima.post_plans;
  DROP POLICY IF EXISTS post_plans_read ON prima.post_plans;
  DROP POLICY IF EXISTS post_plans_insert ON prima.post_plans;
  DROP POLICY IF EXISTS post_plans_update ON prima.post_plans;
  EXECUTE format('CREATE POLICY post_sectors_owner ON prima.post_sectors FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY post_plans_owner ON prima.post_plans FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  REVOKE ALL ON prima.post_sectors FROM PUBLIC, prima_app;
  REVOKE ALL ON prima.post_plans FROM PUBLIC, prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.post_sectors TO prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.post_plans TO prima_app;
  CREATE POLICY post_sectors_read ON prima.post_sectors FOR SELECT TO prima_app USING (true);
  CREATE POLICY post_sectors_insert ON prima.post_sectors FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  CREATE POLICY post_sectors_update ON prima.post_sectors FOR UPDATE TO prima_app
    USING (prima.acc_role(current_setting('app.user_id', true), 'approve'))
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  CREATE POLICY post_plans_read ON prima.post_plans FOR SELECT TO prima_app USING (true);
  CREATE POLICY post_plans_insert ON prima.post_plans FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  CREATE POLICY post_plans_update ON prima.post_plans FOR UPDATE TO prima_app
    USING (prima.acc_role(current_setting('app.user_id', true), 'approve'))
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  EXECUTE format('CREATE POLICY post_changes_owner ON prima.post_changes FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY post_notes_owner ON prima.post_notes FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  REVOKE ALL ON prima.post_changes FROM PUBLIC, prima_app;
  REVOKE ALL ON prima.post_notes FROM PUBLIC, prima_app;
  GRANT SELECT ON prima.post_changes TO prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.post_notes TO prima_app;
  CREATE POLICY post_changes_read ON prima.post_changes FOR SELECT TO prima_app USING (prima.post_reader(current_setting('app.user_id', true)));
  CREATE POLICY post_notes_read ON prima.post_notes FOR SELECT TO prima_app USING (true);
  CREATE POLICY post_notes_insert ON prima.post_notes FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
  CREATE POLICY post_notes_update ON prima.post_notes FOR UPDATE TO prima_app
    USING (prima.acc_role(current_setting('app.user_id', true), 'approve'))
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND prima.acc_role(current_setting('app.user_id', true), 'approve'));
END
$install$;
COMMIT;

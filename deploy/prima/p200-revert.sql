-- =====================================================================================================================
-- P200 Prima live DB: take the office's own database objects out so the database is upstream b6f1ae07's (staging set),
-- KEEPING ALL DATA. NOT EXECUTED. Written 16 Dec 2026 from a read-only look at live (agentic-prima-db-1) + upstream
-- b6f1ae07 + office worktree p193 a38b52ac. Full reasoning: db-modules.md (same folder).
--
-- What live looked like (16 Dec 2026, read-only):
--   * schema_info.migration_sha256 = c5d8867d... (the OFFICE 001_init.sql: upstream's + 7 P81 tables + 1 index).
--     Upstream b6f1ae07 needs 970b976b... -> upstream prima-api refuses to start (assertSchemaCurrent) until upstream's
--     db-setup runs once (it re-runs upstream 001_init, additive only, and restamps). That is STEP 4 below, not SQL.
--   * Every fingerprinted release module passes upstream's fingerprint check as live is now (simulated with upstream
--     MODULE_FINGERPRINTS/MODULE_OVERLAYS on a dump of FINGERPRINT_QUERY: 22/22 ok). The 10 hand-checked release
--     modules pass today under the office API, whose readiness code is byte-identical to upstream's.
--   * 239 of 255 prima functions are byte-identical to upstream's last definition. Different: 3 upstream functions
--     replaced by office modules (set_staff_post, post_hr_admin, post_act_head), 11 office-only functions,
--     it_operations_guard (base version; upstream accepts it), gate_entry_lock (correct while gate-home-v1 is not in).
--   * Office-only triggers: users.act_director_one_holder, users.person_name_format, people.person_name_format,
--     receipt_marks.receipt_marks_guard. Office-only policy on an upstream table: it_access_requests.mw_owner
--     (upstream's newer more-walls-v1 uses mw_owner_read, missing on live). Extra grant: SELECT on acting_heads to prima_api.
--
-- HOW TO RUN (in the deploy window, after a backup, with prima-api stopped so nothing writes meanwhile):
--   STEP 1  backup:  docker exec agentic-prima-db-1 pg_dumpall -U prima_super --clean --if-exists | gzip -9 > /root/backups/prima-pre-p200-$(date -u +%Y%m%dT%H%M%SZ).sql.gz
--   STEP 2  stop:    docker compose ... --profile prima stop prima-api   (and do NOT let the OLD prima-setup run again:
--                    it re-creates office modules whose marker is gone, e.g. office-act-one-holder, office-name-format)
--   STEP 3  this file, as the superuser (the guards need to see rows behind forced row security; DDL then runs as the
--           schema owner so ownership and "TO current_user" policies match what the modules make):
--             docker exec -i agentic-prima-db-1 psql -U prima_super -d prima -v ON_ERROR_STOP=1 < db-revert-plan.sql
--   STEP 4  deploy the new image (apps/prima = upstream b6f1ae07) with the reworked prima-setup: upstream db-setup
--           (restamps base 970b976b), module-install of the 32 release modules (all "already_installed"), then the
--           upstream off-list (ops/staging-catch-up/off-list.json) -> installs only extra-post-unlink-v1 (see STEP 5).
--   STEP 5  only if the new prima-setup does not run the off-list: run upstream db/modules/extra-post-unlink-v1.sql
--           once as prima_owner (file holds its own BEGIN/COMMIT):
--             { echo "SET ROLE prima_owner;"; cat extra-post-unlink-v1.sql; } | docker exec -i agentic-prima-db-1 psql -U prima_super -d prima -v ON_ERROR_STOP=1
--   STEP 6  verify (bottom of this file) and run upstream's read-only check in the new image:
--             docker compose ... run --rm --no-deps prima-api node dist/src/release-check.js   (as prima_api)
-- =====================================================================================================================

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. Guards (as the superuser, who sees every row). Stop with nothing changed if live is not what was looked at.
-- ---------------------------------------------------------------------------------------------------------------------
DO $guard$
DECLARE n bigint; t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM prima.schema_info WHERE id = 1 AND migration_sha256 IN
       ('c5d8867df97f9535a3f447bdb6e1823e2cd783ad80ea4969edd71f5dc9fedd81',   -- office 001_init (today)
        '970b976babec96f85f2a7952fff027a9978eee76f86e19ac07b08cd3947771da')) THEN -- upstream 001_init
    RAISE EXCEPTION 'P200: unexpected base schema stamp; nothing changed';
  END IF;
  -- Tables this plan drops must be empty (16 Dec 2026: all 0 rows).
  FOREACH t IN ARRAY ARRAY['item_label_prints','item_sql_books','item_sync_batches','item_sql_snapshots','item_counters',
                           'item_scan_denials','receipt_marks','org_units'] LOOP
    IF to_regclass('prima.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM prima.%I', t) INTO n;
      IF n > 0 THEN RAISE EXCEPTION 'P200: prima.% holds % rows; nothing changed (export it or keep it, then edit this plan)', t, n; END IF;
    END IF;
  END LOOP;
  -- Restoring item-register-v1's narrower checks needs no row using the v2-only values (16 Dec 2026: item tables empty).
  IF EXISTS (SELECT 1 FROM prima.item_units WHERE data->>'state' = 'laundry')
     OR EXISTS (SELECT 1 FROM prima.item_docs WHERE data->>'kind' IN ('sql_receipt','book_evidence')) THEN
    RAISE EXCEPTION 'P200: item rows use item-register-v2 values; nothing changed';
  END IF;
END
$guard$;

SET LOCAL ROLE prima_owner;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Upstream function bodies back (office modules had replaced them). Exact text of upstream b6f1ae07.
--    1a. set_staff_post  <- db/modules/staff-posts-hr-admin-v1.sql  (replaced by office-leader-posts-v1, P189:
--        leader posts, heldPost on office full-access accounts, IT changes written by the approver)
-- ---------------------------------------------------------------------------------------------------------------------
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

-- 1b. post_act_head  <- db/modules/post-setters-v1.sql  (replaced by office-act-tune-v1, P190: also a global admin's
--     u-off- account holding heldPost act_director). NOTE: upstream counts only a pwvsb_officer in audit with actRole
--     'lead'; live has NO such account today (0), so after this only the CEO (act-director-v1's guard) changes the post
--     setters until the CEO names the ACT Director with prima.set_act_director.
CREATE OR REPLACE FUNCTION prima.post_act_head(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead'
    AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_act_head(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_act_head(text) TO prima_app;
COMMENT ON FUNCTION prima.post_act_head(text) IS NULL;

-- 1c. post_hr_admin  <- db/modules/post-setters-v1.sql  (replaced by office-post-setters-act-v1, P188: the ACT Director
--     always sets posts)
CREATE OR REPLACE FUNCTION prima.post_hr_admin(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
 SELECT coalesce(bool_or(
   coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
   AND u.data->>'role' = 'pwvsb_officer'
   AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))
   AND ((coalesce((s.data->>'hrAdmin')::boolean, true) AND u.data->>'department' = 'hr')
     OR (coalesce((s.data->>'itTeam')::boolean, true) AND u.data->>'department' = 'it')
     OR coalesce(s.data->'userIds', '[]'::jsonb) ? u.id)), false)
 FROM prima.users u LEFT JOIN prima.post_setters s ON s.id = 'post-setters' WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_hr_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_hr_admin(text) TO prima_app;
COMMENT ON FUNCTION prima.post_hr_admin(text) IS NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Office triggers off upstream tables (the 14 Dec stop came from one of these on staff_directory; users and people are
--    base tables, so the release check does not see them, but upstream behaviour differs while they are there).
--    The names they already formatted stay formatted (data is kept).
-- ---------------------------------------------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS act_director_one_holder ON prima.users;      -- office-act-one-holder-v1 (P195)
DROP TRIGGER IF EXISTS person_name_format ON prima.users;           -- office-name-format-v1 (P197)
DROP TRIGGER IF EXISTS person_name_format ON prima.people;          -- office-name-format-v1 (P197)
DROP TRIGGER IF EXISTS person_name_format ON prima.staff_directory; -- earlier copy (already gone on live)

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Office-only functions (no upstream file defines them; nothing upstream calls them). No CASCADE: a hidden
--    dependency stops the plan instead of taking something else with it.
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS prima.act_director_one_holder();                                  -- office-act-one-holder-v1
DROP FUNCTION IF EXISTS prima.person_name_trigger();                                      -- office-name-format-v1
DROP FUNCTION IF EXISTS prima.person_name_format(text);                                   -- office-name-format-v1
DROP FUNCTION IF EXISTS prima.acc_leader_templates();                                     -- office-leader-posts-v1
DROP FUNCTION IF EXISTS prima.clear_staff_post(text,text,text);                           -- office-staff-posts-clear-v1 (+ P188/P189 bodies)
DROP FUNCTION IF EXISTS prima.set_staff_addon(text,text,text,boolean,text,text,text);     -- office-addon-posts-v1
DROP FUNCTION IF EXISTS prima.apply_account_close(text);                                  -- office-accounts-close-v1
DROP FUNCTION IF EXISTS prima.office_posts_only();                                        -- office-posts-only-v1 (marker only)

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. it_access_requests: upstream's current more-walls-v1 keeps the owner's read as mw_owner_read (FOR SELECT TO owner);
--    the office's office-mw-owner-read-v1 made mw_owner (FOR ALL TO owner). New one first, then the office one, so the
--    IT clean-up / procurement / rental readiness (owner_read on forced dependencies) never sees a gap.
-- ---------------------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS mw_owner_read ON prima.it_access_requests;
DO $$ BEGIN
  EXECUTE format('CREATE POLICY mw_owner_read ON prima.it_access_requests FOR SELECT TO %I USING (true)', current_user);
END $$;
DROP POLICY IF EXISTS mw_owner ON prima.it_access_requests;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The API login's extra read (office-login-reads-v1, P151). Upstream reads acting_heads as prima_app (db.ts asUser),
--    and db-setup grants prima_api only users, grants and schema_info.
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE SELECT ON prima.acting_heads FROM prima_api;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. item-register-v2 (office P85, was on the OFFICE release manifest as item_register_v2): six empty tables out, and
--    item-register-v1's own checks back on the first part. Upstream's item_register readiness and module-install do
--    not look at these, so this is parity, not a start-up need.
-- ---------------------------------------------------------------------------------------------------------------------
DROP TABLE IF EXISTS prima.item_label_prints, prima.item_sql_books, prima.item_sync_batches, prima.item_sql_snapshots,
                     prima.item_counters, prima.item_scan_denials;
ALTER TABLE prima.item_units DROP CONSTRAINT IF EXISTS item_units_state;
ALTER TABLE prima.item_units ADD CONSTRAINT item_units_state CHECK (data->>'state' IN ('quarantine','available','reserved','in_transit','with_person','at_site','repair','missing','lost','disposed'));
ALTER TABLE prima.item_docs DROP CONSTRAINT IF EXISTS item_docs_mime;
ALTER TABLE prima.item_docs ADD CONSTRAINT item_docs_mime CHECK (data->>'mime' IN ('application/pdf','image/jpeg','image/png') AND data->>'kind' IN ('invoice','payment_slip','acknowledgement'));
ALTER TABLE prima.item_units DROP CONSTRAINT IF EXISTS item_units_label_gen;
ALTER TABLE prima.item_sync_jobs DROP CONSTRAINT IF EXISTS item_sync_jobs_shape;
ALTER TABLE prima.item_uniform_records DROP CONSTRAINT IF EXISTS item_uniform_records_sen;
DROP INDEX IF EXISTS prima.item_movements_ref_unique;
DROP INDEX IF EXISTS prima.item_movements_commercial_ref_unique;
DROP INDEX IF EXISTS prima.item_cases_ref_unique;
DROP INDEX IF EXISTS prima.item_sync_jobs_docno_unique;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Empty office-only tables (checked empty in the guard): their policies, indexes and triggers go with them.
-- ---------------------------------------------------------------------------------------------------------------------
DROP TABLE IF EXISTS prima.receipt_marks;               -- receipt-marks-v1 (P174), 0 rows
DROP FUNCTION IF EXISTS prima.receipt_marks_guard();
DROP TABLE IF EXISTS prima.org_units;                   -- org-units-v1 (P141, office-only despite office-pending.json), 0 rows

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. KEPT ON PURPOSE (hold data; not release tables, so upstream's checks never look at them; upstream code never reads
--    them). Leave them, or export and drop later with the owner's word:
--      prima.clock_snaps          clock-snaps-v1 (P97)        2,642 rows  staff face photos (personal data) + cs_reader(), cs_* policies
--      prima.owner_test_checkins  owner-test-checkin-v1 (P90)     6 rows  + otc_owner(), otc_* policies
--      prima.attendance_days      office 001_init (P81)      73,823 rows
--      prima.attendance_imports   office 001_init (P81)          10 rows
--      prima.checkin_events       office 001_init (P81)       2,642 rows  (+ index checkin_events_at_idx)
--      prima.checkin_places / checkin_rules / checkin_settings / attendance_matches   office 001_init (P81), 0 rows
--    Optional, empty ones only (uncomment if wanted):
--      -- DROP TABLE IF EXISTS prima.checkin_places, prima.checkin_rules, prima.checkin_settings, prima.attendance_matches;
--    Data the office modules wrote stays as data: names formatted by office-name-format-v1, titles cleared by
--    office-posts-only-v1, 187 post_changes rows, 3 users with data.heldPost (1 = act_director; upstream ignores it),
--    the post_setters row. Optional, only with the owner's word:  -- UPDATE prima.users SET data = data - 'heldPost' WHERE data ? 'heldPost';
-- ---------------------------------------------------------------------------------------------------------------------

RESET ROLE;
COMMIT;

-- =====================================================================================================================
-- OPTIONAL (not part of the revert; decisions):
--  a) Staging also has primahome-link-v1, gate-home-v1, gate-open-consent-v1 (office held them back for the CEO's
--     go-ahead; upstream's API and screens run without them). With the go-ahead, run each file as prima_owner in that
--     order (gate-home-v1 then also replaces gate_entry_lock, as on staging).
--  b) it_operations_guard is 001_init's version because every db-setup run re-runs 001_init after it-rent-price-v1
--     replaced it (same on any upstream database; upstream readiness accepts either). If "rent from the buying price"
--     must work, re-run db/modules/it-rent-price-v1.sql as prima_owner after each db-setup (CREATE OR REPLACE only).
-- =====================================================================================================================

-- =====================================================================================================================
-- VERIFY (read-only; run after STEP 4/5):
-- =====================================================================================================================
-- SELECT migration_sha256 = '970b976babec96f85f2a7952fff027a9978eee76f86e19ac07b08cd3947771da' AS upstream_base FROM prima.schema_info;
-- SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'prima' AND p.proname IN
--   ('act_director_one_holder','person_name_trigger','person_name_format','acc_leader_templates','clear_staff_post',
--    'set_staff_addon','apply_account_close','office_posts_only','receipt_marks_guard');                 -- expect 0 rows
-- SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--   WHERE c.relname IN ('users','people','staff_directory') AND NOT t.tgisinternal;                    -- expect people.lh_preserve only
-- SELECT polname FROM pg_policy WHERE polrelid = 'prima.it_access_requests'::regclass ORDER BY 1;     -- mw_owner_read, mw_wall
-- SELECT has_table_privilege('prima_api', 'prima.acting_heads', 'SELECT');                            -- false
-- SELECT to_regprocedure('prima.extra_post_unlink(text,text)') IS NOT NULL;                           -- true
-- SELECT md5(prosrc) FROM pg_proc WHERE oid IN ('prima.set_staff_post(text,text,text,jsonb,text,text)'::regprocedure,
--   'prima.post_hr_admin(text)'::regprocedure, 'prima.post_act_head(text)'::regprocedure);           -- compare with upstream files

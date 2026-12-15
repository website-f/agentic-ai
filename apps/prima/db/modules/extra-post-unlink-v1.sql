-- Unlink a wrong extra post (Fauzan, 15 Dec 2026: "Yes proceed" to an Unlink button for "Extra post for the same
-- person"). IT, HR, the HR Director or the CEO takes a linked extra post off again, with a reason. The extra account
-- loses the person's Microsoft sign-in (entraOid) and keeps its own records; the link row stays, marked unlinked.
-- Nobody unlinks a link on their own accounts. Sign-in (prima.extra_post_shared) already counts only linked rows.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER extra-posts-v1.
-- Repeat-safe. Nothing is deleted.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.extra_post_ask(text,text,text,text)') IS NULL THEN RAISE EXCEPTION 'Run extra-posts-v1 before extra-post-unlink-v1'; END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.extra_post_unlink(p_id text, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE me text := current_setting('app.user_id', true); actor jsonb; why text := btrim(coalesce(p_reason,'')); row jsonb;
BEGIN
  IF NOT (prima.acc_role(me, 'prepare') OR prima.acc_role(me, 'approve')) THEN
    RAISE EXCEPTION 'Only IT, HR, the HR Director or the CEO unlinks an extra post' USING ERRCODE = '42501';
  END IF;
  IF length(why) NOT BETWEEN 3 AND 300 OR why ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Reason (3 to 300) needed' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  SELECT data INTO row FROM prima.extra_posts WHERE id = p_id FOR UPDATE;
  IF row IS NULL OR row->>'status' <> 'linked' THEN RAISE EXCEPTION 'That link is not linked now' USING ERRCODE = '42501'; END IF;
  IF me IN (row->>'userId', row->>'sameAsId') THEN RAISE EXCEPTION 'Nobody unlinks their own extra post' USING ERRCODE = '42501'; END IF;
  UPDATE prima.users SET data = data - 'entraOid'
   WHERE id = row->>'userId' AND lower(coalesce(data->>'entraOid','')) = lower(coalesce(row->>'oid','-'));
  SELECT data INTO actor FROM prima.users WHERE id = me;
  row := row || jsonb_build_object('status', 'unlinked', 'unlinkedBy', actor->>'name',
    'unlinkedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'unlinkReason', why);
  UPDATE prima.extra_posts SET data = row WHERE id = p_id;
  RETURN row - 'oid';
END $$;
REVOKE ALL ON FUNCTION prima.extra_post_unlink(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.extra_post_unlink(text,text) TO prima_app;
COMMIT;

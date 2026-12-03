-- Agentic Office (P174, 3 Dec 2026; go-live checklist item 6, workflow W3 "real people in, sample accounts out").
-- Runs after accounts-access-v1 (db/office-pending.json). Adds a "close account" line to Accounts and Access: IT or
-- central HR prepares it with a reason (for a leftover sample account: "Sample account, not a real person"), the HR
-- Director or the CEO approves it, and the account is closed, never deleted, so its history stays.
--
--   prima.apply_account_close(req)  the only way an approved close-only request is applied. It runs once, by the
--                                   approver, in the approval's transaction, and checks the rules again here: never the
--                                   CEO, a system feed, a device or a guard, never the approver's own account, a leader's
--                                   account only when the CEO approves, a closing day from today to a year ahead, and an
--                                   account that is not already closed by then. It writes exactly what
--                                   prima.close_access writes (accessClosedFrom, accessClosed, grants ended the day before)
--                                   and the request's applied mark.
-- No table, policy or grant on a release table changes. prima.apply_account_request is left as it is.
BEGIN;
CREATE OR REPLACE FUNCTION prima.apply_account_close(req text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  q jsonb; approver jsonb; tgt jsonb; it jsonb; from_day date; last_day text; n int := 0; gid text;
  closed_out jsonb := '[]'; ended_out jsonb := '[]'; result jsonb; ceo boolean; leader boolean;
BEGIN
  SELECT data INTO q FROM prima.account_requests WHERE id = req FOR UPDATE;
  IF q IS NULL OR q->>'status' <> 'approved' OR q->>'decidedById' IS DISTINCT FROM me OR q->>'preparedById' = me
     OR coalesce(q->'applied','null'::jsonb) <> 'null'::jsonb OR NOT prima.acc_role(me, 'approve') THEN
    RAISE EXCEPTION 'Only the approver applies an approved request, once' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(q->'items') <> 'array' OR jsonb_array_length(q->'items') NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Between 1 and 200 lines' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO approver FROM prima.users WHERE id = me;
  ceo := approver->>'role' IN ('director','pwvsb_officer') AND approver->>'opsTier' = 'ceo';
  PERFORM pg_advisory_xact_lock(hashtext('prima:accounts'));
  FOR it IN SELECT value FROM jsonb_array_elements(q->'items') LOOP
    n := n + 1;
    IF it->>'op' IS DISTINCT FROM 'close' THEN RAISE EXCEPTION 'Line %: a close request has close lines only', n USING ERRCODE = '42501'; END IF;
    IF coalesce(it->>'from','') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Line %: closing day', n USING ERRCODE = '42501'; END IF;
    from_day := (it->>'from')::date;
    IF from_day < today OR from_day > today + 366 THEN RAISE EXCEPTION 'Line %: closes from today to a year ahead', n USING ERRCODE = '42501'; END IF;
    SELECT data INTO tgt FROM prima.users WHERE id = it->>'userId' FOR UPDATE;
    IF tgt IS NULL OR coalesce(tgt->'integration','null'::jsonb) NOT IN ('false'::jsonb,'null'::jsonb)
       OR tgt->>'role' IN ('site_device','guard') OR tgt->>'opsTier' = 'ceo' OR tgt->>'id' = me
       OR (tgt->>'personId' IS NOT NULL AND tgt->>'personId' = approver->>'personId') THEN
      RAISE EXCEPTION 'Line %: that account is not closed here', n USING ERRCODE = '42501';
    END IF;
    leader := tgt->>'role' = 'director' OR tgt->>'leadership' IS NOT NULL OR coalesce(tgt->>'opsTier','') IN ('ogm','ops_director','coo');
    IF leader AND NOT ceo THEN RAISE EXCEPTION 'Line %: a leader''s account needs the CEO', n USING ERRCODE = '42501'; END IF;
    IF coalesce(tgt->>'accessClosedFrom','') <> '' AND tgt->>'accessClosedFrom' <= to_char(from_day, 'YYYY-MM-DD') THEN
      RAISE EXCEPTION 'Line %: already closed by then', n USING ERRCODE = '42501';
    END IF;
    UPDATE prima.users SET data = data || jsonb_build_object('accessClosedFrom', to_char(from_day, 'YYYY-MM-DD'),
      'accessClosed', jsonb_build_object('by', approver->>'name', 'at', q->>'decidedAt',
        'reason', left('Accounts and Access ' || req || ': ' || coalesce(q->>'reason',''), 300)))
     WHERE id = tgt->>'id';
    last_day := to_char(from_day - 1, 'YYYY-MM-DD');
    FOR gid IN UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', to_jsonb(greatest(last_day, data->>'validFrom')))
                WHERE data->>'userId' = tgt->>'id' AND data->>'validTo' > last_day RETURNING id LOOP
      ended_out := ended_out || to_jsonb(gid);
    END LOOP;
    closed_out := closed_out || to_jsonb(tgt->>'id');
  END LOOP;
  result := jsonb_build_object('at', q->'decidedAt', 'users', '[]'::jsonb, 'grants', '[]'::jsonb, 'ended', ended_out, 'closed', closed_out);
  UPDATE prima.account_requests SET data = data || jsonb_build_object('applied', result) WHERE id = req;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION prima.apply_account_close(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.apply_account_close(text) TO prima_app;
COMMIT;

-- Train my team (Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know how to train
-- staff under him to do the things needed"). Separate reviewed module; never run implicitly during startup. NOT on
-- db/release-manifest.json: Fauzan runs it with the other modules after the merge. No other module is needed first
-- (the skill lists read prima.post_notes when staff-posts-v1 is there, and the post duties built into Prima otherwise).
-- Repeat-safe.
--
--   prima.coach_signs      one row per coaching sign: a step (shown how, did it with the manager, does it alone with
--                          proof) of one line of a person's post, or one item of a new manager's 90-day track. Kept for
--                          good: the app role may only add rows, as itself, never for its own account.
--   prima.lead_tracks      the start of a new manager's track, by their line manager, the HR Director or the CEO, never
--                          by the person themself. Add only.
--   prima.post_handovers   a handover from the person leaving a post (or their manager) to the new holder. Only the new
--                          holder answers it (received, or what is missing); nothing else on the row may change.
--
-- Who may read: coaching signs and tracks are work training records, readable by office staff accounts (not guards,
-- devices, officers, system feeds or closed accounts); the application shows each person only their own line (their
-- own record, their team, the teams under them; the whole group to the HR Director, central HR and the group leaders).
-- Handovers can name contacts, so the database itself keeps them to the two people, the writer, the line managers named
-- on the row when it was written, and the group leaders, the HR Director and central HR (prima.training_whole).
BEGIN;

CREATE TABLE IF NOT EXISTS prima.coach_signs (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT coach_signs_id CHECK (data->>'id' = id AND id ~ '^cs-[0-9a-f]{24}$'),
  CONSTRAINT coach_signs_kind CHECK (data->>'kind' IN ('skill','lead')),
  CONSTRAINT coach_signs_step CHECK ((data->>'kind' = 'skill' AND data->>'step' IN ('shown','with','alone'))
                                  OR (data->>'kind' = 'lead' AND data->>'step' = 'done')),
  CONSTRAINT coach_signs_not_self CHECK (data->>'traineeId' <> data->>'byId'),
  CONSTRAINT coach_signs_note CHECK (length(coalesce(data->>'note','')) BETWEEN 3 AND 300),
  CONSTRAINT coach_signs_proof CHECK (data->>'step' <> 'alone' OR length(coalesce(data->>'proof','')) BETWEEN 3 AND 300)
);
CREATE TABLE IF NOT EXISTS prima.lead_tracks (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT lead_tracks_id CHECK (data->>'id' = id),
  CONSTRAINT lead_tracks_not_self CHECK (data->>'userId' <> data->>'byId'),
  CONSTRAINT lead_tracks_date CHECK (data->>'startedOn' ~ '^\d{4}-\d{2}-\d{2}$')
);
CREATE TABLE IF NOT EXISTS prima.post_handovers (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT post_handovers_id CHECK (data->>'id' = id AND id ~ '^ho-[0-9a-f]{24}$'),
  CONSTRAINT post_handovers_people CHECK (data->>'fromId' <> data->>'toId' AND data->>'toId' <> data->>'writtenById'),
  CONSTRAINT post_handovers_status CHECK (data->>'status' IN ('written','received','gaps')),
  CONSTRAINT post_handovers_seen CHECK (jsonb_typeof(data->'seenBy') = 'array')
);

-- Office staff accounts that may use Train my team: not guards, devices, officers, system feeds or closed accounts.
CREATE OR REPLACE FUNCTION prima.training_staff(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, prima AS $$
 SELECT coalesce((SELECT
   coalesce(u.data->'integration','null'::jsonb) IN ('false'::jsonb,'null'::jsonb)
   AND coalesce(u.data->>'corpSecretary','') NOT IN ('true')
   AND u.data->>'role' NOT IN ('guard','site_device','supervisor')
   AND (coalesce(u.data->>'accessClosedFrom','') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD'))
   FROM prima.users u WHERE u.id = uid), false)
$$;
REVOKE ALL ON FUNCTION prima.training_staff(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.training_staff(text) TO prima_app;

-- The whole-group readers of handovers: the group leaders, the HR Director and central HR (the same people as
-- prima.post_reader in staff-posts-v1, written out here so this module needs no other). Not IT.
CREATE OR REPLACE FUNCTION prima.training_whole(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, prima AS $$
 SELECT coalesce((SELECT bool_or(
   coalesce(u.data->'integration','null'::jsonb) IN ('false'::jsonb,'null'::jsonb)
   AND (coalesce(u.data->>'accessClosedFrom','') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD'))
   AND (u.data->>'role' = 'director' OR (u.data->>'role' = 'pwvsb_officer' AND (u.data->>'opsTier' IN ('ceo','coo') OR coalesce(u.data->>'leadership','') <> ''
        OR u.data->>'department' = 'hr' OR (u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead')))))
   FROM prima.users u WHERE u.id = uid), false)
$$;
REVOKE ALL ON FUNCTION prima.training_whole(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.training_whole(text) TO prima_app;

-- A handover answer changes only the status, when and the note; nothing else on the row.
CREATE OR REPLACE FUNCTION prima.post_handovers_answer_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
BEGIN
  IF OLD.data->>'status' <> 'written' THEN
    RAISE EXCEPTION 'This handover is already answered' USING ERRCODE = '42501';
  END IF;
  IF (NEW.data - 'status' - 'receivedAt' - 'receivedNote') IS DISTINCT FROM (OLD.data - 'status' - 'receivedAt' - 'receivedNote')
     OR NEW.data->>'status' NOT IN ('received','gaps') OR length(coalesce(NEW.data->>'receivedNote','')) > 300 THEN
    RAISE EXCEPTION 'Only the answer of a handover may change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prima.post_handovers_answer_only() FROM PUBLIC;
DROP TRIGGER IF EXISTS post_handovers_answer_only ON prima.post_handovers;
CREATE TRIGGER post_handovers_answer_only BEFORE UPDATE ON prima.post_handovers FOR EACH ROW EXECUTE FUNCTION prima.post_handovers_answer_only();

DO $install$
BEGIN
  ALTER TABLE prima.coach_signs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.coach_signs FORCE ROW LEVEL SECURITY;
  ALTER TABLE prima.lead_tracks ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.lead_tracks FORCE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_handovers ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.post_handovers FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS coach_signs_owner ON prima.coach_signs;
  DROP POLICY IF EXISTS coach_signs_read ON prima.coach_signs;
  DROP POLICY IF EXISTS coach_signs_insert ON prima.coach_signs;
  DROP POLICY IF EXISTS lead_tracks_owner ON prima.lead_tracks;
  DROP POLICY IF EXISTS lead_tracks_read ON prima.lead_tracks;
  DROP POLICY IF EXISTS lead_tracks_insert ON prima.lead_tracks;
  DROP POLICY IF EXISTS post_handovers_owner ON prima.post_handovers;
  DROP POLICY IF EXISTS post_handovers_read ON prima.post_handovers;
  DROP POLICY IF EXISTS post_handovers_insert ON prima.post_handovers;
  DROP POLICY IF EXISTS post_handovers_answer ON prima.post_handovers;
  EXECUTE format('CREATE POLICY coach_signs_owner ON prima.coach_signs FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY lead_tracks_owner ON prima.lead_tracks FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY post_handovers_owner ON prima.post_handovers FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  REVOKE ALL ON prima.coach_signs FROM PUBLIC, prima_app;
  REVOKE ALL ON prima.lead_tracks FROM PUBLIC, prima_app;
  REVOKE ALL ON prima.post_handovers FROM PUBLIC, prima_app;
  GRANT SELECT, INSERT ON prima.coach_signs TO prima_app;
  GRANT SELECT, INSERT ON prima.lead_tracks TO prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.post_handovers TO prima_app;
  CREATE POLICY coach_signs_read ON prima.coach_signs FOR SELECT TO prima_app
    USING (prima.training_staff(current_setting('app.user_id', true)));
  CREATE POLICY coach_signs_insert ON prima.coach_signs FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND data->>'traineeId' <> current_setting('app.user_id', true)
      AND prima.training_staff(current_setting('app.user_id', true)));
  CREATE POLICY lead_tracks_read ON prima.lead_tracks FOR SELECT TO prima_app
    USING (prima.training_staff(current_setting('app.user_id', true)));
  CREATE POLICY lead_tracks_insert ON prima.lead_tracks FOR INSERT TO prima_app
    WITH CHECK (data->>'byId' = current_setting('app.user_id', true) AND data->>'userId' <> current_setting('app.user_id', true)
      AND prima.training_staff(current_setting('app.user_id', true)));
  CREATE POLICY post_handovers_read ON prima.post_handovers FOR SELECT TO prima_app
    USING (current_setting('app.user_id', true) IN (data->>'fromId', data->>'toId', data->>'writtenById')
      OR (data->'seenBy') ? current_setting('app.user_id', true)
      OR prima.training_whole(current_setting('app.user_id', true)));
  CREATE POLICY post_handovers_insert ON prima.post_handovers FOR INSERT TO prima_app
    WITH CHECK (data->>'writtenById' = current_setting('app.user_id', true) AND data->>'status' = 'written'
      AND prima.training_staff(current_setting('app.user_id', true)));
  CREATE POLICY post_handovers_answer ON prima.post_handovers FOR UPDATE TO prima_app
    USING (data->>'toId' = current_setting('app.user_id', true) AND data->>'status' = 'written')
    WITH CHECK (data->>'toId' = current_setting('app.user_id', true));
END
$install$;
COMMIT;

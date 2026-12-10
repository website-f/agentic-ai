-- Staff postings (Fauzan, 9 Dec 2026: "Yes. But let the hr admin do also. Some office staff have shifts and majority is
-- office hours"). HR posts an office staff member to a site, a company office, a branch or a central department for
-- dates, on office hours or a shift; the receiving head accepts, then the HR Director or the HR Administrator approves.
-- Separate reviewed module; never run implicitly during startup. NOT on db/release-manifest.json: it is on the staging
-- catch-up list (ops/staging-catch-up/off-list.json). Repeat-safe. Nothing is deleted.
--
--   read    HR and group leaders (wall staff_posting_all), the person posted, and the receiving heads named on the row.
--   add     HR only (wall staff_posting_keep), as themselves, waiting, with no decision yet.
--   change  HR, the receiving heads named on the row, or whoever made it. The trigger below keeps the person, place,
--           dates, hours and heads as made; decisions are only added, each as the person signed in, never by the person
--           posted or the one who made it; a closed posting stays closed.
BEGIN;
CREATE TABLE IF NOT EXISTS prima.staff_postings (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  CONSTRAINT staff_postings_id CHECK (data->>'id' = id AND id ~ '^spo-[0-9a-f]{16}$'),
  CONSTRAINT staff_postings_shape CHECK (
    data->>'status' IN ('waiting_head', 'waiting_hr', 'approved', 'refused', 'cancelled', 'ended')
    AND data->'place'->>'kind' IN ('site', 'office', 'branch', 'department')
    AND data->>'from' ~ '^\d{4}-\d{2}-\d{2}$'
    AND (data->'until' = 'null'::jsonb OR data->>'until' >= data->>'from')
    AND jsonb_typeof(data->'headIds') = 'array' AND jsonb_typeof(data->'steps') = 'array'
    AND data->'hours'->>'kind' IN ('office', 'shift')
  )
);

CREATE OR REPLACE FUNCTION prima.staff_posting_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  fixed text[] := ARRAY['id', 'userId', 'userName', 'place', 'from', 'until', 'hours', 'reason', 'headIds', 'byId', 'by', 'at'];
  n int; m int; s jsonb;
BEGIN
  IF current_user <> 'prima_app' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.data->>'byId' IS DISTINCT FROM me OR NEW.data->>'userId' = me OR NEW.data->>'status' NOT IN ('waiting_head', 'waiting_hr')
       OR jsonb_array_length(NEW.data->'steps') <> 0 OR NEW.data->'ended' <> 'null'::jsonb THEN
      RAISE EXCEPTION 'A posting is made by HR as themselves, waiting, for someone else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (SELECT bool_or(NEW.data->k IS DISTINCT FROM OLD.data->k) FROM unnest(fixed) k) THEN
    RAISE EXCEPTION 'The person, place, dates, hours and heads of a posting stay as made' USING ERRCODE = '42501';
  END IF;
  IF OLD.data->>'status' IN ('refused', 'cancelled', 'ended') THEN
    RAISE EXCEPTION 'A closed posting stays closed' USING ERRCODE = '42501';
  END IF;
  n := jsonb_array_length(OLD.data->'steps');
  m := jsonb_array_length(NEW.data->'steps');
  IF m < n OR m > n + 1 OR (m = n AND NEW.data->'steps' IS DISTINCT FROM OLD.data->'steps')
     OR (m = n + 1 AND (NEW.data->'steps') - n IS DISTINCT FROM OLD.data->'steps') THEN
    RAISE EXCEPTION 'Decisions on a posting are only added, one at a time' USING ERRCODE = '42501';
  END IF;
  IF m = n + 1 THEN
    s := NEW.data->'steps'->n;
    IF s->>'byId' IS DISTINCT FROM me OR me IN (OLD.data->>'userId', OLD.data->>'byId')
       OR (s->>'role' = 'receiving_head' AND NOT (OLD.data->>'status' = 'waiting_head' AND (OLD.data->'headIds') ? me))
       OR (s->>'role' = 'hr' AND NOT (OLD.data->>'status' = 'waiting_hr' AND prima.has_wall('staff_posting_keep')))
       OR s->>'role' NOT IN ('receiving_head', 'hr')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.data->'steps') o WHERE o->>'byId' = me) THEN
      RAISE EXCEPTION 'The receiving head, then HR, decide a posting; never their own' USING ERRCODE = '42501';
    END IF;
    IF NEW.data->>'status' IS DISTINCT FROM (CASE WHEN s->>'approve' <> 'true' THEN 'refused'
                                                   WHEN s->>'role' = 'receiving_head' THEN 'waiting_hr' ELSE 'approved' END)
       OR NEW.data->'ended' IS DISTINCT FROM OLD.data->'ended' THEN
      RAISE EXCEPTION 'A decision moves a posting one step only' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.data->>'status' IS DISTINCT FROM OLD.data->>'status'
        AND NOT (NEW.data->>'status' = 'cancelled' AND OLD.data->>'status' IN ('waiting_head', 'waiting_hr'))
        AND NOT (NEW.data->>'status' = 'ended' AND OLD.data->>'status' = 'approved') THEN
    RAISE EXCEPTION 'A posting is approved only by its decisions' USING ERRCODE = '42501';
  END IF;
  IF NEW.data->>'status' IN ('cancelled', 'ended') AND NEW.data->'ended' = 'null'::jsonb THEN
    RAISE EXCEPTION 'A closed posting says who closed it and why' USING ERRCODE = '42501';
  END IF;
  IF NEW.data->'ended' <> 'null'::jsonb AND (NEW.data->'ended'->>'byId' IS DISTINCT FROM me OR NEW.data->>'status' NOT IN ('cancelled', 'ended')) THEN
    RAISE EXCEPTION 'A posting is closed by the person signed in' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prima.staff_posting_guard() FROM PUBLIC;
DROP TRIGGER IF EXISTS staff_posting_guard ON prima.staff_postings;
CREATE TRIGGER staff_posting_guard BEFORE INSERT OR UPDATE ON prima.staff_postings FOR EACH ROW EXECUTE FUNCTION prima.staff_posting_guard();

DO $install$
BEGIN
  ALTER TABLE prima.staff_postings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE prima.staff_postings FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS staff_postings_owner ON prima.staff_postings;
  DROP POLICY IF EXISTS staff_postings_read ON prima.staff_postings;
  DROP POLICY IF EXISTS staff_postings_add ON prima.staff_postings;
  DROP POLICY IF EXISTS staff_postings_change ON prima.staff_postings;
  EXECUTE format('CREATE POLICY staff_postings_owner ON prima.staff_postings FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  REVOKE ALL ON prima.staff_postings FROM PUBLIC, prima_app;
  GRANT SELECT, INSERT, UPDATE ON prima.staff_postings TO prima_app;
  CREATE POLICY staff_postings_read ON prima.staff_postings FOR SELECT TO prima_app USING (
    prima.has_wall('staff_posting_all')
    OR data->>'userId' = current_setting('app.user_id', true)
    OR (data->'headIds') ? current_setting('app.user_id', true)
  );
  CREATE POLICY staff_postings_add ON prima.staff_postings FOR INSERT TO prima_app WITH CHECK (prima.has_wall('staff_posting_keep'));
  CREATE POLICY staff_postings_change ON prima.staff_postings FOR UPDATE TO prima_app
    USING (prima.has_wall('staff_posting_keep') OR (data->'headIds') ? current_setting('app.user_id', true) OR data->>'byId' = current_setting('app.user_id', true))
    WITH CHECK (prima.has_wall('staff_posting_keep') OR (data->'headIds') ? current_setting('app.user_id', true) OR data->>'byId' = current_setting('app.user_id', true));
END
$install$;
COMMIT;

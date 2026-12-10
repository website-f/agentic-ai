-- Staff postings, step 2 (Fauzan, 9 Dec 2026: "We need to make sure they enter correctly to supposedly sites"; card
-- "Only that site or branch"). A person posted to a site or a branch sees that place only, never the rest of the
-- receiving company: no company access is opened. prima.posted_place hands the signed-in person a summary of the site
-- or branch of their own current posting (site details, guard post and today's shift counts, open cases; or the branch
-- and its sites), and nothing when they are not posted there today. It reads as the database owner so that no company
-- wall has to be opened, and it takes no argument: it can only ever answer for the person signed in.
-- Optional module. NOT on db/release-manifest.json: on the staging catch-up list. Run AFTER staff-postings-v1.
-- Repeat-safe. Writes nothing.
BEGIN;
DO $need$
BEGIN
  IF to_regclass('prima.staff_postings') IS NULL THEN
    RAISE EXCEPTION 'Run staff-postings-v1 before staff-postings-place-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.posted_place() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE
  me text := current_setting('app.user_id', true);
  today text := to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD');
  p jsonb; s jsonb; b jsonb; out jsonb;
BEGIN
  IF coalesce(me, '') = '' THEN RETURN NULL; END IF;
  SELECT data INTO p FROM prima.staff_postings
   WHERE data->>'userId' = me
     AND (data->>'status' = 'approved' OR (data->>'status' = 'ended' AND data->'ended' <> 'null'::jsonb))
     AND data->>'from' <= today
     AND (data->'until' = 'null'::jsonb OR data->>'until' >= today)
     AND (data->'ended' = 'null'::jsonb OR data->'ended'->>'on' >= today)
   ORDER BY data->>'from' DESC LIMIT 1;
  IF p IS NULL THEN RETURN NULL; END IF;
  out := jsonb_build_object('postingId', p->>'id', 'kind', p->'place'->>'kind', 'name', p->'place'->>'name', 'from', p->>'from',
    'until', CASE WHEN p->'ended' <> 'null'::jsonb THEN p->'ended'->'on' ELSE p->'until' END, 'hours', p->'hours',
    'site', NULL, 'branch', NULL);
  IF p->'place'->>'kind' = 'site' THEN
    SELECT data INTO s FROM prima.sites WHERE id = p->'place'->>'id';
    IF s IS NOT NULL THEN
      SELECT data INTO b FROM prima.branches WHERE id = s->>'branchId';
      out := jsonb_set(out, '{site}', jsonb_build_object(
        'code', s->>'code', 'name', s->>'name', 'client', s->>'client', 'address', s->>'address',
        'lat', s->'lat', 'lng', s->'lng', 'geofenceM', s->'geofenceM', 'branch', b->>'name',
        'posts', (SELECT count(*) FROM prima.posts WHERE data->>'siteId' = s->>'id'),
        'shiftsToday', (SELECT count(*) FROM prima.shifts WHERE data->>'siteId' = s->>'id' AND data->>'date' = today AND data->>'status' = 'published'),
        'openCases', coalesce((SELECT jsonb_agg(jsonb_build_object('ref', c.data->>'ref', 'title', c.data->>'title',
            'severity', c.data->>'severity', 'openedAt', c.data->>'openedAt') ORDER BY c.data->>'openedAt' DESC)
          FROM (SELECT data FROM prima.cases WHERE data->>'siteId' = s->>'id' AND data->>'status' <> 'closed'
                ORDER BY data->>'openedAt' DESC LIMIT 20) c), '[]'::jsonb)));
    END IF;
  ELSIF p->'place'->>'kind' = 'branch' THEN
    SELECT data INTO b FROM prima.branches WHERE id = p->'place'->>'id';
    IF b IS NOT NULL THEN
      out := jsonb_set(out, '{branch}', jsonb_build_object('name', b->>'name', 'state', b->>'state',
        'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.data->>'code', 'name', x.data->>'name', 'address', x.data->>'address')
          ORDER BY x.data->>'code') FROM prima.sites x WHERE x.data->>'branchId' = b->>'id'), '[]'::jsonb)));
    END IF;
  END IF;
  RETURN out;
END
$$;
REVOKE ALL ON FUNCTION prima.posted_place() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.posted_place() TO prima_app;
COMMIT;

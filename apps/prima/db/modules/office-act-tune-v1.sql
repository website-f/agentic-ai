-- Agentic Office P190 (Fitri, 11 Dec 2026: "ACT Director can tick give access on or off"): the ACT Director who switches
-- the post setters on or off (prima.post_act_head, post-setters-v1) is also a global admin's own office account holding
-- the ACT Director post (u-off-, director, CEO tier, heldPost act_director; P189). Runs after office-leader-posts-v1.
-- Repeat-safe. No table, policy or grant changes.
BEGIN;
DO $need$
BEGIN
  IF to_regprocedure('prima.post_act_head(text)') IS NULL OR to_regprocedure('prima.acc_leader_templates()') IS NULL THEN
    RAISE EXCEPTION 'Run post-setters-v1 and office-leader-posts-v1 before office-act-tune-v1';
  END IF;
END
$need$;

CREATE OR REPLACE FUNCTION prima.post_act_head(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
  SELECT coalesce(bool_or(
    coalesce(u.data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
    AND ((u.data->>'role' = 'pwvsb_officer' AND u.data->>'department' = 'audit' AND u.data->>'actRole' = 'lead')
      OR (u.id LIKE 'u-off-%' AND u.data->>'role' = 'director' AND u.data->>'opsTier' = 'ceo' AND u.data->>'heldPost' = 'act_director'))
    AND (coalesce(u.data->>'accessClosedFrom', '') = '' OR u.data->>'accessClosedFrom' > to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))), false)
  FROM prima.users u WHERE u.id = uid
$$;
REVOKE ALL ON FUNCTION prima.post_act_head(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.post_act_head(text) TO prima_app;
COMMENT ON FUNCTION prima.post_act_head(text) IS 'office-act-tune-v1: the ACT Director, also a global admin holding the ACT Director post';
COMMIT;

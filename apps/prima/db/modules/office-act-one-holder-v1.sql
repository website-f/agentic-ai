-- One ACT Director (office P195, 14 Dec 2026, audit against upstream bd6b6618). Upstream's set_act_director ends any
-- other holder's ACT Director role. Since P189 every post setter may also fill the ACT Director post through
-- prima.set_staff_post (office-leader-posts-v1), which did not, so two ACT Directors could exist. This trigger keeps one:
-- when an account becomes the ACT Director (actRole lead, or the office post name heldPost act_director), every other
-- account loses its actRole lead and its heldPost act_director (they stay in their department). Nothing is deleted.
-- Optional office module, run AFTER office-leader-posts-v1 and act-director-v1. Repeat-safe.
BEGIN;
CREATE OR REPLACE FUNCTION prima.act_director_one_holder() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  IF (NEW.data->>'actRole' = 'lead' AND (TG_OP = 'INSERT' OR OLD.data->>'actRole' IS DISTINCT FROM 'lead'))
     OR (NEW.data->>'heldPost' = 'act_director' AND (TG_OP = 'INSERT' OR OLD.data->>'heldPost' IS DISTINCT FROM 'act_director')) THEN
    UPDATE prima.users
       SET data = CASE WHEN data->>'heldPost' = 'act_director'
                       THEN (CASE WHEN data->>'actRole' = 'lead' THEN data - 'actRole' ELSE data END) - 'heldPost'
                       ELSE (CASE WHEN data->>'actRole' = 'lead' THEN data - 'actRole' ELSE data END) END
     WHERE id <> NEW.id AND (data->>'actRole' = 'lead' OR data->>'heldPost' = 'act_director');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS act_director_one_holder ON prima.users;
CREATE TRIGGER act_director_one_holder AFTER INSERT OR UPDATE OF data ON prima.users
  FOR EACH ROW EXECUTE FUNCTION prima.act_director_one_holder();
COMMIT;

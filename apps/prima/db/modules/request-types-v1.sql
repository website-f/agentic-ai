-- Payment request types switch (Fauzan, 28 Nov 2026): HR's Teams Approvals templates became request types on Payment
-- requests (rule FIN-REQUEST-KINDS, PR #184) from the template titles only. They stay off until the ACT Director
-- ("As all follow usually reviewed by nurshahirah the act director") checks them against the real Teams forms and turns
-- them on in Prima ("Let the button turn on by act director"). One row; every turn on or off is kept with its reason.
-- Separate reviewed module; never run implicitly during startup. NOT registered in db/release-manifest.json: it goes on
-- the after-merge run list for Fauzan's single staging pass. Until it runs, the types stay off. Nothing is deleted.
-- Walls: everyone signed in reads the switch (a company head needs it to see the types); only group roles write, and
-- the service lets only the ACT Director change it.
BEGIN;
CREATE TABLE IF NOT EXISTS prima.request_type_switches (
  id   text PRIMARY KEY,
  data jsonb NOT NULL,
  CHECK (data->>'id' = id),
  CHECK (id = 'request-types'),
  CHECK (jsonb_typeof(data->'on') = 'boolean'),
  CHECK (jsonb_typeof(data->'history') = 'array')
);
ALTER TABLE prima.request_type_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.request_type_switches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS request_type_switch_read ON prima.request_type_switches;
DROP POLICY IF EXISTS request_type_switch_add ON prima.request_type_switches;
DROP POLICY IF EXISTS request_type_switch_change ON prima.request_type_switches;
CREATE POLICY request_type_switch_read ON prima.request_type_switches FOR SELECT USING (current_setting('app.user_id', true) IS NOT NULL);
CREATE POLICY request_type_switch_add ON prima.request_type_switches FOR INSERT WITH CHECK (current_setting('app.group_user', true) = 'on');
CREATE POLICY request_type_switch_change ON prima.request_type_switches FOR UPDATE
  USING (current_setting('app.group_user', true) = 'on') WITH CHECK (current_setting('app.group_user', true) = 'on');
-- The history only grows: an update may not drop or rewrite earlier entries.
CREATE OR REPLACE FUNCTION prima.request_type_switch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE
  i int;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'The request types switch is never deleted' USING ERRCODE = '23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR jsonb_array_length(NEW.data->'history') < jsonb_array_length(OLD.data->'history') THEN
    RAISE EXCEPTION 'The request types switch history is never changed' USING ERRCODE = '23514';
  END IF;
  FOR i IN 0 .. jsonb_array_length(OLD.data->'history') - 1 LOOP
    IF (NEW.data->'history') -> i IS DISTINCT FROM (OLD.data->'history') -> i THEN
      RAISE EXCEPTION 'The request types switch history is never changed' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS request_type_switch_guard ON prima.request_type_switches;
CREATE TRIGGER request_type_switch_guard BEFORE UPDATE OR DELETE ON prima.request_type_switches
  FOR EACH ROW EXECUTE FUNCTION prima.request_type_switch_guard();
GRANT SELECT, INSERT, UPDATE ON prima.request_type_switches TO prima_app;
COMMIT;

-- People's names in one format (office P197, 14 Dec 2026). Fitri: "some names have all small letters and some all
-- capital letters; make it initial capital, like Mohd Fitri bin Mansor, not MOHD FITRI or mohd fitri, and make sure
-- all in the live site have the same format".
--
-- prima.person_name_format(text): each word gets a capital first letter and small letters after it (a letter after
-- "-", "." or "/" is a word start too: Al-Amin, Md.Ramli); the Malay and Indian name links stay small (bin,
-- binti, b., bt, bt., bte, binte, a/l, a/p, s/o, d/o); spaces are tidied. A name with a bracket is formatted before the
-- bracket when it holds one of those links (a person with their company: "Siti binti Ali (Promaster)"); otherwise it is
-- an account's label (practice and demo accounts: "Group HOD (practice · ...)") and is left as it is, like an app
-- link's account (data.integration). The office's own copy is
-- apps/api/agentic/core/names.py (the same rule, the same tests).
--
-- A BEFORE trigger on prima.users and prima.people formats data->>'name' on every insert and update, whichever screen,
-- import or database function writes it. Not on prima.staff_directory: it belongs to a release module, and Prima's
-- release check refuses any trigger it did not create on such a table (prima-api would not start: 14 Dec 2026); its
-- names are formatted once below instead. The setup runs as prima_owner, which row security hides prima.people rows
-- from: run the two UPDATE prima.people / staff_directory lines below once more as the database superuser after setup.
-- Optional office module. Repeat-safe.
BEGIN;
CREATE OR REPLACE FUNCTION prima.person_name_format(n text) RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  w text;
  lw text;
  r text;
  c text;
  prev text;
  seen boolean;
  i int;
  out text[] := '{}';
BEGIN
  IF n IS NULL THEN
    RETURN NULL;
  END IF;
  n := btrim(regexp_replace(n, '\s+', ' ', 'g'));
  IF n = '' THEN
    RETURN n;
  END IF;
  IF position('(' in n) > 0 THEN
    IF NOT (string_to_array(lower(split_part(n, '(', 1)), ' ')
            && ARRAY['bin', 'binti', 'b.', 'bt', 'bt.', 'bte', 'binte', 'a/l', 'a/p', 's/o', 'd/o']) THEN
      RETURN n;
    END IF;
    RETURN prima.person_name_format(btrim(split_part(n, '(', 1))) || ' (' || substr(n, position('(' in n) + 1);
  END IF;
  FOREACH w IN ARRAY string_to_array(n, ' ') LOOP
    lw := lower(w);
    IF lw IN ('bin', 'binti', 'b.', 'bt', 'bt.', 'bte', 'binte', 'a/l', 'a/p', 's/o', 'd/o') THEN
      out := out || lw;
      CONTINUE;
    END IF;
    r := '';
    prev := '';
    seen := false;
    FOR i IN 1..length(lw) LOOP
      c := substr(lw, i, 1);
      -- The first letter of a word (after a leading ' too: 'Iffah), and a letter after - . /
      IF (NOT seen OR prev IN ('-', '.', '/')) AND upper(c) <> c THEN
        r := r || upper(c);
      ELSE
        r := r || c;
      END IF;
      IF upper(c) <> lower(c) THEN
        seen := true;
      END IF;
      prev := c;
    END LOOP;
    out := out || r;
  END LOOP;
  RETURN array_to_string(out, ' ');
END $$;
GRANT EXECUTE ON FUNCTION prima.person_name_format(text) TO PUBLIC;

CREATE OR REPLACE FUNCTION prima.person_name_trigger() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, prima AS $$
DECLARE f text;
BEGIN
  IF NEW.data ? 'name' AND jsonb_typeof(NEW.data->'name') = 'string' AND NOT NEW.data ? 'integration' THEN
    f := prima.person_name_format(NEW.data->>'name');
    IF f IS DISTINCT FROM NEW.data->>'name' THEN
      NEW.data := jsonb_set(NEW.data, '{name}', to_jsonb(f));
    END IF;
  END IF;
  RETURN NEW;
END $$;
GRANT EXECUTE ON FUNCTION prima.person_name_trigger() TO PUBLIC;

DROP TRIGGER IF EXISTS person_name_format ON prima.users;
CREATE TRIGGER person_name_format BEFORE INSERT OR UPDATE OF data ON prima.users
  FOR EACH ROW EXECUTE FUNCTION prima.person_name_trigger();
DROP TRIGGER IF EXISTS person_name_format ON prima.people;
CREATE TRIGGER person_name_format BEFORE INSERT OR UPDATE OF data ON prima.people
  FOR EACH ROW EXECUTE FUNCTION prima.person_name_trigger();
-- No trigger on prima.staff_directory (a release module's table: see above); an earlier copy is removed.
DROP TRIGGER IF EXISTS person_name_format ON prima.staff_directory;

-- The names already there (the trigger formats them; only rows whose name changes are touched).
UPDATE prima.users SET data = data
 WHERE NOT data ? 'integration' AND data->>'name' IS DISTINCT FROM prima.person_name_format(data->>'name');
UPDATE prima.people SET data = data
 WHERE data->>'name' IS DISTINCT FROM prima.person_name_format(data->>'name');
UPDATE prima.staff_directory SET data = jsonb_set(data, '{name}', to_jsonb(prima.person_name_format(data->>'name')))
 WHERE data->>'name' IS DISTINCT FROM prima.person_name_format(data->>'name');
COMMIT;

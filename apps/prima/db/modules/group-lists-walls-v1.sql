-- Database walls for the last group lists (security checklist item 1, 1 Dec 2026; Fauzan: "Can we fix them?").
-- Separate reviewed module; never run implicitly during startup and NOT on db/release-manifest.json: Fauzan runs it in
-- the single staging pass after merge (after the release list and more-walls-v1).
--
-- Before this, 28 of the 354 tables had no row wall and relied on the application's checks only. Five of them stay as
-- they are, because the app login cannot change them at all: users, grants and schema_info (read only; changes go
-- through checked database functions), speak_up_handlers (read only) and ai_spend (no rights; its own functions only).
-- This module walls the other 23. "Group staff" means central (PWVSB) staff and directors (app.group_user = on);
-- "a person" means a signed-in Prima account (a client report link or a site phone before sign-in is nobody).
--
--   * Group staff only: it_code_holders, it_domains, it_tender_tasks, it_jobs, it_purchases, ja_syncs,
--     m365_usage_days, web_dns_changes.
--   * Every person reads, group staff save: cms_settings, products, report_defs, tender_protocols, memos, it_settings,
--     web_settings, web_notices.
--   * Company website rows: group staff, the people of that company, and the people named on the company's website
--     set-up or on the site (content owner, approver, IT administrator, backup): web_companies, web_sites, web_checks,
--     web_reviews, web_issues (also its reporter and owner), web_domains (any of its companies).
--   * IT requests (it_tickets): group staff, the person who raised it, and the people the website rules let check a
--     website request (prima.wm_web_scope from the release module "metrics"). A request's number is still counted over
--     every request: a trigger owned by the installing login sets it, so a hidden request is never numbered twice.
--
-- Each table also keeps the installing (owner) login's own read and write (gw_owner), as every other owner-read table
-- does, so the owner-run checks of the clean-up, procurement and metrics modules still see every row. Policies are
-- permissive only. Applies twice without error.
BEGIN;

CREATE OR REPLACE FUNCTION prima.gw_group() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.group_user', true) = 'on', false)
$$;

CREATE OR REPLACE FUNCTION prima.gw_me() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')
$$;

-- A signed-in Prima account (the users table is readable to the app role and has no wall).
CREATE OR REPLACE FUNCTION prima.gw_person() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM prima.users WHERE id = prima.gw_me())
$$;

CREATE OR REPLACE FUNCTION prima.gw_company(cid text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT prima.gw_group() OR (cid IS NOT NULL AND cid = ANY (prima.visible_companies()))
$$;

-- A company's website rows: its people, group staff, or a person named on its set-up or one of its sites. The two
-- look-ups run under the person's own walls on web_companies and web_sites, so a row there is visible only when the
-- person is named on it (or the company is theirs).
CREATE OR REPLACE FUNCTION prima.gw_web_company(cid text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT prima.gw_company(cid)
      OR EXISTS (SELECT 1 FROM prima.web_companies p WHERE p.data->>'companyId' = cid)
      OR EXISTS (SELECT 1 FROM prima.web_sites s WHERE s.data->>'companyId' = cid)
$$;

-- Named on a website row (company set-up or site).
CREATE OR REPLACE FUNCTION prima.gw_named(d jsonb) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT prima.gw_me() IS NOT NULL AND prima.gw_me() IN (d->>'contentOwnerId', d->>'approverId', d->>'itAdminId', d->>'backupId')
$$;

DO $$
DECLARE
  t text;
  owner_role text := current_user;
BEGIN
  -- Group staff only.
  FOREACH t IN ARRAY ARRAY['it_code_holders', 'it_domains', 'it_tender_tasks', 'it_jobs', 'it_purchases', 'ja_syncs',
                           'm365_usage_days', 'web_dns_changes'] LOOP
    IF to_regclass('prima.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_wall ON prima.%I', t);
    EXECUTE format('CREATE POLICY gw_wall ON prima.%I USING (prima.gw_group()) WITH CHECK (prima.gw_group())', t);
  END LOOP;

  -- Every person reads; group staff save.
  FOREACH t IN ARRAY ARRAY['cms_settings', 'products', 'report_defs', 'tender_protocols', 'memos', 'it_settings',
                           'web_settings', 'web_notices'] LOOP
    IF to_regclass('prima.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_read ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_insert ON prima.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_update ON prima.%I', t);
    EXECUTE format('CREATE POLICY gw_read ON prima.%I FOR SELECT USING (prima.gw_group() OR prima.gw_person())', t);
    EXECUTE format('CREATE POLICY gw_insert ON prima.%I FOR INSERT WITH CHECK (prima.gw_group())', t);
    -- A person may still take the row lock (SELECT ... FOR UPDATE needs the UPDATE wall) so their request waits its
    -- turn as before; saving a change still needs group staff.
    EXECUTE format('CREATE POLICY gw_update ON prima.%I FOR UPDATE USING (prima.gw_group() OR prima.gw_person()) WITH CHECK (prima.gw_group())', t);
  END LOOP;

  -- Every walled table keeps the installing login's own read and write (owner-run checks and set-up).
  FOREACH t IN ARRAY ARRAY['it_code_holders', 'it_domains', 'it_tender_tasks', 'it_jobs', 'it_purchases', 'ja_syncs',
                           'm365_usage_days', 'web_dns_changes', 'cms_settings', 'products', 'report_defs',
                           'tender_protocols', 'memos', 'it_settings', 'web_settings', 'web_notices', 'web_companies',
                           'web_sites', 'web_checks', 'web_reviews', 'web_issues', 'web_domains', 'it_tickets'] LOOP
    IF to_regclass('prima.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS gw_owner ON prima.%I', t);
    EXECUTE format('CREATE POLICY gw_owner ON prima.%I TO %I USING (true) WITH CHECK (true)', t, owner_role);
  END LOOP;
END $$;

-- Company website rows.
ALTER TABLE prima.web_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.web_companies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gw_wall ON prima.web_companies;
CREATE POLICY gw_wall ON prima.web_companies
  USING (prima.gw_company(data->>'companyId') OR prima.gw_named(data))
  WITH CHECK (prima.gw_company(data->>'companyId') OR prima.gw_named(data));

ALTER TABLE prima.web_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.web_sites FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gw_wall ON prima.web_sites;
CREATE POLICY gw_wall ON prima.web_sites
  USING (prima.gw_company(data->>'companyId') OR prima.gw_named(data))
  WITH CHECK (prima.gw_company(data->>'companyId') OR prima.gw_named(data));

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['web_checks', 'web_reviews'] LOOP
    EXECUTE format('ALTER TABLE prima.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE prima.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS gw_wall ON prima.%I', t);
    EXECUTE format($p$CREATE POLICY gw_wall ON prima.%I USING (prima.gw_web_company(data->>'companyId')) WITH CHECK (prima.gw_web_company(data->>'companyId'))$p$, t);
  END LOOP;
END $$;

ALTER TABLE prima.web_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.web_issues FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gw_wall ON prima.web_issues;
CREATE POLICY gw_wall ON prima.web_issues
  USING (prima.gw_web_company(data->>'companyId') OR prima.gw_me() IN (data->>'reportedById', data->>'ownerId'))
  WITH CHECK (prima.gw_web_company(data->>'companyId') OR prima.gw_me() IN (data->>'reportedById', data->>'ownerId'));

ALTER TABLE prima.web_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.web_domains FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gw_wall ON prima.web_domains;
CREATE POLICY gw_wall ON prima.web_domains
  USING (prima.gw_group() OR prima.gw_named(data) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(data->'companyIds', '[]'::jsonb)) c(id) WHERE prima.gw_web_company(c.id)))
  WITH CHECK (prima.gw_group() OR prima.gw_named(data) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(data->'companyIds', '[]'::jsonb)) c(id) WHERE prima.gw_web_company(c.id)));

-- IT requests. The website rule (prima.wm_web_scope, release module "metrics") is not open to the app role, so a small
-- wrapper owned by the installing login asks it for the signed-in person only.
CREATE OR REPLACE FUNCTION prima.gw_web_ticket(d jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
BEGIN
  IF prima.gw_me() IS NULL OR NOT starts_with(coalesce(d->>'sourceRef', ''), 'web:') THEN RETURN false; END IF;
  -- Without the website rule (a database without the release modules), only group staff and the raiser.
  IF to_regprocedure('prima.wm_web_scope(text,jsonb)') IS NULL THEN RETURN false; END IF;
  RETURN coalesce(prima.wm_web_scope(prima.gw_me(), d), false);
END $$;
REVOKE ALL ON FUNCTION prima.gw_web_ticket(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.gw_web_ticket(jsonb) TO prima_app;

ALTER TABLE prima.it_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE prima.it_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gw_wall ON prima.it_tickets;
CREATE POLICY gw_wall ON prima.it_tickets
  USING (prima.gw_group() OR data->>'raisedById' = prima.gw_me()
         OR prima.gw_web_ticket(data))
  WITH CHECK (prima.gw_group() OR data->>'raisedById' = prima.gw_me()
         OR prima.gw_web_ticket(data));

-- The request number counts every request, including ones the person cannot see: a number at or below the highest one
-- already given moves to the next free one. Runs as the installing login.
CREATE OR REPLACE FUNCTION prima.gw_it_ticket_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, prima AS $$
DECLARE n numeric;
BEGIN
  IF coalesce(NEW.data->>'ref', '') !~ '^IT-[0-9]{1,18}$' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prima:it-ticket-reference'));
  SELECT coalesce(max(substring(data->>'ref' FROM 4)::numeric), 0) + 1 INTO n
    FROM prima.it_tickets WHERE data->>'ref' ~ '^IT-[0-9]{1,18}$';
  IF n > 999999999999999999 THEN RAISE EXCEPTION 'Ticket reference range exhausted.'; END IF;
  IF substring(NEW.data->>'ref' FROM 4)::numeric < n THEN
    NEW.data := jsonb_set(NEW.data, '{ref}', to_jsonb('IT-' || CASE WHEN length(n::text) < 4 THEN lpad(n::text, 4, '0') ELSE n::text END));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION prima.gw_it_ticket_ref() FROM PUBLIC;
DROP TRIGGER IF EXISTS gw_it_ticket_ref ON prima.it_tickets;
CREATE TRIGGER gw_it_ticket_ref BEFORE INSERT ON prima.it_tickets FOR EACH ROW EXECUTE FUNCTION prima.gw_it_ticket_ref();

COMMIT;

-- Tender brief walls (Fauzan, 1 Dec 2026: "Let director office find tender ... Then give to every company. To choose what
-- to enter or not"; "Test from every angle and every button before we proceed"). Separate reviewed module; never run
-- implicitly during startup and NOT on db/release-manifest.json: it runs in the staging catch-up after business-walls-v1.
--
-- business-walls-v1 lets a company read a tender opportunity only once it has an entry in it. Under rule
-- TENDER-COMPANY-ONLY the Director Office records each tender with no company and every company chooses to enter or not,
-- so on the real database no company could see the list, enter it or say "not entering". This adds two allow policies
-- beside the business wall (allow policies add up; the business wall itself is unchanged):
--   * tb_read (SELECT): a row the Director Office recorded (origin DOA) is on every company's list, as on the screens;
--     a row where a company the person works for said "not entering" stays visible to that company.
--   * tb_answer (UPDATE): a company answers such a row, and the saved row must carry that company's own entry or its
--     own "not entering" answer. Inserting and deleting stay as business-walls-v1 has them.
-- What a company reads of a row is still cut down by the application: only its own entries and answers, the brief once
-- shared, never the papers' text, other companies' entries or their reasons.
BEGIN;

DO $$
BEGIN
  IF to_regclass('prima.tender_opportunities') IS NULL THEN RETURN; END IF;
  DROP POLICY IF EXISTS tb_read ON prima.tender_opportunities;
  CREATE POLICY tb_read ON prima.tender_opportunities FOR SELECT
    USING (data->>'origin' = 'DOA'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(data->'passes', '[]'::jsonb)) p WHERE p->>'companyId' = ANY (prima.visible_companies())));
  DROP POLICY IF EXISTS tb_answer ON prima.tender_opportunities;
  CREATE POLICY tb_answer ON prima.tender_opportunities FOR UPDATE
    USING (data->>'origin' = 'DOA'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(data->'passes', '[]'::jsonb)) p WHERE p->>'companyId' = ANY (prima.visible_companies())))
    WITH CHECK (EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(data->'entries', '[]'::jsonb)) e WHERE e->>'companyId' = ANY (prima.visible_companies()))
                OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(data->'passes', '[]'::jsonb)) p WHERE p->>'companyId' = ANY (prima.visible_companies())));
END $$;
COMMIT;

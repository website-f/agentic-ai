-- Pay formula for one post or one guard (Fauzan, 3 Dec 2026, decision card "Yes, build all six", fix 4: "a formula can
-- apply to a post or a guard, not only a site, and each guard's shift terms are kept by date").
-- NOT on db/release-manifest.json: it runs in the one staging run with the other off-list modules, after pay-formulas.
-- Repeat-safe. It only widens the scope check on prima.pay_formula_uses so a use may name a post ('post') or a guard
-- ('person'); every row, wall and grant is unchanged. Each use keeps its from-month, so a guard's own shift terms are a
-- dated history (one use per month, the newest from-month on or before the wage month counts).
BEGIN;
ALTER TABLE prima.pay_formula_uses DROP CONSTRAINT IF EXISTS pay_formula_uses_scope_known;
ALTER TABLE prima.pay_formula_uses ADD CONSTRAINT pay_formula_uses_scope_known
  CHECK (data->>'scope' IN ('group','region','company','site','post','person'));
COMMIT;

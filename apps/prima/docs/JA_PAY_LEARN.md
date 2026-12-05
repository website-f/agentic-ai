# Guard pay learnt from JA's salary file

Fauzan, 2 Dec 2026: "Calculate guard pay to learn it from uploaded ja document monthly".

## What it does

Pay formulas > **Pay learnt from JA** (also linked from the ACT Director's Home once a month's JA salary files are in).
For one company and month (last month by default), Prima reads the guard lines that JA's uploaded salary file brought
in (JA uploads > Salary file) and, site by site, shows:

- the basic most guards were paid, the overtime rate per hour (overtime pay divided by overtime hours, when JA's file
  gives the hours) and the allowances, each with how many guards it fits;
- the guards who do not fit and why (a lower basic is usually a part month or unpaid days);
- what moved since last month's file;
- the site's formula today and where JA's figures differ from it.

A guard's site is where they clocked most days that month, else their work site. Lines that match no guard in Prima are
counted, not used.

## Who decides

Prima changes no formula by itself. The ACT Director (or the CEO) presses **Make this the site formula**, picks the month
it starts and gives a reason: Prima saves a new guard formula (the site's formula with JA's basic, overtime and
allowances) and uses it for that site from that month. An ACT team member's is a draft for the Director, as for any
formula. The law check of the pay formulas still refuses pay below the law, and a JA overtime rate below the law's is not
copied: the formula pays the law's rate and says so. JA's "Monthly Salary Type 2" report has no overtime hours, so the
overtime rate is learnt only from files that carry them.

Source only (`packages/core/src/ja-pay-learn.ts`, `jaPayLearn` and `jaPayLearnUse` in the service). No module, no new
permission: it reads the JA salary lines already kept and writes through the pay formulas (module pay-formulas).

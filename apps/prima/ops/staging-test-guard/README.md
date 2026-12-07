# Staging test guard

Fauzan, 30 Nov 2026: "ok" to a test guard sign-in on staging that gets past the IT pilot, so the Prima Guard test app
can be tried on a real phone. **Staging only.** Production is never touched.

`infra/staging-test-guard.sh` runs `test-guard.cjs` once as a one-off run of the staging database setup job (the same
pattern as `infra/staging-catch-up.sh`), then puts the job back to its own image and db-setup command.

1. `plan` (read only) lists the companies, how many sites each has with a location and a post, and whether the test
   guard is already there. `plan <company id>` lists that company's usable sites.
2. `execute <company id> <site id>`, or `execute <company id> new <lat> <lng>` when no site has a location and a post
   yet (it then also makes a synthetic branch if the company has none, the test site `s-test-guard-<company>` there
   with a 200 m area and its post; Malaysia coordinates only). A person types GUARD. It makes, in one transaction as the restricted owner
   `prima_owner` with the row walls set to that one company:
   - one synthetic guard person `p-test-guard-<company>`, staff number `TEST-GUARD-1`, name "Test Guard (synthetic)",
     active, at the site's branch, with no PIN and no face;
   - their own-view guard sign-in (`guardLoginFor`, as the bulk guard sign-in script makes);
   - published duty shifts at the site's first post for today and the next 6 days, 09:00-18:00 Malaysia time, so the
     phone sends location on duty and stops after 18:00. They are written as `+08:00` times like every other shift
     (Fauzan, 2 Dec 2026: the first run wrote UTC `Z` times, shown on screens as 01:00-10:00; a later run corrects
     this guard's existing shifts);
   - each of this guard's shifts excused for a no-show (Fauzan, 2 Dec 2026, "Yes"): the test guard signs in on the
     phone but never clocks in, so otherwise the site's person in charge gets a no-show alert every 5 minutes;
   - one audit entry `STAGING_TEST_GUARD`. A second run changes nothing.

After the handover the Azure admin login owns nothing, so the step signs in as `primaadmin` and uses `SET LOCAL ROLE
prima_owner` (granted to it WITH INHERIT FALSE, SET TRUE). `prima_owner` still cannot sign in by itself.

Then, in the app: People > Set PIN for TEST-GUARD-1, and Guard phones > the phone code. The API must run an image with
a rollout that admits it: since 7 Dec 2026 staging lists `guard_phones` (every guard, Fauzan's "on now everywhere");
`guard_phone_trial` (only this test guard) is for a test-only setup.

Rehearsal on disposable local PostgreSQL only (after the staging catch-up rehearsal state is built):
`node --test --test-concurrency=1 ops/staging-test-guard/test-guard.pg.test.cjs`

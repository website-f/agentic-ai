# Prima Home gate opening: the company's signed consent

Fauzan, 4 Dec 2026 ("3 and 4. Yes"), on the Prima Home handover's open item 2: CMS has no route to open gates by
design, and a Prima Home "open the gate for my visitor" feature needs the company's written consent and a separately
approved route. Rule GATE-OPEN-CONSENT (Policy; numbers are proposals). Source only.

## What it does

- **Off by default.** No company has consent until its signed letter is recorded and confirmed. Until then every
  request from Prima Home is refused and logged.
- **The letter.** The company office (the company manager or an admin executive) records who signed for the company,
  their post, the date, an end date if the letter has one, the sites it covers (only the company's own sites) and the
  scanned signed letter (PDF or picture). Sites > site > Prima Home gate opening.
- **A second person confirms.** The company manager confirms a letter an executive recorded; when the company manager
  recorded it, the CEO or the COO confirms. Never the person who recorded it, and always with a comment. A letter can be
  sent back. Only the confirmed version counts; a new letter replaces it only when it is confirmed.
- **Withdraw at once.** The company manager, the CEO or the COO withdraws it with a reason; every site of the company is
  off from that moment.
- **The log.** Every request from Prima Home (site, gate, who asked as a role, Prima Home's visit reference, time,
  allowed or refused and why, the consent version) is kept once, never changed. The company sees it on the site page;
  CMS sees it under CMS > Officer visits (Prima Home gate openings). A resend with the same reference gets the same answer.
- **No identity in the request.** Prima Home sends a visit reference, never the visitor's ID number or picture.

## What it does not do

- Prima Secure does not move a barrier. It answers yes or no and records it. The barrier is moved by the site's own gate
  system through the CMS gate adaptor; that is a separate change on site with its own go.
- There is no inbound route yet. Prima Home's requests reach `primaHomeGateOpen` through the signed `primahome` link of
  `docs/prima-home/01-link-contract.md` (signature v2), added in that work as a message kind. The system sign-in is
  `u-primahome-link` (integration `primahome`); it has a company line only where IT tied a site to Prima Home (`docs/prima-home/01-link-contract.md`).

## Database

Module `db/modules/gate-open-consent-v1.sql` (not on the release list): `gate_open_consents` (one row per company, no
DELETE; the database refuses a confirmed letter whose confirmer is its recorder) and `gate_open_requests` (insert only).
Both inside the company wall. Before the module the screen says it is not switched on and every request is refused.

## Visitor ID (same thread)

Fauzan, 5 Dec 2026 (decision card "Number and card photo, as today"), with Prima Home DEC-035 and DEC-036: the site phone
keeps recording the ID number and the card picture, sealed for the in-house server, screens show the last 4. Neither app
sends a full ID number or an ID picture to the other. Written into rule SITE-GATE. No code change to the gate log.

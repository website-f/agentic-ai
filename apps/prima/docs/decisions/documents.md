# Document desk: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Document desk (Fauzan, 29 Nov 2026)

"Who sort and put all document uploaded in the right place. Read the document and determine what supposedly data from
document sit in"; decision card "Build all four parts"; "they can just upload all files they have, then prima can
automaticly put in places". Old files and data: Prima tags each paper to the unit's own person, company, site, vehicle,
policy or licence (`packages/core/src/archive-desk.ts`); a number on the paper (staff number with IC, SSM, plate,
policy or licence number) files it surely, a name alone waits in the unit's To sort list for any of its people
(restricted staff and pay papers for HR). The person and company file is the confirmed tags. Fill a record from this
paper opens the record's own form filled in (licence, insurance policy, vehicle dates); only its keepers save.
Another central department's papers are never matched to the group's staff. `docs/DATA_FILE_MANAGER.md`. No new
module (archive-v1). Keep periods (gap round, 29 Nov 2026, "Build all for"; rule ARCHIVE-KEEP, Policy ("Yes proceed", 29 Nov 2026):
7 years per folder, company and board papers with no end): papers past their period are listed for their own unit,
who keep each longer to a date with a reason or take it out (set aside for good, never opened again); Prima deletes
nothing and the write-once file store keeps the bytes until IT clears them. The PDPA officer or the Chief of Staff
changes a folder's period in the app. Needs module `db/modules/archive-keep-v1.sql` to change periods (not on the
release list); until then the proposals apply.

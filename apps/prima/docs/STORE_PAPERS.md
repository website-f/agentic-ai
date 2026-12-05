# The store papers in Prima (2 Dec 2026)

Fauzan sent the group's own store papers on 2 Dec 2026 ("Make sure in inventory have this"):

- three item request forms (Borang Permohonan Barang): PKK guard sites, PKK Nepal guard sites, and KBK cleaning sites;
- the disposal form (Borang Pelupusan Barang);
- SQL Account's "Stock Qty Balance with Multi-UOM" report.

The request flow (Part T, `docs/SITE_SUPPLIES_REQUESTS.md`) and the disposal case (Part U, `docs/DISPOSAL_OF_GOODS.md`)
were already in Prima. This change adds what the papers have and Prima did not. Code: `packages/core/src/store-forms.ts`,
`site-supplies.ts`, `inventory-control.ts`; screens `SiteSupplies.tsx` and `Inventory.tsx`. Source only: nothing is
deployed or migrated.

## What each paper had, and where it now is

| Paper | Field or step | Before | Now |
| --- | --- | --- | --- |
| Request forms | The printed list of items, with sizes (M-7XL, 30-50, 5/39-11/45, 37-44, 7/40-11/44) | Pick from the whole store list | The OM fills the paper's grid (`STORE_FORMS`), and Prima shows the store stock beside each box |
| | Nepal Merah/Hitam, Lelaki/Perempuan, Round Neck/Collar | Not there | A tick per box, kept on the line (`variant`) |
| | KBK Jenama (brand) | Not there | Printed per row; the store item has `brand` |
| | TUJUAN PERMOHONAN (Tender/site baru, Tahun ke-2/3, Pengawal/pekerja baru, CSG/TNG, Rosak/hilang, Lain-lain) | Free text per line | One tick per request (`purposeKind`); Lain-lain needs the words. There is no CSG/TNG on KBK. |
| | Lain-lain (tuliskan) and boxes with no store item | Not possible | Kept as typed (`others`). The store links each one to a store item (and may remember the link for the form) or records "not kept" with a reason. The stock check waits until each is settled. |
| | Per-person page (guard, Nepal guard, KBK worker) and the summary with CHECK BOX and PO.NO | DO only | "Cetak borang" prints one page per person and then the summary. Check box = issued. The PO numbers come from the linked purchases, and the signature boxes are filled from Prima's steps. The Unit Pengurusan part shows the delivery method and date. |
| Disposal form | Telefon, Zon/Tender/Negeri, Unit Pengurusan (PKK / KBK / GUARD NEPAL) | Partly | Kept on the case (`phone`, `zone`, `unit`) |
| | Kategori Permohonan (5 ticks) | Not there | `categories`, filled from the item kinds when not ticked |
| | Sebab Pelupusan | Policy codes | Shown in the paper's words |
| | Kaedah: logo cut, wipe, DOE e-waste contractor, trade-in / return, other | Partly | `e_waste` needs the contractor and its DOE licence number. New methods `trade_in` (needs a receipt) and `other` (needs the words). |
| | Saksi 1 and Saksi 2 | One witness, for 3 methods | Two different witnesses for every line carried out. Each enters their own staff number and PIN, and neither can be the person doing it. Witnesses come from the store company or the site's company. |
| | Disediakan oleh / Disemak oleh, Lampiran | History only | Printed as the paper (`disposalPdf`): the requester, the reviewer, the management approval when needed, the attachment reference and the number of photos |
| SQL report | Item Code, Description, Qty, UOM, Loose Qty, x Rate, = SQty, S.UOM; Total Items, TOTAL; as at a date | Not there | Store item fields `uom` (base, UNIT when empty), `multiUom` and `multiRate`, kept by the Procurement executive. Store > "Stock Qty Balance" shows the report as at any past date (worked back through the stock card), filtered by stock group, item or zero balance, and downloads it as PDF (SQL layout) or Excel. |

## Rules kept

- Nobody confirms their own request, and the OGM (government) or the Operations Director (private) confirms. On the
  Nepal paper the approver box is printed with whoever confirmed in Prima (Part T, T-X1).
- A Lain-lain line linked to a guard's uniform piece still counts toward the 3 free pieces. Beyond that, it is asked
  again with the receipt, and never taken from pay.
- Matching a box to a store item never guesses. A box matches when there is a link the store saved, or exactly one
  store item with that name, size and tick. Otherwise the box is a Lain-lain line.
- SQL Account stays the book of record. The balance report is Prima's own store count, and differences are checked by
  the store and Finance.
- Who may read the balance: the store, Procurement, the OGM or the company manager, Finance, ACT and group leaders.

## Database

No new module. The form links live in the store's settings row in `prima.stock_requests` (module
uniform-requests-v1). The new item fields are in the `stock_items` data. Disposal cases are in `prima.inventory_recs`
(module inventory-control-v1). Both modules are already on the staging list.

## Tests (synthetic data only)

- `packages/core/test/store-forms.test.ts`: the form lists, box matching, the multi-UOM split, the request with a
  purpose tick, a Lain-lain line linked and remembered, a dropped line, the printout, the disposal with a DOE licence and
  two witnesses, and the balance as at a past date with PDF, Excel and access.
- `packages/core/test/inventory-control.test.ts`: the two-witness rule (one is refused, and so is the same person twice).
- `apps/api/test/site-supplies-pg.test.ts`: the same request, link and balance on PostgreSQL behind row-level security.
- `scripts/store-forms-browser-uat.cjs`: the OM, the OGM, the storekeeper and the Procurement executive on the demo
  build, at 1280 px and 390 px.

# Store papers: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Store papers (Fauzan, 2 Dec 2026)

"Make sure in inventory have this": the three Borang Permohonan Barang (PKK, PKK Nepal, KBK), the Borang Pelupusan
Barang and SQL Account's Stock Qty Balance with Multi-UOM. Source only, no module (`docs/STORE_PAPERS.md`,
`packages/core/src/store-forms.ts`):
- The OM fills the paper's grid with its sizes, colour and cut ticks and brand, and ticks one purpose (TUJUAN PERMOHONAN).
- A box with no store item, or a Lain-lain line, waits for the store to link it (or record "not kept") before the stock
  check.
- "Cetak borang" prints the per-person pages and the summary laid out like the papers.
- A disposal keeps the paper's header, categories, DOE e-waste licence, trade-in and other methods, and two PIN
  witnesses on every line.
- Store items carry SQL's base unit, bigger unit and rate. The Stock Qty Balance (as at any date, PDF or Excel) uses
  SQL's columns. SQL Account stays the book of record.

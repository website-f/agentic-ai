// Real-data import: key the existing records once, from a spreadsheet, through the same checks as the forms
// (connect-departments, 2 Nov 2026).
//
// Going live means loading what already exists: sites, posts, licences, insurance, vehicles, hostels, office staff,
// stock items, domains. Typing hundreds of rows into forms is slow and error-prone; a separate loader would bypass the
// permission and validation rules. So the import runs every row through the record form's own save (saveRecord):
// the same person may import who may add the record by hand, and every row gets the same checks and audit entry.
//
//  1. Preview (dry run): each row is saved inside a transaction that is then rolled back, so the preview shows the
//     exact errors a real save would give. Nothing is kept. The preview returns a fingerprint (SHA-256) of the file.
//  2. Import: the person sends the same file with that fingerprint. The file must be unchanged and every row clean;
//     then all rows are saved in one transaction (all or none) and an import receipt is kept.
//  3. The same file cannot be imported twice (the fingerprint is refused a second time).
//
// Imported records are existing ones, so they do not start hand-overs between departments (no "new joiner" to-dos for
// staff already working). Restricted fields (IC and passport numbers) are never echoed back in the preview.
// The CEO's company master data and the arms register are not importable: they keep their own reviewed paths.
//
// P81 (any spreadsheet, auto-aligned): the file no longer has to be the template. The header row is found wherever it
// is, each column is matched to a field (import-align.ts) and the person may change any match before importing; rows
// may be skipped (the commit is all or none for the rows chosen); a "Company" column sends each row to the company it
// names. Clients, contracts and leave entitlements import too, each row through the same service call as its own form
// (addClientAccount, addContract, setLeaveOverride), never a side door.
import { registerWall } from './walls';

/**
 * N2 bulk data load (Fauzan, 11 Nov 2026): the backup is checked before a load, and the counts of each load go to the
 * CEO, who OKs it before that person's next load. The CEO holds this wall (reads every load and records the OK).
 */
export function holdsBulkLoadOk(user: User): boolean {
  return !user.integration && user.opsTier === 'ceo';
}
registerWall('bulk_load_ok', holdsBulkLoadOk);

/** The CEO's OK on one load, with a comment. Never on his own load. */
export interface OrgImportOk {
  id: Id;
  receiptId: Id;
  /** Who made the load the OK is for. */
  importerId: Id;
  byId: Id;
  by: string;
  at: IsoDateTime;
  comment: string;
}

import { sha256Hex } from './audit';
import { BILLING_METHOD_LABEL } from './contracts';
import { cleanupCanonical } from './it-cleanup-hash';
import {
  COMPANY_FIELD,
  alignColumns,
  findHeaderRow,
  matchCompany,
  matchOption,
  normBool,
  normDate,
  normHeader,
  normMoney,
  type AlignField,
  type ColumnMatch,
} from './import-align';
import { RECORD_KINDS, type FieldSpec, type RecordKind, type RecordValues } from './records';
import type { Store } from './store';
import type { BillingMethod, Dataset, Id, IsoDate, IsoDateTime, LeaveOverrideKind, PurCategory, User } from './types';
import { orgLinksOn, withoutHandOvers } from './org-links';
// P91: the item register's own kinds (item types, units, bulk stock), saved through the Items screen's own actions.
import { CENTRAL_PARTIES } from './items';
import {
  ITEM_CATEGORY_WORDS,
  ITEM_IMPORT_KINDS,
  ITEM_TRACKING_WORDS,
  ITEM_UOM_WORDS,
  type ItemImportKind,
  type ItemListOutcome,
  type ItemListRow,
  type ItemStockRow,
  type ItemTypeRow,
  type ItemUnitRow,
} from './item-import';
import { P91_BIZ_IMPORTS, P91_BIZ_KINDS, isBizImportKind, saveBizRow, type BizImportSaver, type P91BizImportKind } from './org-import-biz';
import { OpsImportRows, P91_IMPORTS, P91_IMPORT_KINDS, isP91Kind, type P91ImportKind, type P91ImportSaver } from './org-import-ops';

/** P81: records that are not plain record forms but have their own add path, imported row by row through it. */
export type ExtraImportKind =
  'client' | 'contract' | 'leaveEntitlement' | P90ImportKind | ItemImportKind | P91BizImportKind | P91ImportKind;
/**
 * P90 ("Import from any file", Fitri 9 Nov 2026): more screens that keep records staff bring from old spreadsheets.
 * Each row goes through the screen's own add (addFwWorker, addPurSupplier, addPublicHoliday, addBranch, the IT manual
 * asset record), with that add's own permission check: the import never lets anyone write what they could not add by hand.
 */
export type P90ImportKind = 'fwWorker' | 'purSupplier' | 'publicHoliday' | 'branch' | 'itAsset' | 'fwPaper';

/** Supplier categories, as the Procurement screen names them. */
export const PUR_CATEGORY_WORDS: [string, string][] = [
  ['UNIFORM', 'Uniform'],
  ['GUARD_EQUIPMENT', 'Guard equipment'],
  ['DEVICE', 'Device'],
  ['PATROL_DEVICE', 'Patrol device'],
  ['CLEANING', 'Cleaning'],
  ['SERVICES', 'Services'],
  ['IT', 'IT'],
  ['OTHER', 'Other'],
];

export const IT_ASSET_KINDS: [string, string][] = [
  ['LAPTOP', 'Laptop'],
  ['DESKTOP', 'Desktop'],
  ['PHONE', 'Phone'],
  ['TABLET', 'Tablet'],
  ['PRINTER', 'Printer'],
  ['NETWORK', 'Network device'],
  ['CCTV', 'CCTV'],
  ['OTHER', 'Other'],
];
export type ImportKind = RecordKind | ExtraImportKind;

export interface ImportSpec {
  kind: ImportKind;
  label: string;
  table: keyof Dataset;
  companyScoped: boolean;
  keptBy: string;
  screen: string;
  fields: (FieldSpec & { words?: string[] })[];
  note?: string;
}

const sitesField: FieldSpec = {
  key: 'sites',
  label: 'Sites',
  type: 'text',
  help: 'Site codes or names of this company, separated by commas. Leave empty if none yet.',
};

export const EXTRA_IMPORTS: Record<ExtraImportKind, ImportSpec> = {
  client: {
    kind: 'client',
    label: 'Client',
    table: 'clientAccounts',
    companyScoped: true,
    keptBy: 'Company manager, or Operations for clients in their area',
    screen: 'Clients',
    note: 'Each client opens as a new client of the company, with its onboarding checklist, exactly as the Add client form does.',
    fields: [
      {
        key: 'name',
        label: 'Client',
        type: 'text',
        required: true,
        words: ['client name', 'nama pelanggan', 'pelanggan', 'customer', 'klien', 'agensi'],
      },
      sitesField,
      { key: 'contractEndsOn', label: 'Contract ends on', type: 'date' },
    ],
  },
  contract: {
    kind: 'contract',
    label: 'Client contract',
    table: 'contracts',
    companyScoped: true,
    keptBy: 'Company manager',
    screen: 'Contracts',
    note: 'Each contract is recorded as the Add contract form records it (awarded, with its mobilisation list). A client of the same name is linked. Attach each signed copy afterwards on its first mobilisation item.',
    fields: [
      { key: 'clientName', label: 'Client', type: 'text', required: true },
      sitesField,
      { key: 'signedRef', label: 'Signed contract or award reference', type: 'text', required: true },
      { key: 'startOn', label: 'Starts on', type: 'date', required: true },
      { key: 'endOn', label: 'Ends on', type: 'date', required: true },
      {
        key: 'billingMethod',
        label: 'Billing method',
        type: 'select',
        required: true,
        options: Object.entries(BILLING_METHOD_LABEL) as [string, string][],
      },
      { key: 'rate', label: 'Rate per guard-hour (RM)', type: 'number', min: 0 },
      { key: 'fixedFee', label: 'Monthly fee (RM)', type: 'number', min: 0, help: 'For a fixed monthly fee.' },
      { key: 'contractedHours', label: 'Contracted hours a month', type: 'number', min: 0, help: 'Method 2 only.' },
    ],
  },
  leaveEntitlement: {
    kind: 'leaveEntitlement',
    label: 'Leave days above the Act',
    table: 'people',
    companyScoped: true,
    keptBy: 'HR',
    screen: 'HR, Leave',
    note: 'For office staff whose leave days are above the Employment Act, as in their contract. HR may give more, never less; each row is saved as HR saves it by hand.',
    fields: [
      { key: 'staffNo', label: 'Staff number', type: 'text', required: true, help: 'Or the name exactly as in Prima.' },
      {
        key: 'leaveKind',
        label: 'Leave',
        type: 'select',
        required: true,
        options: [
          ['ANNUAL', 'Annual leave'],
          ['SICK', 'Sick leave'],
          ['MATERNITY', 'Maternity leave'],
          ['PATERNITY', 'Paternity leave'],
        ],
      },
      { key: 'days', label: 'Days a year', type: 'number', required: true, min: 1, max: 365 },
      { key: 'note', label: 'Reason', type: 'text', required: true, help: 'For example the contract clause or the old system.' },
    ],
  },
  fwWorker: {
    kind: 'fwWorker',
    label: 'Foreign worker',
    table: 'people',
    companyScoped: true,
    keptBy: 'FWM',
    screen: 'Foreign workers',
    note: 'Each worker is added as FWM adds one by hand, with the paper dates given. Prima keeps only the last 4 characters of a passport number. Papers typed from an old list show as "Typed in, copy not seen" until FWM records the copy.',
    fields: [
      {
        key: 'staffNo',
        label: 'Staff number',
        type: 'text',
        required: true,
        words: ['worker no', 'worker id', 'no pekerja asing', 'fw no'],
      },
      {
        key: 'name',
        label: 'Name',
        type: 'text',
        required: true,
        words: ['worker name', 'nama pekerja asing', 'name as passport', 'nama seperti pasport'],
      },
      { key: 'branch', label: 'Branch', type: 'text', required: true, help: 'The branch name as in Prima.' },
      { key: 'nationality', label: 'Nationality', type: 'text', help: 'Prima holds Nepali foreign workers for now.' },
      { key: 'dob', label: 'Date of birth', type: 'date', required: true },
      {
        key: 'hiredOn',
        label: 'Joined on',
        type: 'date',
        required: true,
        words: ['arrival date', 'tarikh tiba', 'date of arrival', 'tarikh masuk kerja'],
      },
      { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'passportNo', label: 'Passport number', type: 'text', restricted: true, help: 'Only the last 4 characters are kept.' },
      { key: 'passportIssuedOn', label: 'Passport issued on', type: 'date' },
      { key: 'passportExpiresOn', label: 'Passport expires on', type: 'date' },
      { key: 'permitNo', label: 'Work permit (PLKS) number', type: 'text' },
      { key: 'permitIssuedOn', label: 'Work permit issued on', type: 'date' },
      { key: 'permitExpiresOn', label: 'Work permit (PLKS) expires on', type: 'date' },
      { key: 'fomemaExpiresOn', label: 'FOMEMA medical expires on', type: 'date' },
      { key: 'insuranceExpiresOn', label: 'Foreign worker insurance expires on', type: 'date' },
      { key: 'spikpaExpiresOn', label: 'SPIKPA expires on', type: 'date' },
    ],
  },
  // P93: a paper of a worker already in Prima, from the old system (opening record, copy not yet attached).
  fwPaper: {
    kind: 'fwPaper',
    label: 'Foreign worker paper date',
    table: 'credentials',
    companyScoped: true,
    keptBy: 'FWM',
    screen: 'Foreign workers',
    note: 'One row per paper of a worker already in Prima. It is added only where Prima has no date for that paper yet, and shows as "Typed in, copy not seen". The next paper is recorded from its copy, as always.',
    fields: [
      {
        key: 'staffNo',
        label: 'Staff number',
        type: 'text',
        required: true,
        words: ['worker no', 'worker id', 'no pekerja', 'id pekerja', 'fw no'],
      },
      {
        key: 'paper',
        label: 'Paper',
        type: 'text',
        required: true,
        help: 'Work permit (PLKS), passport, FOMEMA, insurance, SPIKPA or KDN letter.',
        words: ['document', 'dokumen', 'jenis dokumen', 'type', 'jenis'],
      },
      {
        key: 'number',
        label: 'Paper number',
        type: 'text',
        restricted: true,
        help: 'For a passport only the last 4 characters are kept.',
        words: ['no dokumen', 'document no', 'no.'],
      },
      { key: 'issuedOn', label: 'Issued on', type: 'date', words: ['tarikh dikeluarkan', 'issue date', 'tarikh keluar'] },
      { key: 'expiresOn', label: 'Expires on', type: 'date', required: true, words: ['tarikh tamat', 'expiry', 'expiry date', 'tamat'] },
    ],
  },
  purSupplier: {
    kind: 'purSupplier',
    label: 'Supplier',
    table: 'purSuppliers',
    companyScoped: true,
    keptBy: 'Procurement',
    screen: 'Procurement',
    note: 'Each supplier is registered as Procurement registers one by hand. Finance still verifies each bank account and reviews each supplier; nothing is paid from an imported row.',
    fields: [
      {
        key: 'name',
        label: 'Supplier',
        type: 'text',
        required: true,
        words: ['supplier', 'supplier name', 'nama pembekal', 'pembekal', 'vendor', 'vendor name', 'company name', 'nama syarikat'],
      },
      { key: 'ssmNo', label: 'SSM number', type: 'text', required: true },
      {
        key: 'categories',
        label: 'Categories',
        type: 'text',
        help: 'Uniform, Guard equipment, Device, Patrol device, Cleaning, Services, IT or Other; several separated by commas.',
      },
      { key: 'bankName', label: 'Bank', type: 'text', required: true },
      { key: 'bankAccount', label: 'Bank account number', type: 'text', required: true, restricted: true },
      { key: 'coiDeclared', label: 'Conflict of interest declared', type: 'bool' },
      { key: 'abcAck', label: 'Anti-bribery acknowledged', type: 'bool' },
    ],
  },
  publicHoliday: {
    kind: 'publicHoliday',
    label: 'Public holiday',
    table: 'publicHolidays',
    companyScoped: false,
    keptBy: 'HR',
    screen: 'HR, Holidays',
    note: 'Each holiday is added as HR adds one by hand. Leave the states empty for a national holiday.',
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true },
      {
        key: 'name',
        label: 'Holiday',
        type: 'text',
        required: true,
        words: ['holiday', 'cuti', 'nama cuti', 'perayaan', 'occasion', 'cuti umum', 'public holiday'],
      },
      { key: 'states', label: 'States', type: 'text', help: 'Empty for the whole country; several separated by commas.' },
      { key: 'note', label: 'Note', type: 'text' },
    ],
  },
  branch: {
    kind: 'branch',
    label: 'Branch',
    table: 'branches',
    companyScoped: true,
    keptBy: 'Company manager',
    screen: 'Branches',
    note: 'Each branch starts as proposed, as the Add branch form makes it; its setup and approval follow as usual.',
    fields: [
      { key: 'name', label: 'Branch', type: 'text', required: true, words: ['branch', 'branch name', 'cawangan', 'nama cawangan'] },
      { key: 'state', label: 'State', type: 'text', required: true },
      {
        key: 'model',
        label: 'Model',
        type: 'select',
        required: true,
        options: [
          ['A', 'Model A'],
          ['B', 'Model B'],
          ['C', 'Model C'],
        ],
      },
    ],
  },
  itAsset: {
    kind: 'itAsset',
    label: 'IT equipment',
    table: 'itAssets',
    companyScoped: true,
    keptBy: 'IT',
    screen: 'IT',
    note: 'Each device is recorded as IT records existing equipment by hand (spare, not connected to anything). A purchase is never made from an imported row.',
    fields: [
      { key: 'tag', label: 'Asset tag', type: 'text', required: true },
      { key: 'serial', label: 'Serial number', type: 'text', required: true },
      {
        key: 'kind',
        label: 'Device kind',
        type: 'select',
        required: true,
        options: IT_ASSET_KINDS,
        words: ['device type', 'jenis peranti', 'equipment type'],
      },
      { key: 'model', label: 'Model', type: 'text', required: true },
      { key: 'location', label: 'Location', type: 'text', required: true },
      {
        key: 'unitLabel',
        label: 'Unit or department',
        type: 'text',
        words: ['department', 'jabatan', 'unit', 'bahagian', 'user', 'pengguna'],
      },
      { key: 'boughtOn', label: 'Bought on', type: 'date' },
      { key: 'warrantyTo', label: 'Warranty until', type: 'date' },
    ],
  },
  // P91 (Fitri, 9 Nov 2026): the Items screen loads the old system's lists. Each row through the screen's own action.
  itemType: {
    kind: 'itemType',
    label: 'Item type',
    table: 'itemSkus',
    companyScoped: false,
    keptBy: 'Store staff and managers (IT for IT devices)',
    screen: 'Items and equipment, Item types',
    note: 'Each item type is added as "New item type" adds one. With no code in the file, the code is made from the name and size (SHIRT-NAVY-L). How a type is tracked is set once. Firearms and ammunition are refused: they stay in Arms Control.',
    fields: [
      {
        key: 'name',
        label: 'Item name',
        type: 'text',
        required: true,
        words: [
          'item name',
          'nama barang',
          'nama item',
          'item',
          'barang',
          'perkara',
          'description',
          'keterangan',
          'keterangan barang',
          'item description',
          'butiran',
        ],
      },
      {
        key: 'sku',
        label: 'Item code',
        type: 'text',
        help: 'Short code, e.g. SHIRT-NAVY-L. Empty: made from the name and size.',
        words: ['item code', 'kod barang', 'kod item', 'code', 'kod', 'sku', 'part no', 'stock code', 'kod stok'],
      },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        required: true,
        options: ITEM_CATEGORY_WORDS,
        words: ['category', 'kategori', 'jenis', 'jenis barang', 'type', 'item type', 'kumpulan', 'group'],
      },
      {
        key: 'tracking',
        label: 'Tracked',
        type: 'select',
        required: true,
        options: ITEM_TRACKING_WORDS,
        help: 'Each unit has its own label (radios, phones, torchlights), or counted by quantity (cleaning stock, small parts).',
        words: ['tracking', 'tracked', 'tracked by', 'jejak', 'kaedah', 'serial or quantity', 'serialised', 'serialized', 'bulk'],
      },
      {
        key: 'unit',
        label: 'Unit',
        type: 'select',
        options: ITEM_UOM_WORDS,
        help: 'PCS, PAIR, SET, BOX, BOTTLE, LITRE or ROLL. Empty: PCS.',
        words: ['unit', 'uom', 'unit of measure', 'unit ukuran', 'ukuran', 'per'],
      },
      { key: 'size', label: 'Size', type: 'text', words: ['size', 'saiz', 'ukuran saiz', 'variant', 'varian'] },
      { key: 'colour', label: 'Colour', type: 'text', words: ['colour', 'color', 'warna'] },
      {
        key: 'consumable',
        label: 'Used up (not expected back)',
        type: 'bool',
        help: 'For stock counted by quantity only.',
        words: ['consumable', 'used up', 'guna habis', 'habis guna', 'pakai buang'],
      },
      {
        key: 'supplierBarcodes',
        label: 'Supplier barcodes',
        type: 'text',
        help: 'The product barcode on the supplier box; several separated by commas. It names the type, never one unit.',
        words: ['barcode', 'supplier barcode', 'kod bar', 'ean', 'upc', 'product barcode'],
      },
    ],
  },
  itemUnit: {
    kind: 'itemUnit',
    label: 'Item units (each with its own label)',
    table: 'physicalItems',
    companyScoped: true,
    keptBy: 'Store staff and managers of the owner company (IT for IT devices)',
    screen: 'Items and equipment, Stock and labels',
    note: 'Each unit is registered as "Register items" registers one: a new Prima ID, owned by the company and held in its store, on the list of labels to print and scan back, then checked. The old tag, where it was, its condition and who held it are kept as a reference only. A holder is never set from a file: after the check the store hands the item over and the person confirms it themselves.',
    fields: [
      {
        key: 'sku',
        label: 'Item type',
        type: 'text',
        required: true,
        help: 'The item code or name as in the catalogue.',
        words: [
          'item type',
          'jenis barang',
          'jenis item',
          'item',
          'barang',
          'nama barang',
          'item name',
          'item code',
          'kod barang',
          'kod item',
          'sku',
          'description',
          'keterangan',
          'perkara',
        ],
      },
      {
        key: 'serial',
        label: 'Maker serial number',
        type: 'text',
        words: [
          'serial',
          'serial no',
          'serial number',
          'no siri',
          'no. siri',
          'nombor siri',
          's n',
          'sn',
          'imei',
          'no imei',
          'maker serial',
        ],
      },
      {
        key: 'tag',
        label: 'Old tag or ID',
        type: 'text',
        help: 'The tag, barcode or asset number in the old system. Kept as a reference; the new Prima label replaces it.',
        words: [
          'old tag',
          'asset tag',
          'tag no',
          'no aset',
          'no. aset',
          'asset no',
          'asset id',
          'kod aset',
          'old id',
          'id lama',
          'no inventori',
          'inventory no',
          'barcode',
          'kod bar',
          'tag',
          'no tag',
          'label lama',
          'old label',
        ],
      },
      {
        key: 'count',
        label: 'How many units',
        type: 'number',
        min: 1,
        max: 50,
        help: 'Empty: one. Only for a row with no serial and no old tag.',
        words: ['qty', 'quantity', 'kuantiti', 'bilangan', 'bil unit', 'jumlah unit', 'units'],
      },
      {
        key: 'location',
        label: 'Where it is now (old record)',
        type: 'text',
        words: ['location', 'lokasi', 'tempat', 'site', 'tapak', 'store', 'stor', 'gudang', 'premis', 'where', 'di mana'],
      },
      { key: 'condition', label: 'Condition (old record)', type: 'text', words: ['condition', 'keadaan', 'kondisi', 'status barang'] },
      {
        key: 'keeper',
        label: 'Held by (old record)',
        type: 'text',
        help: 'Kept as a note for the store. The holder is set only by a handover the person confirms.',
        words: [
          'held by',
          'holder',
          'pemegang',
          'issued to',
          'diberi kepada',
          'dikeluarkan kepada',
          'assigned to',
          'pengguna',
          'user',
          'nama pengguna',
          'kept by',
          'penjaga',
        ],
      },
    ],
  },
  itemStock: {
    kind: 'itemStock',
    label: 'Item stock by quantity',
    table: 'itemLots',
    companyScoped: true,
    keptBy: 'Store staff and managers of the owner company',
    screen: 'Items and equipment, Stock and labels',
    note: 'Each row is an opening balance added as "Add stock" adds it: into the owner company store, for item types counted by quantity. Where the old list says the stock was is kept in the note.',
    fields: [
      {
        key: 'sku',
        label: 'Item type',
        type: 'text',
        required: true,
        help: 'The item code or name as in the catalogue.',
        words: [
          'item type',
          'jenis barang',
          'jenis item',
          'item',
          'barang',
          'nama barang',
          'item name',
          'item code',
          'kod barang',
          'kod item',
          'sku',
          'description',
          'keterangan',
          'perkara',
        ],
      },
      {
        key: 'onHand',
        label: 'Quantity',
        type: 'number',
        required: true,
        min: 1,
        max: 100000,
        words: ['qty', 'quantity', 'kuantiti', 'bilangan', 'baki', 'baki stok', 'stock', 'stok', 'on hand', 'balance', 'jumlah'],
      },
      {
        key: 'location',
        label: 'Where it is now (old record)',
        type: 'text',
        words: ['location', 'lokasi', 'tempat', 'site', 'tapak', 'store', 'stor', 'gudang', 'premis'],
      },
      {
        key: 'note',
        label: 'Where the figure comes from',
        type: 'text',
        help: 'For example the old stock card. Empty: "Opening balance from the old system".',
        words: ['note', 'catatan', 'remarks', 'source', 'sumber', 'rujukan'],
      },
    ],
  },
  // P98 (Fitri, 11 Nov 2026): an old system's item list or stock reports, read on the Items screen (item-report.ts) and
  // sent here one item a row: matched by its old code, a new item type or the same one brought up to date, and the
  // quantity as the chosen company's opening stock when it has none yet.
  itemList: {
    kind: 'itemList',
    label: 'Item list or stock report',
    table: 'itemSkus',
    companyScoped: true,
    keptBy: 'Store staff and managers of the company holding the stock, or the owner',
    screen: 'Items and equipment, Import',
    note: 'Each item is matched by its old code: a new item type is added as "New item type" adds one, or the type already loaded is brought up to date. The quantity becomes the company\'s opening stock only when it has none of that item yet; a figure below zero or not whole is kept as a reference to count.',
    fields: [
      { key: 'code', label: 'Old item code', type: 'text', words: ['item code', 'kod item', 'kod barang', 'code', 'kod', 'sku'] },
      {
        key: 'name',
        label: 'Description',
        type: 'text',
        required: true,
        words: ['description', 'keterangan', 'item name', 'nama barang', 'name'],
      },
      { key: 'group', label: 'Stock group', type: 'text', words: ['stock group', 'kumpulan', 'group'] },
      { key: 'category', label: 'Category', type: 'select', required: true, options: ITEM_CATEGORY_WORDS, words: ['category', 'kategori'] },
      { key: 'tracking', label: 'Tracked', type: 'select', options: ITEM_TRACKING_WORDS, words: ['tracking', 'tracked'] },
      { key: 'unit', label: 'Unit', type: 'text', words: ['uom', 'unit'] },
      { key: 'units', label: 'Units with rate, cost and price', type: 'text', words: ['units'] },
      { key: 'lastCost', label: 'Last supplier cost', type: 'text', words: ['last cost'] },
      { key: 'lastCostUom', label: 'Last cost unit', type: 'text', words: ['last cost uom'] },
      { key: 'supplier', label: 'Last supplier', type: 'text', words: ['supplier', 'pembekal'] },
      { key: 'qty', label: 'Quantity in stock', type: 'text', words: ['qty', 'quantity', 'balance', 'baki'] },
      { key: 'qtyAsOf', label: 'Quantity as at', type: 'text', words: ['as at', 'qty as of'] },
      { key: 'location', label: 'Location', type: 'text', words: ['location', 'lokasi'] },
      { key: 'batch', label: 'Batch', type: 'text', words: ['batch'] },
      { key: 'size', label: 'Size', type: 'text', words: ['size', 'saiz'] },
      { key: 'colour', label: 'Colour', type: 'text', words: ['colour', 'warna'] },
      { key: 'barcode', label: 'Supplier barcode', type: 'text', words: ['barcode'] },
      { key: 'history', label: 'Stock card summary', type: 'text', words: ['history', 'stock card'] },
      { key: 'note', label: 'Note', type: 'text', words: ['note', 'catatan'] },
    ],
  },
  // P91: the business screens' master records (org-import-biz.ts).
  ...P91_BIZ_IMPORTS,
  // P91: Operations, Security, Equipment and HR records (org-import-ops.ts).
  ...P91_IMPORTS,
};

/** Record kinds that may be imported in bulk. */
export const IMPORTABLE_KINDS: readonly ImportKind[] = Object.freeze([
  'site',
  'post',
  'checkpoint',
  'licence',
  'insurancePolicy',
  'insuranceGuarantee',
  'vehicle',
  'stockItem',
  'hostel',
  'officeStaff',
  'amUnit',
  'amAsset',
  'itDomain',
  // P81: the audit's other kinds with a plain form (arms register kinds stay out: vault, firearm, dealer licence,
  // armed job agreements keep their own reviewed paths).
  'insuranceClaim',
  'amWorkOrder',
  'phoneExtension',
  'siteSystem',
  'cmsStaff',
  'armsSupplier',
  'supplierItem',
  'client',
  'contract',
  'leaveEntitlement',
  // P90: Fitri's audit (9 Nov 2026), see docs/P90_IMPORT_AUDIT.md.
  'fwWorker',
  'purSupplier',
  'publicHoliday',
  'branch',
  'itAsset',
  // P93: foreign workers' papers from the old system.
  'fwPaper',
  // P91: the Items screen (item types, units with labels, bulk stock).
  ...ITEM_IMPORT_KINDS,
  // P91: see docs/P91_ADD_IMPORT_BIZ.md.
  ...P91_BIZ_KINDS,
  // P91: see docs/P91_ADD_IMPORT_OPS.md.
  ...P91_IMPORT_KINDS,
] as ImportKind[]);

export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 1_000_000;

const isRecordKind = (k: ImportKind): k is RecordKind => Object.prototype.hasOwnProperty.call(RECORD_KINDS, k);

/** The fields and keeper of an importable kind. */
export function importSpec(kind: ImportKind): ImportSpec {
  if (!IMPORTABLE_KINDS.includes(kind)) throw new ImportError('This kind of record is not imported in bulk.', 400);
  return isRecordKind(kind) ? (RECORD_KINDS[kind] as ImportSpec) : EXTRA_IMPORTS[kind as ExtraImportKind];
}

export interface OrgImportReceipt {
  id: Id;
  /** SHA-256 of kind, company and the cleaned rows. */
  fingerprint: string;
  kind: ImportKind;
  companyId: Id | null;
  rows: number;
  recordIds: Id[];
  byId: Id;
  by: string;
  at: IsoDateTime;
  /** P81: rows of the file the person chose not to import. */
  skippedRows?: number[];
  /** P81: the companies the rows went to, when a Company column sent them to more than one. */
  companyIds?: Id[];
  /** P98: what each item of an item list did (returned with the import, not kept in the receipt). */
  outcomes?: ItemListOutcome[];
  /** N2: what the person said about the backup checked before the load (date or reference). */
  backup?: string;
  /** N2: counts sent to the CEO: rows in the file, loaded, refused (always 0: all rows or none). */
  counts?: { inFile: number; loaded: number; refused: number; ignoredColumns: string[] };
}

export interface ImportRowResult {
  row: number;
  ok: boolean;
  /** P81: left out by the person; not checked, not imported. */
  skipped: boolean;
  problems: string[];
  /** What will be saved, restricted fields masked to the last 4. */
  values: Record<string, string>;
  /** P81: the company the row goes to (from a Company column), and whether the name was a close guess. */
  company: { id: Id; name: string; guess: boolean } | null;
  /** P98: for an item list, what the row would do: a new item type or a change, and its opening stock. */
  outcome?: ItemListOutcome;
}

export interface ImportOptions {
  /** The field for each column of the header row ('' for a column not used). Without it, Prima's own matching. */
  mapping?: string[] | null;
  /** The header row, as an index into the file's rows (blank rows not counted). Without it, Prima finds it. */
  headerRow?: number | null;
  /** File row numbers (as the preview gives them) not to import. */
  skip?: number[] | null;
  /** N2: what the person said about the backup checked before the load (date or reference). */
  backup?: string;
}

type RecordFormLike = {
  spec: (typeof RECORD_KINDS)[RecordKind];
  companyId: Id | null;
  options: Record<string, [string, string][]>;
  chooseCompany?: [string, string][] | null;
};

/** The narrow part of PrimaService the import uses. */
export interface ImportSaver extends BizImportSaver, P91ImportSaver {
  recordForm(user: User, kind: RecordKind, id: Id | null, companyId: Id | null): Promise<RecordFormLike>;
  saveRecord(user: User, kind: RecordKind, id: Id | null, companyId: Id | null, raw: RecordValues): Promise<unknown>;
  addClientAccount(user: User, input: { companyId: Id; name: string; siteIds: Id[]; contractEndsOn: IsoDate | null }): Promise<{ id: Id }>;
  addContract(
    user: User,
    input: {
      companyId: Id;
      clientAccountId: Id | null;
      clientName: string;
      siteIds: Id[];
      startOn: IsoDate;
      endOn: IsoDate;
      billingMethod: BillingMethod;
      rate: number;
      fixedFee: number | null;
      contractedHours?: number | null;
      signedRef: string;
    },
    opts?: { imported?: boolean },
  ): Promise<{ id: Id }>;
  setLeaveOverride(user: User, personId: Id, kind: LeaveOverrideKind, days: number | null, note: string): Promise<unknown>;
  /** P90 kinds: the screen's own add, permission check included. */
  addFwWorker(user: User, input: FwWorkerInput): Promise<{ person: { id: Id } }>;
  /** P93: one paper of a worker already in Prima, from the old system. */
  importFwPaper(
    user: User,
    input: { companyId: Id; staffNo: string; paper: string; number?: string | null; issuedOn?: IsoDate | null; expiresOn: IsoDate },
  ): Promise<{ id: Id }>;
  addPurSupplier(
    user: User,
    companyId: Id,
    input: {
      name: string;
      ssmNo: string;
      categories: PurCategory[];
      bankName: string;
      bankAccount: string;
      coiDeclared: boolean;
      abcAck: boolean;
    },
  ): Promise<{ id: Id }>;
  addPublicHoliday(
    user: User,
    input: { date: IsoDate; name: string; states: string[] | null; compulsory: null; note: string },
  ): Promise<unknown>;
  addBranch(user: User, companyId: Id, input: { name: string; state: string; model: 'A' | 'B' | 'C' }): Promise<{ id: Id }>;
  importItAsset(
    user: User,
    companyId: Id,
    input: {
      tag: string;
      serial: string;
      kind: string;
      model: string;
      location: string;
      unitLabel: string;
      boughtOn: IsoDate | null;
      warrantyTo: IsoDate | null;
    },
  ): Promise<{ id: Id }>;
  /** P91 kinds: the Items screen's own actions (sku.add, item.register, lot.add), permission checks included. */
  itemImportAllowed?(user: User, kind: ItemImportKind, partyId: Id | null): Promise<boolean>;
  importItemType?(user: User, row: ItemTypeRow): Promise<{ id: Id }>;
  importItemUnit?(user: User, row: ItemUnitRow): Promise<{ ids: Id[] }>;
  importItemStock?(user: User, row: ItemStockRow): Promise<{ id: Id }>;
  /** P98: one item of an old item list or stock report (sku.add or sku.update, then lot.add). */
  importItemList?(user: User, row: ItemListRow): Promise<ItemListOutcome>;
}

/** P90: a foreign worker added by FWM by hand or from an old list (no JA record needed). */
export interface FwWorkerInput {
  companyId: Id;
  branchId: Id;
  staffNo: string;
  name: string;
  nationality?: string | null;
  dob: IsoDate;
  hiredOn: IsoDate;
  phone?: string | null;
  passportNo?: string | null;
  passportIssuedOn?: IsoDate | null;
  passportExpiresOn?: IsoDate | null;
  permitNo?: string | null;
  permitIssuedOn?: IsoDate | null;
  permitExpiresOn?: IsoDate | null;
  fomemaExpiresOn?: IsoDate | null;
  insuranceExpiresOn?: IsoDate | null;
  spikpaExpiresOn?: IsoDate | null;
}

export class ImportError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 409,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw new ImportError('The file has a quote that is never closed.', 400);
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * A spreadsheet value to the form's value: yes/no (English or Malay), a choice by key, label or Malay word, refs by id
 * or name, dates as typed in Malaysia or as Excel serials, amounts with RM and commas.
 */
function convert(f: FieldSpec, raw: string, options: [string, string][] | undefined): { value: unknown; problem?: string } {
  const v = raw.trim();
  if (v === '') return { value: f.type === 'bool' ? false : null };
  switch (f.type) {
    case 'bool': {
      const b = normBool(v);
      return b === null ? { value: null, problem: `${f.label}: write yes or no (ya or tidak).` } : { value: b };
    }
    case 'date': {
      const d = normDate(v);
      // A date that is not on the calendar (30/02, 31/04) is refused here, not stored as text.
      if (d.matched && !d.iso) return { value: null, problem: `${f.label}: "${v}" is not a real date.` };
      if (!d.matched) return { value: null, problem: `${f.label}: "${v}" is not a date. Write it as DD/MM/YYYY.` };
      return { value: d.iso };
    }
    case 'number': {
      const n = normMoney(v);
      return n === null ? { value: null, problem: `${f.label}: "${v.slice(0, 40)}" is not a number.` } : { value: n };
    }
    case 'select': {
      const hit = matchOption(v, f.options ?? []);
      // Unknown choices go on to the form's own check, which names the field ("Choose ... from the list").
      return hit !== null ? { value: hit } : { value: v };
    }
    case 'ref': {
      const exact = (options ?? []).filter(([k, label]) => k === v || normHeader(label) === normHeader(v));
      // The list shows "code name" (or "policy number cover"): the code or number alone names it too.
      let hit = exact.length ? exact : (options ?? []).filter(([, label]) => normHeader(label).startsWith(normHeader(v) + ' '));
      // "PL-446289" also prefixes last year's renewed "PL-446289-P" once punctuation is dropped: a code typed exactly
      // as its first word names that one.
      if (hit.length > 1) {
        const word = hit.filter(([, label]) => label.trim().split(/\s+/)[0].toLowerCase() === v.toLowerCase());
        if (word.length === 1) hit = word;
      }
      if (hit.length === 1) return { value: hit[0][0] };
      return {
        value: null,
        problem: hit.length ? `${f.label}: "${v}" matches more than one; use the code.` : `${f.label}: "${v}" is not on the list.`,
      };
    }
    default:
      return { value: v };
  }
}

const DRY = Symbol('dry-run');

/** Run work and roll all of it back (database savepoint, or a snapshot in the in-memory store). */
async function rolledBack<R>(store: Store, fn: () => Promise<R>): Promise<R> {
  let out: R | undefined;
  const unit = store.cleanupTransaction ? store.cleanupTransaction.bind(store) : store.transaction.bind(store);
  try {
    await unit(async () => {
      out = await fn();
      throw DRY;
    });
  } catch (e) {
    if (e !== DRY) throw e;
  }
  return out as R;
}

/** Two people importing the same records at the same moment: the database's unique keys let only one through. */
const SAME_TIME =
  'Someone else has already imported these records, or is importing them now. Nothing of yours was saved; check the list first.';
function sameTimeClash(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === '23505';
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : 'This row could not be saved.';
}

const COMPANY_ALIGN: AlignField = { key: COMPANY_FIELD, label: 'Company', type: 'text' };

type Company = { id: Id; name: string; code?: string };
type Form = { companyId: Id | null; options: Record<string, [string, string][]> };

export class OrgImportService {
  private opsRows: OpsImportRows | null = null;
  /** P98: what the last item list row did (read by the preview and the commit right after the row is saved). */
  private lastOutcome: ItemListOutcome | null = null;
  constructor(
    private store: Store,
    private saver: ImportSaver,
    private now: () => IsoDateTime,
  ) {}

  /** The template for a kind: the column headers, with which are needed and the choices. */
  template(kind: ImportKind) {
    const spec = importSpec(kind);
    return {
      kind,
      label: spec.label,
      keptBy: spec.keptBy,
      companyScoped: spec.companyScoped,
      note: spec.note ?? null,
      columns: spec.fields.map((f) => ({
        key: f.key,
        label: f.label,
        required: !!f.required,
        type: f.type,
        choices: f.type === 'select' ? (f.options ?? []).map(([, l]) => l) : undefined,
        help: f.help ?? null,
        // P91: the record's own header words go to the browser's matcher too ("No. Aset", "Jenis Barang").
        ...(f.words?.length ? { words: f.words } : {}),
      })),
      csvHeader: spec.fields.map((f) => f.key).join(','),
    };
  }

  /** The companies a Company column may name: those the person keeps this record for. */
  private async companyChoices(user: User, kind: ImportKind): Promise<Company[]> {
    const all = (await this.store.list('companies', {})) as unknown as Company[];
    // P91: items may also belong to the central parties (PWVSB central, Merdeka Network IT, Goodwill), which are not companies.
    if ((ITEM_IMPORT_KINDS as readonly ImportKind[]).includes(kind))
      return [...all.map((c) => ({ id: c.id, name: c.name, code: c.code })), ...CENTRAL_PARTIES.map((p) => ({ id: p.id, name: p.name }))];
    if (!isRecordKind(kind)) return all.map((c) => ({ id: c.id, name: c.name, code: c.code }));
    let form: RecordFormLike;
    try {
      form = await this.saver.recordForm(user, kind, null, null);
    } catch {
      return [];
    }
    const byId = new Map(all.map((c) => [c.id, c]));
    return (form.chooseCompany ?? []).map(([id, label]) => {
      const c = byId.get(id);
      return c ? { id, name: c.name, code: c.code } : { id, name: label };
    });
  }

  /** The form for one company: its permission check (throws for someone who does not keep it) and lists. */
  private async formFor(user: User, kind: ImportKind, spec: ImportSpec, cid: Id | null): Promise<Form> {
    if (isRecordKind(kind)) {
      const form = await this.saver.recordForm(user, kind, null, cid);
      if (form.chooseCompany) throw new ImportError('Choose the company the records belong to, or add a Company column.', 400);
      return { companyId: form.companyId, options: form.options };
    }
    if (spec.companyScoped && !cid) throw new ImportError('Choose the company the records belong to, or add a Company column.', 400);
    // P91: the people the Items screen lets add this record, for this company (each row is checked again when saved).
    if (
      (ITEM_IMPORT_KINDS as readonly ImportKind[]).includes(kind) &&
      !(await this.saver.itemImportAllowed?.(user, kind as ItemImportKind, cid))
    )
      throw new ImportError(
        kind === 'itemType'
          ? 'Only store staff and managers (IT for IT devices) add item types.'
          : 'Only store staff of that company (or IT for IT devices) add its items.',
        403,
      );
    return { companyId: cid, options: {} };
  }

  private async prepare(user: User, kind: ImportKind, companyId: Id | null, csv: string, opt: ImportOptions = {}) {
    const spec = importSpec(kind);
    if (typeof csv !== 'string' || !csv.trim()) throw new ImportError('Attach the file (Excel or CSV).', 400);
    if (csv.length > IMPORT_MAX_BYTES) throw new ImportError('The file is too big; split it into parts of 500 rows.', 400);
    // Same permission as adding one record by hand; throws for anyone who does not keep this record.
    const base = spec.companyScoped && !companyId ? null : await this.formFor(user, kind, spec, companyId);
    const table = parseCsv(csv);
    const fields: AlignField[] = [...(spec.fields as AlignField[]), ...(spec.companyScoped ? [COMPANY_ALIGN] : [])];
    let headerRow = findHeaderRow(table, fields);
    if (opt.headerRow !== undefined && opt.headerRow !== null) {
      if (!Number.isInteger(opt.headerRow) || opt.headerRow < 0 || opt.headerRow >= table.length)
        throw new ImportError('Choose a header row inside the file.', 400);
      headerRow = opt.headerRow;
    }
    const header = table[headerRow] ?? [];
    const body = table.slice(headerRow + 1);
    if (!body.length) throw new ImportError('The file has no rows under the column names.', 400);
    if (body.length > IMPORT_MAX_ROWS) throw new ImportError(`At most ${IMPORT_MAX_ROWS} rows at a time.`, 400);
    const width = Math.max(header.length, ...body.map((r) => r.length));
    const head = Array.from({ length: width }, (_, i) => header[i] ?? '');
    const auto = alignColumns(head, body, fields);
    let columns: ColumnMatch[] = auto;
    if (opt.mapping) {
      if (!Array.isArray(opt.mapping) || opt.mapping.length > width + 1)
        throw new ImportError('The column choices do not fit this file. Check the file again.', 400);
      const seen = new Map<string, number>();
      columns = auto.map((c) => {
        const want = typeof opt.mapping![c.index] === 'string' ? opt.mapping![c.index] : '';
        if (want && !fields.some((f) => f.key === want))
          throw new ImportError('A column is set to a field this record does not have.', 400);
        if (want && seen.has(want))
          throw new ImportError(`Two columns are set to "${fields.find((f) => f.key === want)!.label}". Choose one of them.`, 400);
        if (want) seen.set(want, c.index);
        return want === c.field ? c : { ...c, field: want || null, how: want ? 'manual' : null, score: want ? 1 : 0 };
      });
    }
    const fieldOf = columns.map((c) => fields.find((f) => f.key === c.field) ?? null);
    const companyCol = columns.findIndex((c) => c.field === COMPANY_FIELD);
    if (spec.companyScoped && !base && companyCol < 0)
      throw new ImportError('Choose the company the records belong to, or add a Company column.', 400);
    const choices = companyCol >= 0 ? await this.companyChoices(user, kind) : [];
    const forms = new Map<string, Promise<Form>>();
    const formOf = (cid: Id | null) => {
      const key = cid ?? '';
      if (base && cid === base.companyId) return Promise.resolve(base);
      if (!forms.has(key)) forms.set(key, this.formFor(user, kind, spec, cid));
      return forms.get(key)!;
    };
    const missing = spec.fields.filter((f) => f.required && !fieldOf.includes(f as AlignField)).map((f) => f.label);
    const ignored = columns.filter((c) => !c.field && c.header).map((c) => c.header);
    const skip = new Set((opt.skip ?? []).filter((n) => Number.isInteger(n)));
    const companyName = new Map(choices.map((c) => [c.id, c.name]));
    const seen = new Set<string>();
    const rows: {
      row: number;
      skipped: boolean;
      companyId: Id | null;
      company: ImportRowResult['company'];
      raw: RecordValues;
      problems: string[];
    }[] = [];
    for (const [i, cells] of body.entries()) {
      const rowNo = headerRow + 2 + i;
      const problems: string[] = [];
      let cid: Id | null = base?.companyId ?? null;
      let company: ImportRowResult['company'] = null;
      if (companyCol >= 0) {
        const text = (cells[companyCol] ?? '').trim();
        const hit = text ? matchCompany(text, choices) : null;
        if (hit) {
          cid = hit.id;
          company = { id: hit.id, name: companyName.get(hit.id) ?? hit.id, guess: !hit.exact };
        } else if (text) problems.push(`Company "${text.slice(0, 80)}" is not one of the companies you keep this record for.`);
        else if (!base) problems.push('Company is empty on this row.');
      }
      let form: Form | null = null;
      if (!problems.length || !spec.companyScoped)
        try {
          form = await formOf(cid);
        } catch (e) {
          problems.push(messageOf(e));
        }
      const raw: RecordValues = {};
      fieldOf.forEach((f, c) => {
        if (!f || f.key === COMPANY_FIELD) return;
        const { value, problem } = convert(f as FieldSpec, cells[c] ?? '', form?.options[f.key]);
        if (problem) problems.push(problem);
        (raw as Record<string, unknown>)[f.key] = value;
      });
      const skipped = skip.has(rowNo);
      if (!skipped) {
        const key = cleanupCanonical({ cid, raw });
        if (seen.has(key)) problems.push('The same row appears earlier in the file.');
        seen.add(key);
      }
      rows.push({ row: rowNo, skipped, companyId: form?.companyId ?? cid, company, raw, problems });
    }
    const chosen = rows.filter((r) => !r.skipped);
    const baseId = base?.companyId ?? null;
    // One company and nothing skipped prints exactly as before P81, so a file imported then is still refused now.
    const fingerprint = sha256Hex(
      cleanupCanonical({
        kind,
        companyId: baseId,
        rows: chosen.map((r) => (r.companyId === baseId ? r.raw : { ...r.raw, [COMPANY_FIELD]: r.companyId })),
      }),
    );
    const sample = (i: number, f: AlignField | null) =>
      body
        .map((r) => (r[i] ?? '').trim())
        .filter(Boolean)
        .slice(0, 3)
        .map((v) => (f?.restricted ? `••••${v.slice(-4)}` : v.slice(0, 60)));
    return {
      spec,
      companyId: baseId,
      headerRow,
      columns: columns.map((c, i) => ({ ...c, sample: sample(c.index, fieldOf[i]) })),
      fields: fields.map((f) => ({ key: f.key, label: f.label, required: !!f.required, type: f.type })),
      rows,
      ignored,
      missing,
      fingerprint,
    };
  }

  private shown(spec: ImportSpec, raw: RecordValues): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of spec.fields) {
      const v = (raw as Record<string, unknown>)[f.key];
      if (v === null || v === undefined || v === '') continue;
      const s = String(v);
      out[f.key] = f.restricted ? `••••${s.slice(-4)}` : s.slice(0, 160);
    }
    return out;
  }

  /** Sites named in a cell ("S-01, Menara A"), as ids of this company's sites. */
  private async siteIds(cid: Id, text: unknown): Promise<Id[]> {
    const names = String(text ?? '')
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!names.length) return [];
    const sites = (await this.store.list('sites', { companyId: [cid] })) as unknown as { id: Id; code: string; name: string }[];
    return names.map((n) => {
      const k = normHeader(n);
      const hit = sites.filter((s) => s.id === n || normHeader(s.code) === k || normHeader(s.name) === k);
      if (hit.length !== 1)
        throw new ImportError(
          hit.length ? `Site "${n}" matches more than one site; use its code.` : `Site "${n}" is not a site of this company.`,
          400,
        );
      return hit[0].id;
    });
  }

  /** One row through the record's own save. Returns the new record's id where the save gives it. */
  private async saveRow(user: User, kind: ImportKind, cid: Id | null, raw: RecordValues): Promise<Id | Id[] | null> {
    if (isRecordKind(kind)) {
      await this.saver.saveRecord(user, kind, null, cid, raw);
      return null;
    }
    const v = raw as Record<string, unknown>;
    if (isBizImportKind(kind))
      return saveBizRow(this.saver, (t, f) => this.store.list(t as never, f as never) as Promise<unknown[]>, user, kind, cid, v);
    if (isP91Kind(kind)) return (this.opsRows ??= new OpsImportRows(this.store, this.saver)).save(user, kind, v);
    const companyId = cid as Id;
    const num = (x: unknown) => (x === null || x === undefined || x === '' ? null : Number(x));
    if (kind === 'client') {
      const a = await this.saver.addClientAccount(user, {
        companyId,
        name: String(v.name ?? ''),
        siteIds: await this.siteIds(companyId, v.sites),
        contractEndsOn: (v.contractEndsOn as IsoDate | null) ?? null,
      });
      return a.id;
    }
    if (kind === 'contract') {
      const name = String(v.clientName ?? '').trim();
      const accounts = (await this.store.list('clientAccounts', { companyId })) as unknown as { id: Id; name: string; stage: string }[];
      const acct = accounts.filter((a) => a.stage !== 'ended' && normHeader(a.name) === normHeader(name));
      const c = await this.saver.addContract(
        user,
        {
          companyId,
          clientAccountId: acct.length === 1 ? acct[0].id : null,
          clientName: name,
          siteIds: await this.siteIds(companyId, v.sites),
          startOn: String(v.startOn ?? ''),
          endOn: String(v.endOn ?? ''),
          billingMethod: String(v.billingMethod ?? '') as BillingMethod,
          rate: num(v.rate) ?? 0,
          fixedFee: num(v.fixedFee),
          contractedHours: num(v.contractedHours),
          signedRef: String(v.signedRef ?? ''),
        },
        { imported: true },
      );
      return c.id;
    }
    if (kind === 'fwWorker') {
      const want = String(v.branch ?? '').trim();
      const branches = (await this.store.list('branches', { companyId: [companyId] })) as unknown as {
        id: Id;
        name: string;
        state: string;
        status?: string;
      }[];
      const open = branches.filter((b) => b.status !== 'closed');
      const k = normHeader(want);
      let hit = open.filter((b) => b.id === want || normHeader(b.name) === k);
      // "Kuala Lumpur" for the "KL Branch": a branch named by its state, when only one branch is in that state.
      if (!hit.length) hit = open.filter((b) => normHeader(b.state) === k || normHeader(b.name).includes(k));
      if (hit.length !== 1)
        throw new ImportError(
          hit.length
            ? `Branch "${want}" matches more than one branch; use its full name.`
            : `Branch "${want}" is not a branch of this company.`,
          400,
        );
      const d = (x: unknown) => (x === null || x === undefined || x === '' ? null : String(x));
      const r = await this.saver.addFwWorker(user, {
        companyId,
        branchId: hit[0].id,
        staffNo: String(v.staffNo ?? ''),
        name: String(v.name ?? ''),
        nationality: d(v.nationality),
        dob: String(v.dob ?? ''),
        hiredOn: String(v.hiredOn ?? ''),
        phone: d(v.phone),
        passportNo: d(v.passportNo),
        passportIssuedOn: d(v.passportIssuedOn),
        passportExpiresOn: d(v.passportExpiresOn),
        permitNo: d(v.permitNo),
        permitIssuedOn: d(v.permitIssuedOn),
        permitExpiresOn: d(v.permitExpiresOn),
        fomemaExpiresOn: d(v.fomemaExpiresOn),
        insuranceExpiresOn: d(v.insuranceExpiresOn),
        spikpaExpiresOn: d(v.spikpaExpiresOn),
      });
      return r.person.id;
    }
    if (kind === 'fwPaper') {
      const d = (x: unknown) => (x === null || x === undefined || x === '' ? null : String(x));
      const c = await this.saver.importFwPaper(user, {
        companyId,
        staffNo: String(v.staffNo ?? ''),
        paper: String(v.paper ?? ''),
        number: d(v.number),
        issuedOn: d(v.issuedOn),
        expiresOn: String(v.expiresOn ?? ''),
      });
      return c.id;
    }
    if (kind === 'purSupplier') {
      const cats = String(v.categories ?? '')
        .split(/[,;\n/]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const categories = cats.map((c) => {
        const hit = matchOption(c, PUR_CATEGORY_WORDS);
        if (!hit)
          throw new ImportError(`Category "${c.slice(0, 40)}" is not one of: ${PUR_CATEGORY_WORDS.map(([, l]) => l).join(', ')}.`, 400);
        return hit as PurCategory;
      });
      const s = await this.saver.addPurSupplier(user, companyId, {
        name: String(v.name ?? ''),
        ssmNo: String(v.ssmNo ?? ''),
        categories: [...new Set(categories)],
        bankName: String(v.bankName ?? ''),
        bankAccount: String(v.bankAccount ?? '').replace(/[\s-]/g, ''),
        coiDeclared: v.coiDeclared === true,
        abcAck: v.abcAck === true,
      });
      return s.id;
    }
    if (kind === 'publicHoliday') {
      const states = String(v.states ?? '')
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const r = (await this.saver.addPublicHoliday(user, {
        date: String(v.date ?? ''),
        name: String(v.name ?? ''),
        states: states.length ? states : null,
        compulsory: null,
        note: String(v.note ?? ''),
      })) as { id?: Id } | undefined;
      return r?.id ?? null;
    }
    if (kind === 'branch') {
      const b = await this.saver.addBranch(user, companyId, {
        name: String(v.name ?? ''),
        state: String(v.state ?? ''),
        model: String(v.model ?? '') as 'A' | 'B' | 'C',
      });
      return b.id;
    }
    if (kind === 'itAsset') {
      const a = await this.saver.importItAsset(user, companyId, {
        tag: String(v.tag ?? ''),
        serial: String(v.serial ?? ''),
        kind: String(v.kind ?? ''),
        model: String(v.model ?? ''),
        location: String(v.location ?? ''),
        unitLabel: String(v.unitLabel ?? ''),
        boughtOn: (v.boughtOn as IsoDate | null) ?? null,
        warrantyTo: (v.warrantyTo as IsoDate | null) ?? null,
      });
      return a.id;
    }
    if (kind === 'itemList') {
      if (!this.saver.importItemList) throw new ImportError('Items are not imported here.', 400);
      const t = (x: unknown) => (x === null || x === undefined ? '' : String(x));
      const q = t(v.qty).trim();
      const r = await this.saver.importItemList(user, {
        partyId: companyId ?? null,
        code: t(v.code),
        name: t(v.name),
        group: t(v.group),
        category: t(v.category),
        tracking: t(v.tracking),
        unit: t(v.unit),
        units: t(v.units),
        lastCost: t(v.lastCost),
        lastCostUom: t(v.lastCostUom),
        supplier: t(v.supplier),
        qty: q === '' ? null : Number(q.replace(/,/g, '')),
        qtyAsOf: t(v.qtyAsOf),
        location: t(v.location),
        batch: t(v.batch),
        size: t(v.size),
        colour: t(v.colour),
        barcode: t(v.barcode),
        history: t(v.history),
        note: t(v.note),
      });
      this.lastOutcome = r;
      return r.id;
    }
    if (kind === 'itemType' || kind === 'itemUnit' || kind === 'itemStock') {
      const t = (x: unknown) => (x === null || x === undefined ? '' : String(x));
      if (!this.saver.importItemType || !this.saver.importItemUnit || !this.saver.importItemStock)
        throw new ImportError('Items are not imported here.', 400);
      if (kind === 'itemType') {
        const r = await this.saver.importItemType(user, {
          code: t(v.sku),
          name: t(v.name),
          category: t(v.category),
          tracking: t(v.tracking),
          uom: t(v.unit),
          size: t(v.size),
          colour: t(v.colour),
          consumable: v.consumable === true,
          supplierBarcodes: t(v.supplierBarcodes),
        });
        return r.id;
      }
      if (kind === 'itemUnit') {
        const r = await this.saver.importItemUnit(user, {
          partyId: companyId,
          sku: t(v.sku),
          serial: t(v.serial),
          tag: t(v.tag),
          count: num(v.count),
          location: t(v.location),
          condition: t(v.condition),
          keeper: t(v.keeper),
        });
        return r.ids;
      }
      const r = await this.saver.importItemStock(user, {
        partyId: companyId,
        sku: t(v.sku),
        qty: num(v.onHand),
        location: t(v.location),
        note: t(v.note),
      });
      return r.id;
    }
    // leaveEntitlement: the staff member by staff number (or the exact name) within this company.
    const who = String(v.staffNo ?? '').trim();
    const people = (
      (await this.store.list('people', { companyId: [companyId] })) as unknown as { id: Id; staffNo: string; name: string; role: string }[]
    ).filter((p) => p.role === 'office');
    const byNo = people.filter((p) => normHeader(p.staffNo) === normHeader(who));
    const hit = byNo.length ? byNo : people.filter((p) => normHeader(p.name) === normHeader(who));
    if (hit.length !== 1)
      throw new ImportError(
        hit.length
          ? `"${who}" matches more than one staff member; use the staff number.`
          : `No office staff member "${who}" in this company.`,
        400,
      );
    const days = Number(v.days);
    if (!Number.isInteger(days)) throw new ImportError('Days a year must be a whole number.', 400);
    await this.saver.setLeaveOverride(user, hit[0].id, String(v.leaveKind ?? '') as LeaveOverrideKind, days, String(v.note ?? ''));
    return hit[0].id;
  }

  /** Import runs with the hand-over layer (same switch, same database module); the guide card says the same. */
  private assertOn() {
    if (!orgLinksOn(this.store)) throw new ImportError('Import is switched off here. Ask IT to turn hand-overs and import on.', 403);
  }

  /** Dry run: every chosen row through the real save, then everything rolled back. */
  async preview(user: User, kind: ImportKind, companyId: Id | null, csv: string, opt: ImportOptions = {}) {
    this.assertOn();
    const p = await this.prepare(user, kind, companyId, csv, opt);
    const results: ImportRowResult[] = await rolledBack(this.store, () =>
      withoutHandOvers(this.store, async () => {
        const out: ImportRowResult[] = [];
        for (const r of p.rows) {
          const problems = [...r.problems];
          this.lastOutcome = null;
          if (!r.skipped && !problems.length && !p.missing.length) {
            try {
              await this.store.transaction(() => this.saveRow(user, kind, r.companyId, r.raw));
            } catch (e) {
              problems.push(messageOf(e));
              this.lastOutcome = null;
            }
          }
          const outcome = this.lastOutcome;
          out.push({
            row: r.row,
            ok: !r.skipped && !problems.length && !p.missing.length,
            skipped: r.skipped,
            problems: r.skipped ? [] : problems,
            values: this.shown(p.spec, r.raw),
            company: r.company,
            ...(outcome ? { outcome } : {}),
          });
        }
        return out;
      }),
    );
    const already = (await this.store.list('orgImports', {})).find((x) => x.fingerprint === p.fingerprint) ?? null;
    const chosen = results.filter((r) => !r.skipped);
    return {
      kind,
      label: p.spec.label,
      companyId: p.companyId,
      fingerprint: p.fingerprint,
      headerRow: p.headerRow,
      columns: p.columns,
      fields: p.fields,
      rows: results,
      okRows: chosen.filter((r) => r.ok).length,
      badRows: chosen.filter((r) => !r.ok).length,
      skippedRows: results.filter((r) => r.skipped).length,
      missingColumns: p.missing,
      ignoredColumns: p.ignored,
      alreadyImported: already ? { at: already.at, by: already.by } : null,
      canImport: !already && !p.missing.length && chosen.length > 0 && chosen.every((r) => r.ok),
    };
  }

  /** Import the previewed file: unchanged, every chosen row clean, never twice. All chosen rows or none. */
  async commit(user: User, kind: ImportKind, companyId: Id | null, csv: string, fingerprint: string, opt: ImportOptions = {}) {
    this.assertOn();
    const p = await this.prepare(user, kind, companyId, csv, opt);
    if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '') || fingerprint !== p.fingerprint)
      throw new ImportError('The file changed since the preview. Preview it again.', 409);
    if ((await this.store.list('orgImports', {})).some((x) => x.fingerprint === p.fingerprint))
      throw new ImportError('This file was already imported.', 409);
    const gate = await this.gateOn();
    const backup = String(opt.backup ?? '')
      .trim()
      .slice(0, 200);
    if (gate && !holdsBulkLoadOk(user)) {
      if (backup.length < 3) throw new ImportError('Say which backup was checked before this load (its date or reference).', 400);
      const waiting = await this.waitingOk(user);
      if (waiting.length)
        throw new ImportError(
          `Your load of ${waiting[0].rows} record(s) on ${waiting[0].at.slice(0, 10)} is waiting for the CEO's OK; the next load can go after it.`,
          409,
        );
    }
    if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '') || fingerprint !== p.fingerprint)
      throw new ImportError('The file changed since the preview. Preview it again.', 409);
    if (p.missing.length) throw new ImportError(`Columns needed: ${p.missing.join(', ')}.`, 400);
    const chosen = p.rows.filter((r) => !r.skipped);
    if (!chosen.length) throw new ImportError('Every row is skipped. Choose at least one row to import.', 400);
    const bad = chosen.filter((r) => r.problems.length);
    if (bad.length)
      throw new ImportError(
        `Fix or skip rows ${bad
          .map((r) => r.row)
          .slice(0, 10)
          .join(', ')} first.`,
        400,
      );
    return this.commitOnce(user, kind, p, backup, p.ignored).catch((e) => {
      if (sameTimeClash(e)) throw new ImportError(SAME_TIME, 409);
      throw e;
    });
  }

  private commitOnce(
    user: User,
    kind: ImportKind,
    p: Awaited<ReturnType<OrgImportService['prepare']>>,
    backup = '',
    ignored: string[] = [],
  ) {
    const chosen = p.rows.filter((r) => !r.skipped);
    // P81: the database transaction makes it all or none; the in-memory store (demo, tests) has no rollback of its
    // own, so there the snapshot unit wraps it and a refused row puts back what the earlier rows wrote.
    const unit = <R>(fn: (tx: Store) => Promise<R>): Promise<R> =>
      this.store.cleanupTransaction ? this.store.cleanupTransaction(() => this.store.transaction(fn)) : this.store.transaction(fn);
    return unit(async (tx) => {
      const receipts = await tx.list('orgImports', {});
      if (receipts.some((x) => x.fingerprint === p.fingerprint)) throw new ImportError('This file was already imported.', 409);
      const before = new Set((await tx.list(p.spec.table as never, {})).map((r) => (r as { id: Id }).id));
      const returned: Id[] = [];
      const outcomes: ItemListOutcome[] = [];
      await withoutHandOvers(tx, async () => {
        for (const r of chosen) {
          try {
            this.lastOutcome = null;
            const id = await this.saveRow(user, kind, r.companyId, r.raw);
            if (this.lastOutcome) outcomes.push(this.lastOutcome);
            if (Array.isArray(id)) returned.push(...id);
            else if (id) returned.push(id);
          } catch (e) {
            if (sameTimeClash(e)) throw new ImportError(SAME_TIME, 409);
            throw new ImportError(`Row ${r.row}: ${messageOf(e)} Nothing was imported.`, 400);
          }
        }
      });
      // Public holidays give back the year's list, not the new row: their ids are read from the table, as records' are.
      const recordIds =
        isRecordKind(kind) || kind === 'publicHoliday'
          ? (await tx.list(p.spec.table as never, {})).map((r) => (r as { id: Id }).id).filter((id) => !before.has(id))
          : [...new Set(returned)];
      const at = this.now();
      const companyIds = [...new Set(chosen.map((r) => r.companyId).filter((x): x is Id => !!x))];
      const skippedRows = p.rows.filter((r) => r.skipped).map((r) => r.row);
      const receipt: OrgImportReceipt = {
        id: `oimp-${p.fingerprint.slice(0, 16)}`,
        fingerprint: p.fingerprint,
        kind,
        companyId: p.companyId ?? (companyIds.length === 1 ? companyIds[0] : null),
        rows: chosen.length,
        recordIds,
        byId: user.id,
        by: user.name,
        at,
        ...(skippedRows.length ? { skippedRows } : {}),
        ...(companyIds.length > 1 ? { companyIds } : {}),
        ...(backup ? { backup } : {}),
        counts: {
          inFile: p.rows.length,
          loaded: recordIds.length || chosen.length,
          refused: skippedRows.length,
          ignoredColumns: ignored.slice(0, 20),
        },
      };
      await tx.insert('orgImports', receipt);
      await tx.audit({
        at,
        actor: user.name,
        companyId: receipt.companyId,
        action: 'org.import',
        entity: 'org_import',
        entityId: receipt.id,
        summary: `${chosen.length} ${p.spec.label.toLowerCase()} record${chosen.length === 1 ? '' : 's'} imported from a file${skippedRows.length ? `, ${skippedRows.length} row${skippedRows.length === 1 ? '' : 's'} skipped` : ''}${companyIds.length > 1 ? `, into ${companyIds.length} companies` : ''} (fingerprint ${p.fingerprint.slice(0, 12)}).`,
      });
      return outcomes.length ? { ...receipt, outcomes } : receipt;
    });
  }

  /** N2: the CEO OK gate runs where its table is installed (module bulk-load-ok-v1); elsewhere loads work as before. */
  private async gateOn(): Promise<boolean> {
    return !this.store.hasTable || (await this.store.hasTable('orgImportOks'));
  }

  /** This person's loads the CEO has not OK'd yet. */
  private async waitingOk(user: User): Promise<OrgImportReceipt[]> {
    const mine = (await this.store.list('orgImports', {})).filter((r) => r.byId === user.id);
    if (!mine.length) return [];
    const ok = new Set((await this.store.list('orgImportOks', {})).map((o) => o.receiptId));
    return mine.filter((r) => !ok.has(r.id)).sort((a, b) => a.at.localeCompare(b.at));
  }

  /** Loads with their counts and OK: the CEO sees every load, others their own. */
  async loads(user: User) {
    const gate = await this.gateOn();
    const ceo = holdsBulkLoadOk(user);
    const rows = (await this.store.list('orgImports', {})).filter((r) => ceo || r.byId === user.id);
    const oks = gate ? await this.store.list('orgImportOks', {}) : [];
    const okOf = new Map(oks.map((o) => [o.receiptId, o]));
    return {
      gate,
      canOk: gate && ceo,
      loads: rows
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50)
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          label: importSpec(r.kind)?.label ?? r.kind,
          companyId: r.companyId,
          by: r.by,
          at: r.at,
          backup: r.backup ?? null,
          counts: r.counts ?? { inFile: r.rows, loaded: r.rows, refused: 0, ignoredColumns: [] },
          ok: okOf.get(r.id) ? { by: okOf.get(r.id)!.by, at: okOf.get(r.id)!.at, comment: okOf.get(r.id)!.comment } : null,
          mayOk: gate && ceo && r.byId !== user.id && !okOf.has(r.id),
        })),
    };
  }

  /** The CEO OKs one load with a comment, so that person may load the next file. Never his own; once only. */
  async okLoad(user: User, receiptId: Id, comment: string) {
    if (!holdsBulkLoadOk(user)) throw new ImportError('Only the CEO OKs a bulk load.', 403);
    if (!(await this.gateOn())) throw new ImportError('The bulk load OK is not switched on yet. Ask IT (module bulk-load-ok-v1).', 409);
    const why = String(comment ?? '')
      .trim()
      .slice(0, 500);
    if (why.length < 3) throw new ImportError('Write a comment with the OK (a short one is fine).', 400);
    return this.store.transaction(async (tx) => {
      const r = (await tx.list('orgImports', {})).find((x) => x.id === receiptId);
      if (!r) throw new ImportError('That load was not found.', 400);
      if (r.byId === user.id) throw new ImportError('Nobody OKs their own load.', 403);
      const id = `oimpok-${r.id}`;
      if (await tx.get('orgImportOks', id)) throw new ImportError('That load is already OK.', 409);
      const at = this.now();
      const ok: OrgImportOk = { id, receiptId: r.id, importerId: r.byId, byId: user.id, by: user.name, at, comment: why };
      await tx.insert('orgImportOks', ok);
      await tx.audit({
        at,
        actor: user.name,
        companyId: r.companyId,
        action: 'org.import.ok',
        entity: 'org_import',
        entityId: r.id,
        summary: `Bulk load of ${r.rows} record(s) by ${r.by} OK'd: ${why}`.slice(0, 900),
      });
      return ok;
    });
  }

  /** The CEO's Home: loads waiting for his OK, with the counts. */
  async homeItems(user: User) {
    if (!holdsBulkLoadOk(user) || !(await this.gateOn())) return [];
    const v = await this.loads(user);
    const waiting = v.loads.filter((l) => l.mayOk);
    if (!waiting.length) return [];
    return [
      {
        tone: 'warn' as const,
        tag: 'Bulk data',
        title: `${waiting.length} bulk load(s) waiting for your OK`,
        detail: waiting
          .slice(0, 3)
          .map((l) => `${l.label}: ${l.counts.loaded} loaded of ${l.counts.inFile} by ${l.by}`)
          .join(' · '),
        go: { view: 'handovers' as const },
      },
    ];
  }
}

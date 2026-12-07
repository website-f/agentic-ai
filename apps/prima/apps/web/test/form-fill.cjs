// Form engine fill rules (apps/web/src/views/form-fill.tsx), evaluated from the exact TSX with stubbed imports.
// Synthetic keys and labels only; no browser, server or stored data.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/views/form-fill.tsx'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText;
const store = new Map();
const out = {};
vm.runInNewContext(compiled, {
  exports: out,
  require: (id) => (id === 'react' ? { useState: (x) => [x, () => {}], useEffect: () => {} } : id === '../api' ? { api: {} } : {}),
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  Date,
});
const { nameLabel, pickKindOf, defaultFor, paperKindOf, paperMapFor, todayMyt, readLast, writeLast, companyOptions } = out;

// 1. Boxes that took a typed code become name lists.
assert.equal(pickKindOf('companyId', 'Syarikat (ID)'), 'company');
assert.equal(pickKindOf('ownerCompanyId', 'Owner company id'), 'company');
assert.equal(pickKindOf('personId', 'Staff (person id)'), 'person');
assert.equal(pickKindOf('picId', 'PIC (ID pengguna)'), 'user');
assert.equal(pickKindOf('lineManagerId', 'Line manager (Prima user id)'), 'user');
assert.equal(pickKindOf('siteId', 'Site'), 'site');
assert.equal(pickKindOf('note', 'Catatan'), null);
assert.equal(pickKindOf('amount', 'Amount'), null);

// 2. Prima fills today, this month and the working company; never expiry, due, end or "blank =" boxes.
const now = Date.UTC(2026, 10, 30, 20, 0); // 1 Dec 2026 04:00 in Malaysia
assert.equal(todayMyt(now), '2026-12-01');
assert.equal(defaultFor({ k: 'on', l: 'Tarikh', t: 'date' }, { now }), '2026-12-01');
assert.equal(defaultFor({ k: 'paidOn', l: 'Paid on', t: 'date' }, { now }), '2026-12-01');
assert.equal(defaultFor({ k: 'expiresOn', l: 'Expires on', t: 'date' }, { now }), undefined);
assert.equal(defaultFor({ k: 'end', l: 'End (blank = until ended)', t: 'date' }, { now }), undefined);
assert.equal(defaultFor({ k: 'on', l: 'Tarikh tamat', t: 'date' }, { now }), undefined);
assert.equal(defaultFor({ k: 'period', l: 'Bulan (YYYY-MM)' }, { now }), '2026-12');
assert.equal(defaultFor({ k: 'month', l: 'Month', t: 'select' }, { now }), undefined);
assert.equal(defaultFor({ k: 'companyId', l: 'Company id' }, { companyId: 'co-1' }), 'co-1');
assert.equal(defaultFor({ k: 'companyId', l: 'Company id (blank = all)' }, { companyId: 'co-1' }), undefined);
assert.equal(defaultFor({ k: 'companyId', l: 'Company id' }, {}), undefined);
assert.equal(defaultFor({ k: 'amount', l: 'Amount', t: 'number' }, { now }), undefined);

// 3. Isi automatik: the paper kind from the form, and only values that paper has.
assert.equal(paperKindOf('invoice', 'Rekod invois'), 'invoice');
assert.equal(paperKindOf('repairQuotes', 'Sebut harga'), 'quote');
assert.equal(paperKindOf('receiptAttach', 'Lampir resit'), 'receipt');
assert.equal(paperKindOf('licStep', 'Langkah lesen'), 'licence');
assert.equal(paperKindOf('visit', 'Lawatan'), 'other');
const fields = [
  { k: 'on', t: 'date' },
  { k: 'amount', t: 'number' },
  { k: 'ref' },
  { k: 'expiresOn', t: 'date' },
  { k: 'note' },
  { k: 'docs', t: 'proof' },
];
assert.deepEqual({ ...paperMapFor('receipt', fields) }, { on: 'paperDate', amount: 'amount', ref: 'ref' });
assert.deepEqual({ ...paperMapFor('permit', fields) }, { expiresOn: 'expiresOn' });
assert.deepEqual({ ...paperMapFor('quote', [{ k: 'validUntil', t: 'date' }]) }, { validUntil: 'validUntil' });
assert.deepEqual({ ...paperMapFor('licence', [{ k: 'validUntil', t: 'date' }]) }, { validUntil: 'expiresOn' });
assert.deepEqual({ ...paperMapFor('receipt', [{ k: 'note' }]) }, {});

// 4. Remembered picks are per person and per form box; blocked storage is not an error.
writeLast('u1', 'invSubmit', 'method', 'TRANSFER');
assert.equal(readLast('u1', 'invSubmit', 'method'), 'TRANSFER');
assert.equal(readLast('u2', 'invSubmit', 'method'), undefined);
writeLast('u1', 'invSubmit', 'method', '');
assert.equal(readLast('u1', 'invSubmit', 'method'), 'TRANSFER');

// 5. The company list is only what the server already gave this person, by name.
assert.equal(
  companyOptions({
    companies: [
      { id: 'b', name: 'Beta' },
      { id: 'a', name: 'Alpha' },
    ],
  })
    .map((o) => o.v)
    .join(),
  'a,b',
);
assert.equal(companyOptions(undefined).length, 0);

// 6. Once a box shows names, its label drops the id wording.
assert.equal(nameLabel('Staff (person id)'), 'Staff');
assert.equal(nameLabel('Company id'), 'Company');
assert.equal(nameLabel('Syarikat (ID)'), 'Syarikat');
assert.equal(nameLabel('PIC (ID pengguna)'), 'PIC');
assert.equal(nameLabel('Line manager (Prima user id)'), 'Line manager');
assert.equal(nameLabel('ID barang'), 'barang');
assert.equal(nameLabel('Vault'), 'Vault');

console.log('PASS: form-fill picks, defaults, paper mapping and remembered picks (synthetic values only).');

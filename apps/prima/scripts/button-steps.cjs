#!/usr/bin/env node
// Final and money buttons are marked on purpose (retest of 6 Dec 2026, step 5). A button that ends, cancels, withdraws,
// deletes or cuts something off carries data-step="final"; a button that pays carries data-step="money". The button
// rules (apps/web/src/button-rules.ts) show the named check or the money review only for those marks, never from a guess
// at the words. This check reads every screen file and fails when a button's own words read like such a step but it has
// no mark: mark it, or give it data-no-confirm when the step is safe (it can be undone, or the screen asks already).
//   node scripts/button-steps.cjs          check
//   node scripts/button-steps.cjs --mark   add data-step to every unmarked button the words point to (then review)
const fs = require('node:fs'),
  path = require('node:path'),
  ts = require('typescript');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'apps/web/src');

/** Words that read like a step that cannot be put back, and words that send money (English as written). */
const FINAL =
  /^(end\b|terminate|revoke|cut off|void\b|write off|delete\b|cancel \S|withdraw|sign \S.* out|close (the )?(case|account|contract)|take (it )?out\b|tamatkan|batalkan \S|padam|tarik balik|hapus|putuskan|keluarkan rekod|batal (permohonan|tempahan|kerja|perjalanan))/i;
const MONEY =
  /^((pay|bayar)( (now|sekarang|it|this|the payment|bayaran|ini))?$|(pay|bayar) RM|release (the )?payment|lepaskan bayaran|send (it )?to (the )?bank|hantar ke bank|pay (the )?(supplier|claim|advance|staff|guards?)\b)/i;
const PLAIN = /^(cancel|batal|close|tutup|back|kembali|no|tidak|jangan)$/i;
/** Server actions that record money paid out: a button that calls one directly is a money step. */
const MONEY_CALLS =
  /\b(finPayoutRecord|financePayClaim|amRecordPayment|payGuardAdvance)\(|branchSettlementAct\([^)]*'paid'|finControlAction\([^)]*'hostel', 'paid'|guardPayCash\([^)]*"handout"/;

function guess(label) {
  const t = label.replace(/\s+/g, ' ').trim();
  if (!t || PLAIN.test(t)) return null;
  if (MONEY.test(t)) return 'money';
  if (FINAL.test(t)) return 'final';
  return null;
}

/** The words a button can show: its text and the string literals among its children (both sides of a choice). */
function labels(el) {
  const out = [];
  const visit = (n) => {
    if (ts.isJsxText(n)) out.push(n.getText());
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) out.push(n.head.text);
    if (ts.isJsxAttribute(n)) return;
    ts.forEachChild(n, visit);
  };
  for (const c of el.children) visit(c);
  // Text split around an expression ("Pay ", amount) reads as one label too.
  const joined = el.children
    .map((c) => (ts.isJsxText(c) ? c.getText() : ' '))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return [...out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean), joined].filter(Boolean);
}

function attr(open, name) {
  return open.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === name);
}

function scanFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (n) => {
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'button') {
      const open = n.openingElement;
      const kinds = new Set(labels(n).map(guess).filter(Boolean));
      if (MONEY_CALLS.test(open.getText())) kinds.add('money');
      const step = attr(open, 'data-step');
      const optOut = attr(open, 'data-no-confirm');
      const value =
        step?.initializer && ts.isStringLiteral(step.initializer)
          ? step.initializer.text
          : step
            ? step.initializer && ts.isJsxExpression(step.initializer)
              ? 'passed'
              : '?'
            : null;
      const line = sf.getLineAndCharacterOfPosition(open.getStart()).line + 1;
      if (value && value !== 'passed' && value !== 'final' && value !== 'money')
        found.push({ file, line, problem: `data-step="${value}" must be "final" or "money"` });
      else if (kinds.size && !value && !optOut)
        found.push({
          file,
          line,
          problem: `reads like a ${[...kinds].join('/')} step but has no data-step mark`,
          kind: kinds.has('money') ? 'money' : 'final',
          pos: open.tagName.getEnd(),
        });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  scanProps(file, text, sf, found);
  return { text, found };
}

/** A screen's own button component given its words through a prop (submit="Cancel booking", button="Pay"): the
 * caller says the step with step="final" | "money" | "safe", and the component passes it on to its button. */
function scanProps(file, text, sf, found) {
  const visit = (n) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && /^[A-Z]/.test(n.tagName.getText())) {
      for (const a of n.attributes.properties) {
        if (!ts.isJsxAttribute(a) || !['submit', 'button'].includes(a.name.getText()) || !a.initializer) continue;
        const i = a.initializer;
        const s = ts.isStringLiteral(i)
          ? i.text
          : ts.isJsxExpression(i) && i.expression && ts.isStringLiteral(i.expression)
            ? i.expression.text
            : '';
        const kind = guess(s);
        if (kind && !attr(n, 'step')) {
          const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
          found.push({
            file,
            line,
            kind,
            pos: null,
            problem: `<${n.tagName.getText()} ${a.name.getText()}="${s}"> reads like a ${kind} step: give it step="${kind}" (or step="safe")`,
          });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : []));
}

if (require.main === module) {
  const mark = process.argv[2] === '--mark';
  let all = [],
    marked = 0;
  for (const f of files(src)) {
    const { text, found } = scanFile(f);
    if (mark) {
      const edits = found.filter((x) => x.pos != null).sort((a, b) => b.pos - a.pos);
      let out = text;
      for (const e of edits) out = out.slice(0, e.pos) + ` data-step="${e.kind}"` + out.slice(e.pos);
      if (edits.length) (fs.writeFileSync(f, out), (marked += edits.length));
      all.push(...found.filter((x) => x.pos == null));
    } else all.push(...found);
  }
  if (mark) console.log(`button-steps: marked ${marked} button(s).`);
  if (all.length) {
    console.error(`button-steps: ${all.length} button(s) to fix:`);
    for (const x of all) console.error(`  ${path.relative(root, x.file)}:${x.line} ${x.problem}`);
    process.exit(1);
  }
  if (!mark) console.log('button-steps: ok, every final and money button is marked on purpose.');
}
module.exports = { guess };

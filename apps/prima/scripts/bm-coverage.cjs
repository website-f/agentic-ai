#!/usr/bin/env node
// Bahasa Melayu coverage check (retest of 6 Dec 2026, step 4). The screens are written in English and the screen
// translator (apps/web/src/i18n.ts) swaps each English piece it knows. Any screen text the table does not know stays
// English on a BM screen. This check reads every screen file, lists the English text the translator would leave as it
// is, and fails when a file gains text that is not in the known list (apps/web/i18n-gaps.json). Add the Malay to
// i18n.ts, or, for text that must stay English, mark its element data-no-translate.
//   node scripts/bm-coverage.cjs            check
//   node scripts/bm-coverage.cjs --update   rewrite the known list after translating (it may only shrink in review)
//   node scripts/bm-coverage.cjs --top 20   files with the most English left
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'apps/web/src');
const gapsFile = path.join(root, 'apps/web/i18n-gaps.json');

function loadTranslator() {
  const code = ts.transpileModule(fs.readFileSync(path.join(src, 'i18n.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const react = { createContext: () => ({}), useContext: () => ({}) };
  vm.runInNewContext(code, {
    exports,
    require: (m) => (m === 'react' ? react : {}),
    console,
    Map,
    Set,
    RegExp,
    Number,
    String,
    Math,
    Array,
    Object,
    JSON,
    localStorage: undefined,
  });
  // Known to the table counts as translated, also where the Malay is the same word (Format, Agenda, Microsoft Planner).
  return (t) => exports.MESSAGES_KNOWN(t) || exports.tr(t, 'ms') !== t;
}

const ATTRS = new Set(['placeholder', 'aria-label', 'title']);
// Text worth translating: words, not codes, numbers, ids or single symbols.
const wordy = (s) =>
  /[A-Za-z]{2,}/.test(s) &&
  /[a-z]/.test(s) &&
  !/^[\w.-]+\.(tsx?|png|pdf|csv|xlsx?)$/.test(s) &&
  !/^https?:/.test(s) &&
  !/^[a-z][\w-]*$/.test(s);

function textsOf(file) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = [];
  const add = (node, raw) => {
    const t = raw
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (t && wordy(t)) out.push(t);
  };
  const noTranslate = (node) => {
    for (let n = node; n; n = n.parent)
      if (
        ts.isJsxElement(n) &&
        n.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === 'data-no-translate')
      )
        return true;
    return false;
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (!noTranslate(node)) add(node, node.getText());
    } else if (ts.isJsxAttribute(node) && ATTRS.has(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer))
      add(node, node.initializer.text);
    else if (
      ts.isJsxExpression(node) &&
      node.expression &&
      (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression)) &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      if (!noTranslate(node)) add(node, node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : []));
}

function scan() {
  const tr = loadTranslator();
  const gaps = {};
  for (const f of files(src).sort()) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    const left = [...new Set(textsOf(f).filter((t) => !tr(t)))].sort();
    if (left.length) gaps[rel] = left;
  }
  return gaps;
}

if (require.main === module) {
  const gaps = scan();
  const count = (g) => Object.values(g).reduce((n, l) => n + l.length, 0);
  const arg = process.argv[2];
  if (arg === '--update') {
    fs.writeFileSync(gapsFile, JSON.stringify(gaps, null, 1) + '\n');
    console.log(`bm-coverage: known list written, ${count(gaps)} English pieces in ${Object.keys(gaps).length} files.`);
  } else if (arg === '--top') {
    const n = Number(process.argv[3] || 20);
    for (const [f, l] of Object.entries(gaps)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, n))
      console.log(String(l.length).padStart(5), f);
    console.log(`total ${count(gaps)}`);
  } else {
    const known = fs.existsSync(gapsFile) ? JSON.parse(fs.readFileSync(gapsFile, 'utf8')) : {};
    const fresh = [];
    for (const [f, l] of Object.entries(gaps)) {
      const k = new Set(known[f] ?? []);
      for (const t of l) if (!k.has(t)) fresh.push(`${f}: ${t}`);
    }
    if (fresh.length) {
      console.error(
        `bm-coverage: ${fresh.length} new English piece(s) the BM screen cannot translate. Add the Malay to apps/web/src/i18n.ts (or data-no-translate for text that must stay English):`,
      );
      for (const x of fresh.slice(0, 200)) console.error(`  ${x}`);
      process.exit(1);
    }
    console.log(`bm-coverage: ok, ${count(gaps)} known English pieces left (list: apps/web/i18n-gaps.json).`);
  }
}
module.exports = { scan };

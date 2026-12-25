/**
 * What each Prima action (POST) takes, for the AI (P217): its fields, their kind, the values they may have
 * and which may be left out ("?"). 527 of 826 actions say only `Record<string, unknown>`, so the AI guessed
 * ("Annual" for ANNUAL) and Prima refused after a person had already said yes.
 *
 * Nothing is run. Two sources, both Prima's own code read with Prima's own TypeScript:
 *  1. the types of what its screens send (apps/web/src/api): most actions;
 *  2. what the server reads from the body and refuses (apps/api + packages/core): where a screen's type
 *     says nothing ("any record"), and which values and fields the server insists on.
 *
 * Again after every Prima merge (about 1 GB of memory, 15 seconds):
 *
 *   node --max-old-space-size=3000 scripts/prima-bodies.cjs apps/prima apps/api/agentic/prima [--more]
 *
 * bodies.json: action -> its steps ("" when the address has none; "a|b": the same for both) -> field -> kind:
 *   "api/fleet/records/:op": { "close": { "id": "id", "outcome": "PAID|APPEALED", "note": "text" }, ... }
 * Kinds: text, number, date, month, time, id, uuid (a new number for this request), A|B (one of these),
 * document (a file), camera photo (Prima's own camera only), list, record, { name: kind }, kind[] (a list
 * of it), value (Prima's code does not say).
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2]);
const out = path.resolve(process.argv[3]);
const ts = require(require.resolve('typescript', { paths: [root] }));
const web = path.join(root, 'apps/web');
const server = path.join(root, 'apps/api/src');
const { config } = ts.readConfigFile(path.join(web, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, web);
const tests = ['**/*.test.ts', '**/demo*.ts', '**/*.d.ts'];
const screens = ts.sys.readDirectory(path.join(web, 'src'), ['.ts'], tests).filter((f) => /\/(api|connections)\//.test(f));
const program = ts.createProgram([...screens, ...ts.sys.readDirectory(server, ['.ts'], tests)], {
  ...options,
  types: ['vite/client', 'node'],
  experimentalDecorators: true,
  noEmit: true,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();
const Kind = ts.SyntaxKind;

// ---------------------------------------------------------------- a type in a few letters

const MOST_VALUES = 30;
const NAMES = { IsoDate: 'date', IsoDateTime: 'date and time', Id: 'id', IsoTime: 'time' };
const FILES = [[/^Proof/, 'document'], [/^(Evidence|Photo|FaceCapture|StaffShot)/, 'camera photo']];
const file = (name) => FILES.find(([like]) => like.test(name))?.[1];
const nothing = (t) => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined);
const literals = (t) => {
  const each = (t.isUnion() ? t.types : [t]).filter((x) => !nothing(x));
  return each.length && each.every((x) => x.isStringLiteral()) ? each.map((x) => x.value) : null;
};

/** "ANNUAL|SICK", "date", "{ day: date; hours: number }[]"; "" = it does not say. */
function show(type, deep = 0) {
  const alias = type.aliasSymbol?.name;
  if (alias && NAMES[alias]) return NAMES[alias];
  if (file(alias ?? type.symbol?.name ?? '')) return file(alias ?? type.symbol?.name);
  if (type.symbol?.name === 'Promise') return show(checker.getTypeArguments(type)[0], deep);
  if (/^(Set|Map|Date|RegExp)$/.test(type.symbol?.name)) return '';
  const f = type.flags;
  if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return '';
  if (type.isUnion()) {
    const real = type.types.filter((x) => !nothing(x));
    if (real.every((x) => x.flags & ts.TypeFlags.BooleanLiteral)) return real.length > 1 ? 'true|false' : checker.typeToString(real[0]);
    if (real.every((x) => x.isStringLiteral() || x.isNumberLiteral()))
      return real.length > MOST_VALUES ? 'text' : real.map((x) => x.value).join('|');
    const said = [...new Set(real.map((x) => show(x, deep)).filter(Boolean))];
    return said.length && said.length < 4 ? said.join(' or ') : '';
  }
  if (type.isStringLiteral() || type.isNumberLiteral()) return String(type.value);
  if (f & ts.TypeFlags.BooleanLiteral) return checker.typeToString(type);
  if (f & ts.TypeFlags.StringLike) return 'text';
  if (f & ts.TypeFlags.NumberLike) return 'number';
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const of = checker.getTypeArguments(type)[0];
    const said = of ? show(of, deep) : '';
    return !said ? 'list' : /[| ]/.test(said) && !said.startsWith('{') ? `(${said})[]` : `${said}[]`;
  }
  if (deep > 1 || type.getStringIndexType() || type.getCallSignatures().length) return 'record';
  const said = Object.entries(fields(type, deep + 1)).map(([k, v]) => `${k}: ${v}`);
  return said.length && said.length < 26 ? `{ ${said.join('; ')} }` : 'record';
}

/** field (with "?" when it may be left out) -> kind */
function fields(type, deep = 0) {
  const spec = {};
  for (const p of checker.getPropertiesOfType(type)) {
    const at = p.valueDeclaration ?? p.declarations?.[0];
    const is = at ? checker.getTypeOfSymbolAtLocation(p, at) : checker.getDeclaredTypeOfSymbol(p);
    // "IsoDate | null" loses its name: what was written says it
    const written = at && ts.isPropertySignature(at) ? (at.type?.getText() ?? '') : '';
    const named = Object.keys(NAMES).find((n) => new RegExp(`^${n}( \\| (null|undefined))*$`).test(written));
    const free = p.flags & ts.SymbolFlags.Optional || (is.isUnion() && is.types.some(nothing)) || nothing(is);
    spec[p.name + (free ? '?' : '')] = (named ? NAMES[named] : show(is, deep)) || 'value';
  }
  return spec;
}

const bare = (n) => {
  while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAwaitExpression(n)))
    n = n.expression;
  return n;
};

// ---------------------------------------------------------------- 1. what the screens send

const actions = JSON.parse(fs.readFileSync(path.join(out, 'routes.json'), 'utf8')).filter((r) => r.method === 'POST');
const screen = {}; // route -> { fields, open, seen, words: { op: [...] } }

const declared = (n) => {
  const d = checker.getSymbolAtLocation(n);
  return d && (d.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(d) : d).valueDeclaration;
};
/** An address as text, its variable parts as \0n\0 (what they may be is in `values`). */
function address(node, values) {
  node = bare(node);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((x) => address(x.expression, values) + x.literal.text).join('');
  const call = ts.isCallExpression(node);
  if (call && node.expression.getText() === 'encodeURIComponent') return address(node.arguments[0], values);
  // const base = `/assets/work-orders/${id}`, or base(id) => that
  let from = ts.isIdentifier(node) || (call && ts.isIdentifier(node.expression)) ? declared(call ? node.expression : node) : null;
  if (from && ts.isVariableDeclaration(from) && from.initializer) from = bare(from.initializer);
  if (from && call && (ts.isArrowFunction(from) || ts.isFunctionDeclaration(from)))
    from = ts.isBlock(from.body) ? from.body.statements.find(ts.isReturnStatement)?.expression : bare(from.body);
  if (from && (ts.isTemplateExpression(from) || ts.isStringLiteralLike(from))) return address(from, values);
  values.push(literals(checker.getTypeAtLocation(node)));
  return `\u0000${values.length - 1}\u0000`;
}
/** `/leave/${id}/mc-check` -> [[leave], null, [mc-check]]: what each part may be, null = anything. */
function parts(node) {
  const values = [];
  const each = address(node, values).split('?')[0].replace(/^\/?api\//, '/').split('/').filter(Boolean);
  if (!each.length || each[0].includes('\u0000')) return null; // it could be anywhere
  return each.map((x) => {
    const one = /^\u0000(\d+)\u0000$/.exec(x);
    return one ? values[Number(one[1])] : x.includes('\u0000') ? null : [x];
  });
}

/** The actions of Prima this address can be, most of its own words matching. */
function reached(said) {
  const hits = [];
  for (const r of actions) {
    const own = r.path.split('/').slice(1);
    if (own.length !== said.length || !own.every((x, i) => x.startsWith(':') || !said[i] || said[i].includes(x))) continue;
    hits.push([r.path, own.reduce((n, x, i) => n + (x.startsWith(':') ? 0 : said[i] ? 1 : -1), 0)]);
  }
  const best = Math.max(...hits.map(([, n]) => n));
  return hits.filter(([, n]) => n === best).map(([p]) => p);
}

const either = (a, b) => {
  if (!a || !b || a === b) return a ?? b;
  if (a === 'value' || b === 'value') return a === 'value' ? b : a;
  const [x, y] = [a, b].map((k) => (/[ {[]/.test(k) || ['text', 'number', 'date', 'id', 'document', 'list', 'record'].includes(k) ? null : k.split('|')));
  return x && y ? [...new Set([...x, ...y])].join('|') : x ? b : a;
};

function add(route, spec, open) {
  const have = (screen[route] ??= { fields: {}, open: false, seen: 0, words: {} });
  const next = {};
  const names = new Set([...Object.keys(have.fields), ...Object.keys(spec)].map((k) => k.replace(/\?$/, '')));
  for (const n of names) {
    const [a, b] = [have.fields, spec].map((x) => (n in x ? [n, x[n]] : `${n}?` in x ? [`${n}?`, x[`${n}?`]] : null));
    const free = (have.seen && !a) || !b || a?.[0].endsWith('?') || b[0].endsWith('?');
    next[n + (free ? '?' : '')] = either(a?.[1], b?.[1]);
  }
  Object.assign(have, { fields: next, open: have.open || open, seen: have.seen + 1 });
  return have;
}

const unmatched = [];
for (const file of program.getSourceFiles()) {
  if (file.isDeclarationFile || !path.resolve(file.fileName).startsWith(path.join(web, 'src'))) continue;
  const visit = (n) => {
    const i = ts.isCallExpression(n) ? n.arguments.findIndex((a) => ts.isStringLiteral(a) && a.text === 'POST') : -1;
    if (i >= 0 && n.arguments[i + 1]) {
      const said = parts(n.arguments[i + 1]);
      const to = said ? reached(said) : [];
      if (!to.length) unmatched.push(`${path.basename(file.fileName)}: ${n.arguments[i + 1].getText()}`);
      const body = n.arguments[i + 2];
      const sent = body && checker.getTypeAtLocation(body);
      const type = sent && checker.getNonNullableType(sent);
      const loose = (t) => !!(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) || !!t.getStringIndexType();
      const more = body && ts.isObjectLiteralExpression(bare(body)) && bare(body).properties.filter(ts.isSpreadAssignment);
      const open = !!type && (loose(sent) || loose(type) || (more || []).some((x) => loose(checker.getTypeAtLocation(x.expression))));
      // { approve: true } | { approve: false; note }: each is one way to send it
      const ways = !type ? [] : type.isUnion() ? type.types.filter((x) => !nothing(x)) : [type];
      for (const route of to) {
        const have = ways.length ? ways.map((w) => add(route, open ? {} : fields(w), open)).at(-1) : add(route, {}, false);
        route.split('/').slice(1).forEach((x, k) => {
          if (x.startsWith(':') && said[k]) have.words[x.slice(1)] = [...new Set([...(have.words[x.slice(1)] ?? []), ...said[k]])];
        });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
}

// ---------------------------------------------------------------- 2. what the server reads and refuses

const symbol = (n) =>
  !n || !ts.isIdentifier(n)
    ? undefined
    : n.parent && ts.isShorthandPropertyAssignment(n.parent)
      ? checker.getShorthandAssignmentValueSymbol(n.parent)
      : checker.getSymbolAtLocation(n);
const text = (n) => ((n = bare(n)), n && ts.isStringLiteralLike(n) ? n.text : null);

/**
 * One action. `s` says what a name holds while a function is read: `body` the whole body (or an object made
 * from it: name -> field), `one` one field's value, `word` a part of the address (:op), `fixed` a text known.
 * `when` = for which words of the address a line runs: { op: { is: ['close'] | null, not: [] } }.
 */
function serverReads(method, bodyParam, words) {
  const found = []; // { field, when, kind, values, must }
  const known = []; // { part, values, when, only }: the words a part of the address may be; `only`: no other
  const been = new Set();
  let touched = new Set();
  const know = (part, values, when, only = false) => known.push({ part, values, when, only });

  const bodyMap = (n, s) => {
    n = bare(n);
    if (!n) return null;
    if (ts.isIdentifier(n)) return s.body.get(symbol(n)) ?? null;
    if (ts.isBinaryExpression(n) && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(n.operatorToken.kind)) return bodyMap(n.left, s);
    if (ts.isConditionalExpression(n)) return bodyMap(n.whenTrue, s) ?? bodyMap(n.whenFalse, s);
    if (ts.isObjectLiteralExpression(n)) {
      let rest = null;
      const own = new Map();
      for (const p of n.properties) {
        if (ts.isSpreadAssignment(p)) rest = bodyMap(p.expression, s) ?? rest;
        else if (p.name) own.set(p.name.getText(), fieldOf(ts.isPropertyAssignment(p) ? p.initializer : p.name, s));
      }
      return rest || [...own.values()].some(Boolean) ? { rest, own } : null;
    }
    return null;
  };
  const named = (map, name) => (map === true ? name : map.own.has(name) ? map.own.get(name) : map.rest ? named(map.rest, name) : null);
  const loose = (n) => {
    const t = checker.getTypeAtLocation(n);
    return !!(t.flags & ts.TypeFlags.Any) || !!checker.getNonNullableType(t).getStringIndexType();
  };
  /** The field this expression is, as it was sent; "lines[].qty" = the qty of each of its lines. */
  const fieldOf = (n, s) => {
    n = bare(n);
    if (!n) return null;
    if (ts.isIdentifier(n)) return s.one.get(symbol(n)) ?? null;
    if (ts.isPropertyAccessExpression(n)) {
      const map = bodyMap(n.expression, s);
      if (map) return named(map, n.name.text);
      const of = ts.isCallExpression(n.parent) && n.parent.expression === n ? null : loose(n.expression) && fieldOf(n.expression, s);
      return of && of.split(/[.[]/).length < 5 && n.name.text !== 'length' ? `${of}.${n.name.text}` : null;
    }
    if (ts.isElementAccessExpression(n)) {
      const map = bodyMap(n.expression, s);
      const k = map && (text(n.argumentExpression) ?? s.fixed.get(symbol(bare(n.argumentExpression))));
      return k ? named(map, k) : null;
    }
    if (ts.isConditionalExpression(n)) return fieldOf(n.whenFalse, s) ?? fieldOf(n.whenTrue, s);
    // str(b.note ?? '', 'note', 300), proofList(b.proof): a check of what was sent, which gives it back
    if (ts.isCallExpression(n) && n.arguments[0]) {
      const first = checker.getResolvedSignature(n)?.parameters[0];
      const takes = first && checker.getTypeOfSymbolAtLocation(first, n);
      if (!takes || !(takes.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any))) return null;
      const gives = checker.getNonNullableType(checker.getTypeAtLocation(n));
      if (!(gives.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike)) && !checker.isArrayType(gives)) return null;
      const a = bare(n.arguments[0]);
      const spare = ts.isBinaryExpression(a) && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(a.operatorToken.kind);
      return fieldOf(spare ? a.left : a, s);
    }
    return null;
  };
  /** (b.lines as X[]).slice(0, 20): the list itself, for what each of it is. */
  const listOf = (n, s) => {
    n = bare(n);
    while (n && ts.isBinaryExpression(n) && n.operatorToken.kind === Kind.QuestionQuestionToken) n = bare(n.left);
    if (n && ts.isConditionalExpression(n)) return listOf(n.whenTrue, s) ?? listOf(n.whenFalse, s);
    if (n && ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(slice|filter)$/.test(n.expression.name.text))
      return listOf(n.expression.expression, s);
    return n ? fieldOf(n, s) : null;
  };
  const wordOf = (n, s) => {
    n = bare(n);
    if (!n) return null;
    if (ts.isIdentifier(n)) return s.word.get(symbol(n)) ?? null;
    if (!ts.isCallExpression(n)) return null;
    if (n.expression.getText() === 'String') return wordOf(n.arguments[0], s);
    return ts.isPropertyAccessExpression(n.expression) && /^(slice|trim|toString)$/.test(n.expression.name.text)
      ? wordOf(n.expression.expression, s)
      : null;
  };
  /** ['a', 'b'].includes(x), ['a', 'b'].find((x) => x === y): the list's values, and what is looked for. */
  const looked = (n) => {
    n = bare(n);
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return null;
    const how = n.expression.name.text;
    let what = null;
    if (how === 'includes' || how === 'has') what = n.arguments[0];
    else if (how === 'find' || how === 'some') {
      const f = bare(n.arguments[0]);
      const e = f && ts.isArrowFunction(f) && bare(f.body);
      if (e && ts.isBinaryExpression(e) && e.operatorToken.kind === Kind.EqualsEqualsEqualsToken) {
        const x = f.parameters[0]?.name.getText();
        what = e.left.getText() === x ? e.right : e.right.getText() === x ? e.left : null;
      }
    }
    if (!what) return null;
    const type = checker.getTypeAtLocation(n.expression.expression);
    const of = checker.isArrayType(type) || checker.isTupleType(type) ? checker.getTypeArguments(type) : (checker.getTypeArguments?.(type) ?? []);
    let values = of.length ? literals(of.length > 1 ? checker.getUnionType?.(of) ?? of[0] : of[0]) : null;
    if (of.length > 1 && !values) values = of.map((x) => (x.isStringLiteral() ? x.value : null)).filter(Boolean);
    if (!values?.length) {
      // const KINDS: readonly string[] = ['A', 'B']; new Set(['A', 'B'])
      let at = bare(n.expression.expression);
      const d = ts.isIdentifier(at) ? symbol(at) : null;
      const from = d && (d.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(d) : d).valueDeclaration;
      if (from && ts.isVariableDeclaration(from)) at = bare(from.initializer);
      if (at && ts.isNewExpression(at)) at = bare(at.arguments?.[0]);
      if (at && ts.isArrayLiteralExpression(at)) values = at.elements.map(text).filter(Boolean);
    }
    return { what, values: values?.length ? values : null };
  };

  /**
   * For which words of the address this condition holds: { parts: { op: ['close'] }, sure }, null = it says
   * nothing of them, false = never. `sure`: it is about nothing else, so without them it does not hold.
   */
  const chosen = (e, s) => {
    e = bare(e);
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === Kind.EqualsEqualsEqualsToken && text(e.right) !== null) {
        const part = wordOf(e.left, s);
        if (part) return { parts: { [part]: [text(e.right)] }, sure: true };
        const fixed = s.fixed.get(symbol(bare(e.left)));
        return fixed === undefined || fixed === text(e.right) ? null : false;
      }
      if (k === Kind.BarBarToken) {
        const [a, b] = [chosen(e.left, s), chosen(e.right, s)];
        if (a === false) return b;
        if (b === false) return a;
        const part = a && b && Object.keys(a.parts).length === 1 && Object.keys(a.parts)[0];
        return part && b.parts[part] && Object.keys(b.parts).length === 1
          ? { parts: { [part]: [...a.parts[part], ...b.parts[part]] }, sure: a.sure && b.sure }
          : null;
      }
      if (k === Kind.AmpersandAmpersandToken) {
        const [a, b] = [chosen(e.left, s), chosen(e.right, s)];
        if (a === false || b === false) return false;
        return a || b ? { parts: { ...a?.parts, ...b?.parts }, sure: false } : null;
      }
    }
    // Object.hasOwn(STEPS, action), action in STEPS, LIST.includes(action)
    let [what, values] = [null, null];
    const names = (n) => checker.getPropertiesOfType(checker.getTypeAtLocation(n)).map((x) => x.name);
    if (ts.isCallExpression(e) && /(^|\.)hasOwn(Property\.call)?$/.test(e.expression.getText())) [what, values] = [e.arguments[1], names(e.arguments[0])];
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === Kind.InKeyword) [what, values] = [e.left, names(e.right)];
    else {
      const list = looked(e);
      if (list) [what, values] = [list.what, list.values];
    }
    const part = values?.length && wordOf(what, s);
    return part ? { parts: { [part]: values }, sure: true } : null;
  };
  /** `if (!a) throw`, `if (action !== 'approve' && action !== 'return') throw`: it takes no other word. */
  const onlyOf = (e, s) => {
    e = bare(e);
    if (ts.isPrefixUnaryExpression(e) && e.operator === Kind.ExclamationToken) {
      const x = bare(e.operand);
      const c = s.list.get(symbol(x)) ?? chosen(x, s);
      return c && c.sure ? c.parts : null;
    }
    if (!ts.isBinaryExpression(e)) return null;
    const k = e.operatorToken.kind;
    if (k === Kind.ExclamationEqualsEqualsToken) return wordOf(e.left, s) && text(e.right) !== null ? { [wordOf(e.left, s)]: [text(e.right)] } : null;
    if (k !== Kind.AmpersandAmpersandToken) return null;
    const [a, b] = [onlyOf(e.left, s), onlyOf(e.right, s)];
    const part = a && b && Object.keys(a)[0];
    return part && b[part] ? { [part]: [...a[part], ...b[part]] } : null;
  };
  const narrow = (when, to) => {
    for (const [part, values] of Object.entries(to?.parts ?? {})) {
      const now = when[part] ?? { is: null, not: [] };
      const is = (now.is ?? values).filter((x) => values.includes(x) && !now.not.includes(x));
      if (!is.length) return false;
      when = { ...when, [part]: { is, not: [] } };
    }
    return when;
  };
  const without = (when, to) => {
    if (!to?.sure) return when;
    const [[part, values]] = Object.entries(to.parts);
    const now = when[part] ?? { is: null, not: [] };
    const is = now.is && now.is.filter((x) => !values.includes(x));
    return is && !is.length ? false : { ...when, [part]: { is, not: [...now.not, ...values] } };
  };
  const ends = (n) => {
    if (!n) return false;
    if (ts.isBlock(n)) return n.statements.some(ends);
    if (ts.isExpressionStatement(n)) return !!(checker.getTypeAtLocation(n.expression).flags & ts.TypeFlags.Never);
    return ts.isReturnStatement(n) || ts.isThrowStatement(n);
  };
  const refuses = (n) => (ts.isBlock(n) ? n.statements.length > 0 && refuses(n.statements[0]) : ends(n) && !ts.isReturnStatement(n));

  const note = (field, when, more) => {
    touched.add(field);
    found.push({ field, when, ...more });
  };
  const DATES = /\\d\{4\}-(\\d\{2\}|\(0|\[01)/;
  const HOURS = /:\\d\{2\}.*-.*:\\d\{2\}/;
  const ZONE = /\[\+-\]\\d\{2\}:/; // ends in +08:00
  const MONTHS = /\\d\{4\}-(\\d\{2\}|\([^)]*\))\$/;
  const regex = (n) => {
    n = bare(n);
    if (n && ts.isRegularExpressionLiteral(n)) return n.text;
    const d = n && symbol(n);
    const from = d && (d.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(d) : d).valueDeclaration;
    return from && ts.isVariableDeclaration(from) && from.initializer ? regex(from.initializer) : '';
  };
  /** What the code around one use of a field says about it. */
  const seen = (n, field, when, s) => {
    let at = n;
    const same = (x) =>
      ts.isParenthesizedExpression(x) ||
      ts.isNonNullExpression(x) ||
      (ts.isBinaryExpression(x) && x.left === at && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(x.operatorToken.kind));
    while (at.parent && same(at.parent)) at = at.parent;
    const up = at.parent;
    let kind = '';
    let values = null;
    if (ts.isAsExpression(up)) kind = show(checker.getTypeFromTypeNode(up.type));
    else if (ts.isTypeOfExpression(up) && ts.isBinaryExpression(up.parent))
      kind = { string: 'text', number: 'a number', boolean: 'true|false' }[text(up.parent.right)] ?? '';
    else if (ts.isCallExpression(up) && up.arguments[0] === at) {
      const f = up.expression.getText();
      const list = looked(up);
      if (list?.values) values = list.values;
      else if (/^(Number|Number\.(isFinite|isInteger|isSafeInteger))$/.test(f)) kind = 'number';
      else if (f === 'Array.isArray') kind = 'list';
      else if (f === 'Date.parse') kind = 'a moment';
      else if (f === 'String') kind = 'text';
      else if (/\.test$/.test(f)) {
        const r = regex(up.expression.expression);
        kind = /\{8\}-.*\{12\}/.test(r) ? 'uuid' : MONTHS.test(r) ? 'month' : DATES.test(r) ? (/T/.test(r) ? 'date and time' : 'date') : ZONE.test(r) ? 'date and time' : HOURS.test(r) ? 'text like 08:30-17:30' : /:(\\d|\[0-5\])/.test(r) ? 'time' : 'text';
      } else if (/(^|\.)(is\w*(Date|Day)|\w*[dD]ate(Only)?|day)$/.test(f)) kind = 'date';
      else {
        // proofList(b.proof), travelInput(b.travel): what comes out of the check, or what it is declared to take.
        // A stored record: it was its id
        const takes = checker.getResolvedSignature(up)?.parameters[0];
        const of = takes && checker.getTypeOfSymbolAtLocation(takes, up);
        const own = { proofList: 'document[]', proofOf: 'camera photo', evidence: 'camera photo', staffShot: 'camera photo' };
        const said = own[f] ?? (of && of.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike) ? show(of) : show(checker.getTypeAtLocation(up)));
        if (/^\{ by: text; byId: id\b/.test(said)) kind = 'text'; // a comment, stamped with who and when
        else if (/^\{.*\bid: id\b/.test(said)) kind = 'id';
        else if (said && said.length < 400 && !['text', 'number', 'record', 'true|false'].includes(said)) kind = said;
      }
    } else if (ts.isPropertyAccessExpression(up) && up.name.text === 'length' && ts.isBinaryExpression(up.parent) && up.parent.operatorToken.kind === Kind.GreaterThanToken) {
      const most = Number(s.fixed.get(symbol(bare(up.parent.right))) ?? up.parent.right.getText());
      return note(field, when, most > 0 ? { most } : {});
    } else if (ts.isBinaryExpression(up) && /^[!=]==?$/.test(up.operatorToken.getText())) {
      const other = bare(up.left === at ? up.right : up.left);
      if (other.kind === Kind.TrueKeyword || other.kind === Kind.FalseKeyword) kind = 'true|false';
      else if (text(other)) return note(field, when, { compared: text(other) });
      else {
        // LIST.find((x) => x === b.kind)
        const f = ts.findAncestor(up, ts.isArrowFunction);
        const list = f && ts.isCallExpression(f.parent) ? looked(f.parent) : null;
        if (list?.values) values = list.values;
      }
    }
    note(field, when, { kind, values });
  };
  /** note.trim(), String(b.note ?? ''): still the field, for what is insisted on. */
  const heart = (n) => {
    n = bare(n);
    if (n && ts.isBinaryExpression(n) && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(n.operatorToken.kind)) return heart(n.left);
    if (!n || !ts.isCallExpression(n)) return n;
    if (/^(String|Number)$/.test(n.expression.getText())) return heart(n.arguments[0]);
    return ts.isPropertyAccessExpression(n.expression) && /^(trim|slice|replace|replaceAll|normalize|to\w+Case|toString|filter|map)$/.test(n.expression.name.text)
      ? heart(n.expression.expression)
      : n;
  };
  /** `if (!note || when.length < 5) throw`: which fields must be there. */
  const musts = (e, s) => {
    e = bare(e);
    const own = (n) => [fieldOf(heart(n), s)];
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === Kind.BarBarToken) return [...musts(e.left, s), ...musts(e.right, s)];
      const right = e.right.getText();
      const at = bare(e.left);
      if (/^(null|undefined|''|"")$/.test(right) && [Kind.EqualsEqualsToken, Kind.EqualsEqualsEqualsToken].includes(op)) return own(at);
      if (ts.isTypeOfExpression(at) && op === Kind.ExclamationEqualsEqualsToken) return own(at.expression);
      const least = Number(s.fixed.get(symbol(bare(e.right))) ?? right);
      if (ts.isPropertyAccessExpression(at) && at.name.text === 'length')
        return (op === Kind.LessThanToken && !(least <= 0)) || (op === Kind.EqualsEqualsEqualsToken && least === 0) ? own(at.expression) : [];
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === Kind.ExclamationToken) {
      const x = bare(e.operand);
      if (fieldOf(heart(x), s)) return own(x);
      if (ts.isCallExpression(x)) return own(looked(x)?.what ?? x.arguments[0]);
      if (ts.isPropertyAccessExpression(x) && x.name.text === 'length') return own(x.expression);
    }
    return [];
  };

  const bind = (pattern, map, s, when) => {
    for (const e of pattern.elements) {
      const d = checker.getSymbolAtLocation(e.name);
      if (e.dotDotDotToken) s.body.set(d, map);
      else {
        const field = named(map, (e.propertyName ?? e.name).getText());
        if (!field) continue;
        note(field, when, { kind: '' });
        if (d) s.one.set(d, field);
      }
    }
  };

  function walk(n, s, when, soft, deep, fn) {
    if (when === false) return;
    const go = (x, w = when, soft2 = soft) => x && walk(x, s, w, soft2, deep, fn);
    if (ts.isBlock(n) || ts.isSourceFile(n)) {
      let w = when;
      for (const x of n.statements) {
        go(x, w);
        // if (v == null) return []: it may be left out, whatever is insisted on after this
        if (ts.isIfStatement(x) && ends(x.thenStatement) && !refuses(x.thenStatement))
          for (const f of musts(x.expression, s)) if (f) s.free.add(f);
        const to = ts.isIfStatement(x) && !x.elseStatement && ends(x.thenStatement) ? chosen(x.expression, s) : null;
        if (to) w = without(w, to);
        if (w === false) return;
      }
      return;
    }
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
      const [test, yes, no] = ts.isIfStatement(n) ? [n.expression, n.thenStatement, n.elseStatement] : [n.condition, n.whenTrue, n.whenFalse];
      const to = chosen(test, s);
      for (const [part, values] of Object.entries(to ? to.parts : {})) know(part, values, when);
      if (!soft && ts.isIfStatement(n) && refuses(yes)) for (const [part, values] of Object.entries(onlyOf(test, s) ?? {})) know(part, values, when, true);
      go(test);
      // input.times === undefined ? 12 : input.times
      if (ts.isConditionalExpression(n)) for (const f of musts(test, s)) if (f) s.free.add(f);
      if (!soft && ts.isIfStatement(n) && refuses(yes)) {
        const both = bare(test);
        const and = ts.isBinaryExpression(both) && both.operatorToken.kind === Kind.AmpersandAmpersandToken;
        const first = and && bare(both.left);
        const words = and ? chosen(first, s) : null;
        const most = and && ts.isBinaryExpression(first) && first.operatorToken.kind === Kind.ExclamationEqualsEqualsToken && text(first.right) && fieldOf(first.left, s);
        const at = words?.sure ? narrow(when, words) : when;
        if (at) for (const f of musts(words?.sure || most ? both.right : test, s)) if (f && !s.free.has(f)) note(f, at, { must: true, at: test });
      }
      if (to !== false) go(yes, narrow(when, to), soft || !to?.sure);
      go(no, to ? without(when, to) : when, soft || to === null || (to && !to.sure));
      return;
    }
    if (ts.isSwitchStatement(n)) {
      const part = wordOf(n.expression, s);
      const fixed = s.fixed.get(symbol(bare(n.expression)));
      go(n.expression);
      // switch (`${area}.${action}`): two words at once
      const two = ts.isTemplateExpression(bare(n.expression)) && bare(n.expression);
      const [one, other] = two && !two.head.text && two.templateSpans.length === 2 ? two.templateSpans.map((x) => wordOf(x.expression, s)) : [];
      if (one && other) {
        let both = [];
        for (const c of n.caseBlock.clauses) {
          const said = ts.isCaseClause(c) && text(c.expression)?.split(two.templateSpans[0].literal.text);
          if (said?.length === 2) both.push(said);
          if (!c.statements.length) continue;
          for (const [a, b] of both) {
            const first = narrow(when, { parts: { [one]: [a] } });
            if (!first) continue;
            know(one, [a], when);
            know(other, [b], first);
            for (const x of c.statements) go(x, narrow(first, { parts: { [other]: [b] } }));
          }
          both = [];
        }
        return;
      }
      let is = [];
      for (const c of n.caseBlock.clauses) {
        if (ts.isCaseClause(c)) is.push(text(c.expression));
        if (!c.statements.length) continue;
        const mine = is.filter(Boolean);
        is = [];
        if (fixed !== undefined && ts.isCaseClause(c) && !mine.includes(fixed)) continue;
        const w = part && mine.length ? narrow(when, { parts: { [part]: mine } }) : when;
        if (part && mine.length) know(part, mine, when);
        for (const x of c.statements) go(x, w, soft || (!part && fixed === undefined));
      }
      return;
    }
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const map = bodyMap(n.initializer, s);
      const d = checker.getSymbolAtLocation(n.name);
      if (map && ts.isObjectBindingPattern(n.name)) return bind(n.name, map, s, when);
      const list = looked(n.initializer);
      const part = wordOf(n.initializer, s) ?? (list && wordOf(list.what, s));
      if (part) {
        if (list?.values) {
          know(part, list.values, when);
          s.list.set(d, { parts: { [part]: list.values }, sure: true });
        }
        return void s.word.set(d, part);
      }
      if (map === true || map?.rest) return void s.body.set(d, map);
      if (ts.isArrowFunction(bare(n.initializer)) || ts.isFunctionExpression(bare(n.initializer))) return; // read where it is called
      const before = touched;
      touched = new Set();
      go(n.initializer);
      const first = [...touched].sort((a, b) => a.length - b.length)[0];
      if (d && first && [...touched].every((x) => x === first || /^[.[]/.test(x.slice(first.length)) && x.startsWith(first))) s.one.set(d, first);
      touched = new Set([...before, ...touched]);
      return;
    }
    if (ts.isFunctionDeclaration(n)) return;
    if (ts.isElementAccessExpression(n) && wordOf(n.argumentExpression, s)) {
      // ({ saveCompany: () => ..., saveDomain: () => ... })[action]: one function a step
      const part = wordOf(n.argumentExpression, s);
      let table = bare(n.expression);
      const d = ts.isIdentifier(table) ? declared(table) : null;
      if (d && ts.isVariableDeclaration(d)) table = bare(d.initializer);
      if (table && ts.isObjectLiteralExpression(table)) {
        for (const x of table.properties) {
          const f = ts.isPropertyAssignment(x) ? bare(x.initializer) : x;
          const name = x.name && (text(x.name) ?? x.name.getText());
          if (!name || !f.body) continue;
          know(part, [name], when);
          go(f.body, narrow(when, { parts: { [part]: [name] } }));
        }
        return;
      }
    }
    if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
      const d = checker.getSymbolAtLocation(n.initializer.declarations[0].name);
      const of = listOf(n.expression, s);
      if (d && of) s.one.set(d, `${of}[]`);
    }
    if (ts.isBinaryExpression(n) && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(n.operatorToken.kind)) {
      const f = fieldOf(n.left, s); // Number(b.times ?? 1): it has a value of its own
      if (f && ts.isLiteralExpression(n.right) && n.right.text !== '') s.free.add(f);
    }
    const field = fieldOf(n, s);
    if (field && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isIdentifier(n))) {
      seen(n, field, when, s);
      return;
    }
    if (ts.isCallExpression(n)) {
      const each = ts.isPropertyAccessExpression(n.expression) && /^(map|flatMap|forEach|some|every|filter|find)$/.test(n.expression.name.text) && bare(n.arguments[0]);
      const of = each && (ts.isArrowFunction(each) || ts.isFunctionExpression(each)) && each.parameters[0] && listOf(n.expression.expression, s);
      const d = of && checker.getSymbolAtLocation(each.parameters[0].name);
      if (d) s.one.set(d, `${of}[]`);
      const list = looked(n);
      const part = list?.values && wordOf(list.what, s);
      if (part) know(part, list.values, when);
      follow(n, s, when, soft, deep, fn);
    }
    ts.forEachChild(n, (x) => go(x));
  }

  function follow(n, s, when, soft, deep, fn) {
    const to = checker.getResolvedSignature(n)?.declaration;
    if (!to?.body || deep > 7 || to.getSourceFile().isDeclarationFile) return;
    const next = { body: new Map(s.body), one: new Map(s.one), word: new Map(s.word), fixed: new Map(s.fixed), free: new Set(s.free), list: new Map(s.list) };
    let worth = to.pos >= fn.pos && to.end <= fn.end && [...s.body.keys()].some((k) => new RegExp(`\\b${k.name}\\b`).test(to.body.getText()));
    const key = [`${to.getSourceFile().fileName}:${to.pos}`];
    to.parameters.forEach((p, i) => {
      const a = n.arguments[i];
      if (!a) return;
      const d = ts.isIdentifier(p.name) ? checker.getSymbolAtLocation(p.name) : null;
      const map = bodyMap(a, s);
      const own = bare(a);
      const spare = ts.isBinaryExpression(own) && [Kind.QuestionQuestionToken, Kind.BarBarToken].includes(own.operatorToken.kind);
      const one = map ? null : fieldOf(spare ? own.left : own, s);
      const part = map || one ? null : wordOf(a, s);
      const literal = ts.isNumericLiteral(bare(a)) ? bare(a).text : text(a);
      const said = literal ?? (d && ts.isIdentifier(bare(a)) ? s.fixed.get(symbol(bare(a))) : undefined);
      if (map) {
        worth = true;
        if (d) next.body.set(d, map);
        else if (ts.isObjectBindingPattern(p.name)) bind(p.name, map, next, when);
      } else if (one && d) {
        worth = true;
        next.one.set(d, one);
        if (spare) next.free.add(one);
        // what it is declared to be says its kind: decide(id, approve: boolean, note: string)
        const kind = p.type ? show(checker.getTypeFromTypeNode(p.type)) : '';
        if (kind && !/^\{.*\bid: id\b/.test(kind)) note(one, when, { kind }); // a stored record is not what was sent
      } else if (part && d) next.word.set(d, part);
      else if (typeof said === 'string' && d) next.fixed.set(d, said);
      key.push(map ? 'b' : one ?? part ?? said ?? '-');
    });
    if (!worth) return;
    const id = `${key.join('|')}|${JSON.stringify(when)}|${soft}`;
    if (been.has(id)) {
      for (const f of been.has(`${id}#`) ? [] : key.slice(1)) if (f && found.some((x) => x.field === f)) touched.add(f);
      return;
    }
    been.add(id);
    const inner = to.pos >= fn.pos && to.end <= fn.end ? fn : to;
    walk(to.body, next, when, soft, deep + 1, inner);
  }

  const s = { body: new Map(), one: new Map(), word: new Map(), fixed: new Map(), free: new Set(), list: new Map() };
  if (ts.isObjectBindingPattern(bodyParam.name)) bind(bodyParam.name, true, s, {});
  else s.body.set(checker.getSymbolAtLocation(bodyParam.name), true);
  for (const [d, part] of words) s.word.set(d, part);
  walk(method.body, s, {}, false, 0, method);
  return { found, known };
}

const decorator = (n, name) =>
  (ts.getDecorators(n) ?? []).map((d) => d.expression).find((e) => ts.isCallExpression(e) && e.expression.getText() === name);
const server_ = {}; // route -> { found, known }
for (const file of program.getSourceFiles()) {
  if (file.isDeclarationFile || !path.resolve(file.fileName).startsWith(server)) continue;
  file.forEachChild((c) => {
    if (!ts.isClassDeclaration(c) || !decorator(c, 'Controller')) return;
    const at = text(decorator(c, 'Controller').arguments[0]) ?? '';
    for (const m of c.members) {
      const post = ts.isMethodDeclaration(m) && decorator(m, 'Post');
      if (!post) continue;
      const route = [at, text(post.arguments[0])].filter(Boolean).join('/');
      const param = m.parameters.find((p) => decorator(p, 'Body'));
      const words = m.parameters
        .map((p) => [checker.getSymbolAtLocation(p.name), decorator(p, 'Param')])
        .filter(([, d]) => d)
        .map(([d, p]) => [d, text(p.arguments[0])]);
      server_[route] = param ? serverReads(m, param, words) : { found: [], known: [] };
    }
  });
}

// ---------------------------------------------------------------- both together

const BEST = ['uuid', 'date and time', 'date', 'time', 'month', 'id', 'number', 'true|false'];
const PLAIN = new Set(['value', 'text', 'list', 'record']);
const LOOSE = new Set(['value', 'list', 'record']);
/** The kind to believe: a list of values, a date..., then a file or a record, then plain text. */
function best(kinds) {
  const list = kinds.find((k) => /^[^ {[]+\|/.test(k) && k !== 'true|false');
  const real = kinds.filter((k) => !['record', 'value', 'a moment'].includes(k));
  if (kinds.includes('a moment') && real.every((k) => k === 'text')) return 'date and time'; // Date.parse, and nothing says a day
  const a = real.includes('text') ? null : real.find((k) => k === 'a number'); // typeof v === 'number', next to text: either
  return list ?? BEST.find((k) => real.includes(k)) ?? real.find((k) => /document|camera|\{/.test(k)) ?? real.find((k) => /\[\]|list/.test(k)) ?? (a ? 'number' : (real.find((k) => k !== 'a number') ?? ''));
}
const ANY = '*'; // an id: no word of its own
/** Does a line run for these words of the address? A word not said ({} = none) keeps every line. */
const runs = (when, words) =>
  Object.entries(when).every(([part, { is, not }]) => (words[part] === ANY ? !is : !words[part] || (is ? is.includes(words[part]) : !not.includes(words[part]))));
const refused = new Set(); // words a screen's type allows and the server does not
/** Every way to fill in the words of an address: [{ area: 'sql', action: 'post' }, ...]. */
function ways(route, server, typed) {
  let all = [{}];
  for (const [, part] of route.matchAll(/:(\w+)/g))
    all = all.flatMap((words) => {
      if (/(^i|I)d$/.test(part)) return [{ ...words, [part]: ANY }];
      const here = server.known.filter((x) => x.part === part && runs(x.when, words));
      const takes = (w) => here.every((x) => !x.only || x.values.includes(w) || !runs(x.when, { ...words, [part]: w }));
      const each = [...new Set([...here.flatMap((x) => x.values), ...(typed[part] ?? [])])].filter((w) => takes(w) || !refused.add(`${route} ${w}`));
      return each.length ? each.map((w) => ({ ...words, [part]: w })) : [words];
    });
  return all;
}
/** What the server reads when the address has these words. */
function told(found, words) {
  const spec = {};
  for (const x of found) {
    if (!runs(x.when, words)) continue;
    const f = (spec[x.field] ??= { must: false, values: new Set(), compared: new Set(), kinds: [] });
    f.must ||= !!x.must;
    for (const v of x.values ?? []) f.values.add(v);
    if (x.compared) f.compared.add(x.compared);
    if (x.kind) f.kinds.push(x.kind);
    if (x.most) f.most = Math.min(f.most ?? x.most, x.most);
  }
  const inside = {}; // "lines" -> { "[]": ..., "[].qty": ... }
  for (const name of Object.keys(spec)) {
    const [, of, rest] = /^([^.[]+)(.+)$/.exec(name) ?? [];
    if (rest) (inside[of] ??= {})[rest] = spec[name];
  }
  const fieldsOf = {};
  for (const name of new Set(Object.keys(spec).map((x) => x.split(/[.[]/)[0]))) {
    const f = spec[name];
    const own = f ? kindOf(name, f) : '';
    fieldsOf[name] = {
      must: !!f?.must,
      kind: inside[name] && (!own || LOOSE.has(own)) ? folded(inside[name]) || own : own,
      also: f ? [...f.compared] : [],
    };
  }
  return fieldsOf;
}
/** The kind of one field, from its uses, its name and how long it may be. */
function kindOf(name, f) {
  const kind = f.values.size && f.values.size <= MOST_VALUES ? [...f.values].join('|') : best(f.kinds);
  if (!kind || PLAIN.has(kind)) {
    if (f.most === 7 && /month|period|(^(from|to|until)|From|To|Until)$/i.test(name)) return 'month';
    if (f.most === 10 && /(^(on|date|day|from|to|until)|On|Date|Day|From|To|By|Until)$/.test(name)) return 'date';
  }
  if (/(^i|I)d$/.test(name) && (PLAIN.has(kind) || !kind || /^\{|\[\]$|^date/.test(kind))) return 'id';
  return /(^|[a-z])(note|reason|comment|remarks|text|title)$/i.test(name) && kind.startsWith('{') ? 'text' : kind; // it became a record
}
/** What a name says when the code does not: a period is a month, personIds are ids, values are several. */
const NAMED = [
  [/^(period|month)$/, /^id$|\}\[\]$/, 'month'],
  [/(^i|I)ds$/, /^(id|list|(text|id)(\[\])+)$/, 'id[]'],
  [/^(values|details|data|patch)$/, /^(date|month|number|id)$/, 'record'],
  [/(Link|Url)$/, /^date$/, 'text'],
  [/^listId$/, /^number$/, 'id'],
];
const byName = (name, kind) => NAMED.find(([like, was]) => like.test(name) && was.test(kind))?.[2] ?? kind;
/** { "[].item": ..., "[].qty": ... } -> "{ item: text; qty?: number }[]"; { ".name": ... } -> "{ name: text }" */
function folded(rest) {
  const list = Object.keys(rest).some((x) => x.startsWith('[]'));
  const each = Object.entries(rest).map(([x, f]) => [list ? x.replace(/^\[\]/, '') : x, f]);
  const own = each.find(([x]) => !x)?.[1];
  const named = each.filter(([x]) => /^\.[^.[]+$/.test(x)).map(([x, f]) => [x.slice(1), f]);
  if (named.length) {
    const kind = (x, f) => {
      const k = kindOf(x, f);
      return (!k || LOOSE.has(k)) && each.some(([y]) => y.startsWith(`.${x}[`)) ? 'list' : k || 'value';
    };
    const said = named.map(([x, f]) => `${x}${f.must ? '' : '?'}: ${kind(x, f)}`);
    return named.length < 26 ? `{ ${said.join('; ')} }${list ? '[]' : ''}` : list ? 'list' : 'record';
  }
  const kind = own ? kindOf('', own) : '';
  return !list ? '' : !kind || PLAIN.has(kind) && kind !== 'text' ? 'list' : /[| ]/.test(kind) && !kind.startsWith('{') ? `(${kind})[]` : `${kind}[]`;
}

/** A table as it stands in the code (records.ts), with its helpers worked out: date('on', 'On') is { key: 'on', ... }. */
function table(n, names = {}) {
  n = bare(n);
  if (!n || n.kind === Kind.FalseKeyword) return false;
  if (n.kind === Kind.TrueKeyword) return true;
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isIdentifier(n)) return names[n.text];
  if (ts.isArrayLiteralExpression(n)) return n.elements.map((x) => table(x, names));
  if (ts.isObjectLiteralExpression(n)) {
    const own = (p) => ({ [p.name.text]: ts.isShorthandPropertyAssignment(p) ? names[p.name.text] : table(p.initializer, names) });
    return Object.assign({}, ...n.properties.map((p) => (ts.isSpreadAssignment(p) ? table(p.expression, names) : own(p))));
  }
  const helper = ts.isCallExpression(n) && bare(symbol(n.expression)?.valueDeclaration?.initializer);
  if (!helper || !ts.isArrowFunction(helper)) return undefined;
  return table(helper.body, Object.fromEntries(helper.parameters.map((p, i) => [p.name.text, n.arguments[i] ? table(n.arguments[i], names) : table(p.initializer, names)])));
}

/** The record forms (a site, a licence, a vehicle...): one address, and each kind has its own values. */
const FORMS = 'api/records/:kind';
const forms = {};
const written = program.getSourceFiles().find((f) => /core\/src\/records\.ts$/.test(f.fileName));
written.forEachChild((n) => {
  if (!ts.isVariableStatement(n) || n.declarationList.declarations[0].name.text !== 'RECORD_KINDS') return;
  for (const [kind, form] of Object.entries(table(n.declarationList.declarations[0].initializer))) {
    const values = form.fields.map((f) => {
      const some = f.options?.map(([v]) => v).filter(Boolean) ?? []; // '' = none of them
      const like = { bool: 'true|false', textarea: 'text', select: some.join('|'), ref: 'id' }[f.type] ?? f.type;
      return `${f.key}${f.required && some.length === (f.options ?? []).length ? '' : '?'}: ${like}`;
    });
    forms[kind] = { [form.companyScoped ? 'companyId' : 'companyId?']: 'id', 'id?': 'id', values: `{ ${values.join('; ')} }` };
  }
});

// Needed, although the code reads them as if they may be left out: seen by trying each on a sealed copy of Prima.
const NEEDED = {
  'api/ammo/:id/count': 'witness',
  'api/arisha/prepare': 'companyId',
  'api/arms/police-help/:id/outcome': 'proof',
  'api/arms/requests': 'firearmIds',
  'api/assets/extras/:area/:action contractor/rate': 'quality',
  'api/cms/readiness/:siteId/devices': 'kind',
  'api/finance/payouts/record': 'source',
  'api/finance/sql-posting/file': 'docType',
  'api/firearms/:id/collect': 'witness',
  'api/firearms/:id/found': 'witness',
  'api/fw-hostel/:action settings': 'reason',
  'api/fwm/epf-socso/:action draft': 'period',
  'api/guard-pay/loans/:id/:action cancel': 'note',
  'api/integrity/:op overpay.add': 'amount',
  'api/integrity/:op overpay.plan': 'monthly',
  'api/integrity/:op overpay.repay': 'amount',
  'api/it/purchases/:id/:action approve': 'note',
  'api/it/purchases/:id/:action reject': 'note',
  'api/people/:id/fw-papers': 'number',
  'api/quality/:action proposeProfile': 'items',
  'api/records/:kind amTenancy': 'id', // of the unit
  'api/shifts/:id/assign': 'personId',
  'api/vaults/:id/ammo/receive': 'witness',
};
const stale = new Set(Object.keys(NEEDED));

const result = {};
const plain = (k) => k.replace(/\?$/, '');
for (const { path: route } of actions) {
  const s = screen[route];
  const t = server_[route] ?? { found: [], known: [] };
  for (const words of ways(route, t, s?.words ?? {})) {
    const says = told(t.found, words);
    let spec = {};
    if (s && !s.open)
      for (const [k, v] of Object.entries(s.fields)) {
        const own = says[plain(k)];
        const some = v === 'record' && /^\{/.test(own?.kind) && !/\w: /.test(own.kind); // it reads a few of the many
        const better = own?.kind && !some && (own.kind === 'uuid' || (PLAIN.has(v) && !PLAIN.has(own.kind)));
        const kind = better && !(v !== 'value' && /^(number|true)/.test(own.kind)) ? own.kind : v;
        // a screen always sends its note and its files, also when there are none: the server says if they are needed
        const free = own && !own.must && (v.startsWith('document') || /^(note|comment)\??$/.test(k));
        spec[own?.must ? plain(k) : free ? `${plain(k)}?` : k] = byName(plain(k), kind);
      }
    else for (const [k, f] of Object.entries(says)) spec[f.must ? k : `${k}?`] = byName(k, f.kind || (f.also.length > 1 ? f.also.join('|') : 'value'));
    const step = [...route.matchAll(/:(\w+)/g)].map(([, part]) => words[part]).filter((x) => x && x !== ANY).join('/');
    if (route === FORMS) spec = forms[step];
    const needed = NEEDED[`${route} ${step}`.trim()];
    // a photo with its mark is one of Prima's own camera too
    for (const [k, v] of Object.entries(spec)) spec[k] = v.replace(/\{ sha256: text; data: text \}(\[\])?/g, 'camera photo');
    // nothing an AI could give
    for (const [k, v] of Object.entries(spec)) if (k.endsWith('?') && v.startsWith('camera photo')) delete spec[k];
    if (needed && `${needed}?` in spec) {
      stale.delete(`${route} ${step}`.trim());
      spec[needed] = spec[`${needed}?`];
      delete spec[`${needed}?`];
    }
    (result[route] ??= {})[step] = spec;
  }
}
const sorted = Object.keys(result).sort();
// one line per action, one more per step: a merge of Prima shows as what it changed
const line = (k, v, pad) => `${pad}${JSON.stringify(k)}: ${JSON.stringify(v)}`;
for (const [k, ways] of Object.entries(result)) {
  const same = {};
  for (const step of Object.keys(ways).sort()) (same[JSON.stringify(ways[step])] ??= []).push(step);
  result[k] = Object.fromEntries(Object.entries(same).map(([spec, steps]) => [steps.join('|'), JSON.parse(spec)]));
}
const lines = sorted.map((k) => {
  const steps = Object.keys(result[k]);
  return steps.length === 1 && !steps[0] ? line(k, result[k], ' ') : ` ${JSON.stringify(k)}: {\n${steps.map((x) => line(x, result[k][x], '  ')).join(',\n')}\n }`;
});
fs.writeFileSync(path.join(out, 'bodies.json'), `{\n${lines.join(',\n')}\n}\n`);

const loose = actions.map((r) => r.path).filter((p) => !screen[p] || screen[p].open);
const every = sorted.flatMap((k) => Object.entries(result[k]).map(([step, spec]) => [`${k} ${step}`.trim(), spec]));
if (stale.size) console.log(`no longer in NEEDED's words: ${[...stale].join(', ')}`);
console.log(`${actions.length} actions, ${every.length} ways to send them; ${loose.length} read from the server's code`);
if (process.argv.includes('--more')) {
  // the server's reading against the screens' types, where both speak: how far it can be trusted
  const where = (n) => `${path.basename(n.getSourceFile().fileName)}:${n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.getText().replace(/\s+/g, ' ').slice(0, 90)}`;
  let names = 0, missed = [], extra = [], strict = [], mild = [];
  for (const [route, s] of Object.entries(screen)) {
    if (s.open || !server_[route]?.found.length) continue;
    const says = told(server_[route].found, {});
    for (const k of Object.keys(s.fields)) {
      names++;
      if (!says[plain(k)]) missed.push(`${route} ${k}`);
      else if (!says[plain(k)].must && !k.endsWith('?')) mild.push(`${route} ${k}: ${s.fields[k]}`);
      else if (says[plain(k)].must && k.endsWith('?')) strict.push(`${route} ${k}   ${where(server_[route].found.find((x) => x.field === plain(k) && x.must).at)}`);
    }
    for (const k of Object.keys(says)) if (!(k in s.fields) && !(`${k}?` in s.fields)) extra.push(`${route} ${k}`);
  }
  console.log(`checked on ${names} fields the screens send: the server's reading missed ${missed.length}, has ${extra.length} more, insists on ${strict.length} a screen may leave out and not on ${mild.length} it always sends`);
  const needs = actions.flatMap((r) => (server_[r.path]?.found ?? []).filter((x) => x.must).map((x) => `${r.path} ${x.field} ${JSON.stringify(x.when)}   ${where(x.at)}`));
  for (const [n, x] of Object.entries({ missed, extra, strict, mild, needs, refused: [...refused] })) console.log(`${n}:\n  ${x.join('\n  ')}`);
  console.log(`nothing found:\n  ${every.filter(([k, spec]) => !Object.keys(spec).length && loose.includes(k.split(' ')[0])).map(([k]) => k).join('\n  ')}`);
}
console.log(`${Math.round(process.memoryUsage().rss / 1e6)} MB`);

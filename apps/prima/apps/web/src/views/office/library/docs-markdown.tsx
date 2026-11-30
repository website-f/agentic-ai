/**
 * P153: a small, safe Markdown reader for the Library's documents and AI SOPs (the office draws them with
 * react-markdown + GFM, which Prima does not have). Everything becomes React elements, so text people or agents wrote is
 * always escaped; raw HTML shows as plain text (as in the office), and only http(s), mailto and tel links are kept.
 *
 * Covers what the office's documents use: # headings, paragraphs, **bold**, *italic*, ~~struck~~, `code`, links,
 * - and 1. lists (nested by indent), | tables | (with a data-label on each cell for phone cards), > quotes, ---,
 * ``` code blocks ```, and \pagebreak (a page line). A gap the document still needs ([[Client name]]) shows as an
 * amber mark.
 */
import { Fragment, type ReactNode } from 'react';

// ---------- Inline ----------

const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\[\[([^\]\n]+)\]\]|!?\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^\s*][\s\S]*?)\*|(^|[^\w])_([^\s_][\s\S]*?)_(?!\w)|(<br\s*\/?>)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gi;

function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^(https?:|mailto:|tel:)/i.test(h)) return h;
  if (h.startsWith('#') || h.startsWith('/')) return h;
  return null;
}

function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  // Its own copy: bold, italic and link text are read by calling this again, which must not move the outer place.
  const re = new RegExp(INLINE.source, INLINE.flags);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1]) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<mark key={k} className="od-gap">{m[3]}</mark>);
    else if (m[5] !== undefined) {
      const href = safeHref(m[5]);
      const label = m[4] || m[5];
      if (m[0].startsWith('!')) out.push(<span key={k} className="od-md-img">[{label || 'image'}]</span>);
      else if (href) {
        const external = /^(https?:)/i.test(href);
        out.push(
          <a key={k} href={href} {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}>
            {inline(label, k)}
          </a>,
        );
      } else out.push(<Fragment key={k}>{inline(label, k)}</Fragment>);
    } else if (m[6] !== undefined || m[7] !== undefined) out.push(<strong key={k}>{inline(m[6] ?? m[7], k)}</strong>);
    else if (m[8] !== undefined) out.push(<del key={k}>{inline(m[8], k)}</del>);
    else if (m[9] !== undefined) out.push(<em key={k}>{inline(m[9], k)}</em>);
    else if (m[11] !== undefined) {
      // The character before _italic_ was matched with it: keep it as text.
      if (m[10]) out.push(m[10]);
      out.push(<em key={k}>{inline(m[11], k)}</em>);
    } else if (m[12]) out.push(<br key={k} />);
    else if (m[13]) out.push(<a key={k} href={m[13]} target="_blank" rel="noreferrer noopener">{m[13]}</a>);
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A paragraph's lines: a line ending in two spaces or a backslash breaks; others join with a space. */
function paragraph(lines: string[], key: string): ReactNode[] {
  const out: ReactNode[] = [];
  lines.forEach((raw, i) => {
    const hard = / {2,}$/.test(raw) || /\\$/.test(raw);
    const line = raw.replace(/\\$/, '').replace(/\s+$/, '');
    out.push(<Fragment key={`${key}-${i}`}>{inline(line.trimStart(), `${key}-${i}`)}</Fragment>);
    if (i < lines.length - 1) out.push(hard ? <br key={`${key}-br${i}`} /> : ' ');
  });
  return out;
}

// ---------- Blocks ----------

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s{0,3}(```|~~~)(.*)$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const PAGEBREAK = /^\s*\\pagebreak\s*$/;

const cells = (row: string): string[] => {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  // An escaped \| stays in its cell (no look-behind: older phone browsers refuse it).
  return r
    .replace(/\\\|/g, '\u0000')
    .split('|')
    .map((c) => c.trim().replace(/\u0000/g, '|'));
};

const startsBlock = (line: string, next: string | undefined): boolean =>
  HEADING.test(line) ||
  RULE.test(line) ||
  FENCE.test(line) ||
  LIST.test(line) ||
  QUOTE.test(line) ||
  PAGEBREAK.test(line) ||
  (line.includes('|') && next !== undefined && TABLE_SEP.test(next));

interface Item {
  indent: number;
  ordered: boolean;
  start: number;
  text: string[];
  children: Item[];
}

function listTree(lines: string[]): Item[] {
  const root: Item[] = [];
  const stack: Item[] = [];
  for (const line of lines) {
    const m = LIST.exec(line);
    if (!m) {
      // A continuation line belongs to the last item.
      const last = stack.at(-1);
      if (last) last.text.push(line.trim());
      continue;
    }
    const indent = m[1].replace(/\t/g, '    ').length;
    const item: Item = { indent, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10) || 1, text: [m[3]], children: [] };
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    const parent = stack.at(-1);
    if (parent && indent >= parent.indent + 2) parent.children.push(item);
    else root.push(item);
    stack.push(item);
  }
  return root;
}

function renderList(items: Item[], key: string): ReactNode[] {
  // Consecutive items of one kind form one list.
  const groups: Item[][] = [];
  for (const it of items) {
    const g = groups.at(-1);
    if (g && g[0].ordered === it.ordered) g.push(it);
    else groups.push([it]);
  }
  return groups.map((g, gi) => {
    const k = `${key}-${gi}`;
    const lis = g.map((it, i) => {
      const task = /^\[( |x|X)\]\s+/.exec(it.text[0]);
      const text = task ? [it.text[0].slice(task[0].length), ...it.text.slice(1)] : it.text;
      return (
        <li key={`${k}-${i}`}>
          {task && <input type="checkbox" checked={task[1] !== ' '} readOnly disabled aria-hidden="true" />}
          {paragraph(text, `${k}-${i}`)}
          {it.children.length > 0 && renderList(it.children, `${k}-${i}-c`)}
        </li>
      );
    });
    return g[0].ordered ? (
      <ol key={k} start={g[0].start !== 1 ? g[0].start : undefined}>
        {lis}
      </ol>
    ) : (
      <ul key={k}>{lis}</ul>
    );
  });
}

function blocks(src: string, key = 'b'): ReactNode[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `${key}-${n++}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s{0,3}${fence[1]}\\s*$`).test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(
        <pre key={k}>
          <code>{body.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    if (PAGEBREAK.test(line)) {
      out.push(<hr key={k} className="od-md-break" aria-label="Page break" />);
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = h[1].length;
      const content = inline(h[2], k);
      out.push(
        level === 1 ? <h1 key={k}>{content}</h1>
        : level === 2 ? <h2 key={k}>{content}</h2>
        : level === 3 ? <h3 key={k}>{content}</h3>
        : level === 4 ? <h4 key={k}>{content}</h4>
        : level === 5 ? <h5 key={k}>{content}</h5>
        : <h6 key={k}>{content}</h6>,
      );
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={k} />);
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(line);
      const aligns = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : undefined));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]));
      out.push(
        <div key={k} className="od-md-table">
          <table>
            <thead>
              <tr>
                {head.map((c, ci) => (
                  <th key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                    {inline(c, `${k}-h${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {head.map((hc, ci) => (
                    <td key={ci} data-label={hc.replace(/[*_`]/g, '')} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                      {inline(r[ci] ?? '', `${k}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1]);
      out.push(<blockquote key={k}>{blocks(body.join('\n'), k)}</blockquote>);
      continue;
    }
    if (LIST.test(line)) {
      const body: string[] = [];
      while (i < lines.length) {
        const l = lines[i];
        if (LIST.test(l)) body.push(l);
        else if (l.trim() && /^\s+/.test(l)) body.push(l);
        else if (!l.trim() && i + 1 < lines.length && LIST.test(lines[i + 1])) {
          /* a blank line between items keeps the list going */
        } else break;
        i++;
      }
      out.push(...renderList(listTree(body), k));
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i], lines[i + 1]))) para.push(lines[i++]);
    out.push(<p key={k}>{paragraph(para, k)}</p>);
  }
  return out;
}

/** Markdown as safe React elements. `data-no-translate`: the page translator leaves the written words as they are. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className ? `od-md ${className}` : 'od-md'} data-no-translate>
      {blocks(text)}
    </div>
  );
}

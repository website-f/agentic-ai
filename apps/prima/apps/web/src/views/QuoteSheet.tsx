import { useState } from 'react';
import {
  QUOTE_CHECK_WORDS,
  QUOTE_FIELDS,
  QUOTE_SHEET_RULE,
  exportXlsx,
  quoteSheetChecks,
  quoteSheetGaps,
  quoteSheetRead,
  quoteSheetTables,
  type QuoteField,
  type QuoteItem,
  type QuoteRead,
} from '@prima/core';
import { api } from '../api';
import { Card, Empty } from '../kit';
import { readPaperWords } from '../paper-words';
import { ErrorNotice, Loading, useLoad } from '../ui';

/**
 * Quotation sheet (Agentic Office P174, 3 Dec 2026; Loop feedback from the Asset team). Many supplier quotations in one
 * go: each file is read on this device, the rules fill the sheet, the AI only fills what the rules left empty (when it is
 * on), the person checks and corrects every box, then downloads one Excel file for OneDrive or SharePoint. Nothing is
 * kept in Prima; the download is logged like every other download.
 */
interface Row {
  key: string;
  file: string;
  words: string | null;
  problem: string | null;
  read: QuoteRead;
  busy: boolean;
  aiNote: string | null;
}

const LABEL: Record<QuoteField, string> = {
  supplier: 'Supplier',
  quoteNo: 'Quotation no.',
  date: 'Date',
  validUntil: 'Valid until',
  subtotal: 'Sub-total (RM)',
  sst: 'SST (RM)',
  total: 'Total (RM)',
};
const MONEY: QuoteField[] = ['subtotal', 'sst', 'total'];
const DATES: QuoteField[] = ['date', 'validUntil'];
const empty = (): QuoteRead => ({ supplier: null, quoteNo: null, date: null, validUntil: null, subtotal: null, sst: null, total: null, items: [], origin: {} });
const myToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const rm = (n: number | null) => (n === null ? '' : n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function QuoteSheetPanel() {
  const { data: status, error } = useLoad(() => api.quoteSheetStatus(), []);
  const [rows, setRows] = useState<Row[]>([]);
  const [reading, setReading] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!status) return <Loading what="Quotation sheet" />;
  if (!status.allowed) return <Empty title="Quotation sheet">This sheet is for the Asset Management team.</Empty>;
  const today = myToday();

  const patch = (key: string, f: (r: Row) => Row) => setRows((all) => all.map((r) => (r.key === key ? f(r) : r)));

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].slice(0, Math.max(0, QUOTE_SHEET_RULE.maxFiles - rows.length));
    if (list.length < files.length) setNote(`Up to ${QUOTE_SHEET_RULE.maxFiles} quotations in one sheet: download this one, then start another.`);
    setReading((n) => n + list.length);
    for (const file of list) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        const got = await readPaperWords(file);
        const read = got.words ? quoteSheetRead(got.words) : empty();
        setRows((all) => [...all, { key, file: file.name, words: got.words, problem: got.words ? null : got.problem ?? 'unreadable', read, busy: false, aiNote: null }]);
      } catch {
        setRows((all) => [...all, { key, file: file.name, words: null, problem: 'unreadable', read: empty(), busy: false, aiNote: null }]);
      } finally {
        setReading((n) => n - 1);
      }
    }
  };

  const askAi = async (r: Row) => {
    const want = quoteSheetGaps(r.read);
    if (!r.words || !want.length) return;
    patch(r.key, (x) => ({ ...x, busy: true, aiNote: null }));
    try {
      const { found } = await api.quoteSheetAi({ text: r.words, want });
      const got = Object.keys(found);
      patch(r.key, (x) => {
        const read: QuoteRead = { ...x.read, origin: { ...x.read.origin } };
        // Only boxes still empty are filled: anything the person typed meanwhile stays.
        for (const f of QUOTE_FIELDS) {
          const v = found[f];
          if (v !== undefined && v !== null && read[f] === null) {
            (read as unknown as Record<string, unknown>)[f] = v;
            read.origin[f] = 'ai';
          }
        }
        if (found.items?.length && !read.items.length) {
          read.items = found.items;
          read.origin.items = 'ai';
        }
        return { ...x, read, busy: false, aiNote: got.length ? `AI filled: ${got.map((g) => (g === 'items' ? 'item lines' : LABEL[g as QuoteField])).join(', ')}. Check each one.` : 'The AI found nothing more on this quotation.' };
      });
    } catch (e) {
      patch(r.key, (x) => ({ ...x, busy: false, aiNote: e instanceof Error ? e.message : String(e) }));
    }
  };

  const setField = (r: Row, f: QuoteField, raw: string) =>
    patch(r.key, (x) => {
      const t = raw.trim();
      const v = !t ? null : MONEY.includes(f) ? (Number.isFinite(Number(t.replace(/[^\d.]/g, ''))) ? Number(t.replace(/[^\d.]/g, '')) : null) : t;
      return { ...x, read: { ...x.read, [f]: v, origin: { ...x.read.origin, [f]: v === null ? undefined : 'person' } } };
    });

  const setItem = (r: Row, i: number, change: Partial<QuoteItem>) =>
    patch(r.key, (x) => ({ ...x, read: { ...x.read, items: x.read.items.map((it, j) => (j === i ? { ...it, ...change } : it)), origin: { ...x.read.origin, items: 'person' } } }));

  const download = async () => {
    setFault(null);
    const sheets = quoteSheetTables(rows.map((r) => ({ file: r.file, read: r.read })), today);
    try {
      const done = await api.exportLog({ screen: 'assets', tab: 'Quotation sheet', format: 'xlsx', rows: rows.length, reason: 'Quotation sheet for the Asset team folder on OneDrive or SharePoint' });
      const bytes = exportXlsx(sheets, { title: 'Quotation sheet', ref: done.ref, at: done.at, by: done.by, sensitivity: done.sensitivity });
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `quotation-sheet-${today}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNote(`Downloaded (${done.ref}). Put the file in the Asset folder on OneDrive or SharePoint to share it.`);
    } catch (e) {
      setFault(e instanceof Error ? e.message : String(e));
    }
  };

  const gapsLeft = rows.filter((r) => r.words && quoteSheetGaps(r.read).length).length;
  const grand = rows.reduce((s, r) => s + (r.read.total ?? 0), 0);

  return (
    <Card
      title="Quotation sheet"
      sub={`Put in many supplier quotations at once (PDF, photo, Word or Excel). Each is read on this device; ${status.ai ? 'the AI only fills what the rules could not read' : 'the AI is off, so fill what the rules could not read'}. Check every box, then download one Excel file for OneDrive or SharePoint. Nothing is kept in Prima.`}
      actions={
        <>
          <label className="btn btn-sm">
            Add quotations
            <input type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx,.xls,.xlsx,.odt,.ods,.txt,.csv,.eml,.htm,.html,.rtf" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
          </label>
          {status.ai && gapsLeft > 0 && (
            <button className="btn btn-sm" disabled={rows.some((r) => r.busy)} onClick={() => rows.filter((r) => r.words && quoteSheetGaps(r.read).length).forEach((r) => void askAi(r))}>
              Fill gaps with AI ({gapsLeft})
            </button>
          )}
          <button className="btn btn-sm btn-primary" disabled={!rows.length || reading > 0} onClick={() => void download()}>
            Download Excel
          </button>
        </>
      }
    >
      {reading > 0 && <p className="muted small">Reading {reading} file{reading === 1 ? '' : 's'} on this device...</p>}
      {note && <p className="small">{note}</p>}
      {fault && <p className="small" style={{ color: 'var(--crit, #b42318)' }}>{fault}</p>}
      {!rows.length && !reading && <p className="muted">No quotations yet. Press Add quotations and pick every file at once.</p>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>File</th>
                {QUOTE_FIELDS.map((f) => (
                  <th key={f}>{LABEL[f]}</th>
                ))}
                <th>Items</th>
                <th>Checks</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const checks = quoteSheetChecks(r.read, today);
                return [
                  <tr key={r.key}>
                    <td className="small">
                      {r.file}
                      {r.problem && <div className="muted">Could not read this file: type the values in.</div>}
                      {r.aiNote && <div className="muted">{r.aiNote}</div>}
                    </td>
                    {QUOTE_FIELDS.map((f) => (
                      <td key={f}>
                        <input
                          className="input"
                          style={{ minWidth: MONEY.includes(f) ? 90 : DATES.includes(f) ? 130 : 140, background: r.read.origin[f] === 'ai' ? 'var(--info-bg, #eef4ff)' : undefined }}
                          type={DATES.includes(f) ? 'date' : 'text'}
                          inputMode={MONEY.includes(f) ? 'decimal' : undefined}
                          title={r.read.origin[f] === 'ai' ? 'Filled by the AI: check it' : undefined}
                          defaultValue={MONEY.includes(f) ? rm(r.read[f] as number | null).replace(/,/g, '') : ((r.read[f] as string | null) ?? '')}
                          key={`${f}-${String(r.read[f])}`}
                          onBlur={(e) => setField(r, f, e.target.value)}
                        />
                      </td>
                    ))}
                    <td>
                      <button className="btn btn-sm" onClick={() => setOpen(open === r.key ? null : r.key)}>
                        {r.read.items.length} line{r.read.items.length === 1 ? '' : 's'}
                      </button>
                    </td>
                    <td className="small">{checks.length ? checks.map((c) => QUOTE_CHECK_WORDS[c]).join('; ') : 'OK'}</td>
                    <td>
                      {status.ai && r.words && quoteSheetGaps(r.read).length > 0 && (
                        <button className="btn btn-sm" disabled={r.busy} onClick={() => void askAi(r)}>
                          {r.busy ? 'Asking...' : 'AI'}
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                        Remove
                      </button>
                    </td>
                  </tr>,
                  open === r.key && (
                    <tr key={`${r.key}-items`}>
                      <td colSpan={QUOTE_FIELDS.length + 4}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Description</th>
                              <th>Qty</th>
                              <th>Unit</th>
                              <th>Unit price (RM)</th>
                              <th>Amount (RM)</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {r.read.items.map((it, i) => (
                              <tr key={`${i}-${it.description}`}>
                                <td><input className="input" defaultValue={it.description} onBlur={(e) => setItem(r, i, { description: e.target.value.trim() })} /></td>
                                <td><input className="input" style={{ width: 70 }} inputMode="decimal" defaultValue={it.qty ?? ''} onBlur={(e) => setItem(r, i, { qty: e.target.value.trim() ? Number(e.target.value) || null : null })} /></td>
                                <td><input className="input" style={{ width: 70 }} defaultValue={it.unit ?? ''} onBlur={(e) => setItem(r, i, { unit: e.target.value.trim() || null })} /></td>
                                <td><input className="input" style={{ width: 100 }} inputMode="decimal" defaultValue={it.unitPrice ?? ''} onBlur={(e) => setItem(r, i, { unitPrice: e.target.value.trim() ? Number(e.target.value) || null : null })} /></td>
                                <td><input className="input" style={{ width: 100 }} inputMode="decimal" defaultValue={it.amount ?? ''} onBlur={(e) => setItem(r, i, { amount: e.target.value.trim() ? Number(e.target.value) || null : null })} /></td>
                                <td><button className="btn btn-sm" onClick={() => patch(r.key, (x) => ({ ...x, read: { ...x.read, items: x.read.items.filter((_, j) => j !== i) } }))}>Remove</button></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <button className="btn btn-sm" onClick={() => patch(r.key, (x) => ({ ...x, read: { ...x.read, items: [...x.read.items, { description: 'New line', qty: 1, unit: null, unitPrice: null, amount: null }] } }))}>
                          Add a line
                        </button>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <p className="small muted">
          {rows.length} quotation{rows.length === 1 ? '' : 's'} · totals RM{rm(grand)} · blue boxes were filled by the AI: check them before you share the file.
        </p>
      )}
    </Card>
  );
}

import { Help } from '../help';
import { Named } from '../named';
import { useMemo, useState } from 'react';
import {
  WORKFLOW_AREAS,
  WORKFLOW_CATALOGUE_CHECKED,
  addDays,
  allProcedures,
  isoPackHtml,
  procedureText,
  proceduresHtml,
  type IsoPack,
  type IsoProcedure,
  type QmsStandardCode,
  QMS_STANDARD_SHORT,
} from '@prima/core';
import { api, type QmsBoard } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, useAction } from '../ui';
import { Kpis } from '../kpis';
import { saveFile } from '../save';

/**
 * ISO pack (Fauzan, 2 Dec 2026: "Can all the workflow generate the iso compliance document?"; decision card "Also add
 * ISO 18788/27001/45001"). Prima lists, per clause, the workflow records it already keeps for one company and period,
 * writes each workflow's procedure, and downloads the lot for the auditor. Prima never says a company is compliant.
 */

const htmlFile = (html: string) => `data:text/html;charset=utf-8;base64,${btoa(unescape(encodeURIComponent(html)))}`;
const safe = (v: string) =>
  v
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);

export function IsoPackPanel({ board }: { board: QmsBoard }) {
  const companies = board.companies.filter((c) => c.id !== 'pwvsb');
  const today = new Date().toISOString().slice(0, 10);
  const [companyId, setCompanyId] = useState(board.companyId !== 'pwvsb' ? board.companyId : (companies[0]?.id ?? ''));
  const [standard, setStandard] = useState<QmsStandardCode | ''>('');
  const [from, setFrom] = useState(addDays(today, -364));
  const [to, setTo] = useState(today);
  const [pack, setPack] = useState<IsoPack | null>(null);
  const [onlyFound, setOnlyFound] = useState(false);
  const act = useAction();
  const make = () =>
    act.run(
      async () => {
        const p = await api.qualityIsoPack({ companyId, standard: standard || undefined, from, to });
        setPack(p);
        return p;
      },
      (p) => `Pack made: ${(p as IsoPack).totals.clauses} clauses.`,
    );
  const download = () =>
    act.run(async () => {
      if (!pack) return null;
      const m = await saveFile(`ISO-pack-${safe(pack.companyName)}-${pack.from}-to-${pack.to}.html`, htmlFile(isoPackHtml(pack)));
      if (m) throw new Error(m);
      return pack;
    }, 'Pack downloaded. Open it in the browser and print to PDF for the auditor.');
  const clauses = pack ? pack.clauses.filter((c) => !onlyFound || c.found.some((f) => (f.count ?? 0) > 0)) : [];
  if (!companies.length) return <p className="muted">No company to make a pack for.</p>;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>ISO pack</h3>
        <Help className="muted">
          Prima looks through the records its workflows already keep and lists them under each clause, for one company and one period.
          Nothing is saved and nothing is marked checked: ACT still checks the evidence in the register. People's records show as counts
          only.
        </Help>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
        {companies.length > 1 && (
          <Named label="Company">
            <select
              className="select"
              aria-label="Company"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setPack(null);
              }}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Named>
        )}
        <Named label="Standard">
          <select
            className="select"
            aria-label="Standard"
            value={standard}
            onChange={(e) => {
              setStandard(e.target.value as QmsStandardCode | '');
              setPack(null);
            }}
          >
            <option value="">All standards</option>
            {board.standards.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </Named>
        <Named label="From">
          <input
            className="input"
            type="date"
            aria-label="From"
            value={from}
            max={to}
            onChange={(e) => {
              setFrom(e.target.value);
              setPack(null);
            }}
          />
        </Named>
        <Named label="To">
          <input
            className="input"
            type="date"
            aria-label="To"
            value={to}
            max={today}
            onChange={(e) => {
              setTo(e.target.value);
              setPack(null);
            }}
          />
        </Named>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <button className="btn btn-primary btn-sm" disabled={act.busy || !companyId || !from || !to} onClick={make}>
          {act.busy && !pack ? 'Making the pack...' : 'Make the pack'}
        </button>
        {pack && (
          <>
            <button className="btn btn-sm" disabled={act.busy} onClick={download}>
              Download for the auditor
            </button>
            <button className="btn btn-sm" onClick={() => setOnlyFound(!onlyFound)}>
              {onlyFound ? 'Show every clause' : 'Show clauses with records only'}
            </button>
          </>
        )}
      </div>
      <ErrorNotice error={act.error} />
      {act.busy && !pack && <Loading what="the records for each clause" />}
      {pack && (
        <>
          <Kpis>
            <Kpi label="Clauses" value={pack.totals.clauses} />
            <Kpi label="Records found" value={pack.totals.withRecords} tone="ok" />
            <Kpi
              label="No automatic source"
              value={pack.totals.noAutoSource}
              tone={pack.totals.noAutoSource ? 'warn' : 'ok'}
              note="Link by hand in the register"
            />
            <Kpi label="Not known" value={pack.totals.notKnown} tone={pack.totals.notKnown ? 'warn' : 'ok'} />
            <Kpi label="Checked by ACT" value={pack.totals.checked} />
          </Kpis>
          <p className="muted small">
            {pack.companyName}, {pack.from} to {pack.to}. {pack.procedures.length} procedures go with the download.
          </p>
          <div className="list" data-anchor="iso-pack-clauses">
            {clauses.map((c) => (
              <div key={c.requirementId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 600, minWidth: 0 }}>
                    {QMS_STANDARD_SHORT[c.standard]} {c.ref}: {c.title}
                  </div>
                  <Chip tone={c.state === 'checked' ? 'ok' : c.state === 'gap' ? 'crit' : 'warn'}>{c.stateLabel}</Chip>
                </div>
                {c.found.length ? (
                  c.found.map((f) => (
                    <div key={f.source} className="small">
                      <b>{f.count === null ? 'Not known' : f.count}</b> · {f.label}
                      {f.group ? ' (group-wide)' : ''}: <span className="muted">{f.detail}</span>
                      {f.samples.length > 0 && <span className="muted"> e.g. {f.samples.join('; ')}</span>}
                    </div>
                  ))
                ) : (
                  <div className="small muted">No automatic source: link the evidence by hand in the register.</div>
                )}
                {c.linked.length > 0 && (
                  <div className="small">
                    Linked in the register:{' '}
                    {c.linked
                      .map((l) => `${l.label} (${l.checked === null ? 'not checked yet' : l.checked ? 'checked' : 'not accepted'})`)
                      .join('; ')}
                  </div>
                )}
                {c.procedures.length > 0 && <div className="small muted">Procedures: {c.procedures.map((p) => p.docCode).join(', ')}</div>}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function Procedures({ canControl }: { canControl: boolean }) {
  const list = useMemo(() => allProcedures(), []);
  const [area, setArea] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const act = useAction();
  const shown = list.filter(
    (p) =>
      (!area || WORKFLOW_AREAS.find(([id]) => id === area)?.[1] === p.area) &&
      (!q.trim() || `${p.docCode} ${p.title}`.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const save = (items: IsoProcedure[], name: string) =>
    act.run(
      async () => {
        const m = await saveFile(name, htmlFile(proceduresHtml(items)));
        if (m) throw new Error(m);
        return items;
      },
      items.length === 1 ? 'Procedure downloaded.' : `${items.length} procedures downloaded.`,
    );
  const control = (p: IsoProcedure) =>
    act.run(
      () =>
        api.qualityAction('saveItem', {
          kind: 'document',
          code: p.docCode,
          title: p.title,
          body: procedureText(p),
          ownerTitle: p.ownerTitle,
          audience: p.responsibilities.join(', ').slice(0, 200),
          link: '',
          reviewEveryMonths: 24,
        }),
      `${p.docCode} sent for approval as a controlled document. A second person approves it.`,
    );
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Procedures</h3>
        <Help className="muted">
          One procedure for each workflow, written by Prima from how the work runs in Prima ({WORKFLOW_CATALOGUE_CHECKED}): who starts it,
          each step and who does it, the ways back, the proof, the records kept and the rules. To put one under document control, send it
          for approval; a second person approves it.
        </Help>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
        <Named label="Area">
          <select className="select" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">Every area</option>
            {WORKFLOW_AREAS.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Find">
          <input
            className="input"
            aria-label="Find a procedure"
            placeholder="Find a procedure"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-sm"
          disabled={act.busy || !shown.length}
          onClick={() => save(shown, `Prima-procedures-${area || 'all'}.html`)}
        >
          Download {shown.length === list.length ? 'all' : shown.length} procedures
        </button>
      </div>
      <ErrorNotice error={act.error} />
      <div className="list">
        {shown.map((p) => (
          <div key={p.code} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <button
                className="link-button"
                style={{ fontWeight: 600, textAlign: 'left' }}
                aria-expanded={open === p.code}
                onClick={() => setOpen(open === p.code ? null : p.code)}
              >
                {p.docCode}: {p.title}
              </button>
              <span className="muted small">
                {p.area} · owner {p.ownerTitle}
              </span>
            </div>
            {open === p.code && (
              <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div>{p.purpose}</div>
                <div>
                  <b>Started by</b> {p.startedBy}. <b>When</b> {p.trigger}
                </div>
                <ol style={{ margin: 0, paddingLeft: 20 }}>
                  {p.steps.map((s) => (
                    <li key={s.no}>
                      <b>{s.who}</b>: {s.what}
                    </li>
                  ))}
                </ol>
                {p.waysBack.length > 0 && (
                  <div>
                    <b>Ways back</b>: {p.waysBack.map((w) => `${w.who}: ${w.what}`).join(' ')}
                  </div>
                )}
                <div>
                  <b>Proof</b>: {p.proof}. <b>Records kept</b>: {p.records}
                </div>
                {p.rules.length > 0 && <div className="muted">Rules: {p.rules.map((r) => `${r.id} (${r.label})`).join(', ')}</div>}
                <div className="muted">{p.status}</div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn btn-sm" disabled={act.busy} onClick={() => save([p], `${p.docCode}.html`)}>
                    Download
                  </button>
                  {canControl && (
                    <button className="btn btn-sm" disabled={act.busy} onClick={() => control(p)}>
                      Send for approval as a controlled document
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

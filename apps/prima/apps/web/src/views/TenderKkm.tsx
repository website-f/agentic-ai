import { useState } from 'react';
import type { KkmAnswers } from '@prima/core';
import { api, type Commercial } from '../api';
import { Chip, ErrorNotice, dateTimeLabel, useAction } from '../ui';
import { Help } from '../help';
import { rm } from '../money';

type Row = Commercial['tenders'][number];
type Kkm = NonNullable<Row['kkm']>;

/**
 * KKM guarding tenders (Fauzan, 2 Dec 2026: "Kkm ruling"; decision card "All four"): the guide's checklist, a score
 * estimate against the 70% pass marks, the HIJ and where the company's own price sits, and envelope warnings.
 */
export function TenderKkmPanel({ row }: { row: Row }) {
  const k = row.kkm;
  const act = useAction();
  const [editing, setEditing] = useState(false);
  if (!k) return null;
  const t = row.tender;
  const working = t.status === 'open' || t.status === 'preparing';
  const s = k.score;
  return (
    <section data-anchor="tender-kkm">
      <h3>
        KKM guide{' '}
        {s.tccFails ? (
          <Chip tone="crit">TCC not shown: fails at opening</Chip>
        ) : (
          <>
            <Chip tone={s.technical.pass ? 'ok' : 'crit'}>Technical {s.technical.score}/100</Chip>{' '}
            <Chip tone={s.financial.pass ? 'ok' : 'crit'}>Financial {s.financial.score}/100</Chip>
          </>
        )}
      </h3>
      <Help className="muted small">
        The buyer is the Ministry of Health, so its guide applies (Edisi 2, 30 Sep 2025): a missing or expired TCC fails the bid at opening,
        a missing Wajib paper fails it, and the technical and financial marks each need 70%. This is an estimate from your answers; the
        tender document and the committee decide.
      </Help>
      {!k.checklistAdded && working && (row.canWork || row.central) && (
        <div className="notice" data-tone="warn">
          The KKM checklist (TCC, 10 technical and 7 financial papers) is not on this tender yet.{' '}
          <button
            className="btn btn-sm"
            data-kkm-add
            disabled={act.busy}
            onClick={() => act.run(() => api.addTenderKkmChecklist(t.id), 'KKM checklist added.')}
          >
            Add KKM checklist
          </button>
        </div>
      )}
      {k.envelope.length > 0 && (
        <div className="notice" data-tone="warn" data-kkm-envelope>
          <strong>Envelope</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {k.envelope.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <ScoreTable title="Technical (Jadual 4)" part={s.technical} />
      <ScoreTable title="Financial (Jadual 6)" part={s.financial} />
      {s.bankPct != null && (
        <p className="muted small">
          Bank balance is {s.bankPct}% of the HIJ for the whole contract (the stricter reading; the tender document decides).
        </p>
      )}
      {k.prefilled.length > 0 && <p className="muted small">From Prima's records until you answer: {k.prefilled.join(', ')}.</p>}
      {k.saved && (
        <p className="muted small">
          Answers saved by {k.saved.by}, {dateTimeLabel(k.saved.at)}.
        </p>
      )}
      {row.canWork && working && !editing && (
        <button className="btn btn-sm" data-kkm-edit onClick={() => setEditing(true)}>
          Update answers and own price
        </button>
      )}
      {editing && <KkmEditor row={row} k={k} onClose={() => setEditing(false)} />}
      <Hij k={k} />
      <ErrorNotice error={act.error} />
    </section>
  );
}

function ScoreTable({ title, part }: { title: string; part: Kkm['score']['technical'] }) {
  const lost = part.lines.filter((l) => l.got < l.max);
  return (
    <div style={{ marginTop: 8 }}>
      <div className="label">
        {title}: {part.score} of {part.max} {part.pass ? <Chip tone="ok">passes 70%</Chip> : <Chip tone="crit">below 70%</Chip>}
      </div>
      {lost.length > 0 && (
        <table className="price-table" data-kkm-lost>
          <thead>
            <tr>
              <th>Where marks are lost</th>
              <th className="num">Marks</th>
              <th>How to get them</th>
            </tr>
          </thead>
          <tbody>
            {lost.map((l) => (
              <tr key={l.key}>
                <td>{l.label}</td>
                <td className="num">
                  {l.got}/{l.max}
                </td>
                <td className="small">{l.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Hij({ k }: { k: Kkm }) {
  const h = k.hij;
  return (
    <div style={{ marginTop: 12 }} data-kkm-hij>
      <div className="label">HIJ, the department's indicative price (Jadual 1, PGM 2024)</div>
      <table className="price-table">
        <tbody>
          {h.lines.map((l) => (
            <tr key={l.label}>
              <td>{l.label}</td>
              <td className="num">{rm(l.amount)}</td>
            </tr>
          ))}
          <tr>
            <td>Net wage a month (c)</td>
            <td className="num">{rm(h.netWage)}</td>
          </tr>
          <tr>
            <td>Company overheads: KWSP, PERKESO, SIP, equipment, administration (d)</td>
            <td className="num">{rm(h.overheads)}</td>
          </tr>
          <tr>
            <td style={{ fontWeight: 600 }}>One guard a month (e = c + d)</td>
            <td className="num" style={{ fontWeight: 600 }}>
              {rm(h.monthly)}
            </td>
          </tr>
          <tr>
            <td>One guard an hour (a + b, with 10%)</td>
            <td className="num">{rm(h.hourlyHij)}</td>
          </tr>
          {h.guards > 0 && (
            <tr>
              <td>
                {h.guards} guards x {h.months} months, and with 8% service tax
              </td>
              <td className="num">
                {rm(h.total)} / {rm(h.totalWithTax)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {k.price ? (
        <p className="small" data-kkm-price>
          {k.price.text}
        </p>
      ) : (
        <p className="muted small">
          Enter your own price a guard a month to see where it sits. Each company prices its own; Prima never sets it.
        </p>
      )}
      <Help className="muted small">
        The wage follows the minimum wage order in force (RM{h.wage.toLocaleString('en-MY')} now). Guards and months come from the tender
        record.
      </Help>
    </div>
  );
}

const YES: { key: keyof KkmAnswers; label: string }[] = [
  { key: 'tcc', label: 'TCC in force (financial envelope)' },
  { key: 'specOk', label: 'Meets every item of the specification' },
  { key: 'insurance', label: "Workers' insurance" },
  { key: 'kwsp', label: 'KWSP form, latest month' },
  { key: 'perkeso', label: 'PERKESO letter, Borang 8A and receipt' },
  { key: 'computer', label: 'Computer or laptop' },
  { key: 'phoneFax', label: 'Phone and fax' },
  { key: 'firearm', label: 'Firearm certificate or book' },
  { key: 'cit', label: 'Cash in Transit permit' },
  { key: 'credit', label: 'Overdraft or bank loan letter' },
  { key: 'kdn', label: 'KDN letter and licence in force' },
  { key: 'csg', label: 'CSG certificate' },
  { key: 'pikm', label: 'PIKM membership' },
];

function KkmEditor({ row, k, onClose }: { row: Row; k: Kkm; onClose: () => void }) {
  const act = useAction();
  const [a, setA] = useState<KkmAnswers>({ ...k.answers });
  const [own, setOwn] = useState(k.ourMonthly == null ? '' : String(k.ourMonthly));
  const [variance, setVariance] = useState(k.variancePct == null ? '' : String(k.variancePct));
  const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));
  const set = (patch: Partial<KkmAnswers>) => setA((x) => ({ ...x, ...patch }));
  const eq = new Set(a.equipment ?? []);
  return (
    <div className="card" style={{ marginTop: 8, padding: 12 }} data-kkm-form>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 }}>
        {YES.map((y) => (
          <label key={y.key} className="small">
            <input
              type="checkbox"
              data-kkm-yes={y.key}
              checked={a[y.key] === true}
              onChange={(e) => set({ [y.key]: e.target.checked } as Partial<KkmAnswers>)}
            />{' '}
            {y.label}
          </label>
        ))}
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 8 }}>
        <label className="small">
          Head office or branch
          <select data-kkm="hq" value={a.hq ?? ''} onChange={(e) => set({ hq: (e.target.value || null) as KkmAnswers['hq'] })}>
            <option value="">Not shown</option>
            <option value="same">Same state as the buyer</option>
            <option value="neighbour">Neighbouring state</option>
            <option value="other">Elsewhere</option>
          </select>
        </label>
        <label className="small">
          Uniform sets per guard
          <select data-kkm="uniformSets" value={String(a.uniformSets ?? 0)} onChange={(e) => set({ uniformSets: Number(e.target.value) })}>
            <option value="0">None</option>
            <option value="1">1 complete set</option>
            <option value="2">2 complete sets</option>
          </select>
        </label>
        <NumIn label="Vehicles" k="vehicles" a={a} set={set} />
        <NumIn label="Office staff" k="staff" a={a} set={set} />
        <NumIn label="Vetting papers, age in months (blank if none)" k="vettingMonths" a={a} set={set} />
        <NumIn label="Average bank balance, 3 months (RM)" k="bankAvg" a={a} set={set} />
        <NumIn label="Liquidity ratio" k="liquidityRatio" a={a} set={set} step="0.01" />
        <NumIn label="Current ratio" k="currentRatio" a={a} set={set} step="0.01" />
        <NumIn label="Contracts signed in the last 5 years" k="experience5y" a={a} set={set} />
      </div>
      <div className="label" style={{ marginTop: 8 }}>
        Equipment
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        {k.equipment.map((e) => (
          <label key={e.key} className="small">
            <input
              type="checkbox"
              data-kkm-eq={e.key}
              checked={eq.has(e.key)}
              onChange={(ev) => set({ equipment: ev.target.checked ? [...eq, e.key] : [...eq].filter((x) => x !== e.key) })}
            />{' '}
            {e.label} ({e.marks})
          </label>
        ))}
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 8 }}>
        <label className="small">
          Our own price a guard a month (RM)
          <input data-kkm="ourMonthly" type="number" min="0" step="0.01" value={own} onChange={(e) => setOwn(e.target.value)} />
        </label>
        <label className="small">
          Variance the tender allows (%)
          <input
            data-kkm="variancePct"
            type="number"
            min="0"
            max="100"
            step="0.1"
            value={variance}
            onChange={(e) => setVariance(e.target.value)}
          />
        </label>
        <label className="small">
          <input
            type="checkbox"
            data-kkm-yes="priceInRange"
            checked={a.priceInRange === true}
            onChange={(e) => set({ priceInRange: e.target.checked })}
          />{' '}
          Price within the variance (1 mark)
        </label>
      </div>
      <div className="row" style={{ gap: 6, marginTop: 8 }}>
        <button
          className="btn btn-sm btn-primary"
          data-kkm-save
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () => api.setTenderKkm(row.tender.id, { answers: a, ourMonthly: numOrNull(own), variancePct: numOrNull(variance) }),
                'KKM answers saved.',
              )
              .then((r) => r && onClose())
          }
        >
          Save answers
        </button>
        <button className="btn btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NumIn({
  label,
  k,
  a,
  set,
  step = '1',
}: {
  label: string;
  k: keyof KkmAnswers;
  a: KkmAnswers;
  set: (p: Partial<KkmAnswers>) => void;
  step?: string;
}) {
  const v = a[k];
  return (
    <label className="small">
      {label}
      <input
        data-kkm={k}
        type="number"
        min="0"
        step={step}
        value={v == null ? '' : String(v)}
        onChange={(e) => set({ [k]: e.target.value === '' ? null : Number(e.target.value) } as Partial<KkmAnswers>)}
      />
    </label>
  );
}

import { Help } from '../help';
import { Named } from '../named';
import { useMemo, useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, statusWord } from '../ui';
import { Kpis } from '../kpis';

/**
 * Accounts and Access (Fauzan, 15 Nov 2026). IT or central HR prepares sign-ins and company access as one request; the
 * HR Director (Chief of Staff or Deputy) or the CEO approves it with a comment, never their own, and then it all goes in
 * at once. The server and the database check every rule again; this screen only helps fill the request in.
 */
type Board = Awaited<ReturnType<typeof api.accounts>>;
type Line = Record<string, unknown> & { op: 'create' | 'update'; label: string };
type Access = { companyId: string; scope: 'act' | 'monitor' };

export function AccountsAccess() {
  const board = useLoad(() => api.accounts(), []);
  if (board.loading && !board.data) return <Loading what="accounts" />;
  if (board.error || !board.data)
    return (
      <section className="panel">
        <h3>Accounts and access</h3>
        <ErrorNotice error={board.error} />
      </section>
    );
  return <Screen b={board.data} />;
}

function Screen({ b }: { b: Board }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [find, setFind] = useState('');
  const [changing, setChanging] = useState<string | null>(null);
  const company = (id: string) => b.companies.find((c) => c.id === id)?.name ?? id;
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return b.accounts.filter((a) => !q || `${a.name} ${a.title} ${a.kind}`.toLowerCase().includes(q)).slice(0, 200);
  }, [b, find]);
  const waiting = b.requests.filter((r) => r.status === 'waiting');
  const add = (l: Line) => setLines((x) => [...x, l]);
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h3>Accounts and access</h3>
        </div>
        <div className="panel-body">
          <p className="muted small">
            Who can sign in to Prima and which companies they see. IT or HR prepares; the HR Director or the CEO approves with a comment,
            never their own. A leader's account needs the CEO. Closing a leaver's access stays in HR's leaving steps.
          </p>
        </div>
        <Kpis>
          <Kpi label="Accounts" value={b.accounts.length} />
          <Kpi label="Not linked to Microsoft" value={b.accounts.filter((a) => !a.linked && !a.closedFrom).length} tone="warn" />
          <Kpi label="Directory lines with no account" value={b.directory.length} tone={b.directory.length ? 'info' : 'ok'} />
          <Kpi label="Requests waiting" value={waiting.length} tone={waiting.length ? 'info' : 'neutral'} />
        </Kpis>
      </section>
      {b.requests.length > 0 && <Requests b={b} company={company} />}
      <ExtraPosts />
      {b.me.prepare && (
        <>
          <NewAccount b={b} onAdd={add} />
          {b.directory.length > 0 && <FromDirectory b={b} onAdd={(ls) => setLines((x) => [...x, ...ls])} taken={lines} />}
          {lines.length > 0 && <Draft lines={lines} setLines={setLines} />}
        </>
      )}
      <section className="panel">
        <div className="panel-head">
          <h3>Everyone with an account</h3>
        </div>
        <div className="panel-body">
          <input
            className="input"
            aria-label="Find"
            placeholder="Find a name, title or kind"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <div className="list" style={{ marginTop: 6 }}>
            {shown.map((a) => (
              <div key={a.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <strong>{a.name}</strong>
                  <span className="muted small">{a.title}</span>
                  <span className="small">{a.kind}</span>
                  {a.linked ? <Chip tone="ok">Microsoft linked</Chip> : <Chip tone="warn">Not linked</Chip>}
                  {!a.hrRecord && <Chip tone="neutral">No HR record</Chip>}
                  {a.closedFrom && <Chip tone="crit">Closed from {dateLabel(a.closedFrom)}</Chip>}
                </div>
                <span className="small muted">
                  {a.companyIds.length ? `Company: ${a.companyIds.map(company).join(', ')}` : ''}
                  {a.access.length > 4
                    ? `${a.companyIds.length ? ' · ' : ''}Access to ${a.access.length} companies (${a.access.filter((g) => g.scope === 'act').length} act, ${a.access.filter((g) => g.scope === 'monitor').length} monitor)`
                    : a.access.length
                      ? `${a.companyIds.length ? ' · ' : ''}Access: ${a.access.map((g) => `${company(g.companyId)} (${g.scope})`).join(', ')}`
                      : ''}
                </span>
                {b.me.prepare &&
                  a.mayChange &&
                  !a.closedFrom &&
                  (changing === a.id ? (
                    <ChangeAccount
                      b={b}
                      a={a}
                      onAdd={(l) => {
                        add(l);
                        setChanging(null);
                      }}
                      onCancel={() => setChanging(null)}
                    />
                  ) : (
                    <div>
                      <button className="btn" disabled={lines.some((l) => l.userId === a.id)} onClick={() => setChanging(a.id)}>
                        Change name, link or access
                      </button>
                    </div>
                  ))}
                {b.me.close && a.mayChange && !a.closedFrom && !a.hrRecord && (!a.leader || b.me.ceo) && <CloseAccount a={a} />}
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Close account (Fauzan, 16 Dec 2026: a test or duplicate account with no HR record had no way out). HR, the HR
 * Director or the CEO closes it with a reason, from today: it can no longer sign in, its company access ends and it
 * leaves Staff posts and the Org chart. An account with an HR record is closed from People, under PIN and Prima access.
 */
function CloseAccount({ a }: { a: Board['accounts'][number] }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <div>
        <button className="btn" onClick={() => setOpen(true)}>
          Close account
        </button>
      </div>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderLeft: '3px solid var(--line, #ddd)', paddingLeft: 8 }}>
      <ErrorNotice error={act.error} />
      <Named label="Reason">
        <input
          className="input"
          aria-label="Reason"
          placeholder="Reason, e.g. test account or duplicate account"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Named>
      <Help className="muted small">
        From today this account cannot sign in, its company access ends and it leaves Staff posts and the Org chart. It stays on record. IT
        still disables the Microsoft account.
      </Help>
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary"
          disabled={act.busy || reason.trim().length < 3}
          onClick={() => void act.run(() => api.closeAccess(a.id, { from: null, reason: reason.trim() }), `Closed: ${a.name}.`)}
        >
          Close {a.name}
        </button>
        <button className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Requests({ b, company }: { b: Board; company: (id: string) => string }) {
  const act = useAction();
  const [comment, setComment] = useState<Record<string, string>>({});
  const name = (id: string) => b.accounts.find((a) => a.id === id)?.name ?? id;
  const decide = (id: string, approve: boolean) =>
    void act.run(
      () => api.accountsAct('decide', { requestId: id, approve, comment: comment[id] ?? '' }),
      approve ? 'Approved: the accounts and access are in.' : 'Returned to the preparer.',
    );
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Requests</h3>
      </div>
      <div className="panel-body">
        <ErrorNotice error={act.error} />
        <div className="list">
          {b.requests.slice(0, 30).map((r) => (
            <div key={r.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <strong>{r.reason}</strong>
                <Chip tone={r.status === 'waiting' ? 'info' : r.status === 'approved' ? 'ok' : 'warn'}>{statusWord(r.status)}</Chip>
                <span className="small muted">
                  {r.preparedBy}, {dateTimeLabel(r.preparedAt)}
                  {r.decidedBy ? ` · ${r.status} by ${r.decidedBy}: ${r.comment}` : ''}
                </span>
              </div>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {r.items.map((i, n) =>
                  i.op === 'create' ? (
                    <li key={n}>
                      New: {i.name} ({i.title}), {b.templates.find((t) => t.key === i.template)?.label}
                      {i.companyId ? `, ${company(i.companyId)}` : ''}
                      {i.access.length ? `, sees ${i.access.map((a) => `${company(a.companyId)} (${a.scope})`).join(', ')}` : ''}
                      {i.entraOid ? ', Microsoft account given' : ''}
                    </li>
                  ) : (
                    <li key={n}>
                      Change {i.before.name}
                      {i.name ? `: name to ${i.name}` : ''}
                      {i.title ? `, title to ${i.title}` : ''}
                      {i.entraOid ? ', link Microsoft account' : ''}
                      {i.personId ? ', join HR record' : ''}
                      {i.addAccess.length ? `, add ${i.addAccess.map((a) => `${company(a.companyId)} (${a.scope})`).join(', ')}` : ''}
                      {i.endAccess.length ? `, end ${i.endAccess.length} access` : ''}
                    </li>
                  ),
                )}
              </ul>
              {r.status === 'waiting' && r.items.some((i) => (i.op === 'create' ? i.access.length : i.addAccess.length) > 0) && (
                <span className="small muted">Company access added runs to {dateLabel(r.accessUntil)}.</span>
              )}
              {r.mayDecide && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <Named label="Comment">
                    <input
                      className="input"
                      aria-label="Comment"
                      placeholder="Comment (needed)"
                      value={comment[r.id] ?? ''}
                      onChange={(e) => setComment({ ...comment, [r.id]: e.target.value })}
                    />
                  </Named>
                  <button className="btn btn-primary btn-decide-yes" disabled={act.busy} onClick={() => decide(r.id, true)}>
                    Approve
                  </button>
                  <button className="btn btn-decide-no" disabled={act.busy} onClick={() => decide(r.id, false)}>
                    Send back
                  </button>
                </div>
              )}
              {r.status === 'waiting' && !r.mayDecide && b.me.approve && (
                <span className="small muted">Someone else decides this request (yours, about you, or a leader's account).</span>
              )}
              {r.applied && <span className="small muted">Made {r.applied.users.map(name).join(', ') || 'no new accounts'}.</span>}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function AccessPicker({ b, value, onChange }: { b: Board; value: Access[]; onChange: (v: Access[]) => void }) {
  const [scope, setScope] = useState<'act' | 'monitor'>('act');
  const has = (id: string) => value.some((v) => v.companyId === id);
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span>Companies this person may</span>
        <select
          className="select"
          aria-label="Act or monitor"
          value={scope}
          onChange={(e) => setScope(e.target.value as 'act' | 'monitor')}
        >
          <option value="act">act on</option>
          <option value="monitor">monitor only</option>
        </select>
        <button className="btn" type="button" onClick={() => onChange(b.companies.map((c) => ({ companyId: c.id, scope })))}>
          All companies
        </button>
        <button className="btn" type="button" onClick={() => onChange([])}>
          None
        </button>
      </div>
      <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--line, #ddd)', padding: 4 }}>
        {b.companies.map((c) => (
          <label key={c.id} style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={has(c.id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, { companyId: c.id, scope }] : value.filter((v) => v.companyId !== c.id))
              }
            />{' '}
            {c.name}
            {has(c.id) ? ` (${value.find((v) => v.companyId === c.id)!.scope})` : ''}
          </label>
        ))}
      </div>
    </div>
  );
}

function NewAccount({ b, onAdd }: { b: Board; onAdd: (l: Line) => void }) {
  const [t, setT] = useState('admin_exec');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [access, setAccess] = useState<Access[]>([]);
  const [financeTeam, setFinanceTeam] = useState('');
  const [actTeam, setActTeam] = useState('');
  const [opsSector, setOpsSector] = useState('');
  const [regionIds, setRegionIds] = useState<string[]>([]);
  const [areaStates, setAreaStates] = useState<string[]>([]);
  const [entraOid, setOid] = useState('');
  const [personId, setPersonId] = useState('');
  const tpl = b.templates.find((x) => x.key === t)!;
  const needs = tpl.needs as string[];
  const multi = (v: string[], set: (x: string[]) => void, opts: [string, string][], label: string) => (
    <Named label={label}>
      <select
        className="select"
        multiple
        aria-label={label}
        value={v}
        onChange={(e) => set([...e.target.selectedOptions].map((o) => o.value))}
        style={{ minHeight: 80 }}
      >
        {opts.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
    </Named>
  );
  const addLine = () => {
    onAdd({
      op: 'create',
      label: `New ${tpl.label}: ${name || '(no name)'}`,
      template: t,
      name,
      title,
      companyId: tpl.where === 'office' ? companyId : null,
      access: tpl.where === 'central' ? access : [],
      ...(needs.includes('financeTeam') ? { financeTeam: Number(financeTeam) } : {}),
      ...(needs.includes('actTeam') ? { actTeam: Number(actTeam) } : {}),
      ...(needs.includes('opsSector') && opsSector ? { opsSector } : {}),
      ...(needs.includes('regionIds') ? { regionIds } : {}),
      ...(needs.includes('areaStates') ? { areaStates } : {}),
      entraOid: entraOid.trim() || null,
      personId: personId || null,
      directoryId: null,
    });
    setName('');
    setTitle('');
    setOid('');
    setPersonId('');
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Add a new account</h3>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label className="small">
          Kind of account{' '}
          <select className="select" value={t} onChange={(e) => setT(e.target.value)}>
            {b.templates.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        {b.people.length > 0 && (
          <label className="small">
            HR record (fills the name){' '}
            <select
              className="select"
              value={personId}
              onChange={(e) => {
                setPersonId(e.target.value);
                const p = b.people.find((x) => x.id === e.target.value);
                if (p) {
                  setName(p.name);
                  if (tpl.where === 'office') setCompanyId(p.companyId);
                }
              }}
            >
              <option value="">None</option>
              {b.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.staffNo})
                </option>
              ))}
            </select>
          </label>
        )}
        <Named label="Full name">
          <input className="input" aria-label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
        </Named>
        <Named label="Job title">
          <input className="input" aria-label="Job title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Named>
        {tpl.where === 'office' ? (
          <label className="small">
            Company{' '}
            <select
              className="select"
              aria-label="Company of the new account"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              <option value="">Choose</option>
              {b.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <AccessPicker b={b} value={access} onChange={setAccess} />
        )}
        {needs.includes('financeTeam') && (
          <label className="small">
            Finance team{' '}
            <select className="select" value={financeTeam} onChange={(e) => setFinanceTeam(e.target.value)}>
              <option value="">Choose</option>
              {[1, 2, 3, 4, 5, 6, 7].map((x) => (
                <option key={x} value={x}>
                  Team {x}
                </option>
              ))}
            </select>
          </label>
        )}
        {needs.includes('actTeam') && (
          <label className="small">
            ACT team{' '}
            <select className="select" value={actTeam} onChange={(e) => setActTeam(e.target.value)}>
              <option value="">Choose</option>
              <option value="1">Team A (1)</option>
              <option value="2">Team B (2)</option>
            </select>
          </label>
        )}
        {needs.includes('opsSector') && (
          <label className="small">
            Side{' '}
            <select className="select" value={opsSector} onChange={(e) => setOpsSector(e.target.value)}>
              <option value="">Both</option>
              <option value="government">Government (Goodwill Empire)</option>
              <option value="private">Private (Sasa Team)</option>
            </select>
          </label>
        )}
        {needs.includes('regionIds') && (
          <label className="small">
            Regions covered{' '}
            {multi(
              regionIds,
              setRegionIds,
              b.regions.map((r) => [r.id, r.name]),
              'Regions',
            )}
          </label>
        )}
        {needs.includes('areaStates') && (
          <label className="small">
            States covered{' '}
            {multi(
              areaStates,
              setAreaStates,
              b.states.map((s) => [s, s]),
              'States',
            )}
          </label>
        )}
        <Named label="Microsoft object ID">
          <input
            className="input"
            aria-label="Microsoft object ID"
            placeholder="Microsoft object ID (optional; from the Entra admin centre)"
            value={entraOid}
            onChange={(e) => setOid(e.target.value)}
          />
        </Named>
        <div>
          <button className="btn" onClick={addLine}>
            Add to the request
          </button>
        </div>
      </div>
    </section>
  );
}

function FromDirectory({ b, onAdd, taken }: { b: Board; onAdd: (l: Line[]) => void; taken: Line[] }) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const free = b.directory.filter((d) => !taken.some((l) => l.directoryId === d.id));
  const office = b.templates.filter((t) => t.where === 'office');
  const addAll = () => {
    const ls: Line[] = free
      .filter((d) => pick[d.id])
      .map((d) => ({
        op: 'create',
        label: `New from the directory: ${d.name}`,
        template: pick[d.id],
        name: d.name,
        title: d.title || 'Staff',
        companyId: d.companyId,
        access: [],
        entraOid: null,
        personId: null,
        directoryId: d.id,
      }));
    onAdd(ls);
    setPick({});
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>From the staff directory (company office staff)</h3>
      </div>
      <div className="panel-body">
        <Help className="muted small">
          Pick the kind of account for each person; leave it empty to skip. Central staff are added one by one above, with their companies.
        </Help>
        <div className="list">
          {free
            .filter((d) => d.companyId)
            .slice(0, 300)
            .map((d) => (
              <div key={d.id} className="list-item row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <strong>{d.name}</strong>
                <span className="small muted">
                  {d.title || 'no title'} · {d.orgUnit}
                </span>
                <select
                  className="select"
                  aria-label={`Kind for ${d.name}`}
                  value={pick[d.id] ?? ''}
                  onChange={(e) => setPick({ ...pick, [d.id]: e.target.value })}
                >
                  <option value="">Skip</option>
                  {office.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
        </div>
        {free.some((d) => !d.companyId) && (
          <p className="small muted">
            {free.filter((d) => !d.companyId).length} line(s) are not matched to a company; add them by hand above.
          </p>
        )}
        <button className="btn" disabled={!Object.values(pick).some(Boolean)} onClick={addAll}>
          Add the picked people to the request
        </button>
      </div>
    </section>
  );
}

function ChangeAccount({
  b,
  a,
  onAdd,
  onCancel,
}: {
  b: Board;
  a: Board['accounts'][number];
  onAdd: (l: Line) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [entraOid, setOid] = useState('');
  const [personId, setPersonId] = useState('');
  const [addAccess, setAddAccess] = useState<Access[]>([]);
  const [endAccess, setEnd] = useState<string[]>([]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderLeft: '3px solid var(--line, #ddd)', paddingLeft: 8 }}>
      <Named label="New name">
        <input
          className="input"
          aria-label="New name"
          placeholder={`New name (now ${a.name})`}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Named>
      <Named label="New title">
        <input
          className="input"
          aria-label="New title"
          placeholder={`New title (now ${a.title})`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Named>
      {!a.linked && (
        <Named label="Microsoft object ID">
          <input
            className="input"
            aria-label="Microsoft object ID"
            placeholder="Microsoft object ID to link"
            value={entraOid}
            onChange={(e) => setOid(e.target.value)}
          />
        </Named>
      )}
      {!a.hrRecord && b.people.length > 0 && (
        <Named label="HR record">
          <select className="select" aria-label="HR record" value={personId} onChange={(e) => setPersonId(e.target.value)}>
            <option value="">No HR record change</option>
            {b.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.staffNo})
              </option>
            ))}
          </select>
        </Named>
      )}
      {a.role === 'pwvsb_officer' && (
        <AccessPicker
          b={{ ...b, companies: b.companies.filter((c) => !a.access.some((g) => g.companyId === c.id)) }}
          value={addAccess}
          onChange={setAddAccess}
        />
      )}
      {a.access.length > 0 && (
        <div className="small">
          End access:{' '}
          {a.access.map((g) => (
            <label key={g.id} style={{ marginRight: 8 }}>
              <input
                type="checkbox"
                checked={endAccess.includes(g.id)}
                onChange={(e) => setEnd(e.target.checked ? [...endAccess, g.id] : endAccess.filter((x) => x !== g.id))}
              />{' '}
              {b.companies.find((c) => c.id === g.companyId)?.name ?? g.companyId}
            </label>
          ))}
        </div>
      )}
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn"
          onClick={() =>
            onAdd({
              op: 'update',
              label: `Change ${a.name}`,
              userId: a.id,
              name: name || null,
              title: title || null,
              entraOid: entraOid.trim() || null,
              personId: personId || null,
              addAccess,
              endAccess,
            })
          }
        >
          Add to the request
        </button>
        <button className="btn" onClick={onCancel}>
          Close
        </button>
      </div>
    </div>
  );
}

function Draft({ lines, setLines }: { lines: Line[]; setLines: (f: (x: Line[]) => Line[]) => void }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const send = () =>
    void act
      .run(
        () => api.accountsAct('submit', { items: lines.map(({ label: _l, ...x }) => x), reason, accessUntil: until || undefined }),
        'Sent to the HR Director and the CEO for approval.',
      )
      .then((r) => {
        if (r) setLines(() => []);
      });
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          Your request ({lines.length} line{lines.length === 1 ? '' : 's'})
        </h3>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
          {lines.map((l, n) => (
            <li key={n}>
              {l.label}{' '}
              <button className="btn" onClick={() => setLines((x) => x.filter((_, i) => i !== n))}>
                Remove
              </button>
            </li>
          ))}
        </ol>
        <Named label="Why">
          <input
            className="input"
            aria-label="Why"
            placeholder="Why (for example: Sasa office staff starting 18 Nov)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Named>
        <label className="small">
          Company access runs to (empty: one year){' '}
          <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <div>
          <button className="btn btn-primary" disabled={act.busy} onClick={send}>
            Send for approval
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Extra post for the same person (Fauzan, 12 Dec 2026: "some job are done by one person for now"). IT or HR links a
 * second account to the person's Microsoft sign-in; they then pick the post under My post. The CEO's switch makes a
 * link wait for the CEO; it starts off so staff can be entered quickly.
 */
function ExtraPosts() {
  const board = useLoad(() => api.extraPosts(), []);
  const act = useAction();
  const [userId, setUserId] = useState('');
  const [sameAsId, setSameAsId] = useState('');
  const [reason, setReason] = useState('');
  const [ruleReason, setRuleReason] = useState('');
  const [comment, setComment] = useState<Record<string, string>>({});
  const [unlinkWhy, setUnlinkWhy] = useState<Record<string, string>>({});
  const x = board.data;
  if (!x) return board.error ? <ErrorNotice error={board.error} /> : null;
  if (!x.installed)
    return (
      <section className="panel">
        <div className="panel-head">
          <h3>Extra post for the same person</h3>
        </div>
        <div className="panel-body muted small">Not switched on yet. Ask IT (database part extra-posts-v1).</div>
      </section>
    );
  const waiting = x.rows.filter((r) => r.status === 'waiting');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Extra post for the same person</h3>
        <Chip tone={x.ceoApproves ? 'info' : 'neutral'}>{x.ceoApproves ? 'CEO approves each link' : 'No CEO approval needed now'}</Chip>
      </div>
      <div className="panel-body">
        <p className="muted small">
          When one person does two jobs for now, link the second account to their Microsoft sign-in. They sign in once and choose the post
          under My post. Each post keeps its own records, so do not give one person two posts that approve each other. At most 3 posts per
          person.
        </p>
        <ErrorNotice error={act.error} />
        {x.canSwitch && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <input
              className="input"
              aria-label="Reason for the switch"
              placeholder="Reason for turning CEO approval on or off"
              value={ruleReason}
              onChange={(e) => setRuleReason(e.target.value)}
            />
            <button
              className="btn"
              disabled={act.busy || ruleReason.trim().length < 3}
              onClick={() =>
                void act
                  .run(
                    () => api.extraPostsAct('rule', { ceoApproves: !x.ceoApproves, reason: ruleReason }),
                    x.ceoApproves ? 'CEO approval for extra posts is off.' : 'CEO approval for extra posts is on.',
                  )
                  .then((r) => r && setRuleReason(''))
              }
            >
              {x.ceoApproves ? 'Turn off CEO approval' : 'Turn on CEO approval'}
            </button>
          </div>
        )}
        {x.canAsk && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <select className="input" aria-label="Extra post account" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Extra post (account with no Microsoft yet)</option>
              {x.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.title}
                </option>
              ))}
            </select>
            <select className="input" aria-label="Same person as" value={sameAsId} onChange={(e) => setSameAsId(e.target.value)}>
              <option value="">Same person as (already signs in)</option>
              {x.people.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.title}
                </option>
              ))}
            </select>
            <input className="input" aria-label="Reason" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button
              className="btn primary"
              disabled={act.busy || !userId || !sameAsId || reason.trim().length < 3}
              onClick={() =>
                void act
                  .run(
                    () => api.extraPostsAct('ask', { userId, sameAsId, reason }),
                    x.ceoApproves ? 'Sent to the CEO.' : 'Linked: they can choose it under My post.',
                  )
                  .then((r) => {
                    if (!r) return;
                    setUserId('');
                    setSameAsId('');
                    setReason('');
                  })
              }
            >
              {x.ceoApproves ? 'Send to the CEO' : 'Link now'}
            </button>
          </div>
        )}
        {x.rows.length === 0 ? (
          <p className="muted small">No extra posts yet.</p>
        ) : (
          <div className="list">
            {x.rows.map((r) => (
              <div key={r.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <strong>{r.name}</strong>
                  <span className="small">Same person as</span>
                  <strong>{r.sameAs}</strong>
                  <Chip tone={r.status === 'linked' ? 'ok' : r.status === 'waiting' ? 'info' : 'warn'}>{statusWord(r.status)}</Chip>
                  <span className="small muted">
                    {r.by}, {dateTimeLabel(r.at)}: {r.reason}
                    {r.decidedBy ? ` · ${r.decidedBy}: ${r.comment}` : ''}
                    {r.unlinkedBy ? ` · unlinked by ${r.unlinkedBy}: ${r.unlinkReason}` : ''}
                  </span>
                </div>
                {x.canUnlink && r.status === 'linked' && (
                  // A wrong link is taken off again with a reason (Fauzan, 15 Dec 2026: "Yes proceed").
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="input"
                      aria-label="Reason to unlink"
                      placeholder="Reason to unlink, e.g. linked to the wrong person"
                      value={unlinkWhy[r.id] ?? ''}
                      onChange={(e) => setUnlinkWhy((c) => ({ ...c, [r.id]: e.target.value }))}
                    />
                    <button
                      className="btn"
                      data-step="final"
                      disabled={act.busy || (unlinkWhy[r.id] ?? '').trim().length < 3}
                      onClick={() =>
                        void act
                          .run(
                            () => api.extraPostsAct('unlink', { id: r.id, reason: unlinkWhy[r.id] ?? '' }),
                            `Unlinked: ${r.name} no longer signs in as ${r.sameAs}.`,
                          )
                          .then((ok) => ok && board.reload())
                      }
                    >
                      {`Unlink ${r.name}`}
                    </button>
                  </div>
                )}
                {x.canDecide && r.status === 'waiting' && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="input"
                      aria-label="Comment"
                      placeholder="Comment"
                      value={comment[r.id] ?? ''}
                      onChange={(e) => setComment((c) => ({ ...c, [r.id]: e.target.value }))}
                    />
                    {[true, false].map((ok) => (
                      <button
                        key={String(ok)}
                        className={ok ? 'btn primary' : 'btn'}
                        disabled={act.busy || (comment[r.id] ?? '').trim().length < 3}
                        onClick={() =>
                          void act.run(
                            () => api.extraPostsAct('decide', { id: r.id, approve: ok, comment: comment[r.id] ?? '' }),
                            ok ? 'Approved: linked.' : 'Refused.',
                          )
                        }
                      >
                        {ok ? 'Approve' : 'Refuse'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {waiting.length > 0 && !x.canDecide && <p className="muted small">Waiting for the CEO: {waiting.length}</p>}
      </div>
    </section>
  );
}

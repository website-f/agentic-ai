/**
 * Prima fills, the person confirms (Fauzan, 28 Nov 2026: "make sure system automation do more than people need to key
 * in"; ease-of-work map of 28 Nov 2026). Used by every small form (OpForm):
 *
 * 1. Pick, don't type codes: a box that asks for a company, a staff member, a guard or a site shows a list of names the
 *    person can already see. The record's id still travels; "Taip ID" keeps the old typed box for anyone not listed.
 * 2. Fill what Prima knows: today's date on "done on" dates, this month on month boxes, the company the person is
 *    working in. Expiry, due, end and "blank =" boxes are never filled: those are the person's to give.
 * 3. Remember the last pick on repeat forms (pick lists and choices only, per person, on this device only).
 * 4. "Isi automatik" on any form that takes a paper: the paper kind is worked out from the form, and its date, amount,
 *    reference and expiry go into the matching boxes, marked for the person to check (rule KEY-IN).
 *
 * Nothing here decides or sends: the person still presses Send, and the server checks every value as before.
 */
import type { KeyInAnyPaper } from '@prima/core';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Me } from '../api/types';

export type PickKind = 'company' | 'user' | 'person' | 'site';
export type PickOption = { v: string; l: string };

/** Which list a box takes its names from, read from the box's key and label. Null = an ordinary box. */
export function pickKindOf(k: string, label: string): PickKind | null {
  const key = k.toLowerCase();
  const l = label.toLowerCase();
  if (/companyids?$/.test(key) || (key === 'ownerid' && /company/.test(l))) return 'company';
  if (key === 'siteid' || key === 'siteids') return 'site';
  if (/^(personid|personids|relatedid|edsstaffids|guardid|staffid)$/.test(key) || /(person id|staf berkaitan)/.test(l)) return 'person';
  if (
    /^(userid|ownerid|owneruserid|picid|checkerid|backupid|officerid|linemanagerid|recorderids|deputyuserid|approverid|technicalkeeperid|businessownerid|contentownerid|contentapproverid|directorid|agentid)$/.test(
      key,
    ) ||
    /(id pengguna|user id)/.test(l)
  )
    return 'user';
  return null;
}

const TODAY_KEYS =
  /^(on|date|day|paperdate|paidon|receivedon|createdon|trainingon|registeredon|doneon|heldon|visitedon|checkedon|issuedon|reportedon|returnedon|happenedon|seenon|deliveredon|signedon)$/;
const NEVER_TODAY = /(expir|due|end|until|next|valid|tamat|luput|blank|kosong|sehingga|hingga|start|mula|from|dari)/;

/** Malaysia's date today (UTC+8), as the server keeps it. */
export function todayMyt(now = Date.now()): string {
  return new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** The value Prima puts in a box when the form opens, or undefined to leave it empty. */
export function defaultFor(f: { k: string; l: string; t?: string }, ctx: { companyId?: string; now?: number }): unknown {
  const key = f.k.toLowerCase();
  const l = f.l.toLowerCase();
  if (/(blank|kosong|pilihan|optional)/.test(l)) return undefined;
  if (f.t === 'date' && TODAY_KEYS.test(key) && !NEVER_TODAY.test(l)) return todayMyt(ctx.now);
  if (
    (key === 'month' || key === 'period') &&
    /yyyy-mm|bulan|month/.test(`${l} ${key}`) &&
    f.t !== 'select' &&
    f.t !== 'date' &&
    f.t !== 'number'
  )
    return todayMyt(ctx.now).slice(0, 7);
  if (!f.t && key === 'companyid' && ctx.companyId) return ctx.companyId;
  return undefined;
}

/** The paper a form takes, read from its op and title, when it has a proof box. Null = no Isi automatik. */
export function paperKindOf(op: string, title: string): KeyInAnyPaper {
  const s = `${op} ${title}`.toLowerCase();
  if (/(invoice|invois|bill)/.test(s)) return 'invoice';
  if (/(quote|sebut harga|quotation)/.test(s)) return 'quote';
  if (/(receipt|resit|payment|bayaran|paid)/.test(s)) return 'receipt';
  if (/(insurance|insurans|polisi|policy|takaful)/.test(s)) return 'insurance';
  if (/(licen[cs]e|lesen)/.test(s)) return 'licence';
  if (/(permit|plks|visa)/.test(s)) return 'permit';
  if (/(certificate|sijil|cert)/.test(s)) return 'certificate';
  if (/(fuel|minyak|petrol|diesel)/.test(s)) return 'fuel';
  if (/(agreement|perjanjian|contract|kontrak)/.test(s)) return 'contract';
  if (/(letter|surat|notice|notis)/.test(s)) return 'letter';
  return 'other';
}

/** Which paper value goes into which box: form key -> the paper field's name. Empty = nothing to fill. */
export function paperMapFor(paper: KeyInAnyPaper, fields: { k: string; t?: string }[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of fields) {
    const key = f.k.toLowerCase();
    if (f.t === 'number' && /^(amount|price|cost|total|premium|fee|charge|value)$/.test(key)) map[f.k] = 'amount';
    else if (
      !f.t &&
      /^(ref|invoiceno|policyno|certno|certificateno|receiptno|licenceno|quoteno|refno|permitno|chequeno|bankref)$/.test(key)
    )
      map[f.k] = 'ref';
    else if (f.t === 'date' && /^(expireson|expiry|expires|validto)$/.test(key)) map[f.k] = 'expiresOn';
    else if (f.t === 'date' && key === 'validuntil') map[f.k] = paper === 'quote' ? 'validUntil' : 'expiresOn';
    else if (f.t === 'date' && /^(dueon|due|duedate)$/.test(key)) map[f.k] = 'dueOn';
    else if (f.t === 'date' && /^(issuedon|issued)$/.test(key)) map[f.k] = 'issuedOn';
    else if (f.t === 'date' && /^(startson|start|starton|from)$/.test(key)) map[f.k] = 'startsOn';
    else if (
      f.t === 'date' &&
      /^(on|date|paperdate|invoicedate|receiptdate|quotedate|paidon|receivedon|boughton|purchasedon|invoiceon)$/.test(key)
    )
      map[f.k] = 'paperDate';
  }
  // A paper kind without that value has nothing to give that box.
  const has: Record<string, string[]> = {
    receipt: ['paperDate', 'amount', 'ref'],
    quote: ['paperDate', 'amount', 'ref', 'validUntil'],
    invoice: ['paperDate', 'amount', 'ref', 'dueOn'],
    permit: ['expiresOn', 'issuedOn'],
    licence: ['expiresOn', 'issuedOn', 'ref'],
    insurance: ['expiresOn', 'startsOn', 'ref', 'amount'],
    certificate: ['paperDate', 'expiresOn', 'ref'],
    contract: ['paperDate', 'startsOn', 'expiresOn', 'ref'],
    letter: ['paperDate', 'ref'],
    other: ['paperDate', 'expiresOn', 'ref', 'amount'],
  };
  const ok = has[paper];
  if (ok) for (const [k, name] of Object.entries(map)) if (!ok.includes(name)) delete map[k];
  return map;
}

// ---- name lists (each loaded once per sign-in, only when a form needs it; the server decides who is listed) ----

const cache = new Map<string, Promise<PickOption[]>>();
const load = (key: string, get: () => Promise<PickOption[]>) => {
  if (!cache.has(key))
    cache.set(
      key,
      get().catch(() => []),
    );
  return cache.get(key)!;
};
/** For tests and sign-out. */
export function clearPickCache() {
  cache.clear();
}

export function companyOptions(me: Me | undefined): PickOption[] {
  return (me?.companies ?? []).map((c) => ({ v: c.id, l: c.name })).sort((a, b) => a.l.localeCompare(b.l));
}

function loadOptions(kind: PickKind, me: Me | undefined, companyId: string): Promise<PickOption[]> {
  if (kind === 'company')
    return load('company', async () => {
      // Every group company by name for office staff (module company-names-v1); otherwise the ones they already see.
      const names = await api.companyNames().catch(() => [] as { id: string; name: string }[]);
      const seen = new Map(companyOptions(me).map((o) => [o.v, o]));
      for (const n of names) if (!seen.has(n.id)) seen.set(n.id, { v: n.id, l: n.name });
      return [...seen.values()].sort((a, b) => a.l.localeCompare(b.l));
    });
  if (kind === 'user')
    return load('user', async () => {
      const chart = (await api.orgChart()) as { people?: { id: string; name: string; title?: string }[] };
      return (chart.people ?? [])
        .map((p) => ({ v: p.id, l: p.title ? `${p.name} (${p.title})` : p.name }))
        .sort((a, b) => a.l.localeCompare(b.l));
    });
  if (!companyId) return Promise.resolve([]);
  if (kind === 'person')
    return load(`person:${companyId}`, async () => {
      const list = (await api.people(companyId)) as { person: { id: string; name: string; staffNo?: string } }[];
      return list
        .map(({ person: p }) => ({ v: p.id, l: p.staffNo ? `${p.name} (${p.staffNo})` : p.name }))
        .sort((a, b) => a.l.localeCompare(b.l));
    });
  return load(`site:${companyId}`, async () => {
    const list = (await api.sites(companyId)) as { site: { id: string; name: string } }[];
    return list.map(({ site: s }) => ({ v: s.id, l: s.name })).sort((a, b) => a.l.localeCompare(b.l));
  });
}

/** Loads the name lists a form needs, once it is opened. */
export function usePickLists(kinds: PickKind[], me: Me | undefined, companyId: string, open: boolean) {
  const [lists, setLists] = useState<Partial<Record<PickKind, PickOption[]>>>({});
  const want = [...new Set(kinds)].sort().join(',');
  useEffect(() => {
    if (!open || !want) return;
    let live = true;
    for (const kind of want.split(',') as PickKind[])
      void loadOptions(kind, me, companyId).then((o) => live && setLists((p) => ({ ...p, [kind]: o })));
    return () => {
      live = false;
    };
  }, [open, want, me, companyId]);
  return lists;
}

// ---- remembered picks (per person, per form box; on this device only; a convenience, never relied on) ----

const lastKey = (userId: string, op: string, k: string) => `prima.lastpick.${userId}.${op}.${k}`;
export function readLast(userId: string, op: string, k: string): string | undefined {
  try {
    return localStorage.getItem(lastKey(userId, op, k)) ?? undefined;
  } catch {
    return undefined;
  }
}
export function writeLast(userId: string, op: string, k: string, v: string) {
  try {
    if (v) localStorage.setItem(lastKey(userId, op, k), v);
  } catch {
    /* private window or blocked storage: nothing remembered */
  }
}

/** The box's name without the "id" wording, once it shows names: "Staff (person id)" -> "Staff", "Company id" -> "Company". */
export function nameLabel(label: string): string {
  const out = label
    .replace(/\s*\([^)]*\b(id|ids|ID)\b[^)]*\)/g, '')
    .replace(/\s+(id|ids|ID)\b/g, '')
    .replace(/^ID\s+/, '')
    .trim();
  return out || label;
}

/** A list of names for a box that used to take a typed id; "Taip ID" keeps the typed box for anyone not on the list. */
export function PickBox({
  label,
  value,
  options,
  onChange,
  many,
}: {
  label: string;
  value: string;
  options: PickOption[] | undefined;
  onChange: (v: string) => void;
  many?: boolean;
}) {
  const listed = !value || options?.some((o) => o.v === value);
  const [typed, setTyped] = useState(false);
  if (many || typed || !options || !options.length || !listed)
    return (
      <span className="row" style={{ gap: 6, alignItems: 'center' }}>
        <input className="input" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
        {options && options.length > 0 && !many && (
          <button type="button" className="btn btn-sm" onClick={() => (setTyped(false), onChange(''))}>
            Senarai
          </button>
        )}
      </span>
    );
  return (
    <select
      className="select"
      aria-label={nameLabel(label)}
      value={value}
      onChange={(e) => (e.target.value === '\u0000typed' ? (setTyped(true), onChange('')) : onChange(e.target.value))}
    >
      <option value="">{nameLabel(label)}: pilih</option>
      {options.map((o) => (
        <option key={o.v} value={o.v}>
          {o.l}
        </option>
      ))}
      <option value={'\u0000typed'}>Taip ID (tiada dalam senarai)</option>
    </select>
  );
}

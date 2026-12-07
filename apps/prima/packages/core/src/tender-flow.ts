// Tender filling and submission made shorter (Fauzan, 1 Dec 2026: "Perkemaskan flow untuk pengisian tender. And
// submission."). Pure functions; the service checks who may act.
//
// - Prima ticks the guide items it can prove from its own records, each with the reason ("Prima checked"). Staff no
//   longer tick what the app already knows; a Prima tick goes away by itself when its reason stops being true.
// - One "next step" for each bid: what is left, who does it and where on the screen.
// - The bid is lodged by the closing time, not only the closing date, and the slip records the receipt and the time.
import { tenderAttendance } from './tender-attendance';
import { myt, toMs } from './time';
import type { IsoDate, IsoDateTime, Tender, TenderProtocolStep, TenderStepDone } from './types';

/** The parts of the tender screen a next step or a Home line opens at (`data-anchor` on the screen). */
export const TENDER_ANCHORS = [
  'tender-next',
  'tender-decision',
  'tender-attendance',
  'tender-papers',
  'tender-guide',
  'tender-checklist',
  'tender-files',
  'tender-sign',
  'tender-ai',
  'tender-slip',
] as const;
export type TenderAnchor = (typeof TENDER_ANCHORS)[number];

/** Closing time when the tender record does not give one: government tenders close at 12 noon (PK 2.1). */
export const DEFAULT_CLOSING_TIME = '12:00';

/** The moment a tender closes, Malaysia time. */
export function tenderClosesAt(t: Pick<Tender, 'closesOn' | 'record'>): IsoDateTime {
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/.test(t.record?.closesAt ?? '') ? t.record!.closesAt! : DEFAULT_CLOSING_TIME;
  return myt(t.closesOn, hhmm);
}

/** Whether the closing time was given on the tender record, or Prima is using 12 noon. */
export function closingTimeKnown(t: Pick<Tender, 'record'>): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t.record?.closesAt ?? '');
}

/** What still stops the bid files: none listed, one not uploaded, a technical file not checked for the company name. */
export function bidFileGapsOf(t: Tender): string[] {
  const files = t.bidFiles ?? [];
  // A proposal has no tender asking for file names; its files are on the checklist and the copy kept when sent.
  if (t.proposal && !files.length) return [];
  if (!files.length) return ['the list of file names the tender asks for'];
  return files.flatMap((f) =>
    !f.docId ? [`file "${f.required}"`] : f.part === 'TEKNIKAL' && !f.confirmedBy ? [`check "${f.required}" has no company name`] : [],
  );
}

const finished = (d: TenderStepDone | undefined) => !!d && (d.status !== 'na' || !!d.naConfirmedBy);

/** The tender started from the Director Office's shared brief (its checklist came with it). */
export function fromBrief(t: Tender): boolean {
  return !!t.checklistReview?.note?.startsWith("From the Director Office's tender brief");
}

/**
 * The guide items Prima proves from its own records, with the reason shown on the item. Only what the app really holds:
 * 02.01 the arahan is on file (uploaded, or the Director Office's brief made from it), 02.07 every mandatory briefing and
 * site visit has its attendance slip, 05.01 every checklist item is done, 05.04 every file the tender asks for is named,
 * uploaded and (technical files) checked for the company name.
 */
export function primaTicks(t: Tender, today: IsoDate): Map<string, string> {
  const out = new Map<string, string>();
  if (t.proposal) return out;
  const arahan = (t.papers ?? []).filter((p) => p.kind === 'ARAHAN');
  if (arahan.length)
    out.set(
      'g02_01',
      `Prima checked: arahan petender on file (${arahan
        .map((p) => p.name)
        .slice(0, 2)
        .join(', ')}).`,
    );
  else if (fromBrief(t)) out.set('g02_01', "Prima checked: the Director Office's tender brief was made from the arahan petender.");
  const mandatory = tenderAttendance(t, today).filter((a) => a.mandatory);
  if (mandatory.length && mandatory.every((a) => a.state === 'DONE'))
    out.set('g02_07', `Prima checked: attendance slip on file for the ${mandatory.map((a) => a.label.toLowerCase()).join(' and ')}.`);
  const list = t.checklist ?? [];
  const doneOf = (id: string) => (t.protocolDone ?? []).find((d) => d.stepId === id);
  if (list.length && list.every((c) => finished(doneOf(c.id))))
    out.set('g05_01', `Prima checked: all ${list.length} items of the tender checklist are done.`);
  const files = t.bidFiles ?? [];
  if (files.length && !bidFileGapsOf(t).length)
    out.set(
      'g05_04',
      `Prima checked: ${files.length} file${files.length === 1 ? '' : 's'} under the names the tender asks for, uploaded${files.some((f) => f.part === 'TEKNIKAL') ? ', technical files checked for the company name' : ''}. Format and size as the arahan says.`,
    );
  return out;
}

/** The steps done on a tender: what staff ticked, plus Prima's own ticks on items staff have not ticked. */
export function doneWithPrima(t: Tender, today: IsoDate, version: number): TenderStepDone[] {
  const stored = t.protocolDone ?? [];
  const ticks = primaTicks(t, today);
  const extra: TenderStepDone[] = [...ticks]
    .filter(([id]) => !stored.some((d) => d.stepId === id))
    .map(([stepId, note]) => ({
      stepId,
      version,
      by: 'Prima',
      at: t.submission?.at ?? `${today}T00:00:00+08:00`,
      note,
      proofIds: [],
      status: 'done' as const,
      prima: true,
    }));
  return [...stored, ...extra];
}

export type TenderNextWho = 'MANAGER' | 'PREPARER' | 'DIRECTOR_OFFICE' | 'NONE';

export interface TenderNextStep {
  what: string;
  who: TenderNextWho;
  anchor: TenderAnchor;
}

/**
 * The one next step of a company's own bid (rule TENDER-COMPANY-ONLY): what is left, who does it and where. A Marketing
 * desk bid or a proposal gets its stage words only.
 */
export function tenderNextStep(
  t: Tender,
  ctx: {
    steps: TenderProtocolStep[];
    done: TenderStepDone[];
    nextCheck: 'PREPARER' | 'CHECK' | 'MANAGER' | null;
    today: IsoDate;
    stage: string;
  },
): TenderNextStep {
  if (t.status === 'submitted') return { what: 'Lodged, slip on file', who: 'NONE', anchor: 'tender-slip' };
  if (t.status !== 'open' && t.status !== 'preparing') return { what: ctx.stage, who: 'NONE', anchor: 'tender-next' };
  if (t.desk === 'MARKETING' || t.proposal || t.leadOnly) return { what: ctx.stage, who: 'NONE', anchor: 'tender-next' };
  const doneOf = (id: string) => ctx.done.find((d) => d.stepId === id);
  const open = (id: string) => !finished(doneOf(id));
  if (t.decision && t.decision.choice !== 'TERUSKAN')
    return {
      what: `The manager chose ${t.decision.choice === 'TANGGUH' ? 'tangguh' : 'tidak bida'}`,
      who: 'NONE',
      anchor: 'tender-decision',
    };
  if (!t.decision) return { what: 'Decide: teruskan, tangguh or tidak bida', who: 'MANAGER', anchor: 'tender-decision' };
  if (!(t.checklist ?? []).length) {
    if (!(t.papers ?? []).some((p) => p.kind === 'ARAHAN'))
      return { what: 'Upload the arahan petender, then draft the checklist', who: 'PREPARER', anchor: 'tender-papers' };
    return { what: 'Draft the checklist from the papers', who: 'PREPARER', anchor: 'tender-checklist' };
  }
  if (!t.checklistReview) return { what: 'The Director Office checks the checklist', who: 'DIRECTOR_OFFICE', anchor: 'tender-checklist' };
  const visit = tenderAttendance(t, ctx.today).find((a) => a.mandatory && (a.state === 'NAME' || a.state === 'RECORD'));
  if (visit)
    return {
      what:
        visit.state === 'NAME'
          ? `Name who attends the ${visit.label.toLowerCase()}`
          : `Record the ${visit.label.toLowerCase()} attendance slip`,
      who: 'PREPARER',
      anchor: 'tender-attendance',
    };
  const waitingNa = ctx.done.filter((d) => d.status === 'na' && !d.naConfirmedBy).length;
  if (waitingNa)
    return { what: `Confirm ${waitingNa} item${waitingNa === 1 ? '' : 's'} marked T/B`, who: 'MANAGER', anchor: 'tender-guide' };
  const manual = (s: TenderProtocolStep) => !s.auto && open(s.id);
  const s02 = ctx.steps.filter((s) => s.before === 'preparing' && manual(s));
  if (t.status === 'open') {
    if (s02.length)
      return {
        what: `Section 02: ${s02.length} item${s02.length === 1 ? '' : 's'} left, then start preparing`,
        who: 'PREPARER',
        anchor: 'tender-guide',
      };
    return { what: 'Start preparing', who: 'PREPARER', anchor: 'tender-next' };
  }
  const managerOpen = ctx.steps.filter((s) => s.managerOnly && manual(s));
  // 05.01 and 05.04 follow the checklist and the bid files, which are counted on their own below.
  const guideLeft = ctx.steps.filter((s) => manual(s) && !s.managerOnly && s.id !== 'g05_01' && s.id !== 'g05_04');
  const listLeft = (t.checklist ?? []).filter((c) => open(c.id));
  const gaps = bidFileGapsOf(t);
  if (guideLeft.length || listLeft.length) {
    const n = guideLeft.length + listLeft.length;
    return {
      what: `${n} item${n === 1 ? '' : 's'} left to fill`,
      who: 'PREPARER',
      anchor: listLeft.length && !guideLeft.length ? 'tender-checklist' : 'tender-guide',
    };
  }
  if (gaps.length) return { what: `Bid files: ${gaps.length} left`, who: 'PREPARER', anchor: 'tender-files' };
  if (managerOpen.length)
    return {
      what: `Approve the final price (${managerOpen.map((s) => s.code ?? s.label).join(', ')})`,
      who: 'MANAGER',
      anchor: 'tender-guide',
    };
  if (ctx.nextCheck === 'PREPARER') return { what: 'Sign as the preparer', who: 'PREPARER', anchor: 'tender-sign' };
  if (ctx.nextCheck === 'MANAGER') {
    const flags = (t.aiCheck?.flags ?? []).filter((f) => !f.answer).length;
    if (flags) return { what: `Answer ${flags} point${flags === 1 ? '' : 's'} the AI check raised`, who: 'MANAGER', anchor: 'tender-ai' };
    return { what: 'Sign the bid', who: 'MANAGER', anchor: 'tender-sign' };
  }
  return { what: 'Lodge the bid and record the slip', who: 'PREPARER', anchor: 'tender-slip' };
}

/** The slip's details checked against the closing time. Returns the moment it was lodged. */
export function checkLodgedAt(t: Pick<Tender, 'closesOn' | 'record' | 'proposal'>, lodgedAt: string, now: IsoDateTime): IsoDateTime {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(lodgedAt);
  if (!m) throw new Error('Give the date and time it was lodged.');
  const at = myt(m[1], `${m[2]}:${m[3]}`);
  if (toMs(at) > toMs(now) + 60_000) throw new Error('The time lodged cannot be in the future.');
  if (!t.proposal && toMs(at) > toMs(tenderClosesAt(t)))
    throw new Error(`This tender closed at ${tenderClosesAt(t).slice(11, 16)} on ${t.closesOn}; a bid lodged after that is late.`);
  return at;
}

/**
 * Fauzan, 1 Dec 2026: "Make sure files name correctly follow". The file is saved under the exact name the tender asks
 * for, whatever it was called on the computer, so staff never rename files and a name never carries the company name.
 * Only the kind of file must match (a tender asking for a PDF gets a PDF).
 */
export function namedAsAsked<T extends { name?: string; data?: string }>(file: T, required: string): T & { name: string } {
  const ext = (n: string) => /\.([a-z0-9]{2,4})$/i.exec(n)?.[1]?.toLowerCase() ?? null;
  const mime = /^data:([^;,]+)/.exec(file.data ?? '')?.[1]?.toLowerCase() ?? '';
  const got = ext(file.name ?? '') ?? (mime === 'application/pdf' ? 'pdf' : null);
  const want = ext(required);
  const same = (a: string | null, b: string | null) =>
    !!a && !!b && (a === b || (['jpg', 'jpeg'].includes(a) && ['jpg', 'jpeg'].includes(b)));
  if (want && got && !same(want, got))
    throw new Error(`The tender asks for a .${want} file; this one is .${got}. Save it as .${want} first.`);
  if (want === 'pdf' && mime && mime !== 'application/pdf') throw new Error('The tender asks for a PDF; this file is not a PDF.');
  return { ...file, name: want || !got ? required : `${required}.${got}` };
}

// Audit fix H5 (Fauzan, 1 Dec 2026, decision card "All five in order"; "Make sure we dont loose the reason it was build
// in the first place"): one leaver case per office person HR has recorded as leaving. It does not replace any flow: it
// reads the records each flow already keeps and shows, on one list, which parts are done and which are still open,
// with a link to where each part is done. Each part keeps its own rules (IT closes access, the storekeeper takes items
// back, Finance settles advances, the exit clearance holds final pay unless the HR Director releases it with a reason).
import type { HomeLink } from './service';
import type { IsoDate } from './types';

export type LeaverPartKey = 'notice' | 'handover' | 'items' | 'access' | 'it' | 'clearance' | 'finalPay';

export interface LeaverPart {
  key: LeaverPartKey;
  label: string;
  done: boolean;
  /** What is still open, in plain words; empty when done. */
  open: string[];
  /** Where the part is done. */
  go: HomeLink;
}

export interface LeaverFacts {
  noticeOn: IsoDate | null;
  kind: string;
  /** Null when Prima keeps no handover table (module team-training-v1 not installed). */
  handover: 'none' | 'written' | 'received' | 'gaps' | null;
  /** From the exit clearance list: devices, store items, advances and overpayments still held or owed. */
  heldItems: string[];
  accountsOpen: string[];
  itChecklist: { done: number; total: number } | null;
  clearanceReleased: boolean;
  finalPaySaved: boolean;
}

export function leaverParts(f: LeaverFacts): LeaverPart[] {
  const owed = f.heldItems.filter((x) => !/^Prima account/.test(x));
  const parts: LeaverPart[] = [
    {
      key: 'notice',
      label: 'Notice or end recorded',
      done: f.kind !== 'resigned' || !!f.noticeOn,
      open: f.kind === 'resigned' && !f.noticeOn ? ['The day the resignation notice was given is not recorded.'] : [],
      go: { view: 'hr', anchor: 'hr-joinleave' },
    },
  ];
  if (f.handover !== null)
    parts.push({
      key: 'handover',
      label: 'Handover to the next holder',
      done: f.handover === 'received',
      open:
        f.handover === 'none'
          ? ['No handover written yet.']
          : f.handover === 'written'
            ? ['Written; the new holder has not confirmed it.']
            : f.handover === 'gaps'
              ? ['The new holder found gaps in the handover.']
              : [],
      go: { view: 'training' },
    });
  parts.push(
    { key: 'items', label: 'Items, devices and money back', done: !owed.length, open: owed, go: { view: 'purchasing', tab: 'store' } },
    {
      key: 'access',
      label: 'Prima access closed after the last day',
      done: !f.accountsOpen.length,
      open: f.accountsOpen,
      go: { view: 'accounts' },
    },
    {
      key: 'it',
      label: "IT's leaver checklist",
      done: !!f.itChecklist && f.itChecklist.done >= f.itChecklist.total,
      open: !f.itChecklist
        ? ['IT has not started the leaver checklist.']
        : f.itChecklist.done < f.itChecklist.total
          ? [`${f.itChecklist.total - f.itChecklist.done} of ${f.itChecklist.total} IT steps open.`]
          : [],
      go: { view: 'it' },
    },
    {
      key: 'clearance',
      label: 'Exit clearance',
      done: f.clearanceReleased || !f.heldItems.length,
      open:
        f.clearanceReleased || !f.heldItems.length
          ? []
          : ['Final pay waits until everything above is back, or the HR Director releases it with a reason.'],
      go: { view: 'integrity' },
    },
    {
      key: 'finalPay',
      label: 'Final pay checked by HR',
      done: f.finalPaySaved,
      open: f.finalPaySaved ? [] : ['HR has not saved the final pay yet.'],
      go: { view: 'hr', anchor: 'hr-joinleave' },
    },
  );
  return parts;
}

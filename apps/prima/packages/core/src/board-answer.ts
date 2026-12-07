// Audit fix batch 2 (Fauzan, 1 Dec 2026: "Vc will not use team or prima. Just consent given to hr or cos"; "Same with
// chairman"). Every step where the Vice Chairman or the Chairman consents can be recorded for them by the Chief of
// Staff, the Deputy or the HR Administrator (vcRecorder), with how and when the answer was given, what was said and the
// proof. The step's own rules stay: whoever took the step just before (or raised the item) still cannot record the
// next one, so two people stand behind each answer, as before ("Make sure we dont loose the reason it was build in the
// first place").
import { AccessDenied } from './access';
import { BadRequest } from './service';
import { vcRecorder } from './hr';
import type { Id, IsoDate, IsoDateTime, User } from './types';

export type BoardWho = 'vice_chairman' | 'chairman';
export type BoardHow = 'app' | 'call' | 'meeting' | 'letter';
export const BOARD_HOW: Record<BoardHow, string> = { app: 'message', call: 'phone call', meeting: 'meeting', letter: 'letter' };
export const BOARD_WHO: Record<BoardWho, string> = { vice_chairman: 'the Vice Chairman', chairman: 'the Chairman' };

/** What a recorder sends with the step: who answered, how, the day, what was said, and the saved proof files. */
export interface BoardOnBehalf {
  who?: unknown;
  how?: unknown;
  givenOn?: unknown;
  note?: unknown;
  proofIds?: unknown;
}

/** Kept on the step when the answer was recorded for the board member. */
export interface BoardRecord {
  who: BoardWho;
  how: BoardHow;
  givenOn: IsoDate;
  said: string;
  proofIds: Id[];
  recordedBy: string;
  recordedById: Id;
}

export function isBoardMember(u: User, who: BoardWho): boolean {
  return !u.integration && u.role === 'pwvsb_officer' && u.leadership === who;
}

/**
 * The board answer for a step. Null when the board member acts in Prima themselves (still allowed). Otherwise the
 * person must be a recorder and must send `onBehalf`; `allowed` lists who may answer this step (one or both).
 */
export function boardAnswer(
  user: User,
  allowed: BoardWho[],
  onBehalf: BoardOnBehalf | null | undefined,
  today: IsoDate,
  after: IsoDateTime | IsoDate | null,
  refuse: string,
): BoardRecord | null {
  if (allowed.some((w) => isBoardMember(user, w))) return null;
  if (!onBehalf || typeof onBehalf !== 'object') throw new AccessDenied('view', refuse);
  if (!vcRecorder(user))
    throw new AccessDenied(
      'view',
      `${refuse.replace(/\)$/, '')}; the Chief of Staff, the Deputy or the HR Administrator records the answer)`,
    );
  const who = (allowed.length === 1 ? allowed[0] : allowed.find((w) => w === onBehalf.who)) as BoardWho | undefined;
  if (!who) throw new BadRequest('Say who gave the answer: the Chairman or the Vice Chairman.');
  const how = onBehalf.how;
  if (how !== 'app' && how !== 'call' && how !== 'meeting' && how !== 'letter')
    throw new BadRequest(`Say how ${BOARD_WHO[who]} gave the answer: by message, call, meeting or letter.`);
  const givenOn = String(onBehalf.givenOn ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(givenOn) || givenOn > today)
    throw new BadRequest(`Give the day ${BOARD_WHO[who]} answered (today or earlier).`);
  if (after && givenOn < after.slice(0, 10))
    throw new BadRequest(`${BOARD_WHO[who]} answers after the step before, so the day cannot be earlier than that step.`);
  const said = String(onBehalf.note ?? '')
    .trim()
    .slice(0, 300);
  if (said.length < 3) throw new BadRequest(`Write what ${BOARD_WHO[who]} said, even a short line.`);
  const proofIds = Array.isArray(onBehalf.proofIds) ? onBehalf.proofIds.filter((x): x is string => typeof x === 'string').slice(0, 10) : [];
  if ((how === 'app' || how === 'letter') && !proofIds.length)
    throw new BadRequest(how === 'app' ? `Upload a screenshot of ${BOARD_WHO[who]}'s message.` : `Upload ${BOARD_WHO[who]}'s letter.`);
  if (!proofIds.length && said.length < 15)
    throw new BadRequest(`With no file, write when you called or met ${BOARD_WHO[who]} and what was said.`);
  return { who, how, givenOn, said, proofIds, recordedBy: user.name, recordedById: user.id };
}

/** The name on the step: the board member's post, with who recorded it. */
export function boardBy(user: User, rec: BoardRecord | null): string {
  return rec
    ? `${BOARD_WHO[rec.who].replace(/^the /, 'The ')} (recorded by ${user.name}, ${BOARD_HOW[rec.how]} on ${rec.givenOn})`
    : user.name;
}

/** One step waiting for the Vice Chairman or the Chairman, for the recorders' list. */
export interface BoardWaiting {
  /** Which flow, and the exact step the recorder answers. */
  kind:
    | 'rentalTenant'
    | 'rentalChange'
    | 'rentalRepair'
    | 'rentalPanel'
    | 'officeRepair'
    | 'officeDisposal'
    | 'staffMove'
    | 'succession'
    | 'amAward'
    | 'amVo';
  id: Id;
  sub?: string | number;
  who: BoardWho[];
  title: string;
  detail: string;
  since: IsoDateTime | IsoDate;
  /** False when the board member could only consent here (no refuse step existed). */
  canRefuse: boolean;
  /** People who took an earlier step or raised the item: they cannot record this answer. */
  notBy: Id[];
}

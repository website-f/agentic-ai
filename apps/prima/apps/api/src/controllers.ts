import { dutyOfflineContext } from './duty-offline-context';
import { releaseState } from './release-state';
import { HealthDetailGuard } from './health-key';
import { companyOfficeProblems, companyRunLinkProblems } from './company-office-readiness';
import { primaHomeReportLink } from './primahome-link.controller';
import { primaHomeConfig } from './primahome-link';
import { cmsMapTiles } from './guard-phone.controller';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type {
  AttendanceIssue,
  CorpChangeKind,
  CorpFilingKind,
  ItAsset,
  ItAssetKind,
  ItTicketCategory,
  ItTicketPriority,
  CaseType,
  DisciplineStep,
  FaceCapture,
  FollowUpKind,
  LeaveKind,
  Severity,
  TenderRecord,
  TenderStatus,
  RecordKind,
  ReportDef,
  RecordValues,
  User,
  ClientLostReason,
  ClientPersonRole,
  ClientRenewalAnswer,
  ClientRenewalDecision,
  ClientRequestKind,
} from '@prima/core';
import {
  type DispatchLevel,
  type DispatchProof,
  type PostLogKind,
  type SealedBundle,
  type VisitorIdKind,
  type ItemAction,
  type FinSiteFlagKind,
  type SitePnlEntryKind,
  CLIENT_LOST_REASON,
  CLIENT_PERSON_ROLE,
  CLIENT_RENEWAL_ANSWER,
  CLIENT_RENEWAL_DECISION,
  CLIENT_REQUEST_KIND,
  CLIENT_VIA,
  isRealDate,
  rebalanceAiNames,
  CMS_READINESS_KEYS,
  type CmsDeviceKind,
  type CmsReadinessKey,
  RECORD_KINDS,
  RULES,
  arishaFormView,
  dataModeOf,
  arishaKind,
  arishaToolsFor,
  inPilot,
  type ArishaTurn,
  type AmJobKind,
  type ArishaReviewDraft,
  QUALITY_OPS_ACTIONS,
  ITEM_REPORT_KINDS,
  type ScanPurpose,
  CENTRAL_ALIASES,
  CENTRAL_EMPLOYER_IDS,
  CENTRAL_FULL_NAMES,
  accessClosed,
  postOf,
  customPostOf,
  type CustomPost,
  arishaMayConsult,
  dateOf,
  fromMs,
  type CaseReplyStatus,
  type GateHomeInput,
  type GateInsideCheck,
  type GateRefusalReason,
} from '@prima/core';
import { ArishaBusy, ArishaUnavailable, IdentityToken, askArisha, askArishaOn, type ArishaModel } from './arisha';
// P80: Arisha runs on the office's AI inside the Agentic Office (arisha-office.ts); Azure OpenAI stays the fallback.
import { arishaProvider, officeModel, type ArishaProvider } from './arisha-office';
import {
  AuthGuard,
  WebSessionId,
  DoorFeedGuard,
  pilotAdmits,
  FeedGuard,
  OfficeSystemGuard,
  PlannerFeedGuard,
  UserId,
  devLoginOn,
  entraSetup,
  issueToken,
  pilotSignInOnly,
  type AuthedRequest,
  AnalyticsFeedGuard,
  InhouseFeedGuard,
  signInCheckSwitch,
} from './auth';
import { officeSecret } from './office';
import { ItemPdfError, readItemReportPdf } from './item-report-pdf';
import { ContribFileError, contribFileGrids } from './contrib-file-read';
import type { PayKey } from '@prima/core';
import { Db, schemaState } from './db';
import { readOnlyRequest, viewAsOf } from './view-as';
import { FaceEngine, faceEngineConfig, issueFaceChallenge, openFaceChallenge } from './face-engine';
import { BadRequest as CoreBadRequest, idleMinutesFor, QMS_STANDARD_CODES, usableInKey, type GateDrillKind } from '@prima/core';
import { shareBase, shareCsp, shareGonePage, shareReportPage, shareSecret, shareSentPage, signShare, verifyShare } from './share-links';
import type { Response } from 'express';
import { WebConnectors, webConnectorConfig } from './web-connectors';
import { sharedContractReaderOnline } from './contract-paper-online';
import { sharedTenderAiChecker } from './tender-ai-check-online';

const webConnectors = new WebConnectors();

const SEVERITIES: Severity[] = ['P1', 'P2', 'P3', 'P4'];
const CASE_TYPES: CaseType[] = ['INCIDENT', 'SOS', 'MISSED_CHECKIN', 'NO_SHOW', 'COMPLAINT', 'COMPLIANCE', 'IDENTITY_CHECK', 'ARMS'];
const CASE_ACTIONS = ['acknowledge', 'escalate', 'resolve', 'close', 'note'] as const;
const QUOTE_ACTIONS = ['submit', 'approve', 'return', 'sent', 'accepted', 'rejected'] as const;
const TENDER_STATUSES: TenderStatus[] = ['open', 'preparing', 'submitted', 'won', 'lost', 'no_bid'];
const ATT_ISSUES: AttendanceIssue[] = [
  'NO_SHOW',
  'POST_EMPTY',
  'LATE',
  'OUTSIDE_GEOFENCE',
  'EARLY_LEAVE',
  'FACE_NOT_MATCHED',
  'NOT_ROSTERED',
];
const LEAVE_KINDS: LeaveKind[] = ['ANNUAL', 'SICK', 'HOSPITAL', 'EMERGENCY', 'UNPAID', 'ABSENCE_REASON', 'MATERNITY', 'PATERNITY'];
const FOLLOW_UPS: FollowUpKind[] = ['STAFF_ALERTED', 'REPLACEMENT', 'DISCIPLINE', 'EXCUSED'];
const DISCIPLINE: DisciplineStep[] = [
  'VERBAL_WARNING',
  'WRITTEN_WARNING',
  'FINAL_WARNING',
  'SHOW_CAUSE',
  'DOMESTIC_INQUIRY',
  'SUSPENSION',
  'DOWNGRADE',
  'DISMISSAL',
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOCSO_TYPES = [
  'WORK_ACCIDENT',
  'COMMUTING',
  'EMERGENCY',
  'OCCUPATIONAL_DISEASE',
  'NON_WORK_ACCIDENT',
  'INVALIDITY',
  'DEATH',
] as const;
const SOCSO_STATUSES = ['REPORTED', 'DOCS_COMPLETE', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'APPEAL', 'CLOSED'] as const;
const SOCSO_RESTRICTIONS = ['NO_DUTY', 'NO_PATROL', 'NO_ARMED', 'NO_NIGHT'] as const;
const LINDUNG_CHANNELS = ['PORTAL', 'COUNTER'] as const;
const LINDUNG_ANSWERS = ['EMPLOYED', 'NOT_EMPLOYED', 'UNPAID_LEAVE'] as const;
const DEPENDANT_RELATIONS = ['SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'GRANDPARENT'] as const;
const DEPENDANT_ROUTES = ['PERKESO_OVERSEAS_BANK', 'PERKESO_VIA_EMBASSY', 'PERKESO_MALAYSIAN_ACCOUNT'] as const;
const DEPENDANT_PAYS = ['DEPENDANTS_BENEFIT', 'SURVIVORS_PENSION', 'FUNERAL', 'REPATRIATION', 'LUMP_SUM'] as const;
const DOSH_KINDS = ['DEATH', 'SERIOUS', 'OVER_4_DAYS', 'DISEASE', 'MINOR'] as const;
const pick = <T extends string>(list: readonly T[], v: unknown, name: string): T => {
  const x = list.find((k) => k === v);
  if (!x) throw new BadRequestException(`unknown ${name}`);
  return x;
};
const FW_PAPERS = ['PLKS_PERMIT', 'PASSPORT', 'FOMEMA', 'FW_INSURANCE', 'SPIKPA', 'KDN_LETTER'] as const;
const FWM_TASK_KINDS = ['FOMEMA', 'JIM', 'TNG', 'BIOMETRIC', 'OTHER'] as const;
/** A policy scope HR sets: roles, job titles and sites (Fauzan 6 Nov 2026). The service checks each value. */
function policyScope(v: unknown): { roles?: never[]; jobTitles?: string[]; siteIds?: string[] } | null {
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('scope must be an object');
  const o = v as Record<string, unknown>;
  const list = (x: unknown, name: string, max: number, len: number) =>
    x == null
      ? undefined
      : Array.isArray(x)
        ? x.slice(0, max).map((y, i) => str(y, `${name}[${i}]`, len))
        : (() => {
            throw new BadRequestException(`${name} must be a list`);
          })();
  return {
    roles: list(o.roles, 'scope.roles', 4, 20) as never[] | undefined,
    jobTitles: list(o.jobTitles, 'scope.jobTitles', 30, 80),
    siteIds: list(o.siteIds, 'scope.siteIds', 50, 80),
  };
}
/** One translated copy of a policy. */
function policyCopy(v: unknown, name: string): { lang: never; title: string; body: string; translator: string } {
  if (v == null || typeof v !== 'object') throw new BadRequestException(`${name} must be an object`);
  const o = v as Record<string, unknown>;
  return {
    lang: str(o.lang, `${name}.lang`, 4) as never,
    title: str(o.title, `${name}.title`, 160),
    body: str(o.body, `${name}.body`, 20000),
    translator: str(o.translator ?? '', `${name}.translator`, 120),
  };
}
const FW_CHECK_KINDS = ['ARRIVAL_FEE', 'PASSPORT', 'WELFARE'] as const;
const FW_RECRUIT_STEPS = ['AGENCY_LICENCE', 'EMBASSY', 'INTERVIEW', 'AGE', 'CONTRACT'] as const;
const FW_CONTRACT_LANGUAGES = ['en', 'ms', 'ne', 'bn', 'my', 'id', 'other'] as const;
const FW_CONCERNS = ['PAY', 'HOURS', 'HOUSING', 'TREATMENT', 'FEES', 'DOCUMENTS', 'HEALTH', 'OTHER'] as const;
const HIRING_DOC_KINDS = ['AGREEMENT', 'AGREEMENT_STAMPED', 'VETTING_CERT'] as const;
const HOSPITAL_DOC_ITEMS = [
  'ADMISSION_LETTER',
  'GUARANTEE_LETTER',
  'MEDICAL_CERT',
  'DISCHARGE_SUMMARY',
  'ITEMISED_BILL',
  'CLAIM_FORM',
] as const;
const HOSPITAL_DOC_STATUSES = ['missing', 'received', 'not_needed'] as const;
const HOSPITAL_STAGES = ['collecting', 'submitted', 'approved', 'paid', 'rejected'] as const;

const PDPA_SUBJECTS = ['guard', 'staff', 'applicant', 'client', 'visitor', 'driver', 'tenant', 'other'] as const;
const PDPA_BASES = ['CONSENT', 'EXPLICIT_CONSENT', 'CONTRACT', 'LEGAL_DUTY', 'VITAL_INTEREST', 'JUSTICE'] as const;

/** A personal data register entry from the form; the service checks the content. */
function registerInput(b: Record<string, unknown>) {
  const basis = PDPA_BASES.find((x) => x === b.basis);
  if (!basis) throw new BadRequestException('basis is not known');
  const dpia = (['not_needed', 'needed', 'done'] as const).find((x) => x === b.dpia);
  if (!dpia) throw new BadRequestException('dpia is not known');
  if (!Array.isArray(b.subjects) || b.subjects.length > PDPA_SUBJECTS.length) throw new BadRequestException('subjects must be a list');
  const subjects = b.subjects.map((x) => {
    const k = PDPA_SUBJECTS.find((s) => s === x);
    if (!k) throw new BadRequestException('subjects has an unknown kind');
    return k;
  });
  const opt = (v: unknown, name: string, max: number) => (v == null ? '' : str(v, name, max));
  const days = b.retentionDays;
  if (days != null && (typeof days !== 'number' || !Number.isFinite(days))) throw new BadRequestException('retentionDays must be a number');
  return {
    companyId: b.companyId == null || b.companyId === '' ? null : str(b.companyId, 'companyId', 60),
    activity: str(b.activity, 'activity', 120),
    system: str(b.system, 'system', 120),
    subjects,
    dataKinds: str(b.dataKinds, 'dataKinds', 400),
    sensitive: b.sensitive === true,
    purpose: str(b.purpose, 'purpose', 400),
    basis,
    retentionDays: days == null ? null : (days as number),
    disposal: opt(b.disposal, 'disposal', 200),
    sharedWith: opt(b.sharedWith, 'sharedWith', 200),
    outsideMalaysia: opt(b.outsideMalaysia, 'outsideMalaysia', 80),
    ownerDept: opt(b.ownerDept, 'ownerDept', 60),
    noticeGiven: b.noticeGiven === true,
    dpia,
  };
}

/** Where the phone said it was, if it allowed location; anything else is dropped. */
function placeOf(v: unknown): { lat: number; lng: number; accuracyM: number | null } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.lat !== 'number' || typeof o.lng !== 'number') return null;
  return { lat: o.lat, lng: o.lng, accuracyM: typeof o.accuracyM === 'number' ? o.accuracyM : null };
}

function str(v: unknown, name: string, max = 2000): string {
  if (typeof v !== 'string' || v.length > max) throw new BadRequestException(`${name} is missing or too long`);
  return v;
}

/** A list of user ids (meeting invitations), at most 60. */
function idList(v: unknown): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 60) throw new BadRequestException('attendeeIds must be a list of up to 60');
  return v.map((x, i) => str(x, `attendeeIds[${i}]`, 120));
}

/** A stamped photo from the in-app camera, sent with a branch checklist or visit. */
function proofOf(v: unknown): { image: string; capturedAt?: string; lat?: number | null; lng?: number | null } | null {
  if (v == null) return null;
  const p = v as Record<string, unknown>;
  if (typeof p.image !== 'string' || p.image.length > 3_000_000)
    throw new BadRequestException('proof.image must be a photo from the in-app camera');
  return {
    image: p.image,
    capturedAt: typeof p.capturedAt === 'string' ? p.capturedAt.slice(0, 40) : undefined,
    lat: typeof p.lat === 'number' ? p.lat : null,
    lng: typeof p.lng === 'number' ? p.lng : null,
  };
}
/** Site measurements for a BQ: a flat object of non-negative numbers. */
function bqNumbers(v: unknown): Record<string, number> {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('measurements must be an object');
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>).slice(0, 40)) {
    if (!/^[a-zA-Z]{1,30}$/.test(k)) throw new BadRequestException('measurements: unknown key');
    out[k] = Number(n);
  }
  return out;
}

function date(v: unknown, name: string): string {
  if (typeof v !== 'string' || !DATE.test(v) || !isRealDate(v))
    throw new BadRequestException(`${name} must be a real date like 2026-10-24`);
  return v;
}
function bad(message: string): never {
  throw new BadRequestException(message);
}
function coord(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A checkpoint tag read by the shared phone: NFC tap or QR code (Fauzan, 9 Dec 2026), with where the phone was. */
function tagRead(v: unknown): {
  tagCode: string;
  method: 'NFC' | 'QR' | 'GPS';
  tagSerial: string | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
} {
  const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const method = b.method === undefined ? 'NFC' : b.method;
  if (method !== 'NFC' && method !== 'QR' && method !== 'GPS') throw new BadRequestException('method must be NFC, QR or GPS');
  return {
    tagCode: str(b.tagCode, 'tagCode', 500),
    method,
    tagSerial: typeof b.tagSerial === 'string' ? b.tagSerial.slice(0, 64) : null,
    lat: coord(b.lat),
    lng: coord(b.lng),
    accuracyM: coord(b.accuracyM),
  };
}

/**
 * Wave 1 accepts the face result from the device so the flow can be tested end to end.
 * Before go-live the device sends the capture and the face engine scores it here; a
 * device-supplied score must not be trusted (master plan open item: face engine).
 */
/** Proof items for a case step (rule CASE-PROOF): in-app camera photos, PDF/JPEG/PNG documents or SharePoint file links. */
function badStepStage(): never {
  throw new BadRequestException('Each step must be due before preparing or before submitting.');
}

const FUELS = ['RON95', 'RON97', 'DIESEL', 'LPG', 'OTHER'] as const;

function walletIds(v: unknown): string[] | undefined {
  if (v == null) return undefined;
  if (!Array.isArray(v) || v.length > 3 || v.some((x) => typeof x !== 'string'))
    throw new BadRequestException('walletIds must be a list of up to 3 receipt ids');
  return (v as string[]).map((x) => x.slice(0, 160));
}

/** B1: the Vice Chairman's answer as HR records it. */
function vcRecordBody(b: Record<string, unknown>) {
  if (typeof b.consent !== 'boolean') throw new BadRequestException('consent must be true or false');
  return {
    consent: b.consent,
    how: str(b.how ?? '', 'how', 10),
    givenOn: str(b.givenOn ?? '', 'givenOn', 10),
    note: str(b.note ?? '', 'note', 300),
    proof: b.proof == null ? [] : proofList(b.proof),
  };
}

function proofList(v: unknown, max = 3) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max) throw new BadRequestException(`proof must be a list of up to ${max} items`);
  return v.map((x) => {
    const b = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    if (b.kind === 'photo') return { kind: 'photo' as const, ...evidence(b) };
    if (b.kind === 'document')
      return {
        kind: 'document' as const,
        name: str(b.name, 'proof.name', 120),
        data: str(b.data, 'proof.data', 1_000_000),
        caption: typeof b.caption === 'string' ? b.caption.slice(0, 200) : '',
      };
    if (b.kind === 'link')
      // A SharePoint file by link: only the text of the link is taken; the service checks and cleans it, and never fetches it.
      return {
        kind: 'link' as const,
        url: str(b.url, 'proof.url', 1800),
        caption: typeof b.caption === 'string' ? b.caption.slice(0, 200) : '',
      };
    throw new BadRequestException('proof.kind must be photo, document or link');
  });
}

/** The leave request fields, shared by the office screen, the site device and the guard's own phone. */
export function leaveRequestBody(b: Record<string, unknown>) {
  const kind = b.kind as LeaveKind;
  if (!LEAVE_KINDS.includes(kind)) throw new BadRequestException('kind is not valid');
  return {
    kind,
    from: str(b.from, 'from', 10),
    to: str(b.to, 'to', 10),
    reason: str(b.reason ?? '', 'reason', 1000),
    illness: b.illness == null ? null : str(b.illness, 'illness', 120),
    clinic: b.clinic == null ? null : str(b.clinic, 'clinic', 120),
    mcNo: b.mcNo == null ? null : str(b.mcNo, 'mcNo', 40),
    proof: proofList(b.proof),
    // Correcting the caller's own refused request (Arisha review, 3 Nov 2026); the service checks it is theirs, refused, once.
    correctsId: b.correctsId == null || b.correctsId === '' ? null : str(b.correctsId, 'correctsId', 100),
  };
}

function evidence(b: Record<string, unknown>) {
  // Test pictures exist only in the browser test version; the live API takes the in-app camera only.
  if (b.source === 'test_picture') throw new BadRequestException('Take the photo with the in-app camera.');
  return {
    image: str(b.image, 'image', 1_000_000),
    lat: coord(b.lat),
    lng: coord(b.lng),
    accuracyM: coord(b.accuracyM),
    capturedAt: typeof b.capturedAt === 'string' && b.capturedAt.length < 40 ? b.capturedAt : null,
    caption: typeof b.caption === 'string' ? b.caption.slice(0, 200) : '',
    source: 'in_app_camera' as const,
    phash: typeof b.phash === 'string' && /^[0-9a-f]{16}$/.test(b.phash) ? b.phash : null,
  };
}
/** A staff clock photo. The live API takes the in-app camera only. */
function staffShot(b: Record<string, unknown>) {
  if (b.source === 'test_picture') throw new BadRequestException('Take the photo with the in-app camera.');
  return {
    image: str(b.image, 'image', 2_500_000),
    capturedAt: str(b.capturedAt, 'capturedAt', 40),
    lat: coord(b.lat),
    lng: coord(b.lng),
    accuracyM: coord(b.accuracyM),
    face: face(b.face),
    descriptor: descriptor(b.descriptor),
    source: 'in_app_camera',
    placeCode: b.placeCode == null || b.placeCode === '' ? null : str(b.placeCode, 'placeCode', 12),
  };
}

/** A photo clock in or out: with FACE_ENGINE=server the phone's descriptor is dropped, so the clock is photo-only. */
function phoneShot(b: Record<string, unknown>) {
  const shot = staffShot(b);
  return faceSetup().cfg.mode === 'server' ? { ...shot, descriptor: null } : shot;
}

/** A face descriptor from the phone's free engine: 128 numbers (face.ts), or none. */
function descriptor(v: unknown): number[] | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length !== 128 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)))
    throw new BadRequestException('descriptor must be 128 numbers');
  return v as number[];
}

/** A witness signs in with their own staff number and PIN, never a typed name (insider abuse audit, 27 Oct 2026). */
function witness(v: unknown): { staffNo: string; pin: string } {
  const w = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { staffNo: str(w.staffNo ?? '', 'witness.staffNo', 20), pin: str(w.pin ?? '', 'witness.pin', 12) };
}

/** The Prima Home part of a gate entry (docs/prima-home/03): shape and lengths here, meaning in the service. */
function gateHomeInput(h: Record<string, unknown>): GateHomeInput {
  const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? null : str(v, name, max));
  const comps = h.companions == null ? [] : h.companions;
  if (!Array.isArray(comps) || comps.length > 60) throw new BadRequestException('home.companions must be a list');
  return {
    unitLabel: str(h.unitLabel, 'home.unitLabel', 40),
    passId: opt(h.passId, 'home.passId', 64),
    requestId: opt(h.requestId, 'home.requestId', 64),
    answer: opt(h.answer, 'home.answer', 20) as GateHomeInput['answer'],
    answeredByRole: opt(h.answeredByRole, 'home.answeredByRole', 10) as GateHomeInput['answeredByRole'],
    receivedByResident: h.receivedByResident === true,
    peopleCount: Number(h.peopleCount),
    companions: comps.map((c, i) => {
      const x = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      // Only the last 4 characters: a full number sent here is cut, and travels only in the sealed bundle.
      return {
        name: str(x.name, `home.companions[${i}].name`, 120),
        idKind: str(x.idKind, `home.companions[${i}].idKind`, 20) as VisitorIdKind,
        idLast4: typeof x.idLast4 === 'string' ? x.idLast4.slice(-8) : null,
      };
    }),
    timeAllowedMin: h.timeAllowedMin == null ? null : Number(h.timeAllowedMin),
    visitKind: str(h.visitKind, 'home.visitKind', 20) as GateHomeInput['visitKind'],
    qr: (opt(h.qr, 'home.qr', 20) ?? 'none') as GateHomeInput['qr'],
    passNameMatches: typeof h.passNameMatches === 'boolean' ? h.passNameMatches : null,
    patterns: Array.isArray(h.patterns) ? h.patterns.slice(0, 10).map((x) => String(x).slice(0, 40)) : [],
    handlingMs: h.handlingMs == null ? null : Number(h.handlingMs),
    callback:
      h.callback && typeof h.callback === 'object'
        ? {
            contactId: str((h.callback as Record<string, unknown>).contactId, 'home.callback.contactId', 20),
            answer: str((h.callback as Record<string, unknown>).answer, 'home.callback.answer', 200),
          }
        : null,
    unsure: h.unsure === true,
    gate: opt(h.gate, 'home.gate', 60),
    bay: opt(h.bay, 'home.bay', 20),
  };
}

function face(v: unknown): FaceCapture | null {
  if (!v || typeof v !== 'object') return null;
  const { score, live } = v as Record<string, unknown>;
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  return { score: Math.min(1, Math.max(0, score)), live: live === true };
}

const CMS_SETTING_KEYS = [
  'minRestHours',
  'shiftPattern',
  'firstShiftStart',
  'headControlPerShift',
  'monitorOfficersPerShift',
  'clockInGraceMin',
  'handoverWithinMin',
  'vaultWatchCheckMin',
  'forwardAfterSec',
  'answerTargetSec',
  'callbackWithinMin',
  'alarmAckSec',
] as const;

/** Arisha's access to Azure OpenAI, from this server's managed identity. */
const arishaToken = new IdentityToken();

/** Prima's own face engine, loaded on first use when FACE_ENGINE=server (face-engine.ts). */
let faceEngine: FaceEngine | null = null;
export function faceSetup() {
  const cfg = faceEngineConfig();
  if (cfg.mode === 'server' && (!faceEngine || faceEngine.modelsDir !== cfg.modelsDir)) faceEngine = new FaceEngine(cfg.modelsDir);
  return { cfg, engine: cfg.mode === 'server' ? faceEngine! : null };
}
/** Rebalance advice may also ask Arisha AI per case (Fauzan, 2 Nov 2026). Off by default; needs Arisha AI on too. */
const rebalanceAiOn = (env: NodeJS.ProcessEnv = process.env) => env.WORK_REBALANCE_AI_ENABLED?.trim() === 'true' && !!arishaProvider(env);

/**
 * P80: the model Arisha answers this person on. On the office's AI only for someone who opened Prima from the office
 * (a person's signed call): the office counts it against the person it linked to that staff record. null = not here.
 */
function arishaModelFor(provider: ArishaProvider, userId: string, req: AuthedRequest): ArishaModel | null {
  if (provider.kind === 'azure') return null;
  return req.office?.via === 'person' ? officeModel(provider.office, userId) : null;
}
function askArishaFor(provider: ArishaProvider, userId: string, req: AuthedRequest, input: Parameters<typeof askArisha>[2]) {
  if (provider.kind === 'azure') return askArisha(provider.azure, () => arishaToken.get(), input);
  const model = arishaModelFor(provider, userId, req);
  if (!model) throw new ForbiddenException('Open Prima from the office to ask Arisha.');
  return askArishaOn(model, input);
}

/** A form kind from the request; an unknown or missing kind is an input error (400), never a server error. */
export function formKind(v: unknown) {
  try {
    return arishaKind(v);
  } catch {
    throw new BadRequestException(`No form called ${String(v ?? '').slice(0, 40) || '(none)'}.`);
  }
}

@Controller('api')
export class HealthController {
  constructor(private db: Db) {}

  /** Heavy read-only complete-release diagnostic; no provider/authority readiness claim. */
  @Get('health/release')
  @UseGuards(HealthDetailGuard)
  release() {
    return releaseState(this.db.pool);
  }

  /** Ready only when the database answers, the schema is in place and the API's own login may read staff accounts. */
  @Get('health')
  async health() {
    await this.db.pool.query('SELECT 1 FROM prima.users LIMIT 1');
    return { ok: true };
  }

  /** Whether cloud file storage is on. Says nothing about where; production checked it at start-up. */
  @Get('health/files')
  @UseGuards(HealthDetailGuard)
  files() {
    return { files: this.db.files ? 'azure-blob' : 'off' };
  }

  /**
   * Which schema version the database holds (a fingerprint of db/migrations, nothing about the data). The deploy
   * workflow compares it with the version it is about to ship and stops when the CEO must run a migration first.
   */
  /** Names only: what is missing or drifted for the company office module (empty when installed as reviewed). */
  @Get('health/company-office')
  @UseGuards(HealthDetailGuard)
  async companyOffice() {
    const problems = await companyOfficeProblems(this.db.pool);
    // Companies run by another office: a separate optional module. Missing is not a fault (the feature is simply off).
    const runLinks = await companyRunLinkProblems(this.db.pool);
    const runLinksInstalled = !runLinks.some((p) => p.startsWith('Table prima.company_run_links is missing'));
    return {
      ok: problems.length === 0,
      problems,
      runLinks: { installed: runLinksInstalled, ok: runLinksInstalled && runLinks.length === 0, problems: runLinks },
    };
  }

  @Get('health/schema')
  @UseGuards(HealthDetailGuard)
  schema() {
    return schemaState(this.db.pool);
  }

  /**
   * Prima Home go-live for one site (docs/prima-home/08), for infra/check-golive.sh --site: every item pass, fail or
   * unknown. Read as the Prima Home link user under its company wall; nothing is changed and no secret is shown.
   */
  @Get('health/primahome-site/:siteId')
  @UseGuards(HealthDetailGuard)
  async primaHomeSite(@Param('siteId') siteId: string) {
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(siteId)) throw new NotFoundException();
    const cfg = primaHomeConfig();
    const now = Date.now();
    return this.db.asUser(cfg.userId, (svc, u) =>
      svc.primaHomeGoLive(u, siteId, {
        linkOn: cfg.on,
        keysOut: !!cfg.out,
        keysIn: (estateId) =>
          cfg.inKeys.some((k) => k.sites.some((s) => s.estateId === estateId) && !!usableInKey(cfg.inKeys, k.keyId, now)),
      }),
    );
  }
}

@Controller('api/auth')
export class AuthController {
  constructor(private db: Db) {}

  private devOnly(): void {
    if (!devLoginOn()) throw new ForbiddenException('Development sign-in is turned off.');
  }

  /** How the web app signs people in: the web app's client ID and the API scope. Public identifiers, never secrets. */
  @Get('config')
  config() {
    const e = entraSetup();
    return {
      microsoft: e ? { tenantId: e.cfg.tenantId, clientId: e.cfg.spaClientId, scope: `${e.cfg.apiAppIdUri}/${e.cfg.scope}` } : null,
      devLogin: devLoginOn(),
      // Guards' own phones (GUARD_PHONE=on): the sign-in screen then offers the phone sign-in link.
      guardPhone: process.env.GUARD_PHONE === 'on',
      // P66: the Agentic Office may sign people in (office.ts). A yes/no only; the secret never leaves the server.
      office: !!officeSecret(),
      // Shared site phones (SITE_DEVICE_SIGNIN=on): the sign-in screen then offers "Set up this site phone".
      siteDevice: process.env.SITE_DEVICE_SIGNIN === 'on',
      // The Microsoft sign-in check (SIGNIN_CHECK=on, rule SIGNIN-CHECK): the tab sends its ID token, and a locked tab
      // opens again through Microsoft's account page until the person's daily, weekly or monthly check is due.
      signInCheck: signInCheckSwitch(),
    };
  }

  /** Lists demo users for the development sign-in screen. */
  @Get('users')
  async users() {
    this.devOnly();
    const res = await this.db.pool.query(`SELECT data FROM prima.users WHERE NOT (data ? 'integration') ORDER BY id`);
    const all = res.rows.map((r) => r.data as User);
    // Pilot phase: only IT, the COO and the CEO sign in (Fauzan, 28 Oct 2026).
    return RULES.pilot.value.on ? all.filter((u) => pilotAdmits(u)) : all;
  }

  @Post('dev-login')
  async devLogin(@Body() body: { userId?: unknown }) {
    this.devOnly();
    const userId = str(body.userId, 'userId', 100);
    const user = await this.db.asUser(userId, async (_svc, u) => u);
    if (user.integration) throw new ForbiddenException('A system feed cannot sign in to screens.');
    return { token: issueToken(userId), user };
  }
}

/**
 * P67: the Agentic Office links its people to staff records (office.ts). It reads the list here with a signed system
 * call: who each record is (name, title, role), whether IT recorded a Microsoft account (the office links that person
 * automatically) and whether the record may sign in now. Nothing else of a person is shown.
 */
@Controller('api/office')
@UseGuards(OfficeSystemGuard)
export class OfficeController {
  constructor(private db: Db) {}

  /**
   * P181c (office, Fitri 9 Dec 2026: "move to Fauzan's custom posts"): the added posts (module custom-posts-v1,
   * prima.post_customs), read as prima_app (its read policy: every signed-in person may read them; the API's own role
   * has no grant on the table). Null when the module is not installed; never a failed call.
   */
  private async postCustoms(): Promise<CustomPost[] | null> {
    const client = await this.db.pool.connect();
    try {
      const there = await client.query(`SELECT to_regclass('prima.post_customs') IS NOT NULL AS ok`);
      if (!there.rows[0]?.ok) return null;
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      const got = await client.query(`SELECT data FROM prima.post_customs ORDER BY data->>'label', id`);
      await client.query('COMMIT');
      return got.rows.map((r) => r.data as CustomPost);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return null;
    } finally {
      client.release();
    }
  }

  /** P181c (office): every added post with who is in it, so the office's roles follow Fauzan's added posts. */
  @Get('post-customs')
  async postCustomsList() {
    const all = await this.postCustoms();
    return {
      installed: all !== null,
      customs: (all ?? []).map((c) => ({
        id: c.id,
        label: c.label,
        unit: c.unit,
        companyId: c.companyId ?? null,
        basedOn: c.basedOn,
        reportsTo: c.reportsTo,
        holderIds: Array.isArray(c.holderIds) ? c.holderIds : [],
        endedAt: c.endedAt ?? null,
      })),
    };
  }

  @Get('staff')
  async staff() {
    const res = await this.db.pool.query(`SELECT data FROM prima.users WHERE NOT (data ? 'integration') ORDER BY data->>'name', id`);
    const customs = ((await this.postCustoms()) ?? []).filter((c) => !c.endedAt);
    // P132 (office): the email on each account's staff record, so a person added in Prima can sign in to the office
    // with it. Staff records sit behind the company wall: read as prima_app with the wall opened for the companies the
    // accounts name (as companies() below), and only the email of the records the accounts point at.
    const emails = new Map<string, string>();
    const personIds = res.rows.map((r) => (r.data as User).personId).filter((x): x is string => typeof x === 'string' && !!x);
    if (personIds.length) {
      const client = await this.db.pool.connect();
      try {
        await client.query('BEGIN');
        const named = await client.query(
          `SELECT DISTINCT jsonb_array_elements_text(data->'companyIds') AS id FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
        );
        await client.query('SET LOCAL ROLE prima_app');
        await client.query(`SELECT set_config('app.company_ids', $1, true)`, [named.rows.map((r) => String(r.id)).join(',')]);
        await client.query(`SELECT set_config('app.user_id', '', true)`);
        await client.query(`SELECT set_config('app.group_user', 'off', true)`);
        await client.query(`SELECT set_config('app.walls', '', true)`);
        const got = await client.query(`SELECT id, data->>'email' AS email FROM prima.people WHERE id = ANY($1::text[])`, [personIds]);
        await client.query('COMMIT');
        for (const r of got.rows) if (typeof r.email === 'string') emails.set(String(r.id), r.email);
      } catch {
        // No emails this time (the office then adds nobody new); never a failed staff list.
        await client.query('ROLLBACK').catch(() => undefined);
      } finally {
        client.release();
      }
    }
    const today = dateOf(fromMs(Date.now()));
    return res.rows.map((r) => {
      const u = r.data as User;
      const raw = u.personId ? emails.get(u.personId) : undefined;
      const email = typeof raw === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.trim()) ? raw.trim().toLowerCase() : null;
      return {
        // P132 (Fitri, 26 Nov 2026: "let Prima handle the organization and members"): what the office mirrors of each
        // account: its companies, central department, Prima's leadership and operations tier (the office's access level
        // is worked out from these), and whether access was closed.
        email,
        companyIds: Array.isArray(u.companyIds) ? u.companyIds : [],
        department: u.department ?? null,
        leadership: u.leadership ?? null,
        opsTier: u.opsTier ?? null,
        closed: accessClosed(u, today),
        id: u.id,
        name: u.name,
        title: u.title,
        role: u.role,
        entraOid: u.entraOid ? u.entraOid.toLowerCase() : null,
        // P74: the office opens Prima for its owner as Prima's top record (CEO, else COO).
        top: u.opsTier === 'ceo' ? 'ceo' : u.opsTier === 'coo' ? 'coo' : null,
        canSignIn: !accessClosed(u, today) && (!pilotSignInOnly() || pilotAdmits(u)),
        // P112: the staff record this account belongs to, so the office can say which member a Prima person is.
        personId: u.personId ?? null,
        // P179p (office): the post this account holds (staff-posts.ts), so the office role follows Prima's post.
        post: postOf(u),
        // P181c (office): the added post (custom-posts-v1) this account is in today, so its office role follows it.
        customPost: customPostOf(u, customs)?.id ?? null,
      };
    });
  }

  /**
   * P75: the group's companies (id and name only), so the office's owner can say which Prima company each office branch
   * is; office accounts (office-accounts.ts) are made in that company. Companies sit behind the company wall, so the
   * read runs as prima_app with the wall opened for the companies the group knows: every company a grant or a staff
   * record names (each company has its grants from the first setup on).
   */
  /**
   * P134 (office, Fitri 26 Nov 2026: "most people do not receive the sign-in email": they were never added): HR's office
   * staff records with an email, so a person HR adds in People can sign in to the office without a second step. Read as
   * prima_app through the company wall (as companies() below); only what the office needs to make the member.
   */
  @Get('people')
  async people() {
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      // P149e (office, 29 Nov 2026): the API's own role may not read prima.companies (only prima_app may, through the
      // company wall), so naming every company here made this call fail with "permission denied" every time. The
      // companies are the ones grants and accounts name (as companies() above) plus the central employers.
      const named = await client.query(
        `SELECT company_id AS id FROM prima.grants
         UNION SELECT jsonb_array_elements_text(data->'companyIds') FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
      );
      const ids = [...new Set([...named.rows.map((r) => String(r.id)), ...CENTRAL_EMPLOYER_IDS])];
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [ids.join(',')]);
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      const res = await client.query(
        `SELECT id, company_id, data->>'name' AS name, data->>'email' AS email, data->>'jobTitle' AS title, data->>'department' AS department
           FROM prima.people
          WHERE data->>'role' = 'office' AND coalesce(data->>'status', 'active') = 'active' AND coalesce(data->>'email', '') <> ''`,
      );
      await client.query('COMMIT');
      const ok = (e: unknown) => typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim());
      return res.rows
        .filter((r) => ok(r.email))
        .map((r) => ({
          id: String(r.id),
          companyId: String(r.company_id),
          name: String(r.name ?? ''),
          email: String(r.email).trim().toLowerCase(),
          title: typeof r.title === 'string' ? r.title : null,
          department: typeof r.department === 'string' ? r.department : null,
        }));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  @Get('companies')
  async companies() {
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      const named = await client.query(
        `SELECT company_id AS id FROM prima.grants
         UNION SELECT jsonb_array_elements_text(data->'companyIds') FROM prima.users WHERE jsonb_typeof(data->'companyIds') = 'array'`,
      );
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [named.rows.map((r) => String(r.id)).join(',')]);
      await client.query(`SELECT set_config('app.user_id', '', true)`);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      const res = await client.query(
        `SELECT id, data->>'name' AS name, data->'aliases' AS aliases FROM prima.companies ORDER BY data->>'name', id`,
      );
      await client.query('COMMIT');
      // P81: the central employers too (no company record, but they employ the office's HQ units), and each company's
      // other names from the staff list, so the office's branch-to-company suggestion finds "UNIT HR" or "OPERASI JOHOR".
      const aliases = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string').slice(0, 20) : []);
      return [
        ...CENTRAL_EMPLOYER_IDS.map((id) => ({ id, name: CENTRAL_FULL_NAMES[id] ?? id, aliases: [...(CENTRAL_ALIASES[id] ?? [])] })),
        ...res.rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id), aliases: aliases(r.aliases) })),
      ];
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class AppController {
  constructor(private db: Db) {}

  /** Whether Arisha is switched on here, for this person (P80: everyone who opens Prima from the office). */
  @Get('arisha')
  async arishaStatus(@UserId() uid: string, @Req() req: AuthedRequest) {
    const user = await this.db.asUser(uid, async (_svc, u) => u);
    const provider = arishaProvider();
    const reachable = !!provider && (provider.kind === 'azure' || !!arishaModelFor(provider, user.id, req));
    return { enabled: reachable && arishaMayConsult(user), on: provider?.kind ?? null };
  }

  @Get('arisha/draft-form')
  arishaDraftForm(@UserId() uid: string, @Query('kind') kind: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.form(u, formKind(kind), companyId || null));
  }

  @Post('arisha/prepare')
  arishaPrepare(@UserId() uid: string, @Body() input: Record<string, unknown>) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Supply draft fields.');
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.prepareRecord(u, input));
  }

  @Get('arisha/finance-papers')
  arishaFinancePapers(@UserId() uid: string, @Query('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.financePapers(u, str(companyId, 'companyId', 60)));
  }

  @Post('arisha/summary')
  arishaSummary(@UserId() uid: string, @Body() input: { context: string; companyId?: string | null }) {
    this.arishaToolInput(input, ['context', 'companyId']);
    if (typeof input.context !== 'string') throw new BadRequestException('Choose a supported summary context.');
    const companyId = input.companyId == null ? null : str(input.companyId, 'companyId', 60);
    return this.db.asUser(uid, (svc, u) => svc.arishaContext.summary(u, input.context, companyId));
  }

  @Post('arisha/finance-options')
  arishaFinanceOptions(@UserId() uid: string, @Body() input: { companyId?: string | null }) {
    this.arishaToolInput(input, ['companyId']);
    const companyId = input.companyId == null ? null : str(input.companyId, 'companyId', 60);
    // Core returns only scoped IDs and statuses, never human-entered labels or balances.
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.financeModelOptions(u, companyId));
  }

  @Post('arisha/prepare-finance')
  arishaPrepareFinance(@UserId() uid: string, @Body() input: Record<string, unknown>) {
    this.arishaToolInput(input, ['companyId', 'pack', 'itemId']);
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.prepareFinance(u, input));
  }

  private arishaToolInput(input: unknown, keys: string[]): void {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((k) => !keys.includes(k)))
      throw new BadRequestException('Unsupported tool arguments.');
  }

  @Get('arisha/drafts')
  arishaDrafts(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.list(u));
  }

  @Post('arisha/drafts')
  arishaSubmitDraft(@UserId() uid: string, @Body() b: { payload: ArishaReviewDraft['payload']; companyId: string | null }) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Supply a draft proposal.');
    // Human submission does not establish who prepared the content. No client origin claims.
    this.arishaToolInput(b, ['payload', 'companyId']);
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.submit(u, b.payload, b.companyId, 'unverified'));
  }

  @Post('arisha/drafts/:id/commit')
  arishaCommitDraft(@UserId() uid: string, @Param('id') id: string, @Body() b: { version: number }) {
    if (!b || !Number.isSafeInteger(b.version) || b.version < 1) throw new BadRequestException('Supply the draft version.');
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.commit(u, id, b.version));
  }

  @Post('arisha/drafts/:id/resubmit')
  arishaResubmitDraft(@UserId() uid: string, @Param('id') id: string, @Body() b: { version: number }) {
    if (!b || !Number.isSafeInteger(b.version) || b.version < 1) throw new BadRequestException('Supply the draft version.');
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.resubmit(u, id, b.version));
  }

  @Post('arisha/drafts/:id/return')
  arishaReturnDraft(@UserId() uid: string, @Param('id') id: string, @Body() b: { version: number }) {
    if (!b || !Number.isSafeInteger(b.version) || b.version < 1) throw new BadRequestException('Supply the draft version.');
    return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.returnDraft(u, id, b.version));
  }

  /** Arisha's chat (P80: everyone may consult her); preparation is independently scoped and never saves records. */
  @Post('arisha')
  async arisha(@UserId() uid: string, @Body() b: { brief?: unknown; history?: unknown; quick?: unknown }, @Req() req: AuthedRequest) {
    // Integration logins never reach the AI service; the tools below are scoped per person.
    const user = await this.db.asUser(uid, async (_svc, u) => u);
    if (!arishaMayConsult(user)) throw new ForbiddenException('Arisha is not available to integration logins.');
    const provider = arishaProvider();
    if (!provider) throw new ServiceUnavailableException('Arisha is not switched on.');
    const brief = str(b.brief, 'brief', 20_000);
    const history: ArishaTurn[] = (Array.isArray(b.history) ? b.history : [])
      .slice(-8)
      .filter((t): t is ArishaTurn => !!t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
      .map((t) => ({ role: t.role, content: t.content.slice(0, 20_000) }));
    const toolSpecs = arishaToolsFor(user);
    const tools = async (name: string, input: Record<string, unknown>) => {
      if (!toolSpecs.some((t) => t.name === name)) throw new ForbiddenException('This tool is not available to your role.');
      if (name === 'executive_summary') return this.arishaSummary(uid, input as { context: string; companyId?: string | null });
      if (name === 'finance_papers') return this.arishaFinanceOptions(uid, input as { companyId: string });
      if (name === 'prepare_finance_paper') return this.arishaPrepareFinance(uid, input);
      if (name === 'record_form') {
        this.arishaToolInput(input, ['kind', 'companyId']);
        const kind = formKind(input.kind);
        const companyId = input.companyId == null ? null : str(input.companyId, 'companyId', 60);
        return arishaFormView(await this.db.asUser(uid, (svc, u) => svc.arishaDrafts.form(u, kind, companyId)));
      }
      if (name === 'prepare_record') return this.db.asUser(uid, (svc, u) => svc.arishaDrafts.prepareRecord(u, input));
      if (name === 'task_guide') {
        this.arishaToolInput(input, ['cardId']);
        const cardId = input.cardId == null ? undefined : str(input.cardId, 'cardId', 80);
        return this.db.asUser(uid, async (svc, u) => svc.arishaGuide(u, cardId));
      }
      throw new BadRequestException('Unknown tool.');
    };
    try {
      // P90: a quick question (how to use a screen, matched to the screen guide by the web app) is asked without
      // tools, in one turn: it can only narrow what Arisha may do, never widen it.
      if (b.quick === true) return await askArishaFor(provider, user.id, req, { history, brief, tools: null, toolSpecs: [], quick: true });
      return await askArishaFor(provider, user.id, req, { history, brief, tools, toolSpecs });
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      if (e instanceof ArishaBusy) throw new HttpException(e.message, 429);
      if (e instanceof ArishaUnavailable) throw new ServiceUnavailableException(e.message);
      console.error('Arisha request failed'); // Do not log prompts, model output, or submitted values.
      throw new ServiceUnavailableException('Arisha could not answer.');
    }
  }

  /** Company ids and names for an office account's forms (module company-names-v1; Fauzan, 28 Nov 2026). */
  @Get('companies/names')
  companyNames(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, user) => svc.companyNames(user));
  }

  @Get('me')
  me(@UserId() uid: string) {
    return this.db.asUser(uid, async (svc, user) => ({
      user,
      companies: await svc.visibleCompanies(user),
      now: svc.now(),
      keptVaultCompanyIds: await svc.keptVaultCompanyIds(user),
      dataMode: dataModeOf(process.env.PRIMA_DATA_MODE),
      // The person's idle lock, with HR's setting when there is one (rule SIGNIN-CHECK).
      lockMinutes: idleMinutesFor(user, await svc.mySignInCheck(user)),
      // P179r: the ethics declaration still to sign before Prima opens (null: nothing to sign). Never in staging View
      // as: the viewed person's consent is theirs alone, and the view is read only.
      ethics: readOnlyRequest() ? null : await svc.ethicsDue(user),
    }));
  }

  @Get('group/overview')
  overview(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.groupOverview(u));
  }

  @Get('companies/:id/dashboard')
  dashboard(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyDashboard(u, id));
  }

  @Get('companies/:id/sites')
  sites(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.sites(u, id));
  }

  @Get('sites/:id')
  site(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteDetail(u, id));
  }

  /** Audit fix 5: IT reads guard names and staff numbers only. */
  @Get('companies/:id/guard-names')
  guardNames(@UserId() uid: string, @Param('id') id: string, @Query('q') q = '') {
    return this.db.asUser(uid, (svc, u) => svc.guardNames(u, id, String(q).slice(0, 100)));
  }

  /** Find anything (idea 1, Fauzan 12 Dec 2026): records by name, code or reference, each in its own screen's scope. */
  @Get('find')
  findAnything(@UserId() uid: string, @Query('q') q = '') {
    return this.db.asUser(uid, (svc, u) => svc.findAnything(u, String(q).slice(0, 60)));
  }
  /** Guard needs look-ahead (idea 4, Fauzan 12 Dec 2026): needed, have, going and gap by month. Read only. */
  @Get('companies/:id/guard-needs')
  guardNeeds(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardNeeds(u, id.slice(0, 120)));
  }

  @Get('companies/:id/people')
  people(@UserId() uid: string, @Param('id') id: string, @Query('q') q = '') {
    return this.db.asUser(uid, (svc, u) => svc.people(u, id, String(q).slice(0, 100)));
  }

  @Get('people/:id')
  person(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.personDetail(u, id));
  }

  /** HR or the company office sets a staff member's PIN; only its hash is kept and it is never sent back. */
  @Post('people/:id/pin')
  setStaffPin(@UserId() uid: string, @Param('id') id: string, @Body() b: { pin?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.setStaffPin(u, id.slice(0, 120), str(b.pin, 'pin', 6)));
  }

  /** Offboarding: HR, the HR Director or the CEO closes a person's Prima access from today or a later day. */
  @Post('accounts/:id/close')
  closeAccess(@UserId() uid: string, @Param('id') id: string, @Body() b: { from?: unknown; reason?: unknown }) {
    const from = b.from == null || b.from === '' ? null : date(b.from, 'from');
    return this.db.asUser(uid, (svc, u) => svc.closeAccess(u, id.slice(0, 100), { from, reason: str(b.reason, 'reason', 300) }));
  }

  /** A guard's own sign-in: their details, reminders, roster, clock record and patrol rounds (view only). */
  @Get('me/duty')
  myDuty(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myDuty(u));
  }

  /** My HR (Fitri, 1 Dec 2026): the person's own paid payslips, from every group employer they were paid by. */
  @Get('me/payslips')
  myPayslips(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myPayslips(u));
  }

  /** My HR: the person's own EPF, SOCSO, EIS, PCB and zakat by month and year to date, and what HR recorded as submitted. */
  @Get('me/contributions')
  myContributions(@UserId() uid: string, @Query('year') year?: string) {
    if (year != null && !/^\d{4}$/.test(year)) throw new BadRequestException('year must be like 2026');
    return this.db.asUser(uid, (svc, u) => svc.myContributions(u, year));
  }

  /** My HR: the person's own clock-ins and clock-outs for one month (YYYY-MM). */
  @Get('me/clock-records')
  myClockRecords(@UserId() uid: string, @Query('month') month?: string) {
    if (month != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('month must be like 2026-12');
    return this.db.asUser(uid, (svc, u) => svc.myClockRecords(u, month));
  }

  @Get('socso')
  socsoClaims(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.socsoClaims(u));
  }

  @Get('socso/:id')
  socsoClaim(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.socsoClaimDetail(u, id.slice(0, 80)));
  }

  @Post('people/:id/socso')
  startSocso(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const type = SOCSO_TYPES.find((t) => t === b.type);
    if (!type) throw new BadRequestException('unknown case type');
    return this.db.asUser(uid, (svc, u) =>
      svc.startSocsoClaim(u, id, {
        type,
        incidentAt: str(b.incidentAt, 'incidentAt', 40),
        toldAt: str(b.toldAt, 'toldAt', 40),
        place: b.place == null ? '' : str(b.place, 'place', 200),
        description: str(b.description, 'description', 1000),
        witnesses: b.witnesses == null ? '' : str(b.witnesses, 'witnesses', 300),
        caseId: b.caseId == null ? null : str(b.caseId, 'caseId', 80),
        oshIncidentId: b.oshIncidentId == null ? null : str(b.oshIncidentId, 'oshIncidentId', 120),
      }),
    );
  }

  @Post('socso/:id/documents')
  socsoDoc(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { item?: unknown; proof?: unknown; mc?: { from?: unknown; to?: unknown } },
  ) {
    const mc = b.mc ? { from: date(b.mc.from, 'mc.from'), to: date(b.mc.to, 'mc.to') } : undefined;
    return this.db.asUser(uid, (svc, u) => svc.addSocsoDoc(u, id, str(b.item, 'item', 20), proofList(b.proof), mc));
  }

  @Post('socso/:id/override')
  socsoOverride(@UserId() uid: string, @Param('id') id: string, @Body() b: { item?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.overrideSocsoDoc(u, id, str(b.item, 'item', 20), str(b.reason, 'reason', 300)));
  }

  /** Workflow KPIs across departments (speed from arrival, quality), for the KPI keepers only. Read-only. */
  @Get('kpi/work')
  workKpi(@UserId() uid: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) => svc.workKpi(u, typeof period === 'string' ? period.slice(0, 7) : undefined));
  }

  @Get('fwm')
  fwmBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwmBoard(u));
  }

  @Get('fwm/docs/:ref')
  fwmDocs(@UserId() uid: string, @Param('ref') ref: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwmDocs(u, ref.slice(0, 120)));
  }

  @Post('people/:id/age-exception')
  ageException(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.decideAgeException(u, id, { action: b.action, until: b.until, reason: b.reason }));
  }

  @Post('people/:id/hiring-docs')
  hiringDoc(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = HIRING_DOC_KINDS.find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown paper');
    return this.db.asUser(uid, (svc, u) => svc.uploadHiringDoc(u, id, kind, proofList(b.proof)));
  }

  @Get('people/:id/docs')
  personDocs(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.personDocs(u, id));
  }

  @Post('leave/:id/hospital-claim')
  hospitalClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const item = b.item == null ? null : HOSPITAL_DOC_ITEMS.find((k) => k === b.item);
    if (item === undefined) throw new BadRequestException('unknown paper');
    const status = b.status == null ? null : HOSPITAL_DOC_STATUSES.find((k) => k === b.status);
    if (status === undefined) throw new BadRequestException('unknown status');
    const stage = b.stage == null ? null : HOSPITAL_STAGES.find((k) => k === b.stage);
    if (stage === undefined) throw new BadRequestException('unknown stage');
    const input = {
      item,
      status,
      stage,
      insurer: b.insurer == null ? null : str(b.insurer, 'insurer', 80),
      note: b.note == null ? null : str(b.note, 'note', 300),
    };
    return this.db.asUser(uid, (svc, u) => svc.updateHospitalClaim(u, id, input, b.proof == null ? [] : proofList(b.proof)));
  }

  @Post('people/:id/fw-renewals')
  fwRenewal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const paper = FW_PAPERS.find((p) => p === b.paper);
    if (!paper) throw new BadRequestException('unknown paper');
    return this.db.asUser(uid, (svc, u) =>
      svc.submitFwRenewal(
        u,
        id,
        paper,
        {
          submittedOn: date(b.submittedOn, 'submittedOn'),
          channel: str(b.channel, 'channel', 60),
          note: b.note == null ? '' : str(b.note, 'note', 300),
          levy:
            b.levy && typeof b.levy === 'object' && !Array.isArray(b.levy)
              ? {
                  amount: Number((b.levy as Record<string, unknown>).amount),
                  paidOn: String((b.levy as Record<string, unknown>).paidOn ?? '').slice(0, 10),
                  ref: String((b.levy as Record<string, unknown>).ref ?? '').slice(0, 60),
                }
              : null,
        },
        proofList(b.proof),
      ),
    );
  }

  /** FWM records a paper from its copy, corrects a mistake with a reason, or takes the JA app's date (Fauzan, 5 Nov 2026). */
  @Post('people/:id/fw-papers')
  fwPaper(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const paper = FW_PAPERS.find((p) => p === b.paper);
    if (!paper) throw new BadRequestException('unknown paper');
    const mode = (['new', 'correct', 'ja'] as const).find((m) => m === b.mode);
    if (!mode) throw new BadRequestException('mode must be new, correct or ja');
    const input =
      mode === 'ja'
        ? { mode }
        : {
            mode,
            number: str(b.number, 'number', 60),
            issuedOn: date(b.issuedOn, 'issuedOn'),
            expiresOn: date(b.expiresOn, 'expiresOn'),
            reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
          };
    return this.db.asUser(uid, (svc, u) => svc.recordFwPaper(u, id.slice(0, 120), paper, input, b.proof == null ? [] : proofList(b.proof)));
  }

  /** Acknowledge a paper at 30 days or less (rule FWM-ACK). */
  @Post('fw-papers/:id/ack')
  fwPaperAck(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.ackFwPaper(u, id.slice(0, 160), b.note == null ? '' : str(b.note, 'note', 300)));
  }

  /** FWM adds a worker the JA app sent but Prima does not hold yet. */
  @Post('fwm/ja-workers/:id/add')
  fwAddFromJa(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addFwWorkerFromJa(u, id.slice(0, 200), {
        branchId: str(b.branchId, 'branchId', 80),
        hiredOn: date(b.hiredOn, 'hiredOn'),
        dob: date(b.dob, 'dob'),
      }),
    );
  }

  /** P90: FWM adds a foreign worker by hand (no JA record needed); the service checks FWM staff and the worker. */
  @Post('fwm/workers')
  fwAddWorker(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? null : str(v, name, max));
    const optDate = (v: unknown, name: string) => (v == null || v === '' ? null : date(v, name));
    // Checked here, before the service runs: a malformed field is refused with nothing opened.
    const input = {
      companyId: str(b.companyId, 'companyId', 80),
      branchId: str(b.branchId, 'branchId', 80),
      staffNo: str(b.staffNo, 'staffNo', 40),
      name: str(b.name, 'name', 120),
      nationality: opt(b.nationality, 'nationality', 40),
      dob: date(b.dob, 'dob'),
      hiredOn: date(b.hiredOn, 'hiredOn'),
      phone: opt(b.phone, 'phone', 30),
      passportNo: opt(b.passportNo, 'passportNo', 30),
      passportIssuedOn: optDate(b.passportIssuedOn, 'passportIssuedOn'),
      passportExpiresOn: optDate(b.passportExpiresOn, 'passportExpiresOn'),
      permitNo: opt(b.permitNo, 'permitNo', 60),
      permitIssuedOn: optDate(b.permitIssuedOn, 'permitIssuedOn'),
      permitExpiresOn: optDate(b.permitExpiresOn, 'permitExpiresOn'),
      fomemaExpiresOn: optDate(b.fomemaExpiresOn, 'fomemaExpiresOn'),
      insuranceExpiresOn: optDate(b.insuranceExpiresOn, 'insuranceExpiresOn'),
      spikpaExpiresOn: optDate(b.spikpaExpiresOn, 'spikpaExpiresOn'),
    };
    return this.db.asUser(uid, (svc, u) => svc.addFwWorker(u, input));
  }

  @Post('people/:id/fwm-tasks')
  fwmTask(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = FWM_TASK_KINDS.find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown task kind');
    return this.db.asUser(uid, (svc, u) =>
      svc.createFwmTask(u, id, {
        kind,
        what: str(b.what, 'what', 300),
        place: b.place == null ? '' : str(b.place, 'place', 200),
        dueOn: date(b.dueOn, 'dueOn'),
      }),
    );
  }

  // ----- Recruitment cost: host pays FWM, FWM pays the owner back (Fauzan, 3 Nov 2026) -----
  @Get('fwm/cost')
  fwCostBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwCostBoard(u));
  }

  @Get('fwm/cost/docs/:ref')
  fwCostDocs(@UserId() uid: string, @Param('ref') ref: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwCostDocs(u, ref.slice(0, 160)));
  }

  @Post('people/:id/fw-placements')
  fwPlacement(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      hostCompanyId: str(b.hostCompanyId, 'hostCompanyId', 80),
      hostBranchId: b.hostBranchId == null || b.hostBranchId === '' ? null : str(b.hostBranchId, 'hostBranchId', 80),
      from: date(b.from, 'from'),
      note: b.note == null ? '' : str(b.note, 'note', 300),
      salaryPaidBy:
        b.salaryPaidBy == null || b.salaryPaidBy === ''
          ? null
          : b.salaryPaidBy === 'company'
            ? ('company' as const)
            : b.salaryPaidBy === 'branch'
              ? ('branch' as const)
              : bad('salaryPaidBy must be company or branch'),
    };
    return this.db.asUser(uid, (svc, u) => svc.recordFwPlacement(u, id.slice(0, 120), input, b.proof == null ? [] : proofList(b.proof)));
  }

  @Post('fw-placements/:id/end')
  fwPlacementEnd(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { to: date(b.to, 'to'), note: str(b.note, 'note', 300) };
    return this.db.asUser(uid, (svc, u) => svc.endFwPlacement(u, id.slice(0, 160), input));
  }

  @Post('fwm/cost/legal-notes')
  fwCostLegalNote(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = { note: str(b.note, 'note', 2000) };
    return this.db.asUser(uid, (svc, u) => svc.addFwCostLegalNote(u, input));
  }

  @Post('fwm/cost/rates')
  fwCostRate(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (b.kind !== 'charge' && b.kind !== 'payback') throw new BadRequestException('kind must be charge or payback');
    if (typeof b.monthlyPerWorker !== 'number') throw new BadRequestException('monthlyPerWorker must be a number');
    if (typeof b.from !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.from))
      throw new BadRequestException('from must be a month like 2026-11');
    const input = {
      kind: b.kind as 'charge' | 'payback',
      monthlyPerWorker: b.monthlyPerWorker,
      from: b.from,
      note: str(b.note, 'note', 300),
    };
    return this.db.asUser(uid, (svc, u) => svc.setFwCostRate(u, input));
  }

  @Post('fwm/cost/months/:month/draft')
  fwCostDraft(@UserId() uid: string, @Param('month') month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('month must be like 2026-11');
    return this.db.asUser(uid, (svc, u) => svc.draftFwCostMonth(u, month));
  }

  @Post('fwm/cost/months/:month/decide')
  fwCostDecide(@UserId() uid: string, @Param('month') month: string, @Body() b: Record<string, unknown>) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('month must be like 2026-11');
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    if (b.chargeIds != null && (!Array.isArray(b.chargeIds) || b.chargeIds.length > 500 || b.chargeIds.some((x) => typeof x !== 'string')))
      throw new BadRequestException('chargeIds must be a list of ids');
    const input = {
      month,
      approve: b.approve,
      note: str(b.note, 'note', 300),
      chargeIds: (b.chargeIds as string[] | undefined) ?? undefined,
    };
    return this.db.asUser(uid, (svc, u) => svc.decideFwCostCharges(u, input));
  }

  @Post('fw-cost-charges/:id/book')
  fwCostBook(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.step !== 'billed' && b.step !== 'paid') throw new BadRequestException('step must be billed or paid');
    const input = { step: b.step as 'billed' | 'paid', ref: str(b.ref, 'ref', 60), on: date(b.on, 'on') };
    return this.db.asUser(uid, (svc, u) => svc.bookFwCostCharge(u, id.slice(0, 160), input, b.proof == null ? [] : proofList(b.proof)));
  }

  // ----- Nepali EPF and SOCSO recharge: the owner pays, the user company or branch repays (Fauzan, 5 Nov 2026) -----
  @Get('fwm/epf-socso')
  fwStatBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwStatBoard(u));
  }

  @Post('fwm/epf-socso/:action')
  fwStatAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!['draft', 'issue', 'repaid', 'received', 'cancel'].includes(action)) throw new BadRequestException('Unknown action');
    const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? undefined : str(v, name, max));
    const body: Record<string, unknown> = {
      ownerCompanyId: opt(b.ownerCompanyId, 'ownerCompanyId', 80),
      userCompanyId: opt(b.userCompanyId, 'userCompanyId', 80),
      userBranchId: opt(b.userBranchId, 'userBranchId', 80) ?? null,
      period: opt(b.period, 'period', 7),
      pairId: opt(b.pairId, 'pairId', 200),
      note: opt(b.note, 'note', 300),
      reason: opt(b.reason, 'reason', 200),
      bankRef: opt(b.bankRef, 'bankRef', 60),
      paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
      amount: b.amount == null ? undefined : typeof b.amount === 'number' ? b.amount : bad('amount must be a number'),
    };
    if (action === 'issue') {
      if (!Array.isArray(b.lines) || b.lines.length > 500) throw new BadRequestException('lines must be a list');
      body.lines = b.lines.map((l: unknown) => {
        const x = (l ?? {}) as Record<string, unknown>;
        const paid = (x.paid ?? {}) as Record<string, unknown>;
        const num = (v: unknown, name: string) => (typeof v === 'number' ? v : bad(`${name} must be a number`));
        return {
          personId: str(x.personId, 'personId', 120),
          wage: num(x.wage, 'wage'),
          paid: {
            epfEr: num(paid.epfEr, 'epfEr'),
            epfEe: num(paid.epfEe, 'epfEe'),
            socsoEr: num(paid.socsoEr, 'socsoEr'),
            socsoEe: num(paid.socsoEe, 'socsoEe'),
            lindungEe: num(paid.lindungEe, 'lindungEe'),
          },
          kwspRef: str(x.kwspRef, 'kwspRef', 60),
          perkesoRef: str(x.perkesoRef, 'perkesoRef', 60),
          note: x.note == null ? '' : str(x.note, 'note', 200),
        };
      });
    }
    return this.db.asUser(uid, (svc, u) => svc.fwStatAct(u, action, body));
  }

  // ----- Responsible recruitment and worker welfare (masterplan §240, Fauzan 3 Nov 2026) -----
  @Get('fwm/welfare')
  fwmWelfare(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwmWelfare(u));
  }

  @Post('people/:id/fw-checks')
  fwCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = FW_CHECK_KINDS.find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown check');
    if (b.concerns != null && !Array.isArray(b.concerns)) throw new BadRequestException('concerns must be a list');
    const concerns = ((b.concerns as unknown[] | undefined) ?? []).slice(0, 8).map((c) => {
      const k = FW_CONCERNS.find((x) => x === c);
      if (!k) throw new BadRequestException('unknown concern');
      return k;
    });
    if (b.paidAnything != null && typeof b.paidAnything !== 'boolean') throw new BadRequestException('paidAnything must be true or false');
    if (b.amount != null && typeof b.amount !== 'number') throw new BadRequestException('amount must be a number');
    if (b.heldBy != null && b.heldBy !== 'worker' && b.heldBy !== 'company')
      throw new BadRequestException('heldBy must be worker or company');
    const input = {
      kind,
      checkedOn: date(b.checkedOn, 'checkedOn'),
      agency: b.agency == null ? undefined : str(b.agency, 'agency', 120),
      paidAnything: b.paidAnything as boolean | undefined,
      amount: b.amount as number | undefined,
      paidTo: b.paidTo == null ? undefined : str(b.paidTo, 'paidTo', 120),
      heldBy: b.heldBy as 'worker' | 'company' | undefined,
      concerns,
      note: b.note == null ? '' : str(b.note, 'note', 500),
    };
    return this.db.asUser(uid, (svc, u) => svc.recordFwCheck(u, id.slice(0, 120), input, b.proof == null ? [] : proofList(b.proof)));
  }

  @Post('fw-checks/:id/close')
  fwCheckClose(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.repaid != null && typeof b.repaid !== 'number') throw new BadRequestException('repaid must be a number');
    if (b.custody != null && b.custody !== 'worker' && b.custody !== 'company')
      throw new BadRequestException('custody must be worker or company');
    const input = {
      note: str(b.note, 'note', 500),
      repaid: (b.repaid as number | undefined) ?? null,
      custody: (b.custody as 'worker' | 'company' | undefined) ?? null,
    };
    return this.db.asUser(uid, (svc, u) => svc.closeFwCheck(u, id.slice(0, 120), input, b.proof == null ? [] : proofList(b.proof)));
  }

  // ----- Foreign worker recruitment steps (Fauzan, 6 Nov 2026, IWAY answer 7) -----
  @Get('fwm/recruitment')
  fwmRecruitment(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwmRecruitment(u));
  }

  @Post('fwm/recruitment')
  openFwRecruitFile(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      companyId: str(b.companyId, 'companyId', 120),
      candidateName: str(b.candidateName, 'candidateName', 120),
      passportLast4: str(b.passportLast4, 'passportLast4', 20),
      country: str(b.country, 'country', 2),
      agency: str(b.agency, 'agency', 120),
      plannedTravelOn: b.plannedTravelOn == null || b.plannedTravelOn === '' ? null : date(b.plannedTravelOn, 'plannedTravelOn'),
    };
    return this.db.asUser(uid, (svc, u) => svc.openFwRecruitFile(u, input));
  }

  @Post('fwm/recruitment/:id/travel')
  setFwRecruitTravel(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      plannedTravelOn: date(b.plannedTravelOn, 'plannedTravelOn'),
      reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
    };
    return this.db.asUser(uid, (svc, u) => svc.setFwRecruitTravel(u, id.slice(0, 120), input));
  }

  @Post('fwm/recruitment/:id/steps/:step')
  recordFwRecruitStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('step') stepParam: string,
    @Body() b: Record<string, unknown>,
  ) {
    const step = FW_RECRUIT_STEPS.find((k) => k === stepParam);
    if (!step) throw new BadRequestException('unknown step');
    if (b.passed != null && typeof b.passed !== 'boolean') throw new BadRequestException('passed must be true or false');
    if (b.languages != null && !Array.isArray(b.languages)) throw new BadRequestException('languages must be a list');
    const languages = ((b.languages as unknown[] | undefined) ?? []).slice(0, 7).map((l) => {
      const k = FW_CONTRACT_LANGUAGES.find((x) => x === l);
      if (!k) throw new BadRequestException('unknown language');
      return k;
    });
    const input = {
      on: date(b.on, 'on'),
      licenceNo: b.licenceNo == null ? undefined : str(b.licenceNo, 'licenceNo', 60),
      licenceExpiresOn: b.licenceExpiresOn == null ? undefined : date(b.licenceExpiresOn, 'licenceExpiresOn'),
      reference: b.reference == null ? undefined : str(b.reference, 'reference', 80),
      interviewer: b.interviewer == null ? undefined : str(b.interviewer, 'interviewer', 120),
      passed: b.passed as boolean | undefined,
      dob: b.dob == null ? undefined : date(b.dob, 'dob'),
      languages,
      note: b.note == null ? '' : str(b.note, 'note', 500),
      reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.recordFwRecruitStep(u, id.slice(0, 120), step, input, b.proof == null ? [] : proofList(b.proof)),
    );
  }

  @Post('fwm/recruitment/:id/clear')
  clearFwRecruitFile(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { note: b.note == null ? '' : str(b.note, 'note', 300) };
    return this.db.asUser(uid, (svc, u) => svc.clearFwRecruitFile(u, id.slice(0, 120), input));
  }

  @Post('fwm/recruitment/:id/arrived')
  recordFwRecruitArrival(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { arrivedOn: date(b.arrivedOn, 'arrivedOn'), staffNo: str(b.staffNo, 'staffNo', 40) };
    return this.db.asUser(uid, (svc, u) => svc.recordFwRecruitArrival(u, id.slice(0, 120), input));
  }

  @Post('fwm/recruitment/:id/stop')
  stopFwRecruitFile(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { reason: str(b.reason, 'reason', 300) };
    return this.db.asUser(uid, (svc, u) => svc.stopFwRecruitFile(u, id.slice(0, 120), input));
  }

  // ----- Hostels and utility excess (Fauzan, 26 Oct 2026) -----
  @Get('hostels')
  hostelBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hostelBoard(u));
  }

  // Part P (Fitri package, 13-14 Nov 2026): foreign worker moves, hostel needs, inventory, checks, damage, repairs.
  @Get('fw-hostel')
  fwHostelBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwMoves.board(u));
  }

  @Get('fw-hostel/ja-differences')
  fwHostelJa(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fwMoves.jaDifferences(u));
  }

  @Post('fw-hostel/:action')
  fwHostelAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('body must be an object');
    return this.db.asUser(uid, (svc, u) => svc.fwMoves.act(u, action.slice(0, 40), b));
  }

  // Part P19-P39: short stays on the homestay houses (Asset Management, Finance, staff stay applicants).
  @Get('short-stays')
  shortStaysBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.shortStays.board(u));
  }

  @Post('short-stays/:action')
  shortStaysAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('body must be an object');
    return this.db.asUser(uid, (svc, u) => svc.shortStays.act(u, action.slice(0, 40), b));
  }

  // E8 (Fitri package, 14 Nov 2026): FWM keeps hostels and stays in Prima, with the check-out memo.
  @Post('hostels/:id/check-in')
  hostelCheckIn(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('body must be an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.hostelCheckIn(u, { hostelId: id.slice(0, 120), personId: str(b.personId, 'personId', 120), from: date(b.from, 'from') }),
    );
  }

  @Post('hostel-stays/:id/check-out')
  hostelCheckOut(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('body must be an object');
    const reason = (['REPATRIATED', 'MOVED_HOSTEL', 'TRANSFERRED', 'RESIGNED', 'ABSCONDED', 'OTHER'] as const).find((k) => k === b.reason);
    if (!reason) throw new BadRequestException('reason not known');
    if (typeof b.keysReturned !== 'boolean' || typeof b.utilitiesSettled !== 'boolean')
      throw new BadRequestException('keysReturned and utilitiesSettled must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.hostelCheckOut(u, {
        stayId: id.slice(0, 160),
        on: date(b.on, 'on'),
        reason,
        keysReturned: b.keysReturned as boolean,
        utilitiesSettled: b.utilitiesSettled as boolean,
        roomCondition: str(b.roomCondition, 'roomCondition', 500),
        belongings: str(b.belongings, 'belongings', 300),
        note: b.note == null ? '' : str(b.note, 'note', 500),
      }),
    );
  }

  @Post('hostel-bills')
  addHostelBill(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['RENT', 'ELECTRICITY', 'WATER', 'MAINTENANCE'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be RENT, ELECTRICITY, WATER or MAINTENANCE');
    if (typeof b.amount !== 'number') throw new BadRequestException('amount must be a number');
    if (typeof b.period !== 'string' || !/^\d{4}-\d{2}$/.test(b.period)) throw new BadRequestException('period must be like 2026-10');
    return this.db.asUser(uid, (svc, u) =>
      svc.addHostelBill(
        u,
        {
          hostelId: str(b.hostelId, 'hostelId', 120),
          kind,
          period: b.period as string,
          amount: b.amount as number,
          dueOn: date(b.dueOn, 'dueOn'),
        },
        proofList(b.proof),
      ),
    );
  }

  @Post('hostel-bills/:id/:step')
  hostelBillStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('step') step: string,
    @Body() b: { ok?: unknown; note?: unknown; proof?: unknown },
  ) {
    const note = b.note == null ? '' : str(b.note, 'note', 300);
    const ok = b.ok !== false;
    const billId = id.slice(0, 160);
    return this.db.asUser(uid, (svc, u) => {
      if (step === 'request') return svc.requestHostelPayment(u, billId, note);
      if (step === 'check') return svc.checkHostelBill(u, billId, ok, note);
      if (step === 'approve') return svc.approveHostelBill(u, billId, ok, note);
      if (step === 'slip') return svc.uploadHostelSlip(u, billId, note, proofList(b.proof));
      throw new BadRequestException('unknown step');
    });
  }

  @Post('utility-charges/:id/decide')
  decideUtility(@UserId() uid: string, @Param('id') id: string, @Body() b: { decision?: unknown; note?: unknown }) {
    const decision = (['NOTICE', 'DEDUCTION'] as const).find((d) => d === b.decision);
    if (!decision) throw new BadRequestException('decision must be NOTICE or DEDUCTION');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideUtilityCharge(u, id.slice(0, 200), decision, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('utility-charges/:id/ack')
  ackUtility(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.ackUtilityNotice(u, id.slice(0, 200)));
  }

  @Post('people/:id/utility-paper')
  utilityPaper(@UserId() uid: string, @Param('id') id: string, @Body() b: { what?: unknown; proof?: unknown }) {
    const what = (['clause', 'ack'] as const).find((w) => w === b.what);
    if (!what) throw new BadRequestException('what must be clause or ack');
    return this.db.asUser(uid, (svc, u) => svc.fileUtilityPaper(u, id.slice(0, 120), what, proofList(b.proof)));
  }

  // ----- Staff claims (Fauzan, 26 Oct 2026) -----
  // HR's MC panel names, as suggestions on the sick leave form (item 12, 3 Dec 2026).
  @Get('leave/mc-panel-names')
  mcPanelNames(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.mcPanelNames(u));
  }

  // The km Prima already knows for the person's own trip that day, to fill the claim form (item 12, 3 Dec 2026).
  @Get('claims/km')
  claimKmSuggestion(@UserId() uid: string, @Query('date') date?: string, @Query('vehicle') vehicle?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.claimKmSuggestion(u, { date: String(date ?? '').slice(0, 10), vehicle: String(vehicle ?? '').slice(0, 20) as never }),
    );
  }

  @Get('claims')
  staffClaims(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffClaims(u));
  }

  @Post('claims')
  submitClaim(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['MEDICAL', 'DENTAL', 'OPTICAL', 'CHECKUP', 'TRAVEL'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown claim kind');
    const t = b.travel as Record<string, unknown> | undefined;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const vehicle = (['CAR', 'MOTORCYCLE', 'COMPANY_CAR'] as const).find((v) => v === t?.vehicle);
    const travel =
      kind === 'TRAVEL' && t
        ? {
            destination: str(t.destination, 'travel.destination', 120),
            tripId: t.tripId == null ? null : str(t.tripId, 'tripId', 160),
            vehicle: vehicle ?? 'CAR',
            kmClaimed: n(t.kmClaimed),
            toll: n(t.toll),
            parking: n(t.parking),
            overnightNights: n(t.overnightNights),
            hotel: n(t.hotel),
            valet: t.valet === true,
          }
        : undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.submitStaffClaim(
        u,
        {
          kind,
          date: date(b.date, 'date'),
          amount: n(b.amount),
          note: b.note == null ? '' : str(b.note, 'note', 300),
          travel,
          forPersonId: b.forPersonId == null ? null : str(b.forPersonId, 'forPersonId', 120),
          walletIds: walletIds(b.walletIds),
          itPurchaseRef: b.itPurchaseRef == null ? null : str(b.itPurchaseRef, 'itPurchaseRef', 40),
        },
        proofList(b.proof),
      ),
    );
  }

  // Staff receipt wallet (Fauzan, 2 Nov 2026): keep receipts when they come, read automatically, claim now or later.
  @Get('claims/receipts')
  myReceipts(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myReceipts(u));
  }

  @Post('claims/receipts')
  async addReceipts(@UserId() uid: string, @Body() b: { proof?: unknown; reads?: unknown }) {
    // What the phone read (Fauzan, 2 Nov 2026: read on the phone) comes with each photo; the service cleans it and keeps
    // it as a suggestion the staff member confirms.
    if (b.reads != null && (!Array.isArray(b.reads) || b.reads.length > 3))
      throw new BadRequestException('reads must be a list of up to 3 items');
    await this.db.asUser(uid, (svc, u) => svc.addReceipts(u, proofList(b.proof), (b.reads as unknown[] | undefined) ?? []));
    return this.db.asUser(uid, (svc, u) => svc.myReceipts(u));
  }

  @Post('claims/receipts/:id/:action')
  receiptAction(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const act = (['confirm', 'remove'] as const).find((a) => a === action);
    if (!act) throw new BadRequestException('action must be confirm or remove');
    return this.db.asUser(uid, (svc, u) =>
      svc.receiptAction(u, id.slice(0, 160), act, {
        date: b.date == null ? undefined : date(b.date, 'date'),
        amount: typeof b.amount === 'number' ? b.amount : undefined,
        merchant: b.merchant == null ? undefined : str(b.merchant, 'merchant', 80),
        kind: typeof b.kind === 'string' ? (b.kind.slice(0, 20) as never) : undefined,
        why: b.why == null ? undefined : str(b.why, 'why', 200),
      }),
    );
  }

  @Post('claims/:id/head')
  headVerifyClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: { ok?: unknown; note?: unknown }) {
    if (typeof b.ok !== 'boolean') throw new BadRequestException('ok must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.headVerifyClaim(u, id.slice(0, 160), b.ok as boolean, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('claims/:id/decide')
  decideClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: { by?: unknown; ok?: unknown; note?: unknown }) {
    if (typeof b.ok !== 'boolean') throw new BadRequestException('ok must be true or false');
    const note = b.note == null ? '' : str(b.note, 'note', 300);
    return this.db.asUser(uid, (svc, u) =>
      b.by === 'finance'
        ? svc.financePayClaim(u, id.slice(0, 160), note)
        : b.by === 'cos'
          ? svc.cosDecideClaim(u, id.slice(0, 160), b.ok as boolean, note)
          : b.by === 'coo'
            ? svc.cooDecideClaim(u, id.slice(0, 160), b.ok as boolean, note)
            : svc.hrDecideClaim(u, id.slice(0, 160), b.ok as boolean, note),
    );
  }

  /** Flow gap 5 (Fauzan, 28 Nov 2026): send a claim back to fix, or withdraw your own before it is approved. */
  @Post('claims/:id/change')
  changeStaffClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: { action?: unknown; note?: unknown }) {
    if (b.action !== 'return' && b.action !== 'withdraw') throw new BadRequestException('action must be return or withdraw');
    const action = b.action;
    return this.db.asUser(uid, (svc, u) =>
      svc.changeStaffClaim(u, id.slice(0, 160), action, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('claims/trips')
  requestTrip(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.requestTrip(u, {
        date: date(b.date, 'date'),
        destination: str(b.destination ?? '', 'destination', 120),
        purpose: str(b.purpose ?? '', 'purpose', 300),
        forPersonId: b.forPersonId == null ? null : str(b.forPersonId, 'forPersonId', 120),
      }),
    );
  }

  // ---------- Signed-in computers (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK; module web-sessions-v1) ----------
  @Get('web-sessions')
  webSessions(@UserId() uid: string, @WebSessionId() sid: string | null) {
    return this.db.asUser(uid, (svc, u) => svc.webSessionsBoard(u, sid));
  }

  @Post('web-sessions/end-others')
  endMyOtherWebSessions(@UserId() uid: string, @WebSessionId() sid: string | null) {
    return this.db.asUser(uid, (svc, u) => svc.endMyOtherWebSessions(u, sid));
  }

  // ---------- Sign-in check (Fauzan, 1 Dec 2026; rule SIGNIN-CHECK; module sign-in-checks-v1) ----------
  @Get('sign-in-checks')
  signInChecks(@UserId() uid: string) {
    return this.db.asUser(uid, async (svc, u) => ({ ...(await svc.signInChecksBoard(u)), on: signInCheckSwitch() }));
  }

  @Post('sign-in-checks')
  setSignInCheck(@UserId() uid: string, @Body() b: { userId?: unknown; lockMinutes?: unknown; fresh?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setSignInCheck(u, {
        userId: str(b?.userId ?? '', 'userId', 120),
        lockMinutes: b?.lockMinutes == null || b.lockMinutes === '' ? null : Number(b.lockMinutes),
        fresh: b?.fresh == null || b.fresh === '' ? null : (str(b.fresh, 'fresh', 10) as 'daily' | 'weekly'),
        reason: str(b?.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('web-sessions/:id/end')
  endWebSession(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.endWebSession(u, id.slice(0, 64), b?.note == null ? '' : str(b.note, 'note', 300)));
  }

  // ---------- The last five gaps (Fauzan, 29 Nov 2026; module five-gaps-v1) ----------
  @Get('acting')
  actingBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.actingBoard(u));
  }

  @Post('acting')
  nameActing(@UserId() uid: string, @Body() b: { actingId?: unknown; from?: unknown; to?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.nameActing(u, {
        actingId: str(b?.actingId ?? '', 'actingId', 160),
        from: str(b?.from ?? '', 'from', 10),
        to: str(b?.to ?? '', 'to', 10),
        reason: str(b?.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('acting/:id/end')
  endActing(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.endActing(u, id.slice(0, 160), str(b?.note ?? '', 'note', 300)));
  }

  @Get('keys/:companyId')
  keysBoard(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.keysBoard(u, companyId.slice(0, 80)));
  }

  @Post('keys/:companyId')
  addKey(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: { siteId?: unknown; label?: unknown; copies?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addKey(u, companyId.slice(0, 80), {
        siteId: b?.siteId == null || b.siteId === '' ? null : str(b.siteId, 'siteId', 120),
        label: str(b?.label ?? '', 'label', 80),
        copies: Number(b?.copies ?? 1),
      }),
    );
  }

  @Post('keys/item/:id/:action')
  keyStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: { to?: unknown; personId?: unknown; note?: unknown },
  ) {
    if (!['hand_over', 'return', 'lost', 'found', 'retire'].includes(action)) throw new BadRequestException('Unknown key step');
    return this.db.asUser(uid, (svc, u) =>
      svc.keyStep(u, id.slice(0, 160), action as 'hand_over', {
        to: b?.to == null ? '' : str(b.to, 'to', 80),
        personId: b?.personId == null || b.personId === '' ? null : str(b.personId, 'personId', 120),
        note: b?.note == null ? '' : str(b.note, 'note', 300),
      }),
    );
  }

  @Get('lost-found/:companyId')
  lostBoard(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.lostBoard(u, companyId.slice(0, 80)));
  }

  @Post('lost-found/:companyId')
  logLostItem(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.logLostItem(
        u,
        companyId.slice(0, 80),
        {
          siteId: b?.siteId == null || b.siteId === '' ? null : str(b.siteId, 'siteId', 120),
          what: str(b?.what ?? '', 'what', 200),
          where: str(b?.where ?? '', 'where', 200),
          foundOn: str(b?.foundOn ?? '', 'foundOn', 10),
          foundBy: str(b?.foundBy ?? '', 'foundBy', 80),
          keptAt: str(b?.keptAt ?? '', 'keptAt', 120),
        },
        b?.proof == null ? [] : proofList(b.proof),
      ),
    );
  }

  @Post('lost-found/item/:id/close')
  closeLostItem(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const action = String(b?.action ?? '');
    if (!['returned', 'to_police', 'disposed'].includes(action)) throw new BadRequestException('Unknown close step');
    return this.db.asUser(uid, (svc, u) =>
      svc.closeLostItem(
        u,
        id.slice(0, 160),
        {
          action: action as 'returned',
          to: b?.to == null ? '' : str(b.to, 'to', 120),
          note: b?.note == null ? '' : str(b.note, 'note', 300),
        },
        b?.proof == null ? [] : proofList(b.proof),
      ),
    );
  }

  @Get('mandatory-leave')
  mandatoryLeaveBoard(@UserId() uid: string, @Query('year') year?: string) {
    return this.db.asUser(uid, (svc, u) => svc.mandatoryLeaveBoard(u, year ? String(year).slice(0, 4) : undefined));
  }

  @Post('mandatory-leave')
  setMandatoryLeave(@UserId() uid: string, @Body() b: { year?: unknown; days?: unknown; staff?: unknown; reason?: unknown }) {
    if (!Array.isArray(b?.staff) || b.staff.length > 200) throw new BadRequestException('staff must be a list of up to 200');
    const staff = (b.staff as { userId?: unknown; post?: unknown }[]).map((x) => ({
      userId: str(x?.userId ?? '', 'userId', 160),
      post: x?.post == null ? '' : str(x.post, 'post', 80),
    }));
    return this.db.asUser(uid, (svc, u) =>
      svc.setMandatoryLeave(u, {
        year: str(b?.year ?? '', 'year', 4),
        days: Number(b?.days),
        staff,
        reason: str(b?.reason ?? '', 'reason', 300),
      }),
    );
  }

  /** Flow gaps batch 4 (29 Nov 2026): withdraw a trip still waiting, or cancel an approved one, with the reason. */
  @Post('claims/trips/:id/call-off')
  callOffTrip(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.callOffTrip(u, id.slice(0, 160), str(b?.reason ?? '', 'reason', 300)));
  }

  @Post('claims/trips/:id/decide')
  decideTrip(@UserId() uid: string, @Param('id') id: string, @Body() b: { ok?: unknown; note?: unknown }) {
    if (typeof b.ok !== 'boolean') throw new BadRequestException('ok must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideTrip(u, id.slice(0, 160), b.ok as boolean, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('claim-rates')
  setClaimRate(@UserId() uid: string, @Body() b: { month?: unknown; vehicle?: unknown; perKm?: unknown }) {
    const vehicle = (['CAR', 'MOTORCYCLE', 'COMPANY_CAR'] as const).find((v) => v === b.vehicle);
    if (!vehicle) throw new BadRequestException('vehicle must be CAR, MOTORCYCLE or COMPANY_CAR');
    if (typeof b.perKm !== 'number') throw new BadRequestException('perKm must be a number');
    return this.db.asUser(uid, (svc, u) => svc.setClaimRate(u, str(b.month, 'month', 7), vehicle, b.perKm as number));
  }

  /** Sales forecast (idea 9, Fauzan 12 Dec 2026): expected new monthly value by company, targets and slipped deals. */
  @Get('sales-forecast')
  salesForecast(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.salesForecast(u));
  }

  @Post('sales-forecast/targets/:companyId')
  setSalesTarget(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (typeof b?.year !== 'number' || typeof b?.amount !== 'number') throw new BadRequestException('year and amount must be numbers');
    return this.db.asUser(uid, (svc, u) =>
      svc.setSalesTarget(u, companyId.slice(0, 40), { year: b.year as number, amount: b.amount as number }),
    );
  }

  @Post('sales-forecast/leads/:id/start')
  setLeadExpectedStart(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const month = b?.month == null || b.month === '' ? null : str(b.month, 'month', 7);
    return this.db.asUser(uid, (svc, u) => svc.setLeadExpectedStart(u, id.slice(0, 80), month));
  }

  // ----- Sales leads before quoting (V3 CRM) -----
  @Get('companies/:companyId/leads')
  salesLeads(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.salesLeads(u, companyId.slice(0, 40)));
  }

  @Post('companies/:companyId/leads')
  addSalesLead(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addSalesLead(u, companyId.slice(0, 40), {
        prospect: str(b.prospect ?? '', 'prospect', 160),
        sector: str(b.sector ?? 'OTHER', 'sector', 20) as never,
        source: str(b.source ?? '', 'source', 80),
        guardsEst: Number(b.guardsEst),
        estMonthly: b.estMonthly == null || b.estMonthly === '' ? null : Number(b.estMonthly),
        nextOn: b.nextOn ? date(b.nextOn, 'nextOn') : null,
        nextWhat: str(b.nextWhat ?? '', 'nextWhat', 120),
        branchId: b.branchId ? str(b.branchId, 'branchId', 80) : null,
      }),
    );
  }

  @Post('leads/:id/:action')
  salesLeadStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['research', 'survey', 'accept_risk', 'quotation', 'won', 'lost', 'dropped', 'note'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown lead step');
    const opt = (k: string, max: number) => (b[k] == null ? undefined : str(b[k], k, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.salesLeadStep(u, id.slice(0, 160), a, {
        ssmRegNo: opt('ssmRegNo', 40),
        ssmActive: b.ssmActive == null ? undefined : b.ssmActive === true,
        ssmCheckedOn: b.ssmCheckedOn == null ? undefined : date(b.ssmCheckedOn, 'ssmCheckedOn'),
        payment: (['good', 'slow', 'unknown'] as const).find((x) => x === b.payment),
        currentProvider: opt('currentProvider', 120),
        risks: opt('risks', 500),
        armed: b.armed === true,
        on: b.on == null ? undefined : date(b.on, 'on'),
        guardsNeeded: b.guardsNeeded == null ? undefined : Number(b.guardsNeeded),
        hoursPerDay: b.hoursPerDay === 8 ? 8 : 12,
        note: opt('note', 500),
        quotationId: opt('quotationId', 160),
        text: opt('text', 500),
        nextOn: b.nextOn === null ? null : b.nextOn == null || b.nextOn === '' ? undefined : date(b.nextOn, 'nextOn'),
        nextWhat: opt('nextWhat', 120),
      }),
    );
  }

  // ----- Statutory audit and legal matters (V9) -----
  @Get('corporate/audit-legal')
  corpAuditLegal(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.corpAuditLegal(u));
  }

  @Post('corporate/audits/:id/:action')
  corpAuditStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['planning', 'pbc_received', 'add_adjustment', 'agree_adjustment', 'signed'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown audit step');
    const opinion = (['unmodified', 'qualified', 'adverse', 'disclaimer'] as const).find((x) => x === b.opinion);
    return this.db.asUser(uid, (svc, u) =>
      svc.corpAuditStep(u, id.slice(0, 160), a, {
        on: b.on == null ? undefined : date(b.on, 'on'),
        index: b.index == null ? undefined : Number(b.index),
        desc: b.desc == null ? undefined : str(b.desc, 'desc', 200),
        amount: b.amount == null ? undefined : Number(b.amount),
        opinion,
        ref: b.ref == null ? undefined : str(b.ref, 'ref', 60),
      }),
    );
  }

  // P78: register a year's statutory audit (the company, or the owner as master administrator).
  @Post('corporate/:companyId/audits')
  addCorpAudit(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const pbc = Array.isArray(b.pbc)
      ? b.pbc
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 30)
          .map((x) => x.slice(0, 120))
      : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addCorpAudit(u, companyId.slice(0, 40), {
        fyEnd: date(b.fyEnd, 'fyEnd'),
        auditorFirm: str(b.auditorFirm ?? '', 'auditorFirm', 120),
        fee: b.fee == null || b.fee === '' ? null : Number(b.fee),
        pbc,
      }),
    );
  }

  @Post('corporate/:companyId/legal-matters')
  addLegalMatter(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addLegalMatter(u, companyId.slice(0, 40), {
        title: str(b.title ?? '', 'title', 160),
        kind: str(b.kind ?? 'OTHER', 'kind', 20) as never,
        counterparty: str(b.counterparty ?? '', 'counterparty', 120),
        side: b.side === 'claimant' ? 'claimant' : 'respondent',
        exposure: b.exposure == null || b.exposure === '' ? null : Number(b.exposure),
        lawyer: str(b.lawyer ?? '', 'lawyer', 120),
        nextOn: b.nextOn == null || b.nextOn === '' ? null : date(b.nextOn, 'nextOn'),
        nextWhat: str(b.nextWhat ?? '', 'nextWhat', 120),
      }),
    );
  }

  @Post('corporate/legal-matters/:id/:action')
  legalMatterStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['update', 'fee', 'close'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be update, fee or close');
    return this.db.asUser(uid, (svc, u) =>
      svc.legalMatterStep(u, id.slice(0, 160), a, {
        text: b.text == null ? undefined : str(b.text, 'text', 1000),
        nextOn: b.nextOn == null || b.nextOn === '' ? undefined : date(b.nextOn, 'nextOn'),
        nextWhat: b.nextWhat == null ? undefined : str(b.nextWhat, 'nextWhat', 120),
        amount: b.amount == null ? undefined : Number(b.amount),
        invoiceRef: b.invoiceRef == null ? undefined : str(b.invoiceRef, 'invoiceRef', 40),
        on: b.on == null ? undefined : date(b.on, 'on'),
      }),
    );
  }

  // ----- Business continuity -----
  @Get('continuity')
  bcmBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.bcmBoard(u));
  }

  @Post('continuity/systems/:id/copies/:copy/:kind')
  bcmRecord(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('copy') copy: string,
    @Param('kind') kind: string,
    @Body() b: Record<string, unknown>,
  ) {
    const k = (['backup', 'restore'] as const).find((x) => x === kind);
    if (!k) throw new BadRequestException('kind must be backup or restore');
    return this.db.asUser(uid, (svc, u) =>
      svc.bcmRecord(u, id.slice(0, 80), Number(copy) || 0, k, {
        on: b.on == null ? undefined : date(b.on, 'on'),
        ok: b.ok === true,
        hours: b.hours == null ? undefined : Number(b.hours),
        dataLossMinutes: b.dataLossMinutes == null ? undefined : Number(b.dataLossMinutes),
        note: b.note == null ? undefined : str(b.note, 'note', 300),
      }),
    );
  }

  // P78: list a system to protect (IT, or the owner as master administrator).
  @Post('continuity/systems')
  addBcmSystem(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const copies = Array.isArray(b.copies)
      ? b.copies.slice(0, 6).map((c) => {
          const x = (c ?? {}) as Record<string, unknown>;
          return { site: str(x.site ?? '', 'site', 20), where: str(x.where ?? '', 'where', 160), inMalaysia: x.inMalaysia === true };
        })
      : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addBcmSystem(u, {
        name: str(b.name ?? '', 'name', 120),
        impact: str(b.impact ?? '', 'impact', 300),
        rtoHours: Number(b.rtoHours),
        rpoHours: Number(b.rpoHours),
        copies,
      }),
    );
  }

  @Post('continuity/playbooks/:id/drills')
  bcmDrill(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.bcmDrill(u, id.slice(0, 40), {
        on: date(b.on, 'on'),
        findings: str(b.findings ?? '', 'findings', 1000),
        actionsOpen: Number(b.actionsOpen) || 0,
      }),
    );
  }

  // ----- PDPA rights: DPO register and data requests -----
  @Get('pdpa/rights')
  pdpaRights(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaRights(u));
  }

  @Post('pdpa/dpos/:companyId')
  recordPdpaDpo(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordPdpaDpo(u, companyId.slice(0, 40), {
        name: str(b.name ?? '', 'name', 100),
        email: str(b.email ?? '', 'email', 120),
        appointedOn: date(b.appointedOn, 'appointedOn'),
        notifiedOn: b.notifiedOn == null ? null : date(b.notifiedOn, 'notifiedOn'),
        notifyRef: b.notifyRef == null ? null : str(b.notifyRef, 'notifyRef', 60),
        published: b.published === true,
      }),
    );
  }

  @Post('pdpa/requests')
  addPdpaRequest(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addPdpaRequest(u, {
        companyId: str(b.companyId ?? '', 'companyId', 40),
        kind: str(b.kind ?? '', 'kind', 20) as never,
        subjectName: str(b.subjectName ?? '', 'subjectName', 100),
        subjectKind: str(b.subjectKind ?? 'other', 'subjectKind', 10) as never,
        detail: str(b.detail ?? '', 'detail', 500),
        receivedOn: date(b.receivedOn, 'receivedOn'),
      }),
    );
  }

  @Post('pdpa/requests/:id/:action')
  pdpaRequestStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['verify', 'done', 'refuse'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be verify, done or refuse');
    return this.db.asUser(uid, (svc, u) => svc.pdpaRequestStep(u, id.slice(0, 160), a, str(b.note ?? '', 'note', 300)));
  }

  // ----- Assurance: obligations, OSH, speak up, gifts (V15) -----
  @Get('grc')
  grcBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.grcBoard(u));
  }

  // P78: add an obligation a company must prove (the company, internal audit, or the owner).
  @Post('grc/companies/:companyId/obligations')
  addGrcObligation(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addGrcObligation(u, companyId.slice(0, 40), {
        stream: str(b.stream ?? '', 'stream', 30) as never,
        title: str(b.title ?? '', 'title', 160),
        basis: str(b.basis ?? '', 'basis', 200),
        everyMonths: Number(b.everyMonths),
      }),
    );
  }

  @Post('grc/obligations/:id/evidence')
  grcEvidence(@UserId() uid: string, @Param('id') id: string, @Body() b: { on?: unknown; ref?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.grcEvidence(u, id.slice(0, 160), date(b.on, 'on'), str(b.ref ?? '', 'ref', 120)));
  }

  @Post('grc/obligations/:id/check')
  grcCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: { ok?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.grcCheck(u, id.slice(0, 160), b.ok === true, str(b.note ?? '', 'note', 300)));
  }

  @Post('grc/sites/:siteId/osh')
  recordOshAssessment(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordOshAssessment(u, siteId.slice(0, 160), {
        assessedOn: date(b.assessedOn, 'assessedOn'),
        hazards: Number(b.hazards),
        highRisks: Number(b.highRisks),
        controlsRef: str(b.controlsRef ?? '', 'controlsRef', 120),
      }),
    );
  }

  @Post('grc/speak-up')
  submitWhistle(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const implicated = Array.isArray(b.implicatedUserIds) ? b.implicatedUserIds.filter((x) => typeof x === 'string').slice(0, 10) : [];
    const category =
      (['BRIBERY', 'FRAUD', 'SAFETY', 'HARASSMENT', 'MISCONDUCT', 'OTHER'] as const).find((x) => x === b.category) ?? 'OTHER';
    return this.db.asUser(uid, (svc, u) =>
      svc.submitWhistle(u, {
        anonymous: b.anonymous === true,
        companyId: b.companyId == null ? null : str(b.companyId, 'companyId', 40),
        category,
        summary: str(b.summary ?? '', 'summary', 3000),
        implicatedUserIds: implicated as string[],
      }),
    );
  }

  @Get('grc/speak-up/:code')
  whistleStatus(@UserId() uid: string, @Param('code') code: string) {
    return this.db.asUser(uid, (svc) => svc.whistleStatus(code.slice(0, 20)));
  }

  @Post('grc/reports/:id/:action')
  whistleStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { text?: unknown }) {
    const a = (['acknowledge', 'investigate', 'note', 'close'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be acknowledge, investigate, note or close');
    return this.db.asUser(uid, (svc, u) => svc.whistleStep(u, id.slice(0, 160), a, str(b.text ?? '', 'text', 1000)));
  }

  @Post('grc/speak-up/:code/reply')
  whistleReply(@UserId() uid: string, @Param('code') code: string, @Body() b: { text?: unknown; retaliation?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.whistleReply(u, code.slice(0, 20), str(b.text ?? '', 'text', 2000), b.retaliation === true));
  }

  @Post('grc/reports/:id/message')
  whistleMessage(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.whistleMessage(u, id.slice(0, 160), str(b.text ?? '', 'text', 1000)));
  }

  @Post('grc/reports/:id/review')
  whistleReview(@UserId() uid: string, @Param('id') id: string, @Body() b: { agree?: unknown; note?: unknown }) {
    if (typeof b.agree !== 'boolean') throw new BadRequestException('agree must be true or false');
    return this.db.asUser(uid, (svc, u) => svc.whistleReview(u, id.slice(0, 160), b.agree as boolean, str(b.note ?? '', 'note', 1000)));
  }

  @Post('grc/gifts')
  declareGift(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['CLIENT', 'SUPPLIER', 'PUBLIC_OFFICIAL', 'OTHER'] as const).find((x) => x === b.counterpartyKind) ?? 'OTHER';
    return this.db.asUser(uid, (svc, u) =>
      svc.declareGift(u, {
        companyId: b.companyId == null ? null : str(b.companyId, 'companyId', 40),
        direction: b.direction === 'given' ? 'given' : 'received',
        counterparty: str(b.counterparty ?? '', 'counterparty', 120),
        counterpartyKind: kind,
        description: str(b.description ?? '', 'description', 300),
        value: Number(b.value),
        on: date(b.on, 'on'),
        cash: b.cash === true,
      }),
    );
  }

  @Post('grc/gifts/:id/decide')
  decideGift(@UserId() uid: string, @Param('id') id: string, @Body() b: { outcome?: unknown; note?: unknown }) {
    const o = (['approved', 'return', 'donate', 'refused'] as const).find((x) => x === b.outcome);
    if (!o) throw new BadRequestException('outcome must be approved, return, donate or refused');
    return this.db.asUser(uid, (svc, u) => svc.decideGift(u, id.slice(0, 160), o, str(b.note ?? '', 'note', 300)));
  }

  // ----- Governance and authority (V7, V8, V12) -----
  @Get('governance')
  govBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.govBoard(u));
  }

  @Post('governance/:companyId/mandates')
  addGovMandate(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.powers) || b.powers.length > 20) throw new BadRequestException('powers must be a list');
    const powers = (b.powers as Record<string, unknown>[]).map((p) => ({
      area: str(p?.area ?? '', 'area', 20) as never,
      scope: p?.scope === 'act' ? ('act' as const) : ('monitor' as const),
      limit: p?.limit == null ? null : Number(p.limit),
    }));
    return this.db.asUser(uid, (svc, u) =>
      svc.addGovMandate(u, companyId.slice(0, 40), {
        kind: b.kind === 'BOARD_MANDATE' ? 'BOARD_MANDATE' : 'MANAGEMENT_AGREEMENT',
        ref: str(b.ref ?? '', 'ref', 60),
        title: str(b.title ?? '', 'title', 160),
        signedOn: date(b.signedOn, 'signedOn'),
        validFrom: date(b.validFrom, 'validFrom'),
        validTo: b.validTo == null ? null : date(b.validTo, 'validTo'),
        powers,
      }),
    );
  }

  @Post('governance/mandates/:id/:action')
  govMandateStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: { resolutionRef?: unknown; note?: unknown },
  ) {
    const a = (['confirm', 'verify', 'terminate'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be confirm, verify or terminate');
    return this.db.asUser(uid, (svc, u) =>
      svc.govMandateStep(u, id.slice(0, 160), a, {
        resolutionRef: b.resolutionRef == null ? undefined : str(b.resolutionRef, 'resolutionRef', 60),
        note: b.note == null ? undefined : str(b.note, 'note', 300),
      }),
    );
  }

  // ----- Procurement, warehouse and uniforms (V5) -----
  @Get('purchasing')
  purBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.purBoard(u));
  }

  // Fitri, 2 Dec 2026: the store items a New purchase for this company can pick (its own store, the Goodwill store for
  // those who may see it, and the Items register's item types); read-only.
  @Get('purchasing/:companyId/store-items')
  purStoreItems(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.purStoreItems(u, companyId.slice(0, 40)));
  }

  @Post('purchasing/:companyId/requests')
  raisePurRequest(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Body() b: { title?: unknown; category?: unknown; lines?: unknown; forOffice?: unknown },
  ) {
    if (!Array.isArray(b.lines) || b.lines.length > 30) throw new BadRequestException('lines must be a list of up to 30');
    const lines = (b.lines as Record<string, unknown>[]).map((l) => ({
      item: str(l?.item ?? '', 'item', 80),
      stockItemId: l?.stockItemId == null ? null : str(l.stockItemId, 'stockItemId', 160),
      qty: Number(l?.qty),
      unitPrice: Number(l?.unitPrice),
    }));
    // Every category the form offers (2 Dec 2026: Devices, Cleaning and IT were saved as Other).
    const category =
      (['UNIFORM', 'GUARD_EQUIPMENT', 'DEVICE', 'PATROL_DEVICE', 'CLEANING', 'SERVICES', 'IT', 'OTHER'] as const).find(
        (x) => x === b.category,
      ) ?? 'OTHER';
    return this.db.asUser(uid, (svc, u) =>
      svc.raisePurRequest(u, companyId.slice(0, 40), {
        title: str(b.title ?? '', 'title', 120),
        category,
        lines,
        forOffice: b.forOffice === true,
      }),
    );
  }

  @Post('purchasing/requests/:id/:action')
  purStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (
      [
        'quote',
        'online',
        'submit',
        'approve',
        'reject',
        'reopen',
        'order',
        'receive',
        'invoice',
        'post',
        'pay_online',
        'urgent_seen',
        'cancel',
        'return_open',
        'return_replaced',
        'return_credited',
      ] as const
    ).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown purchasing step');
    const opt = (k: string, max: number) => (b[k] == null ? undefined : str(b[k], k, max));
    if (b.qty != null && (!Array.isArray(b.qty) || b.qty.length > 30)) throw new BadRequestException('qty must be a list');
    if (b.lines != null && (!Array.isArray(b.lines) || b.lines.length > 30)) throw new BadRequestException('lines must be a list');
    const lines = Array.isArray(b.lines)
      ? b.lines.map((l: { item?: unknown; stockItemId?: unknown; qty?: unknown; unitPrice?: unknown }) => ({
          item: str(l?.item ?? '', 'item', 80),
          stockItemId: typeof l?.stockItemId === 'string' ? l.stockItemId.slice(0, 160) : null,
          qty: Number(l?.qty),
          unitPrice: Number(l?.unitPrice),
        }))
      : undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.purStep(u, id.slice(0, 160), a, {
        title: opt('title', 120),
        lines,
        supplierId: opt('supplierId', 160),
        amount: b.amount == null ? undefined : Number(b.amount),
        ref: opt('ref', 60),
        note: opt('note', 300),
        qty: Array.isArray(b.qty) ? b.qty.map(Number) : undefined,
        condition: Array.isArray(b.condition)
          ? b.condition.slice(0, 30).map((c: { damaged?: unknown; wrong?: unknown; note?: unknown }) => ({
              damaged: Number(c?.damaged ?? 0),
              wrong: Number(c?.wrong ?? 0),
              note: typeof c?.note === 'string' ? c.note.slice(0, 300) : '',
            }))
          : undefined,
        eInvoiceUuid: opt('eInvoiceUuid', 64),
        number: opt('number', 40),
        sqlRef: opt('sqlRef', 40),
        source: opt('source', 60),
        onlineReason: opt('onlineReason', 300),
        expectedOn: opt('expectedOn', 10),
        online: b.online == null ? undefined : Number(b.online),
        urgent: b.urgent === true,
        urgentReason: opt('urgentReason', 300),
        returnId: opt('returnId', 200),
        proof: b.proof == null ? undefined : proofList(b.proof),
      }),
    );
  }

  // D4 (23 Nov 2026): the Inventory Manager links a store item to a serial item type in the item register.
  @Post('purchasing/stock/:id/item-sku')
  purLinkItemSku(@UserId() uid: string, @Param('id') id: string, @Body() b: { skuId?: unknown; reason?: unknown }) {
    const skuId = typeof b?.skuId === 'string' && b.skuId ? b.skuId.slice(0, 160) : null;
    return this.db.asUser(uid, (svc, u) => svc.purLinkItemSku(u, id.slice(0, 160), skuId, str(b?.reason ?? '', 'reason', 300)));
  }

  // The Purchase Order as a PDF (23 Nov 2026); read-only.
  @Get('purchasing/requests/:id/po')
  purOrderPdf(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.purOrderPdf(u, id.slice(0, 160)));
  }

  @Post('purchasing/:companyId/suppliers')
  addPurSupplier(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const categories = Array.isArray(b.categories) ? (b.categories.filter((c) => typeof c === 'string').slice(0, 5) as never[]) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addPurSupplier(u, companyId.slice(0, 40), {
        name: str(b.name ?? '', 'name', 100),
        ssmNo: str(b.ssmNo ?? '', 'ssmNo', 30),
        categories,
        bankName: str(b.bankName ?? '', 'bankName', 60),
        bankAccount: str(b.bankAccount ?? '', 'bankAccount', 30),
        coiDeclared: b.coiDeclared === true,
        abcAck: b.abcAck === true,
      }),
    );
  }

  @Post('purchasing/suppliers/:id/:action')
  purSupplierStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: { note?: unknown; proof?: unknown },
  ) {
    const a = (['verify_bank', 'review', 'coi', 'abc', 'block', 'unblock'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be verify_bank, review, coi, abc, block or unblock');
    const proof = b.proof == null ? undefined : proofList(b.proof);
    return this.db.asUser(uid, (svc, u) => svc.purSupplierStep(u, id.slice(0, 160), a, str(b.note ?? '', 'note', 300), proof));
  }

  /** One item register for the whole group (Fauzan, 6 Nov 2026). The core checks every field, role and state. */
  @Get('items')
  itemBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.board(u));
  }

  /**
   * P98: an item list or stock report saved as PDF, read into rows and columns here (pdfjs-dist gives each piece of
   * text with its place) for the person to check on the Items screen. Only people who may add item types may send one;
   * nothing is saved, and the import afterwards goes through the Items screen's own actions.
   */
  @Post('items/import/read')
  async itemImportRead(@UserId() uid: string, @Body() b: { data?: unknown }) {
    const data = str(b.data ?? '', 'data', 3_000_000).replace(/^data:[^,]*,/, '');
    const allowed = await this.db.asUser(uid, (svc, u) => svc.items.mayAdd(u, 'type', null));
    if (!allowed) throw new ForbiddenException('Only store staff, managers and the owner import item lists.');
    if (!/^[A-Za-z0-9+/=\s]*$/.test(data)) throw new BadRequestException('data must be the PDF in base64');
    try {
      return await readItemReportPdf(new Uint8Array(Buffer.from(data, 'base64')));
    } catch (e) {
      if (e instanceof ItemPdfError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  @Get('items/label/:label')
  itemByLabel(@UserId() uid: string, @Param('label') label: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.resolve(u, label.slice(0, 80)));
  }

  /** A scanned sale paper (invoice, payment slip, signed letter), for the seller and the buyer only. */
  @Get('items/paper/:id')
  itemPaper(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.paperDocument(u, id.slice(0, 40)));
  }

  /** Shared post device: what is waiting for this guard, shown only after the face check passes. */
  @Post('items/device/pending')
  itemDevicePending(@UserId() uid: string, @Body() b: { staffNo?: unknown; face?: unknown }) {
    const staffNo = str(b.staffNo ?? '', 'staffNo', 30);
    return this.db.asUser(uid, (svc, u) => svc.items.devicePending(u, staffNo, face(b.face)));
  }

  @Post('items/act')
  itemAct(@UserId() uid: string, @Body() b: { requestId?: unknown; action?: unknown }) {
    if (!b.action || typeof b.action !== 'object' || Array.isArray(b.action)) throw new BadRequestException('action must be an object');
    const requestId = str(b.requestId ?? '', 'requestId', 80);
    return this.db.asUser(uid, (svc, u) => svc.items.act(u, requestId, b.action as ItemAction));
  }

  /**
   * P85: judge one scan before anything is saved (read only, apart from the unknown-label limiter). An item the user
   * may not see answers "not found", the same as an unknown label.
   */
  @Post('items/scan-check')
  itemScanCheck(@UserId() uid: string, @Body() b: { purpose?: unknown; contextId?: unknown; entry?: unknown }) {
    const purpose = str(b.purpose ?? '', 'purpose', 20) as ScanPurpose;
    const contextId = b.contextId == null || b.contextId === '' ? null : str(b.contextId, 'contextId', 80);
    if (!b.entry || typeof b.entry !== 'object' || Array.isArray(b.entry)) throw new BadRequestException('entry must be an object');
    return this.db.asUser(uid, (svc, u) => svc.items.scanCheck(u, purpose, contextId, b.entry));
  }

  /** P85: find an item by its scanned code. The code goes in the body, so it stays out of the URL and access logs. */
  @Post('items/resolve')
  itemResolve(@UserId() uid: string, @Body() b: { code?: unknown }) {
    const code = str(b.code ?? '', 'code', 80);
    return this.db.asUser(uid, (svc, u) => svc.items.resolve(u, code));
  }

  @Get('items/passport/:itemId')
  itemPassport(@UserId() uid: string, @Param('itemId') itemId: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.passport(u, itemId.slice(0, 80)));
  }

  /** The labels of one print run, to print on the chosen sheet. IDs, item type and size only. */
  @Get('items/labels/:batchId')
  itemLabels(@UserId() uid: string, @Param('batchId') batchId: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.labelBatch(u, batchId.slice(0, 80)));
  }

  @Get('items/site/:siteId')
  itemSiteBoard(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.siteBoard(u, siteId.slice(0, 80)));
  }

  @Get('items/counts/:id')
  itemCount(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.countDetail(u, id.slice(0, 80)));
  }

  /** Reports with "data as of" and scope; the CSV form is written to the audit trail. */
  @Get('items/reports/:kind')
  itemReport(@UserId() uid: string, @Param('kind') kind: string, @Query('partyId') partyId?: string, @Query('format') format?: string) {
    const k = ITEM_REPORT_KINDS.find((x) => x === kind);
    if (!k) throw new BadRequestException('Unknown report');
    const f = format === 'csv' ? 'csv' : 'json';
    return this.db.asUser(uid, (svc, u) => svc.items.report(u, k, partyId ? partyId.slice(0, 80) : null, f));
  }

  /** The export-only SQL outbox, export files, SQL book and reconciliation of one company (Finance, managers, leaders). */
  @Get('items/finance')
  itemFinance(@UserId() uid: string, @Query('partyId') partyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.finance(u, partyId ? partyId.slice(0, 80) : null));
  }

  /** One stored export file, exactly as generated (with its SHA-256). That company's Finance only; audited. */
  @Get('items/finance/batches/:id/files/:name')
  itemExportFile(@UserId() uid: string, @Param('id') id: string, @Param('name') name: string) {
    return this.db.asUser(uid, (svc, u) => svc.items.batchFile(u, id.slice(0, 80), name.slice(0, 120)));
  }

  @Post('purchasing/:companyId/issues')
  stockIssue(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.stockIssue(u, companyId.slice(0, 40), {
        itemId: str(b.itemId ?? '', 'itemId', 160),
        personId: str(b.personId ?? '', 'personId', 160),
        qty: Number(b.qty),
        serial: b.serial == null ? undefined : str(b.serial, 'serial', 60),
        slip: b.slip == null ? undefined : proofList(b.slip),
        omUserId: b.omUserId == null ? undefined : str(b.omUserId, 'omUserId', 160),
        patrolPersonId: b.patrolPersonId == null ? undefined : str(b.patrolPersonId, 'patrolPersonId', 160),
        course:
          b.course &&
          typeof b.course === 'object' &&
          ((b.course as { kind?: unknown }).kind === 'CSG' || (b.course as { kind?: unknown }).kind === 'TNG')
            ? { kind: (b.course as { kind: 'CSG' | 'TNG' }).kind, date: date((b.course as { date?: unknown }).date, 'course.date') }
            : null,
      }),
    );
  }

  // Uniform requests from government Operations Managers to the Goodwill store (Fauzan, 11 Nov 2026).
  @Get('purchasing/uniform-requests')
  uniformRequests(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.uniformRequests(u));
  }

  @Post('purchasing/uniform-requests')
  requestUniform(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const pays = b.guardPays && typeof b.guardPays === 'object' ? (b.guardPays as Record<string, unknown>) : null;
    return this.db.asUser(uid, (svc, u) =>
      svc.requestUniform(u, {
        staffNo: str(b.staffNo ?? '', 'staffNo', 40),
        stockItemId: str(b.stockItemId ?? '', 'stockItemId', 160),
        qty: Number(b.qty),
        reason: str(b.reason ?? '', 'reason', 300),
        guardPays: pays ? { receiptNo: str(pays.receiptNo ?? '', 'receiptNo', 60), amount: Number(pays.amount) } : null,
      }),
    );
  }

  @Post('purchasing/uniform-requests/:id/:action')
  decideUniformRequest(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['issue', 'refuse', 'cancel'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be issue, refuse or cancel');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideUniformRequest(u, id.slice(0, 160), {
        action: a,
        note: str(b.note ?? '', 'note', 300),
        patrolPersonId: b.patrolPersonId == null ? undefined : str(b.patrolPersonId, 'patrolPersonId', 160),
      }),
    );
  }

  // Goodwill prices: the Finance Director (or the CEO) may set them too (Fauzan, 23 Nov 2026).
  @Post('purchasing/goodwill-prices/:itemId')
  setGoodwillPrice(@UserId() uid: string, @Param('itemId') itemId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setGoodwillPrice(u, itemId.slice(0, 160), {
        charge: b.charge == null ? undefined : str(b.charge, 'charge', 10),
        rentalMonthly: b.rentalMonthly,
        salePrice: b.salePrice,
        ...(b.unitCost === undefined ? {} : { unitCost: b.unitCost }),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  // Selling at or below cost needs the Finance Director (Fauzan, 23 Nov 2026).
  @Post('purchasing/goodwill-prices/:itemId/decide')
  decideGoodwillSale(@UserId() uid: string, @Param('itemId') itemId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.decideGoodwillSale(u, itemId.slice(0, 160), { approve: b.approve === true, reason: str(b.reason ?? '', 'reason', 300) }),
    );
  }

  // Proof that a Goodwill item reached the guard, with each file checked against its recorded SHA-256 (Fauzan, 2 Nov 2026).
  @Get('purchasing/issues/:id/proof')
  deliveryProof(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.deliveryProof(u, id.slice(0, 160)));
  }

  // A Goodwill item's handover: the OM, then the patrolling officer, then the guard (Fauzan, 2 Nov 2026).
  @Post('purchasing/issues/:id/handover/:step')
  handoverStep(@UserId() uid: string, @Param('id') id: string, @Param('step') step: string, @Body() b: Record<string, unknown>) {
    const s = (['om', 'patrol', 'guard'] as const).find((x) => x === step);
    if (!s) throw new BadRequestException('step must be om, patrol or guard');
    if (typeof b.received !== 'boolean') throw new BadRequestException('received must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.handoverStep(u, id.slice(0, 160), s, {
        received: b.received as boolean,
        note: str(b.note ?? '', 'note', 300),
        slip: b.slip == null ? undefined : proofList(b.slip),
        photo: b.photo == null ? undefined : proofList(b.photo),
        signature: b.signature == null ? undefined : str(b.signature, 'signature', 210_000),
        place: placeOf(b.place),
      }),
    );
  }

  @Post('purchasing/issues/:id/return')
  stockReturn(@UserId() uid: string, @Param('id') id: string, @Body() b: { condition?: unknown; note?: unknown }) {
    const c = (['good', 'worn', 'damaged', 'lost'] as const).find((x) => x === b.condition);
    if (!c) throw new BadRequestException('condition must be good, worn, damaged or lost');
    return this.db.asUser(uid, (svc, u) => svc.stockReturn(u, id.slice(0, 160), c, str(b.note ?? '', 'note', 300)));
  }

  @Post('purchasing/issues/:id/confirm-loss')
  confirmStockLoss(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { ok?: unknown; note?: unknown; cause?: unknown; photo?: unknown },
  ) {
    if (typeof b.ok !== 'boolean') throw new BadRequestException('ok must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.confirmStockLoss(u, id.slice(0, 160), b.ok as boolean, str(b.note ?? '', 'note', 300), {
        cause: typeof b.cause === 'string' ? b.cause.slice(0, 20) : undefined,
        photo: b.photo == null ? undefined : proofList(b.photo),
      }),
    );
  }

  @Post('purchasing/stock/:id/count')
  stockCount(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.stockCount(u, id.slice(0, 160), Number(b.counted), witness(b.witness)));
  }

  // Items issued to me, to confirm in my own details (Fauzan, 27 Oct 2026).
  @Get('me/items')
  myItems(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myItems(u));
  }

  // Lapor hilang / dicuri / rosak (Merdeka IT policies Q12): the person reports an IT device they hold.
  @Post('me/it-devices/report')
  reportItDevice(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.reportItDevice(u, {
        assetId: str(b.assetId, 'assetId', 120),
        kind: str(b.kind, 'kind', 12) as 'lost' | 'stolen' | 'damaged' | 'not_working',
        detail: str(b.detail ?? '', 'detail', 1000),
        policeReportNo: b.policeReportNo == null ? undefined : str(b.policeReportNo, 'policeReportNo', 60),
        policePhoto: b.policePhoto == null ? [] : proofList(b.policePhoto),
        contactPhone: b.contactPhone == null ? undefined : str(b.contactPhone, 'contactPhone', 30),
      }),
    );
  }

  @Post('me/items/:id/:answer')
  confirmMyItem(@UserId() uid: string, @Param('id') id: string, @Param('answer') answer: string, @Body() b: { note?: unknown }) {
    if (answer !== 'received' && answer !== 'not_received') throw new BadRequestException('answer must be received or not_received');
    return this.db.asUser(uid, (svc, u) => svc.confirmMyItem(u, id.slice(0, 160), answer === 'received', str(b.note ?? '', 'note', 300)));
  }

  // ----- PWVSB credit and collateral (V8, V10) -----
  // PWVSB's agreement set (Fauzan, 2 Dec 2026): own wording now, the lawyer's version added in the app later.
  @Get('credit/agreements')
  creditAgreements(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.creditAgreementBoard(u));
  }

  @Post('credit/agreements')
  addLawyerAgreement(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addLawyerAgreement(u, {
        key: str(b.key, 'key', 30),
        text: str(b.text, 'text', 60_000),
        lawyer: str(b.lawyer, 'lawyer', 120),
        ref: str(b.ref, 'ref', 80),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Get('credit/loans/:id/papers/:key')
  creditAgreementPaper(@UserId() uid: string, @Param('id') id: string, @Param('key') key: string) {
    return this.db.asUser(uid, (svc, u) => svc.creditAgreementPaper(u, id.slice(0, 120), key.slice(0, 30) as never));
  }

  @Get('credit')
  creditBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.creditBoard(u));
  }

  @Post('credit/check')
  runCreditCheck(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.runCreditCheck(u));
  }

  @Post('credit/cases/:id/:action')
  creditDecide(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['reconciled', 'confirm', 'clear', 'suspend', 'resume'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be reconciled, confirm, clear, suspend or resume');
    return this.db.asUser(uid, (svc, u) => svc.creditDecide(u, id.slice(0, 160), a, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('credit/cases/:id/steps/:no')
  creditEnforcementStep(@UserId() uid: string, @Param('id') id: string, @Param('no') no: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.creditEnforcementStep(u, id.slice(0, 160), Number(no) || 0, str(b.note ?? '', 'note', 300)));
  }

  @Post('credit/loans/:id/repayments')
  creditRepayment(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { no?: unknown; amount?: unknown; bankRef?: unknown; paidOn?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.creditRepayment(
        u,
        id.slice(0, 160),
        Number(b.no) || 0,
        Number(b.amount),
        str(b.bankRef ?? '', 'bankRef', 60),
        date(b.paidOn, 'paidOn'),
      ),
    );
  }

  @Post('credit/loans/:id/stamped')
  creditStamped(@UserId() uid: string, @Param('id') id: string, @Body() b: { ref?: unknown; on?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.creditStamped(u, id.slice(0, 160), str(b.ref ?? '', 'ref', 60), date(b.on, 'on')));
  }

  @Post('credit/loans/:id/collateral')
  creditCorrectCollateral(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { kind?: unknown; agreementRef?: unknown; reason?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.creditCorrectCollateral(u, id.slice(0, 160), {
        kind: str(b.kind ?? '', 'kind', 30) as 'NONE',
        agreementRef: b.agreementRef == null ? null : str(b.agreementRef, 'agreementRef', 80),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  /** Masterplan §103: the Deputy Chief of Staff records the KPKT moneylending licence check for a loan. */
  @Post('credit/loans/:id/licence')
  creditCheckLenderLicence(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.creditCheckLenderLicence(u, id.slice(0, 160), {
        ref: str(b.ref ?? '', 'ref', 60),
        validTo: date(b.validTo, 'validTo'),
        note: str(b.note ?? '', 'note', 300),
      }),
    );
  }

  /** Audited correction of a stamp, charge lodgement or signing date already on the loan (credit officer, with a reason). */
  @Post('credit/loans/:id/correct')
  creditCorrectRecord(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const opt = (v: unknown, name: string) => (v == null || v === '' ? null : date(v, name));
    const reason = str(b.reason ?? '', 'reason', 300);
    const input =
      b.field === 'stamp'
        ? { field: 'stamp' as const, ref: b.ref == null ? null : str(b.ref, 'ref', 60), on: opt(b.on, 'on'), reason }
        : b.field === 'charge'
          ? {
              field: 'charge' as const,
              createdOn: date(b.createdOn, 'createdOn'),
              ssmRef: b.ssmRef == null ? null : str(b.ssmRef, 'ssmRef', 60),
              lodgedOn: opt(b.lodgedOn, 'lodgedOn'),
              reason,
            }
          : b.field === 'signedOn'
            ? { field: 'signedOn' as const, signedOn: opt(b.signedOn, 'signedOn'), reason }
            : null;
    if (!input) throw new BadRequestException('field must be stamp, charge or signedOn');
    return this.db.asUser(uid, (svc, u) => svc.creditCorrectRecord(u, id.slice(0, 160), input));
  }

  @Post('credit/loans/:id/charge')
  creditChargeLodged(@UserId() uid: string, @Param('id') id: string, @Body() b: { ssmRef?: unknown; lodgedOn?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.creditChargeLodged(u, id.slice(0, 160), str(b.ssmRef ?? '', 'ssmRef', 60), date(b.lodgedOn, 'lodgedOn')),
    );
  }

  @Post('credit/loans/:id/dispute/:action')
  creditDispute(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['raise', 'close'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be raise or close');
    return this.db.asUser(uid, (svc, u) => svc.creditDispute(u, id.slice(0, 160), a, str(b.note ?? '', 'note', 300)));
  }

  @Post('credit/:companyId/loans')
  addCreditLoan(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const kind = b.kind === 'PAID_ON_BEHALF' ? 'PAID_ON_BEHALF' : 'LOAN';
    const collateral = (['BENEFICIAL_INTEREST', 'ASSET_CHARGE', 'GUARANTEE', 'NONE'] as const).find((x) => x === b.collateral) ?? 'NONE';
    return this.db.asUser(uid, (svc, u) =>
      svc.addCreditLoan(u, companyId.slice(0, 40), {
        kind,
        purpose: str(b.purpose ?? '', 'purpose', 200),
        secured: b.secured === true,
        principal: Number(b.principal),
        ratePct: Number(b.ratePct),
        startOn: date(b.startOn, 'startOn'),
        signedOn: b.signedOn == null || b.signedOn === '' ? null : date(b.signedOn, 'signedOn'),
        termMonths: Number(b.termMonths),
        agreementRef: str(b.agreementRef ?? '', 'agreementRef', 80),
        templateId: str(b.templateId ?? '', 'templateId', 40),
        collateral,
        collateralRef: b.collateralRef == null ? null : str(b.collateralRef, 'collateralRef', 80),
        chargeCreatedOn: b.chargeCreatedOn == null ? null : date(b.chargeCreatedOn, 'chargeCreatedOn'),
      }),
    );
  }

  // ----- Renewals and compliance calendar (Central Admin 5C) -----
  @Get('renewals')
  renewalBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.renewalBoard(u));
  }

  @Post('renewals/:id/:action')
  renewalStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body()
    b: {
      index?: unknown;
      name?: unknown;
      ref?: unknown;
      amount?: unknown;
      on?: unknown;
      note?: unknown;
      newExpiresOn?: unknown;
      ok?: unknown;
    },
  ) {
    const a = (['open', 'paper', 'addPaper', 'sign', 'fee', 'submit', 'agency', 'return', 'renewed', 'confirm'] as const).find(
      (x) => x === action,
    );
    if (!a) throw new BadRequestException('unknown renewal step');
    const amount = b.amount == null || b.amount === '' ? null : Number(b.amount);
    if (amount !== null && !Number.isFinite(amount)) throw new BadRequestException('amount must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.renewalStep(u, id.slice(0, 160), a, {
        index: typeof b.index === 'number' ? b.index : undefined,
        name: b.name == null ? undefined : str(b.name, 'name', 120),
        ref: b.ref == null ? undefined : str(b.ref, 'ref', 120),
        amount,
        on: b.on == null ? undefined : date(b.on, 'on'),
        note: b.note == null ? undefined : str(b.note, 'note', 300),
        newExpiresOn: b.newExpiresOn == null ? undefined : date(b.newExpiresOn, 'newExpiresOn'),
        ok: typeof b.ok === 'boolean' ? b.ok : undefined,
      }),
    );
  }

  // ----- Company secretary (V9) -----
  @Get('corporate')
  corpBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.corpBoard(u));
  }

  // P78: Corporate Admin or the owner adds a filing (annual return, financial statements, other SSM lodgement).
  @Post('corporate/:companyId/filings')
  addCorpFiling(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addCorpFiling(u, companyId.slice(0, 40), {
        kind: str(b.kind, 'kind', 30) as CorpFilingKind,
        title: str(b.title ?? '', 'title', 160),
        dueOn: date(b.dueOn, 'dueOn'),
        basis: str(b.basis ?? '', 'basis', 200),
      }),
    );
  }

  @Post('corporate/filings/:id/:action')
  corpFilingStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: { ref?: unknown; on?: unknown },
  ) {
    const a = (['prepare', 'lodge', 'receipt'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be prepare, lodge or receipt');
    return this.db.asUser(uid, (svc, u) =>
      svc.corpFilingStep(u, id.slice(0, 160), a, {
        ref: b.ref == null ? '' : str(b.ref, 'ref', 60),
        on: b.on == null ? undefined : date(b.on, 'on'),
      }),
    );
  }

  // B7 (Fauzan, 23 Nov 2026): Corporate Admin opens a filing Prima does not open by itself.
  @Post('corporate/filings')
  openCorpFiling(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.openCorpFiling(u, {
        companyId: str(b?.companyId, 'companyId', 40),
        title: str(b?.title, 'title', 120),
        dueOn: date(b?.dueOn, 'dueOn'),
        basis: str(b?.basis, 'basis', 200),
      }),
    );
  }

  // D1 (Fauzan, 23 Nov 2026): the Deputy Chief of Staff names a Chief of Staff office executive to record filing steps.
  @Get('corporate/filing-exec')
  corpFilingExecChoices(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.corpFilingExecChoices(u));
  }

  @Post('corporate/filing-exec')
  setCorpFilingExec(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const userId = b?.userId == null || b.userId === '' ? null : str(b.userId, 'userId', 80);
    return this.db.asUser(uid, (svc, u) =>
      svc.setCorpFilingExec(u, { companyId: str(b?.companyId, 'companyId', 40), userId, reason: str(b?.reason, 'reason', 300) }),
    );
  }

  // Central Admin 5B company file: the service validates every field and enforces who may draft and who may check.
  @Get('corporate/files')
  companyFiles(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyFiles(u));
  }

  @Post('corporate/:companyId/file')
  saveCompanyFile(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the company file fields.');
    const keys = [
      'directors',
      'shareholders',
      'beneficialOwners',
      'constitution',
      'papers',
      'secretaryFirm',
      'secretaryLicence',
      'auditor',
      'incorporatedOn',
      'fyeMonth',
    ] as const;
    const input = Object.fromEntries(keys.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
    return this.db.asUser(uid, (svc, u) =>
      svc.saveCompanyFile(u, companyId.slice(0, 40), input as Parameters<typeof svc.saveCompanyFile>[2]),
    );
  }

  // P78: start the company file for a company with none yet; the service validates and checks who keeps the file.
  @Post('corporate/:companyId/file/start')
  startCompanyFile(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the company file fields.');
    const directors = Array.isArray(b.directors)
      ? b.directors.slice(0, 30).map((d: Record<string, unknown>) => ({
          name: str(d?.name ?? '', 'name', 120),
          appointedOn: str(d?.appointedOn ?? '', 'appointedOn', 10),
        }))
      : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.startCompanyFile(u, companyId.slice(0, 40), {
        regNo: b.regNo == null ? undefined : str(b.regNo, 'regNo', 40),
        incorporatedOn: str(b.incorporatedOn ?? '', 'incorporatedOn', 10),
        fyeMonth: Number(b.fyeMonth),
        secretaryFirm: str(b.secretaryFirm ?? '', 'secretaryFirm', 120),
        secretaryLicence: str(b.secretaryLicence ?? '', 'secretaryLicence', 40),
        auditor: str(b.auditor ?? '', 'auditor', 120),
        directors,
      }),
    );
  }

  @Post('corporate/:companyId/file/check')
  checkCompanyFile(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (typeof b?.ok !== 'boolean') throw new BadRequestException('Say whether the file matches SSM.');
    const mismatches = b.mismatches === undefined ? [] : b.mismatches;
    if (!Array.isArray(mismatches) || mismatches.some((m) => typeof m !== 'string'))
      throw new BadRequestException('List the differences as text.');
    return this.db.asUser(uid, (svc, u) =>
      svc.checkCompanyFile(u, companyId.slice(0, 40), {
        ok: b.ok as boolean,
        ssmRef: str(b.ssmRef ?? '', 'ssmRef', 80),
        mismatches: mismatches as string[],
        note: str(b.note ?? '', 'note', 500),
      }),
    );
  }

  // Central Admin 5D panel firms: Central Admin keeps audit and secretary firms, PWVSB legal keeps law firms.
  @Get('corporate/panel')
  panelBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.panelBoard(u));
  }

  @Post('corporate/panel')
  addPanelFirm(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['AUDIT', 'LAW', 'SECRETARY'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('Choose audit, law or secretary firm.');
    return this.db.asUser(uid, (svc, u) =>
      svc.addPanelFirm(u, {
        kind,
        name: str(b.name, 'name', 120),
        regNo: str(b.regNo, 'regNo', 40),
        contact: str(b.contact ?? '', 'contact', 120),
        feeBasis: str(b.feeBasis ?? '', 'feeBasis', 200),
        appointedOn: str(b.appointedOn, 'appointedOn', 10),
      }),
    );
  }

  @Post('corporate/panel/:id/:action')
  panelFirmStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (action !== 'review' && action !== 'remove') throw new BadRequestException('unknown action');
    return this.db.asUser(uid, (svc, u) => svc.panelFirmStep(u, id.slice(0, 80), action, str(b.note ?? '', 'note', 500)));
  }

  /** Masterplan §126: adviser budgets (keeper proposes, Finance Director agrees) and audit/secretary invoices. */
  @Post('corporate/panel/:id/money/:action')
  adviserMoneyStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['budget', 'agree', 'invoice', 'check', 'resubmit', 'accept', 'ap'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown action');
    const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? undefined : str(v, name, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.adviserMoneyStep(u, id.slice(0, 80), a, {
        year: opt(b.year, 'year', 4),
        amount: b.amount == null ? undefined : Number(b.amount),
        reason: opt(b.reason, 'reason', 300),
        note: opt(b.note, 'note', 300),
        no: opt(b.no, 'no', 40),
        on: b.on == null || b.on === '' ? undefined : date(b.on, 'on'),
        companyId: b.companyId == null || b.companyId === '' ? null : str(b.companyId, 'companyId', 40),
        forWhat: opt(b.forWhat, 'forWhat', 200),
        invoiceId: opt(b.invoiceId, 'invoiceId', 80),
        result: b.result === 'passed' || b.result === 'queried' ? b.result : undefined,
        evidenceRef: opt(b.evidenceRef, 'evidenceRef', 120),
        entityId: opt(b.entityId, 'entityId', 40),
        apRef: opt(b.apRef, 'apRef', 40),
        postedOn: b.postedOn == null || b.postedOn === '' ? undefined : date(b.postedOn, 'postedOn'),
      }),
    );
  }

  /** Masterplan §243: the emergency delegation and succession register. A register only; it grants nothing. */
  @Get('delegations')
  delegationBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.delegationBoard(u));
  }

  @Post('delegations/:companyId')
  addDelegation(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const kind = (['EMERGENCY', 'SUCCESSION', 'LEAVE_COVER'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('Choose emergency, succession or leave cover.');
    return this.db.asUser(uid, (svc, u) =>
      svc.addDelegation(u, companyId.slice(0, 40), {
        kind,
        post: str(b.post ?? '', 'post', 80),
        holderId: b.holderId == null || b.holderId === '' ? null : str(b.holderId, 'holderId', 80),
        holderName: str(b.holderName ?? '', 'holderName', 80),
        criticalRoleId: b.criticalRoleId == null || b.criticalRoleId === '' ? null : str(b.criticalRoleId, 'criticalRoleId', 120),
        delegateId: str(b.delegateId ?? '', 'delegateId', 80),
        scope: str(b.scope ?? '', 'scope', 300),
        from: date(b.from, 'from'),
        to: b.to == null || b.to === '' ? null : date(b.to, 'to'),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('delegations/item/:id/:action')
  delegationStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['approve', 'end', 'revoke', 'evidence', 'access', 'access-remove', 'transfer', 'handback'] as const).find(
      (x) => x === action,
    );
    if (!a) throw new BadRequestException('unknown action');
    const opt = (v: unknown, name: string, max: number) => (v == null ? undefined : str(v, name, max));
    const ck = b.competencyKind;
    return this.db.asUser(uid, (svc, u) =>
      svc.delegationStep(u, id.slice(0, 120), a, str(b.note ?? '', 'note', 300), {
        competencyKind: ck === 'hr_training' || ck === 'hr_appraisal' || ck === 'document' ? ck : undefined,
        competencyRef: opt(b.competencyRef, 'competencyRef', 120),
        boardRef: opt(b.boardRef, 'boardRef', 120),
        boardOn: b.boardOn == null || b.boardOn === '' ? undefined : date(b.boardOn, 'boardOn'),
        systems: opt(b.systems, 'systems', 300),
        until: b.until == null || b.until === '' ? undefined : date(b.until, 'until'),
        taskIds: Array.isArray(b.taskIds) ? b.taskIds.slice(0, 50).map((x) => str(x, 'taskIds', 80)) : undefined,
      }),
    );
  }

  /** Masterplan §125 legal hold: PWVSB legal or the Deputy Chief of Staff; group leaders read. */
  @Get('legal-holds')
  legalHoldBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.legalHoldBoard(u));
  }

  @Post('legal-holds/:matterId')
  placeLegalHold(@UserId() uid: string, @Param('matterId') matterId: string, @Body() b: Record<string, unknown>) {
    const tbl = (['evidence_docs', 'evidence_photos', 'cases', 'contracts', 'corp_profiles', 'people', 'insurance_claims'] as const).find(
      (t) => t === b.tbl,
    );
    if (!tbl) throw new BadRequestException('Choose what kind of record to hold.');
    return this.db.asUser(uid, (svc, u) =>
      svc.placeLegalHold(u, matterId.slice(0, 80), {
        tbl,
        refId: str(b.refId ?? '', 'refId', 120),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('legal-holds/item/:id/release')
  releaseLegalHold(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.releaseLegalHold(u, id.slice(0, 80), str(b.reason ?? '', 'reason', 300)));
  }

  /** Location holds (Fauzan, 1 Dec 2026; rule LOCATION-HOLD): keep one person's location readings for a date range. */
  @Get('location-holds/:personId')
  locationHolds(@UserId() uid: string, @Param('personId') personId: string) {
    return this.db.asUser(uid, (svc, u) => svc.locationHolds(u, personId.slice(0, 80)));
  }

  @Post('location-holds/:personId')
  placeLocationHold(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.placeLocationHold(u, {
        personId: personId.slice(0, 80),
        from: str(b.from ?? '', 'from', 10),
        to: str(b.to ?? '', 'to', 10),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('location-holds/item/:id/release')
  releaseLocationHold(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.releaseLocationHold(u, id.slice(0, 120), str(b.reason ?? '', 'reason', 300)));
  }

  /** Masterplan §243 critical-role inventory (Arisha main round 5). */
  @Post('critical-roles/:companyId')
  addCriticalRole(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addCriticalRole(u, companyId.slice(0, 40), {
        post: str(b.post ?? '', 'post', 80),
        holderId: b.holderId == null || b.holderId === '' ? null : str(b.holderId, 'holderId', 80),
        holderName: str(b.holderName ?? '', 'holderName', 80),
        whyCritical: str(b.whyCritical ?? '', 'whyCritical', 300),
        successors: successorsOf(b.successors),
      }),
    );
  }

  @Post('critical-roles/item/:id/:action')
  criticalRoleStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (action !== 'review' && action !== 'retire') throw new BadRequestException('unknown action');
    return this.db.asUser(uid, (svc, u) =>
      svc.criticalRoleStep(u, id.slice(0, 120), action, {
        note: str(b.note ?? '', 'note', 300),
        successors: b.successors == null ? undefined : successorsOf(b.successors),
      }),
    );
  }

  @Post('corporate/:companyId/changes')
  raiseCorpChange(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.raiseCorpChange(u, companyId.slice(0, 40), {
        kind: str(b.kind, 'kind', 30) as CorpChangeKind,
        title: str(b.title ?? '', 'title', 120),
        detail: str(b.detail ?? '', 'detail', 1000),
      }),
    );
  }

  @Post('corporate/changes/:id/decide')
  decideCorpChange(@UserId() uid: string, @Param('id') id: string, @Body() b: { decision?: unknown; note?: unknown; clauseRef?: unknown }) {
    const d = (['approve', 'reject'] as const).find((x) => x === b.decision);
    if (!d) throw new BadRequestException('decision must be approve or reject');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideCorpChange(
        u,
        id.slice(0, 160),
        d,
        b.note == null ? '' : str(b.note, 'note', 300),
        b.clauseRef == null ? '' : str(b.clauseRef, 'clauseRef', 120),
      ),
    );
  }

  @Post('corporate/changes/:id/board')
  recordCorpBoard(@UserId() uid: string, @Param('id') id: string, @Body() b: { resolutionRef?: unknown; effectiveOn?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordCorpBoard(u, id.slice(0, 160), str(b.resolutionRef ?? '', 'resolutionRef', 80), date(b.effectiveOn, 'effectiveOn')),
    );
  }

  // ----- Quality and compliance: ISO 9001 + PIKM register and competency matrix (Fauzan, 5 Nov 2026) -----
  @Get('quality/register')
  qualityRegister(@UserId() uid: string, @Query('companyId') companyId?: string, @Query('standard') standard?: string) {
    const std = QMS_STANDARD_CODES.find((c) => c === standard);
    return this.db.asUser(uid, (svc, u) => svc.quality.register(u, { companyId: companyId?.slice(0, 80), standard: std }));
  }

  /** The ISO pack (Fauzan, 2 Dec 2026): one company and period, every clause with the workflow records Prima finds. Read only. */
  @Get('quality/iso-pack')
  qualityIsoPack(
    @UserId() uid: string,
    @Query('companyId') companyId?: string,
    @Query('standard') standard?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const std = QMS_STANDARD_CODES.find((c) => c === standard);
    const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    return this.db.asUser(uid, (svc, u) =>
      svc.quality.isoPack(u, { companyId: companyId?.slice(0, 80), standard: std, from: day(from), to: day(to) }),
    );
  }

  @Get('quality/foundation')
  qualityFoundation(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.quality.foundation(u));
  }

  @Get('quality/matrix')
  qualityMatrix(@UserId() uid: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.quality.matrix(u, { companyId: companyId?.slice(0, 80) }));
  }

  @Get('quality/operations')
  qualityOps(@UserId() uid: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.qualityOps.board(u, { companyId: companyId?.slice(0, 80) }));
  }

  @Post('quality/:action')
  qualityAction(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!/^[a-zA-Z]{2,30}$/.test(action)) throw new BadRequestException('Unknown quality action');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(
      uid,
      (svc, u) =>
        (QUALITY_OPS_ACTIONS.includes(action) ? svc.qualityOps.act(u, action, b) : svc.quality.act(u, action, b)) as Promise<unknown>,
    );
  }

  // ----- Governance registers (Fauzan, 5 Nov 2026) -----
  @Get('registers')
  registerBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.registers.board(u));
  }

  @Post('registers/:action')
  registerAction(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!/^[a-zA-Z]{2,30}$/.test(action)) throw new BadRequestException('Unknown register action');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.registers.act(u, action, b));
  }

  // ----- Group website management (Fauzan, 27 Oct 2026) -----
  @Get('websites')
  websiteBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.websites.board(u));
  }

  /**
   * Website connectors (Fauzan, 31 Oct 2026): reads each switched-on, configured service, applies it to the register,
   * never sends mail or Teams notices. IT Head only; the read happens between two short database turns.
   */
  @Post('websites-sync')
  async websiteSync(@UserId() uid: string) {
    const board = await this.db.asUser(uid, (svc, u) => svc.websites.board(u));
    if (!board.allowed || !board.canSync) throw new ForbiddenException('Only IT runs the website connectors.');
    const on = Object.fromEntries(board.integrations.map((i) => [i.key, i.on])) as Record<
      (typeof board.integrations)[number]['key'],
      boolean
    >;
    const feed = await webConnectors.feed(
      on,
      board.domains.map((x) => x.domain.name),
    );
    const result = await this.db.asUser(uid, (svc, u) => svc.websites.syncFromFeed(u, feed));
    return { ...result, delivered: 0, deliveryAvailable: false, configured: webConnectorConfig(process.env) };
  }

  /** Flat website tables for the Power BI dashboard (group management and the IT Head, signed in). */
  @Get('websites-powerbi')
  websitePowerBi(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.websites.powerBiFeed(u));
  }

  @Post('websites/:action')
  websiteAction(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!/^[a-zA-Z]{2,30}$/.test(action)) throw new BadRequestException('Unknown website action');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.websites.act(u, action, b));
  }

  // ----- IT department (Fauzan, 27 Oct 2026) -----
  @Get('it')
  itBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.itBoard(u));
  }

  @Get('it/plan')
  itPlan(@UserId() uid: string, @Query('span') span = 'week', @Query('from') from?: string) {
    return this.db.asUser(uid, (svc, u) => svc.itPlan(u, span as 'week' | 'month' | 'year', from));
  }

  @Post('it/tickets')
  raiseItTicket(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.raiseItTicket(u, {
        category: str(b.category, 'category', 12) as ItTicketCategory,
        priority: str(b.priority, 'priority', 2) as ItTicketPriority,
        title: str(b.title ?? '', 'title', 120),
        detail: str(b.detail ?? '', 'detail', 1000),
        contactPhone: b.contactPhone == null ? null : str(b.contactPhone, 'contactPhone', 30),
        photos: b.photos == null ? [] : proofList(b.photos),
      }),
    );
  }

  @Post('it/tickets/:id/:action')
  itTicketStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['take', 'resolve'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be take or resolve');
    return this.db.asUser(uid, (svc, u) => svc.itTicketStep(u, id.slice(0, 120), a, b.note == null ? '' : str(b.note, 'note', 500)));
  }

  @Post('it/onboarding/:id/:key')
  setItOnboardingStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body() b: { done?: unknown; evidenceRef?: unknown; expectedVersion?: unknown },
  ) {
    if (!b || typeof b.done !== 'boolean') throw new BadRequestException('Choose record or reopen explicitly.');
    const done = b.done;
    return this.db.asUser(uid, (svc, u) =>
      svc.setItOnboardingStep(
        u,
        id.slice(0, 120),
        key.slice(0, 40),
        done,
        typeof b.evidenceRef === 'string' ? b.evidenceRef : '',
        typeof b.expectedVersion === 'number' ? b.expectedVersion : NaN,
      ),
    );
  }

  @Post('it/tenders/:id/:index')
  setItTenderItem(@UserId() uid: string, @Param('id') id: string, @Param('index') index: string, @Body() b: { done?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.setItTenderItem(u, id.slice(0, 120), Number(index) || 0, b.done === true));
  }

  @Post('it/assets/:id')
  setItAsset(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { status?: unknown; assignedTo?: unknown; note?: unknown; ewaste?: unknown },
  ) {
    const ew = b.ewaste && typeof b.ewaste === 'object' ? (b.ewaste as Record<string, unknown>) : null;
    return this.db.asUser(uid, (svc, u) =>
      svc.setItAsset(
        u,
        id.slice(0, 120),
        str(b.status, 'status', 20) as ItAsset['status'],
        b.assignedTo == null ? null : str(b.assignedTo, 'assignedTo', 80),
        b.note == null ? '' : str(b.note, 'note', 300),
        ew
          ? {
              contractor: typeof ew.contractor === 'string' ? ew.contractor.slice(0, 120) : '',
              noteRef: typeof ew.noteRef === 'string' ? ew.noteRef.slice(0, 80) : '',
            }
          : null,
      ),
    );
  }

  @Post('it/assets/:id/maintenance')
  itMaintenance(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; note?: unknown; cost?: unknown }) {
    const kind = (['service', 'repair'] as const).find((x) => x === b.kind);
    if (!kind) throw new BadRequestException('kind must be service or repair');
    const cost = b.cost === undefined ? 0 : b.cost;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > Number.MAX_SAFE_INTEGER / 100)
      throw new BadRequestException('cost must be a finite nonnegative number representable in cents');
    return this.db.asUser(uid, (svc, u) => svc.itMaintenance(u, id.slice(0, 120), kind, str(b.note ?? '', 'note', 300), cost));
  }

  @Post('it/purchases')
  raiseItPurchase(@UserId() uid: string, @Body() b: { ownerId?: unknown; reason?: unknown; items?: unknown }) {
    if (!Array.isArray(b.items)) throw new BadRequestException('items must be a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.raiseItPurchase(u, {
        ownerId: str(b.ownerId ?? 'pwvsb', 'ownerId', 40),
        reason: str(b.reason ?? '', 'reason', 300),
        items: (b.items as Record<string, unknown>[]).slice(0, 20).map((i) => ({
          kind: String(i.kind) as ItAssetKind,
          description: String(i.description ?? '').slice(0, 80),
          qty: Number(i.qty),
          unitPrice: Number(i.unitPrice),
        })),
      }),
    );
  }

  @Post('it/act/:action')
  itAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!/^[a-zA-Z]{2,30}$/.test(action)) throw new BadRequestException('Unknown IT action');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    if (b.proof != null) b.proof = proofList(b.proof);
    return this.db.asUser(uid, (svc, u) => svc.itAct(u, action, b));
  }

  @Post('it/purchases/:id/:action')
  itPurchaseStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['approve', 'reject', 'receive'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be approve, reject or receive');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    const note = b.note == null ? '' : str(b.note, 'note', 300).trim();
    if ((a === 'approve' || a === 'reject') && note.length < 3)
      throw new BadRequestException('Give a reason of at least 3 characters to approve or reject.');
    return this.db.asUser(uid, (svc, u) => svc.itPurchaseStep(u, id.slice(0, 120), a, { note }));
  }

  // ----- Branches (V11, V12, V12.1) -----
  @Get('branches')
  branchBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.branchBoard(u));
  }

  @Post('branch-settlements/:id/approve')
  approveBranchSettlement(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.approveBranchSettlement(u, id.slice(0, 120), b?.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  // Masterplan chapter 03 (Fauzan, 3 Nov 2026): branch lifecycle and month ledger.
  @Post('companies/:companyId/branches')
  addBranch(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const model = (['A', 'B', 'C'] as const).find((x) => x === b?.model);
    if (!model) throw new BadRequestException('model must be A, B or C');
    return this.db.asUser(uid, (svc, u) =>
      svc.addBranch(u, companyId.slice(0, 40), { name: str(b.name ?? '', 'name', 80), state: str(b.state ?? '', 'state', 40), model }),
    );
  }

  @Get('companies/:companyId/branch-leads')
  branchLeadClaims(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.branchLeadClaims(u, companyId.slice(0, 40)));
  }

  // JV branch staff, pay and purchases (Fauzan, 4 Nov 2026).
  @Get('branches/:id/jv')
  branchJv(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.branchJv(u, id.slice(0, 120)));
  }

  @Post('branches/:id/act')
  branchAct(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    const action = str(b.action ?? '', 'action', 30);
    if (Array.isArray(b.lines) && b.lines.length > 300) throw new BadRequestException('At most 300 lines');
    if (Array.isArray(b.cash13) && b.cash13.length > 13) throw new BadRequestException('At most 13 weeks');
    return this.db.asUser(uid, (svc, u) => svc.branchAct(u, id.slice(0, 120), action, b));
  }

  @Post('branch-settlements/:id/act')
  branchSettlementAct(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    const action = str(b.action ?? '', 'action', 30);
    return this.db.asUser(uid, (svc, u) => svc.branchSettlementAct(u, id.slice(0, 120), action, b));
  }

  @Post('branch-actions/:id/review')
  reviewBranchAction(@UserId() uid: string, @Param('id') id: string, @Body() b: { decision?: unknown; note?: unknown }) {
    const d = (['accepted', 'reversed'] as const).find((x) => x === b.decision);
    if (!d) throw new BadRequestException('decision must be accepted or reversed');
    return this.db.asUser(uid, (svc, u) => svc.reviewBranchAction(u, id.slice(0, 120), d, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('branches/:id/agreements')
  addBranchAgreement(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const model = (['A', 'B', 'C'] as const).find((x) => x === b.model);
    if (!model) throw new BadRequestException('model must be A, B or C');
    return this.db.asUser(uid, (svc, u) =>
      svc.addBranchAgreement(u, id.slice(0, 120), {
        effectiveFrom: date(b.effectiveFrom, 'effectiveFrom'),
        model,
        managerName: str(b.managerName ?? '', 'managerName', 80),
        managerKind: b.managerKind === 'partner_company' ? 'partner_company' : 'employee',
        pct: b.pct == null ? null : Number(b.pct),
        managerSalary: b.managerSalary == null ? null : Number(b.managerSalary),
        signedRef: str(b.signedRef ?? '', 'signedRef', 80),
      }),
    );
  }

  // ----- Contracts and site mobilisation (V6 amendment) -----
  @Get('contracts')
  contracts(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.contracts(u));
  }

  @Post('contracts/:id/items/:itemId')
  setMobItem(@UserId() uid: string, @Param('id') id: string, @Param('itemId') itemId: string, @Body() b: Record<string, unknown>) {
    const st = (['open', 'done', 'risk_accepted'] as const).find((x) => x === b.status);
    if (!st) throw new BadRequestException('status must be open, done or risk_accepted');
    return this.db.asUser(uid, (svc, u) =>
      svc.setMobItem(
        u,
        id.slice(0, 120),
        itemId.slice(0, 40),
        st,
        b.note == null ? '' : str(b.note, 'note', 300),
        b.acceptedUntil == null ? null : date(b.acceptedUntil, 'acceptedUntil'),
        proofList(b.proof),
      ),
    );
  }

  @Get('contracts/:id/proof')
  contractProof(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.contractProof(u, id.slice(0, 120)));
  }

  @Post('contracts/:id/items')
  addMobItem(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const ws = (['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8', 'W9', 'W10', 'W11'] as const).find((x) => x === b.workstream);
    const owner = (['company', 'operations', 'hr', 'finance', 'arms'] as const).find((x) => x === b.owner);
    if (!ws || !owner) throw new BadRequestException('workstream and owner are required');
    return this.db.asUser(uid, (svc, u) =>
      svc.addMobItem(u, id.slice(0, 120), {
        workstream: ws,
        owner,
        label: str(b.label, 'label', 160),
        dueOn: date(b.dueOn, 'dueOn'),
        critical: b.critical === true,
        round: b.round == null ? undefined : Number(b.round),
      }),
    );
  }

  @Post('contracts/:id/rounds/:round/certify')
  certifyContractRound(@UserId() uid: string, @Param('id') id: string, @Param('round') round: string, @Body() b: { note?: unknown }) {
    const r = Number(round);
    if (!Number.isInteger(r) || r < 2 || r > 99) throw new BadRequestException('round must be 2 or more');
    return this.db.asUser(uid, (svc, u) =>
      svc.certifyContractRound(u, id.slice(0, 120), r, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('contracts/:id/renew')
  renewContract(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.renewContract(u, id.slice(0, 120), {
        newEndOn: date(b.newEndOn, 'newEndOn'),
        signedRef: str(b.signedRef ?? '', 'signedRef', 80),
        proof: proofList(b.proof),
      }),
    );
  }

  /** Read the text of a signed contract or letter of award to help fill the form. Nothing is saved; the text is not kept. */
  @Post('contracts/read-paper')
  readContractPaper(@UserId() uid: string, @Body() b: { companyId?: unknown; clientAccountId?: unknown; text?: unknown }) {
    if (typeof b.text !== 'string' || b.text.length > 120_000) throw new BadRequestException('text');
    const text = b.text;
    const online = sharedContractReaderOnline() ?? undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.readContractPaper(
        u,
        {
          companyId: str(b.companyId, 'companyId', 120),
          clientAccountId: b.clientAccountId == null || b.clientAccountId === '' ? null : str(b.clientAccountId, 'clientAccountId', 120),
          text,
        },
        online,
      ),
    );
  }

  @Post('contracts/:id/client')
  linkContractClient(@UserId() uid: string, @Param('id') id: string, @Body() b: { accountId?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.linkContractClient(u, id.slice(0, 120), str(b.accountId, 'accountId', 120)));
  }

  // ----- CMS commissioning (masterplan §191): signed scope, contact test calls, operator and client acceptance -----
  @Post('contracts/:id/cms-service')
  setCmsService(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const sites = Array.isArray(b.sites) ? b.sites.slice(0, 50) : [];
    const services = Array.isArray(b.services) ? b.services.slice(0, 10) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.setCmsService(u, id.slice(0, 120), {
        sites: sites.map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { siteId: str(o.siteId, 'siteId', 120), from: str(o.from, 'from', 5), to: str(o.to, 'to', 5) };
        }),
        services: services.map((x) => str(x, 'service', 20)) as never,
        signedRef: str(b.signedRef, 'signedRef', 120),
        clientSignatory: str(b.clientSignatory, 'clientSignatory', 120),
        signedOn: date(b.signedOn, 'signedOn'),
      }),
    );
  }

  @Post('contracts/:id/cms-service/contacts/:index/verify')
  verifyCmsContact(@UserId() uid: string, @Param('id') id: string, @Param('index') index: string, @Body() b: Record<string, unknown>) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i > 200) throw new BadRequestException('index');
    if (typeof b.version !== 'number' || !Number.isInteger(b.version)) throw new BadRequestException('version');
    return this.db.asUser(uid, (svc, u) => svc.verifyCmsContact(u, id.slice(0, 120), i, b.version as number, str(b.note, 'note', 300)));
  }

  @Post('contracts/:id/cms-service/tests')
  recordCmsTest(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.version !== 'number' || !Number.isInteger(b.version)) throw new BadRequestException('version');
    const service = (['cctv', 'alarm', 'attendance', 'patrol'] as const).find((x) => x === b.service);
    if (!service) throw new BadRequestException('service');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordCmsTest(u, id.slice(0, 120), b.version as number, service, str(b.siteId, 'siteId', 120), str(b.note, 'note', 300)),
    );
  }

  @Post('contracts/:id/cms-service/accept/:who')
  acceptCmsService(@UserId() uid: string, @Param('id') id: string, @Param('who') who: string, @Body() b: Record<string, unknown>) {
    const w = (['operator', 'client'] as const).find((x) => x === who);
    if (!w) throw new BadRequestException('who must be operator or client');
    if (typeof b.version !== 'number' || !Number.isInteger(b.version)) throw new BadRequestException('version');
    const opt = (v: unknown, n: string) => (v == null ? undefined : str(v, n, 300));
    return this.db.asUser(uid, (svc, u) =>
      svc.acceptCmsService(u, id.slice(0, 120), w, b.version as number, {
        note: opt(b.note, 'note'),
        clientName: opt(b.clientName, 'clientName'),
        ref: opt(b.ref, 'ref'),
      }),
    );
  }

  @Get('cms/commissioning')
  cmsCommissioning(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsCommissioning(u));
  }

  @Post('contracts/:id/step/:action')
  contractStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = (['mobilise', 'certify', 'activate', 'suspend', 'resume', 'terminate'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    return this.db.asUser(uid, (svc, u) => svc.contractStep(u, id.slice(0, 120), a, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('contracts/:id/reviews/:day')
  contractReview(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('day') day: string,
    @Body() b: { note?: unknown; invoiceChecked?: unknown },
  ) {
    const d = ([1, 7, 14, 30] as const).find((x) => String(x) === day);
    if (!d) throw new BadRequestException('day must be 1, 7, 14 or 30');
    return this.db.asUser(uid, (svc, u) => svc.contractReview(u, id.slice(0, 120), d, str(b.note, 'note', 500), b.invoiceChecked === true));
  }

  @Post('contracts/:id/variations')
  addContractVariation(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const m = (['M1', 'M2', 'M3', 'FIXED'] as const).find((x) => x === b.billingMethod);
    if (!m) throw new BadRequestException('unknown billing method');
    const posts = Array.isArray(b.posts) ? (b.posts as Record<string, unknown>[]).slice(0, 50) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addContractVariation(u, id.slice(0, 120), {
        effectiveFrom: date(b.effectiveFrom, 'effectiveFrom'),
        billingMethod: m,
        posts: posts.map((p) => ({
          postId: null,
          label: String(p?.label ?? '').slice(0, 60),
          guards: Number(p?.guards),
          hoursPerDay: Number(p?.hoursPerDay),
          armed: p?.armed === true,
          rate: Number(p?.rate),
          contractedHours: p?.contractedHours == null ? undefined : Number(p.contractedHours),
          hoursByWeekday: Array.isArray(p?.hoursByWeekday) ? (p.hoursByWeekday as unknown[]).slice(0, 7).map(Number) : null,
          onlyDates: Array.isArray(p?.onlyDates) ? (p.onlyDates as unknown[]).slice(0, 400).map((x) => String(x).slice(0, 10)) : null,
        })),
        fixedFee: b.fixedFee == null ? null : Number(b.fixedFee),
        signedRef: str(b.signedRef ?? '', 'signedRef', 80),
        reason: str(b.reason ?? '', 'reason', 300),
        proof: proofList(b.proof),
        addSiteIds: Array.isArray(b.addSiteIds) ? (b.addSiteIds as unknown[]).slice(0, 20).map((x) => String(x).slice(0, 120)) : [],
        expansion: b.expansion === true,
      }),
    );
  }

  @Post('contracts/:id/site-posts')
  sitePostsFromContract(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.sitePostsFromContract(u, id, str(b.siteId, 'siteId', 120)));
  }

  @Post('contracts')
  addContract(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const m = (['M1', 'M2', 'M3', 'FIXED'] as const).find((x) => x === b.billingMethod);
    if (!m) throw new BadRequestException('unknown billing method');
    const sites = Array.isArray(b.siteIds) ? (b.siteIds as unknown[]).slice(0, 50).map((x) => String(x).slice(0, 120)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addContract(u, {
        companyId: str(b.companyId, 'companyId', 120),
        clientAccountId: b.clientAccountId == null || b.clientAccountId === '' ? null : str(b.clientAccountId, 'clientAccountId', 120),
        clientName: str(b.clientName ?? '', 'clientName', 120),
        siteIds: sites,
        startOn: date(b.startOn, 'startOn'),
        endOn: date(b.endOn, 'endOn'),
        billingMethod: m,
        rate: Number(b.rate ?? 0),
        fixedFee: b.fixedFee == null ? null : Number(b.fixedFee),
        contractedHours: b.contractedHours == null ? null : Number(b.contractedHours),
        signedRef: str(b.signedRef ?? '', 'signedRef', 80),
        paperKind: b.paperKind === 'loa' ? 'loa' : 'contract',
        poRef: b.poRef == null || b.poRef === '' ? null : str(b.poRef, 'poRef', 60),
        posts: Array.isArray(b.posts)
          ? (b.posts as Record<string, unknown>[]).slice(0, 50).map((p) => ({
              postId: p?.postId == null || p.postId === '' ? null : String(p.postId).slice(0, 120),
              label: String(p?.label ?? '').slice(0, 60),
              guards: Number(p?.guards),
              hoursPerDay: Number(p?.hoursPerDay),
              armed: p?.armed === true,
              rate: Number(p?.rate ?? 0),
              contractedHours: p?.contractedHours == null ? null : Number(p.contractedHours),
              hoursByWeekday: Array.isArray(p?.hoursByWeekday) ? (p.hoursByWeekday as unknown[]).slice(0, 7).map(Number) : null,
              onlyDates: Array.isArray(p?.onlyDates) ? (p.onlyDates as unknown[]).slice(0, 400).map((x) => String(x).slice(0, 10)) : null,
            }))
          : null,
        hoursPerDay: b.hoursPerDay == null ? null : Number(b.hoursPerDay),
        sla:
          b.sla && typeof b.sla === 'object'
            ? {
                replaceAbsentMinutes: Number((b.sla as Record<string, unknown>).replaceAbsentMinutes ?? 60),
                incidentReportHours: Number((b.sla as Record<string, unknown>).incidentReportHours ?? 24),
                monthlyReportByDay: Number((b.sla as Record<string, unknown>).monthlyReportByDay ?? 7),
              }
            : null,
        penalties: b.penalties == null ? null : str(b.penalties, 'penalties', 500),
        paymentDays: b.paymentDays == null || b.paymentDays === '' ? null : Number(b.paymentDays),
        noticeDays: b.noticeDays == null || b.noticeDays === '' ? null : Number(b.noticeDays),
        bond:
          b.bond && typeof b.bond === 'object'
            ? {
                amount: Number((b.bond as Record<string, unknown>).amount),
                ref: str((b.bond as Record<string, unknown>).ref ?? '', 'bond.ref', 80),
                expiresOn: date((b.bond as Record<string, unknown>).expiresOn, 'bond.expiresOn'),
              }
            : null,
        proof: proofList(b.proof),
        // Flow gap 3: the won tender or accepted quotation, and why the price is below it.
        from:
          b.from && typeof b.from === 'object' && ['tender', 'quotation'].includes(String((b.from as Record<string, unknown>).kind))
            ? {
                kind: String((b.from as Record<string, unknown>).kind) as 'tender' | 'quotation',
                id: str((b.from as Record<string, unknown>).id ?? '', 'from.id', 120),
              }
            : null,
        belowReason: b.belowReason == null || b.belowReason === '' ? null : str(b.belowReason, 'belowReason', 300),
      }),
    );
  }

  // Flow gap 3: the COO confirms a contract priced below the approved quotation or tender.
  @Post('contracts/:id/confirm-price')
  confirmContractPrice(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.confirmContractPrice(u, id.slice(0, 120), str(b?.note ?? '', 'note', 500)));
  }

  // ----- Finance monitor over SQL Account (Fauzan, 27 Oct 2026) -----
  @Get('finance')
  finBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.finBoard(u));
  }

  // ----- Finance Phase 2 (31 Oct 2026): payments, the month-end close, bank and payment packs -----
  // Prima approves and records; SQL Account keeps the books and the bank portal moves the money.
  @Get('finance/today')
  financeToday(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeToday(u));
  }

  // Advances, cards and petty cash that belong to the signed-in person (anyone, Finance or not), and overdue advances for HR.
  @Get('finance/cash/mine')
  finCashMine(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.cashMine(u));
  }

  // Daily cash held by the signed-in COO or CEO (Fauzan, 2 Nov 2026).
  @Get('finance/arrivalcash/:companyId')
  finArrivalCash(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.arrivalCashView(u, companyId));
  }
  @Get('finance/arrivalcash/:companyId/evidence/:docId')
  finArrivalCashEvidence(@UserId() uid: string, @Param('companyId') companyId: string, @Param('docId') docId: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.arrivalCashEvidence(u, companyId, docId));
  }

  @Get('finance/exceptionalcash/:companyId/evidence/:docId')
  finExceptionalCashEvidence(@UserId() uid: string, @Param('companyId') companyId: string, @Param('docId') docId: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.exceptionalCashEvidence(u, companyId, docId));
  }

  @Get('finance/exceptionalcash/:companyId')
  finExceptionalCash(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.exceptionalCashView(u, companyId));
  }

  @Get('finance/dailycash/mine')
  finDailyCashMine(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.dailyCashMine(u));
  }

  @Get('finance/cash/advances-overdue')
  finAdvancesOverdue(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.advancesForHr(u));
  }

  @Get('finance/desk')
  finDesk(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.finance.desk(u));
  }

  @Post('finance/:companyId/payments')
  finCreatePayment(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the payment as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.createPayment(u, companyId.slice(0, 120), b));
  }

  @Post('finance/:companyId/payments/:paymentId/:action')
  finPaymentStep(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('paymentId') paymentId: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['review', 'approve', 'return', 'resubmit', 'release', 'cancel', 'link'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be review, approve, return, resubmit, release, cancel or link');
    if (b != null && (typeof b !== 'object' || Array.isArray(b))) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.paymentStep(u, companyId.slice(0, 120), paymentId.slice(0, 160), a, b ?? {}));
  }

  // Group Finance settings (Fauzan, 1 Nov 2026): every Finance person reads them; the FD or the CEO sets them.
  @Get('finance/settings')
  finSettings(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.finance.settingsView(u));
  }

  @Post('finance/settings')
  finSetSettings(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the settings as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.setSettings(u, b));
  }

  // Finance gaps (Fauzan, 23 Nov 2026): the FD confirms the thresholds, sets budget limits, delegates to the Account Manager.
  @Post('finance/settings/confirm')
  finConfirmSettings(@UserId() uid: string, @Body() b: { comment?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.finance.confirmSettings(u, b ?? {}));
  }

  @Post('finance/budget-limit/:companyId')
  finBudgetLimit(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: { amount?: unknown; comment?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.finance.setBudgetLimit(u, companyId, b ?? {}));
  }

  @Post('finance/account-manager')
  finDelegateAm(@UserId() uid: string, @Body() b: { userId?: unknown; level?: unknown; companies?: unknown; comment?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.finance.delegateToAm(u, b ?? {}));
  }

  // Salary, claim, advance and loan payouts (Fauzan, 23 Nov 2026): one Finance person prepares, another records paid.
  @Get('finance/payouts/:companyId')
  finPayouts(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.financePayouts.view(u, companyId));
  }

  @Post('finance/payouts/prepare')
  finPayoutPrepare(@UserId() uid: string, @Body() b: { source?: unknown; sourceId?: unknown; bankId?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.financePayouts.prepare(u, b ?? {}));
  }

  @Post('finance/payouts/record')
  finPayoutRecord(
    @UserId() uid: string,
    @Body() b: { source?: unknown; sourceId?: unknown; bankRef?: unknown; paidOn?: unknown; pcbChecked?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) => svc.recordPayout(u, b ?? {}));
  }

  @Post('finance/payouts/:companyId/journal')
  finPayoutJournal(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Body() b: { payoutId?: unknown; action?: unknown; no?: unknown; comment?: unknown },
  ) {
    const action = b?.action === 'check' ? 'check' : b?.action === 'enter' ? 'enter' : null;
    if (!action || typeof b.payoutId !== 'string') throw new BadRequestException('Send the payout and enter or check');
    return this.db.asUser(uid, (svc, u) => svc.financePayouts.journal(u, companyId, b.payoutId as string, action, b));
  }

  // Finance KPIs (Fauzan, 1 Nov 2026): speed and quality; team leader, FD, CEO, COO, ACT Director and HR department.
  @Get('finance/kpi')
  finKpi(@UserId() uid: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeKpi.view(u, period));
  }

  // Payment requests (Fauzan, 1 Nov 2026): the company head creates, the department head approves, Finance checks the
  // calculation, the COO (or the FD for Finance) approves, then Finance pays it.
  @Get('finance/requests')
  finRequests(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeRequests.list(u));
  }

  // HR's payment request types: only the ACT Director turns them on or off, with a reason (Fauzan, 28 Nov 2026).
  @Post('finance/request-types')
  finSetRequestTypes(@UserId() uid: string, @Body() b: { on?: unknown; reason?: unknown }) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send on and reason');
    return this.db.asUser(uid, (svc, u) =>
      svc.financeRequests.setTypesSwitch(u, b.on, typeof b.reason === 'string' ? b.reason.slice(0, 500) : b.reason),
    );
  }

  // Who submits payment requests (Fauzan, 29 Nov 2026: "Company leader or the person needed"): the company head names them.
  @Post('finance/request-submitters/:companyId')
  finSetRequestSubmitter(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Body() b: { userId?: unknown; on?: unknown; reason?: unknown },
  ) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send userId, on and reason');
    return this.db.asUser(uid, (svc, u) =>
      svc.financeRequests.setSubmitter(u, companyId.slice(0, 120), {
        userId: b.userId,
        on: b.on,
        reason: typeof b.reason === 'string' ? b.reason.slice(0, 500) : b.reason,
      }),
    );
  }

  @Post('finance/requests/:companyId')
  finCreateRequest(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the request as an object');
    return this.db.asUser(uid, (svc, u) => svc.financeRequests.create(u, companyId.slice(0, 120), b));
  }

  @Post('finance/requests/:companyId/:requestId/:action')
  finRequestStep(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('requestId') requestId: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['head', 'od', 'verify', 'approve', 'return', 'resubmit', 'cancel'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be head, verify, approve, return, resubmit or cancel');
    if (b != null && (typeof b !== 'object' || Array.isArray(b))) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.financeRequests.step(u, companyId.slice(0, 120), requestId.slice(0, 160), a, b ?? {}));
  }

  // The COO approves payments for the departments he monitors (Fauzan, 1 Nov 2026); only approve or return.
  @Get('finance/coo')
  finCooDesk(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.finance.cooDesk(u));
  }

  @Post('finance/coo/:companyId/:paymentId/:action')
  finCooStep(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('paymentId') paymentId: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['approve', 'return'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be approve or return');
    if (b != null && (typeof b !== 'object' || Array.isArray(b))) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.cooStep(u, companyId.slice(0, 120), paymentId.slice(0, 160), a, b ?? {}));
  }

  // Finance monitoring F1-F3 (Fauzan, 11 Nov 2026): unbilled sites, profit per site against a target, the CEO's page.
  @Get('finance/unbilled')
  finUnbilled(@UserId() uid: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.unbilledSites(u, month));
  }

  @Post('finance/unbilled/clear')
  finClearUnbilled(
    @UserId() uid: string,
    @Body() b: { companyId: string; period: string; siteId: string; kind: FinSiteFlagKind; reason: string },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the flag to clear');
    return this.db.asUser(uid, (svc, u) => svc.clearUnbilledFlag(u, b));
  }

  @Get('finance/site-profit')
  finSiteProfit(@UserId() uid: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteProfit(u, month));
  }

  @Post('finance/site-profit/target')
  finSetSiteTarget(@UserId() uid: string, @Body() b: { companyId: string | null; pct: number | null; reason: string }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the target');
    return this.db.asUser(uid, (svc, u) => svc.setSiteTarget(u, b));
  }

  @Post('finance/site-profit/costs')
  finSetSiteCosts(@UserId() uid: string, @Body() b: { rates: Record<string, number | null>; reason: string }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the rates');
    return this.db.asUser(uid, (svc, u) => svc.setSiteCostRates(u, b));
  }

  // Site profit and loss and the OM roll-up (Fauzan, 27 Nov 2026). Entries and month close need module site-pnl-v1.
  @Get('site-pnl')
  sitePnl(@UserId() uid: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.sitePnl(u, month));
  }

  @Post('site-pnl/entry')
  addSitePnlEntry(
    @UserId() uid: string,
    @Body()
    b: {
      siteId: string;
      month: string;
      kind: SitePnlEntryKind;
      amount: number;
      ref: string;
      reason: string;
      reverses?: string | null;
      poRef?: string | null;
    },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the entry');
    return this.db.asUser(uid, (svc, u) => svc.addSitePnlEntry(u, b));
  }

  @Post('site-pnl/close')
  closeSitePnlMonth(
    @UserId() uid: string,
    @Body() b: { companyId: string; month: string; reason: string; reopen?: boolean; outstandingChecked?: boolean },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the company and month');
    if (b.reopen !== undefined && typeof b.reopen !== 'boolean') throw new BadRequestException('reopen must be true or false');
    if (b.outstandingChecked !== undefined && typeof b.outstandingChecked !== 'boolean')
      throw new BadRequestException('outstandingChecked must be true or false');
    return this.db.asUser(uid, (svc, u) => svc.closeSitePnlMonth(u, b));
  }

  // The FD or the CEO sets the site overhead rates (HQ administration, bad debt provision, financing) from a quarter.
  @Post('site-pnl/overhead-rates')
  setSiteOverheadRates(
    @UserId() uid: string,
    @Body()
    b: { rates: { hqAdminPct?: number | null; badDebtPct?: number | null; financingPct?: number | null }; from?: string; reason: string },
  ) {
    if (!b || typeof b !== 'object' || !b.rates || typeof b.rates !== 'object') throw new BadRequestException('Send the rates');
    if (b.from !== undefined && typeof b.from !== 'string') throw new BadRequestException('from must be a month (YYYY-MM)');
    return this.db.asUser(uid, (svc, u) => svc.setSiteOverheadRates(u, b));
  }

  // Cost-bloating controls (Fauzan, 28 Nov 2026: "Build all six"): the COO or head of the side clears a closed month's
  // cost flags with a reason; ACT records its check of a closed month (clear, or bloated with the amount).
  @Post('site-pnl/cost-clear')
  clearSiteCostFlags(@UserId() uid: string, @Body() b: { siteId: string; month: string; reason: string }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the clearing');
    return this.db.asUser(uid, (svc, u) => svc.clearSiteCostFlags(u, b));
  }

  @Post('site-pnl/spot-check')
  recordSpotCheck(
    @UserId() uid: string,
    @Body() b: { siteId: string; month: string; on: string; seen: number; expected: number; ref: string; reason: string },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the spot check');
    return this.db.asUser(uid, (svc, u) => svc.recordSpotCheck(u, b));
  }

  @Post('site-pnl/month-approve')
  model4bMonthApprove(@UserId() uid: string, @Body() b: { month: string; reason: string }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the month and the reason');
    return this.db.asUser(uid, (svc, u) => svc.model4bMonthApprove(u, b));
  }

  @Post('site-pnl/model-4b-hold')
  model4bHoldAct(@UserId() uid: string, @Body() b: { step: 'act_verified' | 'lift' | 'impose'; ref?: string; reason: string }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the step');
    return this.db.asUser(uid, (svc, u) => svc.model4bHoldAct(u, b));
  }

  @Post('site-pnl/act-check')
  recordActCostCheck(
    @UserId() uid: string,
    @Body() b: { siteId: string; month: string; result: 'clear' | 'bloated'; bloatedRm?: number; people?: string[]; reason: string },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the check');
    if (b.people !== undefined && !Array.isArray(b.people)) throw new BadRequestException('people must be a list');
    return this.db.asUser(uid, (svc, u) => svc.recordActCostCheck(u, b));
  }

  // Profit controls (Fauzan, 28 Nov 2026): contracts to reprice, renewals to price, fix-or-exit plans, the client's extra
  // work orders and private invoice collections. Each action checks its own person in the service.
  @Get('profit-controls')
  profitControls(@UserId() uid: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.profitControls(u, month));
  }

  @Post('profit-controls/act')
  profitControlAct(@UserId() uid: string, @Body() b: { action: string; input: Record<string, unknown> }) {
    if (!b || typeof b !== 'object' || typeof b.action !== 'string' || !b.input || typeof b.input !== 'object' || Array.isArray(b.input))
      throw new BadRequestException('Send the action and its input');
    return this.db.asUser(uid, (svc, u) => svc.profitControlAct(u, b.action, b.input));
  }

  @Post('site-pnl/team-mark')
  recordSiteTeamMark(
    @UserId() uid: string,
    @Body()
    b: {
      siteId: string;
      kind: 'credit' | 'kpi' | 'collection' | 'weights';
      month: string;
      reason: string;
      originators?: { id: string; weight: number }[];
      marketingDept?: boolean;
      parts?: Record<string, number | null>;
      patrolRef?: string;
      paid?: boolean;
      receiptRef?: string;
      people?: { id: string; role: 'om' | 'supervisor' | 'patrol'; weight: number }[];
    },
  ) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the check');
    if (b.originators !== undefined && !Array.isArray(b.originators)) throw new BadRequestException('originators must be a list');
    if (b.people !== undefined && !Array.isArray(b.people)) throw new BadRequestException('people must be a list');
    if (b.parts !== undefined && (typeof b.parts !== 'object' || b.parts === null))
      throw new BadRequestException('parts must be an object');
    return this.db.asUser(uid, (svc, u) => svc.recordSiteTeamMark(u, b as Parameters<typeof svc.recordSiteTeamMark>[1]));
  }

  @Get('finance/summary')
  finCeoSummary(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.ceoFinanceSummary(u));
  }

  // SQL Account posting link, Build 1 (Fauzan, 13 Nov 2026). Posting stays off unless SQL_POSTING_ENABLED=true and an
  // adapter is installed; the queue, codes and exceptions work without it.
  @Get('finance/sql-posting')
  finSqlPosting(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.view(u));
  }

  @Post('finance/sql-posting/switch')
  finSqlPostingSwitch(
    @UserId() uid: string,
    @Body() b: { companyId: string; on: boolean; docTypes: Record<string, boolean>; reason: string },
  ) {
    if (!b || typeof b !== 'object' || typeof b.companyId !== 'string') throw new BadRequestException('Send the company and the switches');
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.setSwitch(u, b.companyId, b));
  }

  @Post('finance/sql-posting/code')
  finSqlPostingCode(@UserId() uid: string, @Body() b: { companyId: string; action: string } & Record<string, unknown>) {
    if (!b || typeof b !== 'object' || typeof b.companyId !== 'string' || typeof b.action !== 'string')
      throw new BadRequestException('Send the company and the action');
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.codeAction(u, b.companyId, b.action, b));
  }

  @Post('finance/sql-posting/exception')
  finSqlPostingException(@UserId() uid: string, @Body() b: { id: string; action: string } & Record<string, unknown>) {
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || typeof b.action !== 'string')
      throw new BadRequestException('Send the exception and the action');
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.exceptionAction(u, b.id, b.action, b));
  }

  @Post('finance/sql-posting/paste')
  finSqlPostingPaste(@UserId() uid: string, @Body() b: { companyId: string; csv: string }) {
    if (!b || typeof b !== 'object' || typeof b.companyId !== 'string') throw new BadRequestException('Send the company and the listing');
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.pasteListing(u, b.companyId, b.csv));
  }

  // Upload file first (Fauzan, 1 Dec 2026): the waiting documents as a file for SQL Account's own import. Changes nothing.
  @Post('finance/sql-posting/file')
  finSqlPostingFile(@UserId() uid: string, @Body() b: { companyId: string; docType: string }) {
    if (!b || typeof b !== 'object' || typeof b.companyId !== 'string')
      throw new BadRequestException('Send the company and the document type');
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.uploadFile(u, b.companyId, b.docType));
  }

  @Post('finance/sql-posting/send')
  finSqlPostingSend(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.sendNow(u));
  }

  @Post('finance/sql-posting/check')
  finSqlPostingCheck(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeSqlPosting.checkNow(u));
  }

  // The Finance dashboard and each company's monthly pack (Fauzan, 2 Nov 2026).
  @Get('finance/dashboard')
  finDashboard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.dashboard(u));
  }

  // What waits for the person in each company and Checks section (staff-eye review, Fauzan 2 Nov 2026).
  @Get('finance/checks-todo')
  finChecksTodo(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.financeControls.checksTodo(u));
  }

  @Get('finance/:companyId/pack')
  finPack(@UserId() uid: string, @Param('companyId') companyId: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.financeControls.pack(u, companyId.slice(0, 120), typeof period === 'string' ? period.slice(0, 7) : undefined),
    );
  }

  // Part 2 (31 Oct 2026): payees, bank statements, ageing, SST, budget and forecast.
  @Get('finance/:companyId/controls')
  finControls(@UserId() uid: string, @Param('companyId') companyId: string, @Query('billPeriod') billPeriod?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.financeControls.view(u, companyId.slice(0, 120), typeof billPeriod === 'string' ? billPeriod.slice(0, 7) : undefined),
    );
  }

  @Post('finance/:companyId/controls/:area/:action')
  finControlAction(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('area') area: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (!/^[a-zA-Z]{2,20}$/.test(action)) throw new BadRequestException('Unknown action');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    const cid = companyId.slice(0, 120);
    return this.db.asUser(uid, (svc, u) => {
      const c = svc.financeControls;
      if (area === 'payees') return c.payeeAction(u, cid, action, b);
      if (area === 'statements') return c.statementAction(u, cid, action, b);
      if (area === 'ageing') return c.ageingAction(u, cid, action, b);
      if (area === 'figures') return c.figuresAction(u, cid, action, b);
      if (area === 'coa') return c.coaAction(u, cid, action, b);
      if (area === 'sql') return c.sqlAction(u, cid, action, b);
      if (area === 'sst') return c.sstAction(u, cid, action, b);
      if (area === 'plan') return c.planAction(u, cid, action, b);
      if (area === 'einvoice') return c.einvoiceAction(u, cid, action, b);
      if (area === 'ar') return c.arAction(u, cid, action, b);
      if (area === 'bankrec') return c.bankRecAction(u, cid, action, b);
      if (area === 'regular') return c.regularAction(u, cid, action, b);
      if (area === 'guarantees') return c.guaranteeAction(u, cid, action, b);
      if (area === 'tax') return c.taxAction(u, cid, action, b);
      if (area === 'mandates') return c.mandateAction(u, cid, action, b);
      if (area === 'advances') return c.advanceAction(u, cid, action, b);
      if (area === 'petty') return c.pettyAction(u, cid, action, b);
      if (area === 'cards') return c.cardAction(u, cid, action, b);
      if (area === 'billing') return c.billingAction(u, cid, action, b);
      if (area === 'govt') return c.govtAction(u, cid, action, b);
      if (area === 'moneyin') return c.moneyInAction(u, cid, action, b);
      if (area === 'stamp') return c.stampAction(u, cid, action, b);
      if (area === 'arrivalcash') return c.arrivalCashAction(u, cid, action, b);
      if (area === 'exceptionalcash') return c.exceptionalCashAction(u, cid, action, b);
      if (area === 'dailycash') return c.dailyCashAction(u, cid, action, b);
      if (area === 'intercompany') return c.icAction(u, cid, action, b);
      if (area === 'cash13') return c.cash13Action(u, cid, action, b);
      if (area === 'pack') return c.packAction(u, cid, action, b);
      if (area === 'hostel') return c.hostelAction(u, cid, action, b);
      if (area === 'deposits') return c.depositAction(u, cid, action, b);
      if (area === 'fd') return c.fdAction(u, cid, action, b);
      if (area === 'charges') return c.chargeAction(u, cid, action, b);
      if (area === 'wht') return c.whtAction(u, cid, action, b);
      if (area === 'schedules') return c.scheduleAction(u, cid, action, b);
      if (area === 'assets') return c.assetAction(u, cid, action, b);
      if (area === 'audit') return c.auditAction(u, cid, action, b);
      if (area === 'credit') return c.creditAction(u, cid, action, b);
      if (area === 'supstatements') return c.supplierStatementAction(u, cid, action, b);
      throw new BadRequestException(
        'area must be payees, statements, ageing, sst, plan, einvoice, ar, bankrec, regular, guarantees, tax, mandates, advances, petty, cards, billing, govt, moneyin, stamp, dailycash, intercompany, cash13, pack, hostel, deposits, fd, charges, wht, schedules, assets, audit, credit or supstatements',
      );
    });
  }

  @Post('finance/:companyId/close/:action')
  finCloseStep(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['evidence', 'explain', 'prepare', 'review', 'approve', 'return', 'reopen'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('action must be evidence, explain, prepare, review, approve, return or reopen');
    if (b != null && (typeof b !== 'object' || Array.isArray(b))) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.closeStep(u, companyId.slice(0, 120), a, b ?? {}));
  }

  // P78: a company bank account added to the books (team leader, FD or CEO), and books started for a new company (FD or CEO).
  @Post('finance/:companyId/banks')
  finAddBankAccount(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.addBankAccount(u, companyId.slice(0, 120), b));
  }

  @Post('finance/:companyId/books')
  finStartBooks(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.finance.startBooks(u, companyId.slice(0, 120), b));
  }

  // P78: a paper for the auditor or the tax agent added (declared before finance/:companyId/:pack/:itemId on purpose).
  @Post('finance/:companyId/papers/:pack')
  finAddPaper(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('pack') pack: string,
    @Body() b: { label?: unknown; dueOn?: unknown },
  ) {
    const p = (['audit', 'tax'] as const).find((x) => x === pack);
    if (!p) throw new BadRequestException('pack must be audit or tax');
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    return this.db.asUser(uid, (svc, u) => svc.addFinPaper(u, companyId.slice(0, 120), p, b));
  }

  @Post('finance/:companyId/:pack/:itemId')
  setFinPack(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('pack') pack: string,
    @Param('itemId') itemId: string,
    @Body() b: { status?: unknown; comment?: unknown },
  ) {
    const p = (['audit', 'tax', 'bank', 'payment', 'monthly'] as const).find((x) => x === pack);
    const st = (['todo', 'prepared', 'reviewed', 'sent'] as const).find((x) => x === b.status);
    if (!p || !st)
      throw new BadRequestException('pack must be audit, tax, bank, payment or monthly; status todo, prepared, reviewed or sent');
    const comment = typeof b.comment === 'string' ? b.comment.slice(0, 500) : undefined;
    return this.db.asUser(uid, (svc, u) => svc.setFinPack(u, companyId.slice(0, 120), p, itemId.slice(0, 80), st, comment));
  }

  // ----- Guard pay run: HR prepares, the COO approves, Finance pays (Fauzan, 5 Nov 2026) -----
  @Get('guard-pay')
  guardPayroll(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardPayroll(u));
  }

  // Shared patrol officers' pay split by each company's guards (rule OPS-SHARED-PAY, recheck M7).
  @Get('guard-pay/shared-officers')
  sharedOfficerPay(@UserId() uid: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) => svc.sharedOfficerPay(u, { period: period?.slice(0, 7) || null }));
  }

  // Finance records a share as the inter-company recharge from the split (item 11, Fauzan 3 Dec 2026).
  @Post('guard-pay/shared-officers/recharge')
  recordSharedOfficerRecharge(
    @UserId() uid: string,
    @Body() b: { period?: unknown; officerId?: unknown; companyId?: unknown; sqlRef?: unknown; note?: unknown },
  ) {
    const s = (v: unknown, n: number) => String(v ?? '').slice(0, n);
    return this.db.asUser(uid, (svc, u) =>
      svc.recordSharedOfficerRecharge(u, {
        period: s(b?.period, 7),
        officerId: s(b?.officerId, 80),
        companyId: s(b?.companyId, 80),
        sqlRef: s(b?.sqlRef, 60),
        note: s(b?.note, 300),
      }),
    );
  }

  // Wage advances (Fauzan, 6 Nov 2026): the OM sets, the OD or OGM approves, Finance pays.
  @Get('guard-pay/advances')
  guardAdvances(@UserId() uid: string, @Query('companyId') companyId?: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.guardAdvances(u, { companyId: companyId?.slice(0, 120) || null, period: period?.slice(0, 7) || null }),
    );
  }

  @Post('guard-pay/advances')
  setGuardAdvances(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setGuardAdvances(u, {
        companyId: str(b.companyId, 'companyId', 120),
        period: b.period == null ? undefined : str(b.period, 'period', 7),
        basis: str(b.basis, 'basis', 10),
        ref: str(b.ref, 'ref', 120),
        amount: Number(b.amount),
        payOn: b.payOn == null || b.payOn === '' ? undefined : date(b.payOn, 'payOn'),
        reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
      }),
    );
  }

  // Advance and loan scheme (Fauzan, 6 Nov 2026): HR records with the signed agreement, CoS then CEO approve, Finance pays out.
  @Get('guard-pay/loans')
  guardLoans(@UserId() uid: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardLoans(u, { companyId: companyId?.slice(0, 120) || null }));
  }

  @Post('guard-pay/loans')
  recordGuardLoan(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordGuardLoan(u, {
        companyId: str(b.companyId, 'companyId', 120),
        personId: str(b.personId, 'personId', 120),
        kind: str(b.kind, 'kind', 10),
        limit: Number(b.limit),
        amount: b.amount == null || b.amount === '' ? undefined : Number(b.amount),
        purpose: b.purpose == null ? '' : str(b.purpose, 'purpose', 200),
        months: Number(b.months),
        firstPeriod: b.firstPeriod == null || b.firstPeriod === '' ? undefined : str(b.firstPeriod, 'firstPeriod', 7),
        docRef: b.docRef == null ? '' : str(b.docRef, 'docRef', 80),
        signedOn: b.signedOn == null || b.signedOn === '' ? '' : date(b.signedOn, 'signedOn'),
      }),
    );
  }

  @Post('guard-pay/loans/:id/:action')
  guardLoanStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const lid = id.slice(0, 200);
    if (action === 'decide')
      return this.db.asUser(uid, (svc, u) =>
        svc.decideGuardLoan(u, lid, { decision: str(b.decision, 'decision', 10), note: b.note == null ? '' : str(b.note, 'note', 300) }),
      );
    if (action === 'payout')
      return this.db.asUser(uid, (svc, u) =>
        svc.payOutGuardLoan(u, lid, {
          bankRef: b.bankRef == null ? '' : str(b.bankRef, 'bankRef', 60),
          paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
        }),
      );
    if (action === 'cancel')
      return this.db.asUser(uid, (svc, u) => svc.cancelGuardLoan(u, lid, b.note == null ? '' : str(b.note, 'note', 300)));
    throw new BadRequestException('unknown loan action');
  }

  @Post('guard-pay/advances/approve')
  approveGuardAdvances(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, 500).map((x) => String(x).slice(0, 200)) : [];
    return this.db.asUser(uid, (svc, u) => svc.approveGuardAdvances(u, ids, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('guard-pay/advances/:id/pay')
  payGuardAdvance(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.payGuardAdvance(u, id.slice(0, 200), {
        bankRef: b.bankRef == null ? '' : str(b.bankRef, 'bankRef', 60),
        paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
      }),
    );
  }

  @Post('guard-pay/advances/:id')
  changeGuardAdvance(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.changeGuardAdvance(u, id.slice(0, 200), {
        action: b.action === 'cancel' ? 'cancel' : 'change',
        amount: b.amount == null ? undefined : Number(b.amount),
        payOn: b.payOn == null || b.payOn === '' ? undefined : date(b.payOn, 'payOn'),
        reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
      }),
    );
  }

  // HR records a guard's written consent to be paid into a relative's or friend's account (Fauzan, 6 Nov 2026).
  @Post('guard-pay/consent/:personId')
  recordPayConsent(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    const s = (k: string, n: number) => (b[k] == null ? undefined : str(b[k], k, n));
    return this.db.asUser(uid, (svc, u) =>
      svc.recordPayConsent(u, personId.slice(0, 120), {
        holder: s('holder', 10),
        holderName: s('holderName', 80),
        relationship: s('relationship', 40),
        docRef: s('docRef', 60),
        signedOn: s('signedOn', 10),
        kind: s('kind', 10),
        commissioner: s('commissioner', 80),
        stampRef: s('stampRef', 40),
        stampedOn: s('stampedOn', 10),
      }),
    );
  }

  // Group board pay settings: the Finance Director (or the CEO) sets them by month (Fauzan, 29 Nov 2026).
  @Get('staff-pay/board-pay')
  boardPayBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.boardPayBoard(u));
  }

  @Post('staff-pay/board-pay')
  setBoardPay(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (JSON.stringify(b ?? {}).length > 4000) throw new BadRequestException('too large');
    return this.db.asUser(uid, (svc, u) =>
      svc.setBoardPay(u, {
        effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7),
        settings: b.settings as Parameters<typeof svc.setBoardPay>[1]['settings'],
        reason: b.reason == null ? '' : str(b.reason, 'reason', 500),
      }),
    );
  }

  // Statutory rates and new contribution types: the CEO sets them by month (Fauzan, 6 Nov 2026).
  @Get('statutory')
  statutoryBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.statutoryBoard(u));
  }

  @Post('statutory')
  setStatutory(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (JSON.stringify(b ?? {}).length > 20000) throw new BadRequestException('too large');
    return this.db.asUser(uid, (svc, u) =>
      svc.setStatutory(u, {
        effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7),
        settings: b.settings as Parameters<typeof svc.setStatutory>[1]['settings'],
        reason: b.reason == null ? '' : str(b.reason, 'reason', 500),
      }),
    );
  }

  // The COO approves a stamped consent letter (Fauzan, 6 Nov 2026).
  @Get('guard-pay/consents')
  payConsentsWaiting(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.payConsentsWaiting(u));
  }

  @Post('guard-pay/consent/:personId/approve')
  approvePayConsent(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.approvePayConsent(u, personId.slice(0, 120), b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Get('guard-pay/mine')
  myGuardPayslips(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myGuardPayslips(u));
  }

  @Get('guard-pay/:id')
  guardPayRun(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardPayRun(u, id.slice(0, 120)));
  }

  @Post('guard-pay')
  prepareGuardPay(@UserId() uid: string, @Body() b: { companyId?: unknown; period?: unknown; holidays?: unknown }) {
    const holidays = b.holidays === undefined ? undefined : Array.isArray(b.holidays) ? b.holidays.slice(0, 11) : b.holidays;
    return this.db.asUser(uid, (svc, u) =>
      svc.prepareGuardPay(u, str(b.companyId, 'companyId', 120), str(b.period, 'period', 7), holidays),
    );
  }

  // Fauzan, 15 Nov 2026: a later run of the month pays the guards whose absence waited for the OD/OGM decision.
  @Post('guard-pay/:id/later')
  prepareGuardPayLater(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.prepareGuardPayLater(u, id.slice(0, 120)));
  }

  // B1 (Fauzan, 11 Nov 2026): the Company Manager names who prepares the company's guard pay run, with a reason.
  @Post('guard-pay/preparers/:companyId')
  setGuardPayPreparers(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: { userIds?: unknown; reason?: unknown }) {
    const userIds = Array.isArray(b.userIds) ? b.userIds.slice(0, 10).map((x) => String(x).slice(0, 120)) : [];
    return this.db.asUser(uid, (svc, u) => svc.setGuardPayPreparers(u, companyId.slice(0, 120), { userIds, reason: b.reason }));
  }

  @Post('guard-pay/:id/lines/:personId')
  setGuardPayLine(@UserId() uid: string, @Param('id') id: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    const pcb = b.pcb === undefined ? undefined : b.pcb === null ? null : Number(b.pcb);
    const extra = Array.isArray(b.extra)
      ? b.extra.slice(0, 6).map((a: Record<string, unknown>) => ({
          label: String(a?.label ?? '').slice(0, 80),
          amount: Number(a?.amount),
          uniformNo: a?.uniformNo == null ? undefined : Number(a.uniformNo),
          disciplineId: typeof a?.disciplineId === 'string' ? a.disciplineId.slice(0, 120) : undefined,
        }))
      : undefined;
    return this.db.asUser(uid, (svc, u) => svc.setGuardPayLine(u, id.slice(0, 120), personId.slice(0, 120), { pcb, extra }));
  }

  // Guard pay Add and Import (Fitri, 23 Nov 2026): many lines of a draft run, from a file read on the device or the Add
  // form; a dry run first, then all or none with a reason. The preparer only, as for one line (checked in the service).
  @Post('guard-pay/:id/import')
  importGuardPayLines(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 2001) : b.rows;
    return this.db.asUser(uid, (svc, u) =>
      svc.importGuardPayLines(u, id.slice(0, 120), {
        rows,
        note: b.note == null ? '' : str(b.note, 'note', 300),
        dryRun: b.dryRun === true,
        source: typeof b.source === 'string' ? b.source.slice(0, 120) : undefined,
      }),
    );
  }

  @Post('guard-pay/:id/files/:kind')
  guardPayExport(@UserId() uid: string, @Param('id') id: string, @Param('kind') kind: string, @Body() b: Record<string, unknown> = {}) {
    const k = (['bank', 'ewallet', 'cash', 'sql', 'epf', 'socso', 'pcb'] as const).find((x) => x === kind);
    if (!k) throw new BadRequestException('unknown file');
    return this.db.asUser(uid, (svc, u) => svc.guardPayExport(u, id.slice(0, 120), k, { jaPaidChecked: b?.jaPaidChecked === true }));
  }

  // Cash only when the COO or CEO gives it; the Director Office lists the guard (Fauzan, 6 Nov 2026).
  @Post('guard-pay/:id/cash/:personId/:action')
  guardPayCash(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('personId') personId: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['list', 'unlist', 'supersede', 'decide', 'handout', 'receipt'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown cash action');
    return this.db.asUser(uid, (svc, u) =>
      svc.guardPayCash(u, id.slice(0, 120), personId.slice(0, 120), a, {
        reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
        give: b.give === true,
        on: b.on == null || b.on === '' ? undefined : date(b.on, 'on'),
        proof: a === 'receipt' ? proofList(b.proof) : undefined,
        transactionSpecific: b.transactionSpecific === true,
        amount: typeof b.amount === 'number' ? b.amount : undefined,
        signedByPersonId: typeof b.signedByPersonId === 'string' ? b.signedByPersonId : undefined,
      }),
    );
  }

  @Post('guard-pay/:id/:action')
  guardPayStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['submit', 'approve', 'pay', 'return'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    return this.db.asUser(uid, (svc, u) =>
      svc.guardPayStep(u, id.slice(0, 120), a, {
        note: b.note == null ? '' : str(b.note, 'note', 500),
        bankRef: b.bankRef == null ? undefined : str(b.bankRef, 'bankRef', 60),
        paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
        pcbChecked: b.pcbChecked === true,
        jaPaidChecked: b.jaPaidChecked === true,
      }),
    );
  }

  // ----- Staff payroll (Fauzan, 27 Oct 2026) -----
  @Get('staff-pay')
  staffPayroll(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffPayroll(u));
  }

  // Zakat by salary deduction, chosen by the staff member (Fauzan, 2 Nov 2026). Before 'staff-pay/:id'.
  @Get('staff-pay/my-zakat')
  myZakat(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myZakat(u));
  }

  @Post('staff-pay/my-zakat')
  setMyZakat(@UserId() uid: string, @Body() b: { body?: unknown; percent?: unknown }) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the choice as an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.setMyZakat(u, { body: b.body == null ? null : str(b.body, 'body', 60), percent: b.percent }),
    );
  }

  // EPF and PERKESO contribution tables kept row by row (Fauzan, 2 Nov 2026). Before 'staff-pay/:id'.
  @Get('staff-pay/stat-tables')
  statTables(@UserId() uid: string, @Query('period') period?: string) {
    return this.db.asUser(uid, (svc, u) => svc.statTables(u, typeof period === 'string' ? period.slice(0, 7) : undefined));
  }

  @Post('staff-pay/stat-tables')
  loadStatTable(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the table as an object');
    if (typeof b.rows !== 'string' || b.rows.length > 200_000)
      throw new BadRequestException('Paste the rows as text (at most 200,000 characters)');
    return this.db.asUser(uid, (svc, u) =>
      svc.loadStatTable(u, {
        id: str(b.id, 'id', 10),
        from: str(b.from, 'from', 7),
        source: str(b.source, 'source', 300),
        doc: str(b.doc, 'doc', 160),
        rows: b.rows,
        above: b.above,
      }),
    );
  }

  @Post('staff-pay/stat-tables/check')
  checkStatTable(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.checkStatTable(u, {
        id: str(b.id, 'id', 10),
        version: str(b.version, 'version', 12),
        decision: str(b.decision, 'decision', 10),
        comment: str(b.comment, 'comment', 500),
      }),
    );
  }

  @Post('staff-pay/employer-nos/:companyId')
  setEmployerNos(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const v = (x: unknown, k: string) => (x == null || x === '' ? null : str(x, k, 30));
    return this.db.asUser(uid, (svc, u) =>
      svc.setEmployerNos(u, companyId.slice(0, 120), {
        epf: v(b.epf, 'epf'),
        socso: v(b.socso, 'socso'),
        lhdnE: v(b.lhdnE, 'lhdnE'),
        hrd: v(b.hrd, 'hrd'),
      }),
    );
  }

  // P128: contribution files from an uploaded salary sheet (PERKESO text file and converter, EPF list). Before 'staff-pay/:id'.
  @Get('staff-pay/contribution-files')
  contributionFiles(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.contributionFiles(u));
  }

  @Post('staff-pay/contribution-files')
  saveContributionFile(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the file as an object');
    if (!Array.isArray(b.rows) || b.rows.length > 3000) throw new BadRequestException('Send the people as a list (at most 3,000)');
    const opt = (x: unknown, k: string, n: number) => (x == null || x === '' ? '' : str(x, k, n));
    return this.db.asUser(uid, (svc, u) =>
      svc.saveContributionFile(u, {
        companyId: str(b.companyId, 'companyId', 120),
        period: str(b.period, 'period', 7),
        fileName: opt(b.fileName, 'fileName', 160),
        employerCode: opt(b.employerCode, 'employerCode', 20),
        mycoid: opt(b.mycoid, 'mycoid', 20),
        rows: b.rows,
      }),
    );
  }

  /**
   * Office P150e: a salary sheet sent by the Agentic Office's AI for the person it works for (as them, signed), read here
   * the way the screen reads it on the device: column meanings, wage month, employer, each share and the PCB estimate.
   * Nothing is kept; the draft is kept with POST staff-pay/contribution-files, which counts every share again.
   */
  @Post('staff-pay/contribution-files/read')
  async contributionFileRead(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the file as an object');
    const fileName = str(b.fileName ?? 'salary.xlsx', 'fileName', 160);
    const data = str(b.data ?? '', 'data', 3_000_000).replace(/^data:[^,]*,/, '');
    if (!data || !/^[A-Za-z0-9+/=\s]*$/.test(data)) throw new BadRequestException('data must be the file in base64');
    const opt = (x: unknown, k: string, n: number) => (x == null || x === '' ? null : str(x, k, n));
    let overrides: Record<string, PayKey | null> | undefined;
    if (b.columns != null) {
      if (typeof b.columns !== 'object' || Array.isArray(b.columns) || Object.keys(b.columns).length > 60)
        throw new BadRequestException('columns must be an object of heading to meaning');
      overrides = Object.fromEntries(
        Object.entries(b.columns as Record<string, unknown>).map(([h, k]) => [
          h.slice(0, 120),
          k == null || k === '' ? null : (str(k, 'columns', 30) as PayKey),
        ]),
      );
    }
    // The person's rights first: nothing of the file is read for someone who may not make contribution files.
    await this.db.asUser(uid, (svc, u) => svc.contributionFiles(u));
    let grids: string[][][];
    try {
      grids = await contribFileGrids(new Uint8Array(Buffer.from(data, 'base64')), fileName);
    } catch (e) {
      if (e instanceof ContribFileError) throw new BadRequestException(e.message);
      throw e;
    }
    return this.db.asUser(uid, (svc, u) =>
      svc.contributionFileRead(u, {
        grids,
        fileName,
        period: opt(b.period, 'period', 7),
        companyId: opt(b.companyId, 'companyId', 120),
        overrides,
      }),
    );
  }

  @Get('staff-pay/contribution-files/:companyId/:id')
  contributionFile(@UserId() uid: string, @Param('companyId') companyId: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.contributionFile(u, companyId.slice(0, 120), id.slice(0, 160)));
  }

  @Post('staff-pay/contribution-files/:companyId/:id/downloaded')
  contributionFileDownloaded(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('id') id: string,
    @Body() b: Record<string, unknown>,
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.contributionFileDownloaded(u, companyId.slice(0, 120), id.slice(0, 160), str(b?.kind, 'kind', 20)),
    );
  }

  // P170: a processed contribution file is locked: besides viewing and downloading, it is only marked submitted, or
  // withdrawn with a reason (Finance Director, Chief of Staff or CEO) so the salary sheet can be uploaded again.
  @Post('staff-pay/contribution-files/:companyId/:id/submitted')
  contributionFileSubmitted(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('id') id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const ref = b?.ref == null || b.ref === '' ? '' : str(b.ref, 'ref', 60);
    return this.db.asUser(uid, (svc, u) =>
      svc.contributionFileSubmitted(u, companyId.slice(0, 120), id.slice(0, 160), { to: str(b?.to, 'to', 10), ref }),
    );
  }

  @Post('staff-pay/contribution-files/:companyId/:id/withdraw')
  withdrawContributionFile(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('id') id: string,
    @Body() b: Record<string, unknown>,
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.withdrawContributionFile(u, companyId.slice(0, 120), id.slice(0, 160), str(b?.reason, 'reason', 500)),
    );
  }

  @Get('staff-pay/:id')
  staffPayRun(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffPayRun(u, id.slice(0, 120)));
  }

  @Post('staff-pay')
  prepareStaffPay(@UserId() uid: string, @Body() b: { companyId?: unknown; period?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.prepareStaffPay(u, str(b.companyId, 'companyId', 120), str(b.period, 'period', 7)));
  }

  @Post('staff-pay/:id/lines/:personId')
  setStaffPayLine(@UserId() uid: string, @Param('id') id: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    const pcb = b.pcb === undefined ? undefined : b.pcb === null ? null : Number(b.pcb);
    const extra = Array.isArray(b.extra)
      ? b.extra.slice(0, 10).map((a: Record<string, unknown>) => ({
          label: String(a?.label ?? '').slice(0, 60),
          amount: Number(a?.amount),
          typeId: typeof a?.typeId === 'string' && a.typeId ? a.typeId.slice(0, 100) : null,
        }))
      : undefined;
    const pp = b.partPay as Record<string, unknown> | null | undefined;
    const partPay =
      pp === undefined
        ? undefined
        : pp === null
          ? null
          : { basic: Number(pp.basic), allowances: Number(pp.allowances ?? 0), note: str(pp.note ?? '', 'note', 300) };
    return this.db.asUser(uid, (svc, u) => svc.setStaffPayLine(u, id.slice(0, 120), personId.slice(0, 120), { pcb, extra, partPay }));
  }

  @Post('staff-pay/:id/files/:kind')
  staffPayExport(@UserId() uid: string, @Param('id') id: string, @Param('kind') kind: string) {
    const k = (['bank', 'hlb', 'maybank', 'sql', 'epf', 'iakaun', 'socso', 'assist', 'pcb', 'cp39', 'zakat'] as const).find(
      (x) => x === kind,
    );
    if (!k) throw new BadRequestException('unknown file');
    return this.db.asUser(uid, (svc, u) => svc.staffPayExport(u, id.slice(0, 120), k));
  }

  /** Flow gap 2 (Fauzan, 28 Nov 2026): arrears and salaries the bank did not pay, on a month already paid. */
  @Post('staff-pay/:id/after-pay/:action')
  staffPayFixAct(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['arrears', 'repay', 'approve', 'refuse', 'paid'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    const amount = b.amount == null ? undefined : Number(b.amount);
    if (amount !== undefined && !Number.isFinite(amount)) throw new BadRequestException('amount must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.staffPayFixAct(u, id.slice(0, 120), a, {
        fixId: b.fixId == null ? undefined : str(b.fixId, 'fixId', 160),
        personId: b.personId == null ? undefined : str(b.personId, 'personId', 120),
        amount,
        reason: b.reason == null ? undefined : str(b.reason, 'reason', 500),
        note: b.note == null ? undefined : str(b.note, 'note', 500),
        bankRef: b.bankRef == null ? undefined : str(b.bankRef, 'bankRef', 60),
        paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
      }),
    );
  }

  /** My HR (1 Dec 2026): HR records a submission to KWSP, PERKESO, LHDN or the zakat body. Before 'staff-pay/:id/:action'. */
  @Post('staff-pay/:id/filed')
  staffPayFiled(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('Send the submission as an object');
    const body = (['epf', 'socso', 'eis', 'pcb', 'zakat'] as const).find((x) => x === b.body);
    if (!body) throw new BadRequestException('body must be epf, socso, eis, pcb or zakat');
    return this.db.asUser(uid, (svc, u) =>
      svc.staffPayFiled(u, id.slice(0, 120), {
        body,
        reference: str(b.reference, 'reference', 80),
        date: date(b.date, 'date'),
        note: b.note == null ? '' : str(b.note, 'note', 300),
        reason: b.reason == null ? '' : str(b.reason, 'reason', 300),
      }),
    );
  }

  @Post('staff-pay/:id/:action')
  staffPayStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['submit', 'approve', 'coo_approve', 'pay', 'return'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    return this.db.asUser(uid, (svc, u) =>
      svc.staffPayStep(u, id.slice(0, 120), a, {
        note: b.note == null ? '' : str(b.note, 'note', 500),
        bankRef: b.bankRef == null ? undefined : str(b.bankRef, 'bankRef', 60),
        paidOn: b.paidOn == null ? undefined : date(b.paidOn, 'paidOn'),
        pcbChecked: b.pcbChecked === true,
      }),
    );
  }

  // ----- Asset Management, read-only model for the developer (Fauzan, 26 Oct 2026) -----
  @Get('assets')
  amBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.amBoard(u));
  }

  // ----- Asset Management extras (Fauzan, 5 Nov 2026, rule AM-EXTRAS) -----
  @Get('assets/extras')
  amExtrasBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.amExtras.board(u));
  }

  /** Asset Management staff's own to-do items for the day (department check, 23 Nov 2026). */
  @Get('assets/today')
  amToday(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.assetToday(u));
  }

  /** One route for every step; the service checks who may do it and every field, whatever the screen sends. */
  @Post('assets/extras/:area/:action')
  amExtrasAct(
    @UserId() uid: string,
    @Param('area') area: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
    @Query('id') id = '',
  ) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('body must be an object');
    return this.db.asUser(uid, (svc, u) => svc.amExtras.act(u, area.slice(0, 20), action.slice(0, 20), String(id).slice(0, 120), b));
  }

  // ----- ACT: Audit, Compliance and Transformation (Fauzan, 27 Oct 2026) -----
  @Get('act')
  actBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.actBoard(u));
  }

  /** The ACT Director's one page a month for the CEO (read-only). */
  @Get('act/month-summary')
  actMonthSummary(@UserId() uid: string, @Query('month') month = '') {
    return this.db.asUser(uid, (svc, u) => svc.actMonthSummary(u, String(month).slice(0, 7) || undefined));
  }

  @Post('act/findings')
  raiseActFinding(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.raiseActFinding(u, {
        companyId: b.companyId ? str(b.companyId, 'companyId', 40) : null,
        area: str(b.area ?? '', 'area', 20),
        source: str(b.source ?? 'manual', 'source', 20) as never,
        title: str(b.title ?? '', 'title', 160),
        detail: str(b.detail ?? '', 'detail', 1000),
        severity: str(b.severity ?? 'medium', 'severity', 10) as never,
        evidence: str(b.evidence ?? '', 'evidence', 500),
        ownerUserId: str(b.ownerUserId ?? '', 'ownerUserId', 80),
        signalKey: b.signalKey ? str(b.signalKey, 'signalKey', 40) : null,
      }),
    );
  }

  @Post('act/findings/:id/:action')
  actFindingStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['plan', 'fixed', 'check', 'follow_up', 'assign', 'defer', 'resume'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown finding step');
    const opt = (k: string, max: number) => (b[k] == null ? undefined : str(b[k], k, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.actFindingStep(u, id.slice(0, 80), a, {
        rootCause: opt('rootCause', 500),
        solution: opt('solution', 500),
        targetOn: b.targetOn == null ? undefined : date(b.targetOn, 'targetOn'),
        containment: opt('containment', 500),
        similarWhere: opt('similarWhere', 500),
        effectiveWhen: opt('effectiveWhen', 500),
        proof: opt('proof', 500),
        ok: b.ok === true,
        note: opt('note', 500),
        method: opt('method', 20),
        nextOn: b.nextOn == null || b.nextOn === '' ? undefined : date(b.nextOn, 'nextOn'),
        team: b.team == null ? undefined : Number(b.team),
        until: b.until == null || b.until === '' ? undefined : date(b.until, 'until'),
      }),
    );
  }

  @Post('act/audits')
  recordActAudit(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordActAudit(u, {
        area: str(b.area ?? '', 'area', 20),
        companyId: b.companyId ? str(b.companyId, 'companyId', 40) : null,
        doneOn: date(b.doneOn, 'doneOn'),
        result: b.result === 'findings' ? 'findings' : 'clean',
        note: str(b.note ?? '', 'note', 500),
        assignmentId: b.assignmentId ? str(b.assignmentId, 'assignmentId', 80) : null,
      }),
    );
  }

  /** The ACT Director sets a workflow's timing, step by step, after reviewing it (Fauzan, 2 Nov 2026). */
  @Post('act/timing')
  setActTiming(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const segs = Array.isArray(b.segments) ? (b.segments as Record<string, unknown>[]).slice(0, 20) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.setActTiming(u, {
        area: str(b.area ?? '', 'area', 20),
        auditMonths: Number(b.auditMonths),
        reviewId: str(b.reviewId ?? '', 'reviewId', 80),
        reason: str(b.reason ?? '', 'reason', 300),
        segments: segs.map((x) => ({
          step: str(x?.step ?? '', 'step', 120),
          target: Number(x?.target),
          unit: str(x?.unit ?? '', 'unit', 10),
          key: x?.key ? str(x.key, 'key', 60) : null,
        })),
      }),
    );
  }

  /** ACT records what it saw in the field at each step of a workflow, every 6 months (Fauzan, 2 Nov 2026). */
  @Post('act/field-checks')
  recordActFieldCheck(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const obs = Array.isArray(b.observed) ? (b.observed as Record<string, unknown>[]).slice(0, 20) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.recordActFieldCheck(u, {
        area: str(b.area ?? '', 'area', 20),
        doneOn: date(b.doneOn, 'doneOn'),
        where: str(b.where ?? '', 'where', 160),
        result: b.result === 'findings' ? 'findings' : 'clean',
        note: str(b.note ?? '', 'note', 500),
        observed: obs.map((x) => ({
          step: str(x?.step ?? '', 'step', 120),
          actual: Number(x?.actual),
          unit: str(x?.unit ?? '', 'unit', 10),
          note: x?.note ? str(x.note, 'note', 200) : '',
        })),
      }),
    );
  }

  /** ACT investigations (masterplan item 241, Fauzan 3 Nov 2026): ACT only; the service checks job and team. */
  @Post('act/investigations')
  openActInvestigation(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.openActInvestigation(u, {
        title: str(b.title ?? '', 'title', 160),
        note: str(b.note ?? '', 'note', 1000),
        team: b.team === 1 || b.team === 2 ? b.team : null,
        anomalyKey: b.anomalyKey ? str(b.anomalyKey, 'anomalyKey', 200) : null,
        findingId: b.findingId ? str(b.findingId, 'findingId', 80) : null,
      }),
    );
  }

  @Post('act/investigations/:id/evidence')
  addActEvidence(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.data !== 'string' || b.data.length > 2_100_000) throw new BadRequestException('Attach the file (at most 1.5 MB).');
    const data = b.data;
    return this.db.asUser(uid, (svc, u) =>
      svc.addActEvidence(u, id, { name: str(b.name ?? '', 'name', 120), source: str(b.source ?? '', 'source', 300), data }),
    );
  }

  @Get('act/investigations/:id/evidence/:eid')
  actEvidence(@UserId() uid: string, @Param('id') id: string, @Param('eid') eid: string) {
    return this.db.asUser(uid, (svc, u) => svc.actEvidence(u, id, eid));
  }

  @Post('act/investigations/:id/:action')
  actInvestigationStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (action !== 'note' && action !== 'assign' && action !== 'close') throw new BadRequestException('Unknown step.');
    const outcome = b.outcome === 'substantiated' || b.outcome === 'not_substantiated' || b.outcome === 'referred' ? b.outcome : undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.actInvestigationStep(u, id, {
        action,
        text: b.text ? str(b.text, 'text', 1500) : '',
        team: b.team === 1 || b.team === 2 ? b.team : undefined,
        outcome,
        referredTo: b.referredTo ? str(b.referredTo, 'referredTo', 120) : null,
      }),
    );
  }

  /** The ACT Director sets what a department's monthly report must cover (Fauzan, 2 Nov 2026). */
  @Post('act/report-form')
  setActReportForm(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const list = (k: string, n: number) => (Array.isArray(b[k]) ? (b[k] as unknown[]).slice(0, n).map((x) => str(x, k, 160)) : []);
    return this.db.asUser(uid, (svc, u) =>
      svc.setActReportForm(u, {
        department: str(b.department ?? '', 'department', 40),
        sections: list('sections', 20),
        checks: list('checks', 12),
        note: str(b.note ?? '', 'note', 300),
      }),
    );
  }

  /** The ACT Director gives a workflow audit or a monthly report review to a team (Fauzan, 2 Nov 2026). */
  @Post('act/work')
  assignActWork(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.assignActWork(u, {
        kind: b.kind === 'report_review' ? 'report_review' : 'workflow',
        team: Number(b.team),
        area: b.area == null ? undefined : str(b.area, 'area', 20),
        companyId: b.companyId ? str(b.companyId, 'companyId', 40) : null,
        defId: b.defId ? str(b.defId, 'defId', 60) : null,
        period: b.period ? str(b.period, 'period', 7) : null,
        dueOn: b.dueOn ? date(b.dueOn, 'dueOn') : null,
        note: b.note == null ? undefined : str(b.note, 'note', 300),
      }),
    );
  }

  @Post('act/improvements')
  addActImprovement(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addActImprovement(u, {
        title: str(b.title ?? '', 'title', 160),
        benefit: str(b.benefit ?? '', 'benefit', 300),
        findingIds: Array.isArray(b.findingIds) ? b.findingIds.slice(0, 20).map((x) => str(x, 'findingIds', 80)) : [],
        ownerUserId: str(b.ownerUserId ?? '', 'ownerUserId', 80),
        targetOn: date(b.targetOn, 'targetOn'),
        steps: Array.isArray(b.steps) ? b.steps.slice(0, 12).map((x) => str(x, 'steps', 200)) : [],
      }),
    );
  }

  @Post('act/improvements/:id/:action')
  actImprovementStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['approve', 'step', 'result'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown improvement step');
    return this.db.asUser(uid, (svc, u) =>
      svc.actImprovementStep(u, id.slice(0, 80), a, {
        index: b.index == null ? undefined : Number(b.index),
        note: b.note == null ? undefined : str(b.note, 'note', 500),
      }),
    );
  }

  // ----- Fixed assets: depreciation journals and disposals (V5) -----
  @Get('assets/fixed')
  fixedAssets(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fixedAssets(u));
  }

  @Post('assets/depreciation')
  postDepreciation(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.postDepreciation(
        u,
        str(b.ownerEntity ?? '', 'ownerEntity', 120),
        str(b.period ?? '', 'period', 7),
        str(b.sqlRef ?? '', 'sqlRef', 40),
      ),
    );
  }

  @Post('assets/:id/disposal/:action')
  amDisposalStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['ask', 'approve', 'reject', 'done', 'post'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown disposal step');
    const opt = (k: string, max: number) => (b[k] == null ? undefined : str(b[k], k, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.amDisposalStep(u, id.slice(0, 80), a, {
        reason: opt('reason', 300),
        method: (['SALE', 'SCRAP', 'DONATE', 'WRITE_OFF', 'TRADE_IN'] as const).find((x) => x === b.method),
        estProceeds: b.estProceeds == null ? undefined : Number(b.estProceeds),
        note: opt('note', 300),
        on: b.on == null ? undefined : date(b.on, 'on'),
        proceeds: b.proceeds == null ? undefined : Number(b.proceeds),
        party: opt('party', 120),
        proofRef: opt('proofRef', 60),
        sqlRef: opt('sqlRef', 40),
      }),
    );
  }

  // ----- Allowances: HR keeps the list and sets each staff member's monthly allowances (Fauzan, 3 Nov 2026) -----
  @Get('hr/allowances')
  allowanceTypes(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.allowanceTypes(u));
  }

  @Post('hr/allowances/types')
  saveAllowanceType(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const money = (k: string) => (b[k] == null || b[k] === '' ? null : Number(b[k]));
    const flag = (k: string) => {
      if (typeof b[k] !== 'boolean') throw new BadRequestException(`${k} must be true or false`);
      return b[k] as boolean;
    };
    const frequency = (['monthly', 'one_off', 'both'] as const).find((x) => x === b.frequency);
    if (!frequency) throw new BadRequestException('frequency must be monthly, one_off or both');
    return this.db.asUser(uid, (svc, u) =>
      svc.saveAllowanceType(u, {
        id: typeof b.id === 'string' && b.id ? b.id.slice(0, 100) : null,
        name: str(b.name, 'name', 60),
        frequency,
        usualAmount: money('usualAmount'),
        cap: money('cap'),
        epf: flag('epf'),
        socso: flag('socso'),
        pcb: flag('pcb'),
        hrd: flag('hrd'),
        active: flag('active'),
        basis: str(b.basis, 'basis', 300),
        note: b.note == null ? '' : str(b.note, 'note', 300),
      }),
    );
  }

  @Post('hr/allowances/staff/:personId')
  requestAllowanceChange(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.allowances) || b.allowances.length > 20) throw new BadRequestException('allowances must be a list of up to 20');
    const allowances = b.allowances.map((a: Record<string, unknown>) => ({
      typeId: str(a?.typeId, 'typeId', 100),
      amount: Number(a?.amount),
    }));
    return this.db.asUser(uid, (svc, u) =>
      svc.requestAllowanceChange(u, personId.slice(0, 120), {
        allowances,
        effectiveOn: date(b.effectiveOn, 'effectiveOn'),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  // ----- Pay formulas: ACT sets the guard salary and driver overtime formulas and where each is used (Fauzan, 5 Nov 2026) -----
  @Get('pay-formulas')
  payFormulaBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.payFormulaBoard(u));
  }

  @Get('salary-calc')
  salaryCalcData(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.salaryCalcData(u));
  }

  @Get('pay-formulas/at')
  payFormulaAt(
    @UserId() uid: string,
    @Query('kind') kind?: string,
    @Query('siteId') siteId?: string,
    @Query('companyId') companyId?: string,
    @Query('regionId') regionId?: string,
    @Query('month') month?: string,
  ) {
    const k = (['guard_shift', 'driver_ot', 'staff_ot'] as const).find((x) => x === kind);
    if (!k) throw new BadRequestException('kind must be guard_shift, driver_ot or staff_ot');
    const id = (v?: string) => (v ? v.slice(0, 80) : null);
    return this.db.asUser(uid, (svc, u) =>
      svc.payFormulaAt(u, { kind: k, siteId: id(siteId), companyId: id(companyId), regionId: id(regionId), month: month?.slice(0, 7) }),
    );
  }

  // Guard pay learnt from JA's salary file, per site, each month (Fauzan, 2 Dec 2026).
  @Get('pay-formulas/ja-learn')
  jaPayLearn(@UserId() uid: string, @Query('companyId') companyId?: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaPayLearn(u, { companyId: companyId?.slice(0, 80), month: month?.slice(0, 7) }));
  }

  @Post('pay-formulas/ja-learn/use')
  jaPayLearnUse(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.jaPayLearnUse(u, {
        companyId: str(b.companyId, 'companyId', 80),
        month: str(b.month, 'month', 7),
        siteId: str(b.siteId, 'siteId', 80),
        effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('pay-formulas')
  savePayFormula(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['guard_shift', 'driver_ot', 'staff_ot'] as const).find((x) => x === b.kind);
    if (!kind) throw new BadRequestException('kind must be guard_shift, driver_ot or staff_ot');
    if (b.amounts == null || typeof b.amounts !== 'object' || Array.isArray(b.amounts)) throw new BadRequestException('amounts is missing');
    return this.db.asUser(uid, (svc, u) =>
      svc.savePayFormula(u, {
        code: b.code == null || b.code === '' ? null : str(b.code, 'code', 30),
        kind,
        name: str(b.name, 'name', 100),
        effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7),
        amounts: b.amounts,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('pay-formulas/:id/decide')
  decidePayFormula(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    const approve = b.approve;
    return this.db.asUser(uid, (svc, u) => svc.decidePayFormula(u, id.slice(0, 80), approve, str(b.note, 'note', 500)));
  }

  @Post('pay-formulas/:id/withdraw')
  withdrawPayFormula(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.withdrawPayFormula(u, id.slice(0, 80)));
  }

  @Post('pay-law')
  savePayLaw(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (b.settings == null || typeof b.settings !== 'object' || Array.isArray(b.settings))
      throw new BadRequestException('settings is missing');
    const settings = b.settings as Record<string, unknown>;
    return this.db.asUser(uid, (svc, u) =>
      svc.savePayLaw(u, { effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7), settings, reason: str(b.reason, 'reason', 500) }),
    );
  }

  @Post('pay-formula-uses')
  setPayFormulaUse(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['guard_shift', 'driver_ot', 'staff_ot'] as const).find((x) => x === b.kind);
    const scope = (['group', 'region', 'company', 'site', 'post', 'person'] as const).find((x) => x === b.scope);
    if (!kind || !scope) throw new BadRequestException('kind and scope are required');
    return this.db.asUser(uid, (svc, u) =>
      svc.setPayFormulaUse(u, {
        kind,
        scope,
        scopeId: b.scopeId == null || b.scopeId === '' ? null : str(b.scopeId, 'scopeId', 80),
        formulaCode: b.formulaCode == null || b.formulaCode === '' ? null : str(b.formulaCode, 'formulaCode', 30),
        effectiveFrom: str(b.effectiveFrom, 'effectiveFrom', 7),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  // ----- Site man-hours: allowed hours per site per month, OD/OGM approve hours over it (Fauzan, 6 Nov 2026) -----
  @Get('site-hours')
  siteHoursBoard(@UserId() uid: string, @Query('companyId') companyId?: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.siteHoursBoard(u, { companyId: companyId ? companyId.slice(0, 80) : null, month: month ? month.slice(0, 7) : null }),
    );
  }

  @Post('site-hours/approve')
  approveSiteHours(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const cause = (['training', 'annual_leave', 'on_job_training', 'client_extra', 'other'] as const).find((x) => x === b.cause);
    if (!cause) throw new BadRequestException('cause must be training, annual_leave, on_job_training, client_extra or other');
    const extraHours = Number(b.extraHours);
    if (!Number.isFinite(extraHours)) throw new BadRequestException('extraHours must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.approveSiteHours(u, {
        siteId: str(b.siteId, 'siteId', 80),
        month: str(b.month, 'month', 7),
        extraHours,
        cause,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  // ----- Public holidays: the OM or OGM sets each company's 11 days for a year (Fauzan, 6 Nov 2026) -----
  @Get('public-holidays')
  publicHolidayBoard(@UserId() uid: string, @Query('companyId') companyId?: string, @Query('year') year?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.publicHolidayBoard(u, { companyId: companyId ? companyId.slice(0, 80) : null, year: year ? Number(year.slice(0, 4)) : null }),
    );
  }

  @Post('public-holidays')
  setPublicHolidays(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.days) || b.days.length > 20) throw new BadRequestException('days must be a list of up to 20 holidays');
    const days = b.days.map((d: unknown) => {
      const x = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
      return { date: str(x.date, 'date', 10), label: str(x.label, 'label', 80) };
    });
    return this.db.asUser(uid, (svc, u) =>
      svc.setPublicHolidays(u, {
        companyId: str(b.companyId, 'companyId', 80),
        year: Number(b.year),
        state: b.state == null || b.state === '' ? null : str(b.state, 'state', 40),
        days,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  // ----- Staff pay changes: HR proposes, the Chief of Staff or Deputy verifies (Fauzan, 27 Oct 2026) -----
  @Get('pay-changes')
  payChanges(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.payChanges(u));
  }

  @Post('pay-changes/:id/:decision')
  decidePayChange(@UserId() uid: string, @Param('id') id: string, @Param('decision') decision: string, @Body() b: { note?: unknown }) {
    if (decision !== 'verify' && decision !== 'reject') throw new BadRequestException('verify or reject');
    return this.db.asUser(uid, (svc, u) =>
      svc.decidePayChange(u, id.slice(0, 80), decision === 'verify', b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Get('records/kinds')
  recordKinds(@UserId() uid: string) {
    return this.db.asUser(uid, async (svc, u) => svc.recordKindsFor(u));
  }

  @Get('records/:kind/form')
  recordForm(@UserId() uid: string, @Param('kind') kind: string, @Query('id') id?: string, @Query('companyId') companyId?: string) {
    if (!(kind in RECORD_KINDS)) throw new BadRequestException('unknown kind of record');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordForm(u, kind as RecordKind, id ? id.slice(0, 120) : null, companyId ? companyId.slice(0, 60) : null),
    );
  }

  @Post('records/:kind')
  saveRecord(@UserId() uid: string, @Param('kind') kind: string, @Body() b: { id?: unknown; companyId?: unknown; values?: unknown }) {
    if (!(kind in RECORD_KINDS)) throw new BadRequestException('unknown kind of record');
    const values = b.values && typeof b.values === 'object' && !Array.isArray(b.values) ? (b.values as RecordValues) : {};
    if (Object.keys(values).length > 40) throw new BadRequestException('too many values');
    for (const v of Object.values(values))
      if (v !== null && !['string', 'number', 'boolean'].includes(typeof v))
        throw new BadRequestException('values must be text, numbers or yes/no');
    return this.db.asUser(uid, (svc, u) =>
      svc.saveRecord(
        u,
        kind as RecordKind,
        b.id == null ? null : str(b.id, 'id', 120),
        b.companyId == null ? null : str(b.companyId, 'companyId', 60),
        values,
      ),
    );
  }

  // The Prima agent (Fauzan, 23 Nov 2026). It fills a form from the person's words; Send runs the same action as the
  // screen, as the person, with every check of that action. The skill library and style need module assistant-v1.
  @Get('assistant')
  assistantHome(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.assistant.home(u));
  }

  @Post('assistant/:op')
  assistantAct(@UserId() uid: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    return this.db.asUser(uid, (svc, u): Promise<unknown> => {
      const a = svc.assistant;
      switch (op) {
        case 'understand':
          return a.understand(u, { text: b.text, actionId: b.actionId, lang: b.lang });
        case 'send':
          return a.send(u, { actionId: b.actionId, values: b.values, text: b.text, draft: b.draft, labels: b.labels });
        case 'lists':
          return a.listsFor(u, { actionId: b.actionId, values: b.values });
        case 'style':
          return a.setStyle(u, { lang: b.lang, signOff: b.signOff, tone: b.tone });
        case 'forget':
          return a.forget(u, { said: b.said, all: b.all });
        case 'skills':
          return a.saveSkill(u, {
            scope: b.scope,
            owner: b.owner,
            name: b.name,
            words: b.words,
            actionId: b.actionId,
            values: b.values,
            note: b.note,
          });
        case 'retire':
          return a.retireSkill(u, { id: b.id, reason: b.reason });
        default:
          throw new BadRequestException('Unknown action');
      }
    });
  }

  // Data and file manager for old records (Fauzan, 23 Nov 2026). The service checks who may see and change each file;
  // the database module archive-v1 enforces the same walls again. Bytes travel in pieces of at most 1.5 MB.
  // Part AG, AG15: data clean-up checker. Fixed rules, read only; records by number only.
  @Get('data-cleanup')
  dataCleanup(@UserId() uid: string, @Query() q: Record<string, string | undefined>) {
    const area = q?.area === 'staff' || q?.area === 'site' || q?.area === 'contract' ? q.area : undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.dataCleanup.board(u, { companyId: q?.companyId ? str(q.companyId, 'companyId', 80) : undefined, area }),
    );
  }

  @Get('archive')
  archive(@UserId() uid: string, @Query() q: Record<string, string | undefined>) {
    const status = q?.status;
    return this.db.asUser(uid, (svc, u) =>
      svc.archive.list(u, {
        owner: q?.owner ? str(q.owner, 'owner', 80) : undefined,
        folder: q?.folder ? str(q.folder, 'folder', 20) : undefined,
        year: q?.year && /^\d{4}$/.test(q.year) ? Number(q.year) : undefined,
        q: q?.q ? str(q.q, 'q', 80) : undefined,
        status:
          status === 'filed' ||
          status === 'to_check' ||
          status === 'set_aside' ||
          status === 'mine' ||
          status === 'to_sort' ||
          status === 'past_keep'
            ? status
            : undefined,
        about: q?.about && /^(person|company|site|vehicle|policy|licence):[A-Za-z0-9_.:-]{1,100}$/.test(q.about) ? q.about : undefined,
        page: q?.page && /^\d{1,4}$/.test(q.page) ? Number(q.page) : 0,
      }),
    );
  }

  @Post('archive/files')
  archiveStart(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.archive.start(u, {
        owner: b?.owner,
        fileName: b?.fileName,
        size: b?.size,
        folder: b?.folder,
        title: b?.title,
        docDate: b?.docDate,
        ref: b?.ref,
        origin: b?.origin,
        words: b?.words,
      }),
    );
  }

  @Post('archive/files/:id/parts/:n')
  archivePart(@UserId() uid: string, @Param('id') id: string, @Param('n') n: string, @Body() b: Record<string, unknown>) {
    if (!/^\d{1,3}$/.test(n)) throw new BadRequestException('No such piece of this file.');
    return this.db.asUser(uid, (svc, u) => svc.archive.part(u, id.slice(0, 80), Number(n), b?.data));
  }

  @Post('archive/files/:id/finish')
  archiveFinish(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.archive.finish(u, id.slice(0, 80), {
        folder: b?.folder,
        title: b?.title,
        docDate: b?.docDate,
        ref: b?.ref,
        origin: b?.origin,
        words: b?.words,
        checked: b?.checked,
      }),
    );
  }

  // Opening is logged and gives a pass; the bytes then come in pieces, each asked for with that pass.
  @Get('archive/files/:id/content')
  archiveOpen(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.archive.open(u, id.slice(0, 80)));
  }

  @Post('archive/files/:id/content/:n')
  async archiveOpenPart(@UserId() uid: string, @Param('id') id: string, @Param('n') n: string, @Body() b: Record<string, unknown>) {
    if (!/^\d{1,3}$/.test(n)) throw new BadRequestException('No such piece of this file.');
    const bytes = await this.db.asUser(uid, (svc, u) => svc.archive.openPart(u, id.slice(0, 80), Number(n), b?.pass));
    return { base64: Buffer.from(bytes).toString('base64') };
  }

  @Post('archive/files/:id/details')
  archiveDetails(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.archive.setDetails(u, id.slice(0, 80), {
        folder: b?.folder,
        title: b?.title,
        docDate: b?.docDate,
        ref: b?.ref,
        origin: b?.origin,
        checked: b?.checked,
      }),
    );
  }

  // The document desk (Fauzan, 29 Nov 2026): who or what a paper is about, the person or company file, and which
  // record the paper's data belongs in (only suggested; the record's own form saves it).
  @Get('archive/about')
  archiveAboutSearch(@UserId() uid: string, @Query('q') q?: string) {
    return this.db.asUser(uid, (svc, u) => svc.archive.aboutSearch(u, (q ?? '').slice(0, 60)));
  }

  @Post('archive/files/:id/about')
  archiveSetAbout(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.archive.setAbout(u, id.slice(0, 80), { about: b?.about }));
  }

  @Get('archive/files/:id/proposals')
  archiveProposals(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.archive.proposals(u, id.slice(0, 80)));
  }

  // Keep periods (rule ARCHIVE-KEEP, Fauzan 29 Nov 2026): keep a paper longer, or take it out after its period.
  @Post('archive/files/:id/keep-longer')
  archiveKeepLonger(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.archive.keepLonger(u, id.slice(0, 80), { until: b?.until, reason: b?.reason }));
  }

  @Post('archive/files/:id/take-out')
  archiveTakeOut(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.archive.takeOutPastKeep(u, id.slice(0, 80), b?.reason));
  }

  @Get('archive/keep')
  archiveKeepBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.archiveKeepBoard(u));
  }

  @Post('archive/keep')
  setArchiveKeep(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.setArchiveKeep(u, { folder: b?.folder, years: b?.years }, b?.reason));
  }

  @Post('archive/files/:id/set-aside')
  archiveSetAside(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.archive.setAside(u, id.slice(0, 80), b?.reason));
  }

  // Upload, Key in and Download on every screen (Fauzan, 23 Nov 2026). A download is logged before the file is made;
  // sensitive data needs a reason; speak-up lists only for their handlers. The file holds only what the screen showed.
  @Post('exports/log')
  exportLog(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.exports.log(u, { screen: b?.screen, tab: b?.tab, format: b?.format, rows: b?.rows, reason: b?.reason, companyId: b?.companyId }),
    );
  }

  // Padam / Remove on every screen (Fauzan, 29 Nov 2026; decision card "Take out of lists, keep on record"): a record
  // keyed in by mistake is taken out by its keepers with a reason, kept on record and can be put back.
  @Get('records/remove-panel')
  removePanel(@UserId() uid: string, @Query('screen') screen?: string) {
    return this.db.asUser(uid, (svc, u) => svc.removal.panel(u, String(screen ?? '').slice(0, 40)));
  }

  @Post('records/:kind/:id/remove')
  removeRecord(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.removal.remove(u, kind.slice(0, 40), id.slice(0, 120), b?.reason == null ? '' : str(b.reason, 'reason', 300)),
    );
  }

  @Post('records/:kind/:id/restore')
  restoreRecord(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.removal.restore(u, kind.slice(0, 40), id.slice(0, 120), b?.reason == null ? '' : str(b.reason, 'reason', 300)),
    );
  }

  // Part N8: Report a problem (any staff), answered by IT support.
  @Get('problems')
  problems(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.problems.list(u));
  }

  @Post('problems')
  reportProblem(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.problems.report(u, { what: b?.what, screen: b?.screen, photo: b?.photo }));
  }

  @Post('problems/:id/reply')
  replyProblem(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.problems.reply(u, id.slice(0, 80), String(b?.text ?? '')));
  }

  // Org chart (Fauzan, 23 Nov 2026): heads put staff under them; the CEO or HR Director names unit heads. Module org-lines-v1.
  @Get('org/chart')
  orgChart(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.org.chart(u));
  }

  @Post('org/line')
  orgSetLine(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.org.setLine(u, { userId: b.userId, managerId: b.managerId, reason: b.reason, until: b.until }),
    );
  }

  @Post('org/head')
  orgSetHead(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.org.setHead(u, { unit: b.unit, headId: b.headId, deputyId: b.deputyId, reason: b.reason, until: b.until }),
    );
  }

  // P141 (office): add, rename or take away a department, or change who is in an added one. Module org-units-v1.
  @Post('org/unit')
  orgSetUnit(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.org.setUnit(u, { action: b.action, unit: b.unit, label: b.label, reason: b.reason, add: b.add, remove: b.remove }),
    );
  }

  // A head asked by the HR Administrator (Fauzan, 9 Dec 2026): the CoS, DCoS or CEO approves or refuses; the asker may withdraw.
  @Post('org/head-ask')
  orgHeadAsk(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    return this.db.asUser(uid, (svc, u) => svc.org.decideHeadAsk(u, { id: b.id, action: b.action, note: b.note }));
  }

  // Staff posts (Fauzan, 28 Nov 2026): the post map table; the CoS, DCoS or CEO sets a post directly. Module staff-posts-v1.
  @Get('org/posts')
  orgPosts(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.posts.map(u));
  }

  @Post('org/posts/:action')
  orgPostsAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (action === 'set') return this.db.asUser(uid, (svc, u) => svc.posts.setPost(u, b));
    if (action === 'clear') return this.db.asUser(uid, (svc, u) => svc.posts.clearPost(u, b));
    if (action === 'note') return this.db.asUser(uid, (svc, u) => svc.posts.setNote(u, b));
    if (action === 'sector') return this.db.asUser(uid, (svc, u) => svc.posts.setSector(u, b));
    // P192: the credit officer and Branch Managers on Staff posts. Module office-addon-posts-v1.
    if (action === 'addon') return this.db.asUser(uid, (svc, u) => svc.posts.setAddOn(u, b));
    if (action === 'plan') return this.db.asUser(uid, (svc, u) => svc.posts.setPlan(u, b));
    // Added posts on an existing post's access (Fauzan, 7 Dec 2026). Module custom-posts-v1.
    if (action === 'custom') return this.db.asUser(uid, (svc, u) => svc.posts.setCustom(u, b));
    if (action === 'custom-hold') return this.db.asUser(uid, (svc, u) => svc.posts.holdCustom(u, b));
    if (action === 'custom-end') return this.db.asUser(uid, (svc, u) => svc.posts.endCustom(u, b));
    // The ACT Director chooses who sets posts besides the CoS, DCoS or CEO (Fauzan, 9 Dec 2026). Module post-setters-v1.
    if (action === 'setters') return this.db.asUser(uid, (svc, u) => svc.posts.tuneSetters(u, b));
    // The CEO names the ACT Director (Fauzan, 11 Dec 2026). Module act-director-v1.
    if (action === 'act-director') return this.db.asUser(uid, (svc, u) => svc.posts.setActDirector(u, b));
    throw new BadRequestException('Unknown action');
  }

  // Train my team (Fauzan, 28 Nov 2026): skill lists from each post, coaching signs, handovers, the new manager track.
  // Module team-training-v1.
  @Get('org/training')
  orgTraining(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.training.board(u));
  }

  @Post('org/training/:action')
  orgTrainingAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (action === 'step') return this.db.asUser(uid, (svc, u) => svc.training.signStep(u, b));
    if (action === 'track-start') return this.db.asUser(uid, (svc, u) => svc.training.startTrack(u, b));
    if (action === 'track-sign') return this.db.asUser(uid, (svc, u) => svc.training.signTrack(u, b));
    if (action === 'handover') return this.db.asUser(uid, (svc, u) => svc.training.writeHandover(u, b));
    if (action === 'handover-answer') return this.db.asUser(uid, (svc, u) => svc.training.receiveHandover(u, b));
    throw new BadRequestException('Unknown action');
  }

  // Accounts and Access (Fauzan, 15 Nov 2026): IT or HR prepares; the HR Director or the CEO approves; module accounts-access-v1.
  @Get('accounts')
  accountsBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.accounts.board(u));
  }

  // Extra post for the same person (Fauzan, 12 Dec 2026): IT or HR links; the CEO's switch (starts off) makes it wait for
  // the CEO. Module extra-posts-v1.
  @Get('accounts/extra-posts')
  extraPostsBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.extraPosts.board(u));
  }

  @Post('accounts/extra-posts/:action')
  extraPostsAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (!['ask', 'decide', 'rule'].includes(action)) throw new BadRequestException('Unknown action');
    return this.db.asUser(uid, (svc, u) => svc.extraPosts.act(u, action, b));
  }

  @Post('accounts/:action')
  accountsAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (!['submit', 'decide'].includes(action)) throw new BadRequestException('Unknown action');
    return this.db.asUser(uid, (svc, u) => svc.accounts.act(u, action, b));
  }

  // PDPA officer department check (Fauzan, 23 Nov 2026): Do today, inbox, downloads, client step, keep periods.
  @Get('pdpa-officer/today')
  pdpaOfficerToday(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.doToday(u));
  }

  @Get('pdpa-officer/inbox')
  pdpaOfficerInbox(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.inbox(u));
  }

  @Get('pdpa-officer/downloads')
  pdpaOfficerDownloads(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.downloads(u));
  }

  @Get('pdpa-officer/client-steps')
  pdpaOfficerClientSteps(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.clientSteps(u));
  }

  @Get('pdpa-officer/keep')
  pdpaOfficerKeep(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.keepList(u));
  }

  @Get('pdpa-officer/my-asks')
  pdpaOfficerMyAsks(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.myAsks(u));
  }

  @Post('pdpa-officer/:action')
  pdpaOfficerAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (!['ask', 'handle', 'client-step', 'purge-ok'].includes(action)) throw new BadRequestException('Unknown action');
    return this.db.asUser(uid, (svc, u) => svc.pdpaOfficer.act(u, action, b));
  }

  // Shared login list (Fauzan, 23 Nov 2026): the list only, never a password; module shared-logins-v1.
  @Get('shared-logins')
  sharedLoginsBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.sharedLogins.board(u));
  }

  @Get('shared-logins/leaver/:personId')
  sharedLoginsLeaver(@UserId() uid: string, @Param('personId') personId: string) {
    return this.db.asUser(uid, (svc, u) => svc.sharedLogins.leaverList(u, personId.slice(0, 80)));
  }

  // Staff postings (Fauzan, 9 Dec 2026): HR posts office staff to a place for dates. Module staff-postings-v1.
  @Get('staff-postings')
  staffPostingsBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffPostings.board(u));
  }

  @Post('staff-postings/:action')
  staffPostingsAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (!['propose', 'decide', 'cancel', 'end'].includes(action)) throw new BadRequestException('Unknown action');
    return this.db.asUser(uid, (svc, u) => svc.staffPostings.act(u, action, b));
  }

  @Post('shared-logins/:action')
  sharedLoginsAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send an object');
    if (!['save', 'changed', 'close', 'kind'].includes(action)) throw new BadRequestException('Unknown action');
    return this.db.asUser(uid, (svc, u) => svc.sharedLogins.act(u, action, b));
  }

  /** Flow gap 8 (Fauzan, 28 Nov 2026): where each company stands (live, not yet live, paused, closing, closed). */
  @Get('company-status')
  companyStatuses(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyStatuses(u));
  }

  @Post('company-status/:id/:action')
  companyStatusAct(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['set', 'tick', 'close'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    return this.db.asUser(uid, (svc, u) =>
      svc.companyStatusAct(u, id.slice(0, 120), a, {
        status: b?.status == null ? undefined : str(b.status, 'status', 20),
        reason: b?.reason == null ? undefined : str(b.reason, 'reason', 300),
        tick: b?.tick == null ? undefined : str(b.tick, 'tick', 20),
        ref: b?.ref == null ? undefined : str(b.ref, 'ref', 120),
      }),
    );
  }

  /** Flow gap 7 (Fauzan, 28 Nov 2026): the yearly pay review of one employer. */
  @Get('pay-review/:companyId/:year')
  payReview(@UserId() uid: string, @Param('companyId') companyId: string, @Param('year') year: string) {
    return this.db.asUser(uid, (svc, u) => svc.payReview(u, companyId.slice(0, 120), year.slice(0, 4)));
  }

  @Post('pay-review/:companyId/:year/:action')
  payReviewAct(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('year') year: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const a = (['open', 'line', 'submit', 'approve', 'return', 'consent', 'apply'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown step');
    const num = (v: unknown, what: string) => {
      if (v == null) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n)) throw new BadRequestException(`${what} must be a number`);
      return n;
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.payReviewAct(u, companyId.slice(0, 120), year.slice(0, 4), a, {
        effectivePeriod: b?.effectivePeriod == null ? undefined : str(b.effectivePeriod, 'effectivePeriod', 7),
        budgetIncrement: num(b?.budgetIncrement, 'budgetIncrement'),
        budgetBonus: num(b?.budgetBonus, 'budgetBonus'),
        personId: b?.personId == null ? undefined : str(b.personId, 'personId', 120),
        increment: num(b?.increment, 'increment'),
        bonus: num(b?.bonus, 'bonus'),
        note: b?.note == null ? undefined : str(b.note, 'note', 300),
        overBudgetReason: b?.overBudgetReason == null ? undefined : str(b.overBudgetReason, 'overBudgetReason', 300),
        how: b?.how == null ? undefined : str(b.how, 'how', 20),
        givenOn: b?.givenOn == null ? undefined : date(b.givenOn, 'givenOn'),
      }),
    );
  }

  // Part N4: the CEO adds a company to the company list (audited draft; database module company-add-v1).
  @Post('companies')
  addCompany(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the company as an object');
    return this.db.asUser(uid, (svc, u) => svc.addCompany(u, b));
  }

  @Post('asset-units/:id/payments')
  amRecordPayment(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const method = (['CASH', 'TRANSFER', 'CHEQUE', 'ONLINE', 'EWALLET', 'CDM'] as const).find((x) => x === b.method);
    if (!method) throw new BadRequestException('method');
    return this.db.asUser(uid, (svc, u) =>
      svc.amRecordPayment(u, id.slice(0, 80), {
        amount: Number(b.amount),
        method,
        on: date(b.on, 'on'),
        ref: b.ref == null ? '' : str(b.ref, 'ref', 60),
        slip: Array.isArray(b.slip) ? (b.slip as never[]).slice(0, 3) : [],
      }),
    );
  }

  @Post('asset-units/:id/payments/:pid/reverse')
  amReversePayment(@UserId() uid: string, @Param('id') id: string, @Param('pid') pid: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.amReversePayment(u, id.slice(0, 80), pid.slice(0, 120), str(b.reason, 'reason', 300)));
  }

  @Post('asset-units/:id/payments/:pid/reversal')
  amDecideReversal(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('pid') pid: string,
    @Body() b: { approve?: unknown; note?: unknown },
  ) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.amDecideReversal(u, id.slice(0, 80), pid.slice(0, 120), b.approve as boolean, str(b.note ?? '', 'note', 300)),
    );
  }

  @Post('asset-units/:id/payments/:pid/bank')
  amBankCash(@UserId() uid: string, @Param('id') id: string, @Param('pid') pid: string, @Body() b: { on?: unknown; slipRef?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.amBankCash(u, id.slice(0, 80), pid.slice(0, 120), { on: date(b.on, 'on'), slipRef: str(b.slipRef, 'slipRef', 40) }),
    );
  }

  @Post('asset-units/:id/follow-ups')
  amFollowUp(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const action = (['CALL', 'MESSAGE', 'VISIT', 'PROMISE', 'LETTER', 'NOTICE', 'NOTE'] as const).find((x) => x === b.action);
    if (!action) throw new BadRequestException('action');
    return this.db.asUser(uid, (svc, u) =>
      svc.amFollowUp(u, id.slice(0, 80), {
        action,
        note: str(b.note, 'note', 400),
        promiseOn: b.promiseOn == null ? null : date(b.promiseOn, 'promiseOn'),
      }),
    );
  }

  @Post('asset-units/:id/follow-ups/:fid/:decision')
  amDecideLetter(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('fid') fid: string,
    @Param('decision') decision: string,
    @Body() b: { note?: unknown },
  ) {
    if (decision !== 'approve' && decision !== 'stop') throw new BadRequestException('approve or stop');
    return this.db.asUser(uid, (svc, u) =>
      svc.amDecideLetter(u, id.slice(0, 80), fid.slice(0, 120), decision === 'approve', b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('assets/:id/life/:decision')
  amLifeReview(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('decision') decision: string,
    @Body() b: { note?: unknown; cost?: unknown },
  ) {
    const d = (['keep', 'rehab'] as const).find((x) => x === decision);
    if (!d) throw new BadRequestException('keep or rehab');
    return this.db.asUser(uid, (svc, u) =>
      svc.amLifeReview(u, id.slice(0, 80), d, {
        note: b.note == null ? '' : str(b.note, 'note', 300),
        cost: b.cost == null ? undefined : Number(b.cost),
      }),
    );
  }

  // ----- Asset Management BQ, quotes and award (Fauzan, 5 Nov 2026, rule AM-BQ) -----
  @Get('assets/work-orders/:id/bq')
  amBq(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.amBq(u, id.slice(0, 80)));
  }

  @Post('assets/work-orders/:id/bq/draft')
  amBqDraft(@UserId() uid: string, @Param('id') id: string, @Body() b: { jobKind?: unknown; measurements?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.amBqDraft(u, id.slice(0, 80), str(b.jobKind ?? '', 'jobKind', 20) as AmJobKind, bqNumbers(b.measurements)),
    );
  }

  @Post('assets/work-orders/:id/bq')
  amBqSave(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body()
    b: {
      jobKind?: unknown;
      measurements?: unknown;
      lines?: unknown;
      version?: unknown;
      title?: unknown;
      location?: unknown;
      sections?: unknown;
      contingencyPct?: unknown;
      notes?: unknown;
      drawings?: unknown;
    },
  ) {
    if (!Array.isArray(b.lines) || b.lines.length > 200) throw new BadRequestException('lines: 1 to 200');
    const lines = b.lines.map((l: Record<string, unknown>) => ({
      item: str(l?.item ?? '', 'item', 160),
      unit: str(l?.unit ?? '', 'unit', 12),
      qty: Number(l?.qty),
      rate: l?.rate == null || l.rate === '' ? null : Number(l.rate),
      note: l?.note == null ? '' : str(l.note, 'note', 200),
      section: l?.section == null ? undefined : str(l.section, 'section', 2),
      calc: l?.calc == null ? undefined : str(l.calc, 'calc', 160),
      optional: l?.optional === true,
    }));
    // Building BQs: sections, notes and drawings are short lists of short text; the service checks them again.
    const list = (v: unknown, name: string, max: number) => {
      if (v == null) return undefined;
      if (!Array.isArray(v) || v.length > max) throw new BadRequestException(`${name}: at most ${max}`);
      return v as unknown[];
    };
    const sections = list(b.sections, 'sections', 26)?.map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return { code: str(o.code ?? '', 'section code', 2), title: str(o.title ?? '', 'section title', 120) };
    });
    const notes = list(b.notes, 'notes', 40)?.map((n) => str(n ?? '', 'note', 400));
    const drawings = list(b.drawings, 'drawings', 30)?.map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return { ref: str(o.ref ?? '', 'drawing number', 20), title: str(o.title ?? '', 'drawing title', 160) };
    });
    return this.db.asUser(uid, (svc, u) =>
      svc.amBqSave(u, id.slice(0, 80), {
        jobKind: str(b.jobKind ?? '', 'jobKind', 20) as AmJobKind,
        measurements: bqNumbers(b.measurements),
        lines,
        version: Number(b.version ?? 0),
        title: b.title == null ? undefined : str(b.title, 'title', 200),
        location: b.location == null ? undefined : str(b.location, 'location', 200),
        sections,
        contingencyPct: b.contingencyPct == null || b.contingencyPct === '' ? undefined : Number(b.contingencyPct),
        notes,
        drawings,
      }),
    );
  }

  @Post('assets/work-orders/:id/bq/brief')
  amBqBrief(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { jobKind?: unknown; answers?: unknown; measurements?: unknown; version?: unknown },
  ) {
    if (b.answers != null && (typeof b.answers !== 'object' || Array.isArray(b.answers)))
      throw new BadRequestException('answers must be an object');
    const answers: Record<string, string> = {};
    for (const [k, v] of Object.entries((b.answers ?? {}) as Record<string, unknown>).slice(0, 60)) {
      if (!/^[a-zA-Z]{1,30}$/.test(k)) throw new BadRequestException('answers: unknown key');
      answers[k] = str(v ?? '', k, 500);
    }
    return this.db.asUser(uid, (svc, u) =>
      svc.amBqBrief(u, id.slice(0, 80), {
        jobKind: str(b.jobKind ?? '', 'jobKind', 20) as AmJobKind,
        answers,
        measurements: bqNumbers(b.measurements),
        version: Number(b.version ?? 0),
      }),
    );
  }

  @Post('assets/work-orders/:id/bq/reopen')
  amBqReopen(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.amBqReopen(u, id.slice(0, 80), b.reason == null ? '' : str(b.reason, 'reason', 300)));
  }

  @Post('assets/work-orders/:id/bq/submit')
  amBqSubmit(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.amBqSubmit(u, id.slice(0, 80)));
  }

  @Post('assets/work-orders/:id/bq/:decision')
  amBqDecide(@UserId() uid: string, @Param('id') id: string, @Param('decision') decision: string, @Body() b: { note?: unknown }) {
    if (decision !== 'approve' && decision !== 'return') throw new BadRequestException('approve or return');
    return this.db.asUser(uid, (svc, u) =>
      svc.amBqDecide(u, id.slice(0, 80), decision === 'approve', b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('assets/work-orders/:id/quotes')
  amQuoteAdd(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.lines) || b.lines.length > 200) throw new BadRequestException('lines: up to 200');
    return this.db.asUser(uid, (svc, u) =>
      svc.amQuoteAdd(u, id.slice(0, 80), {
        contractor: str(b.contractor ?? '', 'contractor', 120),
        ref: str(b.ref ?? '', 'ref', 40),
        receivedOn: date(b.receivedOn, 'receivedOn'),
        validUntil: b.validUntil == null || b.validUntil === '' ? null : date(b.validUntil, 'validUntil'),
        lines: (b.lines as Record<string, unknown>[]).map((l) => ({ lineId: str(l?.lineId ?? '', 'lineId', 8), rate: Number(l?.rate) })),
        statedTotal: Number(b.statedTotal),
      }),
    );
  }

  @Post('assets/work-orders/:id/award')
  amAwardAsk(@UserId() uid: string, @Param('id') id: string, @Body() b: { quoteId?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.amAwardAsk(u, id.slice(0, 80), str(b.quoteId ?? '', 'quoteId', 8), b.reason == null ? '' : str(b.reason, 'reason', 300)),
    );
  }

  @Post('assets/work-orders/:id/award/:decision')
  amAwardDecide(@UserId() uid: string, @Param('id') id: string, @Param('decision') decision: string, @Body() b: { note?: unknown }) {
    if (decision !== 'approve' && decision !== 'reject') throw new BadRequestException('approve or reject');
    return this.db.asUser(uid, (svc, u) =>
      svc.amAwardDecide(u, id.slice(0, 80), decision === 'approve', b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  // Variation orders: every price change after the award (Fauzan, 5 Nov 2026).
  @Post('assets/work-orders/:id/variations')
  amVoAsk(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.lines) || b.lines.length > 50) throw new BadRequestException('lines: 1 to 50');
    return this.db.asUser(uid, (svc, u) =>
      svc.amVoAsk(u, id.slice(0, 80), {
        reason: str(b.reason ?? '', 'reason', 300),
        contractorRef: str(b.contractorRef ?? '', 'contractorRef', 40),
        lines: (b.lines as Record<string, unknown>[]).map((l) => ({
          lineId: l?.lineId == null || l.lineId === '' ? null : str(l.lineId, 'lineId', 8),
          item: l?.item == null ? '' : str(l.item, 'item', 160),
          unit: l?.unit == null ? '' : str(l.unit, 'unit', 12),
          qty: Number(l?.qty),
          rate: Number(l?.rate),
          note: l?.note == null ? '' : str(l.note, 'note', 200),
        })),
      }),
    );
  }

  @Post('assets/work-orders/:id/variations/:voId/withdraw')
  amVoWithdraw(@UserId() uid: string, @Param('id') id: string, @Param('voId') voId: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.amVoWithdraw(u, id.slice(0, 80), voId.slice(0, 8), b.reason == null ? '' : str(b.reason, 'reason', 300)),
    );
  }

  @Post('assets/work-orders/:id/variations/:voId/:decision')
  amVoDecide(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('voId') voId: string,
    @Param('decision') decision: string,
    @Body() b: { note?: unknown },
  ) {
    if (decision !== 'approve' && decision !== 'reject') throw new BadRequestException('approve or reject');
    return this.db.asUser(uid, (svc, u) =>
      svc.amVoDecide(u, id.slice(0, 80), voId.slice(0, 8), decision === 'approve', b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  // ----- JA Group app data, read-only (Fauzan, 26 Oct 2026) -----
  @Get('ja')
  jaBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaBoard(u));
  }

  // ----- JA uploads (Fauzan, 23 Nov 2026): guard salary and site rosters worked out in JA, uploaded by the OM or the company -----
  @Get('ops/standards-duties')
  opsStandardsDuties(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.opsStandardsDuties(u));
  }

  @Get('ja/uploads')
  jaUploadOptions(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaUploadOptions(u));
  }

  @Post('ja/uploads/pay')
  jaUploadPay(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.rows)) throw new BadRequestException('rows must be a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.jaUploadPay(u, {
        companyId: str(b.companyId ?? '', 'companyId', 160),
        period: str(b.period ?? '', 'period', 7),
        fileName: str(b.fileName ?? '', 'fileName', 120),
        rows: b.rows as unknown[],
      }),
    );
  }

  @Post('ja/uploads/roster')
  jaUploadRoster(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.rows)) throw new BadRequestException('rows must be a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.jaUploadRoster(u, {
        siteId: str(b.siteId ?? '', 'siteId', 160),
        month: str(b.month ?? '', 'month', 7),
        fileName: str(b.fileName ?? '', 'fileName', 120),
        rows: b.rows as unknown[],
      }),
    );
  }

  // ----- Switch-over from JA (Fauzan, 5 Nov 2026): side-by-side runs, difference reports, area switch, history import -----
  @Get('ja/switch')
  jaSwitchBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaSwitchBoard(u));
  }

  @Get('ja/switch/:companyId/:area')
  jaSwitchReport(@UserId() uid: string, @Param('companyId') companyId: string, @Param('area') area: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaSwitchReport(u, companyId.slice(0, 80), area.slice(0, 20)));
  }

  @Post('ja/switch/:companyId/:area/:action')
  jaSwitchAct(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Param('area') area: string,
    @Param('action') action: string,
    @Body() b: Record<string, unknown>,
  ) {
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.jaSwitchAct(u, companyId.slice(0, 80), area.slice(0, 20), action.slice(0, 20), body));
  }

  @Post('ja/switch-settings')
  jaSwitchSettings(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.jaSwitchSettings(u, body));
  }

  @Post('ja/imports')
  jaImportStage(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.jaImportStage(u, body));
  }

  @Post('ja/imports/:id/decide')
  jaImportDecide(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.jaImportDecide(u, id.slice(0, 160), body));
  }

  @Get('ja/history/:companyId/:staffNo')
  jaGuardHistory(@UserId() uid: string, @Param('companyId') companyId: string, @Param('staffNo') staffNo: string) {
    return this.db.asUser(uid, (svc, u) => svc.jaGuardHistory(u, companyId.slice(0, 80), staffNo.slice(0, 40)));
  }

  // ----- Company office (Fauzan, 2 Nov 2026): 1 Company Manager or GM and 2 to 8 executives per company -----
  @Get('offices')
  companyOffices(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyOffices(u));
  }

  @Get('companies/:id/office')
  companyOffice(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyOffice(u, id));
  }

  @Post('companies/:id/office/desks')
  setOfficeDesks(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.desks) || b.desks.length < 1 || b.desks.length > 12)
      throw new BadRequestException('desks must be a list of 1 to 12 desks');
    const optId = (v: unknown, name: string) => (v === undefined || v === null || v === '' ? null : str(v, name, 80));
    const desks = b.desks.map((d: unknown) => {
      const r = (d ?? {}) as Record<string, unknown>;
      return {
        desk: str(r.desk, 'desk', 40),
        ownerUserId: optId(r.ownerUserId, 'ownerUserId'),
        backupUserId: optId(r.backupUserId, 'backupUserId'),
      };
    });
    const note = b.note === undefined || b.note === null ? '' : str(b.note, 'note', 300);
    return this.db.asUser(uid, (svc, u) => svc.setOfficeDesks(u, id, { desks, note }));
  }

  /** CEO only: which licensed company's office runs this company (Fauzan, 3 Nov 2026). Reason required, audited. */
  @Post('companies/:id/office/run-by')
  setCompanyRunBy(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const runByCompanyId =
      b.runByCompanyId === undefined || b.runByCompanyId === null || b.runByCompanyId === ''
        ? null
        : str(b.runByCompanyId, 'runByCompanyId', 80);
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.setCompanyRunBy(u, id, { runByCompanyId, reason }));
  }

  // ----- Client board (Fauzan, 26 Oct 2026) -----
  // E9 (Fitri package, PIKM/ISO): the client information pack, and the site risk briefing before a first shift.
  @Get('clients/:id/info-pack')
  clientInfoPack(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientInfoPack(u, id.slice(0, 120)));
  }

  @Post('quality/risk-briefing')
  recordRiskBriefing(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('body must be an object');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordRiskBriefing(u, {
        personId: str(b.personId, 'personId', 120),
        siteId: str(b.siteId, 'siteId', 120),
        on: date(b.on, 'on'),
        note: str(b.note, 'note', 300),
      }),
    );
  }

  @Get('clients')
  clientBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientBoard(u));
  }

  @Post('clients/:id/step')
  clientStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { phase?: unknown; key?: unknown; note?: unknown; proof?: unknown },
  ) {
    const phase = (['onboarding', 'offboarding'] as const).find((p) => p === b.phase);
    if (!phase) throw new BadRequestException('phase must be onboarding or offboarding');
    return this.db.asUser(uid, (svc, u) =>
      svc.clientStep(u, id.slice(0, 120), phase, str(b.key, 'key', 30), b.note == null ? '' : str(b.note, 'note', 300), proofList(b.proof)),
    );
  }

  @Post('clients')
  addClientAccount(
    @UserId() uid: string,
    @Body() b: { companyId?: unknown; name?: unknown; siteIds?: unknown; contractEndsOn?: unknown; leadId?: unknown },
  ) {
    const sites = Array.isArray(b.siteIds) ? (b.siteIds as unknown[]).slice(0, 50).map((x) => String(x).slice(0, 120)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.addClientAccount(u, {
        companyId: str(b.companyId, 'companyId', 120),
        name: str(b.name, 'name', 120),
        siteIds: sites,
        contractEndsOn: b.contractEndsOn == null || b.contractEndsOn === '' ? null : date(b.contractEndsOn, 'contractEndsOn'),
        leadId: b.leadId == null || b.leadId === '' ? null : str(b.leadId, 'leadId', 120),
      }),
    );
  }

  @Post('clients/:id/offboard')
  startOffboarding(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { reason?: unknown; lostReason?: unknown; winBackOn?: unknown },
  ) {
    const lostReason =
      b.lostReason == null ? null : (Object.keys(CLIENT_LOST_REASON) as ClientLostReason[]).find((k) => k === b.lostReason);
    if (b.lostReason != null && !lostReason) throw new BadRequestException('lostReason is not valid');
    const winBackOn = b.winBackOn == null || b.winBackOn === '' ? null : date(b.winBackOn, 'winBackOn');
    return this.db.asUser(uid, (svc, u) =>
      svc.startOffboarding(u, id.slice(0, 120), str(b.reason, 'reason', 300), lostReason ? { reason: lostReason, winBackOn } : undefined),
    );
  }

  // ----- Client CRM (Fauzan, 4 Nov 2026: "We want complete") -----
  @Get('crm')
  crmBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.crmBoard(u));
  }

  /** Client due diligence on the client file (PIKM/ISO review, 5 Nov 2026). */
  @Get('crm/clients/:id/diligence')
  clientDiligence(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientQuality.diligence(u, id.slice(0, 80)));
  }

  @Post('crm/clients/:id/diligence/:action')
  clientDiligenceAct(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.clientQuality.diligenceAct(u, action.slice(0, 20), { ...(b ?? {}), accountId: id.slice(0, 80) }),
    );
  }

  /** A site's assignment instructions, signed by the client. */
  @Get('sites/:id/instructions')
  siteInstructions(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientQuality.siteInstructions(u, id.slice(0, 80)));
  }

  @Post('sites/:id/instructions/:action')
  siteInstructionsAct(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.clientQuality.instructionsAct(u, action.slice(0, 20), { ...(b ?? {}), siteId: id.slice(0, 80) }),
    );
  }

  @Get('crm/clients/:id')
  crmClient(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.crmClient(u, id.slice(0, 120)));
  }

  @Post('crm/clients/:id/owner')
  setClientOwner(@UserId() uid: string, @Param('id') id: string, @Body() b: { userId?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.setClientOwner(u, id.slice(0, 120), str(b.userId, 'userId', 80)));
  }

  @Post('crm/clients/:id/people')
  addClientPerson(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const role = (Object.keys(CLIENT_PERSON_ROLE) as ClientPersonRole[]).find((k) => k === b.role);
    if (!role) throw new BadRequestException('role is not valid');
    return this.db.asUser(uid, (svc, u) =>
      svc.addClientPerson(u, id.slice(0, 120), {
        name: str(b.name, 'name', 120),
        position: str(b.position, 'position', 80),
        role,
        phone: b.phone == null ? '' : str(b.phone, 'phone', 24),
        email: b.email == null ? '' : str(b.email, 'email', 120),
        main: b.main === true,
      }),
    );
  }

  @Post('crm/clients/:id/people/:personId')
  updateClientPerson(@UserId() uid: string, @Param('id') id: string, @Param('personId') personId: string, @Body() b: { action?: unknown }) {
    if (b.action !== 'remove' && b.action !== 'main') throw new BadRequestException('action must be remove or main');
    const action = b.action;
    return this.db.asUser(uid, (svc, u) => svc.updateClientPerson(u, id.slice(0, 120), personId.slice(0, 80), action));
  }

  @Post('crm/clients/:id/requests')
  addClientRequest(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = (Object.keys(CLIENT_REQUEST_KIND) as ClientRequestKind[]).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind is not valid');
    return this.db.asUser(uid, (svc, u) =>
      svc.addClientRequest(u, id.slice(0, 120), {
        kind,
        what: str(b.what, 'what', 500),
        from: str(b.from, 'from', 120),
        neededBy: b.neededBy == null || b.neededBy === '' ? null : date(b.neededBy, 'neededBy'),
      }),
    );
  }

  @Post('crm/clients/:id/requests/:requestId')
  closeClientRequest(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (b.status !== 'done' && b.status !== 'declined') throw new BadRequestException('status must be done or declined');
    const status = b.status;
    return this.db.asUser(uid, (svc, u) =>
      svc.closeClientRequest(u, id.slice(0, 120), requestId.slice(0, 80), {
        status,
        outcome: str(b.outcome, 'outcome', 500),
        variationRef: b.variationRef == null || b.variationRef === '' ? null : str(b.variationRef, 'variationRef', 60),
        showClient: b.showClient === true,
      }),
    );
  }

  @Post('crm/clients/:id/renewal/decide')
  decideClientRenewal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const choice = (Object.keys(CLIENT_RENEWAL_DECISION) as ClientRenewalDecision[]).find((k) => k === b.choice);
    if (!choice) throw new BadRequestException('choice is not valid');
    if (b.pricePct != null && typeof b.pricePct !== 'number') throw new BadRequestException('pricePct must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideClientRenewal(u, id.slice(0, 120), {
        choice,
        pricePct: (b.pricePct as number | undefined) ?? 0,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('crm/clients/:id/renewal/offer')
  sendClientRenewalOffer(@UserId() uid: string, @Param('id') id: string, @Body() b: { proof?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.sendClientRenewalOffer(u, id.slice(0, 120), proofList(b.proof)));
  }

  @Post('crm/clients/:id/renewal/answer')
  answerClientRenewal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const choice = (Object.keys(CLIENT_RENEWAL_ANSWER) as ClientRenewalAnswer[]).find((k) => k === b.choice);
    if (!choice) throw new BadRequestException('choice is not valid');
    return this.db.asUser(uid, (svc, u) =>
      svc.answerClientRenewal(u, id.slice(0, 120), {
        choice,
        note: b.note == null ? '' : str(b.note, 'note', 500),
        newEndsOn: b.newEndsOn == null || b.newEndsOn === '' ? null : date(b.newEndsOn, 'newEndsOn'),
        proof: b.proof == null ? [] : proofList(b.proof),
      }),
    );
  }

  @Post('clients/:id/contact')
  clientContact(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; note?: unknown }) {
    const kind = (['visit', 'meeting', 'call'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be visit, meeting or call');
    return this.db.asUser(uid, (svc, u) => svc.clientContact(u, id.slice(0, 120), kind, str(b.note, 'note', 500)));
  }

  @Post('clients/:id/report')
  clientReport(@UserId() uid: string, @Param('id') id: string, @Body() b: { period?: unknown; proof?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.clientReport(u, id.slice(0, 120), str(b.period, 'period', 7), proofList(b.proof)));
  }

  @Post('clients/:id/rating')
  clientRating(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { score?: unknown; comment?: unknown; from?: unknown; via?: unknown; proof?: unknown },
  ) {
    if (typeof b.score !== 'number') throw new BadRequestException('score must be a number');
    const via = CLIENT_VIA.find((v) => v === b.via);
    if (!via) throw new BadRequestException(`via must be one of ${CLIENT_VIA.join(', ')}`);
    return this.db.asUser(uid, (svc, u) =>
      svc.clientRating(u, id.slice(0, 120), b.score as number, b.comment == null ? '' : str(b.comment, 'comment', 500), {
        from: str(b.from, 'from', 120),
        via,
        proof: b.proof == null ? [] : proofList(b.proof),
      }),
    );
  }

  // Client complaints, open until what was done is recorded (Fauzan, 2 Nov 2026: client satisfaction monitored).
  @Post('clients/:id/complaints')
  clientComplaint(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { from?: unknown; via?: unknown; what?: unknown; siteId?: unknown; proof?: unknown },
  ) {
    const via = CLIENT_VIA.find((v) => v === b.via);
    if (!via) throw new BadRequestException(`via must be one of ${CLIENT_VIA.join(', ')}`);
    return this.db.asUser(uid, (svc, u) =>
      svc.clientComplaint(u, id.slice(0, 120), {
        from: str(b.from, 'from', 120),
        via,
        what: str(b.what, 'what', 500),
        siteId: b.siteId == null ? null : str(b.siteId, 'siteId', 120),
        proof: b.proof == null ? [] : proofList(b.proof),
      }),
    );
  }

  /** Flow gaps batch 4 (29 Nov 2026): the client says a closed complaint is not fixed. */
  @Post('clients/:id/complaints/:complaintId/reopen')
  reopenClientComplaint(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('complaintId') complaintId: string,
    @Body() b: { via?: unknown; reason?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.reopenClientComplaint(u, id.slice(0, 120), complaintId.slice(0, 80), {
        via: b?.via == null ? '' : str(b.via, 'via', 20),
        reason: str(b?.reason ?? '', 'reason', 500),
      }),
    );
  }

  @Post('clients/:id/complaints/:complaintId/resolve')
  resolveClientComplaint(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('complaintId') complaintId: string,
    @Body() b: { resolution?: unknown; proof?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.resolveClientComplaint(
        u,
        id.slice(0, 120),
        complaintId.slice(0, 80),
        str(b.resolution, 'resolution', 500),
        b.proof == null ? [] : proofList(b.proof),
      ),
    );
  }

  /** Audit fix 2 (OPS-7): the COO lets one month's invoice go before the client's signed slip, with a reason. */
  @Post('clients/:id/slip-waiver')
  waiveClientSlip(@UserId() uid: string, @Param('id') id: string, @Body() b: { period?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.waiveClientSlip(u, id.slice(0, 120), str(b.period, 'period', 7), str(b.reason, 'reason', 500)),
    );
  }

  @Post('clients/:id/invoice')
  clientInvoice(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { period?: unknown; channel?: unknown; amount?: unknown; proof?: unknown },
  ) {
    const channel = (['hand', 'email', 'portal'] as const).find((c) => c === b.channel);
    if (!channel) throw new BadRequestException('channel must be hand, email or portal');
    const amount = typeof b.amount === 'number' ? b.amount : null;
    return this.db.asUser(uid, (svc, u) =>
      svc.clientInvoice(u, id.slice(0, 120), str(b.period, 'period', 7), channel, amount, proofList(b.proof)),
    );
  }

  @Post('clients/:id/work-ack')
  clientWorkAck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const outcome = b.outcome === 'satisfied' || b.outcome === 'complaints' ? b.outcome : null;
    if (!outcome) throw new BadRequestException('outcome must be satisfied or complaints');
    return this.db.asUser(uid, (svc, u) =>
      svc.clientWorkAck(u, id.slice(0, 120), {
        period: str(b.period, 'period', 7),
        signedOn: str(b.signedOn, 'signedOn', 10),
        signer: str(b.signer, 'signer', 120),
        outcome,
        comment: str(b.comment, 'comment', 1000),
        action: b.action == null ? '' : str(b.action, 'action', 500),
        proof: proofList(b.proof),
      }),
    );
  }

  // ----- Client report links (Fauzan, 3 Nov 2026: "Shared report links first") -----
  /** Client portal board (A7): OM manages, company manager monitors, COO oversees. */
  @Get('client-portal')
  clientPortalBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientPortalBoard(u));
  }

  @Get('clients/:id/share-links')
  clientShareLinks(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, async (svc, u) => {
      const out = await svc.clientShareLinks(u, id.slice(0, 120));
      return { ...out, linksOn: shareSecret() !== null && shareBase() !== null };
    });
  }

  @Post('clients/:id/share-links')
  createClientShareLink(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { recipient?: unknown; from?: unknown; to?: unknown; days?: unknown },
  ) {
    const secret = shareSecret();
    const base = shareBase();
    if (secret === null || base === null) throw new ServiceUnavailableException('Client report links are switched off on this server.');
    if (typeof b.days !== 'number') throw new BadRequestException('days must be a number');
    return this.db.asUser(uid, async (svc, u) => {
      const r = await svc.createClientShareLink(u, id.slice(0, 120), {
        recipient: str(b.recipient, 'recipient', 120),
        from: date(b.from, 'from'),
        to: date(b.to, 'to'),
        days: b.days as number,
      });
      return { link: r.link, url: `${base}/api/share/${signShare({ c: r.companyId, k: r.clientId, l: r.link.id }, secret)}` };
    });
  }

  @Post('clients/:id/share-links/:linkId/revoke')
  revokeClientShareLink(@UserId() uid: string, @Param('id') id: string, @Param('linkId') linkId: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.revokeClientShareLink(u, id.slice(0, 120), linkId.slice(0, 120), str(b.reason, 'reason', 300)),
    );
  }

  @Get('clients/:id/share-links/:linkId/preview')
  previewClientShareLink(@UserId() uid: string, @Param('id') id: string, @Param('linkId') linkId: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientShareReport(null, id.slice(0, 120), linkId.slice(0, 120), u));
  }

  @Post('clients/:id/portal')
  setInvoicePortal(@UserId() uid: string, @Param('id') id: string, @Body() b: { portal?: unknown }) {
    const portal = b.portal == null || b.portal === '' ? null : str(b.portal, 'portal', 60);
    return this.db.asUser(uid, (svc, u) => svc.setInvoicePortal(u, id.slice(0, 120), portal));
  }

  // ----- Operation claims and office requests (Fauzan, 26 Oct 2026) -----
  @Get('requests')
  expenseBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.expenseBoard(u));
  }

  // Central Admin 5F: start this month's rent or utilities request from the last approved one (a draft; nothing is sent).
  @Post('expenses/prefill')
  prefillOfficeRequest(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const category = (['RENT', 'UTILITIES'] as const).find((c) => c === b.category);
    if (!category) throw new BadRequestException('Rent or utilities.');
    return this.db.asUser(uid, (svc, u) =>
      svc.prefillOfficeRequest(u, {
        companyId: str(b.companyId, 'companyId', 60),
        category,
        period: b.period == null ? undefined : str(b.period, 'period', 7),
      }),
    );
  }

  @Post('requests')
  saveExpense(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['OPS_CLAIM', 'OFFICE'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be OPS_CLAIM or OFFICE');
    const category = (['SUPPLIES', 'UTILITIES', 'RENT'] as const).find((k) => k === b.category) ?? null;
    if (!Array.isArray(b.lines) || b.lines.length > 50) throw new BadRequestException('lines must be a list');
    const lines = (b.lines as Record<string, unknown>[]).map((l, i) => ({
      item: str(l?.item, `lines[${i}].item`, 120),
      amount: typeof l?.amount === 'number' ? l.amount : 0,
      note: l?.note == null ? '' : str(l.note, `lines[${i}].note`, 200),
    }));
    return this.db.asUser(uid, (svc, u) =>
      svc.saveExpense(
        u,
        {
          id: b.id == null || b.id === '' ? null : str(b.id, 'id', 120),
          kind,
          companyId: str(b.companyId, 'companyId', 60),
          period: str(b.period, 'period', 7),
          category,
          lines,
          notAsset: b.notAsset === true,
        },
        proofList(b.proof),
      ),
    );
  }

  @Post('requests/:id/submit')
  submitExpense(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.submitExpense(u, id.slice(0, 120)));
  }

  /** Flow gaps batch 4 (29 Nov 2026): the person who prepared a request withdraws it before the final approval. */
  /** Audit fix B1 (1 Dec 2026): office supplies move to Procurement as an office purchase. */
  @Post('requests/:id/to-procurement')
  expenseToProcurement(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.expenseToProcurement(u, id.slice(0, 120)));
  }

  @Post('requests/:id/withdraw')
  withdrawExpense(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.withdrawExpense(u, id.slice(0, 120), str(b?.reason ?? '', 'reason', 300)));
  }

  @Post('requests/:id/decide')
  decideExpense(@UserId() uid: string, @Param('id') id: string, @Body() b: { decision?: unknown; note?: unknown }) {
    const decision = (['approve', 'return', 'reject'] as const).find((d) => d === b.decision);
    if (!decision) throw new BadRequestException('decision must be approve, return or reject');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideExpense(u, id.slice(0, 120), decision, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Get('requests/:id/docs')
  expenseDocs(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.expenseDocs(u, id.slice(0, 120)));
  }

  @Post('clients/:id/billing')
  clientBilling(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { invoicedTo?: unknown; overdueAmount?: unknown; overdueDays?: unknown },
  ) {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return this.db.asUser(uid, (svc, u) =>
      svc.clientBilling(u, id.slice(0, 120), {
        invoicedTo: b.invoicedTo == null || b.invoicedTo === '' ? null : str(b.invoicedTo, 'invoicedTo', 7),
        overdueAmount: n(b.overdueAmount),
        overdueDays: n(b.overdueDays),
      }),
    );
  }

  // ----- Fleet (Fauzan, 26 Oct 2026) -----
  @Get('fleet')
  fleetBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fleetBoard(u));
  }

  @Post('fleet/requests')
  requestVehicle(@UserId() uid: string, @Body() b: { vehicleId?: unknown; purpose?: unknown; from?: unknown; to?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.requestVehicle(u, {
        vehicleId: b.vehicleId == null || b.vehicleId === '' ? null : str(b.vehicleId, 'vehicleId', 60),
        purpose: str(b.purpose, 'purpose', 200),
        from: str(b.from, 'from', 40),
        to: str(b.to, 'to', 40),
      }),
    );
  }

  @Post('fleet/requests/:id/decide')
  decideVehicleRequest(@UserId() uid: string, @Param('id') id: string, @Body() b: { ok?: unknown; vehicleId?: unknown; note?: unknown }) {
    if (typeof b.ok !== 'boolean') throw new BadRequestException('ok must be true or false');
    const vehicleId = b.vehicleId == null || b.vehicleId === '' ? null : str(b.vehicleId, 'vehicleId', 60);
    return this.db.asUser(uid, (svc, u) =>
      svc.decideVehicleRequest(u, id.slice(0, 120), b.ok as boolean, vehicleId, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('fleet/vehicles/:id/out')
  vehicleOut(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { requestId?: unknown; km?: unknown; driver?: unknown; driverUserId?: unknown },
  ) {
    if (typeof b.km !== 'number') throw new BadRequestException('km must be a number');
    const requestId = b.requestId == null || b.requestId === '' ? null : str(b.requestId, 'requestId', 120);
    const driver = b.driver == null || b.driver === '' ? undefined : str(b.driver, 'driver', 80);
    const driverUserId = b.driverUserId == null || b.driverUserId === '' ? null : str(b.driverUserId, 'driverUserId', 120);
    return this.db.asUser(uid, (svc, u) => svc.vehicleOut(u, id.slice(0, 60), requestId, b.km as number, driver, driverUserId));
  }

  // Accidents, summonses and driver licences (Transport check, 23 Nov 2026; module fleet-records-v1).
  @Get('fleet/records')
  fleetRecords(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.fleetRecords(u));
  }

  @Post('fleet/records/:op')
  fleetRecordAct(@UserId() uid: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    const o = (['accident', 'summons', 'licence', 'close', 'recover'] as const).find((x) => x === op);
    if (!o) throw new BadRequestException('Unknown step');
    const { proof, ...rest } = b ?? {};
    return this.db.asUser(uid, (svc, u) => svc.fleetRecordAct(u, o, rest, proofList(proof)));
  }

  @Post('fleet/vehicles/:id/in')
  vehicleIn(@UserId() uid: string, @Param('id') id: string, @Body() b: { km?: unknown; note?: unknown }) {
    if (typeof b.km !== 'number') throw new BadRequestException('km must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.vehicleIn(u, id.slice(0, 60), b.km as number, b.note == null ? '' : str(b.note, 'note', 200)),
    );
  }

  // Vehicles rented from Perfect Global Logistics (Fauzan, 5 Nov 2026): Transport records, the FD or the CEO sets the rent.
  @Get('fleet/rentals')
  vehicleRentals(@UserId() uid: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) => svc.vehicleRentals(u, month));
  }

  @Post('fleet/vehicles/:id/rental')
  recordVehicleRental(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordVehicleRental(u, id.slice(0, 60), {
        ownerId: str(b.ownerId ?? '', 'ownerId', 40),
        since: date(b.since, 'since'),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('fleet/vehicles/:id/rental/end')
  endVehicleRental(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.endVehicleRental(u, id.slice(0, 60), { on: date(b.on, 'on'), reason: str(b.reason ?? '', 'reason', 300) }),
    );
  }

  @Post('fleet/vehicles/:id/move')
  moveVehicleUse(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.moveVehicleUse(u, id.slice(0, 60), {
        companyId: str(b.companyId ?? '', 'companyId', 40),
        from: date(b.from, 'from'),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('fleet/vehicles/:id/rent')
  setVehicleRent(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.monthly !== 'number') throw new BadRequestException('monthly must be a number');
    if (b.from !== undefined && (typeof b.from !== 'string' || !/^\d{4}-\d{2}$/.test(b.from)))
      throw new BadRequestException('from must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) =>
      svc.setVehicleRent(u, id.slice(0, 60), {
        monthly: b.monthly as number,
        agreementRef: str(b.agreementRef ?? '', 'agreementRef', 120),
        reason: str(b.reason ?? '', 'reason', 300),
        from: b.from as string | undefined,
      }),
    );
  }

  // Transport usage (Fauzan, 5 Nov 2026): cards, fill-ups, reviews and the month's usage.
  @Get('fleet/usage')
  vehicleUsage(@UserId() uid: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) => svc.vehicleUsage(u, month));
  }

  @Post('fleet/vehicles/:id/fuel-type')
  setVehicleFuel(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const fuelType = FUELS.find((k) => k === b.fuelType);
    if (!fuelType) throw new BadRequestException('fuelType is not valid');
    if (b.tankLitres != null && typeof b.tankLitres !== 'number') throw new BadRequestException('tankLitres must be a number or null');
    return this.db.asUser(uid, (svc, u) =>
      svc.setVehicleFuel(u, id.slice(0, 60), {
        fuelType,
        tankLitres: (b.tankLitres as number | null) ?? null,
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('fleet/vehicles/:id/cards')
  addVehicleCard(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = (['FUEL', 'SUBSIDY'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be FUEL or SUBSIDY');
    const fuel = FUELS.find((k) => k === b.fuel);
    if (!fuel) throw new BadRequestException('fuel is not valid');
    for (const k of ['monthlyLimitRm', 'monthlyQuotaLitres'])
      if (b[k] != null && typeof b[k] !== 'number') throw new BadRequestException(`${k} must be a number or null`);
    return this.db.asUser(uid, (svc, u) =>
      svc.addVehicleCard(u, id.slice(0, 60), {
        kind,
        issuer: str(b.issuer ?? '', 'issuer', 80),
        last4: str(b.last4 ?? '', 'last4', 4),
        fuel,
        monthlyLimitRm: (b.monthlyLimitRm as number | null) ?? null,
        monthlyQuotaLitres: (b.monthlyQuotaLitres as number | null) ?? null,
        holder: str(b.holder ?? '', 'holder', 80),
        since: date(b.since, 'since'),
        reason: str(b.reason ?? '', 'reason', 300),
        shareConsent: b.shareConsent === true,
        shareReason: b.shareReason == null ? undefined : str(b.shareReason, 'shareReason', 300),
      }),
    );
  }

  @Post('fleet/vehicles/:id/cards/:cardId/end')
  endVehicleCard(@UserId() uid: string, @Param('id') id: string, @Param('cardId') cardId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.endVehicleCard(u, id.slice(0, 60), cardId.slice(0, 80), { on: date(b.on, 'on'), reason: str(b.reason ?? '', 'reason', 300) }),
    );
  }

  @Post('fleet/vehicles/:id/fuel')
  recordFuel(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const paidWith = (['FUEL_CARD', 'SUBSIDY_CARD', 'CASH', 'OWN_MONEY'] as const).find((k) => k === b.paidWith);
    if (!paidWith) throw new BadRequestException('paidWith is not valid');
    const fuel = FUELS.find((k) => k === b.fuel);
    if (!fuel) throw new BadRequestException('fuel is not valid');
    for (const k of ['litres', 'amountRm', 'odometerKm'])
      if (typeof b[k] !== 'number') throw new BadRequestException(`${k} must be a number`);
    return this.db.asUser(uid, (svc, u) =>
      svc.recordFuel(
        u,
        id.slice(0, 60),
        {
          at: str(b.at ?? '', 'at', 40),
          paidWith,
          cardId: b.cardId == null ? null : str(b.cardId, 'cardId', 80),
          fuel,
          litres: b.litres as number,
          amountRm: b.amountRm as number,
          odometerKm: b.odometerKm as number,
          station: str(b.station ?? '', 'station', 120),
          driver: b.driver == null ? undefined : str(b.driver, 'driver', 80),
        },
        proofList(b.proof),
      ),
    );
  }

  @Post('fleet/vehicles/:id/fuel/:fillId/review')
  reviewFuel(@UserId() uid: string, @Param('id') id: string, @Param('fillId') fillId: string, @Body() b: Record<string, unknown>) {
    const outcome = (['EXPLAINED', 'RECOVER', 'CASE'] as const).find((k) => k === b.outcome);
    if (!outcome) throw new BadRequestException('outcome must be EXPLAINED, RECOVER or CASE');
    if (b.recoverRm != null && typeof b.recoverRm !== 'number') throw new BadRequestException('recoverRm must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.reviewFuel(u, id.slice(0, 60), fillId.slice(0, 80), {
        outcome,
        reason: str(b.reason ?? '', 'reason', 300),
        recoverRm: (b.recoverRm as number | null) ?? null,
      }),
    );
  }

  @Post('fleet/vehicles/:id/work')
  vehicleWork(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = (['RENEWAL', 'SERVICE', 'PAYMENT'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be RENEWAL, SERVICE or PAYMENT');
    const renewal = (['ROAD_TAX', 'INSURANCE', 'PUSPAKOM', 'PERMIT'] as const).find((k) => k === b.renewal);
    return this.db.asUser(uid, (svc, u) =>
      svc.recordVehicleWork(
        u,
        id.slice(0, 60),
        {
          kind,
          renewal,
          nextDue: b.nextDue == null ? undefined : date(b.nextDue, 'nextDue'),
          nextDueKm: typeof b.nextDueKm === 'number' ? b.nextDueKm : undefined,
          period: b.period == null ? undefined : str(b.period, 'period', 7),
          note: b.note == null ? undefined : str(b.note, 'note', 200),
        },
        proofList(b.proof),
      ),
    );
  }

  @Post('people/:id/lindung-choice')
  setLindungChoice(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.optOut !== 'boolean') throw new BadRequestException('optOut must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.setLindungChoice(u, id.slice(0, 120), {
        optOut: b.optOut as boolean,
        signedOn: date(b.signedOn, 'signedOn'),
        note: b.note == null ? '' : str(b.note, 'note', 300),
        proof: b.proof == null ? [] : proofList(b.proof),
      }),
    );
  }

  @Post('people/:id/monitoring-consent')
  monitoringConsent(@UserId() uid: string, @Param('id') id: string, @Body() b: { proof?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.fileMonitoringConsent(u, id.slice(0, 120), proofList(b.proof)));
  }

  // ----- Products and certificates (Fauzan, 26 Oct 2026) -----
  @Get('products')
  productBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.productBoard(u));
  }

  @Post('products')
  saveProduct(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const mode = (['SALE', 'RENTAL', 'BOTH'] as const).find((m) => m === b.mode);
    if (!mode) throw new BadRequestException('mode must be SALE, RENTAL or BOTH');
    if (b.personalData != null && (!Array.isArray(b.personalData) || b.personalData.length > 20))
      throw new BadRequestException('personalData must be a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.saveProduct(u, {
        id: b.id == null || b.id === '' ? null : str(b.id, 'id', 120),
        name: str(b.name, 'name', 120),
        category: b.category == null ? '' : str(b.category, 'category', 60),
        mode,
        supplier: b.supplier == null ? '' : str(b.supplier, 'supplier', 120),
        personalData: ((b.personalData as unknown[] | undefined) ?? []).map((x, i) => str(x, `personalData[${i}]`, 80)),
        retentionDays: typeof b.retentionDays === 'number' ? b.retentionDays : null,
        clientConsent: b.clientConsent === true,
        notes: b.notes == null ? '' : str(b.notes, 'notes', 1000),
      }),
    );
  }

  @Post('products/:id/certs')
  saveProductCert(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const body = (['MySTI', 'SIRIM', 'MCMC', 'OTHER'] as const).find((x) => x === b.body);
    const status = (['valid', 'applying', 'not_started'] as const).find((x) => x === b.status);
    if (!body || !status) throw new BadRequestException('body and status are required');
    return this.db.asUser(uid, (svc, u) =>
      svc.saveProductCert(
        u,
        id.slice(0, 120),
        {
          certId: b.certId == null || b.certId === '' ? null : str(b.certId, 'certId', 120),
          body,
          scheme: b.scheme == null ? '' : str(b.scheme, 'scheme', 120),
          ref: b.ref == null ? '' : str(b.ref, 'ref', 80),
          status,
          expiresOn: b.expiresOn == null || b.expiresOn === '' ? null : date(b.expiresOn, 'expiresOn'),
          procedure: b.procedure == null ? '' : str(b.procedure, 'procedure', 2000),
        },
        proofList(b.proof),
      ),
    );
  }

  @Post('proposal-check')
  proposalReadiness(@UserId() uid: string, @Body() b: { productIds?: unknown }) {
    if (!Array.isArray(b.productIds) || b.productIds.length > 50) throw new BadRequestException('productIds must be a list');
    const ids = (b.productIds as unknown[]).map((x, i) => str(x, `productIds[${i}]`, 120));
    return this.db.asUser(uid, (svc, u) => svc.proposalReadiness(u, ids));
  }

  // ----- PDPA (Fauzan, 26 Oct 2026) -----
  @Get('pdpa')
  pdpaBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaBoard(u));
  }

  @Post('pdpa')
  openPdpaCase(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['BREACH', 'CLIENT_CONSENT', 'SOCIAL'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be BREACH, CLIENT_CONSENT or SOCIAL');
    const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? undefined : str(v, name, max));
    const risk = (['low', 'medium', 'high'] as const).find((r) => r === b.risk);
    return this.db.asUser(uid, (svc, u) =>
      svc.openPdpaCase(u, {
        kind,
        companyId: opt(b.companyId, 'companyId', 60) ?? null,
        title: str(b.title, 'title', 160),
        detail: opt(b.detail, 'detail', 2000) ?? '',
        detectedAt: opt(b.detectedAt, 'detectedAt', 40),
        affected: typeof b.affected === 'number' ? b.affected : undefined,
        significantHarm: b.significantHarm === true,
        client: opt(b.client, 'client', 120),
        product: opt(b.product, 'product', 120),
        platform: opt(b.platform, 'platform', 40),
        link: opt(b.link, 'link', 300),
        risk,
        dataKinds: opt(b.dataKinds, 'dataKinds', 300),
        cause: opt(b.cause, 'cause', 500),
      }),
    );
  }

  @Post('pdpa/:id/:step')
  pdpaStep(@UserId() uid: string, @Param('id') id: string, @Param('step') step: string, @Body() b: { note?: unknown; proof?: unknown }) {
    const s = (['note', 'contained', 'commissioner', 'subjects', 'advised', 'consent_given', 'consent_refused', 'close'] as const).find(
      (x) => x === step,
    );
    if (!s) throw new BadRequestException('unknown PDPA step');
    return this.db.asUser(uid, (svc, u) =>
      svc.pdpaStep(u, id.slice(0, 120), s, b.note == null ? '' : str(b.note, 'note', 500), proofList(b.proof)),
    );
  }

  // ----- PDPA personal data register, consents and breach register (real use, 5 Nov 2026) -----
  @Get('pdpa-register')
  pdpaRegisterBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaRegisterBoard(u));
  }

  @Post('pdpa-settings')
  setPdpaSettings(@UserId() uid: string, @Body() b: { enabled?: unknown; keepYears?: unknown; reason?: unknown }) {
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
    if (b.keepYears !== undefined && typeof b.keepYears !== 'number') throw new BadRequestException('keepYears must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.setPdpaSettings(
        u,
        { enabled: b.enabled as boolean | undefined, keepYears: b.keepYears as number | undefined },
        str(b.reason, 'reason', 300),
      ),
    );
  }

  @Post('pdpa-register')
  addPdpaRegisterItem(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.savePdpaRegisterItem(u, null, registerInput(b)));
  }

  @Post('pdpa-register/:id')
  editPdpaRegisterItem(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.savePdpaRegisterItem(u, id.slice(0, 80), registerInput(b)));
  }

  @Post('pdpa-register/:id/:step')
  pdpaRegisterStep(@UserId() uid: string, @Param('id') id: string, @Param('step') step: string, @Body() b: { note?: unknown }) {
    const s = (['review', 'retire'] as const).find((x) => x === step);
    if (!s) throw new BadRequestException('step must be review or retire');
    return this.db.asUser(uid, (svc, u) => svc.pdpaRegisterStep(u, id.slice(0, 80), s, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('pdpa-consents')
  recordPdpaConsent(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = PDPA_SUBJECTS.find((k) => k === b.subjectKind);
    if (!kind) throw new BadRequestException('subjectKind is not known');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordPdpaConsent(
        u,
        {
          registerId: str(b.registerId, 'registerId', 80),
          subjectName: str(b.subjectName, 'subjectName', 100),
          subjectRef: str(b.subjectRef, 'subjectRef', 40),
          subjectKind: kind,
          noticeVersion: str(b.noticeVersion, 'noticeVersion', 40),
          givenOn: date(b.givenOn, 'givenOn'),
        },
        proofList(b.proof),
      ),
    );
  }

  // Part N18: paper PDPA consent for face and location (no scan), and the gate switch.
  @Get('pdpa-paper-consents')
  paperConsents(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.paperConsent.board(u));
  }

  @Post('pdpa-paper-consents')
  recordPaperConsent(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.paperConsent.record(u, b ?? {}));
  }

  @Post('pdpa-paper-consents/gate')
  setPaperConsentGate(@UserId() uid: string, @Body() b: { on?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.paperConsent.setGate(u, b.on === true, str(b.reason, 'reason', 300)));
  }

  @Post('pdpa-consents/:id/withdraw')
  withdrawPdpaConsent(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.withdrawPdpaConsent(u, id.slice(0, 80), date(b.on, 'on'), str(b.note, 'note', 300)));
  }

  @Post('pdpa-breach/:id/details')
  pdpaBreachDetails(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.pdpaBreachDetails(u, id.slice(0, 120), {
        dataKinds: str(b.dataKinds, 'dataKinds', 300),
        cause: str(b.cause, 'cause', 500),
        remedy: b.remedy == null ? '' : str(b.remedy, 'remedy', 500),
      }),
    );
  }

  @Get('pdpa/:id/docs')
  pdpaDocs(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.pdpaDocs(u, id.slice(0, 120)));
  }

  // ----- Memos (Fauzan, 26 Oct 2026) -----
  @Get('memos')
  memos(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.memos(u));
  }

  @Post('memos')
  publishMemo(
    @UserId() uid: string,
    @Body() b: { audience?: unknown; title?: unknown; body?: unknown; states?: unknown; readBy?: unknown; replaces?: unknown },
  ) {
    const audience = (['STAFF', 'FIELD', 'TEAM'] as const).find((a) => a === b.audience);
    if (!audience) throw new BadRequestException('audience must be STAFF, FIELD or TEAM');
    if (b.states != null && (!Array.isArray(b.states) || b.states.length > 20)) throw new BadRequestException('states must be a list');
    const states = ((b.states as unknown[] | undefined) ?? []).map((s, i) => str(s, `states[${i}]`, 40));
    const opts = {
      readBy: b.readBy == null ? null : str(b.readBy, 'readBy', 10),
      replaces: b.replaces == null ? null : str(b.replaces, 'replaces', 120),
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.publishMemo(u, audience, str(b.title, 'title', 120), str(b.body, 'body', 5000), states, opts),
    );
  }

  @Post('memos/reach')
  memoReach(@UserId() uid: string, @Body() b: { audience?: unknown; states?: unknown }) {
    const audience = (['STAFF', 'FIELD', 'TEAM'] as const).find((a) => a === b.audience);
    if (!audience) throw new BadRequestException('audience must be STAFF, FIELD or TEAM');
    if (b.states != null && (!Array.isArray(b.states) || b.states.length > 20)) throw new BadRequestException('states must be a list');
    const states = ((b.states as unknown[] | undefined) ?? []).map((s, i) => str(s, `states[${i}]`, 40));
    return this.db.asUser(uid, (svc, u) => svc.memoReach(u, audience, states));
  }

  @Post('memos/:id/withdraw')
  withdrawMemo(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.withdrawMemo(u, id.slice(0, 120), str(b.reason, 'reason', 300)));
  }

  @Post('memos/:id/remind')
  remindMemo(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.remindMemo(u, id.slice(0, 120)));
  }

  @Post('memos/:id/read')
  readMemo(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.readMemo(u, id.slice(0, 120)));
  }

  @Post('fwm-tasks/:id/done')
  fwmTaskDone(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown; proof?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.doneFwmTask(u, id.slice(0, 120), b.note == null ? '' : str(b.note, 'note', 300), proofList(b.proof)),
    );
  }

  @Post('fwm-tasks/:id/review')
  fwmTaskReview(@UserId() uid: string, @Param('id') id: string, @Body() b: { accept?: unknown; note?: unknown }) {
    if (typeof b.accept !== 'boolean') throw new BadRequestException('accept must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.reviewFwmTask(u, id.slice(0, 120), b.accept as boolean, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('socso/:id/rehab')
  socsoRehab(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const opt = (v: unknown, name: string) => (v === undefined ? undefined : v === null || v === '' ? null : date(v, name));
    const cm = b.caseManager as { name?: unknown; phone?: unknown } | null | undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.setSocsoRehab(u, id, {
        rtwRequestedOn: opt(b.rtwRequestedOn, 'rtwRequestedOn'),
        referralOn: opt(b.referralOn, 'referralOn'),
        targetReturn: opt(b.targetReturn, 'targetReturn'),
        plan: b.plan === undefined ? undefined : str(b.plan ?? '', 'plan', 1000),
        caseManager:
          cm === undefined
            ? undefined
            : cm === null
              ? null
              : { name: str(cm.name ?? '', 'caseManager.name', 100), phone: str(cm.phone ?? '', 'caseManager.phone', 30) },
      }),
    );
  }

  @Post('socso/:id/appointments')
  socsoAppointment(@UserId() uid: string, @Param('id') id: string, @Body() b: { at?: unknown; what?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.addSocsoAppointment(u, id, { at: str(b.at, 'at', 40), what: str(b.what, 'what', 200) }));
  }

  @Post('socso/:id/restrictions')
  socsoRestriction(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const kind = SOCSO_RESTRICTIONS.find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown restriction');
    return this.db.asUser(uid, (svc, u) =>
      svc.addSocsoRestriction(u, id, {
        kind,
        note: b.note == null ? '' : str(b.note, 'note', 200),
        from: date(b.from, 'from'),
        until: b.until == null || b.until === '' ? null : date(b.until, 'until'),
      }),
    );
  }

  @Post('socso/:id/restrictions/:rid/clear')
  socsoClear(@UserId() uid: string, @Param('id') id: string, @Param('rid') rid: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.clearSocsoRestriction(u, id, rid.slice(0, 80), str(b.note, 'note', 300)));
  }

  @Post('socso/:id/checkins')
  socsoCheckIn(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.addSocsoCheckIn(u, id, str(b.note, 'note', 300)));
  }

  @Post('socso/:id/status')
  socsoStatus(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const to = SOCSO_STATUSES.find((t) => t === b.to);
    if (!to) throw new BadRequestException('unknown status');
    return this.db.asUser(uid, (svc, u) =>
      svc.advanceSocsoClaim(u, id, to, {
        perkesoRef: b.perkesoRef == null ? undefined : str(b.perkesoRef, 'perkesoRef', 40),
        note: b.note == null ? undefined : str(b.note, 'note', 500),
        on: b.on == null ? undefined : date(b.on, 'on'),
        amountPaid: typeof b.amountPaid === 'number' && Number.isFinite(b.amountPaid) ? b.amountPaid : null,
        returnToWork: b.returnToWork == null || b.returnToWork === '' ? null : date(b.returnToWork, 'returnToWork'),
      }),
    );
  }

  // LINDUNG 24 Jam, dependants of a worker who died, and the DOSH notice (5 Nov 2026). The service checks HR access.
  @Post('socso/:id/lindung')
  socsoLindung(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordLindung(u, id.slice(0, 80), {
        channel: b.channel === undefined ? undefined : b.channel === null ? null : pick(LINDUNG_CHANNELS, b.channel, 'channel'),
        appliedOn:
          b.appliedOn === undefined ? undefined : b.appliedOn === null || b.appliedOn === '' ? null : date(b.appliedOn, 'appliedOn'),
        verifyAskedAt:
          b.verifyAskedAt === undefined
            ? undefined
            : b.verifyAskedAt === null || b.verifyAskedAt === ''
              ? null
              : str(b.verifyAskedAt, 'verifyAskedAt', 40),
      }),
    );
  }

  @Post('socso/:id/lindung/verify')
  socsoLindungVerify(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.verifyLindung(u, id.slice(0, 80), pick(LINDUNG_ANSWERS, b.answer, 'answer'), b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('socso/:id/dependants')
  socsoDependant(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addSocsoDependant(u, id.slice(0, 80), {
        name: str(b.name, 'name', 120),
        relation: pick(DEPENDANT_RELATIONS, b.relation, 'relation'),
        country: str(b.country, 'country', 60),
        bornOn: b.bornOn == null || b.bornOn === '' ? null : date(b.bornOn, 'bornOn'),
        relationProof: proofList(b.relationProof),
        translationProof: proofList(b.translationProof),
      }),
    );
  }

  @Post('socso/:id/dependants/:did/papers')
  socsoDependantPaper(@UserId() uid: string, @Param('id') id: string, @Param('did') did: string, @Body() b: Record<string, unknown>) {
    const kind = pick(['relation', 'translation'] as const, b.kind, 'kind');
    return this.db.asUser(uid, (svc, u) => svc.addDependantPaper(u, id.slice(0, 80), did.slice(0, 80), kind, proofList(b.proof)));
  }

  @Post('socso/:id/dependants/:did/route')
  socsoDependantRoute(@UserId() uid: string, @Param('id') id: string, @Param('did') did: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.confirmDependantRoute(u, id.slice(0, 80), did.slice(0, 80), {
        route: pick(DEPENDANT_ROUTES, b.route, 'route'),
        perkesoOfficer: str(b.perkesoOfficer, 'perkesoOfficer', 100),
        on: date(b.on, 'on'),
      }),
    );
  }

  @Post('socso/:id/death-notices')
  socsoDeathNotice(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const who = pick(['family', 'embassy', 'immigration'] as const, b.who, 'who');
    return this.db.asUser(uid, (svc, u) => svc.recordDeathNotice(u, id.slice(0, 80), who, str(b.at, 'at', 40)));
  }

  @Post('socso/:id/dependant-payments')
  socsoDependantPayment(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.amount !== 'number' || !Number.isFinite(b.amount)) throw new BadRequestException('amount must be a number');
    const amount = b.amount;
    return this.db.asUser(uid, (svc, u) =>
      svc.addDependantPayment(u, id.slice(0, 80), {
        dependantId: b.dependantId == null || b.dependantId === '' ? null : str(b.dependantId, 'dependantId', 80),
        kind: pick(DEPENDANT_PAYS, b.kind, 'kind'),
        amount,
        paidOn: date(b.paidOn, 'paidOn'),
        perkesoRef: str(b.perkesoRef, 'perkesoRef', 60),
        proof: proofList(b.proof),
      }),
    );
  }

  @Post('socso/:id/dependant-payments/:pid/received')
  socsoDependantReceived(@UserId() uid: string, @Param('id') id: string, @Param('pid') pid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.confirmDependantReceived(u, id.slice(0, 80), pid.slice(0, 80), { on: date(b.on, 'on'), proof: proofList(b.proof) }),
    );
  }

  @Post('socso/:id/dosh')
  socsoDosh(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.assessDosh(u, id.slice(0, 80), pick(DOSH_KINDS, b.kind, 'kind'), str(b.why, 'why', 500)));
  }

  @Post('socso/:id/dosh/immediate')
  socsoDoshImmediate(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordDoshImmediate(u, id.slice(0, 80), {
        at: str(b.at, 'at', 40),
        means: str(b.means, 'means', 40),
        office: str(b.office, 'office', 100),
        ref: str(b.ref, 'ref', 100),
      }),
    );
  }

  @Post('socso/:id/dosh/form')
  socsoDoshForm(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordDoshForm(u, id.slice(0, 80), { on: date(b.on, 'on'), ref: str(b.ref, 'ref', 60), proof: proofList(b.proof) }),
    );
  }

  @Post('socso/:id/dosh/client')
  socsoDoshClient(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.recordDoshClientTold(u, id.slice(0, 80), str(b.at, 'at', 40)));
  }

  @Get('dosh/register/:year')
  doshRegister(@UserId() uid: string, @Param('year') year: string) {
    const y = Number(year);
    if (!Number.isInteger(y)) throw new BadRequestException('year must be a whole number');
    return this.db.asUser(uid, (svc, u) => svc.doshRegister(u, y));
  }

  @Get('me/clock')
  myClock(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myStaffClock(u));
  }

  @Get('me/confidentiality')
  async confidentiality(@UserId() uid: string, @Req() req: object) {
    // Staging View as (view-as.ts): the confidentiality rule is the viewer's own, never the person viewed (Fauzan, 30
    // Nov 2026: the viewed person's prompt left the viewer stuck, since agreeing on their behalf is refused). The
    // viewer's own agreement decides, and viewAs tells the screen to send them back to themself to agree.
    const mark = viewAsOf(req);
    if (mark) return { ...(await this.db.asUser(mark.viewerId, (svc, u) => svc.confidentiality(u))), viewAs: true };
    return this.db.asUser(uid, (svc, u) => svc.confidentiality(u));
  }

  @Post('me/confidentiality')
  acceptConfidentiality(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.acceptConfidentiality(u));
  }

  @Post('me/clock/session-start')
  staffSessionStart(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffSessionStart(u));
  }

  @Post('me/clock/session-end')
  staffSessionEnd(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffSessionEnd(u));
  }

  // Face recognition for clock in (Fauzan, 2 Nov 2026; free engine on the phone).
  // FACE_ENGINE=server (5 Nov 2026): Prima's own engine on the server makes every descriptor; the phone's are refused.
  @Get('me/face')
  async myFace(@UserId() uid: string) {
    const { cfg } = faceSetup();
    return { ...(await this.db.asUser(uid, (svc, u) => svc.myFace(u))), engine: cfg.mode };
  }

  @Post('me/face')
  async registerFace(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const { engine } = faceSetup();
    const photo = str(b.photo, 'photo', 2_500_000);
    if (engine) {
      const found = await engine.analyse(photo);
      if (!found) throw new BadRequestException('No face was found in the photo. Face the camera in good light and try again.');
      if (found.faces > 1) throw new BadRequestException('More than one face is in the photo. Register alone.');
      return this.db.asUser(uid, (svc, u) => svc.registerFace(u, { photo, descriptor: found.descriptor, descriptorBy: 'server' }));
    }
    const d = descriptor(b.descriptor);
    if (!d) throw new BadRequestException('descriptor is needed');
    return this.db.asUser(uid, (svc, u) => svc.registerFace(u, { photo, descriptor: d, descriptorBy: 'phone' }));
  }

  /** The head-movement challenge for the open clock, signed by the server (FACE_ENGINE=server only). */
  @Post('me/face/challenge')
  async faceChallenge(@UserId() uid: string) {
    const { cfg } = faceSetup();
    if (cfg.mode !== 'server' || !cfg.secret) throw new BadRequestException('The face check uses the phone engine here.');
    const clockId = await this.db.asUser(uid, (svc, u) => svc.faceCheckClock(u));
    return issueFaceChallenge(cfg.secret, uid, clockId);
  }

  @Post('me/clock/face')
  async staffFaceCheck(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const { cfg, engine } = faceSetup();
    if (!engine || !cfg.secret) return this.db.asUser(uid, (svc, u) => svc.staffFaceCheck(u, staffShot(b)));
    const challenge = openFaceChallenge(cfg.secret, b.token, uid);
    if (!challenge) throw new BadRequestException('The face check timed out. Start it again.');
    if (!Array.isArray(b.frames) || b.frames.length !== challenge.steps.length)
      throw new BadRequestException('Take one picture for each step.');
    const frames = b.frames.map((f) => str(f, 'frame', 700_000));
    // The pictures are read before the database work starts, so a face check never holds a database connection while
    // the engine runs. Only a face registered with the phone engine is read inside, from its approved photo.
    const found: Awaited<ReturnType<FaceEngine['analyse']>>[] = [];
    for (const f of frames) found.push(await engine.analyse(f));
    const capturedAt = typeof b.capturedAt === 'string' ? b.capturedAt.slice(0, 40) : '';
    return this.db.asUser(uid, (svc, u) =>
      svc.staffFaceCheckFrames(u, { clockId: challenge.clockId, steps: challenge.steps, frames, found, capturedAt }, (img) =>
        engine.analyse(img),
      ),
    );
  }

  @Get('hr/faces')
  faceReviews(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.faceReviews(u));
  }

  @Post('hr/faces/:personId/decide')
  decideFace(@UserId() uid: string, @Param('personId') personId: string, @Body() b: { approve?: unknown; note?: unknown }) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideFace(u, personId.slice(0, 80), b.approve as boolean, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  @Post('hr/faces/:personId/remove')
  removeFace(@UserId() uid: string, @Param('personId') personId: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.removeFace(u, personId.slice(0, 80), b.note == null ? '' : str(b.note, 'note', 500)));
  }

  // HR Phase 3, slice 3C (Fauzan, 2 Nov 2026): public holidays, leave days above the Act, working from home, flexible work.
  @Get('hr/holidays')
  publicHolidays(@UserId() uid: string, @Query('year') year?: string) {
    return this.db.asUser(uid, (svc, u) => svc.publicHolidays(u, year ? str(year, 'year', 4) : undefined));
  }

  @Post('hr/holidays')
  addPublicHoliday(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const states = b.states == null ? null : Array.isArray(b.states) ? b.states.slice(0, 20).map((x) => str(x, 'states', 40)) : null;
    if (b.states != null && !Array.isArray(b.states)) throw new BadRequestException('states must be a list or null');
    return this.db.asUser(uid, (svc, u) =>
      svc.addPublicHoliday(u, {
        date: date(b.date, 'date'),
        name: str(b.name, 'name', 80),
        states,
        compulsory: b.compulsory == null ? null : (str(b.compulsory, 'compulsory', 20) as never),
        note: b.note == null ? '' : str(b.note, 'note', 300),
      }),
    );
  }

  @Post('hr/holidays/:id/remove')
  removePublicHoliday(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.removePublicHoliday(u, id.slice(0, 80), b.note == null ? '' : str(b.note, 'note', 500)));
  }

  @Get('hr/leave-settings')
  hrLeaveSettings(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrLeaveSettings(u));
  }

  // Part N17: Group HR lists (guard courses, claim clauses, discipline steps), kept by the HR Administrator by date.
  @Get('hr/lists')
  hrLists(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrLists.view(u));
  }

  @Post('hr/lists/:kind')
  setHrList(@UserId() uid: string, @Param('kind') kind: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.hrLists.set(u, kind.slice(0, 40) as never, b ?? {}));
  }

  // Part N5: opening balances for staff who started before Prima (HR enters, a second HR person checks).
  @Get('hr/opening-balances')
  openingBalances(@UserId() uid: string, @Query('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.openingBalances(u, String(companyId ?? '').slice(0, 60)));
  }

  @Post('hr/people/:personId/opening-balance')
  setOpeningBalance(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.setOpeningBalance(u, personId.slice(0, 80), b ?? {}));
  }

  @Post('hr/people/:personId/opening-balance/check')
  checkOpeningBalance(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.checkOpeningBalance(u, personId.slice(0, 80), b?.comment == null ? '' : str(b.comment, 'comment', 500)),
    );
  }

  @Post('hr/opening-balances/load')
  loadOpeningBalances(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.loadOpeningBalances(
        u,
        str(b?.companyId, 'companyId', 60),
        String(b?.csv ?? '').slice(0, 1_000_000),
        b?.reason == null ? '' : str(b.reason, 'reason', 500),
      ),
    );
  }

  @Post('hr/people/:personId/leave-days')
  setLeaveOverride(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    if (b.days !== null && typeof b.days !== 'number') throw new BadRequestException('days must be a number or null');
    return this.db.asUser(uid, (svc, u) =>
      svc.setLeaveOverride(
        u,
        personId.slice(0, 80),
        str(b.kind, 'kind', 20) as never,
        b.days as number | null,
        b.note == null ? '' : str(b.note, 'note', 500),
      ),
    );
  }

  @Post('hr/people/:personId/wfh')
  setWfhAllowed(@UserId() uid: string, @Param('personId') personId: string, @Body() b: { allow?: unknown; note?: unknown }) {
    if (typeof b.allow !== 'boolean') throw new BadRequestException('allow must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.setWfhAllowed(u, personId.slice(0, 80), b.allow as boolean, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  @Get('flex')
  flexRequests(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.flexRequests(u));
  }

  @Post('flex')
  requestFlex(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.requestFlex(u, {
        kind: str(b.kind, 'kind', 10) as never,
        detail: str(b.detail, 'detail', 300),
        reason: str(b.reason, 'reason', 500),
        from: date(b.from, 'from'),
        to: b.to == null ? null : date(b.to, 'to'),
      }),
    );
  }

  /** Flow gap 5: the staff member withdraws a flexible work request HR has not answered. */
  @Post('flex/:id/withdraw')
  withdrawFlex(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.withdrawFlex(u, id.slice(0, 80), b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('flex/:id/decide')
  decideFlex(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideFlex(u, id.slice(0, 80), b.approve as boolean, b.note == null ? '' : str(b.note, 'note', 1000)),
    );
  }

  // HR Phase 3, slice 3B (Fauzan, 2 Nov 2026): joining and leaving, statutory filings, vacancies.
  @Get('hr/join-leave')
  hrJoinLeave(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrJoinLeave(u));
  }

  // Audit fix H5 (Fauzan, 1 Dec 2026): one leaver case per leaver, read from each flow's own records.
  @Get('hr/leaver-cases')
  leaverCases(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.leaverCases(u));
  }

  // Audit fix batch 2 (Fauzan, 1 Dec 2026): the CoS, the Deputy or HR records the Vice Chairman's and the Chairman's answers.
  @Get('hr/board-answers')
  boardAnswersWaiting(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.boardAnswersWaiting(u));
  }

  @Post('hr/board-answers')
  recordBoardAnswer(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const items = Array.isArray(b.items)
      ? b.items.slice(0, 20).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return {
            kind: str(o.kind ?? '', 'kind', 20),
            id: str(o.id ?? '', 'id', 200),
            sub: o.sub == null ? undefined : str(String(o.sub), 'sub', 20),
          };
        })
      : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.recordBoardAnswer(u, { ...vcRecordBody(b), who: b.who == null ? undefined : str(b.who, 'who', 20), items }),
    );
  }

  @Post('hr/filings')
  recordHrFiling(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordHrFiling(u, {
        kind: str(b.kind, 'kind', 20) as never,
        companyId: str(b.companyId, 'companyId', 80),
        personId: b.personId == null ? null : str(b.personId, 'personId', 80),
        period: str(b.period, 'period', 20),
        ref: str(b.ref, 'ref', 80),
        filedOn: date(b.filedOn, 'filedOn'),
      }),
    );
  }

  @Get('hr/ea')
  eaDraft(@UserId() uid: string, @Query('companyId') companyId: string, @Query('year') year: string) {
    return this.db.asUser(uid, (svc, u) => svc.eaDraft(u, str(companyId, 'companyId', 80), str(year, 'year', 4)));
  }

  @Get('hr/register')
  employeeRegister(@UserId() uid: string, @Query('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.employeeRegister(u, str(companyId, 'companyId', 80)));
  }

  @Post('hr/people/:personId/probation')
  decideProbation(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    const decision = str(b.decision, 'decision', 10);
    if (decision !== 'confirm' && decision !== 'extend') throw new BadRequestException('decision must be confirm or extend');
    return this.db.asUser(uid, (svc, u) =>
      svc.decideProbation(
        u,
        personId.slice(0, 80),
        decision,
        b.newEndsOn == null ? null : date(b.newEndsOn, 'newEndsOn'),
        b.note == null ? '' : str(b.note, 'note', 500),
      ),
    );
  }

  @Get('hr/people/:personId/leaving-guide')
  leavingGuide(@UserId() uid: string, @Param('personId') personId: string) {
    return this.db.asUser(uid, (svc, u) => svc.leavingGuide(u, personId.slice(0, 80)));
  }

  // Part N14: HR saves the final pay it checked (a reason on any change to Prima's working).
  @Post('hr/people/:personId/final-pay')
  setFinalPay(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.setFinalPay(u, personId.slice(0, 80), b ?? {}));
  }

  // Staff movement (Fauzan, 3 Nov 2026): promotion, transfer to another group company, secondment.
  @Get('hr/movements')
  staffMovements(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffMovements(u));
  }

  @Post('hr/movements')
  prepareStaffMovement(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = b.kind;
    if (kind !== 'promotion' && kind !== 'transfer' && kind !== 'secondment') throw new BadRequestException('kind is not valid');
    const opt = (v: unknown, n: string, max: number) => (v == null || v === '' ? null : str(v, n, max));
    if (b.basicPay != null && typeof b.basicPay !== 'number') throw new BadRequestException('basicPay must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.prepareStaffMovement(u, {
        personId: str(b.personId, 'personId', 100),
        kind,
        toCompanyId: opt(b.toCompanyId, 'toCompanyId', 80),
        effectiveOn: str(b.effectiveOn, 'effectiveOn', 10),
        reason: str(b.reason, 'reason', 500),
        jobTitle: opt(b.jobTitle, 'jobTitle', 80),
        department: opt(b.department, 'department', 60),
        reportsTo: opt(b.reportsTo, 'reportsTo', 80),
        basicPay: (b.basicPay as number | null | undefined) ?? null,
        branchId: opt(b.branchId, 'branchId', 80),
        staffNo: opt(b.staffNo, 'staffNo', 20),
        until: opt(b.until, 'until', 10),
      }),
    );
  }

  @Post('hr/movements/:id/step')
  staffMovementStep(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.staffMovementStep(u, id.slice(0, 120), b.approve as boolean, str(b.note ?? '', 'note', 500)),
    );
  }

  /** Apply approved movements whose date has come (HR or the CEO); each applies once, failures are kept for a retry. */
  @Post('hr/movements/apply-due')
  applyDueStaffMovements(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.applyDueStaffMovements(u));
  }

  /** Login handovers after a transfer: no pay or reasons (IT, HR, the HR Director and the CEO). */
  @Get('login-handovers')
  loginHandovers(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.loginHandovers(u));
  }

  @Post('hr/movements/:id/login/authorise')
  authoriseMovementLogin(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.authoriseMovementLogin(u, id.slice(0, 120), b.approve as boolean, str(b.note ?? '', 'note', 300)),
    );
  }

  @Post('hr/movements/:id/login/confirm')
  confirmMovementLogin(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.confirmMovementLogin(u, id.slice(0, 120), str(b.note ?? '', 'note', 300)));
  }

  @Post('hr/movements/:id/apply')
  applyStaffMovement(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.applyStaffMovement(u, id.slice(0, 120)));
  }

  @Post('hr/movements/:id/cancel')
  cancelStaffMovement(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.cancelStaffMovement(u, id.slice(0, 120), str(b.note ?? '', 'note', 500)));
  }

  /** P111: HR changes one office staff member's job title (designation) with a reason; the staff list's bulk action calls it once per person. */
  @Post('hr/people/:personId/job-title')
  changeStaffJobTitle(@UserId() uid: string, @Param('personId') personId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.changeStaffJobTitle(u, personId.slice(0, 80), {
        jobTitle: str(b.jobTitle, 'jobTitle', 80),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Get('vacancies')
  vacancies(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.vacancies(u));
  }

  @Post('vacancies')
  raiseVacancy(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const num = (v: unknown, n: string) => {
      if (v == null) return null;
      if (typeof v !== 'number') throw new BadRequestException(`${n} must be a number`);
      return v;
    };
    if (typeof b.headcount !== 'number') throw new BadRequestException('headcount must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.raiseVacancy(u, {
        companyId: str(b.companyId, 'companyId', 80),
        title: str(b.title, 'title', 80),
        department: b.department == null ? '' : str(b.department, 'department', 60),
        headcount: b.headcount as number,
        reason: str(b.reason, 'reason', 500),
        payFrom: num(b.payFrom, 'payFrom'),
        payTo: num(b.payTo, 'payTo'),
        category: b.category == null ? undefined : (str(b.category, 'category', 10) as never),
        state: b.state == null ? null : str(b.state, 'state', 40),
      }),
    );
  }

  // Applicants for a vacancy (Fauzan, 5 Nov 2026): HR only, behind the applicants wall.
  @Get('vacancies/:id/applicants')
  applicants(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.applicants(u, id.slice(0, 80)));
  }

  @Post('vacancies/:id/applicants')
  addApplicant(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addApplicant(u, id.slice(0, 80), {
        name: str(b.name, 'name', 80),
        phone: b.phone == null ? '' : str(b.phone, 'phone', 20),
        email: b.email == null ? '' : str(b.email, 'email', 120),
        source: str(b.source, 'source', 20) as never,
        appliedOn: str(b.appliedOn, 'appliedOn', 10),
      }),
    );
  }

  /** Flow gaps batch 4 (29 Nov 2026): link a hired applicant to the staff record HR added, with the start day. */
  @Post('applicants/:id/link')
  linkHiredApplicant(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.linkHiredApplicant(u, id.slice(0, 120), {
        personId: b?.personId == null ? undefined : str(b.personId, 'personId', 120),
        staffNo: b?.staffNo == null ? undefined : str(b.staffNo, 'staffNo', 40),
        startOn: date(b?.startOn, 'startOn'),
      }),
    );
  }

  @Post('applicants/:id/:status')
  applicantStep(@UserId() uid: string, @Param('id') id: string, @Param('status') status: string, @Body() b: Record<string, unknown>) {
    if (!['shortlisted', 'interview', 'offered', 'hired', 'rejected', 'withdrawn'].includes(status))
      throw new BadRequestException('Unknown step');
    return this.db.asUser(uid, (svc, u) =>
      svc.applicantStep(
        u,
        id.slice(0, 120),
        status as never,
        b.note == null ? '' : str(b.note, 'note', 300),
        b.interviewAt == null ? null : str(b.interviewAt, 'interviewAt', 40),
      ),
    );
  }

  // Company job pages (Fauzan, 2 Dec 2026): the company head links the company's Facebook, LinkedIn and JobStreet pages.
  @Post('companies/:id/job-pages')
  setCompanyJobPages(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const opt = (v: unknown, n: string) => (v == null ? '' : str(v, n, 300));
    return this.db.asUser(uid, (svc, u) =>
      svc.setCompanyJobPages(u, id.slice(0, 80), {
        facebook: opt(b.facebook, 'facebook'),
        linkedin: opt(b.linkedin, 'linkedin'),
        jobstreet: opt(b.jobstreet, 'jobstreet'),
        reason: opt(b.reason, 'reason'),
      }),
    );
  }

  // Job posts for open vacancies (rule HR-JOB-ADVERT, Fauzan 5 Nov 2026). 'send' posts to connected Facebook and LinkedIn
  // pages (job-ads-publish.ts, off unless JOB_ADS_PUBLISH=true).
  @Post('vacancies/:id/advert/:action')
  advertStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    if (!['draft', 'submit', 'approve', 'return', 'record_posted', 'withdraw', 'send'].includes(action))
      throw new BadRequestException('Unknown step');
    const opt = (v: unknown, n: string, max: number) => (v == null ? undefined : str(v, n, max));
    if (b.version != null && (typeof b.version !== 'number' || !Number.isInteger(b.version)))
      throw new BadRequestException('version must be a whole number');
    if (
      b.channels != null &&
      (!Array.isArray(b.channels) || b.channels.length > 10 || b.channels.some((c) => typeof c !== 'string' || c.length > 20))
    ) {
      throw new BadRequestException('channels must be a list of channel names');
    }
    return this.db.asUser(uid, (svc, u) =>
      svc.advertStep(u, id.slice(0, 80), action as never, {
        text: opt(b.text, 'text', 3000),
        channels: b.channels as string[] | undefined,
        applyHow: opt(b.applyHow, 'applyHow', 200),
        closingDate: b.closingDate == null ? null : str(b.closingDate, 'closingDate', 10),
        note: opt(b.note, 'note', 500),
        channel: opt(b.channel, 'channel', 20),
        link: opt(b.link, 'link', 300),
        where: opt(b.where, 'where', 120),
        version: b.version as number | undefined,
        checked: b.checked === true,
      }),
    );
  }

  @Post('vacancies/:id/:action')
  vacancyStep(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    if (!['ceo_approve', 'ceo_refuse', 'sign', 'close', 'perkeso_vacancy', 'perkeso_filled'].includes(action))
      throw new BadRequestException('Unknown step');
    return this.db.asUser(uid, (svc, u) =>
      svc.vacancyStep(u, id.slice(0, 80), action as never, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  // HR Phase 3, slice 3E (Fauzan, 2 Nov 2026): each staff member's HR file, discipline and sexual harassment inquiry.
  @Get('hr/cases')
  hrCases(@UserId() uid: string, @Query('personId') personId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrCases(u, personId ? str(personId, 'personId', 80) : undefined));
  }

  @Post('hr/cases')
  openHrCase(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.openHrCase(u, {
        personId: str(b.personId, 'personId', 80),
        kind: str(b.kind, 'kind', 30) as never,
        title: str(b.title, 'title', 120),
        complainantId: b.complainantId == null ? null : str(b.complainantId, 'complainantId', 80),
        receivedOn: date(b.receivedOn, 'receivedOn'),
        note: b.note == null ? '' : str(b.note, 'note', 2000),
      }),
    );
  }

  @Post('hr/cases/:id/steps')
  hrCaseStep(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const panelIds =
      b.panelIds == null ? undefined : Array.isArray(b.panelIds) ? b.panelIds.slice(0, 10).map((x) => str(x, 'panelIds', 80)) : undefined;
    if (b.proven != null && typeof b.proven !== 'boolean') throw new BadRequestException('proven must be true or false');
    if (b.suspensionDays != null && typeof b.suspensionDays !== 'number') throw new BadRequestException('suspensionDays must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.hrCaseStep(u, id.slice(0, 80), {
        kind: str(b.kind, 'kind', 40) as never,
        note: b.note == null ? '' : str(b.note, 'note', 2000),
        replyDue: b.replyDue == null ? null : date(b.replyDue, 'replyDue'),
        panelIds,
        hearingOn: b.hearingOn == null ? null : date(b.hearingOn, 'hearingOn'),
        proven: (b.proven as boolean | undefined) ?? null,
        outcome: b.outcome == null ? null : (str(b.outcome, 'outcome', 20) as never),
        suspensionDays: (b.suspensionDays as number | undefined) ?? null,
        lang: b.lang == null ? null : (str(b.lang, 'lang', 4) as never),
        appealResult: b.appealResult == null ? null : (str(b.appealResult, 'appealResult', 20) as never),
        variedTo: b.variedTo == null ? null : (str(b.variedTo, 'variedTo', 20) as never),
      }),
    );
  }

  // HR Phase 3, office OSH (Fauzan, 2 Nov 2026): the OSH coordinator, office risk assessments and DOSH reports.
  @Get('hr/osh')
  officeOsh(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.officeOsh(u));
  }

  // C8: HR lets a coordinator outside HR see the accident card (off by default).
  @Post('hr/osh/coordinator-sees')
  setOshCoordinatorSees(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the change as an object');
    return this.db.asUser(uid, (svc, u) => svc.setOshCoordinatorSees(u, b));
  }

  // C7: Arms Control makes the vault RFID scan compulsory or optional (optional by default).
  @Post('arms/rfid-required')
  setArmsRfidRequired(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the change as an object');
    return this.db.asUser(uid, (svc, u) => svc.setArmsRfidRequired(u, b));
  }

  @Post('hr/osh/coordinator')
  appointOshCoordinator(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.appointOshCoordinator(u, {
        companyId: str(b.companyId, 'companyId', 80),
        personId: str(b.personId, 'personId', 80),
        appointedOn: date(b.appointedOn, 'appointedOn'),
        trainingRef: b.trainingRef == null ? null : str(b.trainingRef, 'trainingRef', 120),
        note: b.note == null ? '' : str(b.note, 'note', 500),
      }),
    );
  }

  @Post('hr/osh/assessments')
  recordOfficeAssessment(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (typeof b.hazards !== 'number' || typeof b.highRisks !== 'number')
      throw new BadRequestException('hazards and highRisks must be numbers');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordOfficeAssessment(u, {
        companyId: str(b.companyId, 'companyId', 80),
        workplace: str(b.workplace, 'workplace', 120),
        assessedOn: date(b.assessedOn, 'assessedOn'),
        hazards: b.hazards as number,
        highRisks: b.highRisks as number,
        controls: b.controls == null ? '' : str(b.controls, 'controls', 1000),
      }),
    );
  }

  @Post('hr/osh/incidents')
  reportOshIncident(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (typeof b.serious !== 'boolean') throw new BadRequestException('serious must be true or false');
    return this.db.asUser(uid, (svc, u) =>
      svc.reportOshIncident(u, {
        companyId: str(b.companyId, 'companyId', 80),
        incident: str(b.incident, 'incident', 30) as never,
        occurredOn: date(b.occurredOn, 'occurredOn'),
        personId: b.personId == null ? null : str(b.personId, 'personId', 80),
        serious: b.serious as boolean,
        description: str(b.description, 'description', 1500),
      }),
    );
  }

  @Post('hr/osh/incidents/:id/report')
  recordOshReport(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordOshReport(u, id.slice(0, 80), { reportedOn: date(b.reportedOn, 'reportedOn'), ref: str(b.ref, 'ref', 80) }),
    );
  }

  // HR Phase 3, slice 3F (Fauzan, 2 Nov 2026): training, appraisals, policy acknowledgements.
  // Guard training and legal papers: HR and the guard's company head (Fauzan, 2 Nov 2026).
  @Get('hr/guard-training')
  guardTraining(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardTraining(u));
  }

  @Post('hr/guard-training/papers')
  recordGuardPaper(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordGuardPaper(u, {
        personId: str(b.personId, 'personId', 80),
        type: str(b.type, 'type', 30) as never,
        number: str(b.number, 'number', 60),
        issuedOn: date(b.issuedOn, 'issuedOn'),
        expiresOn: b.expiresOn == null ? null : date(b.expiresOn, 'expiresOn'),
      }),
    );
  }

  // Group employment history (Fauzan, 4 Nov 2026): one person across the group's companies, each record kept separate.
  @Get('hr/history/board')
  groupHistoryBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.groupHistoryBoard(u));
  }

  @Get('hr/history/person/:personId')
  groupHistory(@UserId() uid: string, @Param('personId') personId: string) {
    return this.db.asUser(uid, (svc, u) => svc.groupHistory(u, personId.slice(0, 80)));
  }

  /** By IC or passport in the body (never in the address, so it stays out of logs). */
  @Post('hr/history/lookup')
  historyLookup(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.historyLookup(u, { idFull: str(b.idFull, 'idFull', 30), nationality: str(b.nationality, 'nationality', 2) as never }),
    );
  }

  @Post('hr/history/mark')
  markByLookup(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.markByLookup(u, {
        idFull: str(b.idFull, 'idFull', 30),
        nationality: str(b.nationality, 'nationality', 2) as never,
        status: str(b.status, 'status', 20) as never,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('hr/history/link-existing')
  linkExistingRecords(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.linkExistingRecords(u));
  }

  @Post('hr/history/rehire')
  setRehire(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setRehire(u, {
        personId: str(b.personId, 'personId', 80),
        status: str(b.status, 'status', 20) as never,
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('hr/history/link')
  linkHistory(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.linkHistory(u, {
        personId: str(b.personId, 'personId', 80),
        toPersonId: str(b.toPersonId, 'toPersonId', 80),
        reason: str(b.reason, 'reason', 500),
      }),
    );
  }

  @Post('hr/history/separate')
  separateHistory(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.separateHistory(u, { personId: str(b.personId, 'personId', 80), reason: str(b.reason, 'reason', 500) }),
    );
  }

  @Post('hr/history/old-employment')
  addOldEmployment(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addOldEmployment(u, {
        personId: str(b.personId, 'personId', 80),
        companyId: str(b.companyId, 'companyId', 80),
        role: str(b.role, 'role', 20) as never,
        jobTitle: b.jobTitle == null ? null : str(b.jobTitle, 'jobTitle', 80),
        from: date(b.from, 'from'),
        to: date(b.to, 'to'),
        ended: str(b.ended, 'ended', 20) as never,
        sourceRef: str(b.sourceRef, 'sourceRef', 120),
      }),
    );
  }

  @Post('hr/history/carry-paper')
  carryHistoryPaper(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.carryHistoryPaper(u, { personId: str(b.personId, 'personId', 80), credentialId: str(b.credentialId, 'credentialId', 120) }),
    );
  }

  @Get('hr/training')
  trainingRecords(@UserId() uid: string, @Query('personId') personId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.trainingRecords(u, personId ? str(personId, 'personId', 80) : undefined));
  }

  @Post('hr/training')
  recordTraining(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (typeof b.hours !== 'number') throw new BadRequestException('hours must be a number');
    if (b.cost != null && typeof b.cost !== 'number') throw new BadRequestException('cost must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.recordTraining(u, {
        personId: str(b.personId, 'personId', 80),
        course: str(b.course, 'course', 160),
        provider: b.provider == null ? '' : str(b.provider, 'provider', 120),
        from: date(b.from, 'from'),
        to: date(b.to, 'to'),
        hours: b.hours as number,
        cost: (b.cost as number | undefined) ?? null,
        hrdRef: b.hrdRef == null ? null : str(b.hrdRef, 'hrdRef', 80),
        certificateRef: b.certificateRef == null ? null : str(b.certificateRef, 'certificateRef', 80),
      }),
    );
  }

  @Get('hr/appraisals')
  appraisals(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.appraisals(u));
  }

  @Post('hr/appraisals')
  openAppraisal(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.openAppraisal(u, {
        personId: str(b.personId, 'personId', 80),
        year: str(b.year, 'year', 4),
        appraiserId: str(b.appraiserId, 'appraiserId', 80),
      }),
    );
  }

  @Post('hr/appraisals/:id/rate')
  rateAppraisal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.rating !== 'number') throw new BadRequestException('rating must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.rateAppraisal(u, id.slice(0, 80), {
        rating: b.rating as number,
        strengths: b.strengths == null ? '' : str(b.strengths, 'strengths', 2000),
        improve: b.improve == null ? '' : str(b.improve, 'improve', 2000),
        trainingNeeds: b.trainingNeeds == null ? '' : str(b.trainingNeeds, 'trainingNeeds', 1000),
      }),
    );
  }

  @Post('hr/appraisals/:id/comment')
  commentAppraisal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.commentAppraisal(u, id.slice(0, 80), b.comment == null ? '' : str(b.comment, 'comment', 2000)),
    );
  }

  @Post('hr/appraisals/:id/close')
  closeAppraisal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.closeAppraisal(u, id.slice(0, 80), b.note == null ? '' : str(b.note, 'note', 1000)));
  }

  @Get('hr/policies')
  hrPolicies(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrPolicies(u));
  }

  @Post('hr/policies')
  publishPolicy(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.publishPolicy(u, {
        id: b.id == null ? null : str(b.id, 'id', 80),
        kind: str(b.kind, 'kind', 20) as never,
        title: str(b.title, 'title', 160),
        body: str(b.body, 'body', 20000),
        audience: b.audience == null ? undefined : (str(b.audience, 'audience', 10) as never),
        material: b.material == null ? undefined : b.material === true,
        scope: policyScope(b.scope),
        copies: Array.isArray(b.copies) ? b.copies.slice(0, 12).map((c, i) => policyCopy(c, `copies[${i}]`)) : undefined,
      }),
    );
  }

  /** HR adds or replaces one translation of the current version (IWAY finding, Fauzan 6 Nov 2026). */
  @Post('hr/policies/:id/copies')
  addPolicyCopy(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.addPolicyCopy(u, id.slice(0, 80), policyCopy(b, 'copy')));
  }

  /** HR records the language a staff member reads best. */
  @Post('hr/people/:id/mother-tongue')
  setMotherTongue(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.setMotherTongue(u, id.slice(0, 80), str(b.lang, 'lang', 4) as never));
  }

  /** An officer, OM, company manager or HR records the guards who acknowledged a policy at a briefing. */
  @Post('hr/policies/:id/briefing')
  recordBriefingAcks(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const ids = Array.isArray(b.personIds) ? b.personIds.slice(0, 80).map((x, i) => str(x, `personIds[${i}]`, 80)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.recordBriefingAcks(
        u,
        id.slice(0, 80),
        ids,
        b.ref == null ? '' : str(b.ref, 'ref', 300),
        b.lang == null ? null : (str(b.lang, 'lang', 4) as never),
      ),
    );
  }

  /** Screening case files: HR works them, the HR Director decides, the CEO and ACT read. */
  @Get('hr/screening')
  screeningBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.screening.board(u));
  }

  @Post('hr/screening/:id/repeat')
  screeningRepeat(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.screening.repeat(u, id.slice(0, 80)));
  }

  @Post('hr/screening/:action')
  screeningAct(@UserId() uid: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.screening.act(u, action.slice(0, 20), b ?? {}));
  }

  @Get('hr/legal')
  hrLegalChecks(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrLegalChecks(u));
  }

  @Post('hr/legal/:id')
  updateHrLegalCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.updateHrLegalCheck(u, id.slice(0, 60), {
        status: str(b.status, 'status', 20) as never,
        directorId: b.directorId == null ? null : str(b.directorId, 'directorId', 80),
        note: b.note == null ? '' : str(b.note, 'note', 1000),
      }),
    );
  }

  @Get('hr/overtime')
  staffOvertime(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffOvertime(u));
  }

  @Post('hr/overtime')
  setStaffOvertime(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const ids = Array.isArray(b.personIds) ? b.personIds.slice(0, 2000).map((x, i) => str(x, `personIds[${i}]`, 80)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.setStaffOvertime(u, {
        enabled: b.enabled === true,
        normal: Number(b.normal),
        restDay: Number(b.restDay),
        publicHoliday: Number(b.publicHoliday),
        personIds: ids,
        comment: b.comment == null ? '' : str(b.comment, 'comment', 500),
      }),
    );
  }

  @Post('hr/overtime/preview')
  overtimePreview(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.overtimePreview(u, { personId: str(b.personId, 'personId', 80), hours: Number(b.hours), kind: str(b.kind, 'kind', 20) as never }),
    );
  }

  @Post('hr/policies/:id/acknowledge')
  acknowledgePolicy(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.acknowledgePolicy(u, id.slice(0, 80), b?.lang == null ? null : (str(b.lang, 'lang', 4) as never)),
    );
  }

  @Post('me/clock/in')
  staffClockIn(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.staffClockIn(u, phoneShot(b)));
  }

  @Post('me/clock/out')
  staffClockOut(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.staffClockOut(u, phoneShot(b)));
  }

  @Post('me/clock/ping')
  staffPing(@UserId() uid: string, @Body() b: { lat?: unknown; lng?: unknown; accuracyM?: unknown; capturedAt?: unknown }) {
    const lat = coord(b.lat);
    const lng = coord(b.lng);
    if (lat === null || lng === null) throw new BadRequestException('lat and lng are required');
    return this.db.asUser(uid, (svc, u) =>
      svc.staffPing(u, {
        lat,
        lng,
        accuracyM: coord(b.accuracyM),
        capturedAt: b.capturedAt == null ? undefined : str(b.capturedAt, 'capturedAt', 40),
      }),
    );
  }

  // P93: readings the phone kept while it had no signal, sent together (each placed inside the person's own clock session).
  // P97: with the phone's notes about its following (background, permission off, no signal), which explain gaps.
  @Post('me/clock/pings')
  staffPings(@UserId() uid: string, @Body() b: { readings?: unknown; notes?: unknown }) {
    const readings = b.readings == null && Array.isArray(b.notes) ? [] : b.readings;
    if (!Array.isArray(readings) || readings.length > 200) throw new BadRequestException('readings must be a list of up to 200');
    if (b.notes != null && (!Array.isArray(b.notes) || b.notes.length > 50))
      throw new BadRequestException('notes must be a list of up to 50');
    const notes = ((b.notes as unknown[] | undefined) ?? []).map((x, i) => {
      const n = (x ?? {}) as Record<string, unknown>;
      return { at: str(n.at, `notes[${i}].at`, 40), kind: str(n.kind, `notes[${i}].kind`, 20) as never };
    });
    const list = readings.map((x, i) => {
      const r = (x ?? {}) as Record<string, unknown>;
      const lat = coord(r.lat);
      const lng = coord(r.lng);
      if (lat === null || lng === null) throw new BadRequestException(`readings[${i}]: lat and lng are required`);
      return { lat, lng, accuracyM: coord(r.accuracyM), capturedAt: str(r.capturedAt, `readings[${i}].capturedAt`, 40) };
    });
    return this.db.asUser(uid, (svc, u) => svc.staffPings(u, list, notes));
  }

  @Get('staff-clock')
  staffClockBoard(@UserId() uid: string, @Query('date') d?: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffClockBoard(u, d ? date(d, 'date') : undefined));
  }

  /** Staff attendance for a month (Fauzan, 2 Dec 2026): same people as the staff clock board. */
  @Get('staff-attendance')
  staffAttendanceMonth(@UserId() uid: string, @Query('month') m?: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffAttendanceMonth(u, typeof m === 'string' ? m.slice(0, 7) : undefined));
  }

  @Get('staff-clock/:id')
  staffClockDetail(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffClockDetail(u, id.slice(0, 80)));
  }

  // Working from home (Fauzan, 27 Oct 2026)
  @Get('me/remote')
  myRemote(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myRemote(u));
  }

  @Post('me/remote/apply')
  remoteApply(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const p = (b.place ?? {}) as Record<string, unknown>;
    const lat = coord(p.lat);
    const lng = coord(p.lng);
    if (lat === null || lng === null) throw new BadRequestException('place lat and lng are required');
    const list: unknown = b.days;
    if (!Array.isArray(list)) throw new BadRequestException('days must be a list');
    const days = list.filter((d): d is number => typeof d === 'number').slice(0, 7);
    return this.db.asUser(uid, (svc, u) =>
      svc.remoteApply(u, {
        days,
        from: date(b.from, 'from'),
        to: b.to == null || b.to === '' ? null : date(b.to, 'to'),
        reason: str(b.reason, 'reason', 500),
        place: { label: p.label == null ? '' : str(p.label, 'label', 80), lat, lng },
        noticeAccepted: b.noticeAccepted === true,
      }),
    );
  }

  @Post('me/remote/plan')
  remotePlan(@UserId() uid: string, @Body() b: { tasks?: unknown }) {
    if (!Array.isArray(b.tasks)) throw new BadRequestException('tasks must be a list');
    const tasks = b.tasks.slice(0, 20).map((t, i) => str(t, `tasks[${i}]`, 200));
    return this.db.asUser(uid, (svc, u) => svc.remotePlan(u, tasks));
  }

  @Post('me/remote/tasks/:id')
  remoteTask(@UserId() uid: string, @Param('id') id: string, @Body() b: { done?: unknown; output?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.remoteTask(u, id.slice(0, 20), b.done === true, b.output == null ? '' : str(b.output, 'output', 300)),
    );
  }

  @Post('me/remote/check-in')
  remoteCheckIn(@UserId() uid: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.remoteCheckIn(u, str(b.note, 'note', 300)));
  }

  @Post('me/remote/report')
  remoteReport(@UserId() uid: string, @Body() b: { summary?: unknown; blockers?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.remoteReport(u, {
        summary: str(b.summary, 'summary', 2000),
        blockers: b.blockers == null ? '' : str(b.blockers, 'blockers', 1000),
      }),
    );
  }

  @Get('remote')
  remoteBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.remoteBoard(u));
  }

  @Post('remote/:id/decide')
  remoteDecide(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.remoteDecide(u, id.slice(0, 80), b.approve === true, b.note == null ? '' : str(b.note, 'note', 1000)),
    );
  }

  @Post('remote/:id/end')
  remoteEnd(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.remoteEnd(u, id.slice(0, 80), b.note == null ? '' : str(b.note, 'note', 1000)));
  }

  @Post('remote-days/:id/review')
  remoteReview(@UserId() uid: string, @Param('id') id: string, @Body() b: { verdict?: unknown; note?: unknown }) {
    if (b.verdict !== 'accepted' && b.verdict !== 'queried') throw new BadRequestException('verdict must be accepted or queried');
    const verdict = b.verdict;
    return this.db.asUser(uid, (svc, u) => svc.remoteReview(u, id.slice(0, 80), verdict, b.note == null ? '' : str(b.note, 'note', 1000)));
  }

  /** Since you were away (idea 7, Fauzan 12 Dec 2026): new and finished items since the last sign-in, then kept. */
  @Post('me/since-away')
  sinceAway(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.sinceAway(u));
  }

  // A13 (Fitri package): staff choose their email and Teams alerts.
  @Get('me/alert-prefs')
  myAlertPrefs(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myAlertPrefs(u));
  }

  @Post('me/alert-prefs')
  setMyAlertPrefs(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || typeof b.digest !== 'boolean' || !Array.isArray(b.muted))
      throw new BadRequestException('digest must be true or false and muted a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.setMyAlertPrefs(u, {
        digest: b.digest as boolean,
        muted: (b.muted as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 60),
      }),
    );
  }

  // A8 (Fitri package): equipment warranty claims for IT assets and issued store items.
  @Get('warranty-claims')
  warrantyBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.warrantyBoard(u));
  }

  @Post('warranty-claims')
  reportWarrantyFault(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('body must be an object');
    const source = b.source === 'it_asset' || b.source === 'stock' ? b.source : null;
    if (!source) throw new BadRequestException('source must be it_asset or stock');
    return this.db.asUser(uid, (svc, u) =>
      svc.reportWarrantyFault(u, {
        source,
        itemId: str(b.itemId, 'itemId', 160),
        fault: str(b.fault, 'fault', 500),
        faultOn: date(b.faultOn, 'faultOn'),
        proof: proofList(b.proof),
      }),
    );
  }

  @Post('warranty-claims/:id/check')
  checkWarrantyClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.checkWarrantyClaim(u, id.slice(0, 120), {
        supplier: str(b?.supplier, 'supplier', 120),
        warrantyTo: b?.warrantyTo ? date(b.warrantyTo, 'warrantyTo') : null,
        note: b?.note == null ? '' : str(b.note, 'note', 300),
        proof: proofList(b?.proof),
      }),
    );
  }

  @Post('warranty-claims/:id/send')
  sendWarrantyClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.sendWarrantyClaim(u, id.slice(0, 120), { on: date(b?.on, 'on'), supplierRef: str(b?.supplierRef, 'supplierRef', 80) }),
    );
  }

  @Post('warranty-claims/:id/close')
  closeWarrantyClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const result = (['repaired', 'replaced', 'refused'] as const).find((r) => r === b?.result);
    if (!result) throw new BadRequestException('result must be repaired, replaced or refused');
    return this.db.asUser(uid, (svc, u) =>
      svc.closeWarrantyClaim(u, id.slice(0, 120), {
        result,
        note: str(b.note, 'note', 300),
        replacementSerial: b.replacementSerial == null ? null : str(b.replacementSerial, 'replacementSerial', 80),
      }),
    );
  }

  // A9 (Fitri package): office staff overtime claims, paid only while HR has overtime on for the person (rule HR-OT).
  @Get('me/overtime')
  myOtClaims(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myOtClaims(u));
  }

  @Post('me/overtime')
  requestOtClaim(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object') throw new BadRequestException('body must be an object');
    const kind = (['normal', 'restDay', 'publicHoliday'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be normal, restDay or publicHoliday');
    if (typeof b.hours !== 'number') throw new BadRequestException('hours must be a number');
    return this.db.asUser(uid, (svc, u) =>
      svc.requestOtClaim(u, { date: date(b.date, 'date'), hours: b.hours as number, kind, reason: str(b.reason, 'reason', 300) }),
    );
  }

  @Post('me/overtime/:id/cancel')
  cancelOtClaim(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.cancelOtClaim(u, id.slice(0, 160)));
  }

  @Post('overtime/:id/decide')
  decideOtClaim(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.decideOtClaim(u, id.slice(0, 160), b.approve === true, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  // Time slip (Fauzan, 4 Nov 2026, rule HR-TIME-SLIP)
  @Get('me/time-slips')
  myTimeSlips(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myTimeSlips(u));
  }

  @Post('me/time-slips')
  requestTimeSlip(
    @UserId() uid: string,
    @Body() b: { date?: unknown; from?: unknown; to?: unknown; reason?: unknown; purpose?: unknown; place?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.requestTimeSlip(u, {
        date: date(b.date, 'date'),
        from: str(b.from, 'from', 5),
        to: str(b.to, 'to', 5),
        reason: str(b.reason, 'reason', 300),
        purpose: b.purpose === 'official' ? 'official' : 'personal',
        place: b.purpose === 'official' ? str(b.place, 'place', 160) : undefined,
      }),
    );
  }

  @Post('me/time-slips/:id/cancel')
  cancelTimeSlip(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.cancelTimeSlip(u, id.slice(0, 120)));
  }

  @Get('time-slips')
  timeSlipBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.timeSlipBoard(u));
  }

  @Post('time-slips/:id/decide')
  decideTimeSlip(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.decideTimeSlip(u, id.slice(0, 120), b.approve === true, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  @Post('time-slips/:id/seen')
  seenTimeSlip(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.seenTimeSlip(u, id.slice(0, 120)));
  }

  @Post('time-slips/settings')
  setTimeSlipApprover(@UserId() uid: string, @Body() b: { approver?: unknown; note?: unknown }) {
    if (b.approver !== 'head' && b.approver !== 'hr') throw new BadRequestException('approver must be head or hr');
    const approver = b.approver;
    return this.db.asUser(uid, (svc, u) => svc.setTimeSlipApprover(u, approver, str(b.note, 'note', 300)));
  }

  // Remote and branch work plan (Fauzan, 27 Oct 2026).
  @Get('me/work')
  myWork(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.myWork(u));
  }

  @Post('me/work/check-in')
  workCheckIn(@UserId() uid: string, @Body() b: { where?: unknown; hours?: unknown; priorities?: unknown; support?: unknown }) {
    const where = b.where;
    if (where !== 'office' && where !== 'home' && where !== 'branch' && where !== 'field')
      throw new BadRequestException('where must be office, home, branch or field');
    if (!Array.isArray(b.priorities) || b.priorities.length > 3) throw new BadRequestException('priorities must be a list of up to 3');
    const priorities = b.priorities.map((x, i) => str(x, `priorities[${i}]`, 160));
    return this.db.asUser(uid, (svc, u) =>
      svc.workCheckIn(u, {
        where,
        hours: str(b.hours, 'hours', 20),
        priorities,
        support: b.support == null ? '' : str(b.support, 'support', 300),
      }),
    );
  }

  @Post('work/tasks')
  workTaskAdd(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskAdd(u, {
        userId: str(b.userId, 'userId', 80),
        title: str(b.title, 'title', 200),
        doneMeans: b.doneMeans == null ? '' : str(b.doneMeans, 'doneMeans', 500),
        dueAt: str(b.dueAt, 'dueAt', 40),
        priority: b.priority === 'high' ? 'high' : 'normal',
        source: b.source === 'meeting' ? 'meeting' : undefined,
      }),
    );
  }

  // Central Admin 5E: CEO instructions become tracked tasks; the weekly Director Office digest.
  @Get('ceo/instructions')
  ceoInstructions(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.ceoInstructions(u));
  }

  @Post('ceo/instructions')
  ceoInstruct(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.ceoInstruct(u, {
        userId: str(b.userId, 'userId', 80),
        title: str(b.title, 'title', 200),
        doneMeans: str(b.doneMeans, 'doneMeans', 500),
        dueAt: str(b.dueAt, 'dueAt', 40),
        priority: b.priority === 'normal' ? 'normal' : 'high',
      }),
    );
  }

  @Get('director/legal-flags')
  directorLegalFlags(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.directorLegalFlags(u));
  }

  @Get('director/digest')
  directorDigest(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.directorDigest(u));
  }

  @Post('work/tasks/:id/done')
  workTaskDone(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown; ref?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskDone(u, id.slice(0, 160), { note: str(b.note, 'note', 500), ref: b.ref == null ? '' : str(b.ref, 'ref', 120) }),
    );
  }

  @Post('work/tasks/:id/more-time')
  workTaskLate(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown; newDueAt?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskLate(u, id.slice(0, 160), { reason: str(b.reason, 'reason', 300), newDueAt: str(b.newDueAt, 'newDueAt', 40) }),
    );
  }

  @Post('work/tasks/:id/review')
  workTaskReview(@UserId() uid: string, @Param('id') id: string, @Body() b: { accept?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskReview(u, id.slice(0, 160), b.accept === true, b.note == null ? '' : str(b.note, 'note', 500)),
    );
  }

  /** Arisha's advice to the manager on moving or readjusting the team's work (Fauzan, 2 Nov 2026). Read only. */
  @Get('work/rebalance')
  async workRebalance(@UserId() uid: string) {
    const r = await this.db.asUser(uid, (svc, u) => svc.workRebalance(u));
    return { ...r, ai: rebalanceAiOn() && r.people.length > 0 };
  }

  /**
   * Ask Arisha AI about one rebalance case (Fauzan, 2 Nov 2026: "Use ai when needed. We use it in case basis").
   * Off unless WORK_REBALANCE_AI_ENABLED=true and Arisha AI itself is on. The service checks the manager, recomputes
   * the case, counts the daily cap and builds a pseudonymised brief; no tools are offered to the model, so it can only
   * answer in words. Names are put back only in the answer returned to the manager.
   */
  @Post('work/rebalance/ask-ai')
  async workRebalanceAskAi(@UserId() uid: string, @Body() b: { adviceId?: unknown }, @Req() req: AuthedRequest) {
    const provider = arishaProvider();
    if (!provider || !rebalanceAiOn()) throw new ServiceUnavailableException('Arisha AI is not switched on for rebalancing.');
    const adviceId = str(b?.adviceId, 'adviceId', 200);
    const { brief, labels } = await this.db.asUser(uid, (svc, u) => svc.workRebalanceAiCase(u, adviceId));
    try {
      const answer = await askArishaFor(provider, uid, req, { history: [], brief, tools: null });
      return { text: rebalanceAiNames(answer.text, labels).slice(0, 4000), source: 'Arisha AI (advice only; names were not sent)' };
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      if (e instanceof ArishaBusy) throw new HttpException(e.message, 429);
      if (e instanceof ArishaUnavailable) throw new ServiceUnavailableException(e.message);
      console.error('Rebalance AI request failed'); // Never log the brief or the answer.
      throw new ServiceUnavailableException('Arisha AI could not answer. The rule-based advice is still on the screen.');
    }
  }

  /** Delegate: the manager moves an open task to someone else in their line, with a reason. */
  @Post('work/tasks/:id/reassign')
  workTaskReassign(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { toUserId?: unknown; reason?: unknown; dueAt?: unknown; adviceId?: unknown; expectedVersion?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskReassign(u, id.slice(0, 160), {
        toUserId: str(b.toUserId, 'toUserId', 80),
        reason: str(b.reason, 'reason', 300),
        dueAt: b.dueAt == null || b.dueAt === '' ? null : str(b.dueAt, 'dueAt', 40),
        adviceId: b.adviceId == null ? null : str(b.adviceId, 'adviceId', 200),
        expectedVersion: b.expectedVersion == null ? null : str(b.expectedVersion, 'expectedVersion', 80),
      }),
    );
  }

  /** Readjust: the manager gives a new due time or priority on an open task, with a reason. */
  @Post('work/tasks/:id/adjust')
  workTaskAdjust(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { dueAt?: unknown; priority?: unknown; reason?: unknown; adviceId?: unknown; expectedVersion?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.workTaskAdjust(u, id.slice(0, 160), {
        dueAt: b.dueAt == null || b.dueAt === '' ? null : str(b.dueAt, 'dueAt', 40),
        priority: b.priority === 'high' ? 'high' : b.priority === 'normal' ? 'normal' : null,
        reason: str(b.reason, 'reason', 300),
        adviceId: b.adviceId == null ? null : str(b.adviceId, 'adviceId', 200),
        expectedVersion: b.expectedVersion == null ? null : str(b.expectedVersion, 'expectedVersion', 80),
      }),
    );
  }

  /** The person told about one COO accept or return marks that one notice seen (Fauzan, 31 Oct 2026). */
  @Post('coo-notices/:kind/:id/seen')
  seenCooNotice(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string, @Body() b: { noticeId?: unknown }) {
    if (kind !== 'work' && kind !== 'fwm') throw new BadRequestException('Unknown kind of notice.');
    return this.db.asUser(uid, (svc, u) => svc.seenCooNotice(u, kind, id.slice(0, 160), str(b.noticeId, 'noticeId', 200)));
  }

  @Post('me/work/help')
  helpAsk(@UserId() uid: string, @Body() b: { text?: unknown; taskId?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.helpAsk(u, { text: str(b.text, 'text', 500), taskId: b.taskId == null ? null : str(b.taskId, 'taskId', 160) }),
    );
  }

  @Post('work/help/:id/answer')
  helpAnswer(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.helpAnswer(u, id.slice(0, 160), str(b.text, 'text', 500)));
  }

  @Post('work/one-on-ones')
  oneOnOne(@UserId() uid: string, @Body() b: { userId?: unknown; notes?: unknown; agreed?: unknown }) {
    const agreed = Array.isArray(b.agreed) ? b.agreed.slice(0, 10).map((x, i) => str(x, `agreed[${i}]`, 200)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.oneOnOneRecord(u, { userId: str(b.userId, 'userId', 80), notes: str(b.notes, 'notes', 2000), agreed }),
    );
  }

  @Post('work/people/:id/playbook-signoff')
  playbookSignOff(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.playbookSignOff(u, id.slice(0, 80)));
  }

  @Get('work/team')
  teamWork(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.teamWork(u));
  }

  @Get('work/people/:id')
  personWork(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.personWork(u, id.slice(0, 80)));
  }

  @Get('work/summary')
  workSummary(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.workSummary(u));
  }

  @Post('work/planner/sync')
  plannerSync(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.plannerSync(u));
  }

  @Get('branch-work')
  branchWork(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.branchWork(u));
  }

  @Post('branch-work/:id/check')
  branchCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; items?: unknown; proof?: unknown }) {
    const kind = b.kind;
    if (kind !== 'daily' && kind !== 'weekly' && kind !== 'monthly') throw new BadRequestException('kind must be daily, weekly or monthly');
    if (!Array.isArray(b.items) || b.items.length > 20) throw new BadRequestException('items must be a list');
    const items = b.items.map((x: Record<string, unknown>, i) => ({
      key: str(x?.key, `items[${i}].key`, 40),
      ok: x?.ok === true,
      note: x?.note == null ? '' : str(x.note, `items[${i}].note`, 300),
    }));
    return this.db.asUser(uid, (svc, u) => svc.branchCheckSubmit(u, id.slice(0, 80), { kind, items, proof: proofOf(b.proof) }));
  }

  @Post('branch-work/:id/visit')
  branchVisit(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { kind?: unknown; result?: unknown; findings?: unknown; proof?: unknown },
  ) {
    const kind = b.kind;
    if (kind !== 'om' && kind !== 'rom' && kind !== 'act' && kind !== 'spot')
      throw new BadRequestException('kind must be om, rom, act or spot');
    return this.db.asUser(uid, (svc, u) =>
      svc.branchVisitRecord(u, id.slice(0, 80), {
        kind,
        result: b.result === 'issues' ? 'issues' : 'ok',
        findings: str(b.findings, 'findings', 2000),
        proof: proofOf(b.proof),
      }),
    );
  }

  @Get('people/:id/profile')
  profile(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.guardProfile(u, id));
  }

  @Get('leave')
  leave(
    @UserId() uid: string,
    @Query('companyId') companyId?: string,
    @Query('waiting') waiting?: string,
    @Query('status') status?: string,
  ) {
    if (companyId !== undefined && !/^[a-z0-9-]{1,40}$/.test(companyId)) throw new BadRequestException('companyId is not valid');
    return this.db.asUser(uid, (svc, u) =>
      svc.leaveRequests(u, { companyId, waiting: waiting === 'me' ? 'me' : undefined, status: status === 'all' ? 'all' : 'pending' }),
    );
  }

  @Post('leave')
  requestLeave(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      personId: b.personId == null ? null : str(b.personId, 'personId', 100),
      staffNo: b.staffNo == null ? null : str(b.staffNo, 'staffNo', 20),
      face: face(b.face),
      ...leaveRequestBody(b),
    };
    return this.db.asUser(uid, (svc, u) => svc.requestLeave(u, input));
  }

  @Post('leave/:id/decide')
  decideLeave(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    const approve = b.approve;
    const note = str(b.note ?? '', 'note', 1000);
    return this.db.asUser(uid, (svc, u) => svc.decideLeave(u, id, approve, note));
  }

  /** MC check with the clinic before the decision (rule LEAVE-MC-CHECK, Fauzan 30 Nov 2026). */
  @Post('leave/:id/mc-check')
  recordMcClinicCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { how: b.how, result: b.result, contact: str(b.contact ?? '', 'contact', 120), note: str(b.note ?? '', 'note', 300) };
    return this.db.asUser(uid, (svc, u) => svc.recordMcClinicCheck(u, id, input));
  }

  /** Flow gap 1 (Fauzan, 28 Nov 2026): withdraw a waiting request, cancel approved leave before it starts, or cut it short. */
  @Post('leave/:id/change')
  changeLeave(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const action = b.action;
    if (action !== 'withdrawn' && action !== 'cancelled' && action !== 'cut_short')
      throw new BadRequestException('action must be withdrawn, cancelled or cut_short');
    const note = str(b.note ?? '', 'note', 500);
    const lastDay = b.lastDay == null || b.lastDay === '' ? null : str(b.lastDay, 'lastDay', 10);
    return this.db.asUser(uid, (svc, u) => svc.changeLeave(u, id, action, { note, lastDay }));
  }

  /** B1 (Fauzan, 23 Nov 2026): HR records the Vice Chairman's answer on staff leave, with how he gave it and the proof. */
  @Post('leave/:id/vc-record')
  recordLeaveVc(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.recordVcConsent(u, 'leave', str(id, 'id', 120), vcRecordBody(b)));
  }

  /** B1: the same for a salary amount (basic pay or allowances). */
  @Post('pay-changes/:id/vc-record')
  recordPayVc(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.recordVcConsent(u, 'pay', str(id, 'id', 80), vcRecordBody(b)));
  }

  /** D1 (Fauzan, 23 Nov 2026): what the Chief of Staff hands to the Deputy or the HR Administrator. */
  @Get('hr/cos-cover')
  cosCover(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cosCoverView(u));
  }

  @Post('hr/cos-cover')
  setCosCover(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const to = Array.isArray(b.to) ? b.to.slice(0, 2).map((x) => str(x, 'to', 10)) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.setCosCover(u, {
        item: str(b.item ?? '', 'item', 30),
        to,
        until: b.until == null || b.until === '' ? null : str(b.until, 'until', 10),
        reason: str(b.reason ?? '', 'reason', 300),
      }),
    );
  }

  @Post('sites/:id/patrol-interval')
  patrolInterval(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const minutes = b.minutes === null ? null : Number(b.minutes);
    if (minutes !== null && !Number.isFinite(minutes)) throw new BadRequestException('minutes must be a number or null');
    const note = b.note === undefined || b.note === null ? '' : str(b.note, 'note', 200);
    return this.db.asUser(uid, (svc, u) => svc.setPatrolInterval(u, id, { minutes, note }));
  }

  /** Security, cleaning or both at a site (Fauzan, 12 Dec 2026). */
  @Post('sites/:id/services')
  siteServices(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const services = Array.isArray(b.services) ? b.services.slice(0, 2).map((x) => str(x, 'services', 20)) : [];
    const note = b.note === undefined || b.note === null ? '' : str(b.note, 'note', 200);
    return this.db.asUser(uid, (svc, u) => svc.setSiteServices(u, id, { services, note }));
  }

  /** OM, ROM, OGM or Operations Director sets a site's checkpoints and their NFC or QR tags (Fauzan, 9 Dec 2026). */
  @Post('sites/:id/checkpoints')
  saveCheckpoint(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      id: b.id == null ? null : str(b.id, 'id', 80),
      name: b.name == null ? '' : str(b.name, 'name', 80),
      tagCode: b.tagCode == null ? '' : str(b.tagCode, 'tagCode', 500),
      tagKind: b.tagKind == null ? '' : str(b.tagKind, 'tagKind', 4),
      clockPoint: b.clockPoint === true,
      lat: coord(b.lat),
      lng: coord(b.lng),
      radiusM: coord(b.radiusM),
      retireReason: b.retireReason == null ? null : str(b.retireReason, 'retireReason', 300),
    };
    return this.db.asUser(uid, (svc, u) => svc.saveCheckpoint(u, str(id, 'id', 80), input));
  }

  /** A site's patrol routes for a day: shared-phone locations and tag reads (Fauzan, 9 Dec 2026). */
  @Get('sites/:id/patrol-route')
  patrolRoute(@UserId() uid: string, @Param('id') id: string, @Query('date') d: string) {
    return this.db.asUser(uid, (svc, u) => svc.patrolRoute(u, str(id, 'id', 80), date(d, 'date')));
  }

  /** The approved street map tiles (OpenStreetMap, CMS_MAP_TILE_URL), or null: plain drawing. */
  @Get('map-tiles')
  mapTiles() {
    return cmsMapTiles();
  }

  @Get('sites/:id/roster')
  roster(@UserId() uid: string, @Param('id') id: string, @Query('from') from: string, @Query('days') days = '7') {
    const n = Math.min(Math.max(Number(days) || 7, 1), 31);
    return this.db.asUser(uid, (svc, u) => svc.roster(u, id, date(from, 'from'), n));
  }

  @Post('sites/:id/roster/publish')
  publish(@UserId() uid: string, @Param('id') id: string, @Body() b: { from?: unknown; to?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.publishRoster(u, id, date(b.from, 'from'), date(b.to, 'to')));
  }

  @Post('sites/:id/roster/shifts')
  addShifts(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      postId: str(b.postId, 'postId', 100),
      from: date(b.from, 'from'),
      days: Number(b.days),
      // No times: the post's own shift pattern.
      start: b.start == null || b.start === '' ? null : str(b.start, 'start', 5),
      end: b.end == null || b.end === '' ? null : str(b.end, 'end', 5),
      guards: b.guards == null || b.guards === '' ? null : Number(b.guards),
      skipSundays: typeof b.skipSundays === 'boolean' ? b.skipSundays : undefined,
    };
    return this.db.asUser(uid, (svc, u) => svc.addShifts(u, id, input));
  }

  @Get('shifts/:id/candidates')
  candidates(@UserId() uid: string, @Param('id') id: string, @Query('q') q = '') {
    return this.db.asUser(uid, (svc, u) => svc.candidates(u, id, String(q).slice(0, 100)));
  }

  @Post('shifts/:id/assign')
  assign(@UserId() uid: string, @Param('id') id: string, @Body() b: { personId?: unknown }) {
    const personId = b.personId === null ? null : str(b.personId, 'personId', 100);
    return this.db.asUser(uid, (svc, u) => svc.assignShift(u, id, personId));
  }

  @Get('companies/:id/attendance')
  attendance(@UserId() uid: string, @Param('id') id: string, @Query('date') d: string) {
    return this.db.asUser(uid, (svc, u) => svc.attendance(u, id, date(d, 'date')));
  }

  @Post('companies/:id/attendance/lock')
  lock(@UserId() uid: string, @Param('id') id: string, @Body() b: { date?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.lockAttendance(u, id, date(b.date, 'date')));
  }

  @Get('companies/:id/attendance/alerts')
  attendanceAlerts(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.attendanceAlerts(u, id));
  }

  @Post('attendance/follow-up')
  followUp(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const issue = b.issue as AttendanceIssue;
    const kind = b.kind as FollowUpKind;
    if (!ATT_ISSUES.includes(issue)) throw new BadRequestException('issue is not valid');
    if (!FOLLOW_UPS.includes(kind)) throw new BadRequestException('kind is not valid');
    const discipline = b.discipline == null ? null : (b.discipline as DisciplineStep);
    if (discipline && !DISCIPLINE.includes(discipline)) throw new BadRequestException('discipline is not valid');
    const input = {
      shiftId: b.shiftId == null ? null : str(b.shiftId, 'shiftId', 100),
      attendanceId: b.attendanceId == null ? null : str(b.attendanceId, 'attendanceId', 100),
      issue,
      kind,
      note: str(b.note ?? '', 'note', 1000),
      replacementPersonId: b.replacementPersonId == null ? null : str(b.replacementPersonId, 'replacementPersonId', 100),
      discipline,
      suspensionDays: typeof b.suspensionDays === 'number' ? b.suspensionDays : null,
      proof: proofList(b.proof),
    };
    return this.db.asUser(uid, (svc, u) => svc.followUpAttendance(u, input));
  }

  @Post('cases/:id/photos')
  casePhoto(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = evidence(b);
    return this.db.asUser(uid, (svc, u) => svc.addCasePhoto(u, id, input));
  }

  @Get('sites/:id/visits')
  siteVisits(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteVisits(u, id));
  }

  @Post('sites/:id/visits')
  startVisit(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { lat: coord(b.lat), lng: coord(b.lng), accuracyM: coord(b.accuracyM), purpose: str(b.purpose, 'purpose', 300) };
    return this.db.asUser(uid, (svc, u) => svc.startSiteVisit(u, id, input));
  }

  @Post('visits/:id/photos')
  visitPhoto(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = evidence(b);
    return this.db.asUser(uid, (svc, u) => svc.addVisitPhoto(u, id, input));
  }

  @Post('visits/:id/close')
  closeVisit(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const findings = str(b.findings, 'findings', 2000);
    return this.db.asUser(uid, (svc, u) => svc.closeSiteVisit(u, id, findings));
  }

  // ----- Offline site survey form (Fauzan, 4 Nov 2026): made on the phone with no signal, sent later -----
  @Get('site-surveys/setup')
  siteSurveySetup(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.setup(u));
  }

  @Get('site-surveys')
  siteSurveyBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.board(u));
  }

  @Get('site-surveys/:id')
  siteSurveyDetail(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.detail(u, id.slice(0, 60)));
  }

  /** The finished survey, without photo files; the service checks every field. Sending it again changes nothing. */
  @Post('site-surveys')
  siteSurveyReceive(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.receive(u, b));
  }

  @Post('site-surveys/:id/photos')
  siteSurveyPhoto(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.addPhoto(u, id.slice(0, 60), { n: b.n, image: b.image }));
  }

  @Post('site-surveys/:id/review')
  siteSurveyReview(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const outcome = (['accepted', 'returned'] as const).find((x) => x === b.outcome);
    if (!outcome) throw new BadRequestException('outcome must be accepted or returned');
    return this.db.asUser(uid, (svc, u) => svc.siteSurveys.review(u, id.slice(0, 60), outcome, str(b.reason ?? '', 'reason', 500)));
  }

  @Get('companies/:id/people/:pid/discipline')
  discipline(@UserId() uid: string, @Param('id') id: string, @Param('pid') pid: string) {
    return this.db.asUser(uid, (svc, u) => svc.disciplineHistory(u, id, pid));
  }

  /** Guard discipline appeals (IWAY finding, Fauzan 6 Nov 2026): the guard, the company or HR lodges; the HR Director or CEO decides. */
  @Get('discipline/appeals')
  disciplineAppeals(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.disciplineAppeals(u));
  }

  @Post('discipline/:id/appeal')
  lodgeDisciplineAppeal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.lodgeDisciplineAppeal(u, id.slice(0, 120), {
        grounds: str(b.grounds ?? '', 'grounds', 2000),
        lang: b.lang == null ? null : (str(b.lang, 'lang', 4) as never),
      }),
    );
  }

  @Post('discipline/:id/appeal/decide')
  decideDisciplineAppeal(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.decideDisciplineAppeal(u, id.slice(0, 120), {
        result: str(b.result, 'result', 20) as never,
        variedTo: b.variedTo == null ? null : (str(b.variedTo, 'variedTo', 20) as never),
        reason: str(b.reason ?? '', 'reason', 2000),
      }),
    );
  }

  @Post('device/clock-in')
  clockIn(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      staffNo: str(b.staffNo, 'staffNo', 20),
      face: face(b.face),
      lat: coord(b.lat),
      lng: coord(b.lng),
      tag: b.tag == null ? null : tagRead(b.tag),
    };
    return this.db.asUser(uid, (svc, u) => svc.clockIn(u, input));
  }

  @Post('device/clock-out')
  clockOut(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = { staffNo: str(b.staffNo, 'staffNo', 20), face: face(b.face), tag: b.tag == null ? null : tagRead(b.tag) };
    return this.db.asUser(uid, (svc, u) => svc.clockOut(u, input));
  }

  // ---------- CMS messages to site shared devices (Fauzan, 6 Nov 2026) ----------

  /** Shift start brief (idea 5, Fauzan 12 Dec 2026): read only, the device's own site. */
  @Get('device/shift-brief')
  deviceShiftBrief(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.shiftBrief(u));
  }

  /** Shift start brief for Operations on a site in their scope. */
  @Get('sites/:id/shift-brief')
  siteShiftBrief(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.shiftBrief(u, id.slice(0, 120)));
  }

  @Get('device/dispatches')
  deviceDispatches(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.deviceDispatches(u));
  }

  @Post('device/dispatches/:id/seen')
  dispatchSeen(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.dispatchSeen(u, id));
  }

  @Post('device/dispatches/:id/ack')
  ackDispatch(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { staffNo: str(b.staffNo, 'staffNo', 20), pin: str(b.pin, 'pin', 10) };
    return this.db.asUser(uid, (svc, u) => svc.acknowledgeDispatch(u, id, input));
  }

  @Post('device/dispatches/:id/photos')
  dispatchPhoto(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const bodycam = b.source === 'bodycam';
    const input = {
      ...evidence(b),
      source: bodycam ? ('bodycam' as const) : ('in_app_camera' as const),
      bodycamId: bodycam ? str(b.bodycamId, 'bodycamId', 120) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.addDispatchPhoto(u, id, input));
  }

  @Post('device/dispatches/:id/videos')
  dispatchVideo(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    // Test clips exist only in the browser test version; the live API takes the device camera or a linked bodycam.
    if (b.source === 'test_clip') throw new BadRequestException('Record the video with the in-app camera.');
    const bodycam = b.source === 'bodycam';
    const input = {
      video: str(b.video, 'video', 2_800_000),
      durationSec: typeof b.durationSec === 'number' ? b.durationSec : NaN,
      lat: coord(b.lat),
      lng: coord(b.lng),
      accuracyM: coord(b.accuracyM),
      capturedAt: typeof b.capturedAt === 'string' && b.capturedAt.length < 40 ? b.capturedAt : null,
      caption: typeof b.caption === 'string' ? b.caption.slice(0, 200) : '',
      source: bodycam ? ('bodycam' as const) : ('device_camera' as const),
      bodycamId: bodycam ? str(b.bodycamId, 'bodycamId', 120) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.addDispatchVideo(u, id, input));
  }

  @Post('device/dispatches/:id/reply')
  replyDispatch(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const reply = str(b.reply, 'reply', 500);
    return this.db.asUser(uid, (svc, u) => svc.replyDispatch(u, id, reply));
  }

  // ---------- One-stop guard duty device: post log, visitors and vehicles (Fauzan, 6 Nov 2026) ----------

  @Get('device/duty')
  dutyDevice(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.dutyDevice(u));
  }

  @Post('device/post-log')
  addPostLog(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = str(b.kind, 'kind', 20) as PostLogKind;
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      kind,
      text: str(b.text, 'text', 1000),
      correctsId: b.correctsId == null ? null : str(b.correctsId, 'correctsId', 200),
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
      // Written offline: the device's own reference and time.
      clientRef: b.clientRef == null ? undefined : str(b.clientRef, 'clientRef', 64),
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
    };
    return this.db.asUser(uid, (svc, u) => svc.addPostLog(u, input));
  }

  @Post('device/gate/in')
  gateIn(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (b.kind !== 'visitor' && b.kind !== 'vehicle' && b.kind !== 'paper_log')
      throw new BadRequestException('kind must be visitor, vehicle or paper_log');
    if (b.kind !== 'paper_log' && (!b.photo || typeof b.photo !== 'object')) throw new BadRequestException('photo is missing');
    const v = b.visitor && typeof b.visitor === 'object' ? (b.visitor as Record<string, unknown>) : null;
    const veh = b.vehicle && typeof b.vehicle === 'object' ? (b.vehicle as Record<string, unknown>) : null;
    const pp = b.paper && typeof b.paper === 'object' ? (b.paper as Record<string, unknown>) : null;
    const read = (x: unknown): 'photo' | 'scan' | 'typed' => (x === 'scan' || x === 'photo' ? x : 'typed');
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      kind: b.kind as 'visitor' | 'vehicle' | 'paper_log',
      clientRef: b.clientRef == null ? undefined : str(b.clientRef, 'clientRef', 64),
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
      visitor: v
        ? {
            name: str(v.name, 'visitor.name', 120),
            idKind: str(v.idKind, 'visitor.idKind', 20) as VisitorIdKind,
            // Prima keeps the last 4 characters; the full number travels only inside the sealed bundle.
            idLast4: typeof v.idLast4 === 'string' ? v.idLast4.slice(0, 8) : undefined,
            idNumber: typeof v.idNumber === 'string' ? v.idNumber.slice(0, 30) : undefined,
            idRead: read(v.idRead),
            company: typeof v.company === 'string' ? v.company.slice(0, 120) : '',
            host: str(v.host, 'visitor.host', 120),
            purpose: str(v.purpose, 'visitor.purpose', 200),
            face: face(v.face),
          }
        : null,
      vehicle: veh ? { plate: str(veh.plate, 'vehicle.plate', 20), plateRead: read(veh.plateRead) } : null,
      paper: pp
        ? {
            coversDate: str(pp.coversDate, 'paper.coversDate', 10),
            lines: Number(pp.lines),
            note: typeof pp.note === 'string' ? pp.note.slice(0, 300) : '',
          }
        : null,
      // Checked for shape by the service; its contents cannot be read here.
      sealed: b.sealed && typeof b.sealed === 'object' ? (b.sealed as SealedBundle) : null,
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
      // Prima Home sites only (docs/prima-home/03): checked in full by the service.
      home: b.home && typeof b.home === 'object' ? gateHomeInput(b.home as Record<string, unknown>) : null,
      signaturePhoto:
        b.signaturePhoto && typeof b.signaturePhoto === 'object' ? evidence(b.signaturePhoto as Record<string, unknown>) : null,
      watchEntryId: typeof b.watchEntryId === 'string' ? b.watchEntryId.slice(0, 80) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.gateIn(u, input));
  }

  /** A visitor turned away at the gate (docs/prima-home/03): its own record, never a gate entry. */
  @Post('device/gate/refuse')
  gateRefuse(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const v = b.visitor && typeof b.visitor === 'object' ? (b.visitor as Record<string, unknown>) : null;
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      clientRef: str(b.clientRef, 'clientRef', 64),
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
      reason: str(b.reason, 'reason', 40) as GateRefusalReason,
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
      visitor: v
        ? {
            name: typeof v.name === 'string' ? v.name.slice(0, 120) : '',
            idKind: typeof v.idKind === 'string' ? (v.idKind.slice(0, 20) as VisitorIdKind) : null,
            idLast4: typeof v.idLast4 === 'string' ? v.idLast4.slice(0, 8) : null,
          }
        : null,
      plate: typeof b.plate === 'string' ? b.plate.slice(0, 20) : null,
      unitLabel: typeof b.unitLabel === 'string' ? b.unitLabel.slice(0, 40) : null,
      passId: typeof b.passId === 'string' ? b.passId.slice(0, 64) : null,
      requestId: typeof b.requestId === 'string' ? b.requestId.slice(0, 64) : null,
      sealed: b.sealed && typeof b.sealed === 'object' ? (b.sealed as SealedBundle) : null,
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.gateRefuse(u, input));
  }

  /** The patrol's check of one entry still inside (W2.16). The entry keeps no exit. */
  @Post('device/gate/:id/inside-check')
  gateInsideCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      clientRef: str(b.clientRef, 'clientRef', 64),
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
      outcome: str(b.outcome, 'outcome', 20) as GateInsideCheck['outcome'],
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
    };
    return this.db.asUser(uid, (svc, u) => svc.gateInsideCheck(u, id, input));
  }

  /** Sites > site > Gate records: keep period, refused entries, still-inside checks (docs/prima-home/03). */
  @Get('sites/:siteId/gate-records')
  gateHomeBoard(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.gateHomeBoard(u, siteId));
  }

  @Post('sites/:siteId/gate-keep')
  gateKeepSet(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.gateKeepSet(u, siteId, { keepYears: Number(b.keepYears), reason: str(b.reason, 'reason', 500) }),
    );
  }

  /** The main gate device's Prima Home picture: passes, keys, the unit roll, answers, still inside (docs/prima-home/04). */
  // /api/site-devices/:op is the office's device screen, so the device's own route sits with the other device routes.
  @Post('device/primahome/sync')
  primaHomeGateSync(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.primaHomeGateSync(u, {
        offlineContext: dutyOfflineContext(b.offlineContext),
        cursor: typeof b.cursor === 'string' ? b.cursor.slice(0, 40) : null,
        queued: typeof b.queued === 'number' ? b.queued : undefined,
      }),
    );
  }

  /** A walk-in: ask the household through Prima Home (W2.2). */
  @Post('device/gate/walkin')
  gateWalkinAsk(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      clientRef: str(b.clientRef, 'clientRef', 64),
      unitLabel: str(b.unitLabel, 'unitLabel', 40),
      visitorName: str(b.visitorName, 'visitorName', 120),
      plate: typeof b.plate === 'string' ? b.plate.slice(0, 20) : null,
      purpose: str(b.purpose, 'purpose', 200),
      idKind: typeof b.idKind === 'string' ? (b.idKind.slice(0, 20) as VisitorIdKind) : null,
      idLast4: typeof b.idLast4 === 'string' ? b.idLast4.slice(-8) : null,
      peopleCount: Number(b.peopleCount),
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.gateWalkinAsk(u, input));
  }

  /** Call the unit through Prima Home's masked call (B5, K3). */
  @Post('device/gate/call')
  gateCallRequest(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.gateCallRequest(u, {
        offlineContext: dutyOfflineContext(b.offlineContext),
        requestId: str(b.requestId, 'requestId', 64),
        unitLabel: str(b.unitLabel, 'unitLabel', 40),
      }),
    );
  }

  /** The parcel desk at a Prima Home site (05): in, collect, lock, correct, exception, count, return. */
  @Post('device/parcel/:op')
  homeParcelAct(@UserId() uid: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    const ids = (v: unknown) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === 'string')
            .slice(0, 500)
            .map((x) => x.slice(0, 80))
        : undefined;
    const text = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      clientRef: str(b.clientRef, 'clientRef', 64),
      recordedAt: typeof b.recordedAt === 'string' ? b.recordedAt.slice(0, 40) : null,
      parcelId: text(b.parcelId, 80),
      parcelIds: ids(b.parcelIds),
      unitLabel: text(b.unitLabel, 40),
      shelf: text(b.shelf, 12),
      large: b.large === true,
      cold: b.cold === true,
      refusedByRule: b.refusedByRule === true,
      collectedByRole: text(b.collectedByRole, 20) as 'resident' | 'family' | 'helper' | 'other' | undefined,
      collectedByName: text(b.collectedByName, 120),
      confirmed: ids(b.confirmed),
      missing: ids(b.missing),
      courierName: text(b.courierName, 120),
      note: text(b.note, 300),
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.homeParcelAct(u, op as Parameters<typeof svc.homeParcelAct>[1], input));
  }

  /**
   * The estate desk at a Prima Home site (link additions 15 to 22): booking_checkin, return_dropped, return_collected,
   * lobby_food, rollcall_start, rollcall_mark, parking_offence, lost_item.
   */
  @Post('device/estate/:op')
  homeEstateAct(@UserId() uid: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    const text = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      clientRef: str(b.clientRef, 'clientRef', 64),
      recordedAt: typeof b.recordedAt === 'string' ? b.recordedAt.slice(0, 40) : null,
      bookingId: text(b.bookingId, 80),
      returnId: text(b.returnId, 80),
      codeChecked: b.codeChecked === true,
      unitLabel: text(b.unitLabel, 40),
      note: text(b.note, 300),
      blocks: Array.isArray(b.blocks)
        ? b.blocks
            .filter((x): x is string => typeof x === 'string')
            .slice(0, 100)
            .map((x) => x.slice(0, 40))
        : undefined,
      reason: text(b.reason, 200),
      drill: typeof b.drill === 'boolean' ? b.drill : undefined,
      rollCallId: text(b.rollCallId, 80),
      answer: text(b.answer, 20),
      peopleCount: typeof b.peopleCount === 'number' ? b.peopleCount : null,
      plate: text(b.plate, 20),
      place: text(b.place, 120),
      itemId: text(b.itemId, 80) ?? null,
      step: text(b.step, 20),
      title: text(b.title, 120),
      signedName: text(b.signedName, 120),
      taskId: text(b.taskId, 80),
      text: text(b.text, 500),
      childId: text(b.childId, 80),
      outcome: text(b.outcome, 20),
      gate: text(b.gate, 60) ?? null,
      gateRef: text(b.gateRef, 80),
      result: text(b.result, 20),
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.homeEstateAct(u, op.slice(0, 30) as Parameters<typeof svc.homeEstateAct>[1], input));
  }

  /** Addition 30: the CMS event summaries Prima Home's OM signed for a site (office staff). */
  @Get('sites/:siteId/home-cms-summaries')
  homeCmsSummaries(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.homeCmsSummaries(u, siteId));
  }

  /** docs/prima-home/11: camera clips CMS exported for Prima Home at the site, and open requests (no video here). */
  @Get('sites/:siteId/home-clips')
  homeClips(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.homeClipsBoard(u, siteId));
  }

  /** Addition 22: residents' thanks to the guards at a site (office staff). */
  @Get('sites/:siteId/home-thanks')
  homeThanksBoard(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.homeThanksBoard(u, siteId));
  }

  /** A resident's panic on the site device (06): on the way, arrived, help given, resolved with what was found and a photo. */
  @Post('device/panic/:id/:step')
  homePanicStep(@UserId() uid: string, @Param('id') id: string, @Param('step') step: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      recordedAt: typeof b.recordedAt === 'string' ? b.recordedAt.slice(0, 40) : null,
      outcome: (typeof b.outcome === 'string' ? b.outcome.slice(0, 10) : undefined) as 'real' | 'false' | 'test' | undefined,
      note: typeof b.note === 'string' ? b.note.slice(0, 500) : undefined,
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.homePanicStep(u, id.slice(0, 160), step as Parameters<typeof svc.homePanicStep>[2], input));
  }

  /** B40: the guard sets their own duress PIN with their PIN. Only its hash is kept. */
  @Post('device/duress-pin')
  setDuressPin(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      duressPin: str(b.duressPin, 'duressPin', 10),
    };
    return this.db.asUser(uid, (svc, u) => svc.setDuressPin(u, input));
  }

  @Get('sites/:siteId/home-panics')
  homePanicBoard(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.homePanicBoard(u, siteId));
  }

  @Post('home-panics/:id/check')
  homePanicCheck(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.homePanicCheck(u, id.slice(0, 160), b.note));
  }

  /** 07: Sites > site > Prima Home gate > Figures and monthly report. */
  @Get('sites/:siteId/home-figures')
  homeFiguresBoard(@UserId() uid: string, @Param('siteId') siteId: string, @Query('kind') kind?: string, @Query('from') from?: string) {
    return this.db.asUser(uid, (svc, u) =>
      svc.homeFiguresBoard(u, siteId, {
        kind: typeof kind === 'string' ? kind.slice(0, 10) : undefined,
        from: typeof from === 'string' ? from.slice(0, 10) : undefined,
      }),
    );
  }

  @Post('sites/:siteId/home-figures')
  homeFiguresSend(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    const input = {
      period: (b.period ?? {}) as never,
      figures: (Array.isArray(b.figures) ? b.figures.slice(0, 40) : []) as never,
      source: String(b.source ?? '').slice(0, 20) as never,
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
    };
    return this.db.asUser(uid, (svc, u) => svc.homeFiguresSend(u, siteId, input));
  }

  @Post('home-reports/:id/send')
  homeReportSend(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = typeof b.note === 'string' ? b.note.slice(0, 500) : '';
    return this.db.asUser(uid, (svc, u) => svc.homeReportSend(u, id.slice(0, 160), { note, linkFor: primaHomeReportLink }));
  }

  /** The OM answers a resident's report (06, W4.11); goes back as case.reply. */
  @Post('cases/:id/home-reply')
  homeReportReply(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      status: str(b.status, 'status', 20) as CaseReplyStatus,
      replyText: typeof b.replyText === 'string' ? b.replyText.slice(0, 1000) : '',
    };
    return this.db.asUser(uid, (svc, u) => svc.homeReportReply(u, id, input));
  }

  /** Sites > site > Gate records, Prima Home part (04): settings, checks. */
  @Get('sites/:siteId/gate-screens')
  gateScreensBoard(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.gateScreensBoard(u, siteId));
  }

  @Post('sites/:siteId/gate-settings')
  gateSettingsSet(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    const pick = [
      'noIdRule',
      'primaryGateDeviceId',
      'walkinExpiryMin',
      'riderMinutes',
      'cutOffHour',
      'noAnswerRule',
      'callbacks',
      'homePanicToCms',
      'homeFeeds',
    ] as const;
    const input = Object.fromEntries(pick.filter((k) => k in b).map((k) => [k, b[k]]));
    return this.db.asUser(uid, (svc, u) => svc.gateSettingsSet(u, siteId, input));
  }

  @Post('sites/:siteId/gate-drill')
  gateDrill(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.gateDrillRecord(u, siteId, {
        kind: str(b.kind, 'kind', 20) as GateDrillKind,
        passed: b.passed === true,
        note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
      }),
    );
  }

  @Post('sites/:siteId/gate-day-check')
  gateDayCheck(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.gateDayCheck(u, siteId, {
        date: str(b.date, 'date', 10),
        barrierOpenings: b.barrierOpenings == null || b.barrierOpenings === '' ? null : Number(b.barrierOpenings),
        note: typeof b.note === 'string' ? b.note.slice(0, 500) : '',
      }),
    );
  }

  @Get('sites/:siteId/gate-spot')
  gateSpotSample(@UserId() uid: string, @Param('siteId') siteId: string, @Query('week') week?: string) {
    return this.db.asUser(uid, (svc, u) => svc.gateSpotSample(u, siteId, typeof week === 'string' ? week.slice(0, 10) : undefined));
  }

  @Post('sites/:siteId/gate-spot')
  gateSpotCheck(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    const results = Array.isArray(b.results) ? b.results.slice(0, 100) : [];
    return this.db.asUser(uid, (svc, u) =>
      svc.gateSpotCheck(u, siteId, {
        week: str(b.week, 'week', 10),
        results: results as never,
        note: typeof b.note === 'string' ? b.note.slice(0, 500) : '',
      }),
    );
  }

  @Post('gate-refusals/:id/seen')
  gateRefusalSeen(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.gateRefusalSeen(u, id));
  }

  @Post('device/gate/:id/out')
  gateOut(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
      peopleCountOut: b.peopleCountOut == null ? null : Number(b.peopleCountOut),
      goodsOut:
        b.goodsOut && typeof b.goodsOut === 'object'
          ? (({ passId, calledWho, what }) => ({
              passId: typeof passId === 'string' ? passId.slice(0, 64) : null,
              calledWho: typeof calledWho === 'string' ? calledWho.slice(0, 120) : null,
              what: str(what, 'goodsOut.what', 200),
            }))(b.goodsOut as Record<string, unknown>)
          : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.gateOut(u, id, input));
  }

  // ---------- Client needs and site tasks (Fauzan, 6 Nov 2026) ----------

  @Get('sites/:id/tasks')
  siteTaskBoard(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteTaskBoard(u, id));
  }

  @Post('sites/:id/needs-reviews')
  saveNeedsReview(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const raw = b.answers && typeof b.answers === 'object' ? (b.answers as Record<string, unknown>) : {};
    if (Object.keys(raw).length > 60) throw new BadRequestException('Too many topics.');
    const answers: Record<string, { answer: string; concern: 'none' | 'low' | 'medium' | 'high' }> = {};
    for (const [k, v] of Object.entries(raw)) {
      const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
      const c = o.concern;
      answers[k.slice(0, 60)] = {
        answer: typeof o.answer === 'string' ? o.answer.slice(0, 600) : '',
        concern: c === 'low' || c === 'medium' || c === 'high' ? c : 'none',
      };
    }
    const input = { clientContact: str(b.clientContact, 'clientContact', 160), answers, agreed: str(b.agreed, 'agreed', 2000) };
    return this.db.asUser(uid, (svc, u) => svc.saveNeedsReview(u, id, input));
  }

  @Post('sites/:id/tasks')
  setSiteTask(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const forRole = b.forRole;
    if (forRole !== 'guard' && forRole !== 'officer' && forRole !== 'patrol_officer')
      throw new BadRequestException('forRole must be guard, officer or patrol_officer');
    const input = {
      title: str(b.title, 'title', 120),
      detail: typeof b.detail === 'string' ? b.detail.slice(0, 600) : '',
      forRole: forRole as 'guard' | 'officer' | 'patrol_officer',
      days: Array.isArray(b.days) ? b.days.slice(0, 7).map(Number) : [],
      onDate: b.onDate == null || b.onDate === '' ? null : str(b.onDate, 'onDate', 10),
      byTime: b.byTime == null || b.byTime === '' ? null : str(b.byTime, 'byTime', 5),
      proof: b.proof === 'photo' ? ('photo' as const) : ('none' as const),
      needTopic: b.needTopic == null || b.needTopic === '' ? null : str(b.needTopic, 'needTopic', 60),
      until: b.until == null || b.until === '' ? null : str(b.until, 'until', 10),
    };
    return this.db.asUser(uid, (svc, u) => svc.setSiteTask(u, id, input));
  }

  // ---------- Client requirements and the yearly self-audit (Fauzan, 6 Nov 2026) ----------

  @Get('sites/:id/client-codes')
  clientCodeBoard(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.clientCodeBoard(u, id));
  }

  @Post('sites/:id/client-codes')
  saveClientCode(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.template !== 'IWAY' && b.template !== 'RBA' && b.template !== 'CUSTOM')
      throw new BadRequestException('template must be IWAY, RBA or CUSTOM');
    const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
    const lines = (v: unknown, name: string) => {
      if (v == null) return undefined;
      if (!Array.isArray(v) || v.length > 40) throw new BadRequestException(`${name} must be a list of up to 40 items`);
      return v.map((x) => str(x, name, 240));
    };
    const reqs = b.requirements == null ? undefined : Array.isArray(b.requirements) && b.requirements.length <= 120 ? b.requirements : null;
    if (reqs === null) throw new BadRequestException('requirements must be a list of up to 120 items');
    const input = {
      codeId: b.codeId == null || b.codeId === '' ? null : str(b.codeId, 'codeId', 120),
      template: b.template as 'IWAY' | 'RBA' | 'CUSTOM',
      name: b.name == null ? undefined : str(b.name, 'name', 80),
      requirements: reqs?.map((x) => {
        const o = obj(x) ?? {};
        return {
          code: str(o.code ?? '', 'requirement.code', 20),
          area: typeof o.area === 'string' ? o.area.slice(0, 60) : '',
          text: str(o.text, 'requirement.text', 400),
          level: typeof o.level === 'string' ? o.level.slice(0, 10) : 'basic',
          hint: typeof o.hint === 'string' ? o.hint.slice(0, 160) : '',
        };
      }),
      hours:
        b.hours === undefined
          ? undefined
          : b.hours === null
            ? null
            : (() => {
                const o = obj(b.hours) ?? {};
                return {
                  maxWeekHours: Number(o.maxWeekHours),
                  maxDaysInRow: Number(o.maxDaysInRow),
                  breakAfterHours: Number(o.breakAfterHours),
                  breakMinutes: Number(o.breakMinutes),
                };
              })(),
      breakPlan:
        b.breakPlan == null
          ? null
          : (() => {
              const o = obj(b.breakPlan) ?? {};
              return { count: Number(o.count), minutes: Number(o.minutes) };
            })(),
      rooms:
        b.rooms === undefined
          ? undefined
          : b.rooms === null
            ? null
            : (() => {
                const o = obj(b.rooms) ?? {};
                return { m2PerPerson: Number(o.m2PerPerson), minCeilingM: Number(o.minCeilingM), maxPerRoom: Number(o.maxPerRoom) };
              })(),
      siteForm: lines(b.siteForm, 'siteForm'),
      hostelForm: lines(b.hostelForm, 'hostelForm'),
      siteInspectEveryDays:
        b.siteInspectEveryDays === undefined ? undefined : b.siteInspectEveryDays === null ? null : Number(b.siteInspectEveryDays),
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
    };
    return this.db.asUser(uid, (svc, u) => svc.saveClientCode(u, id, input));
  }

  @Post('client-codes/:id/stop')
  stopClientCode(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.stopClientCode(u, id, reason));
  }

  @Post('client-codes/:id/report')
  setClientReport(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const reason = str(b.reason, 'reason', 300);
    const how = b.how === undefined || b.how === null ? '' : str(b.how, 'how', 120);
    if (typeof b.send !== 'boolean') throw new BadRequestException('send must be true or false');
    return this.db.asUser(uid, (svc, u) => svc.setClientReport(u, id, { send: b.send as boolean, how, reason }));
  }

  @Post('client-codes/:id/checks')
  checkClientRequirement(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.result !== 'met' && b.result !== 'not_met' && b.result !== 'na')
      throw new BadRequestException('result must be met, not_met or na');
    if (b.grade != null && b.grade !== 'yellow' && b.grade !== 'orange' && b.grade !== 'red')
      throw new BadRequestException('grade must be yellow, orange or red');
    const input = {
      reqCode: str(b.reqCode, 'reqCode', 20),
      result: b.result as 'met' | 'not_met' | 'na',
      note: typeof b.note === 'string' ? b.note.slice(0, 600) : '',
      proof: proofList(b.proof),
      grade: (b.grade ?? null) as 'yellow' | 'orange' | 'red' | null,
    };
    return this.db.asUser(uid, (svc, u) => svc.checkClientRequirement(u, id, input));
  }

  @Post('client-codes/:id/inspections')
  saveClientInspection(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.kind !== 'site' && b.kind !== 'hostel') throw new BadRequestException('kind must be site or hostel');
    if (!Array.isArray(b.lines) || b.lines.length > 40) throw new BadRequestException('lines must be a list of up to 40 items');
    if (b.rooms != null && (!Array.isArray(b.rooms) || b.rooms.length > 30))
      throw new BadRequestException('rooms must be a list of up to 30 rooms');
    const input = {
      kind: b.kind as 'site' | 'hostel',
      place: typeof b.place === 'string' ? b.place.slice(0, 160) : '',
      date: b.date == null || b.date === '' ? null : date(b.date, 'date'),
      lines: (b.lines as unknown[]).map((x) => {
        const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        const r = o.result === 'ok' || o.result === 'not_ok' || o.result === 'na' ? (o.result as 'ok' | 'not_ok' | 'na') : null;
        if (!r) throw new BadRequestException('each line result must be ok, not_ok or na');
        return { text: str(o.text, 'line.text', 240), result: r, note: typeof o.note === 'string' ? o.note.slice(0, 400) : '' };
      }),
      rooms: ((b.rooms as unknown[] | undefined) ?? []).map((x) => {
        const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        return {
          name: typeof o.name === 'string' ? o.name.slice(0, 40) : '',
          areaM2: Number(o.areaM2),
          ceilingM: Number(o.ceilingM),
          residents: Number(o.residents),
        };
      }),
      proof: proofList(b.proof),
    };
    return this.db.asUser(uid, (svc, u) => svc.saveClientInspection(u, id, input));
  }

  @Post('client-inspections/:id/fix')
  fixInspectionLine(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const index = Number(b.index);
    if (!Number.isInteger(index) || index < 0 || index > 80) throw new BadRequestException('index must be a line number');
    const input = { note: str(b.note, 'note', 400), proof: proofList(b.proof) };
    return this.db.asUser(uid, (svc, u) => svc.fixInspectionLine(u, id, index, input));
  }

  @Get('companies/:id/self-audits')
  selfAuditBoard(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.selfAuditBoard(u, id));
  }

  @Post('companies/:id/self-audits')
  saveSelfAudit(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.scope !== 'company' && b.scope !== 'site' && b.scope !== 'all')
      throw new BadRequestException('scope must be company, site or all');
    if (!Array.isArray(b.lines) || b.lines.length > 60) throw new BadRequestException('lines must be a list of up to 60 items');
    const input = {
      scope: b.scope as 'company' | 'site' | 'all',
      siteId: b.siteId == null || b.siteId === '' ? null : str(b.siteId, 'siteId', 120),
      doneOn: b.doneOn == null || b.doneOn === '' ? null : date(b.doneOn, 'doneOn'),
      lines: (b.lines as unknown[]).map((x) => {
        const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        const r = o.result === 'ok' || o.result === 'not_ok' || o.result === 'na' ? (o.result as 'ok' | 'not_ok' | 'na') : null;
        if (!r) throw new BadRequestException('each line result must be ok, not_ok or na');
        return { key: str(o.key, 'line.key', 40), result: r, note: typeof o.note === 'string' ? o.note.slice(0, 400) : '' };
      }),
      proof: proofList(b.proof),
    };
    return this.db.asUser(uid, (svc, u) => svc.saveSelfAudit(u, id, input));
  }

  @Post('self-audits/:id/fix')
  fixSelfAuditLine(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const key = str(b.key, 'key', 40);
    const input = { note: str(b.note, 'note', 400), proof: proofList(b.proof) };
    return this.db.asUser(uid, (svc, u) => svc.fixSelfAuditLine(u, id, key, input));
  }

  // ---------- RBA readiness (Fauzan, 8 Nov 2026) ----------

  @Get('rba')
  rbaBoard(@UserId() uid: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.rbaBoard(u, companyId ? String(companyId).slice(0, 120) : null));
  }

  @Post('rba/committee')
  nameRbaCommittee(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.memberUserIds) || b.memberUserIds.length > 12)
      throw new BadRequestException('memberUserIds must be a list of up to 12 users');
    const others = Array.isArray(b.others)
      ? b.others.slice(0, 12).map((x) => ({
          name: typeof (x as { name?: unknown })?.name === 'string' ? String((x as { name: string }).name).slice(0, 80) : '',
        }))
      : [];
    const input = {
      memberUserIds: b.memberUserIds.map((x) => str(x, 'memberUserIds', 120)),
      others,
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
    };
    return this.db.asUser(uid, (svc, u) => svc.nameRbaCommittee(u, input));
  }

  @Get('companies/:id/rba-traces')
  rbaTraceBoard(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.rbaTraceBoard(u, id));
  }

  @Post('companies/:id/rba-traces')
  runRbaTrace(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const period = str(b.period, 'period', 7);
    return this.db.asUser(uid, (svc, u) => svc.runRbaTrace(u, id, period));
  }

  @Post('rba-traces/:id/settle')
  settleRbaTraceRow(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.kind !== 'explained' && b.kind !== 'corrected' && b.kind !== 'finding')
      throw new BadRequestException('kind must be explained, corrected or finding');
    const input = { kind: b.kind as 'explained' | 'corrected' | 'finding', note: str(b.note, 'note', 600) };
    const personId = str(b.personId, 'personId', 120);
    return this.db.asUser(uid, (svc, u) => svc.settleRbaTraceRow(u, id, personId, input));
  }

  @Get('companies/:id/worker-files')
  workerFiles(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.workerFiles(u, id));
  }

  @Get('ethics')
  ethicsBoard(@UserId() uid: string, @Query('companyId') companyId?: string) {
    return this.db.asUser(uid, (svc, u) => svc.ethicsBoard(u, companyId ? String(companyId).slice(0, 120) : null));
  }

  @Post('ethics')
  signEthicsDeclaration(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.statements) || b.statements.length > 20) throw new BadRequestException('statements must be a list');
    const input = {
      statements: b.statements.map((x) => str(x, 'statements', 40)),
      interests: typeof b.interests === 'string' ? b.interests.slice(0, 1000) : '',
      interestsNone: b.interestsNone === true,
    };
    return this.db.asUser(uid, (svc, u) => svc.signEthicsDeclaration(u, input));
  }

  @Post('ethics/:id/review')
  reviewEthicsInterests(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.action !== 'no_conflict' && b.action !== 'managed') throw new BadRequestException('action must be no_conflict or managed');
    const input = { action: b.action as 'no_conflict' | 'managed', note: str(b.note, 'note', 600) };
    return this.db.asUser(uid, (svc, u) => svc.reviewEthicsInterests(u, id, input));
  }

  @Post('sites/:id/gate-log')
  setGateLog(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.on !== 'boolean') throw new BadRequestException('on must be true or false');
    const on = b.on;
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.setGateLog(u, id, on, reason));
  }

  @Post('site-tasks/:id/stop')
  stopSiteTask(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.stopSiteTask(u, id, reason));
  }

  @Post('device/tasks/:id')
  doSiteTask(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      offlineContext: dutyOfflineContext(b.offlineContext),
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      result: b.result === 'not_done' ? ('not_done' as const) : ('done' as const),
      note: typeof b.note === 'string' ? b.note.slice(0, 500) : '',
      photo: b.photo && typeof b.photo === 'object' ? evidence(b.photo as Record<string, unknown>) : null,
      recordedAt: b.recordedAt == null ? null : str(b.recordedAt, 'recordedAt', 40),
    };
    return this.db.asUser(uid, (svc, u) => svc.doSiteTask(u, id, input));
  }

  @Get('sites/:id/duty-log')
  siteDutyLog(@UserId() uid: string, @Param('id') id: string, @Query('days') days?: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteDutyLog(u, id, days ? Number(days) || 2 : 2));
  }

  @Get('cms/dispatches')
  cmsDispatches(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsDispatches(u));
  }

  @Post('cms/dispatches')
  sendDispatch(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const level = b.level;
    const proof = b.proof;
    if (level !== 'instruction' && level !== 'alert' && level !== 'urgent')
      throw new BadRequestException('level must be instruction, alert or urgent');
    if (proof !== 'none' && proof !== 'photo' && proof !== 'video' && proof !== 'photo_or_video')
      throw new BadRequestException('proof must be none, photo, video or photo_or_video');
    const input = {
      siteId: str(b.siteId, 'siteId', 120),
      level: level as DispatchLevel,
      proof: proof as DispatchProof,
      title: str(b.title, 'title', 120),
      message: str(b.message, 'message', 600),
      alarmId: b.alarmId == null ? null : str(b.alarmId, 'alarmId', 160),
    };
    return this.db.asUser(uid, (svc, u) => svc.sendDispatch(u, input));
  }

  @Post('cms/dispatches/:id/close')
  closeDispatch(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const outcome = b.outcome;
    if (outcome !== 'real' && outcome !== 'nothing_found' && outcome !== 'done')
      throw new BadRequestException('outcome must be real, nothing_found or done');
    const note = str(b.note, 'note', 600);
    return this.db.asUser(uid, (svc, u) => svc.closeDispatch(u, id, outcome, note));
  }

  @Post('cms/dispatches/:id/cancel')
  cancelDispatch(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = str(b.note, 'note', 300);
    return this.db.asUser(uid, (svc, u) => svc.cancelDispatch(u, id, note));
  }

  /** Today's patrol officer visits against the published routes (rule CMS-VISIT-WATCH). */
  @Get('cms/visits')
  cmsVisits(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsVisits(u));
  }

  /** A site's CMS runbook (rule CMS-RUNBOOK; module site-runbooks-v1). */
  @Get('sites/:id/runbook')
  siteRunbook(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.siteRunbook(u, id));
  }

  @Post('sites/:id/runbook')
  siteRunbookAct(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const op = b.op;
    if (op !== 'save' && op !== 'send' && op !== 'approve' && op !== 'return')
      throw new BadRequestException('op must be save, send, approve or return');
    if (b.entries !== undefined && (!Array.isArray(b.entries) || b.entries.length > 12))
      throw new BadRequestException('entries must be a list of up to 12');
    const comment = b.comment == null ? '' : str(b.comment, 'comment', 600);
    const writtenAt = b.writtenAt == null ? undefined : str(b.writtenAt, 'writtenAt', 40);
    return this.db.asUser(uid, (svc, u) => svc.siteRunbookAct(u, id, { op, entries: b.entries, comment, writtenAt }));
  }

  /** A company's signed consent for Prima Home to open its gates, and the gate opening log (rule GATE-OPEN-CONSENT; module gate-open-consent-v1). */
  @Get('companies/:id/gate-opening')
  gateOpening(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.gateOpening(u, str(id, 'id', 80)));
  }

  @Post('companies/:id/gate-opening')
  gateOpeningAct(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const op = b.op;
    if (op !== 'record' && op !== 'confirm' && op !== 'return' && op !== 'withdraw')
      throw new BadRequestException('op must be record, confirm, return or withdraw');
    if (b.siteIds !== undefined && (!Array.isArray(b.siteIds) || b.siteIds.length > 200))
      throw new BadRequestException('siteIds must be a list of up to 200');
    return this.db.asUser(uid, (svc, u) =>
      svc.gateOpeningAct(u, str(id, 'id', 80), {
        op,
        siteIds: b.siteIds,
        signedBy: b.signedBy == null ? undefined : str(b.signedBy, 'signedBy', 120),
        signedRole: b.signedRole == null ? undefined : str(b.signedRole, 'signedRole', 80),
        signedOn: b.signedOn == null ? undefined : str(b.signedOn, 'signedOn', 10),
        until: b.until == null || b.until === '' ? null : str(b.until, 'until', 10),
        proof: b.proof == null ? [] : proofList(b.proof),
        comment: b.comment == null ? '' : str(b.comment, 'comment', 600),
        recordedAt: b.recordedAt == null ? undefined : str(b.recordedAt, 'recordedAt', 40),
      }),
    );
  }

  /** CMS: Prima Home gate openings at the companies CMS watches. */
  @Get('cms/gate-openings')
  cmsGateOpenings(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsGateOpenings(u));
  }

  /** The shared phone's location during a patrol round, kept only while the guard is clocked in here. */
  @Post('device/patrol-ping')
  patrolPing(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      staffNo: str(b.staffNo, 'staffNo', 20),
      pin: str(b.pin, 'pin', 10),
      lat: coord(b.lat),
      lng: coord(b.lng),
      accuracyM: coord(b.accuracyM),
      capturedAt: typeof b.capturedAt === 'string' ? b.capturedAt.slice(0, 40) : undefined,
      end: b.end === true,
    };
    return this.db.asUser(uid, (svc, u) => svc.patrolPing(u, input));
  }

  @Post('device/scan')
  scan(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    // NFC tag or QR code, as the point is set (Fauzan, 9 Dec 2026); a QR read away from the site is marked by its location.
    const input = { staffNo: str(b.staffNo, 'staffNo', 20), pin: str(b.pin, 'pin', 10), ...tagRead(b) };
    return this.db.asUser(uid, (svc, u) => svc.scanCheckpoint(u, input));
  }

  @Get('cases')
  cases(
    @UserId() uid: string,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('waiting') waiting?: string,
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.cases(u, {
        companyId: companyId || undefined,
        status: status === 'all' ? 'all' : 'active',
        waiting: waiting === 'me' ? 'me' : undefined,
      }),
    );
  }

  @Post('cases/:id/signoff')
  signOff(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const outcome = b.outcome as 'verified' | 'resolved' | 'sent_back' | 'confirmed' | 'escalated';
    if (!['verified', 'resolved', 'sent_back', 'confirmed', 'escalated'].includes(outcome))
      throw new BadRequestException('outcome is not valid');
    const note = str(b.note, 'note', 2000);
    const proof = proofList(b.proof);
    return this.db.asUser(uid, (svc, u) => svc.signOffCase(u, id, outcome, note, proof));
  }

  // Ask a colleague on a record (Slack and Salesforce plan, idea 8): client, case, site and sales lead only.
  @Get('notes/:kind/:id')
  recordNotes(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.recordNotes(u, str(kind, 'kind', 20), str(id, 'id', 100)));
  }

  @Get('notes/:kind/:id/colleagues')
  noteColleagues(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.noteColleagues(u, str(kind, 'kind', 20), str(id, 'id', 100)));
  }

  @Post('notes/:kind/:id')
  addRecordNote(@UserId() uid: string, @Param('kind') kind: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addRecordNote(u, str(kind, 'kind', 20), str(id, 'id', 100), { text: b.text, mentions: b.mentions, fixes: b.fixes }),
    );
  }

  @Get('cases/:id')
  caseDetail(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.caseDetail(u, id));
  }

  @Post('cases')
  raise(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const severity = b.severity as Severity;
    const type = b.type as CaseType;
    if (!SEVERITIES.includes(severity)) throw new BadRequestException('severity must be P1 to P4');
    if (!CASE_TYPES.includes(type)) throw new BadRequestException('unknown case type');
    const input = {
      companyId: str(b.companyId, 'companyId', 100),
      siteId: b.siteId == null ? null : str(b.siteId, 'siteId', 100),
      type,
      severity,
      title: str(b.title, 'title', 200),
      description: str(b.description ?? '', 'description', 4000),
      reporter:
        b.reporter && typeof b.reporter === 'object'
          ? {
              staffNo: str((b.reporter as Record<string, unknown>).staffNo, 'reporter.staffNo', 20),
              face: face((b.reporter as Record<string, unknown>).face),
            }
          : null,
      proof: proofList(b.proof),
    };
    return this.db.asUser(uid, (svc, u) => svc.raiseCase(u, input));
  }

  @Post('cases/:id/:action')
  updateCase(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() b: { note?: unknown; proof?: unknown },
  ) {
    const a = CASE_ACTIONS.find((x) => x === action);
    if (!a) throw new BadRequestException('unknown action');
    const note = b.note == null ? '' : str(b.note, 'note', 4000);
    const proof = proofList(b.proof);
    return this.db.asUser(uid, (svc, u) => svc.updateCase(u, id, a, note, proof));
  }

  @Get('home')
  home(@UserId() uid: string, @Query('companyId') companyId?: string) {
    if (companyId !== undefined && !/^[a-z0-9-]{1,40}$/.test(companyId)) throw new BadRequestException('companyId is not valid');
    return this.db.asUser(uid, (svc, u) => svc.home(u, companyId));
  }

  /** Growth panel for group leadership (Fauzan, 3 Nov 2026): read only, Unknown is never zero. */
  @Get('growth')
  growth(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.growth(u));
  }

  /** Site margin for the Growth panel, from the Operations monitors' site profit and loss (loaded on its own). */
  // The CEO's approval value limits (Fauzan, 3 Nov 2026).
  @Get('approval-limits')
  approvalLimits(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.approvalLimits(u));
  }

  // B2 (Fauzan, 11 Nov 2026): the Finance Director's cash stand-in, turned on by the CEO.
  @Get('cash-stand-in')
  cashStandIn(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cashStandInBoard(u));
  }

  @Post('cash-stand-in')
  setCashStandIn(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the change as an object');
    return this.db.asUser(uid, (svc, u) => svc.setCashStandIn(u, b));
  }

  // B3 (Fauzan, 14 Nov 2026 "No skipping. We run also."): the Vice Chairman's consent on office staff leave, a CEO switch.
  @Get('staff-leave-vc')
  staffLeaveVc(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.staffLeaveVcSetting(u));
  }

  @Post('staff-leave-vc')
  setStaffLeaveVc(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the change as an object');
    return this.db.asUser(uid, (svc, u) => svc.setStaffLeaveVc(u, b));
  }

  @Post('approval-limits')
  setApprovalLimits(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the limits as an object');
    return this.db.asUser(uid, (svc, u) => svc.setApprovalLimits(u, b));
  }

  @Get('growth/margin')
  growthMargin(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.growthMargin(u));
  }

  @Get('arms/control')
  armsControl(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.armsControl(u));
  }

  @Get('cms')
  cms(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cms(u));
  }

  // C12 (Fauzan, 11 Nov 2026): CMS overtime for the month, approved by Arms Control into the staff payroll.
  @Get('cms/overtime')
  cmsOvertime(@UserId() uid: string, @Query('period') period: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsOvertime(u, String(period ?? '')));
  }

  @Post('cms/overtime/approve')
  approveCmsOvertime(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the approval as an object');
    return this.db.asUser(uid, (svc, u) => svc.approveCmsOvertime(u, b));
  }

  /** Watch words (idea 6, Fauzan 12 Dec 2026): new text with a listed word, for the CMS desk. */
  @Get('cms/watch-words')
  watchWords(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.watchWordsView(u));
  }

  @Post('cms/watch-words/seen')
  watchWordSeen(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.watchWordSeen(u, str(b?.key, 'key', 200)));
  }

  @Post('cms/watch-words/mute')
  muteWatchWord(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (typeof b?.mute !== 'boolean') throw new BadRequestException('mute must be true or false');
    return this.db.asUser(uid, (svc, u) => svc.muteWatchWord(u, str(b.word, 'word', 40), b.mute as boolean));
  }

  @Post('cms/watch-words/list')
  setWatchWords(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b?.words) || b.words.length > 100) throw new BadRequestException('words must be a list');
    return this.db.asUser(uid, (svc, u) =>
      svc.setWatchWords(
        u,
        (b.words as unknown[]).map((w) => str(w, 'word', 40)),
      ),
    );
  }

  @Post('cms/settings')
  cmsSettings(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const patch: Record<string, unknown> = {};
    for (const k of CMS_SETTING_KEYS) if (b[k] !== undefined) patch[k] = b[k];
    return this.db.asUser(uid, (svc, u) => svc.updateCmsSettings(u, patch));
  }

  @Get('cms/hours')
  cmsHours(@UserId() uid: string, @Query('month') month?: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsHours(u, typeof month === 'string' ? month.slice(0, 7) : undefined));
  }

  @Post('cms/roster/upload')
  cmsRosterUpload(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.uploadCmsRoster(u, { fileName: b.fileName, rows: b.rows }));
  }

  @Post('cms/roster/plan')
  planCms(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const days = b.days === undefined ? 7 : Number(b.days);
    return this.db.asUser(uid, (svc, u) => svc.planCmsRoster(u, days));
  }

  @Post('cms/shifts/:id/handover')
  cmsHandover(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = str(b.note, 'note', 1000);
    if (b.agree !== undefined && typeof b.agree !== 'boolean') throw new BadRequestException('agree must be true or false');
    const agree = b.agree !== false;
    return this.db.asUser(uid, (svc, u) => svc.recordCmsHandover(u, id, note, agree));
  }

  @Post('cms/shifts/:id/handover-out')
  cmsHandoverOut(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = str(b.note, 'note', 1000);
    return this.db.asUser(uid, (svc, u) => svc.giveCmsHandover(u, id, note));
  }

  @Post('cms/shifts/:id/clock-out')
  cmsClockOut(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = b.note === undefined ? '' : str(b.note, 'note', 300);
    return this.db.asUser(uid, (svc, u) => svc.cmsSeatClockOut(u, id, note));
  }

  @Post('cms/shifts/:id/replace')
  cmsReplace(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const staff = str(b.staff, 'staff', 120);
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.replaceCmsSeat(u, id, staff, reason));
  }

  @Post('cms/shifts/:id/release')
  cmsRelease(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.releaseCmsSeat(u, id, reason));
  }

  @Post('cms/calls/:id/callback')
  cmsCallback(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = str(b.note, 'note', 500);
    return this.db.asUser(uid, (svc, u) => svc.logCallback(u, id, note));
  }

  @Post('cms/alarms/:id/ack')
  ackAlarm(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.acknowledgeAlarm(u, id));
  }

  @Post('cms/alarms/:id/close')
  closeAlarm(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.verdict !== 'real' && b.verdict !== 'false') throw new BadRequestException('verdict must be real or false');
    const verdict = b.verdict;
    const note = str(b.note, 'note', 1000);
    return this.db.asUser(uid, (svc, u) => svc.closeAlarm(u, id, verdict, note));
  }

  @Post('cms/alarms/:id/review')
  reviewFalseAlarm(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (typeof b.agree !== 'boolean') throw new BadRequestException('agree must be true or false');
    const agree = b.agree;
    return this.db.asUser(uid, (svc, u) => svc.reviewFalseAlarm(u, id, agree, str(b.note ?? '', 'note', 300)));
  }

  @Post('cms/shifts/:id/assign')
  assignCms(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    // The screen sends the staff record id; a name still works when it is unique.
    const name = str(b.staffId ?? b.staffName, 'staffId', 120);
    return this.db.asUser(uid, (svc, u) => svc.assignCmsShift(u, id, name));
  }

  // CMS site readiness (audit decision 4, Fauzan 5 Nov 2026). Readiness only: no route here connects a device.
  @Get('cms/readiness')
  cmsReadiness(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.cmsReadiness(u));
  }

  @Post('cms/readiness/:siteId/answers/:key')
  cmsReadinessAnswer(
    @UserId() uid: string,
    @Param('siteId') siteId: string,
    @Param('key') key: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (!(CMS_READINESS_KEYS as string[]).includes(key)) throw new BadRequestException('unknown readiness item');
    if (b.value !== 'yes' && b.value !== 'no' && b.value !== 'unknown') throw new BadRequestException('value must be yes, no or unknown');
    const value = b.value;
    const note = b.note === undefined ? '' : str(b.note, 'note', 500);
    const ref = b.ref === undefined || b.ref === null ? null : str(b.ref, 'ref', 200);
    return this.db.asUser(uid, (svc, u) => svc.setCmsReadinessAnswer(u, siteId, key as CmsReadinessKey, { value, note, ref }));
  }

  @Post('cms/readiness/:siteId/devices')
  cmsReadinessDevice(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    const opt = (k: string, max: number) => (b[k] === undefined || b[k] === null ? undefined : str(b[k], k, max));
    const input = {
      id: opt('id', 200),
      kind: opt('kind', 40) as CmsDeviceKind | undefined,
      brand: opt('brand', 80),
      model: opt('model', 80),
      count: b.count === undefined ? undefined : Number(b.count),
      owner: opt('owner', 10) as 'client' | 'company' | undefined,
      clientChoiceRef: opt('clientChoiceRef', 200),
      vendorName: opt('vendorName', 120),
      vendorPhone: opt('vendorPhone', 40),
      linkMethod: opt('linkMethod', 120),
      linkConfirmed: opt('linkConfirmed', 10) as 'yes' | 'no' | 'unknown' | undefined,
      note: opt('note', 500),
    };
    return this.db.asUser(uid, (svc, u) => svc.saveCmsReadinessDevice(u, siteId, input));
  }

  @Post('cms/readiness/:siteId/devices/:deviceId/remove')
  cmsReadinessRemoveDevice(
    @UserId() uid: string,
    @Param('siteId') siteId: string,
    @Param('deviceId') deviceId: string,
    @Body() b: Record<string, unknown>,
  ) {
    const reason = str(b.reason, 'reason', 300);
    return this.db.asUser(uid, (svc, u) => svc.removeCmsReadinessDevice(u, siteId, deviceId, reason));
  }

  @Post('cms/readiness/:siteId/review')
  cmsReadinessReview(@UserId() uid: string, @Param('siteId') siteId: string, @Body() b: Record<string, unknown>) {
    if (b.decision !== 'pass' && b.decision !== 'return') throw new BadRequestException('decision must be pass or return');
    const decision = b.decision;
    const note = str(b.note, 'note', 500);
    const fingerprint = str(b.fingerprint, 'fingerprint', 100);
    return this.db.asUser(uid, (svc, u) => svc.reviewCmsReadiness(u, siteId, { decision, note, fingerprint }));
  }

  @Post('arms/requests/:id/review')
  reviewArmsRequest(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.decision !== 'pass' && b.decision !== 'return') throw new BadRequestException('decision must be pass or return');
    const decision = b.decision;
    const note = b.note === undefined ? '' : str(b.note, 'note', 500);
    return this.db.asUser(uid, (svc, u) => svc.reviewArmsRequest(u, id, decision, note));
  }

  // Police call or visit help (Fauzan, 3 Nov 2026): the company asks, Arms Control assigns and records, the company confirms.
  @Get('arms/police-help')
  policeHelp(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.policeHelp(u));
  }

  @Post('arms/police-help')
  askPoliceHelp(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const companyId = str(b.companyId, 'companyId', 40);
    if (!/^[a-z0-9-]{1,40}$/.test(companyId)) throw new BadRequestException('companyId is not valid');
    if (b.kind !== 'PHONE_CALL' && b.kind !== 'VISIT_NOW' && b.kind !== 'VISIT_BOOKED') throw new BadRequestException('kind is not valid');
    if (b.reason !== 'ARMOURY_CHECK' && b.reason !== 'DOCUMENT_CHECK' && b.reason !== 'FIREARM_QUERY' && b.reason !== 'OTHER')
      throw new BadRequestException('reason is not valid');
    const kind: 'PHONE_CALL' | 'VISIT_NOW' | 'VISIT_BOOKED' = b.kind;
    const reason: 'ARMOURY_CHECK' | 'DOCUMENT_CHECK' | 'FIREARM_QUERY' | 'OTHER' = b.reason;
    const input = {
      companyId,
      kind,
      reason,
      expectedAt: b.expectedAt == null ? null : str(b.expectedAt, 'expectedAt', 40),
      policeUnit: str(b.policeUnit, 'policeUnit', 160),
      officer: b.officer == null ? '' : str(b.officer, 'officer', 160),
      asked: str(b.asked, 'asked', 1000),
      contactName: str(b.contactName, 'contactName', 120),
      contactPhone: str(b.contactPhone, 'contactPhone', 24),
    };
    return this.db.asUser(uid, (svc, u) => svc.askPoliceHelp(u, input));
  }

  @Post('arms/police-help/:id/assign')
  assignPoliceHelp(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.how !== 'PHONE' && b.how !== 'ON_SITE') throw new BadRequestException('how must be PHONE or ON_SITE');
    const how: 'PHONE' | 'ON_SITE' = b.how;
    const input = {
      name: str(b.name, 'name', 120),
      phone: str(b.phone, 'phone', 24),
      how,
      eta: b.eta == null ? null : str(b.eta, 'eta', 40),
      note: b.note == null ? '' : str(b.note, 'note', 500),
    };
    return this.db.asUser(uid, (svc, u) => svc.assignPoliceHelp(u, id, input));
  }

  @Post('arms/police-help/:id/outcome')
  policeHelpOutcome(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      note: str(b.note, 'note', 2000),
      followUp: b.followUp == null ? '' : str(b.followUp, 'followUp', 1000),
      proof: proofList(b.proof),
    };
    return this.db.asUser(uid, (svc, u) => svc.recordPoliceHelpOutcome(u, id, input));
  }

  @Post('arms/police-help/:id/answer')
  answerPoliceHelp(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (b.decision !== 'confirm' && b.decision !== 'return') throw new BadRequestException('decision must be confirm or return');
    const decision = b.decision;
    const note = str(b.note, 'note', 1000);
    return this.db.asUser(uid, (svc, u) => svc.answerPoliceHelp(u, id, decision, note));
  }

  @Post('arms/police-help/:id/withdraw')
  withdrawPoliceHelp(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const note = str(b.note, 'note', 1000);
    return this.db.asUser(uid, (svc, u) => svc.withdrawPoliceHelp(u, id, note));
  }

  // Management fees between any group companies, from the signed agreements, set by the Finance Director or the CEO
  // with a reason (Fauzan, 2 Nov 2026; any PWVSB company, 5 Nov 2026).
  @Get('finance/management-fees')
  managementFees(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.managementFees(u));
  }

  @Post('finance/management-fees/:companyId')
  setManagementFee(@UserId() uid: string, @Param('companyId') companyId: string, @Body() b: Record<string, unknown>) {
    const kind = (['percent', 'fixed', 'end'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be percent, fixed or end');
    const chargedBy = str(b.chargedBy ?? '', 'chargedBy', 40);
    if (!chargedBy) throw new BadRequestException('chargedBy is required');
    if (kind !== 'end' && typeof b.value !== 'number') throw new BadRequestException('value must be a number');
    if (b.inSiteProfit !== undefined && typeof b.inSiteProfit !== 'boolean')
      throw new BadRequestException('inSiteProfit must be true or false');
    if (b.from !== undefined && (typeof b.from !== 'string' || !/^\d{4}-\d{2}$/.test(b.from)))
      throw new BadRequestException('from must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) =>
      svc.setManagementFee(u, companyId.slice(0, 40), {
        chargedBy,
        kind,
        value: kind === 'end' ? undefined : (b.value as number),
        agreementRef: str(b.agreementRef ?? '', 'agreementRef', 120),
        reason: str(b.reason ?? '', 'reason', 300),
        from: b.from as string | undefined,
        inSiteProfit: typeof b.inSiteProfit === 'boolean' ? b.inSiteProfit : undefined,
      }),
    );
  }

  // The month's management fee bills between group companies (draft, not an invoice).
  @Get('finance/management-fee-bills')
  managementFeeBills(@UserId() uid: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) => svc.managementFeeBills(u, month));
  }

  // Government Operations: site profit and loss, salary check and guards on leave (Fauzan, 2 Nov 2026).
  @Get('ops/government')
  govOpsMonitor(@UserId() uid: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) => svc.govOpsMonitor(u, month));
  }

  // Private Operations (Sasa Team): the same for private-sector sites (Fauzan, 2 Nov 2026).
  @Get('ops/private')
  privateOpsMonitor(@UserId() uid: string, @Query('month') month?: string) {
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    return this.db.asUser(uid, (svc, u) => svc.privateOpsMonitor(u, month));
  }

  @Get('ops/region')
  regionalOps(@UserId() uid: string, @Query('region') region?: string) {
    if (region !== undefined && !/^[a-z_]{1,32}$/.test(region)) throw new BadRequestException('region is not valid');
    return this.db.asUser(uid, (svc, u) => svc.regionalOps(u, region));
  }

  @Get('hr')
  hr(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.hrMonitor(u));
  }

  @Get('insurance')
  insurance(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.insurance(u));
  }

  // ----- Insurance policy register steps (real use, 5 Nov 2026) -----
  @Post('insurance/policies/:id/premium')
  recordInsurancePremium(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordInsurancePremium(u, id.slice(0, 120), { paidOn: date(b.paidOn, 'paidOn'), ref: str(b.ref, 'ref', 60) }),
    );
  }

  @Post('insurance/policies/:id/renew')
  renewInsurancePolicy(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const num = (v: unknown, name: string) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${name} must be a number`);
      return v;
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.renewInsurancePolicy(u, id.slice(0, 120), {
        insurer: str(b.insurer, 'insurer', 100),
        broker: b.broker == null || b.broker === '' ? null : str(b.broker, 'broker', 100),
        policyNo: str(b.policyNo, 'policyNo', 60),
        sumInsured: num(b.sumInsured, 'sumInsured'),
        premium: num(b.premium, 'premium'),
        startsOn: date(b.startsOn, 'startsOn'),
        expiresOn: date(b.expiresOn, 'expiresOn'),
        premiumDueOn: date(b.premiumDueOn, 'premiumDueOn'),
        scheduleRef: b.scheduleRef == null || b.scheduleRef === '' ? null : str(b.scheduleRef, 'scheduleRef', 200),
      }),
    );
  }

  @Post('insurance/policies/:id/cancel')
  cancelInsurancePolicy(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) =>
      svc.cancelInsurancePolicy(u, id.slice(0, 120), { on: date(b.on, 'on'), reason: str(b.reason, 'reason', 300) }),
    );
  }

  // Flow gap 4 (28 Nov 2026): open the insurance claim from a serious case, or say why there is none.
  @Post('cases/:id/insurance')
  caseInsurance(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const action = b?.action === 'claim' ? 'claim' : b?.action === 'no_claim' ? 'no_claim' : null;
    if (!action) throw new BadRequestException('action must be claim or no_claim');
    return this.db.asUser(uid, (svc, u) =>
      svc.caseInsurance(u, id.slice(0, 120), {
        action,
        policyId: b.policyId == null ? undefined : str(b.policyId, 'policyId', 120),
        amountClaimed: b.amountClaimed == null ? undefined : Number(b.amountClaimed),
        note: b.note == null ? '' : str(b.note, 'note', 300),
      }),
    );
  }

  // Flow gap 4: a client's loss claim on a case.
  @Post('cases/:id/client-claim/:action')
  caseClientClaim(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: Record<string, unknown>) {
    const a = (['record', 'agree', 'dispute', 'drop', 'settle', 'recover'] as const).find((x) => x === action);
    if (!a) throw new BadRequestException('unknown client claim step');
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) =>
      svc.caseClientClaim(u, id.slice(0, 120), a, {
        amount: body.amount == null ? undefined : Number(body.amount),
        clientRef: body.clientRef == null ? undefined : str(body.clientRef, 'clientRef', 80),
        what: body.what == null ? undefined : str(body.what, 'what', 300),
        note: body.note == null ? undefined : str(body.note, 'note', 500),
        how: body.how === 'paid' || body.how === 'credit_note' ? body.how : undefined,
        ref: body.ref == null ? undefined : str(body.ref, 'ref', 80),
        on: body.on == null ? undefined : date(body.on, 'on'),
        from: ['insurer', 'guard', 'none'].includes(String(body.from)) ? body.from : undefined,
        proof: body.proof == null ? undefined : proofList(body.proof),
      }),
    );
  }

  @Post('insurance-claims/:id/act')
  insuranceClaimAct(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequestException('Send the details as an object');
    const action = str(b.action ?? '', 'action', 30);
    return this.db.asUser(uid, (svc, u) => svc.insuranceClaimAct(u, id.slice(0, 120), action, b));
  }

  @Get('arms')
  armsOverview(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.armsOverview(u));
  }

  @Get('companies/:id/arms')
  arms(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.arms(u, id));
  }

  @Post('arms/issue')
  issueFirearm(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const input = {
      shiftId: str(b.shiftId, 'shiftId', 80),
      firearmId: str(b.firearmId, 'firearmId', 80),
      rounds: Number(b.rounds),
      witness: witness(b.witness),
      rfidScan: b.rfidScan ? str(b.rfidScan, 'rfidScan', 64) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.issueFirearm(u, input));
  }

  @Post('arms/jobs')
  planArmedJob(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['BODYGUARD', 'CIT', 'CDM', 'CASH_VAULT'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('kind must be BODYGUARD, CIT, CDM or CASH_VAULT');
    const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, 20).map((x) => String(x).slice(0, max)) : []);
    const police = b.policeApproval as { ref?: unknown; on?: unknown } | null | undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.planArmedJob(u, {
        companyId: str(b.companyId, 'companyId', 120),
        kind,
        client: str(b.client, 'client', 120),
        detail: b.detail == null ? '' : str(b.detail, 'detail', 300),
        start: str(b.start, 'start', 30),
        end: str(b.end, 'end', 30),
        crew: list(b.crew, 120),
        vehicle: b.vehicle == null || b.vehicle === '' ? null : str(b.vehicle, 'vehicle', 60),
        states: list(b.states, 40),
        policeApproval:
          police && police.ref ? { ref: str(police.ref, 'policeApproval.ref', 60), on: date(police.on, 'policeApproval.on') } : null,
      }),
    );
  }

  /** Flow gap 9 (Fauzan, 28 Nov 2026): call an armed job off before it starts, with the reason. */
  @Post('arms/jobs/:id/cancel')
  cancelArmedJob(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.cancelArmedJob(u, id.slice(0, 120), str(b?.reason ?? '', 'reason', 300)));
  }

  @Post('arms/jobs/:id/update')
  updateArmedJob(@UserId() uid: string, @Param('id') id: string, @Body() b: { status?: unknown; note?: unknown }) {
    const status = (['in_progress', 'completed', 'delayed', 'incident'] as const).find((k) => k === b.status);
    if (!status) throw new BadRequestException('status must be in_progress, completed, delayed or incident');
    return this.db.asUser(uid, (svc, u) => svc.updateArmedJob(u, id.slice(0, 120), status, str(b.note, 'note', 300)));
  }

  @Post('arms/movements/:id/return')
  returnFirearm(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = {
      movementId: id,
      roundsReturned: Number(b.roundsReturned),
      witness: witness(b.witness),
      rfidScan: b.rfidScan ? str(b.rfidScan, 'rfidScan', 64) : null,
    };
    return this.db.asUser(uid, (svc, u) => svc.returnFirearm(u, input));
  }

  @Post('arms/movements/:id/escalate')
  escalateFirearm(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.escalateFirearm(u, id));
  }

  @Post('vaults/:id/count')
  countVault(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const input = { counted: Number(b.counted), witness: witness(b.witness) };
    return this.db.asUser(uid, (svc, u) => svc.countVault(u, id, input));
  }

  @Get('companies/:id/commercial')
  commercial(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.commercial(u, id));
  }

  @Post('companies/:id/quotations')
  createQuotation(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const num = (v: unknown, name: string) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${name} must be a number`);
      return v;
    };
    const input = {
      client: str(b.client, 'client', 200),
      siteName: b.siteName == null ? '' : str(b.siteName, 'siteName', 200),
      tenderId: b.tenderId == null || b.tenderId === '' ? null : str(b.tenderId, 'tenderId', 80),
      guards: num(b.guards, 'guards'),
      hoursPerDay: b.hoursPerDay === 8 ? (8 as const) : (12 as const),
      ratePerGuard: num(b.ratePerGuard, 'ratePerGuard'),
      validDays: b.validDays == null ? 30 : num(b.validDays, 'validDays'),
      note: b.note == null ? '' : str(b.note, 'note', 2000),
      nepaliGuards: b.nepaliGuards == null ? 0 : num(b.nepaliGuards, 'nepaliGuards'),
      // The deployment proposal is checked and worked out again by the service (carried through, 3 Dec 2026).
      deployment: b.deployment == null ? undefined : (b.deployment as unknown),
    };
    return this.db.asUser(uid, (svc, u) => svc.createQuotation(u, id, input));
  }

  // P78: enter a new tender on the company's own screen (admin team, the owner, or the Director Office Administrator).
  @Post('companies/:id/tenders')
  addTender(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const num = (v: unknown, name: string) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${name} must be a number`);
      return v;
    };
    if (b.channel !== 'GOVERNMENT' && b.channel !== 'PRIVATE') throw new BadRequestException('channel must be GOVERNMENT or PRIVATE');
    const input = {
      ref: str(b.ref, 'ref', 60),
      title: str(b.title, 'title', 160),
      buyer: str(b.buyer, 'buyer', 120),
      channel: b.channel as 'GOVERNMENT' | 'PRIVATE',
      source: b.source == null ? '' : str(b.source, 'source', 80),
      owner: b.owner == null ? '' : str(b.owner, 'owner', 80),
      closesOn: str(b.closesOn, 'closesOn', 10),
      guards: num(b.guards, 'guards'),
      sites: b.sites == null ? 1 : num(b.sites, 'sites'),
      estMonthly: b.estMonthly == null ? null : num(b.estMonthly, 'estMonthly'),
      armed: b.armed === true,
    };
    return this.db.asUser(uid, (svc, u) => svc.addTender(u, id, input));
  }

  // Correct a draft or returned quotation's numbers, with a reason (review finding, 2 Nov 2026). Before :action so it matches first.
  @Post('quotations/:id/correct')
  correctQuotation(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const num = (v: unknown, name: string) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${name} must be a number`);
      return v;
    };
    const hours = num(b.hoursPerDay, 'hoursPerDay');
    if (hours !== 8 && hours !== 12) throw new BadRequestException('hoursPerDay must be 8 or 12');
    const input = {
      guards: num(b.guards, 'guards'),
      hoursPerDay: hours as 8 | 12,
      ratePerGuard: num(b.ratePerGuard, 'ratePerGuard'),
      validUntil: date(b.validUntil, 'validUntil'),
      reason: str(b.reason, 'reason', 500),
    };
    return this.db.asUser(uid, (svc, u) => svc.correctQuotation(u, id, input));
  }

  @Post('quotations/:id/:action')
  quotationAction(@UserId() uid: string, @Param('id') id: string, @Param('action') action: string, @Body() b: { note?: unknown }) {
    const a = QUOTE_ACTIONS.find((x) => x === action);
    if (!a) throw new BadRequestException('unknown action');
    const note = b.note == null ? '' : str(b.note, 'note', 2000);
    return this.db.asUser(uid, (svc, u) => svc.quotationAction(u, id, a, note));
  }

  @Post('tenders/:id/status')
  updateTender(@UserId() uid: string, @Param('id') id: string, @Body() b: { status?: unknown }) {
    const st = TENDER_STATUSES.find((x) => x === b.status);
    if (!st) throw new BadRequestException('unknown status');
    return this.db.asUser(uid, (svc, u) => svc.updateTender(u, id, st));
  }

  @Get('tender-protocol')
  tenderProtocol(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderProtocol(u));
  }

  @Post('tender-protocol')
  setTenderProtocol(@UserId() uid: string, @Body() b: { steps?: unknown; note?: unknown }) {
    if (!Array.isArray(b.steps) || b.steps.length > 60) throw new BadRequestException('steps must be a list of up to 60');
    const steps = b.steps.map((x: Record<string, unknown>) => ({
      id: x?.id == null ? undefined : str(x.id, 'id', 40),
      label: str(x?.label, 'label', 120),
      detail: x?.detail == null ? '' : str(x.detail, 'detail', 400),
      before: (['preparing', 'submitted'] as const).find((v) => v === x?.before) ?? badStepStage(),
      needsDocument: x?.needsDocument === true,
      section: x?.section == null ? undefined : str(x.section, 'section', 60),
      code: x?.code == null ? undefined : str(x.code, 'code', 10),
      managerOnly: x?.managerOnly === true,
      auto: (['MANAGER', 'SLIP'] as const).find((v) => v === x?.auto),
    }));
    return this.db.asUser(uid, (svc, u) => svc.setTenderProtocol(u, { steps, note: str(b.note, 'note', 300) }));
  }

  @Post('tenders/:id/steps/:stepId')
  doTenderStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() b: { note?: unknown; proof?: unknown; status?: unknown; ref?: unknown; paperIds?: unknown },
  ) {
    const paperIds = Array.isArray(b.paperIds) ? b.paperIds.slice(0, 10).map((x) => str(x, 'paperIds', 40)) : [];
    const opts = {
      status: b.status === 'na' ? ('na' as const) : ('done' as const),
      ref: b.ref == null ? '' : str(b.ref, 'ref', 60),
      paperIds,
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.doTenderStep(u, id, stepId.slice(0, 40), b.note == null ? '' : str(b.note, 'note', 300), proofList(b.proof), opts),
    );
  }

  /** Several guide or checklist items ticked together with one note (Fauzan, 1 Dec 2026). */
  @Post('tenders/:id/tick')
  doTenderSteps(@UserId() uid: string, @Param('id') id: string, @Body() b: { stepIds?: unknown; note?: unknown }) {
    const stepIds = Array.isArray(b.stepIds) ? b.stepIds.slice(0, 60).map((x) => str(x, 'stepIds', 40)) : [];
    return this.db.asUser(uid, (svc, u) => svc.doTenderSteps(u, id, stepIds, b.note == null ? '' : str(b.note, 'note', 300)));
  }

  @Post('tenders/:id/steps/:stepId/undo')
  undoTenderStep(@UserId() uid: string, @Param('id') id: string, @Param('stepId') stepId: string) {
    return this.db.asUser(uid, (svc, u) => svc.undoTenderStep(u, id, stepId.slice(0, 40)));
  }

  @Post('tenders/:id/steps/:stepId/na')
  confirmTenderNa(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() b: { accept?: unknown; note?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.confirmTenderNa(u, id, stepId.slice(0, 40), b.accept === true, str(b.note ?? '', 'note', 300)),
    );
  }

  @Post('tenders/:id/steps/:stepId/plan')
  planTenderStep(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() b: { pic?: unknown; due?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.planTenderStep(u, id, stepId.slice(0, 40), str(b.pic, 'pic', 80), b.due == null || b.due === '' ? null : str(b.due, 'due', 10)),
    );
  }

  @Post('tenders/:id/decision')
  decideTender(@UserId() uid: string, @Param('id') id: string, @Body() b: { choice?: unknown; reason?: unknown }) {
    const choice = (['TERUSKAN', 'TANGGUH', 'TIDAK_BIDA'] as const).find((c) => c === b.choice);
    if (!choice) throw new BadRequestException('choice must be TERUSKAN, TANGGUH or TIDAK_BIDA');
    return this.db.asUser(uid, (svc, u) => svc.decideTender(u, id, choice, b.reason == null ? '' : str(b.reason, 'reason', 300)));
  }

  @Post('tenders/:id/record')
  tenderRecord(@UserId() uid: string, @Param('id') id: string, @Body() b: { record?: unknown; leadOnly?: unknown }) {
    if (!b.record || typeof b.record !== 'object' || Array.isArray(b.record)) throw new BadRequestException('record must be an object');
    if (JSON.stringify(b.record).length > 20_000) throw new BadRequestException('record is too large');
    const leadOnly = typeof b.leadOnly === 'boolean' ? b.leadOnly : undefined;
    return this.db.asUser(uid, (svc, u) => svc.setTenderRecord(u, id, b.record as TenderRecord, leadOnly));
  }

  /** KKM guide (Fauzan, 2 Dec 2026, "All four"): add its checklist to a KKM tender. */
  @Post('tenders/:id/kkm/checklist')
  tenderKkmChecklist(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.addTenderKkmChecklist(u, str(id, 'id', 80)));
  }

  /** The company's own answers for the KKM score estimate and its own price for the HIJ check. */
  @Post('tenders/:id/kkm')
  tenderKkm(@UserId() uid: string, @Param('id') id: string, @Body() b: { answers?: unknown; ourMonthly?: unknown; variancePct?: unknown }) {
    if (b?.answers != null && (typeof b.answers !== 'object' || Array.isArray(b.answers)))
      throw new BadRequestException('answers must be an object');
    if (JSON.stringify(b ?? {}).length > 5_000) throw new BadRequestException('answers are too large');
    const input: { answers?: unknown; ourMonthly?: unknown; variancePct?: unknown } = { answers: b?.answers ?? {} };
    if (b && 'ourMonthly' in b) input.ourMonthly = b.ourMonthly;
    if (b && 'variancePct' in b) input.variancePct = b.variancePct;
    return this.db.asUser(uid, (svc, u) => svc.setTenderKkm(u, str(id, 'id', 80), input));
  }

  @Post('tenders/:id/queries')
  addTenderQuery(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown; ref?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.addTenderQuery(u, id, str(b.text, 'text', 500), b.ref == null ? '' : str(b.ref, 'ref', 60)));
  }

  @Post('tenders/:id/queries/:queryId')
  setTenderQuery(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('queryId') qid: string,
    @Body() b: { status?: unknown; answer?: unknown },
  ) {
    const status = (['open', 'sent', 'answered'] as const).find((x) => x === b.status);
    if (!status) throw new BadRequestException('status must be open, sent or answered');
    return this.db.asUser(uid, (svc, u) =>
      svc.setTenderQuery(u, id, qid.slice(0, 20), status, b.answer == null ? '' : str(b.answer, 'answer', 500)),
    );
  }

  @Post('tenders/:id/papers')
  tenderPapers(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; proof?: unknown }) {
    const kind = (['IKLAN', 'ARAHAN', 'TEKNIKAL', 'KEWANGAN', 'HARGA', 'TAKLIMAT', 'PINDAAN', 'PENGHANTARAN'] as const).find(
      (k) => k === b.kind,
    );
    if (!kind) throw new BadRequestException('unknown kind of paper');
    return this.db.asUser(uid, (svc, u) => svc.addTenderPapers(u, id, kind, proofList(b.proof)));
  }

  @Post('tenders/:id/files')
  tenderBidFiles(@UserId() uid: string, @Param('id') id: string, @Body() b: { files?: unknown }) {
    if (!Array.isArray(b.files) || b.files.length > 30) throw new BadRequestException('files must be a list of at most 30');
    const parts = ['TEKNIKAL', 'KEWANGAN', 'HARGA', 'LAIN'] as const;
    const files = b.files.map((f: { id?: unknown; part?: unknown; required?: unknown }) => {
      const part = parts.find((p) => p === f?.part);
      if (!part) throw new BadRequestException('part must be TEKNIKAL, KEWANGAN, HARGA or LAIN');
      return { ...(typeof f.id === 'string' ? { id: f.id.slice(0, 20) } : {}), part, required: str(f.required, 'required', 120) };
    });
    return this.db.asUser(uid, (svc, u) => svc.setTenderBidFiles(u, id, files));
  }

  /** Audit fix A3 (1 Dec 2026): fill a bid file from the company paper library. */

  @Post('tenders/:id/files/:fileId')
  uploadTenderBidFile(@UserId() uid: string, @Param('id') id: string, @Param('fileId') fileId: string, @Body() b: { proof?: unknown }) {
    // Up to 10 PDFs, joined into one bid file (Fauzan, 2 Dec 2026).
    return this.db.asUser(uid, (svc, u) => svc.uploadTenderBidFile(u, id, fileId.slice(0, 20), proofList(b.proof, 10)));
  }

  /** The tender bot reads the tender papers and fills only what is empty (Fauzan, 1 Dec 2026, card "Build A to D"). */
  @Post('tenders/:id/bot/read')
  tenderBotRead(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderBotRead(u, str(id, 'id', 80)));
  }

  /** The tender bot puts a library paper or a draft from Prima's records into one bid file slot. */
  @Post('tenders/:id/files/:fileId/bot')
  tenderBotFile(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Body() b: { paperId?: unknown; paperIds?: unknown; kind?: unknown },
  ) {
    const paperId = b?.paperId == null ? undefined : str(b.paperId, 'paperId', 80);
    const paperIds = Array.isArray(b?.paperIds) ? b.paperIds.slice(0, 10).map((x) => str(x, 'paperIds', 80)) : undefined;
    const kind = b?.kind == null ? undefined : str(b.kind, 'kind', 20);
    return this.db.asUser(uid, (svc, u) => svc.tenderBotFile(u, str(id, 'id', 80), fileId.slice(0, 20), { paperId, paperIds, kind }));
  }

  /** Gather every uploaded bid file into one ZIP, one folder per envelope, with the upload list (Fauzan, 2 Dec 2026). */
  @Post('tenders/:id/pack')
  tenderBidPack(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderBidPack(u, str(id, 'id', 80)));
  }

  @Post('tenders/:id/files/:fileId/check')
  confirmTenderBidFile(@UserId() uid: string, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.db.asUser(uid, (svc, u) => svc.confirmTenderBidFile(u, id, fileId.slice(0, 20)));
  }

  @Post('tenders/:id/checklist/draft')
  draftChecklist(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.draftTenderChecklist(u, id));
  }

  @Post('tenders/:id/checklist/review')
  reviewChecklist(@UserId() uid: string, @Param('id') id: string, @Body() b: { remove?: unknown; add?: unknown; note?: unknown }) {
    const remove = Array.isArray(b.remove) ? b.remove.slice(0, 50).map((x) => str(x, 'remove', 40)) : [];
    const add = Array.isArray(b.add)
      ? b.add.slice(0, 20).map((x: Record<string, unknown>) => ({
          label: str(x?.label, 'label', 120),
          detail: x?.detail == null ? '' : str(x.detail, 'detail', 400),
          ref: x?.ref == null ? '' : str(x.ref, 'ref', 60),
          needsDocument: x?.needsDocument === true,
        }))
      : [];
    return this.db.asUser(uid, (svc, u) => svc.reviewTenderChecklist(u, id, { remove, add, note: str(b.note, 'note', 300) }));
  }

  @Post('tenders/:id/verify')
  verifyTender(@UserId() uid: string, @Param('id') id: string, @Body() b: { approve?: unknown; note?: unknown }) {
    // The AI check runs once when the preparer signs a desk bid, if TENDER_AI_CHECK_ENABLED and Arisha's settings are on.
    const ai = sharedTenderAiChecker() ?? undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.verifyTender(u, id, b.approve === true, b.note == null ? '' : str(b.note, 'note', 1500), ai),
    );
  }

  @Post('tenders/:id/ai-flags/:flagId')
  answerTenderAiFlag(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('flagId') flagId: string,
    @Body() b: { status?: unknown; note?: unknown },
  ) {
    if (b.status !== 'FIXED' && b.status !== 'NOT_NEEDED') throw new BadRequestException('status must be FIXED or NOT_NEEDED');
    return this.db.asUser(uid, (svc, u) =>
      svc.answerTenderAiFlag(u, id, str(flagId, 'flagId', 40), b.status as 'FIXED' | 'NOT_NEEDED', str(b.note ?? '', 'note', 300)),
    );
  }

  @Post('tenders/:id/submit')
  submitTender(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { note?: unknown; proof?: unknown; receipt?: unknown; lodgedAt?: unknown },
  ) {
    const slip = {
      receipt: b.receipt == null ? '' : str(b.receipt, 'receipt', 80),
      lodgedAt: b.lodgedAt == null || b.lodgedAt === '' ? undefined : str(b.lodgedAt, 'lodgedAt', 20),
    };
    return this.db.asUser(uid, (svc, u) =>
      svc.submitTender(u, id, b.note == null ? '' : str(b.note, 'note', 300), proofList(b.proof), slip),
    );
  }

  @Get('reports')
  reports(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.reports(u));
  }

  @Post('reports/list')
  setReportDefs(@UserId() uid: string, @Body() b: { defs?: unknown; note?: unknown }) {
    if (!Array.isArray(b.defs)) throw new BadRequestException('defs must be a list');
    const defs = (b.defs as Record<string, unknown>[]).slice(0, 40).map((d) => ({
      id: String(d?.id ?? '').slice(0, 40),
      name: String(d?.name ?? '').slice(0, 80),
      detail: String(d?.detail ?? '').slice(0, 300),
      from: d?.from === 'department' ? ('department' as const) : ('company' as const),
      department: d?.department == null ? undefined : (String(d.department).slice(0, 30) as ReportDef['department']),
      frequency: d?.frequency === 'monthly' ? ('monthly' as const) : ('weekly' as const),
      dueDay: Number(d?.dueDay),
      active: d?.active !== false,
    }));
    return this.db.asUser(uid, (svc, u) => svc.setReportDefs(u, defs, str(b.note, 'note', 300)));
  }

  @Post('reports')
  submitReport(
    @UserId() uid: string,
    @Body() b: { defId?: unknown; period?: unknown; companyId?: unknown; note?: unknown; proof?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.submitReport(u, {
        defId: str(b.defId, 'defId', 40),
        period: str(b.period, 'period', 10),
        companyId: b.companyId == null ? null : str(b.companyId, 'companyId', 60),
        note: b.note == null ? '' : str(b.note, 'note', 300),
        proof: proofList(b.proof),
        sections: Array.isArray((b as { sections?: unknown }).sections)
          ? (b as { sections: unknown[] }).sections.slice(0, 20).map((x) => str(x, 'sections', 160))
          : undefined,
      }),
    );
  }

  @Get('meetings')
  meetings(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.meetings(u));
  }

  @Post('meetings')
  scheduleMeeting(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const kind = (['board', 'management', 'operations', 'department', 'client', 'toolbox', 'other'] as const).find((k) => k === b.kind);
    if (!kind) throw new BadRequestException('unknown kind of meeting');
    const every =
      b.repeat == null ? null : (['weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly'] as const).find((k) => k === b.repeat);
    if (b.repeat != null && !every) throw new BadRequestException('unknown repeat');
    const times = b.times == null ? undefined : Number(b.times);
    return this.db.asUser(uid, (svc, u) =>
      svc.scheduleMeeting(u, {
        companyId: b.companyId == null ? null : str(b.companyId, 'companyId', 60),
        kind,
        title: str(b.title, 'title', 120),
        start: str(b.start, 'start', 40),
        end: str(b.end, 'end', 40),
        location: b.location == null ? '' : str(b.location, 'location', 120),
        attendees: Array.isArray(b.attendees) ? b.attendees.slice(0, 40).map((a) => str(a, 'attendee', 80)) : [],
        agenda: b.agenda == null ? '' : str(b.agenda, 'agenda', 2000),
        attendeeIds: idList(b.attendeeIds),
        sectionKey: b.sectionKey == null ? null : str(b.sectionKey, 'sectionKey', 40),
        seriesKey: b.seriesKey == null ? null : str(b.seriesKey, 'seriesKey', 80),
        repeat: every,
        times,
      }),
    );
  }

  @Post('meetings/:id/change')
  changeMeeting(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const opt = (k: string, max: number) => (b[k] == null ? undefined : str(b[k], k, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.changeMeeting(u, id.slice(0, 120), {
        title: opt('title', 120),
        start: opt('start', 40),
        end: opt('end', 40),
        location: opt('location', 120),
        agenda: opt('agenda', 2000),
        attendeeIds: b.attendeeIds == null ? undefined : idList(b.attendeeIds),
        attendees: Array.isArray(b.attendees) ? b.attendees.slice(0, 40).map((a) => str(a, 'attendee', 80)) : undefined,
        reason: str(b.reason, 'reason', 300),
      }),
    );
  }

  @Post('meetings/:id/cancel')
  cancelMeeting(@UserId() uid: string, @Param('id') id: string, @Body() b: { reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.cancelMeeting(u, id.slice(0, 120), str(b.reason, 'reason', 300)));
  }

  @Post('meetings/:id/answer')
  answerMeeting(@UserId() uid: string, @Param('id') id: string, @Body() b: { answer?: unknown; note?: unknown }) {
    const answer = (['yes', 'no', 'maybe'] as const).find((a) => a === b.answer);
    if (!answer) throw new BadRequestException('answer must be yes, no or maybe');
    return this.db.asUser(uid, (svc, u) => svc.answerMeeting(u, id.slice(0, 120), answer, b.note == null ? '' : str(b.note, 'note', 200)));
  }

  @Post('meetings/:id/minutes')
  addMinutes(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown; attendance?: unknown }) {
    if (b.attendance != null && (!Array.isArray(b.attendance) || b.attendance.length > 100))
      throw new BadRequestException('attendance must be a list');
    const attendance = Array.isArray(b.attendance)
      ? b.attendance.map((a: Record<string, unknown>) => {
          const state = (['present', 'apology', 'absent'] as const).find((x) => x === a?.state);
          if (!state) throw new BadRequestException('attendance state must be present, apology or absent');
          return {
            userId: a?.userId == null ? null : str(a.userId, 'userId', 120),
            name: a?.name == null ? '' : str(a.name, 'name', 80),
            state,
          };
        })
      : undefined;
    return this.db.asUser(uid, (svc, u) => svc.addMinutes(u, id, str(b.text, 'text', 20_000), attendance));
  }

  @Post('meetings/:id/summary-check')
  checkSummary(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown; actions?: unknown }) {
    const actions = Array.isArray(b.actions)
      ? b.actions.slice(0, 40).map((a: Record<string, unknown>) => ({
          text: str(a?.text, 'text', 300),
          owner: a?.owner == null ? '' : str(a.owner, 'owner', 80),
          ownerId: a?.ownerId == null ? null : str(a.ownerId, 'ownerId', 120),
          due: a?.due == null ? null : str(a.due, 'due', 10),
        }))
      : undefined;
    return this.db.asUser(uid, (svc, u) =>
      svc.checkMeetingSummary(u, id, { text: b.text == null ? undefined : str(b.text, 'text', 2000), actions }),
    );
  }

  // P78: add an action item the minutes reader missed; the service checks who runs the meeting.
  @Post('meetings/:id/actions')
  addMeetingAction(@UserId() uid: string, @Param('id') id: string, @Body() b: { text?: unknown; owner?: unknown; due?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.addMeetingAction(u, id.slice(0, 120), {
        text: str(b?.text ?? '', 'text', 300),
        owner: str(b?.owner ?? '', 'owner', 80),
        due: b?.due == null || b.due === '' ? null : date(b.due, 'due'),
      }),
    );
  }

  @Post('meetings/:id/actions/:index')
  setAction(@UserId() uid: string, @Param('id') id: string, @Param('index') index: string, @Body() b: { done?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setMeetingAction(u, id, Number.parseInt(index, 10), b.done === true, b.note == null ? '' : str(b.note, 'note', 300)),
    );
  }

  @Post('meetings/:id/prep')
  setPrep(@UserId() uid: string, @Param('id') id: string, @Body() b: { index?: unknown; done?: unknown; add?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.setMeetingPrep(u, id, {
        index: b.index == null ? undefined : Number(b.index),
        done: b.done === true,
        add: b.add == null ? undefined : str(b.add, 'add', 160),
      }),
    );
  }

  @Get('tender-groups')
  tenderGroups(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderGroups(u));
  }

  @Post('tender-groups')
  createTenderGroup(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.companyIds) || b.companyIds.length > 9) throw new BadRequestException('companyIds must be a list of up to 9');
    const ids = b.companyIds.map((x, i) => str(x, `companyIds[${i}]`, 40));
    return this.db.asUser(uid, (svc, u) => svc.createTenderGroup(u, str(b.sourceTenderId, 'sourceTenderId', 120), ids));
  }

  // Marketing desk (Fauzan, 22-23 Nov 2026): the service decides who may read the board and who may start the desk.
  @Get('marketing-board')
  marketingBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.marketingBoard(u));
  }

  // Company paper library (Marketing item AH7, 23 Nov 2026); module company-papers-v1. The service checks who may.
  @Get('companies/:companyId/papers')
  companyPapers(@UserId() uid: string, @Param('companyId') companyId: string) {
    return this.db.asUser(uid, (svc, u) => svc.companyPapers(u, str(companyId, 'companyId', 40)));
  }

  @Post('companies/:companyId/papers')
  addCompanyPaper(
    @UserId() uid: string,
    @Param('companyId') companyId: string,
    @Body()
    b: { kind?: unknown; title?: unknown; period?: unknown; issuedOn?: unknown; expiresOn?: unknown; note?: unknown; proof?: unknown },
  ) {
    const opt = (v: unknown, name: string, max: number) => (v == null || v === '' ? null : str(v, name, max));
    const input = {
      kind: str(b.kind, 'kind', 40),
      title: opt(b.title, 'title', 120),
      period: opt(b.period, 'period', 7),
      issuedOn: opt(b.issuedOn, 'issuedOn', 10),
      expiresOn: opt(b.expiresOn, 'expiresOn', 10),
      note: opt(b.note, 'note', 300),
    };
    return this.db.asUser(uid, (svc, u) => svc.addCompanyPaper(u, str(companyId, 'companyId', 40), input, proofList(b.proof)));
  }

  @Post('marketing-desk/no-entry-reason')
  setNoEntryReason(@UserId() uid: string, @Body() b: { companyId?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.setNoEntryReason(u, str(b.companyId, 'companyId', 40), str(b.reason, 'reason', 300)));
  }

  @Post('tenders/:id/hours')
  recordTenderHours(@UserId() uid: string, @Param('id') id: string, @Body() b: { hours?: unknown; note?: unknown }) {
    if (typeof b.hours !== 'number' || !Number.isFinite(b.hours)) throw new BadRequestException('hours must be a number');
    return this.db.asUser(uid, (svc, u) => svc.recordTenderHours(u, id, b.hours as number, b.note == null ? '' : str(b.note, 'note', 200)));
  }

  @Post('proposals')
  startProposal(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const opt = (k: string, max: number) => (b[k] == null ? '' : str(b[k], k, max));
    return this.db.asUser(uid, (svc, u) =>
      svc.startProposal(u, {
        companyId: str(b.companyId, 'companyId', 80),
        client: opt('client', 120),
        title: opt('title', 160),
        scope: opt('scope', 600),
        contact: opt('contact', 160),
        sendBy: opt('sendBy', 10),
        guards: b.guards,
        sites: b.sites,
      }),
    );
  }

  @Post('tenders/:id/to-it')
  sendTenderToIt(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; codes?: unknown; items?: unknown }) {
    const list = (v: unknown, name: string) =>
      v == null
        ? []
        : Array.isArray(v) && v.length <= 20
          ? v.map((x) => str(x, name, 120))
          : (() => {
              throw new BadRequestException(`${name} must be a list`);
            })();
    return this.db.asUser(uid, (svc, u) =>
      svc.sendTenderToIt(u, id, {
        kind: b.kind === 'quotation' ? 'quotation' : 'tender',
        codes: list(b.codes, 'codes'),
        items: list(b.items, 'items'),
      }),
    );
  }

  @Post('tenders/:id/attendee')
  nameTenderAttendee(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { kind?: unknown; attendee?: unknown; mofNamed?: unknown },
  ) {
    if (b.kind !== 'BRIEFING' && b.kind !== 'SITE_VISIT') throw new BadRequestException('kind must be BRIEFING or SITE_VISIT');
    const kind = b.kind;
    return this.db.asUser(uid, (svc, u) => svc.nameTenderAttendee(u, id, kind, str(b.attendee, 'attendee', 120), b.mofNamed === true));
  }

  @Post('tenders/:id/attendance')
  recordTenderAttendance(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { kind?: unknown; attended?: unknown; note?: unknown; proof?: unknown },
  ) {
    if (b.kind !== 'BRIEFING' && b.kind !== 'SITE_VISIT') throw new BadRequestException('kind must be BRIEFING or SITE_VISIT');
    if (typeof b.attended !== 'boolean') throw new BadRequestException('attended must be true or false');
    const kind = b.kind;
    const attended = b.attended;
    return this.db.asUser(uid, (svc, u) =>
      svc.recordTenderAttendance(u, id, kind, attended, b.note == null ? '' : str(b.note, 'note', 300), proofList(b.proof)),
    );
  }

  @Post('marketing-desk/start')
  startMarketingDesk(@UserId() uid: string, @Body() b: { from?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.startMarketingDesk(u, str(b.from, 'from', 10), str(b.note, 'note', 500)));
  }

  @Get('tender-board')
  tenderBoard(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderBoard(u));
  }

  @Get('tender-counter')
  tenderCounter(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderCounter(u));
  }

  @Get('director-office-counter')
  directorOfficeCounter(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.directorOfficeCounter(u));
  }

  @Get('tender-opportunities')
  tenderOpportunities(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderOpportunities(u));
  }

  @Post('tender-opportunities')
  recordTenderOpportunity(@UserId() uid: string, @Body() b: Record<string, unknown>) {
    const body = b && typeof b === 'object' ? b : {};
    return this.db.asUser(uid, (svc, u) =>
      svc.recordTenderOpportunity(u, {
        kind: body.kind,
        ref: body.ref,
        title: body.title,
        buyer: body.buyer,
        channel: body.channel,
        source: body.source,
        closesOn: body.closesOn,
        guards: body.guards,
        note: body.note,
        companyIds: body.companyIds,
        companyId: body.companyId,
      }),
    );
  }

  @Post('tender-opportunities/:id/enter')
  enterTenderOpportunity(@UserId() uid: string, @Param('id') id: string, @Body() b: { companyIds?: unknown; note?: unknown }) {
    if (!Array.isArray(b?.companyIds) || b.companyIds.length > 40) throw new BadRequestException('Choose the companies.');
    const ids = b.companyIds.map((x, i) => str(x, `companyIds[${i}]`, 40));
    return this.db.asUser(uid, (svc, u) => svc.enterTenderOpportunity(u, str(id, 'id', 80), ids, typeof b.note === 'string' ? b.note : ''));
  }

  @Post('tender-opportunities/:id/brief/papers')
  addOpportunityPapers(@UserId() uid: string, @Param('id') id: string, @Body() b: { kind?: unknown; proof?: unknown }) {
    const kind = (['IKLAN', 'ARAHAN', 'TEKNIKAL', 'KEWANGAN', 'HARGA', 'TAKLIMAT', 'PINDAAN', 'PENGHANTARAN'] as const).find(
      (k) => k === b?.kind,
    );
    if (!kind) throw new BadRequestException('unknown kind of paper');
    return this.db.asUser(uid, (svc, u) => svc.addOpportunityPapers(u, str(id, 'id', 80), kind, proofList(b.proof)));
  }

  @Post('tender-opportunities/:id/brief/review')
  reviewOpportunityChecklist(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { remove?: unknown; add?: unknown; note?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.reviewOpportunityChecklist(u, str(id, 'id', 80), { remove: b?.remove, add: b?.add, note: b?.note }),
    );
  }

  @Post('tender-opportunities/:id/brief/facts')
  setOpportunityFacts(@UserId() uid: string, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.db.asUser(uid, (svc, u) => svc.setOpportunityFacts(u, str(id, 'id', 80), b && typeof b === 'object' ? b : {}));
  }

  @Post('tender-opportunities/:id/brief/share')
  shareOpportunityBrief(@UserId() uid: string, @Param('id') id: string, @Body() b: { note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.shareOpportunityBrief(u, str(id, 'id', 80), { note: b?.note }));
  }

  @Post('tender-opportunities/:id/pass')
  passTenderOpportunity(@UserId() uid: string, @Param('id') id: string, @Body() b: { companyId?: unknown; reason?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.passTenderOpportunity(u, str(id, 'id', 80), str(b?.companyId, 'companyId', 40), b?.reason));
  }

  @Get('tender-sources')
  tenderSources(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderSources(u));
  }

  @Post('tender-sources')
  addTenderSource(@UserId() uid: string, @Body() b: { buyer?: unknown; urls?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.addTenderSource(u, { buyer: b?.buyer, urls: b?.urls, note: b?.note }));
  }

  @Post('tender-sources/starter')
  loadTenderSourceStarter(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.loadTenderSourceStarter(u));
  }

  @Post('tender-sources/:id')
  updateTenderSource(@UserId() uid: string, @Param('id') id: string, @Body() b: { urls?: unknown; note?: unknown; active?: unknown }) {
    return this.db.asUser(uid, (svc, u) =>
      svc.updateTenderSource(u, str(id, 'id', 80), { urls: b?.urls, note: b?.note, active: b?.active }),
    );
  }

  @Post('tender-sources/:id/check')
  recordTenderSourceCheck(
    @UserId() uid: string,
    @Param('id') id: string,
    @Body() b: { status?: unknown; result?: unknown; followUp?: unknown; found?: unknown },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.recordTenderSourceCheck(u, str(id, 'id', 80), { status: b?.status, result: b?.result, followUp: b?.followUp, found: b?.found }),
    );
  }

  @Get('tenders/:id/portal-logins')
  tenderPortalLogins(@UserId() uid: string, @Param('id') id: string) {
    return this.db.asUser(uid, (svc, u) => svc.tenderPortalLogins(u, str(id, 'id', 80)));
  }

  @Post('tender-sources/:id/watch')
  setTenderSourceWatch(@UserId() uid: string, @Param('id') id: string, @Body() b: { allowed?: unknown; note?: unknown }) {
    return this.db.asUser(uid, (svc, u) => svc.setTenderSourceWatch(u, str(id, 'id', 80), { allowed: b?.allowed, note: b?.note }));
  }

  @Post('tender-sources/:id/finds/:key')
  answerTenderWatchFind(
    @UserId() uid: string,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body()
    b: {
      action?: unknown;
      note?: unknown;
      kind?: unknown;
      channel?: unknown;
      closesOn?: unknown;
      guards?: unknown;
      title?: unknown;
      ref?: unknown;
      companyIds?: unknown;
    },
  ) {
    return this.db.asUser(uid, (svc, u) =>
      svc.answerTenderWatchFind(u, str(id, 'id', 80), str(key, 'key', 32), {
        action: b?.action,
        note: b?.note,
        kind: b?.kind,
        channel: b?.channel,
        closesOn: b?.closesOn,
        guards: b?.guards,
        title: b?.title,
        ref: b?.ref,
        companyIds: Array.isArray(b?.companyIds) && b.companyIds.length <= 40 ? b.companyIds : [],
      }),
    );
  }

  @Get('compliance')
  compliance(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.compliance(u));
  }

  @Get('audit')
  audit(@UserId() uid: string) {
    return this.db.asUser(uid, (svc, u) => svc.auditLog(u));
  }
}

/** Where the JA Group app sends its data (Fauzan, 26 Oct 2026). It runs as the feed's own system sign-in, so row-level security still applies. */
const JA_DATASETS = {
  payroll: 'payroll',
  'foreign-workers': 'worker',
  incidents: 'incident',
  'pay-summary': 'paySummary',
  guards: 'guard',
} as const;

@Controller('api/integrations/ja/v1')
@UseGuards(FeedGuard)
export class JaFeedController {
  constructor(private db: Db) {}

  /**
   * What Prima recorded that the JA app takes back, so the permit board stays the same in both apps (Fauzan, 5 Nov
   * 2026). Signed POST like the deliveries: { "since": "<last asOf or next>" }.
   */
  @Post('foreign-worker-papers/changes')
  fwPaperChanges(@Body() body: { since?: unknown }) {
    const since =
      body?.since == null
        ? null
        : typeof body.since === 'string' && !Number.isNaN(Date.parse(body.since))
          ? body.since.slice(0, 40)
          : undefined;
    if (since === undefined) throw new BadRequestException('since must be a date and time, or left out for everything.');
    return this.db.asUser(process.env.JA_FEED_USER_ID ?? 'u-ja-sync', (svc, u) => svc.jaFwPaperChanges(u, since));
  }

  @Post(':dataset')
  ingest(@Param('dataset') dataset: string, @Body() body: { records?: unknown; covered?: unknown }) {
    const ds = JA_DATASETS[dataset as keyof typeof JA_DATASETS];
    if (!ds) throw new BadRequestException(`Unknown dataset. Use one of: ${Object.keys(JA_DATASETS).join(', ')}.`);
    if (!Array.isArray(body?.records)) throw new BadRequestException('Send { "records": [...] }.');
    return this.db.asUser(process.env.JA_FEED_USER_ID ?? 'u-ja-sync', (svc, u) =>
      svc.jaIngest(u, ds, body.records as unknown[], Array.isArray(body.covered) ? body.covered : []),
    );
  }
}

/** Where the office door system sends its readings through CMS (Fauzan, 27 Oct 2026). Same signed-call rules as the JA feed, with its own secrets. */
@Controller('api/integrations/door/v1')
@UseGuards(DoorFeedGuard)
export class DoorFeedController {
  constructor(private db: Db) {}

  @Post('events')
  ingest(@Body() body: { records?: unknown }) {
    if (!Array.isArray(body?.records)) throw new BadRequestException('Send { "records": [...] }.');
    return this.db.asUser(process.env.DOOR_FEED_USER_ID ?? 'u-door-sync', (svc, u) => svc.doorIngest(u, body.records as unknown[]));
  }
}

/**
 * Where the CCTV and sensor analytics system sends what it detects (Fauzan, 6 Nov 2026). Off until ANALYTICS_API_KEY and
 * ANALYTICS_SIGNING_SECRET are set; same signed-call rules as the other feeds. A detection is never verified by itself.
 */
@Controller('api/integrations/analytics/v1')
@UseGuards(AnalyticsFeedGuard)
export class AnalyticsFeedController {
  constructor(private db: Db) {}

  @Post('detections')
  ingest(@Body() b: Record<string, unknown>) {
    if (b.system !== 'cctv' && b.system !== 'sensor') throw new BadRequestException('system must be cctv or sensor');
    const system = b.system;
    const input = {
      siteId: str(b.siteId, 'siteId', 120),
      system: system as 'cctv' | 'sensor',
      device: str(b.device, 'device', 60),
      label: str(b.label, 'label', 120),
      confidence: typeof b.confidence === 'number' ? b.confidence : NaN,
    };
    return this.db.asUser(process.env.ANALYTICS_FEED_USER_ID ?? 'u-analytics-feed', (svc, u) => svc.recordAnalyticsDetection(u, input));
  }
}

/**
 * The company's in-house records server collects the sealed gate details (full identity number, IC picture, written
 * book pages) and confirms it holds them (Fauzan, 6 Nov 2026: police need the full data, kept 2 to 7 years). Off until
 * INHOUSE_API_KEY and INHOUSE_SIGNING_SECRET are set; same signed-call rules as the other feeds.
 */
@Controller('api/integrations/inhouse/v1')
@UseGuards(InhouseFeedGuard)
export class InhouseFeedController {
  constructor(private db: Db) {}

  @Post('gate-records/collect')
  collect(@Body() b: Record<string, unknown>) {
    const limit = typeof b.limit === 'number' ? b.limit : 100;
    return this.db.asUser(process.env.INHOUSE_FEED_USER_ID ?? 'u-inhouse-server', (svc, u) => svc.inhouseQueue(u, limit));
  }

  @Post('gate-records/confirm')
  confirm(@Body() b: Record<string, unknown>) {
    if (!Array.isArray(b.ids) || b.ids.some((x) => typeof x !== 'string')) throw new BadRequestException('Send { "ids": ["..."] }.');
    return this.db.asUser(process.env.INHOUSE_FEED_USER_ID ?? 'u-inhouse-server', (svc, u) => svc.inhouseConfirm(u, b.ids as string[]));
  }
}

/** Where Microsoft Planner changes come back (P1: Planner preferred). Same signed-call rules as the other feeds, with PLANNER_API_KEY and PLANNER_SIGNING_SECRET. */
@Controller('api/integrations/planner/v1')
@UseGuards(PlannerFeedGuard)
export class PlannerFeedController {
  constructor(private db: Db) {}

  @Post('tasks')
  ingest(@Body() body: { records?: unknown }) {
    if (!Array.isArray(body?.records)) throw new BadRequestException('Send { "records": [...] }.');
    return this.db.asUser(process.env.PLANNER_FEED_USER_ID ?? 'u-planner-sync', (svc, u) =>
      svc.plannerIngest(u, body.records as unknown[]),
    );
  }
}

/**
 * The page a client opens from a report link. No Prima sign-in: the signed link names one company, client and link,
 * the database session is limited to that company (Db.asShareLink), and the service re-checks the link is open. The
 * page is plain escaped HTML with no scripts; every failure gives the same "not available" page.
 */
@Controller('api/share')
export class ShareController {
  constructor(private db: Db) {}

  @Get(':token')
  async open(@Param('token') token: string, @Res() res: Response) {
    res.setHeader('Content-Security-Policy', shareCsp());
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.type('html');
    const ref = shareBase() === null ? null : verifyShare(token, shareSecret());
    if (!ref) return res.status(404).send(shareGonePage());
    try {
      const report = await this.db.asShareLink(ref.c, (svc) => svc.clientShareReport(ref.c, ref.k, ref.l));
      return res.status(200).send(shareReportPage(report, token));
    } catch {
      return res.status(404).send(shareGonePage());
    }
  }

  /** Client portal (A7): the client sends feedback or a request from the link page (plain form post). */
  @Post(':token/feedback')
  feedback(@Param('token') token: string, @Body() b: Record<string, unknown>, @Res() res: Response) {
    return this.send(token, 'feedback', b, res);
  }

  @Post(':token/request')
  request(@Param('token') token: string, @Body() b: Record<string, unknown>, @Res() res: Response) {
    return this.send(token, 'request', b, res);
  }

  private async send(token: string, kind: 'feedback' | 'request', b: Record<string, unknown>, res: Response) {
    res.setHeader('Content-Security-Policy', shareCsp());
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.type('html');
    const ref = shareBase() === null ? null : verifyShare(token, shareSecret());
    if (!ref) return res.status(404).send(shareGonePage());
    const s = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
    try {
      await this.db.asShareLink(ref.c, (svc) =>
        svc.clientShareSend(ref.c, ref.k, ref.l, {
          kind,
          from: s(b?.from, 120),
          score: Number(s(b?.score, 2)),
          comment: s(b?.comment, 500),
          requestKind: s(b?.requestKind, 30),
          what: s(b?.what, 500),
          neededBy: s(b?.neededBy, 10) || null,
          requestId: s(b?.requestId, 80) || null,
        }),
      );
      return res
        .status(200)
        .send(
          shareSentPage(
            true,
            kind === 'feedback'
              ? 'Your feedback has been sent to your security company.'
              : 'Your request has been sent. Your Operations Manager will follow it up.',
          ),
        );
    } catch (e) {
      if (e instanceof CoreBadRequest) return res.status(400).send(shareSentPage(false, e.message));
      return res.status(404).send(shareGonePage());
    }
  }

  /** Client portal (A7): one month's report PDF from the link. */
  @Get(':token/report/:period')
  async reportFile(@Param('token') token: string, @Param('period') period: string, @Res() res: Response) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const ref = shareBase() === null ? null : verifyShare(token, shareSecret());
    if (!ref || !/^\d{4}-\d{2}$/.test(period)) return res.status(404).type('html').send(shareGonePage());
    try {
      const f = await this.db.asShareLink(ref.c, (svc) => svc.clientShareReportFile(ref.c, ref.k, ref.l, period));
      const bytes = Buffer.from(f.data.slice(f.data.indexOf(',') + 1), 'base64');
      res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).type('application/pdf').send(bytes);
    } catch {
      return res.status(404).type('html').send(shareGonePage());
    }
  }
}

/** Successors on a critical post: up to five staff ids, each with how ready they are. */
function successorsOf(v: unknown): { userId: string; readiness: 'ready_now' | 'ready_later' | 'not_ready' }[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 5).map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const readiness = r.readiness === 'ready_now' || r.readiness === 'ready_later' || r.readiness === 'not_ready' ? r.readiness : null;
    if (!readiness) throw new BadRequestException('Say how ready each successor is.');
    return { userId: str(r.userId ?? '', 'userId', 80), readiness };
  });
}

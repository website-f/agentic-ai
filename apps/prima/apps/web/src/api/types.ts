import type { FindResult } from '@prima/core';
import type { CheckpointTagRead, IsoPack, KkmAnswers, NoteKind, QmsStandardCode, SiteService, WhatIfChange } from '@prima/core';
import { type DraftHelpClient } from './draft-help';
import { type KeyInClient } from './key-in';
import { type ExtractionClient } from './it-extraction';
import {
  type AlertItem,
  type ClientShareLink,
  type ClientShareReport,
  type ClientLostReason,
  type ArishaDraft,
  type CmsServiceKind,
  type ArishaAnswer,
  type ArishaFinanceDraft,
  type ArishaReviewDraft,
  type ArishaTurn,
  type DataMode,
  type ArmedJobStatus,
  type AttendanceIssue,
  type Case,
  type CaseType,
  type Company,
  type DisciplineStep,
  type FaceCapture,
  type FollowUpKind,
  type Home,
  type GrowthPanel,
  type GrowthMargin,
  type IsoDate,
  type PrimaService,
  type RecordKind,
  type ReportDef,
  type RecordValues,
  type EvidenceDoc,
  type FwPaper,
  type SocsoStatus,
  type ProofInput,
  type Quotation,
  type Severity,
  type Tender,
  type TenderDecisionChoice,
  type TenderBidPart,
  type TenderPaperKind,
  type TenderQuery,
  type TenderRecord,
  type TenderStatus,
  type User,
  type CleaningService,
  type SecurityPlanService,
  type CleaningProofInput,
  type CleaningSetupInput,
  type FinRequestAction,
  type FinCheckSection,
  type FinCloseAction,
  type FinPackKind,
  type FinPaymentAction,
  type FwRecruitStep,
  type TenderAttendanceKind,
  type ImportKind,
  type ImportOptions,
  type OrgImportReceipt,
  type GuardPayImportRow,
} from '@prima/core';
import { type ConnectionsClient } from './connections';
import type { CheckinClient } from './checkin';
export type * from './checkin';

export interface MyAlerts {
  items: AlertItem[];
  email: boolean;
  teamsChannel: boolean;
}
export type { ConnectionsClient, SharePointStatus, SharePointCheck, SharePointLibraries, SharePointItems } from './connections';
export type { ClientShareLink, ClientShareReport } from '@prima/core';
/** linksOn is false when the server has no link key or public address set: links cannot be made there. */
export type ClientShareLinksView = {
  canCreate: boolean;
  canRevoke?: boolean;
  links: (ClientShareLink & { live: boolean })[];
  linksOn: boolean;
  /** Client portal (A7): what the client sent through its links. */
  fromLink?: {
    ratings: { at: string; score: number; comment: string; from?: string }[];
    requests: { id: string; kind: string; what: string; from: string; at: string; neededBy: string | null; status: string }[];
  };
};
export type ClientPortalBoard = Awaited<ReturnType<import('@prima/core').PrimaService['clientPortalBoard']>>;
export type { CleaningProofInput, CleaningSetupInput } from '@prima/core';

type CS<K extends keyof CleaningService> = CleaningService[K] extends (...args: never[]) => Promise<infer T> ? T : never;
type DS<K extends keyof SecurityPlanService> = SecurityPlanService[K] extends (...args: never[]) => Promise<infer T> ? T : never;
export type CleaningBoard = CS<'board'>;
export type CleaningSiteView = CS<'site'>;
export type CleaningMonthly = CS<'monthly'>;
export type CleaningProofView = CS<'proof'>;
export type InventorySites = CS<'inventoryBoard'>;
export type SiteKitView = CS<'siteKit'>;
export type CloseOutView = CS<'closeOutList'>;
export type DutyPostsView = DS<'posts'>;
export type DutyOfficers = DS<'officers'>;
export type DutyRouteView = DS<'route'>;
export interface OfficerHoursInput {
  start: string;
  end: string;
  mealMin: number;
}
export interface StockLineInput {
  supplyId?: string;
  equipmentId?: string;
  qty: number;
  broken?: number;
}
export interface CleaningRecordInput {
  taskIds: string[];
  action: 'done' | 'checked' | 'redo' | 'missed' | 'not_needed';
  note: string;
  proof: CleaningProofInput | null;
  expectedStatuses?: Record<string, 'planned' | 'done' | 'checked' | 'redo' | 'missed' | 'not_needed'>;
}

type R<K extends keyof PrimaService> = PrimaService[K] extends (...args: never[]) => Promise<infer T> ? T : never;
export type ArmsRequestAction = Parameters<PrimaService['armsRequestStep']>[2];
export type ArmsRequestStepExtra = NonNullable<Parameters<PrimaService['armsRequestStep']>[4]>;
export type RaiseArmsRequestInput = Parameters<PrimaService['raiseArmsRequest']>[1];
export type SpecialOpsLegalFlags = R<'specialOpsLegalFlags'>;
export type ArmsLegalDesk = R<'armsLegalDesk'>;
export type ArmsTradingState = R<'armsTrading'>;
export type ApprovalLimitsView = R<'approvalLimits'>;
export type CashStandInView = R<'cashStandInBoard'>;
export type TransportBoard = R<'transportBoard'>;
export type AmRentCheck = R<'amRentCheck'>;
export type AmBuyInput = Parameters<PrimaService['amBuyRequest']>[1];
export type AmWhatsAppBoard = R<'amWhatsAppBoard'> & {
  connector: { configured: boolean; switchedOn: boolean; sending: boolean; missing: string[] };
};

export type Overview = R<'groupOverview'>;
export type CompanyDashboard = R<'companyDashboard'>;
export type SiteList = R<'sites'>;
export type SiteDetail = R<'siteDetail'>;
export type PeopleList = R<'people'>;
export type PersonDetail = R<'personDetail'>;
export type Roster = R<'roster'>;
export type Candidates = R<'candidates'>;
export type AttendanceDay = R<'attendance'>;
export type AttendanceAlerts = R<'attendanceAlerts'>;
export type DisciplineHistory = R<'disciplineHistory'>;
export type GuardProfile = R<'guardProfile'>;
export type MyDuty = R<'myDuty'>;
/** My HR (1 Dec 2026): the person's own payslips, contributions and clock-in records. */
export type MyPayslips = R<'myPayslips'>;
export type MyContributions = R<'myContributions'>;
export type MyClockRecords = R<'myClockRecords'>;
type G<K extends keyof import('@prima/core').GuardPhoneService> = import('@prima/core').GuardPhoneService[K] extends (
  ...args: never[]
) => Promise<infer T>
  ? T
  : never;
export type GuardPhoneCode = G<'issueCode'>;
export type GuardPhoneList = G<'phones'>;
export type GuardPhoneBoard = G<'board'>;
export type MyStaffClock = R<'myStaffClock'>;
export type StaffClockBoard = R<'staffClockBoard'>;
export type StaffAttendanceMonth = R<'staffAttendanceMonth'>;
export type StaffClockDetail = R<'staffClockDetail'>;
export type MyRemote = R<'myRemote'>;
export type RemoteBoard = R<'remoteBoard'>;
export type MyTimeSlips = R<'myTimeSlips'>;
export type MyOtClaims = R<'myOtClaims'>;
export type WarrantyBoard = R<'warrantyBoard'>;
export type TimeSlipBoard = R<'timeSlipBoard'>;
export type GuardRosterBoard = R<'rosterBoard'>;
export type MyGuardRoster = R<'myRoster'>;
/** Guard roster writes (Part O); every permission is checked by the server. */
export type RosterActName =
  | 'saveSiteCoverage'
  | 'saveRosterDraft'
  | 'rosterStep'
  | 'recordRosterActual'
  | 'proposeRosterCorrection'
  | 'decideRosterCorrection'
  | 'decideRosterAbsence'
  | 'recordRosterBreak'
  | 'confirmRosterBreak'
  | 'recordRosterEvidence'
  | 'proposeGuardAllowance'
  | 'decideGuardAllowance'
  | 'proposeLumpSum'
  | 'approveLumpSum'
  | 'setLumpSumSwitch'
  | 'decideMyLumpSum'
  | 'checkRosterEvidence';
export type GuardRosterProposal = R<'proposeRosterMonth'>;
export type RemoteApplyInput = Parameters<PrimaService['remoteApply']>[1];
export type MyWork = R<'myWork'>;
export type TeamWork = R<'teamWork'>;
export type WorkRebalance = R<'workRebalance'>;
export type WorkReassignInput = Parameters<PrimaService['workTaskReassign']>[2];
export type WorkAdjustInput = Parameters<PrimaService['workTaskAdjust']>[2];
export type PersonWork = R<'personWork'>;
export type WorkSummary = R<'workSummary'>;
export type BranchWork = R<'branchWork'>;
export type WorkCheckInInput = Parameters<PrimaService['workCheckIn']>[1];
export type WorkTaskInput = Parameters<PrimaService['workTaskAdd']>[1];
export type BranchCheckInput = Parameters<PrimaService['branchCheckSubmit']>[2];
export type BranchVisitInput = Parameters<PrimaService['branchVisitRecord']>[2];
export type StaffShotInput = Parameters<PrimaService['staffClockIn']>[1];
/** 'server': Prima's own engine reads the pictures (FACE_ENGINE=server); otherwise the phone engine. */
export type MyFace = R<'myFace'> & { engine?: 'phone' | 'server' };
export interface FaceChallenge {
  token: string;
  steps: ('centre' | 'left' | 'right')[];
  expiresAt: string;
}
export type FaceReviews = R<'faceReviews'>;
export type PublicHolidays = R<'publicHolidays'>;
export type HrLeaveSettings = R<'hrLeaveSettings'>;
export type FlexRequests = R<'flexRequests'>;
export type HrJoinLeave = R<'hrJoinLeave'>;
export type LeaverCases = R<'leaverCases'>;
export type BoardAnswersWaiting = R<'boardAnswersWaiting'>;
export interface BoardAnswerBody extends VcRecordBody {
  who?: 'vice_chairman' | 'chairman';
  items: { kind: string; id: string; sub?: string | number }[];
}
export type HrCases = R<'hrCases'>;
export type HrCaseInput = Parameters<PrimaService['openHrCase']>[1];
export type HrCaseStepInput = Parameters<PrimaService['hrCaseStep']>[2];
export type OfficeOshBoard = R<'officeOsh'>;
export type OshCoordinatorInput = Parameters<PrimaService['appointOshCoordinator']>[1];
export type OfficeAssessmentInput = Parameters<PrimaService['recordOfficeAssessment']>[1];
export type OshIncidentInput = Parameters<PrimaService['reportOshIncident']>[1];
export type OshReportInput = Parameters<PrimaService['recordOshReport']>[2];
export type TrainingBoard = R<'trainingRecords'>;
export type GuardTrainingBoard = R<'guardTraining'>;
export type GuardPaperInput = Parameters<PrimaService['recordGuardPaper']>[1];
export type GroupHistoryBoard = R<'groupHistoryBoard'>;
export type GroupHistory = R<'groupHistory'>;
export type HistoryLookupResult = R<'historyLookup'>;
export type TrainingInput = Parameters<PrimaService['recordTraining']>[1];
export type AppraisalBoard = R<'appraisals'>;
export type AppraisalOpenInput = Parameters<PrimaService['openAppraisal']>[1];
export type AppraisalRateInput = Parameters<PrimaService['rateAppraisal']>[2];
export type PolicyBoard = R<'hrPolicies'>;
export type PolicyInput = Parameters<PrimaService['publishPolicy']>[1];
export type PolicyCopyInput = Parameters<PrimaService['addPolicyCopy']>[2];
export type StaffLangId = Parameters<PrimaService['setMotherTongue']>[2];
export type DisciplineAppeals = R<'disciplineAppeals'>;
export type DisciplineAppealDecision = Parameters<PrimaService['decideDisciplineAppeal']>[2];
export type ScreeningBoard = Awaited<ReturnType<PrimaService['screening']['board']>>;
export type OvertimeBoard = R<'staffOvertime'>;
export type HrLegalBoard = R<'hrLegalChecks'>;
export type HrLegalInput = Parameters<PrimaService['updateHrLegalCheck']>[2];
export type OvertimeInput = Parameters<PrimaService['setStaffOvertime']>[1];
export type OvertimePreviewInput = Parameters<PrimaService['overtimePreview']>[1];
export type OvertimePreview = R<'overtimePreview'>;
export type Vacancies = R<'vacancies'>;
export type StaffMovements = R<'staffMovements'>;
export type AllowancesData = R<'allowanceTypes'>;
export type LoginHandoversData = R<'loginHandovers'>;
export type LeavingGuide = R<'leavingGuide'>;
export type HrFilingInput = Parameters<PrimaService['recordHrFiling']>[1];
export type VacancyInput = Parameters<PrimaService['raiseVacancy']>[1];
export type HolidayInput = Parameters<PrimaService['addPublicHoliday']>[1];
export type FlexInput = Parameters<PrimaService['requestFlex']>[1];
export type TenderProtocolView = R<'tenderProtocol'>;
export type TenderBoard = R<'tenderBoard'>;
export type MarketingBoard = R<'marketingBoard'>;
export type CompanyPapers = R<'companyPapers'>;
export type TenderCounter = R<'tenderCounter'>;
export type TenderOpportunities = R<'tenderOpportunities'>;
export interface OpportunityChecklistReview {
  remove: string[];
  add: { label: string; detail?: string; ref?: string; needsDocument?: boolean }[];
  note: string;
}
export type TenderSources = R<'tenderSources'>;
export interface WatchFindAnswer {
  action: 'RECORD' | 'NOT_FOR_US';
  note?: string;
  kind?: 'TENDER' | 'QUOTATION';
  channel?: 'GOVERNMENT' | 'PRIVATE';
  closesOn?: string;
  guards?: number | null;
  title?: string;
  ref?: string;
}
export type DirectorOfficeCounter = R<'directorOfficeCounter'>;
export interface OpportunityInput {
  kind: 'TENDER' | 'QUOTATION';
  ref: string;
  title: string;
  buyer: string;
  channel: 'GOVERNMENT' | 'PRIVATE';
  source: string;
  closesOn: string;
  guards: number | null;
  note: string;
  companyIds?: string[];
  companyId?: string;
}
export interface SourceCheckInput {
  status: 'CHECKED' | 'VENDOR_LIMITED' | 'PARTIAL' | 'ERROR';
  result: string;
  followUp: string;
  found: number;
}
export type TenderGroups = R<'tenderGroups'>;
export type Reports = R<'reports'>;
export type Meetings = R<'meetings'>;
export type TenderProtocolInput = Parameters<PrimaService['setTenderProtocol']>[1];
export type LeaveList = R<'leaveRequests'>;
export type SocsoClaims = R<'socsoClaims'>;
export type SocsoClaimDetail = R<'socsoClaimDetail'>;
export type DoshRegister = R<'doshRegister'>;
export type SocsoStartInput = Parameters<PrimaService['startSocsoClaim']>[2];
export type SocsoAdvanceInput = NonNullable<Parameters<PrimaService['advanceSocsoClaim']>[3]>;
export type FwmBoard = R<'fwmBoard'>;
export type WorkKpi = R<'workKpi'>;
export type HostelBoard = R<'hostelBoard'>;
export interface HostelCheckOutInput {
  on: string;
  reason: 'REPATRIATED' | 'MOVED_HOSTEL' | 'TRANSFERRED' | 'RESIGNED' | 'ABSCONDED' | 'OTHER';
  keysReturned: boolean;
  utilitiesSettled: boolean;
  roomCondition: string;
  belongings: string;
  note?: string;
}
export type StaffClaims = R<'staffClaims'>;
export type MyReceipts = R<'myReceipts'>;
export type Memos = R<'memos'>;
export type PdpaBoard = R<'pdpaBoard'>;
export type FleetBoard = R<'fleetBoard'>;
export type FleetRecordsView = R<'fleetRecords'>;
export type VehicleRentals = R<'vehicleRentals'>;
export type VehicleUsage = R<'vehicleUsage'>;
export type ClientBoard = R<'clientBoard'>;
export type ClientInfoPack = R<'clientInfoPack'>;
export type CrmBoard = R<'crmBoard'>;
export type CrmClient = R<'crmClient'>;
export type ClientDiligenceView = Awaited<ReturnType<PrimaService['clientQuality']['diligence']>>;
export type SiteInstructionsView = Awaited<ReturnType<PrimaService['clientQuality']['siteInstructions']>>;
export type JaBoard = R<'jaBoard'>;
export type JaSwitchBoard = R<'jaSwitchBoard'>;
export type JaSwitchReport = R<'jaSwitchReport'>;
export type JaGuardHistory = R<'jaGuardHistory'>;
export type AmBoard = R<'amBoard'>;
export type AmBqView = R<'amBq'>;
/** One step on a work order's BQ, quotes or award (Fauzan, 5 Nov 2026, rule AM-BQ). */
export type AmBqActionInput =
  | ({ kind: 'brief' } & Parameters<PrimaService['amBqBrief']>[2])
  | { kind: 'draft'; jobKind: Parameters<PrimaService['amBqDraft']>[2]; measurements: Record<string, number> }
  | ({ kind: 'save' } & Parameters<PrimaService['amBqSave']>[2])
  | { kind: 'submit' }
  | { kind: 'reopen'; reason: string }
  | { kind: 'decide'; approve: boolean; note: string }
  | { kind: 'quote'; quote: Parameters<PrimaService['amQuoteAdd']>[2] }
  | { kind: 'award'; quoteId: string; reason: string }
  | { kind: 'awardDecide'; approve: boolean; note: string }
  | ({ kind: 'vo' } & Parameters<PrimaService['amVoAsk']>[2])
  | { kind: 'voDecide'; voId: string; approve: boolean; note: string }
  | { kind: 'voWithdraw'; voId: string; reason: string };
export type StaffPayBoard = R<'staffPayroll'>;
export type FinBoard = R<'finBoard'>;
export type FinDesk = Awaited<ReturnType<PrimaService['finance']['desk']>>;
export type FinSettingsView = Awaited<ReturnType<PrimaService['finance']['settingsView']>>;
export type FinPayoutsView = Awaited<ReturnType<PrimaService['financePayouts']['view']>>;
export type FinKpiView = Awaited<ReturnType<PrimaService['financeKpi']['view']>>;
export type FinRequestList = Awaited<ReturnType<PrimaService['financeRequests']['list']>>;
export type FinCooDesk = Awaited<ReturnType<PrimaService['finance']['cooDesk']>>;
export type FinControls = Awaited<ReturnType<PrimaService['financeControls']['view']>>;
export type FinDashboard = Awaited<ReturnType<PrimaService['financeControls']['dashboard']>>;
export type FinUnbilled = Awaited<ReturnType<PrimaService['unbilledSites']>>;
export type FinSiteProfit = Awaited<ReturnType<PrimaService['siteProfit']>>;
export type SitePnl = Awaited<ReturnType<PrimaService['sitePnl']>>;
export type ProfitControls = Awaited<ReturnType<PrimaService['profitControls']>>;
export type FinCeoSummary = Awaited<ReturnType<PrimaService['ceoFinanceSummary']>>;
export type FinSqlPosting = Awaited<ReturnType<PrimaService['financeSqlPosting']['view']>>;
export type FinPack = Awaited<ReturnType<PrimaService['financeControls']['pack']>>;
export type FinControlArea =
  | 'payees'
  | 'statements'
  | 'ageing'
  | 'sst'
  | 'plan'
  | 'einvoice'
  | 'ar'
  | 'bankrec'
  | 'regular'
  | 'guarantees'
  | 'tax'
  | 'mandates'
  | 'advances'
  | 'petty'
  | 'cards'
  | 'billing'
  | 'govt'
  | 'moneyin'
  | 'stamp'
  | 'dailycash'
  | 'exceptionalcash'
  | 'arrivalcash'
  | 'intercompany'
  | 'cash13'
  | 'pack'
  | 'hostel'
  | 'deposits'
  | 'fd'
  | 'charges'
  | 'wht'
  | 'schedules'
  | 'assets'
  | 'audit'
  | 'credit'
  | 'supstatements'
  | 'figures'
  | 'coa'
  | 'sql';
export type ContractBoard = R<'contracts'>;
export type BranchBoard = R<'branchBoard'>;
export type BranchJv = R<'branchJv'>;
export type ItBoard = R<'itBoard'>;
/** Staff directory (Fauzan, 4 Nov 2026). */
export type StaffDirectoryBoard = Awaited<ReturnType<PrimaService['staffDirectory']['board']>>;
export type ItPlan = R<'itPlan'>;
/** Group website management (Fauzan, 27 Oct 2026). */
export type WebBoard = Awaited<ReturnType<PrimaService['websites']['board']>>;
export type WebBoardOk = Extract<WebBoard, { allowed: true }>;
export type CorpBoard = R<'corpBoard'>;
export type CompanyFiles = R<'companyFiles'>;
export type CompanyFileInput = Parameters<PrimaService['saveCompanyFile']>[2];
export type CompanyFileStart = Parameters<PrimaService['startCompanyFile']>[2];
export type MeetingActionInput = Parameters<PrimaService['addMeetingAction']>[2];
export type RenewalBoard = R<'renewalBoard'>;
export type RenewalAction = 'open' | 'paper' | 'addPaper' | 'sign' | 'fee' | 'submit' | 'agency' | 'return' | 'renewed' | 'confirm';
export type RenewalBody = {
  index?: number;
  name?: string;
  ref?: string;
  amount?: number | null;
  on?: string;
  note?: string;
  newExpiresOn?: string;
  ok?: boolean;
};
export type CreditBoard = R<'creditBoard'>;
export type CreditLoanInput = Parameters<PrimaService['addCreditLoan']>[2];
export type CreditCorrectionInput = Parameters<PrimaService['creditCorrectRecord']>[2];
export type PurBoard = R<'purBoard'>;
export type PurStoreItems = R<'purStoreItems'>;
export type UniformRequests = R<'uniformRequests'>;
export type ItemBoard = Awaited<ReturnType<PrimaService['items']['board']>>;
export type ItemPassport = Awaited<ReturnType<PrimaService['items']['resolve']>>;
export type ItemDevicePending = Awaited<ReturnType<PrimaService['items']['devicePending']>>;
// P85: scanning, labels, site board, counts, reports and the export-only Finance outbox of the item register.
type ItemsSvc = PrimaService['items'];
export type ItemScanVerdict = Awaited<ReturnType<ItemsSvc['scanCheck']>>;
export type ItemLabelBatch = Awaited<ReturnType<ItemsSvc['labelBatch']>>;
export type ItemSiteBoard = Awaited<ReturnType<ItemsSvc['siteBoard']>>;
export type ItemCountDetail = Awaited<ReturnType<ItemsSvc['countDetail']>>;
export type ItemReportOut = Awaited<ReturnType<ItemsSvc['report']>>;
export type ItemFinance = Awaited<ReturnType<ItemsSvc['finance']>>;
export type ItemExportFile = Awaited<ReturnType<ItemsSvc['batchFile']>>;
export type GovBoard = R<'govBoard'>;
export type GrcBoard = R<'grcBoard'>;
export type PdpaRights = R<'pdpaRights'>;
export type PdpaRegisterBoard = R<'pdpaRegisterBoard'>;
export type PdpaRegisterInput = Parameters<PrimaService['savePdpaRegisterItem']>[2];
export type PdpaConsentInput = Parameters<PrimaService['recordPdpaConsent']>[1];
export type InsuranceRenewInput = Parameters<PrimaService['renewInsurancePolicy']>[2];
export type BcmBoard = R<'bcmBoard'>;
export type CorpAuditLegal = R<'corpAuditLegal'>;
export type SalesLeads = R<'salesLeads'>;
export type FixedAssets = R<'fixedAssets'>;
export type ActBoard = R<'actBoard'>;
export type ActMonthSummary = R<'actMonthSummary'>;
export type ActFindingInput = Parameters<PrimaService['raiseActFinding']>[1];
export type ActFindingBody = Parameters<PrimaService['actFindingStep']>[3];
export type ActAuditInput = Parameters<PrimaService['recordActAudit']>[1];
export type ActImprovementInput = Parameters<PrimaService['addActImprovement']>[1];
export type DisposalAction = Parameters<PrimaService['amDisposalStep']>[2];
export type DisposalBody = Parameters<PrimaService['amDisposalStep']>[3];
export type SalesLeadInput = Parameters<PrimaService['addSalesLead']>[2];
export type SalesLeadAction = Parameters<PrimaService['salesLeadStep']>[2];
export type SalesLeadBody = Parameters<PrimaService['salesLeadStep']>[3];
export type LegalMatterInput = Parameters<PrimaService['addLegalMatter']>[2];
export type AuditStepBody = Parameters<PrimaService['corpAuditStep']>[3];
export type LegalStepBody = Parameters<PrimaService['legalMatterStep']>[3];
export type PdpaDpoInput = Parameters<PrimaService['recordPdpaDpo']>[2];
export type PdpaRequestInput = Parameters<PrimaService['addPdpaRequest']>[1];
export type WhistleInput = Parameters<PrimaService['submitWhistle']>[1];
export type GiftInput = Parameters<PrimaService['declareGift']>[1];
export type GovMandateInput = Parameters<PrimaService['addGovMandate']>[2];
export type PurRequestInput = Parameters<PrimaService['raisePurRequest']>[2];
export type PurSupplierInput = Parameters<PrimaService['addPurSupplier']>[2];
export type PurStepBody = NonNullable<Parameters<PrimaService['purStep']>[3]>;
export type MyItems = R<'myItems'>;
export type DeliveryProof = R<'deliveryProof'>;
export type RecordFormData = R<'recordForm'>;
export type PayChangesData = R<'payChanges'>;
export type PayFormulaBoard = R<'payFormulaBoard'>;
export type PayFormulaAt = R<'payFormulaAt'>;
export type JaPayLearn = R<'jaPayLearn'>;
export type PayFormulaSaveInput = Parameters<PrimaService['savePayFormula']>[1];
export type PayFormulaUseInput = Parameters<PrimaService['setPayFormulaUse']>[1];
export type SiteHoursBoard = R<'siteHoursBoard'>;
export type SiteHoursApproveInput = Parameters<PrimaService['approveSiteHours']>[1];
export type PublicHolidayBoard = R<'publicHolidayBoard'>;
export type PublicHolidaysInput = Parameters<PrimaService['setPublicHolidays']>[1];
export type CorpChangeInput = Parameters<PrimaService['raiseCorpChange']>[2];
export type CorpFilingInput = Parameters<PrimaService['addCorpFiling']>[2];
export type ItTicketInput = Parameters<PrimaService['raiseItTicket']>[1];
export type ItPurchaseInput = Parameters<PrimaService['raiseItPurchase']>[1];
export type BranchAgreementInput = Parameters<PrimaService['addBranchAgreement']>[2];
export type VariationInput = Parameters<PrimaService['addContractVariation']>[2];
export type ArmedJobInput = Parameters<PrimaService['planArmedJob']>[1];
export type ContractInput = Parameters<PrimaService['addContract']>[1];
export type ContractProof = R<'contractProof'>;
export type PaperReadingResult = R<'readContractPaper'>;
export type MobItemInput = Parameters<PrimaService['addMobItem']>[2];
export type RenewContractInput = Parameters<PrimaService['renewContract']>[2];
export type ClientAccountInput = Parameters<PrimaService['addClientAccount']>[1];
export type StaffPayRunView = R<'staffPayRun'>;
export type StaffPayAction = Parameters<PrimaService['staffPayStep']>[2];
export type StaffPayStepBody = NonNullable<Parameters<PrimaService['staffPayStep']>[3]>;
export type StaffPayFile = Parameters<PrimaService['staffPayExport']>[2];
export type StaffPayLinePatch = Parameters<PrimaService['setStaffPayLine']>[3];
export type GuardPayBoard = R<'guardPayroll'>;
export type GuardPayRunView = R<'guardPayRun'>;
export type GuardPaySlips = R<'myGuardPayslips'>;
export type GuardPayAction = Parameters<PrimaService['guardPayStep']>[2];
export type GuardPayStepBody = NonNullable<Parameters<PrimaService['guardPayStep']>[3]>;
export type GuardPayFile = Parameters<PrimaService['guardPayExport']>[2];
export type GuardPayLinePatch = Parameters<PrimaService['setGuardPayLine']>[3];
/** Guard pay Add and Import (Fitri, 23 Nov 2026): the rows checked (dry run) or saved. */
export type GuardPayImportResult = R<'importGuardPayLines'>;
export type ContribBoard = R<'contributionFiles'>;
export type GuardPayImportBody = { rows: GuardPayImportRow[]; note: string; dryRun: boolean; source?: string };
export type GuardAdvanceBoard = R<'guardAdvances'>;
export type SharedOfficerPay = R<'sharedOfficerPay'>;
export type GuardAdvanceInput = Parameters<PrimaService['setGuardAdvances']>[1];
export type GuardAdvanceChange = Parameters<PrimaService['changeGuardAdvance']>[2];
export type PayConsentInput = Parameters<PrimaService['recordPayConsent']>[2];
export type GuardPayCashAction = Parameters<PrimaService['guardPayCash']>[3];
export type GuardLoanBoard = R<'guardLoans'>;
export type GuardLoanInput = Parameters<PrimaService['recordGuardLoan']>[1];
export type ExpenseBoard = R<'expenseBoard'>;
export type ExpenseInput = Parameters<PrimaService['saveExpense']>[1];
export type ProductBoard = R<'productBoard'>;
export type ProposalCheck = R<'proposalReadiness'>;
export type ProductInput = Parameters<PrimaService['saveProduct']>[1];
export type ProductCertInput = Parameters<PrimaService['saveProductCert']>[2];
export type VehicleRequestInput = Parameters<PrimaService['requestVehicle']>[1];
export type VehicleWorkInput = Parameters<PrimaService['recordVehicleWork']>[2];
export type FuelFillInput = Parameters<PrimaService['recordFuel']>[2];
export type VehicleCardInput = Parameters<PrimaService['addVehicleCard']>[2];
export type FuelReviewInput = Parameters<PrimaService['reviewFuel']>[3];
export type VehicleFuelInput = Parameters<PrimaService['setVehicleFuel']>[2];
export type PdpaCaseInput = Parameters<PrimaService['openPdpaCase']>[1];
export type PdpaStepName = Parameters<PrimaService['pdpaStep']>[2];
export type HostelBillInput = {
  hostelId: string;
  kind: 'RENT' | 'ELECTRICITY' | 'WATER' | 'MAINTENANCE';
  period: string;
  amount: number;
  dueOn: string;
};
export type StaffClaimInput = Parameters<PrimaService['submitStaffClaim']>[1];
export type FwRenewalInput = Parameters<PrimaService['submitFwRenewal']>[3];
export type FwmTaskInput = Parameters<PrimaService['createFwmTask']>[2];
export type FwCheckInput = Parameters<PrimaService['recordFwCheck']>[2];
export type FwCheckCloseInput = Parameters<PrimaService['closeFwCheck']>[2];
export type FwRecruitOpenInput = Parameters<PrimaService['openFwRecruitFile']>[1];
export type FwRecruitTravelInput = Parameters<PrimaService['setFwRecruitTravel']>[2];
export type FwRecruitStepInput = Parameters<PrimaService['recordFwRecruitStep']>[3];
export type FwRecruitArrivalInput = Parameters<PrimaService['recordFwRecruitArrival']>[2];
export type SocsoRehabInput = Parameters<PrimaService['setSocsoRehab']>[2];
export type SocsoRestrictionInput = Parameters<PrimaService['addSocsoRestriction']>[2];
export type LeaveInput = Parameters<PrimaService['requestLeave']>[1];
export type HospitalClaimInput = Parameters<PrimaService['updateHospitalClaim']>[2];
export type HiringDocKind = Parameters<PrimaService['uploadHiringDoc']>[2];
export interface FollowUpInput {
  shiftId?: string | null;
  attendanceId?: string | null;
  issue: AttendanceIssue;
  kind: FollowUpKind;
  note: string;
  replacementPersonId?: string | null;
  discipline?: DisciplineStep | null;
  suspensionDays?: number | null;
  proof?: ProofInput[];
}
export type CaseList = R<'cases'>;
export type CaseDetail = R<'caseDetail'>;
export type SiteVisits = R<'siteVisits'>;
type SurveySvc = PrimaService['siteSurveys'];
export type SiteSurveySetup = Awaited<ReturnType<SurveySvc['setup']>>;
export type SiteSurveyBoard = Awaited<ReturnType<SurveySvc['board']>>;
export type SiteSurveyDetail = Awaited<ReturnType<SurveySvc['detail']>>;
export type SiteSurveyReceipt = Awaited<ReturnType<SurveySvc['receive']>>;
/** A stamped photo from the in-app camera with its GPS fix. */
export interface PhotoInput {
  image: string;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  capturedAt: string;
  caption?: string;
  source?: 'in_app_camera' | 'test_picture' | 'bodycam';
  bodycamId?: string | null;
  /** Picture fingerprint before the stamp, for the reused photo check. */
  phash?: string | null;
}
export type Compliance = R<'compliance'>;
export type AuditLog = R<'auditLog'>;
export type ClockInResult = R<'clockIn'>;
export type ClockOutResult = R<'clockOut'>;
export type ScanResult = R<'scanCheckpoint'>;
export type Commercial = R<'commercial'>;
export type HrMonitor = R<'hrMonitor'>;
export type Insurance = R<'insurance'>;
export type CompanyStatuses = R<'companyStatuses'>;
export type PayReviewView = R<'payReview'>;
export type Cms = R<'cms'>;
export type CmsDispatches = R<'cmsDispatches'>;
export type CmsVisits = R<'cmsVisits'>;
export type SiteRunbookView = R<'siteRunbook'>;
export type SiteRunbookInput = Parameters<PrimaService['siteRunbookAct']>[2];
export type GateOpeningView = R<'gateOpening'>;
export type GateOpeningInput = Parameters<PrimaService['gateOpeningAct']>[2];
export type CmsGateOpenings = R<'cmsGateOpenings'>;
export type DeviceDispatches = R<'deviceDispatches'>;
export type DutyDevice = R<'dutyDevice'>;
export type SiteDutyLog = R<'siteDutyLog'>;
export type PostLogInput = Parameters<PrimaService['addPostLog']>[1];
export type GateInInput = Parameters<PrimaService['gateIn']>[1];
export type SiteTaskBoard = R<'siteTaskBoard'>;
export type PrimaHomeSiteBoard = R<'primaHomeSiteBoard'>;
export type GateHomeBoard = R<'gateHomeBoard'>;
export type GateScreensBoard = R<'gateScreensBoard'>;
export type PrimaHomeGateSync = R<'primaHomeGateSync'>;
export type GateRefuseInput = Parameters<PrimaService['gateRefuse']>[1];
export type HomeParcelOp = Parameters<PrimaService['homeParcelAct']>[1];
export type HomeParcelInput = Parameters<PrimaService['homeParcelAct']>[2];
export type HomeEstateOpName = Parameters<PrimaService['homeEstateAct']>[1];
export type HomeEstateInput = Parameters<PrimaService['homeEstateAct']>[2];
export type GateInsideCheckInput = Parameters<PrimaService['gateInsideCheck']>[2];
export type HomePanicStepName = Parameters<PrimaService['homePanicStep']>[2];
export type HomePanicStepInput = Parameters<PrimaService['homePanicStep']>[3];
export type HomePanicBoard = R<'homePanicBoard'>;
export type HomeFiguresBoard = R<'homeFiguresBoard'>;
export type HomeFiguresInput = Parameters<PrimaService['homeFiguresSend']>[2];
export type DuressPinInput = Parameters<PrimaService['setDuressPin']>[1];
export type HomeReportReplyInput = Parameters<PrimaService['homeReportReply']>[2];
export type GateWalkinInput = Parameters<PrimaService['gateWalkinAsk']>[1];
export type GateSettingsInput = Parameters<PrimaService['gateSettingsSet']>[2];
export type GateSpotSample = R<'gateSpotSample'>;
export type NeedsReviewInput = Parameters<PrimaService['saveNeedsReview']>[2];
export type SiteTaskInput = Parameters<PrimaService['setSiteTask']>[2];
export type DoSiteTaskInput = Parameters<PrimaService['doSiteTask']>[2];
export type ClientCodeBoard = R<'clientCodeBoard'>;
export type ClientCodeInput = Parameters<PrimaService['saveClientCode']>[2];
export type ClientCheckInput = Parameters<PrimaService['checkClientRequirement']>[2];
export type ClientInspectionInput = Parameters<PrimaService['saveClientInspection']>[2];
export type SelfAuditBoard = R<'selfAuditBoard'>;
export type SelfAuditInput = Parameters<PrimaService['saveSelfAudit']>[2];
export type RbaBoard = R<'rbaBoard'>;
export type RbaTraceBoard = R<'rbaTraceBoard'>;
export type WorkerFilesBoard = R<'workerFiles'>;
export type EthicsBoard = R<'ethicsBoard'>;
export type RbaCommitteeInput = Parameters<PrimaService['nameRbaCommittee']>[1];
export type EthicsInput = Parameters<PrimaService['signEthicsDeclaration']>[1];
export type ItEwaste = { contractor: string; noteRef: string };
export type DispatchInput = Parameters<PrimaService['sendDispatch']>[1];
export type DetectionInput = Parameters<PrimaService['recordAnalyticsDetection']>[1];
/** A short clip from the device camera or a linked bodycam, with its GPS fix. */
export interface VideoInput {
  video: string;
  durationSec: number;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  capturedAt: string;
  caption?: string;
  source: 'device_camera' | 'bodycam' | 'test_clip';
  bodycamId?: string | null;
}
export type CmsSettingsPatch = Parameters<PrimaService['updateCmsSettings']>[1];
export type RegionalOps = R<'regionalOps'>;
export type GovOpsMonitor = R<'govOpsMonitor'>;
export type ManagementFees = R<'managementFees'>;
export type ManagementFeeBills = R<'managementFeeBills'>;
export type ArmsOverview = R<'armsOverview'>;
export type ArmsDetail = R<'arms'>;
export type ArmsControl = R<'armsControl'>;
export type PoliceHelpBoard = R<'policeHelp'>;
export type PoliceHelpAsk = Parameters<PrimaService['askPoliceHelp']>[1];
export type PoliceHelpAssign = Parameters<PrimaService['assignPoliceHelp']>[2];

export interface Me {
  user: User;
  companies: Company[];
  now: string;
  /** Companies where this person keeps a vault (its Amra, or on its written authorised list) without a company-wide arms right. */
  keptVaultCompanyIds?: string[];
  /** What the server's records are (PRIMA_DATA_MODE); an older server sends none, which reads as test data. */
  dataMode?: DataMode;
  /**
   * P99: inside the Agentic Office, what the office gives this person: Prima only (no office pages), and the Prima screens
   * chosen for them (null: all their Prima role allows) plus the ones everyone keeps. Absent outside the office.
   */
  office?: {
    primaOnly: boolean;
    modules: string[] | null;
    always: string[];
    /** P150: with all their Prima role allows (modules null): screens the office hid from them. */
    hidden?: string[];
    /** P101: the person signed in to the office (an older office sends none). */
    name?: string;
    /** P135: may run the office's Members & organization screens (shown in Prima). */
    people?: boolean;
    /** P101: they open Prima as its shared top record, so `user` is not them. P181i: only the developer, by an explicit
     *  choice (everyone else opens Prima as their own record); Prima then shows a banner with the way back. */
    asTop?: boolean;
    /** P181i: which top record they use while asTop ('ceo' or 'coo'). */
    asTopKind?: string | null;
    /** P153: the office's Library, Forms and AI reports, drawn by Prima: which this person has. */
    /** P153/P154: the office's Library, Forms and AI reports this person has; ai: the AI helpers in them (their AI worker). */
    docs?: { library: boolean; forms: boolean; formsManage: boolean; reports: boolean; ai?: boolean };
  };
  /** Minutes before this tab locks for no use, with HR's setting (rule SIGNIN-CHECK); an older server sends none. */
  lockMinutes?: number;
  /** P179r: the ethics declaration (RBA) still to sign before Prima opens; null or absent: nothing to sign. */
  ethics?: { statements: { key: string; text: string }[] } | null;
}

export interface RaiseCaseInput {
  companyId: string;
  siteId: string | null;
  type: CaseType;
  severity: Severity;
  title: string;
  description: string;
  /** Site device: the guard signs the report with staff number and face. */
  reporter?: { staffNo: string; face: FaceCapture | null } | null;
  /** Photo or document proof (rule CASE-PROOF); required except for an SOS. */
  proof?: ProofInput[];
}
export type SignOffOutcome = 'verified' | 'resolved' | 'sent_back' | 'confirmed' | 'escalated';

export type CaseAction = 'acknowledge' | 'escalate' | 'resolve' | 'close' | 'note';
export type QuotationAction = 'submit' | 'approve' | 'return' | 'sent' | 'accepted' | 'rejected';

export type NewTender = Parameters<PrimaService['addTender']>[2];

export interface NewQuotation {
  client: string;
  siteName: string;
  tenderId: string | null;
  guards: number;
  hoursPerDay: 8 | 12;
  ratePerGuard: number;
  validDays: number;
  note?: string;
  /** C10: how many of the guards are Nepali (hostel and transport costs). */
  nepaliGuards?: number;
  /** The deployment proposal it is made from (carried through, 3 Dec 2026); Prima works the numbers out again. */
  deployment?: unknown;
}

/** Everything the screens need. Implemented by the HTTP client and by the in-browser demo. */
/** P141: add, rename or take away a department, or change who is in an added one (org chart). */
export type OrgUnitInput = {
  action: 'add' | 'rename' | 'remove' | 'members';
  unit?: string;
  label?: string;
  reason?: string;
  add?: string[];
  remove?: string[];
};

export interface Api extends ConnectionsClient, ExtractionClient, DraftHelpClient, CheckinClient, KeyInClient {
  /** Hand-overs between departments and real-data import (connect-departments, 2 Nov 2026). */
  readonly org: OrgClient;
  /** P81: past attendance from the monthly PDF reports; server only (the demo has none). */
  readonly attendanceReports?: import('./attendance-reports').AttendanceReportsClient;
  m365Call(expectedUserId: string, method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<unknown>;
  readonly mode: 'demo' | 'server';
  itImportReviewAssertOwner?(): Promise<void>;
  itImportReviewRequest?(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown>;
  /** Test link only: a few active staff of a company with their test PINs, to sign as a witness. */
  demoWitnesses?(companyId: string): Promise<{ name: string; staffNo: string; pin: string }[]>;
  listUsers(): Promise<User[]>;
  signIn(userId: string): Promise<Me>;
  /** Server only, staging View as: whether this Microsoft account may view as others, and who it is viewing. */
  viewAsStatus?(): Promise<{
    allowed: boolean;
    viewerId: string | null;
    viewingId: string | null;
    posts?: { id: string; name: string; title: string }[];
    /** The post this tab works as, for a person on the owner's shared sign-in list (not a View as viewer). */
    postId?: string | null;
  }>;
  /** Server only, staging View as: everyone the viewer may choose. */
  viewAsPeople?(): Promise<Pick<User, 'id' | 'name' | 'title' | 'role' | 'department' | 'companyIds' | 'leadership' | 'opsTier'>[]>;
  /** Server only: which sign-in ways this server offers (Microsoft 365 and/or the development picker). */
  signInOptions?(): Promise<{ microsoft: boolean; devLogin: boolean; guardPhone?: boolean; office?: boolean; siteDevice?: boolean }>;
  /** Server only, shared site phone (rule SITE-DEVICE-LINK): set up with the OM's one-time code; is this phone set up; forget it. */
  setUpSitePhone?(code: string, label: string): Promise<Me>;
  isSitePhone?(): boolean;
  forgetSitePhone?(): void;
  /** Server only: go to the Microsoft 365 sign-in page; the app reopens signed in. */
  signInMicrosoft?(): Promise<void>;
  /** Server only: forget the session (and sign out of Microsoft for this app). */
  signOut?(): Promise<void>;
  me(): Promise<Me>;
  /** Company ids and names for forms (office accounts; every group company once module company-names-v1 is installed). */
  companyNames(): Promise<{ id: string; name: string }[]>;
  overview(): Promise<Overview>;
  dashboard(companyId: string): Promise<CompanyDashboard>;
  sites(companyId: string): Promise<SiteList>;
  site(siteId: string): Promise<SiteDetail>;
  patrolRoute(siteId: string, date: IsoDate): Promise<R<'patrolRoute'>>;
  mapTiles(): Promise<{ url: string; credit: string } | null>;
  patrolPing(input: {
    staffNo: string;
    pin: string;
    lat: number | null;
    lng: number | null;
    accuracyM: number | null;
    capturedAt: string;
    /** The guard ended the round: stops the not-moving alert (rule OPS-PATROL-IDLE). */
    end?: boolean;
  }): Promise<R<'patrolPing'>>;
  people(companyId: string, q?: string): Promise<PeopleList>;
  /** Find anything (idea 1): sites, people, cases, clients and leads the person may open. */
  findAnything(q: string): Promise<FindResult>;
  /** Guard needs look-ahead (idea 4): by month for the next months. */
  guardNeeds(companyId: string): Promise<Awaited<ReturnType<PrimaService['guardNeeds']>>>;
  /** Audit fix 5: IT sees guard names and staff numbers only. */
  guardNames(companyId: string, q?: string): Promise<{ id: string; name: string; staffNo: string; company?: string }[]>;
  person(personId: string): Promise<PersonDetail>;
  guardProfile(personId: string): Promise<GuardProfile>;
  myDuty(): Promise<MyDuty>;
  myPayslips(): Promise<MyPayslips>;
  myContributions(year?: string): Promise<MyContributions>;
  myClockRecords(month?: string): Promise<MyClockRecords>;
  myStaffClock(): Promise<MyStaffClock>;
  /** Sign-in clocks staff in and sign-out clocks them out (Fauzan, 27 Oct 2026). */
  confidentiality(): Promise<Awaited<ReturnType<PrimaService['confidentiality']>> & { viewAs?: boolean }>;
  acceptConfidentiality(): Promise<unknown>;
  staffSessionStart(): Promise<unknown>;
  staffSessionEnd(): Promise<unknown>;
  staffClockIn(input: StaffShotInput): Promise<unknown>;
  myFace(): Promise<MyFace>;
  registerFace(input: { photo: string; descriptor: number[] }): Promise<unknown>;
  staffFaceCheck(input: StaffShotInput): Promise<unknown>;
  /** Prima's own engine only (FACE_ENGINE=server): a signed random head-movement challenge, then its pictures. */
  faceChallenge(): Promise<FaceChallenge>;
  staffFaceCheckFrames(input: { token: string; frames: string[]; capturedAt: string }): Promise<unknown>;
  faceReviews(): Promise<FaceReviews>;
  decideFace(personId: string, approve: boolean, note: string): Promise<unknown>;
  removeFace(personId: string, note: string): Promise<unknown>;
  publicHolidays(year?: string): Promise<PublicHolidays>;
  addPublicHoliday(input: HolidayInput): Promise<unknown>;
  removePublicHoliday(id: string, note: string): Promise<unknown>;
  hrLeaveSettings(): Promise<HrLeaveSettings>;
  setLeaveOverride(
    personId: string,
    kind: 'ANNUAL' | 'SICK' | 'MATERNITY' | 'PATERNITY',
    days: number | null,
    note: string,
  ): Promise<unknown>;
  paperConsents(): Promise<Awaited<ReturnType<PrimaService['paperConsent']['board']>>>;
  recordPaperConsent(input: Record<string, unknown>): Promise<unknown>;
  setPaperConsentGate(on: boolean, reason: string): Promise<unknown>;
  fwHostel(): Promise<Awaited<ReturnType<PrimaService['fwMoves']['board']>>>;
  fwHostelJa(): Promise<Awaited<ReturnType<PrimaService['fwMoves']['jaDifferences']>>>;
  fwHostelAct(action: string, body: Record<string, unknown>): Promise<unknown>;
  shortStays(): Promise<Awaited<ReturnType<PrimaService['shortStays']['board']>>>;
  shortStayAct(action: string, body: Record<string, unknown>): Promise<unknown>;
  hrLists(): Promise<Awaited<ReturnType<PrimaService['hrLists']['view']>>>;
  setHrList(kind: 'guard_courses' | 'claim_clauses' | 'discipline_steps' | 'mc_panel', input: Record<string, unknown>): Promise<unknown>;
  openingBalances(companyId: string): Promise<Awaited<ReturnType<PrimaService['openingBalances']>>>;
  setOpeningBalance(personId: string, input: Record<string, unknown>): Promise<unknown>;
  checkOpeningBalance(personId: string, comment: string): Promise<unknown>;
  loadOpeningBalances(companyId: string, csv: string, reason: string): Promise<Awaited<ReturnType<PrimaService['loadOpeningBalances']>>>;
  setWfhAllowed(personId: string, allow: boolean, note: string): Promise<unknown>;
  flexRequests(): Promise<FlexRequests>;
  requestFlex(input: FlexInput): Promise<unknown>;
  decideFlex(id: string, approve: boolean, note: string): Promise<unknown>;
  hrJoinLeave(): Promise<HrJoinLeave>;
  leaverCases(): Promise<LeaverCases>;
  boardAnswersWaiting(): Promise<BoardAnswersWaiting>;
  recordBoardAnswer(
    body: BoardAnswerBody,
  ): Promise<{ done: { kind: string; id: string; title: string }[]; failed: { kind: string; id: string; title: string; error: string }[] }>;
  hrCases(personId?: string): Promise<HrCases>;
  openHrCase(input: HrCaseInput): Promise<unknown>;
  hrCaseStep(id: string, input: HrCaseStepInput): Promise<unknown>;
  officeOsh(): Promise<OfficeOshBoard>;
  appointOshCoordinator(input: OshCoordinatorInput): Promise<unknown>;
  setOshCoordinatorSees(body: { recordId: string; on: boolean; reason: string }): Promise<unknown>;
  setArmsRfidRequired(body: { on: boolean; reason: string }): Promise<unknown>;
  recordOfficeAssessment(input: OfficeAssessmentInput): Promise<unknown>;
  reportOshIncident(input: OshIncidentInput): Promise<unknown>;
  recordOshReport(id: string, input: OshReportInput): Promise<unknown>;
  trainingRecords(personId?: string): Promise<TrainingBoard>;
  guardTraining(): Promise<GuardTrainingBoard>;
  recordGuardPaper(input: GuardPaperInput): Promise<unknown>;
  groupHistoryBoard(): Promise<GroupHistoryBoard>;
  groupHistory(personId: string): Promise<GroupHistory>;
  historyLookup(input: Parameters<PrimaService['historyLookup']>[1]): Promise<HistoryLookupResult>;
  markByLookup(input: Parameters<PrimaService['markByLookup']>[1]): Promise<R<'markByLookup'>>;
  linkExistingRecords(): Promise<R<'linkExistingRecords'>>;
  setRehire(input: Parameters<PrimaService['setRehire']>[1]): Promise<unknown>;
  linkHistory(input: Parameters<PrimaService['linkHistory']>[1]): Promise<unknown>;
  separateHistory(input: Parameters<PrimaService['separateHistory']>[1]): Promise<unknown>;
  addOldEmployment(input: Parameters<PrimaService['addOldEmployment']>[1]): Promise<unknown>;
  carryHistoryPaper(input: Parameters<PrimaService['carryHistoryPaper']>[1]): Promise<unknown>;
  recordTraining(input: TrainingInput): Promise<unknown>;
  appraisals(): Promise<AppraisalBoard>;
  openAppraisal(input: AppraisalOpenInput): Promise<unknown>;
  rateAppraisal(id: string, input: AppraisalRateInput): Promise<unknown>;
  commentAppraisal(id: string, comment: string): Promise<unknown>;
  closeAppraisal(id: string, note: string): Promise<unknown>;
  hrPolicies(): Promise<PolicyBoard>;
  publishPolicy(input: PolicyInput): Promise<unknown>;
  staffOvertime(): Promise<OvertimeBoard>;
  hrLegalChecks(): Promise<HrLegalBoard>;
  updateHrLegalCheck(id: string, input: HrLegalInput): Promise<unknown>;
  setStaffOvertime(input: OvertimeInput): Promise<unknown>;
  overtimePreview(input: OvertimePreviewInput): Promise<OvertimePreview>;
  acknowledgePolicy(id: string, lang?: StaffLangId | null): Promise<unknown>;
  recordBriefingAcks(policyId: string, personIds: string[], ref: string, lang?: StaffLangId | null): Promise<{ recorded: number }>;
  addPolicyCopy(policyId: string, input: PolicyCopyInput): Promise<unknown>;
  setMotherTongue(personId: string, lang: StaffLangId): Promise<unknown>;
  disciplineAppeals(): Promise<DisciplineAppeals>;
  lodgeDisciplineAppeal(followUpId: string, input: { grounds: string; lang?: StaffLangId | null }): Promise<unknown>;
  decideDisciplineAppeal(followUpId: string, input: DisciplineAppealDecision): Promise<unknown>;
  screening(): Promise<ScreeningBoard>;
  screeningAct(
    action: 'open' | 'check' | 'decide' | 'withdraw' | 'vettingResult' | 'employmentEnded',
    body: Record<string, unknown>,
  ): Promise<unknown>;
  screeningRepeat(id: string): Promise<unknown>;
  recordHrFiling(input: HrFilingInput): Promise<unknown>;
  eaDraft(companyId: string, year: string): Promise<{ filename: string; body: string; note: string }>;
  employeeRegister(companyId: string): Promise<{ filename: string; body: string }>;
  decideProbation(personId: string, decision: 'confirm' | 'extend', newEndsOn: string | null, note: string): Promise<unknown>;
  leavingGuide(personId: string): Promise<LeavingGuide>;
  setFinalPay(personId: string, input: Record<string, unknown>): Promise<unknown>;
  vacancies(): Promise<Vacancies>;
  staffMovements(): Promise<StaffMovements>;
  prepareStaffMovement(input: Parameters<PrimaService['prepareStaffMovement']>[1]): Promise<unknown>;
  staffMovementStep(id: string, approve: boolean, note: string): Promise<unknown>;
  cancelStaffMovement(id: string, note: string): Promise<unknown>;
  /** P111: HR changes one office staff member's job title with a reason (the staff list's bulk action, once per person). */
  changeStaffJobTitle(personId: string, jobTitle: string, reason: string): Promise<unknown>;
  applyStaffMovement(id: string): Promise<unknown>;
  authoriseMovementLogin(id: string, approve: boolean, note: string): Promise<unknown>;
  confirmMovementLogin(id: string, note: string): Promise<unknown>;
  loginHandovers(): Promise<LoginHandoversData>;
  applyDueStaffMovements(): Promise<{ applied: string[]; failed: { id: string; message: string }[] }>;
  allowanceTypes(): Promise<AllowancesData>;
  saveAllowanceType(input: Parameters<PrimaService['saveAllowanceType']>[1]): Promise<unknown>;
  requestAllowanceChange(personId: string, input: Parameters<PrimaService['requestAllowanceChange']>[2]): Promise<unknown>;
  raiseVacancy(input: VacancyInput): Promise<unknown>;
  vacancyStep(
    id: string,
    action: 'ceo_approve' | 'ceo_refuse' | 'sign' | 'close' | 'perkeso_vacancy' | 'perkeso_filled',
    note: string,
  ): Promise<unknown>;
  applicants(vacancyId: string): Promise<Awaited<ReturnType<PrimaService['applicants']>>>;
  addApplicant(vacancyId: string, input: Parameters<PrimaService['addApplicant']>[2]): Promise<unknown>;
  applicantStep(
    id: string,
    status: Parameters<PrimaService['applicantStep']>[2],
    note: string,
    interviewAt: string | null,
  ): Promise<unknown>;
  advertStep(
    id: string,
    action: Parameters<PrimaService['advertStep']>[2],
    input: Parameters<PrimaService['advertStep']>[3],
  ): Promise<unknown>;
  setCompanyJobPages(companyId: string, input: { facebook: string; linkedin: string; jobstreet: string; reason: string }): Promise<unknown>;
  staffClockOut(input: StaffShotInput): Promise<unknown>;
  staffPing(input: { lat: number; lng: number; accuracyM: number | null; capturedAt?: string }): Promise<unknown>;
  /** P93: readings kept on the phone while it had no signal, sent together. */
  staffPings(
    readings: { lat: number; lng: number; accuracyM: number | null; capturedAt: string }[],
    notes?: import('./checkin').TrackerNoteInput[],
  ): Promise<{ accepted: number; skipped: number; notes?: number }>;
  staffAttendanceMonth(month?: string): Promise<StaffAttendanceMonth>;
  staffClockBoard(date?: string): Promise<StaffClockBoard>;
  staffClockDetail(id: string): Promise<StaffClockDetail>;
  /** Working from home (Fauzan, 27 Oct 2026). */
  myRemote(): Promise<MyRemote>;
  remoteApply(input: RemoteApplyInput): Promise<unknown>;
  remotePlan(tasks: string[]): Promise<unknown>;
  remoteTask(taskId: string, done: boolean, output: string): Promise<unknown>;
  remoteCheckIn(note: string): Promise<unknown>;
  remoteReport(input: { summary: string; blockers: string }): Promise<unknown>;
  remoteBoard(): Promise<RemoteBoard>;
  remoteDecide(id: string, approve: boolean, note: string): Promise<unknown>;
  remoteEnd(id: string, note: string): Promise<unknown>;
  remoteReview(dayId: string, verdict: 'accepted' | 'queried', note: string): Promise<unknown>;
  myTimeSlips(): Promise<MyTimeSlips>;
  myOtClaims(): Promise<MyOtClaims>;
  warrantyBoard(): Promise<WarrantyBoard>;
  reportWarrantyFault(input: {
    source: 'it_asset' | 'stock';
    itemId: string;
    fault: string;
    faultOn: string;
    proof: unknown[];
  }): Promise<unknown>;
  checkWarrantyClaim(
    id: string,
    input: { supplier: string; warrantyTo?: string | null; note?: string; proof?: unknown[] },
  ): Promise<unknown>;
  sendWarrantyClaim(id: string, input: { on: string; supplierRef: string }): Promise<unknown>;
  closeWarrantyClaim(
    id: string,
    input: { result: 'repaired' | 'replaced' | 'refused'; note: string; replacementSerial?: string | null },
  ): Promise<unknown>;
  requestOtClaim(input: { date: string; hours: number; kind: 'normal' | 'restDay' | 'publicHoliday'; reason: string }): Promise<unknown>;
  cancelOtClaim(id: string): Promise<unknown>;
  decideOtClaim(id: string, approve: boolean, note: string): Promise<unknown>;
  requestTimeSlip(input: {
    date: string;
    from: string;
    to: string;
    reason: string;
    purpose?: 'personal' | 'official';
    place?: string;
  }): Promise<unknown>;
  cancelTimeSlip(id: string): Promise<unknown>;
  timeSlipBoard(): Promise<TimeSlipBoard>;
  decideTimeSlip(id: string, approve: boolean, note: string): Promise<unknown>;
  seenTimeSlip(id: string): Promise<unknown>;
  setTimeSlipApprover(approver: 'head' | 'hr', note: string): Promise<unknown>;
  myWork(): Promise<MyWork>;
  workCheckIn(input: WorkCheckInInput): Promise<unknown>;
  workTaskAdd(input: WorkTaskInput): Promise<unknown>;
  workTaskDone(id: string, input: { note: string; ref: string }): Promise<unknown>;
  workTaskLate(id: string, input: { reason: string; newDueAt: string }): Promise<unknown>;
  workTaskReview(id: string, accept: boolean, note: string): Promise<unknown>;
  seenCooNotice(kind: 'work' | 'fwm', id: string, noticeId: string): Promise<unknown>;
  helpAsk(input: { text: string; taskId: string | null }): Promise<unknown>;
  helpAnswer(id: string, text: string): Promise<unknown>;
  oneOnOneRecord(input: { userId: string; notes: string; agreed: string[] }): Promise<unknown>;
  playbookSignOff(userId: string): Promise<unknown>;
  teamWork(): Promise<TeamWork>;
  workRebalance(): Promise<WorkRebalance>;
  workRebalanceAskAi(adviceId: string): Promise<{ text: string; source: string }>;
  workTaskReassign(id: string, input: WorkReassignInput): Promise<unknown>;
  workTaskAdjust(id: string, input: WorkAdjustInput): Promise<unknown>;
  personWork(userId: string): Promise<PersonWork>;
  workSummary(): Promise<WorkSummary>;
  plannerSync(): Promise<unknown>;
  branchWork(): Promise<BranchWork>;
  branchCheckSubmit(branchId: string, input: BranchCheckInput): Promise<unknown>;
  branchVisitRecord(branchId: string, input: BranchVisitInput): Promise<unknown>;
  leaveRequests(filter?: { companyId?: string; waiting?: 'me'; status?: 'pending' | 'all' }): Promise<LeaveList>;
  requestLeave(input: LeaveInput): Promise<unknown>;
  socsoClaims(): Promise<SocsoClaims>;
  socsoClaim(id: string): Promise<SocsoClaimDetail>;
  startSocsoClaim(personId: string, input: SocsoStartInput): Promise<{ id: string }>;
  addSocsoDoc(id: string, item: string, proof: ProofInput[], mc?: { from: IsoDate; to: IsoDate }): Promise<unknown>;
  overrideSocsoDoc(id: string, item: string, reason: string): Promise<unknown>;
  advanceSocsoClaim(id: string, to: SocsoStatus, input: SocsoAdvanceInput): Promise<unknown>;
  setSocsoRehab(id: string, input: SocsoRehabInput): Promise<unknown>;
  addSocsoAppointment(id: string, input: { at: string; what: string }): Promise<unknown>;
  addSocsoRestriction(id: string, input: SocsoRestrictionInput): Promise<unknown>;
  clearSocsoRestriction(id: string, restrictionId: string, note: string): Promise<unknown>;
  addSocsoCheckIn(id: string, note: string): Promise<unknown>;
  workKpi(period?: string): Promise<WorkKpi>;
  fwmBoard(): Promise<FwmBoard>;
  hostelBoard(): Promise<HostelBoard>;
  addHostelBill(input: HostelBillInput, proof: ProofInput[]): Promise<unknown>;
  hostelCheckIn(hostelId: string, personId: string, from: string): Promise<unknown>;
  hostelCheckOut(stayId: string, input: HostelCheckOutInput): Promise<unknown>;
  hostelBillStep(
    billId: string,
    step: 'request' | 'check' | 'approve' | 'slip',
    ok: boolean,
    note: string,
    proof?: ProofInput[],
  ): Promise<unknown>;
  decideUtilityCharge(chargeId: string, decision: 'NOTICE' | 'DEDUCTION', note: string): Promise<unknown>;
  ackUtilityNotice(chargeId: string): Promise<unknown>;
  fileUtilityPaper(personId: string, what: 'clause' | 'ack', proof: ProofInput[]): Promise<unknown>;
  staffClaims(): Promise<StaffClaims>;
  submitStaffClaim(input: StaffClaimInput, proof: ProofInput[]): Promise<unknown>;
  myReceipts(): Promise<MyReceipts>;
  addReceipts(proof: ProofInput[], reads?: unknown[]): Promise<unknown>;
  receiptAction(
    id: string,
    action: 'confirm' | 'remove',
    input: { date?: string; amount?: number; merchant?: string; kind?: string; why?: string },
  ): Promise<unknown>;
  headVerifyClaim(claimId: string, ok: boolean, note: string): Promise<unknown>;
  decideStaffClaim(claimId: string, by: 'cos' | 'hr' | 'coo' | 'finance', ok: boolean, note: string): Promise<unknown>;
  setClaimRate(month: string, vehicle: 'CAR' | 'MOTORCYCLE' | 'COMPANY_CAR', perKm: number): Promise<unknown>;
  productBoard(): Promise<ProductBoard>;
  saveProduct(input: ProductInput): Promise<unknown>;
  saveProductCert(productId: string, input: ProductCertInput, proof: ProofInput[]): Promise<unknown>;
  proposalReadiness(productIds: string[]): Promise<ProposalCheck>;
  clientBoard(): Promise<ClientBoard>;
  clientInfoPack(clientId: string): Promise<ClientInfoPack>;
  recordRiskBriefing(input: { personId: string; siteId: string; on: string; note: string }): Promise<unknown>;
  companyOffice(companyId: string): Promise<CompanyOffice>;
  companyOffices(): Promise<CompanyOffices>;
  setOfficeDesks(companyId: string, desks: OfficeDeskInput[], note: string): Promise<unknown>;
  setCompanyRunBy(companyId: string, runByCompanyId: string | null, reason: string): Promise<unknown>;
  jaBoard(): Promise<JaBoard>;
  opsStandardsDuties(): Promise<R<'opsStandardsDuties'>>;
  jaUploadOptions(): Promise<R<'jaUploadOptions'>>;
  jaUploadPay(input: { companyId: string; period: string; fileName: string; rows: Record<string, string>[] }): Promise<R<'jaUploadPay'>>;
  jaUploadRoster(input: { siteId: string; month: string; fileName: string; rows: Record<string, string>[] }): Promise<R<'jaUploadRoster'>>;
  jaSwitchBoard(): Promise<JaSwitchBoard>;
  jaSwitchReport(companyId: string, area: string): Promise<JaSwitchReport>;
  jaSwitchAct(
    companyId: string,
    area: string,
    action: 'start' | 'cancel' | 'explain' | 'check' | 'switch' | 'undo',
    body: Record<string, unknown>,
  ): Promise<unknown>;
  jaImportStage(body: Record<string, unknown>): Promise<unknown>;
  jaSwitchSettings(body: Record<string, unknown>): Promise<unknown>;
  jaImportDecide(id: string, body: Record<string, unknown>): Promise<unknown>;
  jaGuardHistory(companyId: string, staffNo: string): Promise<JaGuardHistory>;
  amBoard(): Promise<AmBoard>;
  staffPayroll(): Promise<StaffPayBoard>;
  myZakat(): Promise<Awaited<ReturnType<PrimaService['myZakat']>>>;
  setMyZakat(input: { body: string | null; percent?: number }): Promise<unknown>;
  statTables(period?: string): Promise<Awaited<ReturnType<PrimaService['statTables']>>>;
  loadStatTable(input: {
    id: string;
    from: string;
    source: string;
    doc: string;
    rows: string;
    above?: { erPct: number; eePct: number };
  }): Promise<Awaited<ReturnType<PrimaService['loadStatTable']>>>;
  checkStatTable(input: { id: string; version: string; decision: 'check' | 'reject'; comment: string }): Promise<unknown>;
  setEmployerNos(
    companyId: string,
    input: { epf: string | null; socso: string | null; lhdnE: string | null; hrd: string | null },
  ): Promise<unknown>;
  /** P128: contribution files from an uploaded salary sheet. */
  contributionFiles(): Promise<ContribBoard>;
  saveContributionFile(input: {
    companyId: string;
    period: string;
    fileName: string;
    employerCode: string;
    mycoid: string;
    rows: unknown[];
  }): Promise<R<'saveContributionFile'>>;
  contributionFile(companyId: string, id: string): Promise<R<'contributionFile'>>;
  contributionFileDownloaded(
    companyId: string,
    id: string,
    kind: 'perkeso_txt' | 'perkeso_xlsm' | 'check_csv' | 'epf_csv',
  ): Promise<unknown>;
  /** P170: a processed (locked) file is only marked submitted, or withdrawn with a reason for a correction. */
  contributionFileSubmitted(companyId: string, id: string, input: { to: 'perkeso' | 'epf'; ref: string }): Promise<unknown>;
  withdrawContributionFile(companyId: string, id: string, reason: string): Promise<unknown>;
  finBoard(): Promise<FinBoard>;
  contracts(): Promise<ContractBoard>;
  branchBoard(): Promise<BranchBoard>;
  branchJv(branchId: string): Promise<BranchJv>;
  itBoard(): Promise<ItBoard>;
  staffDirectoryStatus(): Promise<{ enabled: boolean; ready: boolean }>;
  staffDirectory(): Promise<StaffDirectoryBoard>;
  staffDirectoryAct(action: 'preview' | 'submit' | 'decide' | 'addOne', input: Record<string, unknown>): Promise<unknown>;
  itPlan(span: 'week' | 'month' | 'year', from?: string): Promise<ItPlan>;
  websiteBoard(): Promise<WebBoard>;
  websiteAction(action: string, input: Record<string, unknown>): Promise<unknown>;
  /** Website connectors: the server reads each switched-on service; the demo has none. */
  websiteSync(): Promise<{ ran: string[]; issues: string[]; notices: number; delivered: number }>;
  corpBoard(): Promise<CorpBoard>;
  panelBoard(): Promise<R<'panelBoard'>>;
  addPanelFirm(input: Parameters<PrimaService['addPanelFirm']>[1]): Promise<unknown>;
  panelFirmStep(id: string, action: 'review' | 'remove', note: string): Promise<unknown>;
  adviserMoneyStep(
    id: string,
    action: Parameters<PrimaService['adviserMoneyStep']>[2],
    body: Parameters<PrimaService['adviserMoneyStep']>[3],
  ): Promise<unknown>;
  delegationBoard(): Promise<R<'delegationBoard'>>;
  mandatoryLeaveBoard(year?: string): Promise<R<'mandatoryLeaveBoard'>>;
  lostBoard(companyId: string): Promise<R<'lostBoard'>>;
  keysBoard(companyId: string): Promise<R<'keysBoard'>>;
  /** Signed-in computers (rule WEB-IDLE-LOCK). */
  webSessionsBoard(): Promise<R<'webSessionsBoard'>>;
  endWebSession(id: string, note: string): Promise<unknown>;
  signInChecksBoard(): Promise<R<'signInChecksBoard'>>;
  setSignInCheck(input: { userId: string; lockMinutes: number | null; fresh: 'daily' | 'weekly' | null; reason: string }): Promise<unknown>;
  endMyOtherWebSessions(): Promise<{ ended: number }>;
  actingBoard(): Promise<R<'actingBoard'>>;
  addDelegation(companyId: string, input: Parameters<PrimaService['addDelegation']>[2]): Promise<unknown>;
  delegationStep(
    id: string,
    action: Parameters<PrimaService['delegationStep']>[2],
    note: string,
    body?: Parameters<PrimaService['delegationStep']>[4],
  ): Promise<unknown>;
  legalHoldBoard(): Promise<R<'legalHoldBoard'>>;
  placeLegalHold(matterId: string, input: Parameters<PrimaService['placeLegalHold']>[2]): Promise<unknown>;
  releaseLegalHold(id: string, reason: string): Promise<unknown>;
  locationHolds(personId: string): Promise<R<'locationHolds'>>;
  placeLocationHold(input: Parameters<PrimaService['placeLocationHold']>[1]): Promise<unknown>;
  releaseLocationHold(id: string, reason: string): Promise<unknown>;
  addCriticalRole(companyId: string, input: Parameters<PrimaService['addCriticalRole']>[2]): Promise<unknown>;
  criticalRoleStep(id: string, action: 'review' | 'retire', body: Parameters<PrimaService['criticalRoleStep']>[3]): Promise<unknown>;
  creditCheckLenderLicence(loanId: string, input: Parameters<PrimaService['creditCheckLenderLicence']>[2]): Promise<unknown>;
  ceoInstructions(): Promise<R<'ceoInstructions'>>;
  ceoInstruct(input: Parameters<PrimaService['ceoInstruct']>[1]): Promise<unknown>;
  directorDigest(): Promise<R<'directorDigest'>>;
  directorLegalFlags(): Promise<R<'directorLegalFlags'>>;
  companyFiles(): Promise<CompanyFiles>;
  saveCompanyFile(companyId: string, input: CompanyFileInput): Promise<unknown>;
  startCompanyFile(companyId: string, input: CompanyFileStart): Promise<unknown>;
  checkCompanyFile(companyId: string, input: { ok: boolean; ssmRef: string; mismatches?: string[]; note?: string }): Promise<unknown>;
  renewalBoard(): Promise<RenewalBoard>;
  renewalStep(id: string, action: RenewalAction, body?: RenewalBody): Promise<unknown>;
  creditBoard(): Promise<CreditBoard>;
  creditAgreements(): Promise<Awaited<ReturnType<PrimaService['creditAgreementBoard']>>>;
  addLawyerAgreement(input: { key: string; text: string; lawyer: string; ref: string; reason: string }): Promise<unknown>;
  creditAgreementPaper(loanId: string, key: string): Promise<Awaited<ReturnType<PrimaService['creditAgreementPaper']>>>;
  runCreditCheck(): Promise<{ opened: number; checkedOn: string }>;
  creditDecide(id: string, action: 'reconciled' | 'confirm' | 'clear' | 'suspend' | 'resume', note: string): Promise<unknown>;
  creditEnforcementStep(id: string, no: number, note: string): Promise<unknown>;
  creditRepayment(loanId: string, no: number, amount: number, bankRef: string, paidOn: string): Promise<unknown>;
  creditChargeLodged(loanId: string, ssmRef: string, lodgedOn: string): Promise<unknown>;
  creditStamped(loanId: string, ref: string, on: string): Promise<unknown>;
  creditCorrectCollateral(
    loanId: string,
    kind: CreditLoanInput['collateral'],
    agreementRef: string | null,
    reason: string,
  ): Promise<unknown>;
  creditCorrectRecord(loanId: string, input: CreditCorrectionInput): Promise<unknown>;
  creditDispute(loanId: string, action: 'raise' | 'close', note: string): Promise<unknown>;
  addCreditLoan(companyId: string, input: CreditLoanInput): Promise<unknown>;
  purBoard(): Promise<PurBoard>;
  /** One item register for the whole group (Fauzan, 6 Nov 2026). */
  itemBoard(): Promise<ItemBoard>;
  itemByLabel(label: string): Promise<ItemPassport>;
  /** A scanned sale paper, for the seller and the buyer. */
  itemPaper(id: string): Promise<Awaited<ReturnType<PrimaService['items']['paperDocument']>>>;
  /** Shared post device: the guard's waiting items, after the face check. */
  itemDevicePending(staffNo: string, face: import('@prima/core').FaceCapture | null): Promise<ItemDevicePending>;
  /** One change; the request id makes a retry or a double tap safe. */
  itemAct(requestId: string, action: import('@prima/core').ItemAction): Promise<{ replay: boolean; result: unknown }>;
  /** P85: judge one scan before anything is saved; an item you may not see is "not found". */
  itemScanCheck(
    purpose: import('@prima/core').ScanPurpose,
    contextId: string | null,
    entry: import('@prima/core').ScanEntry,
  ): Promise<ItemScanVerdict>;
  /** P85: find an item by a scanned code (sent in the body, never in the URL). */
  itemResolve(code: string): Promise<ItemPassport>;
  /** P98: an item list or stock report PDF (base64) read into rows and columns on the server, for the person to check. */
  itemImportRead(data: string): Promise<import('@prima/core').ReportTable>;
  itemPassport(itemId: string): Promise<ItemPassport>;
  itemLabels(batchId: string): Promise<ItemLabelBatch>;
  itemSiteBoard(siteId: string): Promise<ItemSiteBoard>;
  itemCount(countId: string): Promise<ItemCountDetail>;
  itemReport(kind: import('@prima/core').ItemReportKind, partyId: string | null, format: 'json' | 'csv'): Promise<ItemReportOut>;
  itemFinance(partyId: string | null): Promise<ItemFinance>;
  itemExportFile(batchId: string, name: string): Promise<ItemExportFile>;
  govBoard(): Promise<GovBoard>;
  grcBoard(): Promise<GrcBoard>;
  pdpaRights(): Promise<PdpaRights>;
  bcmBoard(): Promise<BcmBoard>;
  corpAuditLegal(): Promise<CorpAuditLegal>;
  salesLeads(companyId: string): Promise<SalesLeads>;
  fixedAssets(): Promise<FixedAssets>;
  actBoard(): Promise<ActBoard>;
  actMonthSummary(month?: string): Promise<ActMonthSummary>;
  raiseActFinding(input: ActFindingInput): Promise<unknown>;
  actFindingStep(
    id: string,
    action: 'plan' | 'fixed' | 'check' | 'follow_up' | 'assign' | 'defer' | 'resume',
    body: ActFindingBody,
  ): Promise<unknown>;
  recordActAudit(input: ActAuditInput): Promise<unknown>;
  assignActWork(input: Parameters<PrimaService['assignActWork']>[1]): Promise<unknown>;
  setActReportForm(input: Parameters<PrimaService['setActReportForm']>[1]): Promise<unknown>;
  setActTiming(input: Parameters<PrimaService['setActTiming']>[1]): Promise<unknown>;
  recordActFieldCheck(input: Parameters<PrimaService['recordActFieldCheck']>[1]): Promise<unknown>;
  openActInvestigation(input: Parameters<PrimaService['openActInvestigation']>[1]): Promise<unknown>;
  addActEvidence(id: string, input: Parameters<PrimaService['addActEvidence']>[2]): Promise<unknown>;
  actEvidence(id: string, evidenceId: string): ReturnType<PrimaService['actEvidence']>;
  actInvestigationStep(id: string, input: Parameters<PrimaService['actInvestigationStep']>[2]): Promise<unknown>;
  addActImprovement(input: ActImprovementInput): Promise<unknown>;
  actImprovementStep(id: string, action: 'approve' | 'step' | 'result', body: { index?: number; note?: string }): Promise<unknown>;
  postDepreciation(ownerEntity: string, period: string, sqlRef: string): Promise<unknown>;
  amDisposalStep(id: string, action: DisposalAction, body: DisposalBody): Promise<unknown>;
  amLifeReview(id: string, decision: 'keep' | 'rehab', body: { note?: string; cost?: number }): Promise<unknown>;
  amBq(workOrderId: string): Promise<AmBqView>;
  amBqAction(workOrderId: string, input: AmBqActionInput): Promise<unknown>;
  /** Arisha on the Prima server (Azure OpenAI): on only when the CEO has approved it. The test link uses Claude instead. */
  arishaSummary(input: { context: string; companyId?: string | null }): ReturnType<PrimaService['arishaContext']['summary']>;
  arishaFinanceOptions(companyId: string | null): ReturnType<PrimaService['arishaDrafts']['financeModelOptions']>;
  arishaPrepareFinance(input: Record<string, unknown>): Promise<ArishaFinanceDraft>;
  arishaDraftForm(kind: RecordKind, companyId: string | null): ReturnType<PrimaService['arishaDrafts']['form']>;
  arishaPrepare(input: Record<string, unknown>): Promise<ArishaDraft>;
  arishaDrafts(): ReturnType<PrimaService['arishaDrafts']['list']>;
  arishaFinancePapers(companyId: string): ReturnType<PrimaService['arishaDrafts']['financePapers']>;
  arishaSubmit(payload: ArishaReviewDraft['payload'], companyId: string | null): ReturnType<PrimaService['arishaDrafts']['submit']>;
  arishaCommit(id: string, version: number): ReturnType<PrimaService['arishaDrafts']['commit']>;
  arishaResubmit(id: string, version: number): ReturnType<PrimaService['arishaDrafts']['resubmit']>;
  arishaReturn(id: string, version: number): ReturnType<PrimaService['arishaDrafts']['returnDraft']>;
  arishaStatus(): Promise<{ enabled: boolean }>;
  arisha(input: { brief: string; history: ArishaTurn[]; quick?: boolean }, signal?: AbortSignal): Promise<ArishaAnswer>;
  recordKinds(): Promise<RecordKind[]>;
  payChanges(): Promise<PayChangesData>;
  decidePayChange(id: string, verify: boolean, note: string): Promise<unknown>;
  payFormulaBoard(): Promise<PayFormulaBoard>;
  payFormulaAt(input: Parameters<PrimaService['payFormulaAt']>[1]): Promise<PayFormulaAt>;
  savePayFormula(input: PayFormulaSaveInput): Promise<unknown>;
  jaPayLearn(input: { companyId?: string; month?: string }): Promise<JaPayLearn>;
  jaPayLearnUse(input: { companyId: string; month: string; siteId: string; effectiveFrom: string; reason: string }): Promise<unknown>;
  decidePayFormula(id: string, approve: boolean, note: string): Promise<unknown>;
  withdrawPayFormula(id: string): Promise<unknown>;
  setPayFormulaUse(input: PayFormulaUseInput): Promise<unknown>;
  savePayLaw(input: Parameters<PrimaService['savePayLaw']>[1]): Promise<unknown>;
  siteHoursBoard(input: { companyId?: string | null; month?: string | null }): Promise<SiteHoursBoard>;
  approveSiteHours(input: SiteHoursApproveInput): Promise<unknown>;
  publicHolidayBoard(input: { companyId?: string | null; year?: number | null }): Promise<PublicHolidayBoard>;
  setPublicHolidays(input: PublicHolidaysInput): Promise<unknown>;
  recordForm(kind: RecordKind, id: string | null, companyId: string | null): Promise<RecordFormData>;
  saveRecord(kind: RecordKind, id: string | null, companyId: string | null, values: RecordValues): Promise<unknown>;
  addCompany(input: Record<string, unknown>): Promise<unknown>;
  problems(): Promise<Awaited<ReturnType<PrimaService['problems']['list']>>>;
  accounts(): Promise<Awaited<ReturnType<PrimaService['accounts']['board']>>>;
  // Data and file manager for old records (Fauzan, 23 Nov 2026). A file goes up in pieces: start, parts, finish.
  dataCleanup(q: { companyId?: string; area?: string }): Promise<Awaited<ReturnType<PrimaService['dataCleanup']['board']>>>;
  exportLog(input: Record<string, unknown>): Promise<Awaited<ReturnType<PrimaService['exports']['log']>>>;
  /** Padam / Remove: records the person keeps on a screen, to take out (keyed in by mistake) or put back. */
  removePanel(screen: string): Promise<Awaited<ReturnType<PrimaService['removal']['panel']>>>;
  removeRecord(kind: string, id: string, reason: string): Promise<unknown>;
  restoreRecord(kind: string, id: string, reason: string): Promise<unknown>;
  /** The Prima agent: fills a form from the person's words; Send runs the same action as its screen, as the person. */
  assistantHome(): Promise<Awaited<ReturnType<PrimaService['assistant']['home']>>>;
  assistantUnderstand(input: {
    text: string;
    actionId?: string | null;
    lang?: string;
  }): Promise<Awaited<ReturnType<PrimaService['assistant']['understand']>>>;
  /** The online reader (kind 'assistant'): a filled draft, or why nothing was read ('off', 'limit', 'failed', 'not-needed'). */
  assistantOnline(input: {
    text: string;
    actionId?: string | null;
    lang?: string;
  }): Promise<{ online: string } & Partial<Omit<Awaited<ReturnType<PrimaService['assistant']['aiApply']>>, 'online'>>>;
  assistantAct(op: 'send' | 'style' | 'forget' | 'skills' | 'retire', input: Record<string, unknown>): Promise<any>;
  assistantLists(input: {
    actionId: string;
    values: Record<string, unknown>;
  }): Promise<Awaited<ReturnType<PrimaService['assistant']['listsFor']>>>;
  archive(query: import('@prima/core').ArchiveQuery): Promise<Awaited<ReturnType<PrimaService['archive']['list']>>>;
  archiveStart(input: Record<string, unknown>): Promise<Awaited<ReturnType<PrimaService['archive']['start']>>>;
  archivePart(id: string, index: number, base64: string): Promise<unknown>;
  archiveFinish(id: string, input: Record<string, unknown>): Promise<Awaited<ReturnType<PrimaService['archive']['finish']>>>;
  archiveOpen(id: string): Promise<Awaited<ReturnType<PrimaService['archive']['open']>>>;
  archiveOpenPart(id: string, index: number, pass: string): Promise<{ base64: string }>;
  archiveDetails(id: string, input: Record<string, unknown>): Promise<unknown>;
  archiveSetAside(id: string, reason: string): Promise<unknown>;
  archiveKeepLonger(id: string, until: string, reason: string): Promise<unknown>;
  archiveTakeOut(id: string, reason: string): Promise<unknown>;
  archiveKeepBoard(): Promise<R<'archiveKeepBoard'>>;
  setArchiveKeep(folder: string, years: number | null, reason: string): Promise<unknown>;
  archiveAboutSearch(q: string): Promise<Awaited<ReturnType<PrimaService['archive']['aboutSearch']>>>;
  archiveSetAbout(id: string, about: { kind: string; id: string }[]): Promise<unknown>;
  archiveProposals(id: string): Promise<Awaited<ReturnType<PrimaService['archive']['proposals']>>>;
  orgChart(): Promise<Awaited<ReturnType<PrimaService['org']['chart']>>>;
  /** Staff posts (Fauzan, 28 Nov 2026): the post map; the CoS, DCoS or CEO sets a post or job description lines. */
  orgPosts(): Promise<Awaited<ReturnType<PrimaService['posts']['map']>>>;
  orgPostsAct(
    action: 'set' | 'clear' | 'note' | 'sector' | 'plan' | 'custom' | 'custom-hold' | 'custom-end' | 'setters' | 'addon' | 'act-director',
    input: Record<string, unknown>,
  ): Promise<unknown>;
  orgTraining(): Promise<Awaited<ReturnType<PrimaService['training']['board']>>>;
  orgTrainingAct(action: TrainingAction, input: Record<string, unknown>): Promise<unknown>;
  orgSetLine(input: { userId: string; managerId: string | null; reason: string; until?: string | null }): Promise<unknown>;
  orgSetHead(input: {
    unit: string;
    headId: string | null;
    deputyId: string | null;
    reason: string;
    until?: string | null;
  }): Promise<unknown>;
  /** P141: add, rename or take away a department, or change who is in an added one. */
  orgSetUnit(input: OrgUnitInput): Promise<unknown>;
  orgHeadAsk(input: { id: string; action: 'approve' | 'refuse' | 'withdraw'; note: string }): Promise<unknown>;
  accountsAct(action: 'submit' | 'decide', input: Record<string, unknown>): Promise<unknown>;
  extraPosts(): Promise<Awaited<ReturnType<PrimaService['extraPosts']['board']>>>;
  extraPostsAct(action: 'ask' | 'decide' | 'rule', input: Record<string, unknown>): Promise<unknown>;
  sharedLogins(): Promise<Awaited<ReturnType<PrimaService['sharedLogins']['board']>>>;
  sharedLoginsLeaver(personId: string): Promise<Awaited<ReturnType<PrimaService['sharedLogins']['leaverList']>>>;
  sharedLoginsAct(action: 'save' | 'changed' | 'close' | 'kind', input: Record<string, unknown>): Promise<unknown>;
  /** Staff postings (Fauzan, 9 Dec 2026): HR posts office staff to a place for dates. */
  staffPostings(): Promise<Awaited<ReturnType<PrimaService['staffPostings']['board']>>>;
  staffPostingsAct(action: 'propose' | 'decide' | 'cancel' | 'end', input: Record<string, unknown>): Promise<unknown>;
  /** PDPA officer department check (Fauzan, 23 Nov 2026). */
  pdpaOfficerToday(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['doToday']>>>;
  pdpaOfficerInbox(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['inbox']>>>;
  pdpaOfficerDownloads(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['downloads']>>>;
  pdpaOfficerClientSteps(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['clientSteps']>>>;
  pdpaOfficerKeep(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['keepList']>>>;
  pdpaMyAsks(): Promise<Awaited<ReturnType<PrimaService['pdpaOfficer']['myAsks']>>>;
  pdpaOfficerAct(action: 'ask' | 'handle' | 'client-step' | 'purge-ok', input: Record<string, unknown>): Promise<unknown>;
  reportProblem(input: { what: string; screen: string; photo?: string | null }): Promise<unknown>;
  replyProblem(id: string, text: string): Promise<unknown>;
  amRecordPayment(unitId: string, input: Parameters<PrimaService['amRecordPayment']>[2]): Promise<unknown>;
  amReversePayment(unitId: string, paymentId: string, reason: string): Promise<unknown>;
  amBankCash(unitId: string, paymentId: string, input: { on: string; slipRef: string }): Promise<unknown>;
  amFollowUp(unitId: string, input: Parameters<PrimaService['amFollowUp']>[2]): Promise<unknown>;
  amDecideLetter(unitId: string, followUpId: string, approve: boolean, note: string): Promise<unknown>;
  addSalesLead(companyId: string, input: SalesLeadInput): Promise<unknown>;
  salesLeadStep(id: string, action: SalesLeadAction, body: SalesLeadBody): Promise<unknown>;
  /** Sales forecast (idea 9). */
  salesForecast(): Promise<Awaited<ReturnType<PrimaService['salesForecast']>>>;
  setSalesTarget(companyId: string, input: { year: number; amount: number }): Promise<unknown>;
  setLeadExpectedStart(id: string, month: string | null): Promise<unknown>;
  corpAuditStep(
    id: string,
    action: 'planning' | 'pbc_received' | 'add_adjustment' | 'agree_adjustment' | 'signed',
    body: AuditStepBody,
  ): Promise<unknown>;
  addLegalMatter(companyId: string, input: LegalMatterInput): Promise<unknown>;
  addCorpAudit(companyId: string, input: Parameters<PrimaService['addCorpAudit']>[2]): Promise<unknown>;
  addBcmSystem(input: Parameters<PrimaService['addBcmSystem']>[1]): Promise<unknown>;
  addGrcObligation(companyId: string, input: Parameters<PrimaService['addGrcObligation']>[2]): Promise<unknown>;
  legalMatterStep(id: string, action: 'update' | 'fee' | 'close', body: LegalStepBody): Promise<unknown>;
  bcmRecord(
    systemId: string,
    copy: number,
    kind: 'backup' | 'restore',
    input: { on?: string; ok?: boolean; hours?: number; dataLossMinutes?: number; note?: string },
  ): Promise<unknown>;
  bcmDrill(playbookId: string, input: { on: string; findings: string; actionsOpen: number }): Promise<unknown>;
  recordPdpaDpo(companyId: string, input: PdpaDpoInput): Promise<unknown>;
  addPdpaRequest(input: PdpaRequestInput): Promise<unknown>;
  pdpaRequestStep(id: string, action: 'verify' | 'done' | 'refuse', note: string): Promise<unknown>;
  grcEvidence(id: string, on: string, ref: string): Promise<unknown>;
  grcCheck(id: string, ok: boolean, note: string): Promise<unknown>;
  recordOshAssessment(
    siteId: string,
    input: { assessedOn: string; hazards: number; highRisks: number; controlsRef: string },
  ): Promise<unknown>;
  submitWhistle(input: WhistleInput): Promise<{ code: string; handledBy: string }>;
  whistleStatus(code: string): Promise<R<'whistleStatus'>>;
  whistleReply(code: string, text: string, retaliation: boolean): Promise<unknown>;
  whistleMessage(id: string, text: string): Promise<unknown>;
  whistleStep(id: string, action: 'acknowledge' | 'investigate' | 'note' | 'close', text: string): Promise<unknown>;
  declareGift(input: GiftInput): Promise<unknown>;
  decideGift(id: string, outcome: 'approved' | 'return' | 'donate' | 'refused', note: string): Promise<unknown>;
  addGovMandate(companyId: string, input: GovMandateInput): Promise<unknown>;
  govMandateStep(id: string, action: 'confirm' | 'verify' | 'terminate', body: { resolutionRef?: string; note?: string }): Promise<unknown>;
  raisePurRequest(companyId: string, input: PurRequestInput): Promise<unknown>;
  purStoreItems(companyId: string): Promise<PurStoreItems>;
  purStep(
    id: string,
    action:
      | 'quote'
      | 'online'
      | 'submit'
      | 'approve'
      | 'reject'
      | 'reopen'
      | 'order'
      | 'receive'
      | 'invoice'
      | 'post'
      | 'pay_online'
      | 'urgent_seen'
      | 'cancel'
      | 'return_open'
      | 'return_replaced'
      | 'return_credited',
    body: PurStepBody,
  ): Promise<unknown>;
  purLinkItemSku(stockItemId: string, skuId: string | null, reason: string): Promise<unknown>;
  myItems(): Promise<MyItems>;
  reportItDevice(input: Parameters<PrimaService['reportItDevice']>[1]): Promise<unknown>;
  deliveryProof(issueId: string): Promise<DeliveryProof>;
  purOrderPdf(id: string): Promise<{ name: string; base64: string }>;
  confirmMyItem(id: string, received: boolean, note: string): Promise<unknown>;
  addPurSupplier(companyId: string, input: PurSupplierInput): Promise<unknown>;
  purSupplierStep(
    id: string,
    action: 'verify_bank' | 'review' | 'coi' | 'abc' | 'block' | 'unblock',
    note: string,
    proof?: ProofInput[],
  ): Promise<unknown>;
  stockIssue(
    companyId: string,
    input: {
      itemId: string;
      personId: string;
      qty: number;
      serial?: string;
      slip?: ProofInput[];
      omUserId?: string;
      patrolPersonId?: string;
    },
  ): Promise<unknown>;
  handoverStep(
    id: string,
    step: 'om' | 'patrol' | 'guard',
    input: {
      received: boolean;
      note?: string;
      slip?: ProofInput[];
      photo?: ProofInput[];
      signature?: string;
      place?: { lat: number; lng: number; accuracyM?: number | null } | null;
    },
  ): Promise<unknown>;
  stockReturn(id: string, condition: 'good' | 'worn' | 'damaged' | 'lost', note: string): Promise<unknown>;
  uniformRequests(): Promise<UniformRequests>;
  requestUniform(input: {
    staffNo: string;
    stockItemId: string;
    qty: number;
    reason: string;
    guardPays?: { receiptNo: string; amount: number } | null;
  }): Promise<unknown>;
  decideUniformRequest(
    id: string,
    action: 'issue' | 'refuse' | 'cancel',
    input: { note?: string; patrolPersonId?: string },
  ): Promise<unknown>;
  setGoodwillPrice(
    itemId: string,
    input: {
      charge?: 'rental' | 'sale';
      rentalMonthly?: number | null;
      salePrice?: number | null;
      unitCost?: number | null;
      reason: string;
    },
  ): Promise<unknown>;
  decideGoodwillSale(itemId: string, input: { approve: boolean; reason: string }): Promise<unknown>;
  corpFilingStep(id: string, action: 'prepare' | 'lodge' | 'receipt', body: { ref?: string; on?: string }): Promise<unknown>;
  openCorpFiling(input: { companyId: string; title: string; dueOn: string; basis: string }): Promise<unknown>;
  corpFilingExecChoices(): Promise<R<'corpFilingExecChoices'>>;
  setCorpFilingExec(input: { companyId: string; userId: string | null; reason: string }): Promise<unknown>;
  raiseCorpChange(companyId: string, input: CorpChangeInput): Promise<unknown>;
  addCorpFiling(companyId: string, input: CorpFilingInput): Promise<unknown>;
  decideCorpChange(id: string, decision: 'approve' | 'reject', note: string, clauseRef: string): Promise<unknown>;
  recordCorpBoard(id: string, resolutionRef: string, effectiveOn: string): Promise<unknown>;
  raiseItTicket(input: ItTicketInput): Promise<unknown>;
  itTicketStep(id: string, action: 'take' | 'resolve', note: string): Promise<unknown>;
  itAct(action: string, input: Record<string, unknown>): Promise<unknown>;
  hrItAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  itCleanupAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  itMetricsAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  itProcurementAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  itFinanceAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  itGuidanceBoard(expectedUserId: string): Promise<{ userId: string; observedAt: string; board: ItBoard }>;
  itManualAct(expectedUserId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  setItOnboardingStep(id: string, key: string, done: boolean, evidenceRef: string, expectedVersion: number): Promise<unknown>;
  setItTenderItem(id: string, index: number, done: boolean): Promise<unknown>;
  setItAsset(
    id: string,
    status: 'in_use' | 'spare' | 'repair' | 'disposal_pending' | 'disposed',
    assignedTo: string | null,
    note: string,
    ewaste?: ItEwaste | null,
  ): Promise<unknown>;
  itMaintenance(id: string, kind: 'service' | 'repair', note: string, cost: number): Promise<unknown>;
  raiseItPurchase(input: ItPurchaseInput): Promise<unknown>;
  itPurchaseStep(id: string, action: 'approve' | 'reject' | 'receive', body: { note?: string }): Promise<unknown>;
  approveBranchSettlement(id: string, note: string): Promise<unknown>;
  addBranch(companyId: string, input: { name: string; state: string; model: 'A' | 'B' | 'C' }): Promise<unknown>;
  branchLeadClaims(companyId: string): Promise<R<'branchLeadClaims'>>;
  branchAct(branchId: string, action: string, body: Record<string, unknown>): Promise<unknown>;
  insuranceClaimAct(claimId: string, action: string, body: Record<string, unknown>): Promise<unknown>;
  branchSettlementAct(id: string, action: 'approve' | 'return' | 'validate' | 'paid', body: Record<string, unknown>): Promise<unknown>;
  reviewBranchAction(id: string, decision: 'accepted' | 'reversed', note: string): Promise<unknown>;
  addBranchAgreement(branchId: string, input: BranchAgreementInput): Promise<unknown>;
  setMobItem(
    id: string,
    itemId: string,
    status: 'open' | 'done' | 'risk_accepted',
    note: string,
    acceptedUntil: string | null,
    proof?: ProofInput[],
  ): Promise<unknown>;
  setCmsService(contractId: string, input: CmsServiceInput): Promise<unknown>;
  verifyCmsContact(contractId: string, index: number, version: number, note: string): Promise<unknown>;
  recordCmsTest(contractId: string, version: number, service: CmsServiceKind, siteId: string, note: string): Promise<unknown>;
  acceptCmsService(
    contractId: string,
    who: 'operator' | 'client',
    version: number,
    input: { note?: string; clientName?: string; ref?: string },
  ): Promise<unknown>;
  cmsCommissioning(): Promise<CmsCommissioning>;
  contractStep(
    id: string,
    action: 'mobilise' | 'certify' | 'activate' | 'suspend' | 'resume' | 'terminate',
    note: string,
  ): Promise<unknown>;
  contractReview(id: string, day: 1 | 7 | 14 | 30, note: string, invoiceChecked: boolean): Promise<unknown>;
  addContract(input: ContractInput): Promise<unknown>;
  /** The site's posts made from the deployment proposal the contract's quotation carried (3 Dec 2026). */
  sitePostsFromContract(contractId: string, siteId: string): Promise<{ made: string[] }>;
  addContractVariation(id: string, input: VariationInput): Promise<unknown>;
  setFinPack(
    companyId: string,
    pack: FinPackKind,
    itemId: string,
    status: 'todo' | 'prepared' | 'reviewed' | 'sent',
    comment?: string,
  ): Promise<unknown>;
  finDesk(): Promise<FinDesk>;
  financeToday(): Promise<Awaited<ReturnType<PrimaService['financeToday']>>>;
  /** My advances, cards and petty cash (anyone), and overdue staff advances (HR and Finance), 2 Nov 2026. */
  finCashMine(): Promise<Awaited<ReturnType<PrimaService['financeControls']['cashMine']>>>;
  finExceptionalCashEvidence(companyId: string, docId: string): ReturnType<PrimaService['financeControls']['exceptionalCashEvidence']>;
  finArrivalCashEvidence(companyId: string, docId: string): ReturnType<PrimaService['financeControls']['arrivalCashEvidence']>;
  finArrivalCash(companyId: string): ReturnType<PrimaService['financeControls']['arrivalCashView']>;
  finExceptionalCash(companyId: string): ReturnType<PrimaService['financeControls']['exceptionalCashView']>;
  finDailyCashMine(): Promise<Awaited<ReturnType<PrimaService['financeControls']['dailyCashMine']>>>;
  finAdvancesOverdue(): Promise<Awaited<ReturnType<PrimaService['financeControls']['advancesForHr']>>>;
  finCooDesk(): Promise<FinCooDesk>;
  finSettings(): Promise<FinSettingsView>;
  finKpi(period?: string): Promise<FinKpiView>;
  finRequests(): Promise<FinRequestList>;
  finCreateRequest(companyId: string, input: Record<string, unknown>): Promise<unknown>;
  finSetRequestTypes(on: boolean, reason: string): Promise<unknown>;
  finSetRequestSubmitter(companyId: string, userId: string, on: boolean, reason: string): Promise<unknown>;
  finRequestStep(companyId: string, requestId: string, action: FinRequestAction, input: Record<string, unknown>): Promise<unknown>;
  finSetSettings(values: Record<string, unknown>, comment: string, effectiveFrom?: string): Promise<unknown>;
  finConfirmSettings(comment: string): Promise<unknown>;
  finSetBudgetLimit(companyId: string, amount: number | null, comment: string): Promise<unknown>;
  finDelegateAm(input: Record<string, unknown>): Promise<unknown>;
  finPayouts(companyId: string): Promise<FinPayoutsView>;
  finPayoutPrepare(input: Record<string, unknown>): Promise<unknown>;
  finPayoutRecord(input: Record<string, unknown>): Promise<unknown>;
  finPayoutJournal(companyId: string, input: Record<string, unknown>): Promise<unknown>;
  finCooStep(companyId: string, paymentId: string, action: 'approve' | 'return', input: Record<string, unknown>): Promise<unknown>;
  finControls(companyId: string, billPeriod?: string): Promise<FinControls>;
  finDashboard(): Promise<FinDashboard>;
  finUnbilled(month?: string): Promise<FinUnbilled>;
  finClearUnbilled(input: {
    companyId: string;
    period: string;
    siteId: string;
    kind: FinUnbilled['companies'][number]['rows'][number]['flags'][number]['kind'];
    reason: string;
  }): Promise<unknown>;
  finSiteProfit(month?: string): Promise<FinSiteProfit>;
  finSetSiteTarget(input: { companyId: string | null; pct: number | null; reason: string }): Promise<unknown>;
  finSetSiteCosts(input: { rates: Record<string, number | null>; reason: string }): Promise<unknown>;
  finCeoSummary(): Promise<FinCeoSummary>;
  /** Site profit and loss and each OM's totals (Fauzan, 27 Nov 2026). */
  sitePnl(month?: string): Promise<SitePnl>;
  profitControls(month?: string): Promise<ProfitControls>;
  profitControlAct(action: string, input: Record<string, unknown>): Promise<unknown>;
  addSitePnlEntry(input: {
    siteId: string;
    month: string;
    kind: SitePnl['entryKinds'][number]['kind'];
    amount: number;
    ref: string;
    reason: string;
    reverses?: string | null;
    poRef?: string | null;
  }): Promise<unknown>;
  closeSitePnlMonth(input: {
    companyId: string;
    month: string;
    reason: string;
    reopen?: boolean;
    outstandingChecked?: boolean;
  }): Promise<unknown>;
  /** The FD or the CEO sets HQ administration, bad debt provision and financing rates (percent of income) from a quarter. */
  setSiteOverheadRates(input: {
    rates: { hqAdminPct?: number | null; badDebtPct?: number | null; financingPct?: number | null };
    from?: string;
    reason: string;
  }): Promise<unknown>;
  clearSiteCostFlags(input: { siteId: string; month: string; reason: string }): Promise<unknown>;
  recordActCostCheck(input: {
    siteId: string;
    month: string;
    result: 'clear' | 'bloated';
    bloatedRm?: number;
    people?: string[];
    reason: string;
  }): Promise<unknown>;
  recordSpotCheck(input: {
    siteId: string;
    month: string;
    on: string;
    seen: number;
    expected: number;
    ref: string;
    reason: string;
  }): Promise<unknown>;
  model4bHoldAct(input: { step: 'act_verified' | 'lift' | 'impose'; ref?: string; reason: string }): Promise<unknown>;
  model4bMonthApprove(input: { month: string; reason: string }): Promise<unknown>;
  recordSiteTeamMark(input: {
    siteId: string;
    kind: 'credit' | 'kpi' | 'collection' | 'weights';
    people?: { id: string; role: 'om' | 'supervisor' | 'patrol'; weight: number }[];
    month: string;
    reason: string;
    originators?: { id: string; weight: number }[];
    marketingDept?: boolean;
    parts?: Partial<Record<SitePnl['kpiParts'][number]['key'], number | null>>;
    patrolRef?: string;
    paid?: boolean;
    receiptRef?: string;
  }): Promise<unknown>;
  /** SQL Account posting link (Build 1, 13 Nov 2026): the queue, codes and exceptions; sending stays off until switched on. */
  finSqlPosting(): Promise<FinSqlPosting>;
  finSqlPostingAct(
    kind: 'switch' | 'code' | 'exception' | 'paste' | 'file' | 'send' | 'check',
    input: Record<string, unknown>,
  ): Promise<unknown>;
  finChecksTodo(): Promise<Record<string, Partial<Record<FinCheckSection, number>>>>;
  finPack(companyId: string, period?: string): Promise<FinPack>;
  finControlAction(companyId: string, area: FinControlArea, action: string, input: Record<string, unknown>): Promise<unknown>;
  finCreatePayment(companyId: string, input: Record<string, unknown>): Promise<unknown>;
  finPaymentStep(companyId: string, paymentId: string, action: FinPaymentAction, input: Record<string, unknown>): Promise<unknown>;
  finCloseStep(companyId: string, action: FinCloseAction, input: Record<string, unknown>): Promise<unknown>;
  /** P78: add a company bank account to its books; start books for a company with none. */
  finAddBankAccount(companyId: string, input: { bank: string; last4: string; purpose: string }): Promise<unknown>;
  finStartBooks(companyId: string, input: { team: number; fyEnd: string }): Promise<unknown>;
  finAddPaper(companyId: string, pack: 'audit' | 'tax', input: { label: string; dueOn: string }): Promise<unknown>;
  staffPayRun(runId: string): Promise<StaffPayRunView>;
  prepareStaffPay(companyId: string, period: string): Promise<unknown>;
  setStaffPayLine(runId: string, personId: string, patch: StaffPayLinePatch): Promise<unknown>;
  staffPayStep(runId: string, action: StaffPayAction, body: StaffPayStepBody): Promise<unknown>;
  staffPayExport(runId: string, kind: StaffPayFile): Promise<{ filename: string; body: string; note: string; encoding?: 'base64' }>;
  /** My HR: HR records a submission to KWSP, PERKESO, LHDN or the zakat body (with the portal's reference). */
  staffPayFiled(
    runId: string,
    input: { body: import('@prima/core').StaffPayFilingBody; reference: string; date: string; note?: string; reason?: string },
  ): Promise<unknown>;
  guardPayroll(): Promise<GuardPayBoard>;
  sharedOfficerPay(period?: string | null): Promise<SharedOfficerPay>;
  mcPanelNames(): Promise<{ names: string[] }>;
  claimKmSuggestion(date: string, vehicle: string): Promise<{ km: number | null; from: string | null }>;
  recordSharedOfficerRecharge(input: {
    period: string;
    officerId: string;
    companyId: string;
    sqlRef: string;
    note?: string;
  }): Promise<unknown>;
  guardPayRun(runId: string): Promise<GuardPayRunView>;
  myGuardPayslips(): Promise<GuardPaySlips>;
  prepareGuardPay(companyId: string, period: string, holidays?: { date: string; label: string }[]): Promise<unknown>;
  prepareGuardPayLater(runId: string): Promise<unknown>;
  setGuardPayLine(runId: string, personId: string, patch: GuardPayLinePatch): Promise<unknown>;
  importGuardPayLines(runId: string, body: GuardPayImportBody): Promise<GuardPayImportResult>;
  setGuardPayPreparers(companyId: string, userIds: string[], reason: string): Promise<unknown>;
  guardPayStep(runId: string, action: GuardPayAction, body: GuardPayStepBody): Promise<unknown>;
  guardPayExport(
    runId: string,
    kind: GuardPayFile,
    opts?: { jaPaidChecked?: boolean },
  ): Promise<{ filename: string; body: string; note: string }>;
  guardPayCash(
    runId: string,
    personId: string,
    action: GuardPayCashAction,
    body: {
      reason?: string;
      give?: boolean;
      on?: string;
      proof?: ProofInput[];
      transactionSpecific?: boolean;
      amount?: number;
      signedByPersonId?: string;
    },
  ): Promise<unknown>;
  recordPayConsent(personId: string, body: PayConsentInput): Promise<unknown>;
  payConsentsWaiting(): Promise<R<'payConsentsWaiting'>>;
  statutoryBoard(): Promise<R<'statutoryBoard'>>;
  boardPayBoard(): Promise<R<'boardPayBoard'>>;
  setBoardPay(body: Parameters<PrimaService['setBoardPay']>[1]): Promise<unknown>;
  setStatutory(body: Parameters<PrimaService['setStatutory']>[1]): Promise<unknown>;
  approvePayConsent(personId: string, note: string): Promise<unknown>;
  guardAdvances(input: { companyId?: string | null; period?: string | null }): Promise<GuardAdvanceBoard>;
  setGuardAdvances(body: GuardAdvanceInput): Promise<{ made: number; skipped: { staffNo: string; why: string }[]; batchId: string }>;
  changeGuardAdvance(id: string, body: GuardAdvanceChange): Promise<unknown>;
  approveGuardAdvances(ids: string[], note: string): Promise<unknown>;
  payGuardAdvance(id: string, body: { bankRef?: string; paidOn?: string }): Promise<unknown>;
  guardLoans(input: { companyId?: string | null }): Promise<GuardLoanBoard>;
  recordGuardLoan(body: GuardLoanInput): Promise<unknown>;
  guardLoanStep(
    id: string,
    action: 'decide' | 'payout' | 'cancel',
    body: { decision?: string; note?: string; bankRef?: string; paidOn?: string },
  ): Promise<unknown>;
  waiveClientSlip(accountId: string, period: string, reason: string): Promise<unknown>;
  clientInvoice(
    accountId: string,
    period: string,
    channel: 'hand' | 'email' | 'portal',
    amount: number | null,
    proof: ProofInput[],
  ): Promise<unknown>;
  clientWorkAck(accountId: string, input: ClientWorkAckInput): Promise<unknown>;
  setInvoicePortal(accountId: string, portal: string | null): Promise<unknown>;
  /** Client report links (Fauzan, 3 Nov 2026): read-only, expiring, one client's own sites. */
  clientShareLinks(accountId: string): Promise<ClientShareLinksView>;
  clientPortalBoard(): Promise<ClientPortalBoard>;
  createClientShareLink(
    accountId: string,
    input: { recipient: string; from: string; to: string; days: number },
  ): Promise<{ link: ClientShareLink; url: string | null }>;
  revokeClientShareLink(accountId: string, linkId: string, reason: string): Promise<unknown>;
  previewClientShareLink(accountId: string, linkId: string): Promise<ClientShareReport>;
  expenseBoard(): Promise<ExpenseBoard>;
  saveExpense(input: ExpenseInput, proof: ProofInput[]): Promise<unknown>;
  prefillOfficeRequest(input: { companyId: string; category: 'RENT' | 'UTILITIES'; period?: string }): Promise<unknown>;
  submitExpense(id: string): Promise<unknown>;
  decideExpense(id: string, decision: 'approve' | 'return' | 'reject', note: string): Promise<unknown>;
  expenseDocs(id: string): Promise<EvidenceDoc[]>;
  clientStep(accountId: string, phase: 'onboarding' | 'offboarding', key: string, note: string, proof: ProofInput[]): Promise<unknown>;
  addClientAccount(input: ClientAccountInput): Promise<unknown>;
  startOffboarding(accountId: string, reason: string, lost?: { reason: ClientLostReason; winBackOn?: string | null }): Promise<unknown>;
  crmBoard(): Promise<CrmBoard>;
  crmClient(accountId: string): Promise<CrmClient>;
  clientDiligence(accountId: string): Promise<ClientDiligenceView>;
  clientDiligenceAct(accountId: string, action: 'start' | 'check' | 'decide', body: Record<string, unknown>): Promise<ClientDiligenceView>;
  siteInstructions(siteId: string): Promise<SiteInstructionsView>;
  siteInstructionsAct(siteId: string, action: 'save' | 'client_signed', body: Record<string, unknown>): Promise<SiteInstructionsView>;
  setClientOwner(accountId: string, userId: string): Promise<unknown>;
  addClientPerson(accountId: string, input: Parameters<PrimaService['addClientPerson']>[2]): Promise<unknown>;
  updateClientPerson(accountId: string, personId: string, action: 'remove' | 'main'): Promise<unknown>;
  addClientRequest(accountId: string, input: Parameters<PrimaService['addClientRequest']>[2]): Promise<unknown>;
  closeClientRequest(accountId: string, requestId: string, input: Parameters<PrimaService['closeClientRequest']>[3]): Promise<unknown>;
  decideClientRenewal(accountId: string, input: Parameters<PrimaService['decideClientRenewal']>[2]): Promise<unknown>;
  sendClientRenewalOffer(accountId: string, proof: ProofInput[]): Promise<unknown>;
  answerClientRenewal(accountId: string, input: Parameters<PrimaService['answerClientRenewal']>[2]): Promise<unknown>;
  clientContact(accountId: string, kind: 'visit' | 'meeting' | 'call', note: string): Promise<unknown>;
  clientReport(accountId: string, period: string, proof: ProofInput[]): Promise<unknown>;
  clientRating(
    accountId: string,
    score: number,
    comment: string,
    input: { from: string; via: 'meeting' | 'visit' | 'call' | 'email' | 'form'; proof?: ProofInput[] },
  ): Promise<unknown>;
  clientComplaint(
    accountId: string,
    input: {
      from: string;
      via: 'meeting' | 'visit' | 'call' | 'email' | 'form';
      what: string;
      siteId?: string | null;
      proof?: ProofInput[];
    },
  ): Promise<unknown>;
  resolveClientComplaint(accountId: string, complaintId: string, resolution: string, proof?: ProofInput[]): Promise<unknown>;
  clientBilling(accountId: string, input: { invoicedTo: string | null; overdueAmount: number; overdueDays: number }): Promise<unknown>;
  fleetBoard(): Promise<FleetBoard>;
  vehicleRentals(month?: string): Promise<VehicleRentals>;
  recordVehicleRental(vehicleId: string, input: { ownerId: string; since: string; reason: string }): Promise<unknown>;
  endVehicleRental(vehicleId: string, input: { on: string; reason: string }): Promise<unknown>;
  moveVehicleUse(vehicleId: string, input: { companyId: string; from: string; reason: string }): Promise<unknown>;
  setVehicleRent(vehicleId: string, input: { monthly: number; agreementRef: string; reason: string; from?: string }): Promise<unknown>;
  vehicleUsage(month?: string): Promise<VehicleUsage>;
  setVehicleFuel(vehicleId: string, input: VehicleFuelInput): Promise<unknown>;
  addVehicleCard(vehicleId: string, input: VehicleCardInput): Promise<unknown>;
  endVehicleCard(vehicleId: string, cardId: string, input: { on: string; reason: string }): Promise<unknown>;
  recordFuel(vehicleId: string, input: FuelFillInput, proof: ProofInput[]): Promise<unknown>;
  reviewFuel(vehicleId: string, fillId: string, input: FuelReviewInput): Promise<unknown>;
  requestVehicle(input: VehicleRequestInput): Promise<unknown>;
  decideVehicleRequest(requestId: string, ok: boolean, vehicleId: string | null, note: string): Promise<unknown>;
  vehicleOut(vehicleId: string, requestId: string | null, km: number, driver?: string, driverUserId?: string | null): Promise<unknown>;
  fleetRecords(): Promise<FleetRecordsView>;
  fleetRecordAct(
    op: 'accident' | 'summons' | 'licence' | 'close' | 'recover',
    input: Record<string, unknown>,
    proof: ProofInput[],
  ): Promise<unknown>;
  vehicleIn(vehicleId: string, km: number, note: string): Promise<unknown>;
  recordVehicleWork(vehicleId: string, input: VehicleWorkInput, proof: ProofInput[]): Promise<unknown>;
  fileMonitoringConsent(personId: string, proof: ProofInput[]): Promise<unknown>;
  setLindungChoice(personId: string, input: { optOut: boolean; signedOn: string; note?: string; proof?: ProofInput[] }): Promise<unknown>;
  /** HR or the company office sets a staff PIN; only its hash is kept (pre-publication review R1). */
  setStaffPin(personId: string, pin: string): Promise<unknown>;
  /** Guards' own phones (GUARD_PHONE=on): a one-time enrolment code, the company's phones, retire one, the CMS board. */
  guardPhoneCode(personId: string): Promise<GuardPhoneCode>;
  guardPhoneCodes(
    companyId: string,
    personIds?: string[],
  ): Promise<{ codes: GuardPhoneCode[]; skipped: { personId: string; name: string; why: string }[] }>;
  guardPhones(companyId: string): Promise<GuardPhoneList>;
  revokeGuardPhone(phoneId: string, reason: string): Promise<unknown>;
  cmsGuardPhones(): Promise<GuardPhoneBoard>;
  /** Offboarding: HR, the HR Director or the CEO closes a Prima account from today or a later day. */
  closeAccess(
    userId: string,
    input: { from: string | null; reason: string },
  ): Promise<{ userId: string; from: string; grantsEnded: number }>;
  pdpaBoard(): Promise<PdpaBoard>;
  openPdpaCase(input: PdpaCaseInput): Promise<unknown>;
  pdpaStep(caseId: string, step: PdpaStepName, note: string, proof: ProofInput[]): Promise<unknown>;
  pdpaDocs(caseId: string): Promise<EvidenceDoc[]>;
  pdpaRegisterBoard(): Promise<PdpaRegisterBoard>;
  setPdpaSettings(input: { enabled?: boolean; keepYears?: number }, reason: string): Promise<unknown>;
  savePdpaRegisterItem(id: string | null, input: PdpaRegisterInput): Promise<unknown>;
  pdpaRegisterStep(id: string, step: 'review' | 'retire', note: string): Promise<unknown>;
  recordPdpaConsent(input: PdpaConsentInput, proof: ProofInput[]): Promise<unknown>;
  withdrawPdpaConsent(id: string, on: string, note: string): Promise<unknown>;
  pdpaBreachDetails(caseId: string, input: { dataKinds: string; cause: string; remedy: string }): Promise<unknown>;
  memos(): Promise<Memos>;
  publishMemo(
    audience: 'STAFF' | 'FIELD' | 'TEAM',
    title: string,
    body: string,
    states: string[],
    opts?: { readBy?: string | null; replaces?: string | null },
  ): Promise<unknown>;
  readMemo(memoId: string): Promise<unknown>;
  memoReach(audience: 'STAFF' | 'FIELD' | 'TEAM', states: string[]): Promise<{ count: number }>;
  withdrawMemo(memoId: string, reason: string): Promise<unknown>;
  remindMemo(memoId: string): Promise<unknown>;
  fwmDocs(ref: string): Promise<EvidenceDoc[]>;
  fwCostBoard(): Promise<FwCostBoard>;
  fwStatBoard(): Promise<FwStatBoard>;
  fwStatAct(action: 'draft' | 'issue' | 'repaid' | 'received' | 'cancel', body: Record<string, unknown>): Promise<unknown>;
  fwCostDocs(ref: string): Promise<EvidenceDoc[]>;
  recordFwPlacement(personId: string, input: FwPlacementInput, proof: ProofInput[]): Promise<unknown>;
  endFwPlacement(id: string, input: { to: string; note: string }): Promise<unknown>;
  setFwCostRate(input: FwCostRateInput): Promise<unknown>;
  addFwCostLegalNote(input: { note: string }): Promise<unknown>;
  draftFwCostMonth(month: string): Promise<unknown>;
  decideFwCostCharges(input: FwCostDecideInput): Promise<unknown>;
  bookFwCostCharge(id: string, input: FwCostBookInput, proof: ProofInput[]): Promise<unknown>;
  personDocs(personId: string): Promise<EvidenceDoc[]>;
  uploadHiringDoc(personId: string, kind: HiringDocKind, proof: ProofInput[]): Promise<unknown>;
  decideAgeException(personId: string, input: { action: 'give' | 'end'; until?: string; reason: string }): Promise<unknown>;
  updateHospitalClaim(leaveId: string, input: HospitalClaimInput, proof: ProofInput[]): Promise<unknown>;
  submitFwRenewal(personId: string, paper: FwPaper, input: FwRenewalInput, proof: ProofInput[]): Promise<unknown>;
  createFwmTask(personId: string, input: FwmTaskInput): Promise<unknown>;
  recordFwPaper(personId: string, paper: FwPaper, input: FwPaperInput, proof: ProofInput[]): Promise<unknown>;
  ackFwPaper(credentialId: string, note: string): Promise<unknown>;
  addFwWorkerFromJa(jaRecordId: string, input: FwAddFromJaInput): Promise<unknown>;
  /** P90: FWM adds a foreign worker by hand. */
  addFwWorker(input: FwWorkerInput): Promise<unknown>;
  doneFwmTask(id: string, note: string, proof: ProofInput[]): Promise<unknown>;
  reviewFwmTask(id: string, accept: boolean, note: string): Promise<unknown>;
  fwmWelfare(): Promise<FwmWelfare>;
  recordFwCheck(personId: string, input: FwCheckInput, proof: ProofInput[]): Promise<unknown>;
  closeFwCheck(id: string, input: FwCheckCloseInput, proof: ProofInput[]): Promise<unknown>;
  fwmRecruitment(): Promise<FwmRecruitment>;
  openFwRecruitFile(input: FwRecruitOpenInput): Promise<unknown>;
  setFwRecruitTravel(id: string, input: FwRecruitTravelInput): Promise<unknown>;
  recordFwRecruitStep(id: string, step: FwRecruitStep, input: FwRecruitStepInput, proof: ProofInput[]): Promise<unknown>;
  clearFwRecruitFile(id: string, input: { note?: string }): Promise<unknown>;
  recordFwRecruitArrival(id: string, input: FwRecruitArrivalInput): Promise<unknown>;
  stopFwRecruitFile(id: string, input: { reason: string }): Promise<unknown>;
  recordMcClinicCheck(id: string, input: McClinicCheckInput): Promise<unknown>;
  decideLeave(id: string, approve: boolean, note: string): Promise<unknown>;
  setMandatoryLeave(year: string, days: number, staff: { userId: string; post: string }[], reason: string): Promise<unknown>;
  closeLostItem(id: string, action: string, to: string, note: string, proof: unknown[]): Promise<unknown>;
  logLostItem(
    companyId: string,
    input: { siteId: string | null; what: string; where: string; foundOn: string; foundBy: string; keptAt: string },
    proof: unknown[],
  ): Promise<unknown>;
  keyStep(id: string, action: string, to: string, note: string): Promise<unknown>;
  addKey(companyId: string, siteId: string | null, label: string, copies: number): Promise<unknown>;
  endActing(id: string, note: string): Promise<unknown>;
  nameActing(actingId: string, from: string, to: string, reason: string): Promise<unknown>;
  linkHiredApplicant(id: string, staffNo: string, startOn: string): Promise<unknown>;
  reopenClientComplaint(accountId: string, complaintId: string, via: string, reason: string): Promise<unknown>;
  withdrawExpense(id: string, reason: string): Promise<unknown>;
  expenseToProcurement(id: string): Promise<{ ref: string | null; headCheck?: boolean }>;
  callOffTrip(id: string, reason: string): Promise<unknown>;
  payReviewAct(
    companyId: string,
    year: string,
    action: 'open' | 'line' | 'submit' | 'approve' | 'return' | 'consent' | 'apply',
    body: Record<string, unknown>,
  ): Promise<unknown>;
  companyStatusAct(
    companyId: string,
    action: 'set' | 'tick' | 'close',
    body: { status?: string; reason?: string; tick?: string; ref?: string },
  ): Promise<unknown>;
  cancelArmedJob(id: string, reason: string): Promise<unknown>;
  caseClientClaim(
    id: string,
    action: 'record' | 'agree' | 'dispute' | 'drop' | 'settle' | 'recover',
    body: Record<string, unknown>,
  ): Promise<unknown>;
  caseInsurance(
    id: string,
    body: { action: 'claim' | 'no_claim'; policyId?: string; amountClaimed?: number; note?: string },
  ): Promise<unknown>;
  confirmContractPrice(id: string, note: string): Promise<unknown>;
  withdrawFlex(id: string, note: string): Promise<unknown>;
  changeStaffClaim(id: string, action: 'return' | 'withdraw', note: string): Promise<unknown>;
  staffPayFixAct(
    runId: string,
    action: 'arrears' | 'repay' | 'approve' | 'refuse' | 'paid',
    body: { fixId?: string; personId?: string; amount?: number; reason?: string; note?: string; bankRef?: string; paidOn?: string },
  ): Promise<unknown>;
  changeLeave(id: string, action: 'withdrawn' | 'cancelled' | 'cut_short', note: string, lastDay?: string | null): Promise<unknown>;
  setPatrolInterval(
    siteId: string,
    input: { minutes: number | null; note: string },
  ): Promise<{ siteId: string; intervalMin: number; clientSet: boolean }>;
  setSiteServices(siteId: string, input: { services: SiteService[]; note: string }): Promise<{ siteId: string; services: SiteService[] }>;
  roster(siteId: string, from: IsoDate, days: number): Promise<Roster>;
  candidates(shiftId: string, q?: string): Promise<Candidates>;
  assign(shiftId: string, personId: string | null): Promise<{ warnings: { message: string }[] }>;
  publish(siteId: string, from: IsoDate, to: IsoDate): Promise<{ published: number; unfilled: number }>;
  /** P78: add unfilled draft shifts for a post (a new site or post, or extra guards). */
  addShifts(siteId: string, input: Parameters<PrimaService['addShifts']>[2]): Promise<{ added: number; from: IsoDate; to: IsoDate }>;
  attendance(companyId: string, date: IsoDate): Promise<AttendanceDay>;
  lockAttendance(companyId: string, date: IsoDate): Promise<{ locked: number }>;
  attendanceAlerts(companyId: string): Promise<AttendanceAlerts>;
  disciplineHistory(companyId: string, personId: string): Promise<DisciplineHistory>;
  followUpAttendance(input: FollowUpInput): Promise<{ replacement: { id: string } | null; warnings: { message: string }[] }>;
  clockIn(input: {
    staffNo: string;
    face: FaceCapture | null;
    lat: number | null;
    lng: number | null;
    tag?: CheckpointTagRead | null;
  }): Promise<ClockInResult>;
  clockOut(input: { staffNo: string; face: FaceCapture | null; tag?: CheckpointTagRead | null }): Promise<ClockOutResult>;
  scan(input: { staffNo: string; pin: string } & CheckpointTagRead): Promise<ScanResult>;
  saveCheckpoint(
    siteId: string,
    input: {
      id?: string | null;
      name?: string;
      tagCode?: string;
      tagKind?: string;
      clockPoint?: boolean;
      lat?: number | null;
      lng?: number | null;
      radiusM?: number | null;
      retireReason?: string | null;
    },
  ): Promise<unknown>;
  cases(filter?: { companyId?: string; status?: 'active' | 'all'; waiting?: 'me' }): Promise<CaseList>;
  caseDetail(caseId: string): Promise<CaseDetail>;
  raiseCase(input: RaiseCaseInput): Promise<Case>;
  addCasePhoto(caseId: string, input: PhotoInput): Promise<unknown>;
  siteVisits(siteId: string): Promise<SiteVisits>;
  startSiteVisit(
    siteId: string,
    input: { lat: number | null; lng: number | null; accuracyM: number | null; purpose: string },
  ): Promise<unknown>;
  addVisitPhoto(visitId: string, input: PhotoInput): Promise<unknown>;
  closeSiteVisit(visitId: string, findings: string): Promise<unknown>;
  /** Offline site survey: what the phone keeps for no signal, the list, one survey, and the steps of sending it. */
  siteSurveySetup(): Promise<SiteSurveySetup>;
  siteSurveyBoard(): Promise<SiteSurveyBoard>;
  siteSurveyDetail(id: string): Promise<SiteSurveyDetail>;
  siteSurveyReceive(body: Record<string, unknown>): Promise<SiteSurveyReceipt>;
  siteSurveyPhoto(id: string, n: number, image: string): Promise<SiteSurveyReceipt>;
  siteSurveyReview(id: string, outcome: 'accepted' | 'returned', reason: string): Promise<unknown>;
  updateCase(caseId: string, action: CaseAction, note?: string, proof?: ProofInput[]): Promise<Case>;
  signOffCase(caseId: string, outcome: SignOffOutcome, note: string, proof?: ProofInput[]): Promise<Case>;
  compliance(): Promise<Compliance>;
  commercial(companyId: string): Promise<Commercial>;
  createQuotation(companyId: string, input: NewQuotation): Promise<Quotation>;
  /** P78: enter a new tender for the company. */
  addTender(companyId: string, input: NewTender): Promise<Tender>;
  quotationAction(quotationId: string, action: QuotationAction, note?: string): Promise<Quotation>;
  correctQuotation(
    quotationId: string,
    input: { guards: number; hoursPerDay: 8 | 12; ratePerGuard: number; validUntil: string; reason: string },
  ): Promise<Quotation>;
  updateTender(tenderId: string, status: TenderStatus): Promise<Tender>;
  tenderProtocol(): Promise<TenderProtocolView>;
  setTenderProtocol(input: TenderProtocolInput): Promise<unknown>;
  doTenderStep(
    tenderId: string,
    stepId: string,
    note: string,
    proof: ProofInput[],
    opts?: { status?: 'done' | 'na'; ref?: string; paperIds?: string[] },
  ): Promise<unknown>;
  doTenderSteps(tenderId: string, stepIds: string[], note: string): Promise<unknown>;
  confirmTenderNa(tenderId: string, stepId: string, accept: boolean, note: string): Promise<unknown>;
  undoTenderStep(tenderId: string, stepId: string): Promise<unknown>;
  planTenderStep(tenderId: string, stepId: string, pic: string, due: string | null): Promise<unknown>;
  decideTender(tenderId: string, choice: TenderDecisionChoice, reason: string): Promise<unknown>;
  setTenderRecord(tenderId: string, record: TenderRecord, leadOnly?: boolean): Promise<unknown>;
  addTenderQuery(tenderId: string, text: string, ref: string): Promise<unknown>;
  setTenderQuery(tenderId: string, queryId: string, status: TenderQuery['status'], answer: string): Promise<unknown>;
  addTenderPapers(tenderId: string, kind: TenderPaperKind, proof: ProofInput[]): Promise<unknown>;
  draftTenderChecklist(tenderId: string): Promise<unknown>;
  setTenderBidFiles(tenderId: string, files: { id?: string; part: TenderBidPart; required: string }[]): Promise<unknown>;
  uploadTenderBidFile(tenderId: string, fileId: string, proof: ProofInput[]): Promise<unknown>;
  confirmTenderBidFile(tenderId: string, fileId: string): Promise<unknown>;
  tenderBotRead(tenderId: string): Promise<{ id: string; ok: true; filled: string[]; warnings: string[]; finds: number }>;
  addTenderKkmChecklist(tenderId: string): Promise<{ id: string; ok: true }>;
  setTenderKkm(
    tenderId: string,
    input: { answers?: KkmAnswers; ourMonthly?: number | null; variancePct?: number | null },
  ): Promise<{ id: string; ok: true }>;
  tenderBotFile(
    tenderId: string,
    fileId: string,
    source: { paperId?: string; paperIds?: string[]; kind?: 'EXPERIENCE' | 'GUARDS' | 'OPERATION_PLAN' },
  ): Promise<unknown>;
  tenderBidPack(tenderId: string): Promise<{ name: string; data: string; files: number; missing: string[] }>;
  reviewTenderChecklist(tenderId: string, input: Parameters<PrimaService['reviewTenderChecklist']>[2]): Promise<unknown>;
  verifyTender(tenderId: string, approve: boolean, note: string): Promise<unknown>;
  submitTender(tenderId: string, note: string, proof: ProofInput[], slip?: { receipt?: string; lodgedAt?: string }): Promise<unknown>;
  tenderBoard(): Promise<TenderBoard>;
  marketingBoard(): Promise<MarketingBoard>;
  startMarketingDesk(from: string, note: string): Promise<unknown>;
  setNoEntryReason(companyId: string, reason: string): Promise<unknown>;
  companyPapers(companyId: string): Promise<CompanyPapers>;
  addCompanyPaper(
    companyId: string,
    input: { kind: string; title?: string; period?: string; issuedOn?: string; expiresOn?: string; note?: string },
    proof: ProofInput[],
  ): Promise<unknown>;
  recordTenderHours(tenderId: string, hours: number, note: string): Promise<unknown>;
  sendTenderToIt(tenderId: string, kind: 'tender' | 'quotation', codes: string[], items: string[]): Promise<unknown>;
  answerTenderAiFlag(tenderId: string, flagId: string, status: 'FIXED' | 'NOT_NEEDED', note: string): Promise<unknown>;
  startProposal(input: {
    companyId: string;
    client: string;
    title: string;
    scope: string;
    contact: string;
    sendBy: string;
    guards: number;
    sites: number;
  }): Promise<unknown>;
  nameTenderAttendee(tenderId: string, kind: TenderAttendanceKind, attendee: string, mofNamed: boolean): Promise<unknown>;
  recordTenderAttendance(
    tenderId: string,
    kind: TenderAttendanceKind,
    attended: boolean,
    note: string,
    proof: ProofInput[],
  ): Promise<unknown>;
  tenderCounter(): Promise<TenderCounter>;
  tenderOpportunities(): Promise<TenderOpportunities>;
  recordTenderOpportunity(input: OpportunityInput): Promise<unknown>;
  enterTenderOpportunity(id: string, companyIds: string[], note: string): Promise<unknown>;
  addOpportunityPapers(id: string, kind: TenderPaperKind, proof: ProofInput[]): Promise<unknown>;
  reviewOpportunityChecklist(id: string, input: OpportunityChecklistReview): Promise<unknown>;
  setOpportunityFacts(id: string, facts: Record<string, unknown>): Promise<unknown>;
  shareOpportunityBrief(id: string, note: string): Promise<unknown>;
  passTenderOpportunity(id: string, companyId: string, reason: string): Promise<unknown>;
  tenderSources(): Promise<TenderSources>;
  tenderPortalLogins(tenderId: string): Promise<R<'tenderPortalLogins'>>;
  directorOfficeCounter(): Promise<DirectorOfficeCounter>;
  addTenderSource(input: { buyer: string; urls: string[]; note: string }): Promise<unknown>;
  loadTenderSourceStarter(): Promise<unknown>;
  updateTenderSource(id: string, input: { urls?: string[]; note?: string; active?: boolean }): Promise<unknown>;
  recordTenderSourceCheck(id: string, input: SourceCheckInput): Promise<unknown>;
  setTenderSourceWatch(id: string, input: { allowed: boolean; note?: string }): Promise<unknown>;
  answerTenderWatchFind(id: string, key: string, input: WatchFindAnswer): Promise<unknown>;
  tenderGroups(): Promise<TenderGroups>;
  createTenderGroup(sourceTenderId: string, companyIds: string[]): Promise<unknown>;
  reports(): Promise<Reports>;
  meetings(): Promise<Meetings>;
  scheduleMeeting(input: Parameters<PrimaService['scheduleMeeting']>[1]): Promise<unknown>;
  addMinutes(meetingId: string, text: string, attendance?: Parameters<PrimaService['addMinutes']>[3]): Promise<unknown>;
  changeMeeting(meetingId: string, input: Parameters<PrimaService['changeMeeting']>[2]): Promise<unknown>;
  cancelMeeting(meetingId: string, reason: string): Promise<unknown>;
  answerMeeting(meetingId: string, answer: 'yes' | 'no' | 'maybe', note: string): Promise<unknown>;
  checkMeetingSummary(meetingId: string, input: Parameters<PrimaService['checkMeetingSummary']>[2]): Promise<unknown>;
  setMeetingAction(meetingId: string, index: number, done: boolean, note?: string): Promise<unknown>;
  addMeetingAction(meetingId: string, input: MeetingActionInput): Promise<unknown>;
  setMeetingPrep(meetingId: string, input: { index?: number; done?: boolean; add?: string }): Promise<unknown>;
  submitReport(input: Parameters<PrimaService['submitReport']>[1]): Promise<unknown>;
  setReportDefs(defs: ReportDef[], note: string): Promise<unknown>;
  home(companyId?: string): Promise<Home>;
  growth(): Promise<GrowthPanel>;
  growthMargin(): Promise<GrowthMargin>;
  approvalLimits(): Promise<ApprovalLimitsView>;
  staffLeaveVc(): Promise<StaffLeaveVcView>;
  /** B1 (Fauzan, 23 Nov 2026): HR records the Vice Chairman's answer, with how he gave it and the proof. */
  recordLeaveVc(id: string, body: VcRecordBody): Promise<unknown>;
  recordPayVc(id: string, body: VcRecordBody): Promise<unknown>;
  /** D1 (Fauzan, 23 Nov 2026): what the Chief of Staff hands to the Deputy or the HR Administrator. */
  cosCover(): Promise<CosCoverView>;
  setCosCover(body: { item: string; to: string[]; until: string | null; reason: string }): Promise<unknown>;
  setStaffLeaveVc(body: { on: boolean; scope?: 'all' | 'unpaid'; reason: string }): Promise<unknown>;
  cashStandIn(): Promise<CashStandInView>;
  setCashStandIn(body: Record<string, unknown>): Promise<unknown>;
  setApprovalLimits(body: {
    claimsMax: number | null;
    purchasesMax: number | null;
    onlineBuyMax?: number | null;
    comment: string;
  }): Promise<unknown>;
  regionalOps(region?: string): Promise<RegionalOps>;
  govOpsMonitor(month?: string): Promise<GovOpsMonitor>;
  privateOpsMonitor(month?: string): Promise<GovOpsMonitor>;
  managementFees(): Promise<ManagementFees>;
  managementFeeBills(month?: string): Promise<ManagementFeeBills>;
  setManagementFee(
    companyId: string,
    input: {
      chargedBy: string;
      kind: 'percent' | 'fixed' | 'end';
      value?: number;
      agreementRef?: string;
      reason: string;
      from?: string;
      inSiteProfit?: boolean;
    },
  ): Promise<unknown>;
  hrMonitor(): Promise<HrMonitor>;
  insurance(): Promise<Insurance>;
  companyStatuses(): Promise<CompanyStatuses>;
  payReview(companyId: string, year: string): Promise<PayReviewView>;
  recordInsurancePremium(policyId: string, input: { paidOn: string; ref: string }): Promise<unknown>;
  renewInsurancePolicy(policyId: string, input: InsuranceRenewInput): Promise<unknown>;
  cancelInsurancePolicy(policyId: string, input: { on: string; reason: string }): Promise<unknown>;
  armsOverview(): Promise<ArmsOverview>;
  armsControl(): Promise<ArmsControl>;
  assignCmsShift(shiftId: string, staffName: string): Promise<unknown>;
  cms(): Promise<Cms>;
  cmsReadiness(): Promise<CmsReadinessBoard>;
  setCmsReadinessAnswer(siteId: string, key: string, input: CmsAnswerInput): Promise<CmsReadinessResult>;
  saveCmsReadinessDevice(siteId: string, input: CmsDeviceInput): Promise<CmsReadinessResult>;
  removeCmsReadinessDevice(siteId: string, deviceId: string, reason: string): Promise<CmsReadinessResult>;
  reviewCmsReadiness(
    siteId: string,
    input: { decision: 'pass' | 'return'; note: string; fingerprint: string },
  ): Promise<CmsReadinessResult>;
  updateCmsSettings(patch: CmsSettingsPatch): Promise<unknown>;
  /** Watch words (idea 6). */
  watchWords(): Promise<Awaited<ReturnType<PrimaService['watchWordsView']>>>;
  watchWordSeen(key: string): Promise<unknown>;
  muteWatchWord(word: string, mute: boolean): Promise<unknown>;
  setWatchWords(words: string[]): Promise<unknown>;
  cmsOvertime(period: string): Promise<Awaited<ReturnType<PrimaService['cmsOvertime']>>>;
  approveCmsOvertime(body: { period: string; staffId: string; reason: string }): Promise<unknown>;
  planCmsRoster(days: number): Promise<unknown>;
  uploadCmsRoster(input: {
    fileName: string;
    rows: Record<string, string>[];
  }): Promise<{ fileName: string; assigned: number; rejected: { line: number; staff: string; reason: string }[] }>;
  recordCmsHandover(shiftId: string, note: string, agree?: boolean): Promise<unknown>;
  giveCmsHandover(shiftId: string, note: string): Promise<unknown>;
  cmsSeatClockIn(shiftId: string): Promise<unknown>;
  cmsSeatClockOut(shiftId: string, note: string): Promise<unknown>;
  releaseCmsSeat(shiftId: string, reason: string): Promise<unknown>;
  replaceCmsSeat(shiftId: string, staff: string, reason: string): Promise<unknown>;
  logCallback(callId: string, note: string): Promise<unknown>;
  acknowledgeAlarm(id: string): Promise<unknown>;
  cmsDispatches(): Promise<CmsDispatches>;
  cmsVisits(): Promise<CmsVisits>;
  siteRunbook(siteId: string): Promise<SiteRunbookView>;
  siteRunbookAct(siteId: string, input: SiteRunbookInput): Promise<unknown>;
  gateOpening(companyId: string): Promise<GateOpeningView>;
  gateOpeningAct(companyId: string, input: GateOpeningInput): Promise<unknown>;
  cmsGateOpenings(): Promise<CmsGateOpenings>;
  sendDispatch(input: DispatchInput): Promise<unknown>;
  closeDispatch(id: string, outcome: 'real' | 'nothing_found' | 'done', note: string): Promise<unknown>;
  cancelDispatch(id: string, note: string): Promise<unknown>;
  /** Test version only: what the analytics feed would send. */
  simulateDetection?(input: DetectionInput): Promise<unknown>;
  deviceDispatches(): Promise<DeviceDispatches>;
  /** Shift start brief (idea 5): the device's own site, or a site Operations may read. */
  deviceShiftBrief(): Promise<Awaited<ReturnType<PrimaService['shiftBrief']>>>;
  siteShiftBrief(siteId: string): Promise<Awaited<ReturnType<PrimaService['shiftBrief']>>>;
  dispatchSeen(id: string): Promise<unknown>;
  acknowledgeDispatch(id: string, input: { staffNo: string; pin: string }): Promise<unknown>;
  addDispatchPhoto(id: string, input: PhotoInput): Promise<unknown>;
  addDispatchVideo(id: string, input: VideoInput): Promise<unknown>;
  replyDispatch(id: string, reply: string): Promise<unknown>;
  dutyDevice(): Promise<DutyDevice>;
  addPostLog(input: PostLogInput): Promise<unknown>;
  gateIn(input: GateInInput): Promise<R<'gateIn'>>;
  gateOut(id: string, input: Parameters<PrimaService['gateOut']>[2]): Promise<unknown>;
  siteDutyLog(siteId: string, days?: number): Promise<SiteDutyLog>;
  siteTaskBoard(siteId: string): Promise<SiteTaskBoard>;
  /** Sites > site > Prima Home (docs/prima-home/02). */
  primaHomeSite(siteId: string): Promise<PrimaHomeSiteBoard>;
  primaHomeSiteAct(siteId: string, op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Sites > site > Gate records (docs/prima-home/03). */
  gateHomeBoard(siteId: string): Promise<GateHomeBoard>;
  gateKeepSet(siteId: string, input: { keepYears: number; reason: string }): Promise<unknown>;
  gateRefusalSeen(id: string): Promise<unknown>;
  /** The Prima Home gate on the site device (docs/prima-home/04). */
  primaHomeGateSync(queued?: number): Promise<PrimaHomeGateSync>;
  /** Panic, duress, resident reports (docs/prima-home/06). */
  homePanicStep(id: string, step: HomePanicStepName, input: HomePanicStepInput): Promise<unknown>;
  setDuressPin(input: DuressPinInput): Promise<unknown>;
  homePanicBoard(siteId: string): Promise<HomePanicBoard>;
  homePanicCheck(id: string, note: string): Promise<unknown>;
  homeReportReply(caseId: string, input: HomeReportReplyInput): Promise<unknown>;
  /** Figures and the monthly report back to Prima Home (docs/prima-home/07). */
  homeFiguresBoard(siteId: string, q?: { kind?: 'day' | 'month'; from?: string }): Promise<HomeFiguresBoard>;
  homeFiguresSend(siteId: string, input: HomeFiguresInput): Promise<unknown>;
  homeReportSend(id: string, note: string): Promise<unknown>;
  gateDrillRecord(
    siteId: string,
    input: { kind: 'offline_1h' | 'offline_24h' | 'spare_swap'; passed: boolean; note: string },
  ): Promise<unknown>;
  gateWalkinAsk(input: GateWalkinInput): Promise<R<'gateWalkinAsk'>>;
  gateCallRequest(input: { requestId: string; unitLabel: string }): Promise<unknown>;
  gateRefuse(input: GateRefuseInput): Promise<R<'gateRefuse'>>;
  homeParcelAct(op: HomeParcelOp, input: HomeParcelInput): Promise<R<'homeParcelAct'>>;
  homeEstateAct(op: HomeEstateOpName, input: HomeEstateInput): Promise<R<'homeEstateAct'>>;
  homeThanksBoard(siteId: string): Promise<R<'homeThanksBoard'>>;
  homeCmsSummaries(siteId: string): Promise<R<'homeCmsSummaries'>>;
  homeClips(siteId: string): Promise<R<'homeClipsBoard'>>;
  gateInsideCheck(id: string, input: GateInsideCheckInput): Promise<unknown>;
  gateScreensBoard(siteId: string): Promise<GateScreensBoard>;
  gateSettingsSet(siteId: string, input: GateSettingsInput): Promise<unknown>;
  gateDayCheck(siteId: string, input: { date: string; barrierOpenings: number | null; note?: string }): Promise<unknown>;
  gateSpotSample(siteId: string, week?: string): Promise<GateSpotSample>;
  gateSpotCheck(siteId: string, input: Parameters<PrimaService['gateSpotCheck']>[2]): Promise<unknown>;
  saveNeedsReview(siteId: string, input: NeedsReviewInput): Promise<unknown>;
  setSiteTask(siteId: string, input: SiteTaskInput): Promise<unknown>;
  stopSiteTask(id: string, reason: string): Promise<unknown>;
  setGateLog(siteId: string, on: boolean, reason: string): Promise<unknown>;
  doSiteTask(id: string, input: DoSiteTaskInput): Promise<unknown>;
  clientCodeBoard(siteId: string): Promise<ClientCodeBoard>;
  saveClientCode(siteId: string, input: ClientCodeInput): Promise<unknown>;
  stopClientCode(id: string, reason: string): Promise<unknown>;
  setClientReport(id: string, input: { send: boolean; how?: string; reason: string }): Promise<unknown>;
  checkClientRequirement(id: string, input: ClientCheckInput): Promise<unknown>;
  saveClientInspection(id: string, input: ClientInspectionInput): Promise<unknown>;
  fixInspectionLine(id: string, index: number, input: { note: string; proof?: ProofInput[] }): Promise<unknown>;
  selfAuditBoard(companyId: string): Promise<SelfAuditBoard>;
  saveSelfAudit(companyId: string, input: SelfAuditInput): Promise<unknown>;
  fixSelfAuditLine(id: string, key: string, input: { note: string; proof?: ProofInput[] }): Promise<unknown>;
  rbaBoard(companyId?: string | null): Promise<RbaBoard>;
  nameRbaCommittee(input: RbaCommitteeInput): Promise<unknown>;
  rbaTraceBoard(companyId: string): Promise<RbaTraceBoard>;
  runRbaTrace(companyId: string, period: string): Promise<unknown>;
  settleRbaTraceRow(
    reviewId: string,
    personId: string,
    input: { kind: 'explained' | 'corrected' | 'finding'; note: string },
  ): Promise<unknown>;
  workerFiles(companyId: string): Promise<WorkerFilesBoard>;
  ethicsBoard(companyId?: string | null): Promise<EthicsBoard>;
  signEthicsDeclaration(input: EthicsInput): Promise<unknown>;
  reviewEthicsInterests(id: string, input: { action: 'no_conflict' | 'managed'; note: string }): Promise<unknown>;
  closeAlarm(id: string, verdict: 'real' | 'false', note: string): Promise<unknown>;
  requestTrip(input: { date: string; destination: string; purpose: string; forPersonId?: string }): Promise<unknown>;
  decideTrip(id: string, ok: boolean, note: string): Promise<unknown>;
  whistleReview(id: string, agree: boolean, note: string): Promise<unknown>;
  confirmStockLoss(id: string, ok: boolean, note: string, extra?: { cause?: string; photo?: unknown[] }): Promise<unknown>;
  stockCount(itemId: string, counted: number, witness: { staffNo: string; pin: string }): Promise<unknown>;
  amDecideReversal(unitId: string, paymentId: string, approve: boolean, note: string): Promise<unknown>;
  reviewFalseAlarm(id: string, agree: boolean, note: string): Promise<unknown>;
  reviewArmsRequest(id: string, decision: 'pass' | 'return', note: string): Promise<unknown>;
  // Special Ops 4B-4H (draft): one step on an arms request, the trading switch, Transport, Asset Management checks.
  raiseArmsRequest(input: RaiseArmsRequestInput): Promise<unknown>;
  specialOpsLegalFlags(): Promise<SpecialOpsLegalFlags>;
  armsLegalDesk(): Promise<ArmsLegalDesk>;
  armsRequestStep(id: string, action: ArmsRequestAction, reason: string, extra?: ArmsRequestStepExtra): Promise<unknown>;
  armsTrading(): Promise<ArmsTradingState>;
  /** Part R: one door for the arms policy actions (damage, inspection, licences, vaults, buying, jackets, dealer). */
  armsPolicyAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  officeAmAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Part W: one door for the KDN licence renewal 2027 steps. */
  kdnAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Part X: one door for the company and department toolbox meeting steps. */
  toolboxAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  groupMonthAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Monthly reports Prima makes by itself (Fauzan, 23 Nov 2026). */
  autoReportAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  registerAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  clockFilesAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** The online reader for a clocking file's leftover lines or a staff list's leftover numbers; off unless switched on. */
  clockFilesAi(input: Record<string, unknown>): Promise<ClockAiResult>;
  /** FWM check gaps (23 Nov 2026): bulk paper dates, levy, exit files, absconding cases, quotas and caseload. */
  fwGapsAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Integrity checks (recheck, Fauzan 28 Nov 2026): one door; each action checks its own permission. */
  integrityAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Site phones (rule SITE-DEVICE-LINK): board, itBoard, request, decide, showCode, revoke. */
  siteDeviceAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Recheck T12: type the office code for the day after clocking in. */
  staffEnterPlaceCode(code: string): Promise<unknown>;
  /** Part T: one door for the site supplies request steps (KBK, PKK Nepal, PKK Local). */
  siteSuppliesAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  inventoryAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  amRentalAct(op: string, input: Record<string, unknown>): Promise<unknown>;
  setArmsTrading(on: boolean, reason: string): Promise<unknown>;
  transportBoard(): Promise<TransportBoard>;
  amRentCheck(): Promise<AmRentCheck>;
  amBuyRequest(input: AmBuyInput): Promise<unknown>;
  amBuyDecide(id: string, approve: boolean, reason: string, seenEstCost?: number): Promise<unknown>;
  amBuyReceived(id: string, input: { tag: string; cost: number; boughtOn: string }): Promise<unknown>;
  amBuyReprice(id: string, estCost: number, reason: string): Promise<unknown>;
  // WhatsApp rent reminders (off until an owner connects WhatsApp Business).
  amWhatsApp(): Promise<AmWhatsAppBoard>;
  amWhatsAppConsent(unitId: string, on: boolean, how: string): Promise<unknown>;
  amWhatsAppSettle(unitId: string, reminderId: string, outcome: 'went' | 'resend' | 'drop', reason: string): Promise<unknown>;
  amWhatsAppRun(): Promise<{ queued: number; cancelled: number; sent: number; failed: number; sending: boolean }>;
  arms(companyId: string): Promise<ArmsDetail>;
  issueFirearm(input: {
    shiftId: string;
    firearmId: string;
    rounds: number;
    witness: { staffNo: string; pin: string };
    rfidScan?: string | null;
  }): Promise<unknown>;
  returnFirearm(
    movementId: string,
    input: { roundsReturned: number; witness: { staffNo: string; pin: string }; rfidScan?: string | null },
  ): Promise<{ caseRef: string | null }>;
  planArmedJob(input: ArmedJobInput): Promise<unknown>;
  updateArmedJob(id: string, status: ArmedJobStatus, note: string): Promise<unknown>;
  escalateFirearm(movementId: string): Promise<Case>;
  countVault(
    vaultId: string,
    input: { counted: number; witness: { staffNo: string; pin: string } },
  ): Promise<{ expected: number; counted: number; ok: boolean; caseRef: string | null }>;
  // Cleaning planner, site fittings, Inventory site board and guard/officer duty plans (4 Nov 2026).
  // Guard roster engine (Part O, 13-14 Nov 2026).
  guardRosterSites(companyId: string): Promise<{ id: string; code: string; name: string }[]>;
  guardRosterBoard(siteId: string, month: string): Promise<GuardRosterBoard>;
  guardRosterWhatIf(siteId: string, month: string, change: WhatIfChange): Promise<R<'rosterWhatIf'>>;
  myGuardRoster(month: string): Promise<MyGuardRoster>;
  rosterAct(name: RosterActName, args: unknown[]): Promise<unknown>;
  proposeGuardRoster(
    siteId: string,
    month: string,
    input: {
      pattern: '5on2off' | '6on1off' | '4on2off';
      personIds: string[];
      teams?: 'fixed' | 'swap_weekly';
      teamOf?: Record<string, string>;
      restDayOf?: Record<string, number>;
    },
  ): Promise<GuardRosterProposal>;
  cleaningBoard(date?: IsoDate): Promise<CleaningBoard>;
  areaToday(date?: IsoDate): Promise<R<'areaToday'>>;
  cleaningSite(siteId: string, date?: IsoDate): Promise<CleaningSiteView>;
  cleaningProof(siteId: string, docId: string): Promise<CleaningProofView>;
  cleaningSaveSetup(siteId: string, setup: CleaningSetupInput, expectedVersion: number | null): Promise<unknown>;
  cleaningSetMap(siteId: string, input: { name: string; data: string }, expectedVersion: number): Promise<unknown>;
  cleaningPlan(siteId: string, date: IsoDate, absentIds: string[], noRosterReason?: string): Promise<unknown>;
  cleaningPublish(siteId: string, date: IsoDate): Promise<unknown>;
  cleaningRecord(siteId: string, date: IsoDate, input: CleaningRecordInput): Promise<unknown>;
  cleaningDelivery(
    siteId: string,
    input: { date: IsoDate; supplies: StockLineInput[]; equipment: StockLineInput[]; note: string },
  ): Promise<unknown>;
  cleaningReceive(
    siteId: string,
    entryId: string,
    input: { supplies: StockLineInput[]; equipment: StockLineInput[]; note: string; proof: CleaningProofInput },
  ): Promise<unknown>;
  cleaningStockCheck(
    siteId: string,
    input: { date: IsoDate; supplies: StockLineInput[]; equipment: StockLineInput[]; note: string; proof: CleaningProofInput },
  ): Promise<unknown>;
  cleaningClientSlip(siteId: string, input: CleaningSlipInput): Promise<unknown>;
  cleaningMonthly(siteId: string, month: string): Promise<CleaningMonthly>;
  inventorySites(): Promise<InventorySites>;
  siteKit(siteId: string): Promise<SiteKitView>;
  saveSiteKit(siteId: string, items: unknown[], expectedVersion: number | null): Promise<unknown>;
  recordSiteKit(
    siteId: string,
    input: { kind: 'install' | 'check'; date: IsoDate; lines: unknown[]; note: string; proof: CleaningProofInput },
    expectedVersion: number,
  ): Promise<unknown>;
  approveSiteGift(siteId: string, input: { ref: string; qty: number; reason: string }): Promise<unknown>;
  closeOutList(siteId: string): Promise<CloseOutView>;
  recordTakeBack(siteId: string, input: { date: IsoDate; lines: unknown[]; note: string; proof: CleaningProofInput }): Promise<unknown>;
  confirmTakeBackReceipt(siteId: string, recordId: string, input: { lines: unknown[]; note: string }): Promise<unknown>;
  /** Returned kit (3 Dec 2026): usable or not, gift or destroy, the rest back into store stock. */
  sortTakeBack(siteId: string, recordId: string, input: { lines: unknown[]; note: string }): Promise<unknown>;
  settleMissing(
    siteId: string,
    recordId: string,
    itemId: string,
    input: { action: 'explain' | 'recovered' | 'write_off'; note: string; proof?: CleaningProofInput | null },
  ): Promise<unknown>;
  dutyPosts(siteId: string, date: IsoDate): Promise<DutyPostsView>;
  publishDutyPosts(siteId: string, date: IsoDate): Promise<unknown>;
  saveDutyTerms(siteId: string, terms: GuardTermsInput, expectedVersion: number | null): Promise<unknown>;
  dutyOfficers(): Promise<DutyOfficers>;
  dutyRoute(officerId: string, date: IsoDate, hours?: OfficerHoursInput | null): Promise<DutyRouteView>;
  publishDutyRoute(officerId: string, date: IsoDate, expectPublishedAt: string | null, hours?: OfficerHoursInput | null): Promise<unknown>;
  audit(): Promise<AuditLog>;
  /** Demo only: start again from fresh mock data. */
  reset?(): Promise<void>;
  policeHelp(): Promise<PoliceHelpBoard>;
  askPoliceHelp(input: PoliceHelpAsk): Promise<{ ref: string }>;
  assignPoliceHelp(id: string, input: PoliceHelpAssign): Promise<unknown>;
  recordPoliceHelpOutcome(id: string, input: { note: string; followUp?: string; proof: ProofInput[] }): Promise<unknown>;
  answerPoliceHelp(id: string, decision: 'confirm' | 'return', note: string): Promise<unknown>;
  withdrawPoliceHelp(id: string, note: string): Promise<unknown>;
  /** The in-app alert bell: my own alerts (the same as Teams and email), red first. */
  myAlerts(): Promise<MyAlerts>;
  myAlertPrefs(): Promise<R<'myAlertPrefs'>>;
  /** Since you were away (idea 7): asked once per sign-in. */
  sinceAway(): Promise<Awaited<ReturnType<PrimaService['sinceAway']>>>;
  recordNotes(kind: NoteKind, id: string): Promise<R<'recordNotes'>>;
  noteColleagues(kind: NoteKind, id: string): Promise<R<'noteColleagues'>>;
  addRecordNote(kind: NoteKind, id: string, input: { text: string; mentions: string[]; fixes?: string }): Promise<unknown>;
  setMyAlertPrefs(input: { digest: boolean; muted: string[] }): Promise<unknown>;
  registerBoard(): Promise<RegBoard>;
  registerAction(action: string, input: Record<string, unknown>): Promise<unknown>;
  recordLindung(id: string, input: Parameters<PrimaService['recordLindung']>[2]): Promise<unknown>;
  verifyLindung(id: string, answer: Parameters<PrimaService['verifyLindung']>[2], note: string): Promise<unknown>;
  addSocsoDependant(id: string, input: Parameters<PrimaService['addSocsoDependant']>[2]): Promise<unknown>;
  addDependantPaper(id: string, dependantId: string, kind: 'relation' | 'translation', proof: ProofInput[]): Promise<unknown>;
  confirmDependantRoute(id: string, dependantId: string, input: Parameters<PrimaService['confirmDependantRoute']>[3]): Promise<unknown>;
  recordDeathNotice(id: string, who: 'family' | 'embassy' | 'immigration', at: string): Promise<unknown>;
  addDependantPayment(id: string, input: Parameters<PrimaService['addDependantPayment']>[2]): Promise<unknown>;
  confirmDependantReceived(id: string, paymentId: string, input: { on: IsoDate; proof: ProofInput[] }): Promise<unknown>;
  assessDosh(id: string, kind: Parameters<PrimaService['assessDosh']>[2], why: string): Promise<unknown>;
  recordDoshImmediate(id: string, input: Parameters<PrimaService['recordDoshImmediate']>[2]): Promise<unknown>;
  recordDoshForm(id: string, input: Parameters<PrimaService['recordDoshForm']>[2]): Promise<unknown>;
  recordDoshClientTold(id: string, at: string): Promise<unknown>;
  doshRegister(year: number): Promise<DoshRegister>;
  contractProof(id: string): Promise<ContractProof>;
  addMobItem(id: string, input: MobItemInput): Promise<unknown>;
  certifyContractRound(id: string, round: number, note: string): Promise<unknown>;
  renewContract(id: string, input: RenewContractInput): Promise<unknown>;
  linkContractClient(id: string, accountId: string): Promise<unknown>;
  readContractPaper(input: { companyId: string; clientAccountId: string | null; text: string }): Promise<PaperReadingResult>;
  cmsHours(month?: string): Promise<CmsHours>;
  qualityRegister(opts?: { companyId?: string; standard?: QmsStandardCode }): Promise<QmsBoard>;
  qualityIsoPack(opts?: IsoPackQuery): Promise<IsoPack>;
  qualityMatrix(opts?: { companyId?: string }): Promise<CompMatrix>;
  qualityFoundation(): Promise<QmsFoundationBoard>;
  qualityAction(action: string, input: Record<string, unknown>): Promise<unknown>;
  salaryCalcData(): Promise<SalaryCalcData>;
  amExtras(): Promise<AmExtrasBoard>;
  amToday(): Promise<Awaited<ReturnType<PrimaService['assetToday']>>>;
  /** One step in the Asset Management extras; the server checks who may do it and every field. */
  amExtrasAct(area: string, action: string, id: string, body: Record<string, unknown>): Promise<unknown>;
  qualityOps(opts?: { companyId?: string }): Promise<QmsOpsBoard>;
}

/** An error the screen can show as-is, with rule findings when a rule blocked the action. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public findings: { level: 'block' | 'warn'; message: string }[] = [],
  ) {
    super(message);
  }
}

// ---------- Hand-overs between departments and real-data import (connect-departments, 2 Nov 2026) ----------
export type OrgInbox = Awaited<ReturnType<PrimaService['orgLinks']['inbox']>>;
export type OrgMap = Awaited<ReturnType<PrimaService['orgLinks']['map']>> & { rollouts?: { key: string; label: string }[] };
export type OrgImportTemplate = ReturnType<PrimaService['orgImport']['template']>;
export type OrgImportPreview = Awaited<ReturnType<PrimaService['orgImport']['preview']>>;
export type OrgImportLoads = Awaited<ReturnType<PrimaService['orgImport']['loads']>>;
export type GuideCards = ReturnType<PrimaService['guideCards']>;
export type GuideCardItem = GuideCards['cards'][number];
export interface OrgClient {
  guide(): Promise<GuideCards>;
  processes(): Promise<ReturnType<PrimaService['processSheet']>>;
  inbox(offset?: number): Promise<OrgInbox>;
  close(taskId: string, outcome: 'done' | 'not_needed', note: string): Promise<unknown>;
  read(taskId: string): Promise<unknown>;
  map(): Promise<OrgMap>;
  importTemplate(kind: ImportKind): Promise<OrgImportTemplate>;
  importPreview(kind: ImportKind, companyId: string | null, csv: string, opts?: ImportOptions): Promise<OrgImportPreview>;
  importCommit(
    kind: ImportKind,
    companyId: string | null,
    csv: string,
    fingerprint: string,
    opts?: ImportOptions,
  ): Promise<OrgImportReceipt>;
  /** P90: whether the optional AI helper is on here, and its suggestions from column names and value shapes only. */
  importAiState(): Promise<{ on: boolean }>;
  importLoads(): Promise<OrgImportLoads>;
  importOk(id: string, comment: string): Promise<unknown>;
  importAiColumns(
    kind: ImportKind,
    columns: { index: number; header: string; shapes: string[] }[],
  ): Promise<{ matches: { index: number; field: string }[]; source: string }>;
}

export type CmsCommissioning = R<'cmsCommissioning'>;
export type CmsServiceInput = Parameters<PrimaService['setCmsService']>[2];
export type CompanyOffice = R<'companyOffice'>;
export type CompanyOffices = R<'companyOffices'>;
export interface OfficeDeskInput {
  desk: string;
  ownerUserId: string | null;
  backupUserId: string | null;
}
export type FwmWelfare = R<'fwmWelfare'>;
export type FwCostBoard = R<'fwCostBoard'>;
export type FwPlacementInput = Parameters<PrimaService['recordFwPlacement']>[2];
export type FwCostRateInput = Parameters<PrimaService['setFwCostRate']>[1];
export type FwCostDecideInput = Parameters<PrimaService['decideFwCostCharges']>[1];
export type FwCostBookInput = Parameters<PrimaService['bookFwCostCharge']>[2];

/** The client's signed acknowledgement slip for cleaning work, with the comment written on it (Fauzan, 4 Nov 2026). */
export interface CleaningSlipInput {
  signedOn: IsoDate;
  from: IsoDate;
  to: IsoDate;
  areaIds: string[];
  signer: string;
  outcome: 'accepted' | 'not_accepted';
  comment: string;
  action: string;
  slip: { name: string; data: string };
}

/** The client's signed acknowledgement of a month's work, with their comment (Fauzan, 4 Nov 2026). */
export interface ClientWorkAckInput {
  period: string;
  signedOn: IsoDate;
  signer: string;
  outcome: 'satisfied' | 'complaints';
  comment: string;
  action: string;
  proof: ProofInput[];
}

/** A guarded site's contract terms (Fauzan, 4 Nov 2026). */
export interface GuardTermsInput {
  contractRef: string;
  ratePerGuardHour: number | null;
  shifts: { name: string; start: string; end: string; guards: number }[];
  minCheckpoints: number;
  officerVisitDays: number | null;
  dailyReportBy: string | null;
  guardRules?: {
    maxAge: number | null;
    malaysiansOnly: boolean;
    csgWithinMonths: number | null;
    vettingWithinWorkingDays: number | null;
    urineTestWithinDays: number | null;
    maxRelatives: number | null;
  } | null;
}
export type CmsReadinessBoard = R<'cmsReadiness'>;
export type CmsReadinessResult = R<'setCmsReadinessAnswer'>;
export type CmsDeviceInput = Parameters<PrimaService['saveCmsReadinessDevice']>[2];
export type CmsAnswerInput = Parameters<PrimaService['setCmsReadinessAnswer']>[3];
export type FwPaperInput = Parameters<PrimaService['recordFwPaper']>[3];
export type FwAddFromJaInput = Parameters<PrimaService['addFwWorkerFromJa']>[2];
export type FwWorkerInput = Parameters<PrimaService['addFwWorker']>[1];
/** Governance registers (Fauzan, 5 Nov 2026). */
export type RegBoard = Awaited<ReturnType<PrimaService['registers']['board']>>;
export type CmsHours = R<'cmsHours'>;
/** Quality and compliance (Fauzan, 5 Nov 2026). */
export type QmsBoard = Awaited<ReturnType<PrimaService['quality']['register']>>;
export type IsoPackQuery = { companyId?: string; standard?: QmsStandardCode; from?: string; to?: string };
export type CompMatrix = Awaited<ReturnType<PrimaService['quality']['matrix']>>;
export type QmsFoundationBoard = Awaited<ReturnType<PrimaService['quality']['foundation']>>;
export type SalaryCalcData = R<'salaryCalcData'>;
export type FwStatBoard = R<'fwStatBoard'>;
export type FwStatDraftRow = Awaited<ReturnType<PrimaService['fwStatDraft']>>[number];
/** Asset Management extras (Fauzan, 5 Nov 2026): contractors, letting, meters, resorts, harvest, planned maintenance. */
export type AmExtrasBoard = Awaited<ReturnType<PrimaService['amExtras']['board']>>;
export type QmsOpsBoard = Awaited<ReturnType<PrimaService['qualityOps']['board']>>;
export type FwmRecruitment = R<'fwmRecruitment'>;
export type CosCoverView = R<'cosCoverView'>;
export interface VcRecordBody {
  consent: boolean;
  how: 'app' | 'call' | 'meeting' | 'letter';
  givenOn: string;
  note: string;
  proof: import('@prima/core').ProofInput[];
}
export interface StaffLeaveVcView {
  on: boolean;
  /** Audit fix H3: 'unpaid' sends only unpaid leave to the Vice Chairman. */
  scope?: 'all' | 'unpaid';
  canSet: boolean;
  history: { on: boolean; reason: string; by: string; byId: string; at: string }[];
}

/** Train my team actions (Fauzan, 28 Nov 2026). */
export type TrainingAction = 'step' | 'track-start' | 'track-sign' | 'handover' | 'handover-answer';

/** How a leave decider checked an MC with the clinic (rule LEAVE-MC-CHECK). */
export interface McClinicCheckInput {
  how: 'phone' | 'email' | 'portal' | 'visit';
  contact: string;
  result: 'confirmed' | 'not_confirmed';
  note?: string;
}

/** What the clocking files online reader did: off, over the month's cap, failed, nothing to do, or used. */
export type ClockAiResult = { online: 'off' | 'limit' | 'failed' | 'not-needed' | 'used'; linesRead: number; suggested: number };

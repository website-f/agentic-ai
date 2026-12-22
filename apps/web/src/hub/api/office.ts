/**
 * P139 (owner, 27 Nov 2026: "no web view: the same screens, Prima's own"): a small typed client for the Agentic
 * Office's own API, which runs on the same site as Prima. Members and organization (views/office/*) call it directly:
 * the office's session cookie goes with each call, and changes send back its CSRF token (the agentic_csrf cookie) as
 * the x-csrf-token header with a JSON body ({} when there is nothing to send, DELETE too). The office checks every
 * permission again; the screens only hide what the office would refuse.
 *
 * Shapes follow the office: apps/api/agentic/api/schemas.py and routers/{org,members,role_access,prima_master,
 * role_preview,signin_mail,account}.py (and the office's own screens in apps/web/src/lib/types.ts).
 */
import { savedLang } from '../i18n';

// ---------- Shapes ----------

export type OfficeRole =
  'owner' | 'admin' | 'it_support' | 'branch_manager' | 'hod' | 'group_hod' | 'unit_hod' | 'supervisor' | 'staff' | 'operator' | 'approver' | 'viewer' | 'management' | 'hr';

export interface OfficeScope {
  kind: 'all' | 'branch' | 'department' | 'own';
  label: string;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  branches?: { id: string; name: string }[];
}

/** GET /api/auth/me: who is signed in to the office, their role, permissions and the roles they may give. */
export interface OfficeMe {
  user: { id: string; email: string; name: string };
  role: OfficeRole;
  permissions: string[];
  scope?: OfficeScope | null;
  assignable_roles?: OfficeRole[];
  /** P156: the largest file they may upload, in MB (an older office: absent). */
  upload_limit_mb?: number;
}

/** P156: GET /api/settings/upload-limits (routers/upload_limits.py). */
export interface UploadLimits {
  default_mb: number;
  people: { user_id: string; name: string; email: string; mb: number }[];
  built_in_mb: number;
  min_mb: number;
  max_mb: number;
  can_edit_default: boolean;
  can_edit_people: boolean;
}

export interface OfficeDepartment {
  id: string;
  branch_id: string;
  name: string;
  slug: string;
  position: number;
}

/** An office "branch": a company, with its departments. */
export interface OfficeCompany {
  id: string;
  name: string;
  slug: string;
  color: string;
  isolated: boolean;
  created_at: string;
  departments: OfficeDepartment[];
  industry?: string;
  data_level?: string;
}

export interface OfficeMember {
  user_id: string;
  email: string;
  name: string;
  role: OfficeRole;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  joined_at: string;
  branch_id?: string | null;
  branch_name?: string | null;
  branches?: { id: string; name: string }[];
  department_id?: string | null;
  department_name?: string | null;
  microsoft?: boolean;
  reports_to_user_id?: string | null;
  reports_to_name?: string | null;
  heads_department?: boolean;
  manages?: number;
  job_title?: string | null;
  /** P109: what of the Library they read, and whether they may upload for other companies. */
  library_scope?: 'company' | 'department';
  uploads_for_others?: boolean;
  /** P144: extra Library access given to them (null or missing: none). */
  library_grants?: OfficeLibraryGrants | null;
  /** P99: the office and Prima, or Prima only; their chosen Prima screens (null: all their Prima role allows). */
  access?: OfficeAccessKind;
  prima_modules?: string[] | null;
  /** P106: the Prima department of their own Prima account. */
  prima_department?: PrimaDepartment | null;
  /** P145: the job role (position) they hold in the group structure (api/structure.ts). */
  position_id?: string | null;
  /** P145: a shared or work mailbox, used only on the Microsoft 365 page (they sign in with `email`). */
  work_email?: string | null;
  /** P150: Prima screens added on top of all their Prima role allows, and hidden from them. */
  prima_add?: string[];
  prima_hide?: string[];
  /** P150: office permissions given to them, and taken from them, on top of their office role. */
  permission_grant?: string[];
  permission_revoke?: string[];
  /** P154: which of the Library, Forms and AI reports (Prima screens) they have. */
  docs_screens?: DocsScreen[];
  /** P159: the custom role they follow (null or missing: their office role only). */
  custom_role_id?: string | null;
  custom_role_name?: string | null;
  /** P179p: their Prima post (the post their role follows; null: none yet), and their own Prima account. */
  prima_post?: string | null;
  prima_user_id?: string | null;
}

/** P159: a custom role (routers/custom_roles.py): a base office role, permissions given or taken on top, and the Prima
 * screens it opens (prima_modules not null: only these; null: all the base role's Prima role allows, added and hidden). */
export interface CustomRole {
  id: string;
  name: string;
  description: string;
  base_role: OfficeRole;
  grant: string[];
  revoke: string[];
  prima_modules: string[] | null;
  prima_add: string[];
  prima_hide: string[];
  /** The Library, Forms and AI reports, as the role gives them to someone with the office. */
  docs_screens: DocsScreen[];
  /** What the role may do in this workspace. */
  effective: string[];
  /** How many people follow it. */
  members: number;
  created_at: string;
  updated_at: string;
  /**
   * P179p: the Prima post this role is (a post key; an added post's Prima id "cp-..." (P181c, Fauzan's custom-posts-v1);
   * or "custom:<id>" for an office added post not moved to Prima yet); null: named by hand.
   */
  prima_post?: string | null;
}

/** P179p: GET /api/org/post-roles: every Prima post with its office role, what it opens in Prima and who is in it. */
export type PostGroup = 'leaders' | 'central' | 'operations' | 'company' | 'added';
export interface PostRole {
  key: string;
  label: { en: string; ms: string };
  group: PostGroup;
  unit: string;
  /** A post added on Staff posts: the Prima post whose access it carries, and the post it sits under. */
  works_like: string | null;
  under: string | null;
  role: CustomRole;
  /** The Prima screens the post opens by Prima's own menu rule. */
  views: string[];
  holders: { id: string; name: string }[];
}
export interface PostRoles {
  posts: PostRole[];
  can_edit: boolean;
  grantable: string[];
  bases: Partial<Record<OfficeRole, string[]>>;
  givable: string[];
  /** Office levels a post may have. */
  levels: OfficeRole[];
  /** Screens everyone keeps. */
  always: string[];
  /** The Library, Forms and AI reports: given by the role, not by Prima's menu. */
  docs: DocsScreen[];
}

export interface CustomRoles {
  roles: CustomRole[];
  /** Owners and global admins (IT support too: their changes wait for approval). */
  can_edit: boolean;
  grantable: string[];
  /** What each base role may do in this workspace (an older office: absent). */
  bases?: Partial<Record<OfficeRole, string[]>>;
  /** What the signed-in person may give. */
  givable?: string[];
}

export interface CustomRoleIn {
  name: string;
  description: string;
  base_role: OfficeRole;
  grant: string[];
  revoke: string[];
  prima_modules: string[] | null;
  prima_add: string[];
  prima_hide: string[];
}

export interface CustomRoleSaved {
  role: CustomRole;
  /** How many people follow it (they get the change from their next click). */
  affected: number;
}

export interface CustomRoleDeleted {
  deleted: string;
  moved: number;
  moved_to: string | null;
  moved_to_name: string | null;
  /** "custom": moved to another custom role; "base": they keep their base office role. */
  fallback: 'custom' | 'base';
}

/** P154: the office screens Prima draws: the Library, Forms and AI reports. */
export type DocsScreen = 'library' | 'forms' | 'aireports';

export type OfficeAccessKind = 'agentic' | 'prima_only';

/** P106/P125: the Prima departments a member's own Prima account may be in (the office's own list). */
export const PRIMA_DEPARTMENTS = [
  'operations',
  'finance',
  'procurement',
  'hr',
  'chief_of_staff',
  'it',
  'legal',
  'audit',
  'transport',
  'asset',
  'pdpa',
  'fwm',
  'cms',
] as const;
export type PrimaDepartment = (typeof PRIMA_DEPARTMENTS)[number];

/** P99: GET /api/members/prima-modules: Prima's screens in its own apps and groups. */
export interface PrimaModuleRow {
  id: string;
  title: string;
  blurb: string;
  always: boolean;
}
export interface PrimaCatalog {
  enabled: boolean;
  /** Screens everyone keeps (the home screen and their own things). */
  always: string[];
  /** The screens the signed-in person may give (null: all of Prima). */
  mine: string[] | null;
  apps: { id: string; title: string; blurb: string; groups: { title: string; modules: PrimaModuleRow[] }[] }[];
}

/** P128: what a ticked screen Prima will not open for them still needs (office prima/screen_access.py). */
export interface PrimaNeed {
  id: string;
  title: string;
  kind: 'department' | 'branch_manager' | 'central_staff' | 'job' | 'leadership' | 'none';
  departments: PrimaDepartment[];
  jobs: string[];
}

/** P128: what they really get in Prima, by Prima's own menu rule. */
export interface PrimaEffective {
  role: string;
  role_label: string;
  department: PrimaDepartment | null;
  how: 'chosen' | 'none' | 'refused' | 'top';
  screens: { id: string; title: string }[];
  needs: PrimaNeed[];
  company_access: { id: string; title: string }[];
  suggestion: { department: PrimaDepartment; adds: { id: string; title: string }[]; sensitive: boolean } | null;
}

/** P150: what a screen not opened by their Prima role would need (for the Add picker). */
export interface PrimaScreenNeed {
  kind: PrimaNeed['kind'];
  departments: PrimaDepartment[];
  jobs: string[];
}

/** P150: all their Prima role allows, with screens added on top and screens hidden. */
export interface PrimaCustom {
  /** False: a Prima staff record of their own (its role is set in Prima): screens can only be hidden. */
  known: boolean;
  /** How many screens their Prima role (and department) opens, less the hidden ones. */
  from_role: number | null;
  added: { id: string; title: string; opens: boolean; need: PrimaScreenNeed | null }[];
  hidden: { id: string; title: string }[];
  /** Every screen their role does not open, and what it needs. */
  others: ({ id: string; title: string } & PrimaScreenNeed)[];
}

/** P99/P128: GET /api/members/{id}/prima: their Prima role, where it is set, and what they get there. */
export interface PrimaRoleInfo {
  enabled: boolean;
  role: string | null;
  role_label: string | null;
  where: string;
  record: string | null;
  effective: PrimaEffective | null;
  /** P150: with all their Prima role allows (null with chosen screens). */
  custom?: PrimaCustom | null;
  /** P159: the custom role they follow and the Prima screens it gives. */
  custom_role?: {
    id: string;
    name: string;
    only: { id: string; title: string }[] | null;
    added: { id: string; title: string }[];
    hidden: { id: string; title: string }[];
  } | null;
}

/** P99: PUT /api/members/{id}/prima-access. Leave out what does not change. */
export interface PrimaAccessIn {
  access?: OfficeAccessKind;
  prima_modules?: string[] | null;
  prima_department?: PrimaDepartment | null;
  /** P150: with all their Prima role allows: the whole list of screens added, and hidden. */
  prima_add?: string[];
  prima_hide?: string[];
}

/** P150: GET/PUT /api/members/{id}/permissions: their office role's permissions and their own changes. */
export interface MemberPermissions {
  user_id: string;
  role: OfficeRole;
  owner: boolean;
  from_role: string[];
  grant: string[];
  revoke: string[];
  effective: string[];
  can_edit: boolean;
  locked_reason: string | null;
  /** What the signed-in person may give (owners: everything). */
  givable: string[];
  grantable: string[];
}

/** P170: four more units (Warehouse Inventory, Asset Prisma, Logistic, AP Administrator). */
export type OfficeUnitKey =
  | 'hr'
  | 'audit'
  | 'finance'
  | 'warehouse_inventory'
  | 'asset_prisma'
  | 'logistic'
  | 'ap_administrator'
  // P212: the rest of Prima's central departments.
  | 'operations'
  | 'procurement'
  | 'fwm'
  | 'it'
  | 'chief_of_staff'
  | 'director_office'
  | 'legal'
  | 'pdpa'
  | 'marketing'
  | 'arms_control'
  | 'cms';

/** P144: extra Library access on top of a member's role and place: units ("all" or some), companies ("all" or some
 * ids) and departments (ids). */
export interface OfficeLibraryGrants {
  units: OfficeUnitKey[] | 'all';
  companies: string[] | 'all';
  departments: string[];
}

/** P144: PUT /api/members/{id}/library. Leave out what does not change; grants null: nothing given. */
export interface OfficeLibraryAccessIn {
  library_scope?: 'company' | 'department';
  uploads_for_others?: boolean;
  grants?: OfficeLibraryGrants | null;
  /** P154: switch the Library, Forms and AI reports on or off for them (left out: as they are). */
  screens?: Partial<Record<DocsScreen, boolean>>;
}

/** P143b: a Library unit the signed-in person opens (GET /api/library/units). */
export interface OfficeUnit {
  key: OfficeUnitKey;
  label: string;
  department_id: string;
  department_name: string;
  branch_id: string;
  branch_name: string;
  files: number;
  can_upload: boolean;
  /** P212: every file of the unit, or only their own and the ones shared with them. */
  reads?: 'all' | 'own';
}

export interface MembersPage {
  items: OfficeMember[];
  total: number;
  page: number;
  page_size: number;
}

export interface MemberCreated {
  member: OfficeMember;
  /** Shown once; null when an existing account was added. */
  temp_password: string | null;
}

export interface BulkOut {
  results: { user_id: string; ok: boolean; message?: string | null }[];
  done: number;
  skipped: number;
}

export interface RoleAccessRole {
  role: OfficeRole;
  editable: boolean;
  default: string[];
  effective: string[];
  grant: string[];
  revoke: string[];
}

export interface RoleAccess {
  roles: RoleAccessRole[];
  grantable: string[];
  owner_only: string[];
}

export type RoleChanges = Partial<Record<OfficeRole, { grant: string[]; revoke: string[] }>>;

export interface PrimaMaster {
  on: boolean;
  summary: Record<string, number>;
  held: { user_id: string; name: string; kind: string; from_role: string | null; to_role: string | null; /** P179p: the post whose role comes with it. */ post?: string | null }[];
  can_run: boolean;
  can_apply_held: boolean;
}

export interface UnknownSignin {
  email: string;
  at: string;
}

/** P141: one email of POST /api/prima-master/unknown-signins/add. */
export interface UnknownAddResult {
  email: string;
  ok: boolean;
  user_id?: string | null;
  name?: string | null;
  /** Already a member here: left as they are. */
  skipped?: boolean;
  /** null: no sign-in email was asked for. */
  emailed?: boolean | null;
  message?: string | null;
}

export interface UnknownAddOut {
  results: UnknownAddResult[];
  added: number;
  skipped: number;
  failed: number;
  emailed: number;
}

export interface UnknownAddIn {
  emails: string[];
  /** The name chosen on the screen for an email (else the office makes one from the email). */
  names: Record<string, string>;
  role: OfficeRole;
  branch_id: string | null;
  department_id: string | null;
  send_signin: boolean;
}

export interface RolePreview {
  can_start: boolean;
  previewing: boolean;
  as_role: string | null;
  as_label: string | null;
  roles: { role: string; label: string; needs_branch: boolean; needs_department: boolean }[];
  branches: { id: string; name: string; departments: { id: string; name: string }[] }[];
}

/** A change the office held for an owner or a global admin to approve (IT support's changes): HTTP 202. */
export interface Held {
  held: true;
  summary?: string;
  request_id?: string;
}

// ---------- The call ----------

export class OfficeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

function csrf(): string {
  const m = /(?:^|;\s*)agentic_csrf=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]) : '';
}
/** P153: the office's CSRF token, for calls that are not JSON (uploads). */
export const officeCsrf = csrf;

/**
 * P153: send a multipart form (files) to the office, with upload progress (0..1). Same cookie and CSRF token as
 * officeFetch; the answer is read as JSON and a refusal is an OfficeError with the office's own words.
 */
export function officeUpload<T>(
  path: string,
  form: FormData,
  opts: { method?: 'POST' | 'PUT'; onProgress?: (part: number) => void; signal?: AbortSignal } = {},
): Promise<T> {
  if (shownOnly(opts.method ?? 'POST', path))
    return Promise.reject(new OfficeError('Shown here only: people, posts, roles and companies are changed in Prima.', 403, 'shown_only'));
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method ?? 'POST', path);
    xhr.withCredentials = true;
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader('x-csrf-token', csrf());
    xhr.setRequestHeader('x-lang', savedLang() === 'en' ? 'en' : 'ms');
    if (opts.onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress!(e.loaded / e.total);
    opts.signal?.addEventListener('abort', () => xhr.abort());
    xhr.onerror = () => reject(new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network'));
    xhr.onabort = () => reject(new OfficeError('Upload stopped.', 0, 'aborted'));
    xhr.onload = () => {
      let data: (Record<string, unknown> & { message?: unknown; code?: unknown; detail?: unknown }) | null = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      let message = typeof data?.message === 'string' ? data.message : typeof data?.detail === 'string' ? data.detail : '';
      if (!message && xhr.status === 413) message = 'This file is too big to upload.';
      if (!message && xhr.status === 403) message = 'The office does not allow you to do this.';
      reject(new OfficeError(message || `The office refused (${xhr.status}).`, xhr.status, typeof data?.code === 'string' ? data.code : ''));
    };
    xhr.send(form);
  });
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * P204 (Fitri, 17 Dec 2026: "members and org just a display ... cant edit roles and stuff there, only Prima has power"):
 * in the Agentic hub nothing changes people, posts, roles, companies, departments or the group structure. Those are kept
 * in Prima (the office follows it) and in the office's own Settings pages. Reading them, and everything in the Library,
 * Forms and AI reports, goes on as before.
 */
const PEOPLE_AND_ORG = /^\/api\/(members|branches|departments|org|prima-master|role-preview|prima\/(opens-as|chart-self))(\/|\?|$)/;

export function shownOnly(method: Method, path: string): boolean {
  return method !== 'GET' && PEOPLE_AND_ORG.test(path);
}

export async function officeFetch<T>(method: Method, path: string, body?: unknown): Promise<T> {
  if (shownOnly(method, path))
    throw new OfficeError('Shown here only: people, posts, roles and companies are changed in Prima.', 403, 'shown_only');
  const headers: Record<string, string> = { accept: 'application/json', 'x-lang': savedLang() === 'en' ? 'en' : 'ms' };
  const init: RequestInit = { method, credentials: 'same-origin', headers };
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    headers['x-csrf-token'] = csrf();
    init.body = JSON.stringify(body ?? {});
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as (Record<string, unknown> & { message?: unknown; code?: unknown; detail?: unknown }) | null;
  if (!res.ok) {
    let message = typeof data?.message === 'string' && data.message ? data.message : '';
    // FastAPI's own check of a field (422) says what is wrong in `detail`.
    if (!message && Array.isArray(data?.detail)) {
      const first = data.detail[0] as { msg?: unknown } | undefined;
      if (typeof first?.msg === 'string') message = first.msg;
    }
    if (!message && res.status === 403) message = 'The office does not allow you to do this.';
    if (!message && res.status === 401) message = 'Your sign-in has ended. Refresh the page to sign in again.';
    throw new OfficeError(message || `The office refused (${res.status}).`, res.status, typeof data?.code === 'string' ? data.code : '');
  }
  return data as T;
}

/** The office held the change for approval: the words to show instead of "Saved". */
export function heldText(r: unknown): string | null {
  if (r && typeof r === 'object' && (r as Held).held === true) {
    const s = (r as Held).summary;
    return s ? `Sent to the admins for approval: ${s}` : 'Sent to the admins for approval.';
  }
  return null;
}

/** A success message that says "sent for approval" when the office held the change. */
export const saved = (msg: string) => (r: unknown) => heldText(r) ?? msg;

const id = encodeURIComponent;

// ---------- Calls ----------

export const office = {
  me: () => officeFetch<OfficeMe>('GET', '/api/auth/me'),
  /** P152: who is really looking at Prima's org chart. Owners, admins and the developer open Prima as its CEO record
   * (shared), so the chart marks their own staff record (prima_id) or, when they have none, nobody. */
  chartSelf: () => officeFetch<{ shared: boolean; prima_id: string | null }>('GET', '/api/prima/chart-self'),
  /** P106/P181i: how the developer opens Prima (only they may ask): their own record, or by choice the top record. */
  opensAs: () => officeFetch<{ opens_as: 'top' | 'own'; department: PrimaDepartment | null }>('GET', '/api/prima/opens-as'),
  setOpensAs: (opensAs: 'top' | 'own', department: PrimaDepartment | null) =>
    officeFetch<{ opens_as: 'top' | 'own'; department: PrimaDepartment | null }>('PUT', '/api/prima/opens-as', { opens_as: opensAs, department }),

  // Organization (routers/org.py)
  companies: () => officeFetch<OfficeCompany[]>('GET', '/api/branches'),
  addCompany: (body: { name: string; color: string; isolated: boolean; seed_departments: boolean }) =>
    officeFetch<OfficeCompany | Held>('POST', '/api/branches', { ...body, starter_team: false }),
  updateCompany: (companyId: string, body: { name?: string; color?: string; isolated?: boolean }) =>
    officeFetch<OfficeCompany | Held>('PATCH', `/api/branches/${id(companyId)}`, body),
  deleteCompany: (companyId: string) => officeFetch<void | Held>('DELETE', `/api/branches/${id(companyId)}`, {}),
  addDepartment: (companyId: string, name: string) => officeFetch<OfficeDepartment | Held>('POST', `/api/branches/${id(companyId)}/departments`, { name }),
  renameDepartment: (deptId: string, name: string) => officeFetch<OfficeDepartment | Held>('PATCH', `/api/departments/${id(deptId)}`, { name }),
  deleteDepartment: (deptId: string) => officeFetch<void | Held>('DELETE', `/api/departments/${id(deptId)}`, {}),

  // Members (routers/members.py, signin_mail.py)
  /** Everyone the signed-in person may see (the plain list, no paging). */
  members: () => officeFetch<OfficeMember[]>('GET', '/api/members'),
  /** One page, searched and filtered by the office (Office access). */
  membersPage: (opts: { q?: string; role?: string; pageSize?: 25 | 50 | 100 }) => {
    const p = new URLSearchParams({ page: '1', page_size: String(opts.pageSize ?? 25) });
    if (opts.q?.trim()) p.set('q', opts.q.trim());
    if (opts.role) p.set('role', opts.role);
    return officeFetch<MembersPage>('GET', `/api/members?${p}`);
  },
  addMember: (body: { email: string; name: string; role: OfficeRole; branch_id: string | null; branch_ids: string[]; department_id: string | null }) =>
    officeFetch<MemberCreated | Held>('POST', '/api/members', body),
  updateMember: (userId: string, body: Record<string, unknown>) => officeFetch<OfficeMember | Held>('PATCH', `/api/members/${id(userId)}`, body),
  removeMember: (userId: string) => officeFetch<void | Held>('DELETE', `/api/members/${id(userId)}`, {}),
  removeMembers: (userIds: string[]) => officeFetch<BulkOut | Held>('POST', '/api/members/bulk', { user_ids: userIds, action: 'remove' }),
  emailSignin: (userId: string) => officeFetch<{ ok: boolean; to: string } | Held>('POST', `/api/members/${id(userId)}/email-signin`, {}),
  resetMicrosoft: (userId: string) => officeFetch<OfficeMember | Held>('POST', `/api/members/${id(userId)}/reset-microsoft`, {}),
  /** P144: what of the Library they read, upload for others, and the units and companies given to them. */
  setLibraryAccess: (userId: string, body: OfficeLibraryAccessIn) =>
    officeFetch<OfficeMember | Held>('PUT', `/api/members/${id(userId)}/library`, body),
  /** P120: one member (their own page), with the same rules as the list. */
  member: (userId: string) => officeFetch<OfficeMember>('GET', `/api/members/${id(userId)}`),
  /** P99: Prima's screens to choose from (members.manage). */
  primaModules: () => officeFetch<PrimaCatalog>('GET', '/api/members/prima-modules'),
  /** P128: what they get in Prima; `modules` and `department` explain the form before it is saved. */
  memberPrima: (userId: string, preview?: { modules: string[] | null; department: PrimaDepartment | null; add?: string[]; hide?: string[] }) => {
    const q = new URLSearchParams();
    if (preview) {
      q.set('modules', preview.modules === null ? 'all' : preview.modules.join(','));
      q.set('department', preview.department ?? 'none');
      // P150: the screens added and hidden on the form (with all their Prima role allows).
      if (preview.add) q.set('add', preview.add.join(','));
      if (preview.hide) q.set('hide', preview.hide.join(','));
    }
    const qs = q.toString();
    return officeFetch<PrimaRoleInfo>('GET', `/api/members/${id(userId)}/prima${qs ? `?${qs}` : ''}`);
  },
  /** P99: what one member reaches (the office and Prima, or Prima only), their Prima screens and department. */
  setPrimaAccess: (userId: string, body: PrimaAccessIn) => officeFetch<OfficeMember | Held>('PUT', `/api/members/${id(userId)}/prima-access`, body),
  /** P150: their office role's permissions and their own changes (owners and global admins change them). */
  memberPermissions: (userId: string) => officeFetch<MemberPermissions>('GET', `/api/members/${id(userId)}/permissions`),
  setMemberPermissions: (userId: string, body: { grant: string[]; revoke: string[] }) =>
    officeFetch<MemberPermissions>('PUT', `/api/members/${id(userId)}/permissions`, body),
  /** P143b: the Library units the signed-in person opens (the ones they may give). */
  libraryUnits: () => officeFetch<{ units: OfficeUnit[] }>('GET', '/api/library/units'),

  // Custom roles (routers/custom_roles.py, P159): people who manage members read; owners and global admins change
  customRoles: () => officeFetch<CustomRoles>('GET', '/api/org/custom-roles'),
  /** P179p: every Prima post and its role (a post's role is changed with updateCustomRole, never deleted). */
  postRoles: () => officeFetch<PostRoles>('GET', '/api/org/post-roles'),
  createCustomRole: (body: CustomRoleIn) => officeFetch<CustomRoleSaved | Held>('POST', '/api/org/custom-roles', body),
  updateCustomRole: (roleId: string, body: CustomRoleIn) => officeFetch<CustomRoleSaved | Held>('PUT', `/api/org/custom-roles/${id(roleId)}`, body),
  /** The people who follow it move to `replaceWith` (another custom role), else keep their base office role. */
  deleteCustomRole: (roleId: string, replaceWith?: string | null) =>
    officeFetch<CustomRoleDeleted | Held>('DELETE', `/api/org/custom-roles/${id(roleId)}${replaceWith ? `?replace_with=${id(replaceWith)}` : ''}`, {}),
  /** The custom role one member follows (null: none). Its base role becomes their office role; the place is where they
   * sit when that role works inside a company (left out: where they are). */
  setMemberCustomRole: (
    userId: string,
    body: { custom_role_id: string | null; branch_id?: string | null; branch_ids?: string[]; department_id?: string | null },
  ) => officeFetch<OfficeMember | Held>('POST', `/api/members/${id(userId)}/custom-role`, body),

  // Roles and access (routers/role_access.py: owners only)
  roleAccess: () => officeFetch<RoleAccess>('GET', '/api/org/role-access'),
  saveRoleAccess: (roles: RoleChanges) => officeFetch<RoleAccess>('PUT', '/api/org/role-access', { roles }),

  // Office access (routers/prima_master.py, role_preview.py)
  primaMaster: () => officeFetch<PrimaMaster>('GET', '/api/prima-master'),
  primaRun: () => officeFetch<PrimaMaster>('POST', '/api/prima-master/run', {}),
  primaApplyHeld: () => officeFetch<PrimaMaster>('POST', '/api/prima-master/apply-held', {}),
  unknownSignins: () => officeFetch<UnknownSignin[]>('GET', '/api/prima-master/unknown-signins'),
  /** P141: add them as office members (IT support's add waits for approval). */
  addUnknownSignins: (body: UnknownAddIn) => officeFetch<UnknownAddOut | Held>('POST', '/api/prima-master/unknown-signins/add', body),
  rolePreview: () => officeFetch<RolePreview>('GET', '/api/role-preview'),
  startRolePreview: (body: { role: string; branch_id: string | null; department_id: string | null }) =>
    officeFetch<RolePreview>('POST', '/api/role-preview/start', body),

  // Upload size limits (routers/upload_limits.py, P156)
  uploadLimits: () => officeFetch<UploadLimits>('GET', '/api/settings/upload-limits'),
  /** Owners, global admins and IT support (whose change waits for approval). */
  setUploadDefault: (mb: number) => officeFetch<UploadLimits | Held>('PUT', '/api/settings/upload-limits', { default_mb: mb }),
  /** One person's own limit; null takes them back to the default. */
  setMemberUploadLimit: (userId: string, mb: number | null) =>
    officeFetch<{ user_id: string; mb: number | null; effective_mb: number; default_mb: number } | Held>('PUT', `/api/members/${id(userId)}/upload-limit`, { mb }),

  // The signed-in person's own account (routers/account.py)
  /** P141: their own name, as everyone in the office sees it. */
  setMyName: (name: string) => officeFetch<OfficeMe>('PUT', '/api/account/name', { name }),
};

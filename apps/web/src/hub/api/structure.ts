/**
 * P145 (owner, 27 Nov 2026: "full revamp of the org chart, organization and members: the roles from the two PDFs
 * (Director Office governance, Government operation), every member placed in a role, unknown ones sorted by hand,
 * add a role when it is not listed"). The office keeps the group structure: units (offices, departments, regions)
 * and the positions (job roles) in them, each reporting to another position, and which member holds which position.
 * Prima's org chart and member pages read and change it here (office API on this same site; api/office.ts carries
 * the cookie and CSRF token). The office checks every permission again.
 *
 * Contract (apps/api/agentic/api/routers/org_structure.py):
 *   GET    /api/org/structure                      -> Structure
 *   POST   /api/org/structure/units                {name, name_ms?, parent_id?, kind?, branch_id?, department_id?} -> OrgUnitRow
 *   PATCH  /api/org/structure/units/{id}           any of the above + sort -> OrgUnitRow
 *   DELETE /api/org/structure/units/{id}           (only an empty custom unit) -> 204
 *   POST   /api/org/structure/positions            {title, title_ms?, unit_id, reports_to_id?, default_role?, headcount?, duties?} -> PositionRow
 *   PATCH  /api/org/structure/positions/{id}       any of the above + sort -> PositionRow
 *   DELETE /api/org/structure/positions/{id}       (nobody holds it; ?move_holders=true puts its holders in Unsorted) -> 204
 *   POST   /api/org/structure/seed                 owners: put back the units and positions from the PDFs that are missing
 *   PUT    /api/members/{user_id}/position         {position_id: string | null, set_job_title?: boolean} -> {ok: true}
 *   POST   /api/org/structure/assign               {user_ids: string[], position_id: string | null} -> {done: number, skipped: {user_id, message}[]}
 *
 * P146 (owner, 28 Nov 2026): every office company (branch) and its departments are units too (kind "company" with
 * branch_id; "department" with department_id), made by the office on read when missing. A new role may carry the other
 * names of a role it was picked from (aliases). Each member's reports_to_user_id is in the read (set with PATCH
 * /api/members/{id} {reports_to_user_id}, api/office.ts updateMember). Work groups: people of one unit who work
 * together (a pair or a small team), drawn side by side; lead_user_id is the person they work with. One group per
 * member per unit: a member already in another group of the unit is refused (409 group_member_taken) unless move=true.
 *   POST   /api/org/structure/groups               {unit_id, member_ids, name?, lead_user_id?, move?} -> WorkGroup
 *   PATCH  /api/org/structure/groups/{id}          {name?, lead_user_id?, member_ids?, sort?, move?} -> WorkGroup
 *   DELETE /api/org/structure/groups/{id}          (its people stay where they are) -> 204
 *
 * P150 (owner, 29 Nov 2026: "for companies, make it I can add and delete departments as well ... add/delete company,
 * and all of the things there. Make sure all is fully saved and reflected immediately once altered. And then for the
 * user, we can see our own org chart to see who we are reporting to"):
 *   GET    /api/org/structure/units/{id}/removal  -> RemovalCheck (what goes with it; delete, or hide only and why)
 *   POST   /api/org/structure/units/{id}/remove   {move_to: unit id | null, hide: boolean} -> RemoveResult
 *          (the unit and everything under it; roles to move_to, or removed with their people to Unsorted; the office
 *          department or company goes too. 409 prima_company / prima_department / company_records: hide only.)
 *   PATCH  /api/org/structure/units/{id}          {hidden: false} shows a hidden unit again
 *   GET    /api/org/structure/me                  -> MyPlace (everyone signed in, read-only)
 * Every change made here tells the other open tabs of this browser (BroadcastChannel); they read the structure again.
 */
import { officeFetch } from './office';

export type UnitKind = 'governance' | 'office' | 'department' | 'unit' | 'division' | 'region' | 'company' | 'team';

export interface OrgUnitRow {
  id: string;
  key: string;
  name: string;
  name_ms: string | null;
  parent_id: string | null;
  kind: UnitKind;
  /** The office company (branch) and department this unit stands for, when it is one. */
  branch_id: string | null;
  department_id: string | null;
  sort: number;
  /** Added in the app (not from the PDFs); may be renamed or removed. */
  custom: boolean;
  /** P150: taken off the chart (it could not be deleted); older offices send none. */
  hidden?: boolean;
}

export interface PositionRow {
  id: string;
  key: string;
  title: string;
  title_ms: string | null;
  unit_id: string;
  reports_to_id: string | null;
  level: number;
  /** The office role a person in this position usually has (owner never). */
  default_role: string | null;
  /** Planned number of people (from the PDFs), or null. */
  headcount: number | null;
  duties: string | null;
  aliases: string[];
  sort: number;
  custom: boolean;
}

export interface StructureMember {
  user_id: string;
  name: string;
  email: string;
  work_email: string | null;
  role: string;
  is_active: boolean;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  job_title: string | null;
  position_id: string | null;
  /** Their Prima account (the org chart's person id), when the office linked one. */
  prima_id?: string | null;
  /** P146: the person they report to (any member), or null. */
  reports_to_user_id?: string | null;
}

/** P146: people of one unit who work together (a pair or a small team). */
export interface WorkGroup {
  id: string;
  unit_id: string;
  name: string | null;
  /** The person the group works with (reports to), or null. */
  lead_user_id: string | null;
  member_ids: string[];
  sort: number;
}

export interface Structure {
  units: OrgUnitRow[];
  positions: PositionRow[];
  members: StructureMember[];
  /** P146: work groups (older offices send none). */
  groups?: WorkGroup[];
  /** Whoever may change units, positions and who holds them (org.manage or members.manage). */
  can_edit: boolean;
}

/** P150: what deleting a unit takes with it. */
export interface RemovalCheck {
  unit_id: string;
  can_delete: boolean;
  reason_code: 'prima_company' | 'prima_department' | 'company_records' | 'has_companies' | null;
  reason: string | null;
  units: number;
  roles: number;
  holders: number;
  members: number;
  office: 'company' | 'department' | null;
  hidden: boolean;
}

export interface RemoveResult {
  done: 'deleted' | 'hidden';
  roles_moved: number;
  roles_removed: number;
  people_unsorted: number;
  members_moved: number;
}

/** P150: one person on My place (names, titles and places only). */
export interface PlaceCard {
  user_id: string;
  name: string;
  job_title: string | null;
  position_title: string | null;
  branch_name: string | null;
  department_name: string | null;
  is_active: boolean;
  prima_id?: string | null;
  /** Above me by a reporting line set for the person, or by the roles (my role reports to theirs). */
  via?: 'line' | 'role' | null;
}

export interface MyPlace {
  me: PlaceCard;
  /** My manager first, up to the top. */
  chain: PlaceCard[];
  peers: PlaceCard[];
  reports: PlaceCard[];
  position: PositionRow | null;
  /** My role's unit first, up to the top of the structure. */
  units: { id: string; name: string; name_ms: string | null; kind: UnitKind }[];
}

const id = encodeURIComponent;

// P150: the other open tabs of this browser read the structure again after a change made here.
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('prima-org-structure') : null;
const listeners = new Set<() => void>();
channel?.addEventListener('message', () => listeners.forEach((f) => f()));
/** Tells the other tabs the structure changed (every change below does; call it after an office change too). */
export function structureChanged(): void {
  try {
    channel?.postMessage(Date.now());
  } catch {
    /* a closed channel: the tabs read again on their own */
  }
}
/** Called when another tab changed the structure. Returns a stop function. */
export function onStructureChanged(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
async function changed<T>(p: Promise<T>): Promise<T> {
  const r = await p;
  structureChanged();
  return r;
}

export const structure = {
  get: () => officeFetch<Structure>('GET', '/api/org/structure'),
  addUnit: (body: { name: string; name_ms?: string | null; parent_id?: string | null; kind?: UnitKind; branch_id?: string | null; department_id?: string | null }) =>
    changed(officeFetch<OrgUnitRow>('POST', '/api/org/structure/units', body)),
  updateUnit: (unitId: string, body: Partial<Pick<OrgUnitRow, 'name' | 'name_ms' | 'parent_id' | 'kind' | 'branch_id' | 'department_id' | 'sort' | 'hidden'>>) =>
    changed(officeFetch<OrgUnitRow>('PATCH', `/api/org/structure/units/${id(unitId)}`, body)),
  removeUnit: (unitId: string) => changed(officeFetch<void>('DELETE', `/api/org/structure/units/${id(unitId)}`, {})),
  addPosition: (body: { title: string; title_ms?: string | null; unit_id: string; reports_to_id?: string | null; default_role?: string | null; headcount?: number | null; duties?: string | null; aliases?: string[] }) =>
    changed(officeFetch<PositionRow>('POST', '/api/org/structure/positions', body)),
  updatePosition: (positionId: string, body: Partial<Pick<PositionRow, 'title' | 'title_ms' | 'unit_id' | 'reports_to_id' | 'default_role' | 'headcount' | 'duties' | 'sort'>>) =>
    changed(officeFetch<PositionRow>('PATCH', `/api/org/structure/positions/${id(positionId)}`, body)),
  removePosition: (positionId: string, moveHolders = false) =>
    changed(officeFetch<void>('DELETE', `/api/org/structure/positions/${id(positionId)}${moveHolders ? '?move_holders=true' : ''}`, {})),
  setPosition: (userId: string, positionId: string | null, setJobTitle = true) =>
    changed(officeFetch<{ ok: true }>('PUT', `/api/members/${id(userId)}/position`, { position_id: positionId, set_job_title: setJobTitle })),
  assign: (userIds: string[], positionId: string | null) =>
    changed(officeFetch<{ done: number; skipped: { user_id: string; message: string }[] }>('POST', '/api/org/structure/assign', { user_ids: userIds, position_id: positionId })),
  addGroup: (body: { unit_id: string; member_ids: string[]; name?: string | null; lead_user_id?: string | null; move?: boolean }) => changed(officeFetch<WorkGroup>('POST', '/api/org/structure/groups', body)),
  updateGroup: (groupId: string, body: { name?: string | null; lead_user_id?: string | null; member_ids?: string[]; sort?: number; move?: boolean }) =>
    changed(officeFetch<WorkGroup>('PATCH', `/api/org/structure/groups/${id(groupId)}`, body)),
  removeGroup: (groupId: string) => changed(officeFetch<void>('DELETE', `/api/org/structure/groups/${id(groupId)}`, {})),
  /** P146: who a member reports to (null: nobody). */
  setReportsTo: (userId: string, bossId: string | null) => changed(officeFetch<unknown>('PATCH', `/api/members/${id(userId)}`, { reports_to_user_id: bossId })),
  /** P150: what deleting a unit takes with it, and whether it can only be hidden. */
  removal: (unitId: string) => officeFetch<RemovalCheck>('GET', `/api/org/structure/units/${id(unitId)}/removal`),
  /** P150: delete (or hide) a unit and everything under it, its roles and people moved first. */
  removeSafely: (unitId: string, body: { move_to: string | null; hide: boolean }) =>
    changed(officeFetch<RemoveResult>('POST', `/api/org/structure/units/${id(unitId)}/remove`, body)),
  /** P150: my own place: who I report to up to the top, beside me, under me. */
  me: () => officeFetch<MyPlace>('GET', '/api/org/structure/me'),
  seed: () => changed(officeFetch<{ units: number; positions: number; linked: number }>('POST', '/api/org/structure/seed', {})),
};

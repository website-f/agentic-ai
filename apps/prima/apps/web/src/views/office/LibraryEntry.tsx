/**
 * P170 (Fitri, 2 Dec 2026: "a Library entry section for each user's profile"): which Library units and companies this
 * person reaches, and why: given to them (their Library grants), or theirs through their own role and place. People who
 * may change it (owners, admins, management, HR, or the manager they report to; never for themselves) tick units and
 * companies and save. A Unit HOD's Library is their ticked units only.
 *
 * Reads GET /api/members/{id}/library-entry (routers/library_entry.py) and saves through the existing
 * PUT /api/members/{id}/library (grants and "own department only"), so the office checks every permission again and
 * nobody gives what they do not open themselves. Self-contained: the member page only places it.
 */
import { useState } from 'react';
import { officeFetch, saved, type OfficeLibraryGrants, type OfficeUnitKey } from '../../api/office';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../../ui';

interface EntryUnit {
  key: OfficeUnitKey;
  label: string;
  department_id: string;
  department_name: string;
  branch_id: string;
  branch_name: string;
  given: boolean;
  by_role: boolean;
  can_give: boolean;
}

interface EntryCompany {
  id: string;
  name: string;
  given: boolean;
  by_role: boolean;
  can_give: boolean;
}

interface LibraryEntryData {
  user_id: string;
  name: string;
  role: string;
  role_label: string;
  unit_hod: boolean;
  library_scope: 'company' | 'department';
  uploads_for_others: boolean;
  grants: OfficeLibraryGrants | null;
  all_units: boolean;
  all_companies: boolean;
  units: EntryUnit[];
  companies: EntryCompany[];
  can_edit: boolean;
  can_give_all_companies: boolean;
}

const enc = encodeURIComponent;

export function LibraryEntry({ userId }: { userId: string }) {
  const entry = useLoad(() => officeFetch<LibraryEntryData>('GET', `/api/members/${enc(userId)}/library-entry`), [userId]);
  if (entry.loading && !entry.data) return <Loading what="their Library entry" />;
  if (!entry.data) return <ErrorNotice error={entry.error ?? 'Their Library entry could not be loaded.'} />;
  const d = entry.data;
  // A fresh form whenever what was saved changes (after a save, the office's answer is the new start).
  const key = JSON.stringify([d.grants, d.library_scope, d.all_units, d.all_companies]);
  return <EntryForm key={key} d={d} />;
}

function EntryForm({ d }: { d: LibraryEntryData }) {
  const act = useAction();
  const startUnits = d.units.filter((u) => u.given).map((u) => u.key);
  const startCompanies = d.companies.filter((c) => c.given).map((c) => c.id);
  const [units, setUnits] = useState<Set<OfficeUnitKey>>(new Set(startUnits));
  const [allCompanies, setAllCompanies] = useState(d.all_companies);
  const [companies, setCompanies] = useState<Set<string>>(new Set(startCompanies));
  const [scope, setScope] = useState<'company' | 'department'>(d.library_scope);

  const sameSet = <T,>(a: Set<T>, b: T[]) => a.size === b.length && b.every((x) => a.has(x));
  const unitsChanged = !sameSet(units, startUnits);
  const companiesChanged = allCompanies !== d.all_companies || (!allCompanies && !sameSet(companies, startCompanies));
  const scopeChanged = scope !== d.library_scope;
  const dirty = unitsChanged || companiesChanged || scopeChanged;

  const toggle = <T,>(set: Set<T>, x: T, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(x);
    else next.delete(x);
    return next;
  };

  const save = () => {
    const was = d.grants ?? { units: [], companies: [], departments: [] };
    // Departments given one by one stay as they are (units are kept as unit keys).
    const unitDepts = new Set(d.units.map((u) => u.department_id));
    const grants: OfficeLibraryGrants = {
      units: [...units],
      companies: allCompanies ? 'all' : [...companies],
      departments: was.departments.filter((x) => !unitDepts.has(x)),
    };
    const none = !grants.units.length && grants.companies !== 'all' && !grants.companies.length && !grants.departments.length;
    void act.run(
      () =>
        officeFetch('PUT', `/api/members/${enc(d.user_id)}/library`, {
          ...(unitsChanged || companiesChanged ? { grants: none ? null : grants } : {}),
          ...(scopeChanged ? { library_scope: scope } : {}),
        }),
      saved('Library entry saved.'),
    );
  };

  const reached = [
    ...d.units.filter((u) => units.has(u.key) || (u.by_role && !d.unit_hod)).map((u) => u.label),
    ...(allCompanies ? ['All companies'] : d.companies.filter((c) => companies.has(c.id) || c.by_role).map((c) => c.name)),
  ];

  return (
    <section className="mp-sub" aria-labelledby="lib-entry-h">
      <h3 className="oa-h3" id="lib-entry-h">
        Library entry
      </h3>
      <p className="small muted">The Library units and companies this person opens. A tick gives them a unit or company on top of what their role already opens.</p>
      {d.unit_hod && (
        <p className="notice" data-tone="info">
          As a Unit HOD, their Library is the units ticked here and nothing else: they see and manage those units’ documents only.
        </p>
      )}
      {!d.can_edit && (
        <p className="notice" data-tone="info">
          Owners, admins, management and HR change this, or the manager they report to. Nobody changes their own.
        </p>
      )}

      <fieldset className="field oa-wide" aria-label="Library units">
        <span className="label">Units</span>
        {d.units.length === 0 ? (
          <p className="small muted">This workspace has no Library units yet.</p>
        ) : (
          <ul className="oa-stack" role="list">
            {d.units.map((u) => (
              <li key={u.key}>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={units.has(u.key)}
                    disabled={!u.can_give || act.busy}
                    onChange={(e) => setUnits((s) => toggle(s, u.key, e.target.checked))}
                  />
                  <span>
                    <b>{u.label}</b>{' '}
                    <span className="small muted" data-no-translate>
                      {u.department_name} · {u.branch_name}
                    </span>
                  </span>
                  {u.by_role && !d.unit_hod && <Chip tone="ok">Through their role</Chip>}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset className="field oa-wide" aria-label="Companies">
        <span className="label">Companies</span>
        {d.can_give_all_companies && (
          <label className="row">
            <input type="checkbox" checked={allCompanies} disabled={act.busy} onChange={(e) => setAllCompanies(e.target.checked)} />
            All companies
          </label>
        )}
        {!allCompanies && (
          <ul className="oa-stack" role="list">
            {d.companies.map((c) => (
              <li key={c.id}>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={companies.has(c.id)}
                    disabled={!c.can_give || act.busy}
                    onChange={(e) => setCompanies((s) => toggle(s, c.id, e.target.checked))}
                  />
                  <span data-no-translate>{c.name}</span>
                  {c.by_role && <Chip tone="ok">Through their role</Chip>}
                </label>
              </li>
            ))}
          </ul>
        )}
        <span className="small muted">A company given here: they read its shared files (never restricted ones or anyone’s own files) and add files to it.</span>
      </fieldset>

      {!d.unit_hod && (
        <label className="field">
          <span className="label">Files of their own company</span>
          <select className="select" value={scope} disabled={!d.can_edit || act.busy} onChange={(e) => setScope(e.target.value as 'company' | 'department')}>
            <option value="company">Whole company</option>
            <option value="department">Own department only</option>
          </select>
        </label>
      )}

      <p className="notice">
        <b>They reach</b> <span data-no-translate={reached.length ? true : undefined}>{reached.length ? reached.join(' · ') : 'Their own files only'}</span>
      </p>
      {d.can_edit && (
        <>
          <ErrorNotice error={act.error} />
          <div className="oa-form-actions">
            <button type="button" className="btn btn-primary" disabled={act.busy || !dirty} onClick={save}>
              {act.busy ? 'Saving…' : 'Save Library entry'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

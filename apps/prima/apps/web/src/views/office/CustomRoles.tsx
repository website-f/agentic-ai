/**
 * P159 Custom roles (Fitri, 2 Dec 2026: "add role, custom role in Members and organization, in case in Prima they are
 * attached to that role, and then make it we can change the role, and then as long as [we] add the modules they can
 * [use them]"). On Roles and access: every custom role with how many people follow it; owners and global admins add,
 * change and delete them (IT support's changes wait for approval). A custom role is a base office role, Agentic
 * permissions given or taken on top (the same areas as a member's own permissions), and the Prima screens it opens: all
 * the base role's Prima role allows with screens added and hidden, or only the screens ticked; the Library, Forms and AI
 * reports are switched like on a member's page. Change it and everyone who follows it has the change from their next
 * click. The office checks every rule again (api/routers/custom_roles.py).
 */
import { useMemo, useState } from 'react';
import { PencilSimpleIcon, PlusIcon, TrashIcon, UsersThreeIcon } from '@phosphor-icons/react';
import {
  office,
  saved,
  type CustomRole,
  type CustomRoleIn,
  type CustomRoles,
  type DocsScreen,
  type OfficeRole,
  type PrimaCatalog,
} from '../../api/office';
import { Card, Empty, Search } from '../../kit';
import { SearchSelect } from '../../SearchSelect';
import { Chip, Drawer, ErrorNotice, Loading, useAction, useLoad } from '../../ui';
import { AREAS, SECTIONS, type Area } from './RolesAccess';
import { ConfirmDialog, Field, ROLES, ROLE_INFO, roleLabel, useChange, usePowers } from './shared';
import '../../styles/member-page.css';
import '../../styles/custom-roles.css';

export const DOCS_SCREENS: { id: DocsScreen; label: string; hint: string }[] = [
  { id: 'library', label: 'Library', hint: 'Company files, documents and their AI explorer.' },
  { id: 'forms', label: 'Forms', hint: 'Forms to download and hand in (and to manage, with the Forms permission).' },
  { id: 'aireports', label: 'AI reports', hint: 'Reports the AI writes from the office’s records.' },
];
const DOCS_IDS = new Set<string>(DOCS_SCREENS.map((d) => d.id));

/** The areas a custom role adds and takes away, by name (for its card and a member's page). */
export function customRoleChanges(r: Pick<CustomRole, 'grant' | 'revoke'>): { adds: string[]; takes: string[] } {
  const named = (perms: string[]) => AREAS.filter((a) => a.perms.some((p) => perms.includes(p))).map((a) => a.label);
  return { adds: named(r.grant), takes: named(r.revoke) };
}

/** "Only 4 Prima screens" or "+2 · 1 hidden" for a custom role's Prima screens. */
export function customRoleScreens(r: Pick<CustomRole, 'prima_modules' | 'prima_add' | 'prima_hide'>): string {
  if (r.prima_modules) return `Only ${r.prima_modules.length} Prima screens`;
  const parts = ['All their Prima role allows'];
  if (r.prima_add.length) parts.push(`+${r.prima_add.length} added`);
  if (r.prima_hide.length) parts.push(`${r.prima_hide.length} hidden`);
  return parts.join(' · ');
}

export function CustomRolesSection({ handMadeOnly }: { /** P179p: only the roles named by hand (not Prima's posts); nothing when there are none. */ handMadeOnly?: boolean } = {}) {
  const p = usePowers();
  const q = useLoad(() => office.customRoles(), []);
  const [editing, setEditing] = useState<CustomRole | 'new' | null>(null);
  const [deleting, setDeleting] = useState<CustomRole | null>(null);
  const raw = q.data;
  const data = useMemo(() => (raw && handMadeOnly ? { ...raw, roles: raw.roles.filter((r) => !r.prima_post) } : raw), [raw, handMadeOnly]);
  const canEdit = !!data?.can_edit;
  if (handMadeOnly && (!data || !data.roles.length)) return null;
  return (
    <Card
      title="Custom roles"
      sub="Roles of your own, such as Asset Executive or Site Clerk: an office role with permissions added or taken away and the Prima screens it opens. Change a role and everyone in it follows from their next click."
      actions={
        canEdit ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
            <PlusIcon size={15} aria-hidden="true" /> New role
          </button>
        ) : undefined
      }
    >
      {q.error ? (
        <div className="oa-stack">
          <ErrorNotice error={q.error} />
          <div>
            <button className="btn" onClick={q.reload}>
              Try again
            </button>
          </div>
        </div>
      ) : !data ? (
        <Loading what="custom roles" />
      ) : !data.roles.length ? (
        <Empty
          title="No custom roles yet."
          action={
            canEdit ? (
              <button type="button" className="btn" onClick={() => setEditing('new')}>
                <PlusIcon size={15} aria-hidden="true" /> New role
              </button>
            ) : undefined
          }
        >
          {canEdit ? 'Add one, then pick it for people on their page (Agentic access).' : 'Owners and global admins add them.'}
        </Empty>
      ) : (
        <ul className="cr-list">
          {data.roles.map((r) => {
            const ch = customRoleChanges(r);
            return (
              <li key={r.id} className="cr-row">
                <div className="cr-main">
                  <b data-no-translate>{r.name}</b>
                  {r.description && (
                    <small className="muted" data-no-translate>
                      {r.description}
                    </small>
                  )}
                  <span className="cr-facts small">
                    <Chip tone="info">{`Based on ${roleLabel(r.base_role)}`}</Chip>
                    <span className="cr-count">
                      <UsersThreeIcon size={14} aria-hidden="true" /> {r.members === 1 ? '1 person' : `${r.members} people`}
                    </span>
                  </span>
                  {(ch.adds.length > 0 || ch.takes.length > 0) && (
                    <span className="small">
                      {ch.adds.length > 0 && <span className="cr-on">{`Adds: ${ch.adds.join(', ')}`}</span>}
                      {ch.adds.length > 0 && ch.takes.length > 0 && ' · '}
                      {ch.takes.length > 0 && <span className="cr-off">{`Takes away: ${ch.takes.join(', ')}`}</span>}
                    </span>
                  )}
                  <span className="small muted">{customRoleScreens(r)}</span>
                </div>
                {canEdit && (
                  <div className="cr-actions">
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>
                      <PencilSimpleIcon size={15} aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setDeleting(r)} aria-label={`Delete ${r.name}`}>
                      <TrashIcon size={15} aria-hidden="true" /> Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!canEdit && data && p.members && <p className="small muted">Only owners and global admins add or change custom roles. You can put people in them on their page.</p>}
      {editing && data && <RoleEditor data={data} role={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {deleting && data && <DeleteRole role={deleting} others={data.roles.filter((r) => r.id !== deleting.id)} onClose={() => setDeleting(null)} />}
    </Card>
  );
}

// ---------- The editor ----------

type ScreenMode = 'all' | 'only';
type Pick3 = 'default' | 'add' | 'hide';

const isOn = (perms: Set<string>, a: Area) => a.perms.every((x) => perms.has(x));
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

function RoleEditor({ data, role, onClose }: { data: CustomRoles; role: CustomRole | null; onClose: () => void }) {
  const p = usePowers();
  const act = useAction();
  const catalog = useLoad(() => office.primaModules(), []);
  const bases = ROLES.filter((r) => r !== 'owner' && (p.owner || p.me.assignable_roles?.includes(r)));
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [base, setBase] = useState<OfficeRole>(role?.base_role ?? 'staff');
  const [grant, setGrant] = useState<string[]>(role?.grant ?? []);
  const [revoke, setRevoke] = useState<string[]>(role?.revoke ?? []);
  const [mode, setMode] = useState<ScreenMode>(role?.prima_modules ? 'only' : 'all');
  const [only, setOnly] = useState<string[]>(role?.prima_modules ?? []);
  const [add, setAdd] = useState<string[]>(role?.prima_add ?? []);
  const [hide, setHide] = useState<string[]>(role?.prima_hide ?? []);
  const [find, setFind] = useState('');

  const baseHas = new Set(data.bases?.[base] ?? []);
  const givable = new Set(data.givable ?? data.grantable);
  const now = new Set([...baseHas, ...grant].filter((x) => !revoke.includes(x)));
  const toggle = (a: Area, on: boolean) => {
    const g = new Set(grant);
    const r = new Set(revoke);
    for (const x of a.perms) {
      if (on) {
        r.delete(x);
        if (!baseHas.has(x)) g.add(x);
      } else {
        g.delete(x);
        if (baseHas.has(x)) r.add(x);
      }
    }
    setGrant([...g].sort());
    setRevoke([...r].sort());
  };
  // A new base role: the changes are kept only where they still change something.
  const pickBase = (b: OfficeRole) => {
    const has = new Set(data.bases?.[b] ?? []);
    setBase(b);
    setGrant((g) => g.filter((x) => !has.has(x)));
    setRevoke((r) => r.filter((x) => has.has(x)));
  };

  const docsOn = (d: DocsScreen) => (mode === 'only' ? only.includes(d) : !hide.includes(d));
  const setDocs = (d: DocsScreen, on: boolean) => {
    if (mode === 'only') return setOnly((xs) => (on ? [...new Set([...xs, d])] : xs.filter((x) => x !== d)));
    // On: added (so people with Prima only get it too); off: hidden.
    setAdd((xs) => (on ? [...new Set([...xs, d])] : xs.filter((x) => x !== d)));
    setHide((xs) => (on ? xs.filter((x) => x !== d) : [...new Set([...xs, d])]));
  };
  const screenPick = (id: string): Pick3 => (add.includes(id) ? 'add' : hide.includes(id) ? 'hide' : 'default');
  const setScreenPick = (id: string, v: Pick3) => {
    setAdd((xs) => (v === 'add' ? [...new Set([...xs, id])] : xs.filter((x) => x !== id)));
    setHide((xs) => (v === 'hide' ? [...new Set([...xs, id])] : xs.filter((x) => x !== id)));
  };

  const body: CustomRoleIn = {
    name: name.trim(),
    description: description.trim(),
    base_role: base,
    grant,
    revoke,
    prima_modules: mode === 'only' ? only : null,
    prima_add: mode === 'only' ? [] : add,
    prima_hide: mode === 'only' ? [] : hide,
  };
  const dirty =
    !role ||
    body.name !== role.name ||
    body.description !== role.description ||
    base !== role.base_role ||
    !sameSet(grant, role.grant) ||
    !sameSet(revoke, role.revoke) ||
    (mode === 'only') !== !!role.prima_modules ||
    (mode === 'only' ? !sameSet(only, role.prima_modules ?? []) : !sameSet(add, role.prima_add) || !sameSet(hide, role.prima_hide));
  const taken = data.roles.some((r) => r.id !== role?.id && r.name.trim().toLowerCase() === body.name.toLowerCase());
  const problem = !body.name ? 'Give the role a name.' : taken ? 'A custom role with that name is here already.' : null;
  const affected = role?.members ?? 0;

  const save = async () => {
    if (problem || !dirty) return;
    const r = await act.run(
      () => (role ? office.updateCustomRole(role.id, body) : office.createCustomRole(body)),
      saved(
        role
          ? affected
            ? `Saved. ${affected === 1 ? '1 person follows' : `${affected} people follow`} it from their next click.`
            : 'Saved.'
          : 'Custom role added. Pick it for people on their page.',
      ),
    );
    if (r) onClose();
  };

  return (
    <Drawer title={role ? `Edit ${role.name}` : 'New custom role'} sub="Saved in the office; Prima follows it." onClose={onClose}>
      <form
        className="oa-stack cr-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="oa-form">
          <Field label="Name" wide>
            <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Asset Executive" />
          </Field>
          <Field label="What it is for" hint="Optional. Shown with the role." wide>
            <input className="input" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Based on" hint={ROLE_INFO[base]?.blurb} wide>
            <SearchSelect
              className="select"
              aria-label="Based on"
              value={base}
              options={bases.map((r) => ({ value: r, label: ROLE_INFO[r].label }))}
              onChange={(v) => pickBase(v as OfficeRole)}
            />
          </Field>
        </div>

        <section className="cr-part" aria-labelledby="cr-perms">
          <h3 className="oa-h3" id="cr-perms">
            Agentic permissions
          </h3>
          <p className="small muted">What its base role gives, with permissions added or taken away for everyone in this role.</p>
          {!data.bases && <p className="notice small">This office does not say what each role gives yet; the switches show the changes only.</p>}
          <div className="mp-perm-sections">
            {SECTIONS.map((sec) => (
              <div key={sec} className="mp-perm-section">
                <span className="mp-perm-title">{sec}</span>
                <ul>
                  {AREAS.filter((a) => a.section === sec).map((a) => {
                    const on = isOn(now, a);
                    const fromBase = isOn(baseHas, a);
                    const changed = on !== fromBase;
                    const blocked = !on && !fromBase && !a.perms.every((x) => givable.has(x));
                    return (
                      <li key={a.key} className="mp-perm-row" data-changed={changed || undefined}>
                        <label className="mp-perm-toggle" title={a.hint}>
                          <input type="checkbox" checked={on} disabled={blocked || act.busy} onChange={(ev) => toggle(a, ev.target.checked)} />
                          <span className="mp-perm-text">
                            <span>{a.label}</span>
                            <small className="muted">{a.hint}</small>
                            {changed && <small className={on ? 'mp-added' : 'mp-need'}>{on ? 'Added by this role' : 'Taken away by this role'}</small>}
                            {blocked && <small className="muted">Only someone who has it can give it.</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="cr-part" aria-labelledby="cr-prima">
          <h3 className="oa-h3" id="cr-prima">
            Prima screens
          </h3>
          <div role="radiogroup" aria-label="Prima screens" className="mp-choices">
            <button type="button" role="radio" aria-checked={mode === 'all'} className="mp-choice" onClick={() => setMode('all')}>
              <b>All their Prima role allows</b>
              <small>With screens added or hidden for this role.</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'only'}
              className="mp-choice"
              onClick={() => {
                if (mode !== 'only' && !only.length) setOnly(DOCS_SCREENS.map((d) => d.id).filter((d) => !hide.includes(d)));
                setMode('only');
              }}
            >
              <b>Only these screens</b>
              <small>Tick each screen they open. Everyone keeps their home, clock and own work.</small>
            </button>
          </div>
          <div className="cr-docs">
            {DOCS_SCREENS.map((d) => (
              <label key={d.id} className="cr-doc">
                <input type="checkbox" role="switch" className="oa-switch" checked={docsOn(d.id)} onChange={(e) => setDocs(d.id, e.target.checked)} />
                <span className="oa-list-main">
                  <b>{d.label}</b>
                  <small className="muted">{d.hint}</small>
                </span>
              </label>
            ))}
          </div>
          <Search value={find} onChange={setFind} placeholder="Search Prima screens" />
          {catalog.error ? (
            <ErrorNotice error={catalog.error} />
          ) : !catalog.data ? (
            <Loading what="Prima screens" />
          ) : (
            <ScreenPicker
              catalog={catalog.data}
              find={find}
              mode={mode}
              only={only}
              onOnly={(id, on) => setOnly((xs) => (on ? [...new Set([...xs, id])] : xs.filter((x) => x !== id)))}
              pick={screenPick}
              onPick={setScreenPick}
            />
          )}
          <p className="small muted">
            {mode === 'only'
              ? `${only.length} screens ticked.`
              : `${add.filter((x) => !DOCS_IDS.has(x)).length} added · ${hide.filter((x) => !DOCS_IDS.has(x)).length} hidden. An added screen opens when their Prima account has what it needs (for example a Prima department, set on their page).`}
          </p>
        </section>

        {problem && name && <p className="small muted">{problem}</p>}
        <ErrorNotice error={act.error} />
        {role && affected > 0 && dirty && (
          <p className="notice small" data-tone="info">
            {affected === 1 ? 'This changes access for 1 person from their next click.' : `This changes access for ${affected} people from their next click.`}
            {base !== role.base_role && ` They move to ${roleLabel(base)}.`}
          </p>
        )}
        <div className="oa-form-actions cr-sticky">
          <button type="button" className="btn" disabled={act.busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={act.busy || !!problem || !dirty}>
            {act.busy ? 'Saving…' : role ? 'Save role' : 'Add role'}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

function ScreenPicker({
  catalog,
  find,
  mode,
  only,
  onOnly,
  pick,
  onPick,
}: {
  catalog: PrimaCatalog;
  find: string;
  mode: ScreenMode;
  only: string[];
  onOnly: (id: string, on: boolean) => void;
  pick: (id: string) => Pick3;
  onPick: (id: string, v: Pick3) => void;
}) {
  const needle = find.trim().toLowerCase();
  const apps = useMemo(
    () =>
      catalog.apps
        .map((a) => ({
          ...a,
          rows: a.groups.flatMap((g) =>
            g.modules
              .filter((m) => !m.always && !DOCS_IDS.has(m.id))
              .filter((m) => !needle || [m.title, m.blurb, g.title, a.title].join(' ').toLowerCase().includes(needle))
              .map((m) => ({ ...m, group: g.title })),
          ),
        }))
        .filter((a) => a.rows.length),
    [catalog, needle],
  );
  if (!apps.length) return <p className="small muted">No screen matches.</p>;
  return (
    <div className="mp-apps">
      {apps.map((a) => {
        const picked = a.rows.filter((m) => (mode === 'only' ? only.includes(m.id) : pick(m.id) !== 'default')).length;
        return (
          <details key={a.id} className="mp-app" open={!!needle || undefined}>
            <summary>
              <b>{a.title}</b>
              <span className="mp-count">{mode === 'only' ? `${picked} of ${a.rows.length}` : picked ? `${picked} changed` : `${a.rows.length} screens`}</span>
            </summary>
            <ul className="cr-screens">
              {a.rows.map((m) => (
                <li key={m.id} className="cr-screen">
                  {mode === 'only' ? (
                    <label className="cr-screen-tick">
                      <input type="checkbox" checked={only.includes(m.id)} onChange={(e) => onOnly(m.id, e.target.checked)} />
                      <span className="oa-list-main">
                        <b>{m.title}</b>
                        <small className="muted">{m.group}</small>
                      </span>
                    </label>
                  ) : (
                    <>
                      <span className="oa-list-main">
                        <b>{m.title}</b>
                        <small className="muted">{m.group}</small>
                      </span>
                      <span className="cr-seg" role="radiogroup" aria-label={m.title}>
                        {(['default', 'add', 'hide'] as const).map((v) => (
                          <button key={v} type="button" role="radio" aria-checked={pick(m.id) === v} onClick={() => onPick(m.id, v)}>
                            {v === 'default' ? 'As role' : v === 'add' ? 'Add' : 'Hide'}
                          </button>
                        ))}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

// ---------- Delete ----------

function DeleteRole({ role, others, onClose }: { role: CustomRole; others: CustomRole[]; onClose: () => void }) {
  const change = useChange();
  const [to, setTo] = useState('');
  return (
    <ConfirmDialog
      title={
        <>
          Delete the custom role <q data-no-translate>{role.name}</q>?
        </>
      }
      body={
        role.members ? (
          <div className="oa-stack">
            <p>{role.members === 1 ? '1 person follows this role. Where do they go?' : `${role.members} people follow this role. Where do they go?`}</p>
            <SearchSelect
              className="select"
              aria-label="Move them to"
              value={to}
              onChange={setTo}
              options={[
                { value: '', label: `Keep their base role (${roleLabel(role.base_role)})` },
                ...others.map((r) => ({ value: r.id, label: `Custom: ${r.name}` })),
              ]}
            />
          </div>
        ) : (
          'Nobody follows it. It is deleted at once.'
        )
      }
      confirmLabel="Delete role"
      danger
      run={() =>
        change(async () => {
          const r = await office.deleteCustomRole(role.id, to || null);
          return r;
        }, role.members ? (to ? `Deleted. Its people now follow ${others.find((r) => r.id === to)?.name ?? 'the role you picked'}.` : 'Deleted. Its people keep their base role.') : 'Deleted.')
      }
      onClose={onClose}
    />
  );
}

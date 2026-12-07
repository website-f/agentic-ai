/**
 * P179p Posts (roles) (Fitri, 8 Dec 2026: "All the roles in Prima are the real ones, and the members & organization roles
 * must follow Prima ... in Staff posts, click a post to show its permissions, what it can access module by module, as
 * lists, and make it editable, and add roles. Roles are actually posts, so make it sync across Prima and Agentic").
 *
 * Roles and access lists every Prima post (the 52 of the original Prima, then the posts added on Staff posts), grouped
 * as Staff posts groups them, with how many people are in each. A post opens a drawer:
 *   a. what the post opens in Prima, module by module (Prima's own menu rule, screen_access.json), each screen with a
 *      switch (off hides it from everyone in the post); the screens everyone keeps are locked on; the screens the post
 *      does not open are listed with the posts that do, so it is clear why they cannot simply be ticked on;
 *   b. in the Agentic office: the office level the post gives and the office permissions added or taken away;
 *   c. the people in the post, with a link to Staff posts to change them;
 *   d. review, then save (PUT /api/org/custom-roles/{id}: the post's role; the office checks every rule again).
 * A role is a post: "Add a role" opens Staff posts' add-a-post form. People are put in a post in Prima (Staff posts, or
 * Change post on their page); the office follows within seconds (prima/post_roles.py, mirror.py).
 */
import { useMemo, useState } from 'react';
import { ArrowSquareOutIcon, LockSimpleIcon, PlusIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { useApp, type ViewName } from '../../App';
import { office, type DocsScreen, type OfficeRole, type PostGroup, type PostRole, type PostRoles, type PrimaCatalog } from '../../api/office';
import { Card, Empty, Search } from '../../kit';
import { NAV_SECTIONS, whereIs } from '../../nav-catalog';
import { SearchSelect } from '../../SearchSelect';
import { Chip, Drawer, ErrorNotice, Loading, useLoad } from '../../ui';
import { askAddPost } from '../PostsEditor';
import { customRoleChanges } from './CustomRoles';
import { AREAS, SECTIONS, type Area } from './RolesAccess';
import { ConfirmDialog, ROLE_INFO, roleLabel, useChange } from './shared';
import '../../styles/member-page.css';
import '../../styles/custom-roles.css';
import '../../styles/post-roles.css';

const GROUPS: { id: PostGroup; title: string }[] = [
  { id: 'leaders', title: 'Group leaders' },
  { id: 'central', title: 'Central departments' },
  { id: 'operations', title: 'Operations' },
  { id: 'company', title: 'Company offices' },
  { id: 'added', title: 'Added posts' },
];

const DOCS_TEXT: Record<DocsScreen, { label: string; hint: string }> = {
  library: { label: 'Library', hint: 'Company files, documents and their AI explorer.' },
  forms: { label: 'Forms', hint: 'Forms to download and hand in.' },
  aireports: { label: 'AI reports', hint: 'Reports the AI writes from the office’s records.' },
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
const isOn = (perms: Set<string>, a: Area) => a.perms.every((x) => perms.has(x));

export function PostRolesSection() {
  const { go } = useApp();
  const q = useLoad(() => office.postRoles(), []);
  const catalog = useLoad(() => office.primaModules(), []);
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const data = q.data;
  const needle = find.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (data?.posts ?? []).filter(
        (p) => !needle || [p.label.en, p.label.ms, p.unit, roleLabel(p.role.base_role), ...p.holders.map((h) => h.name)].join(' ').toLowerCase().includes(needle),
      ),
    [data, needle],
  );
  const post = open ? (data?.posts.find((p) => p.key === open) ?? null) : null;
  const addRole = () => {
    askAddPost();
    go({ view: 'posts' as ViewName });
  };
  const filled = data?.posts.filter((p) => p.holders.length).length ?? 0;
  return (
    <Card
      title="Posts (roles)"
      sub="Each Prima post is a role. Open a post to see what it opens in Prima, module by module, and what it may do in the Agentic office. Everyone in the post gets the change from their next click."
      actions={
        data?.can_edit ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={addRole}>
            <PlusIcon size={15} aria-hidden="true" /> Add a role
          </button>
        ) : undefined
      }
    >
      <div className="oa-stack">
        <p className="small muted pr-note">
          Roles are Prima&apos;s posts. A new role is a new post: <b>Add a role</b> opens Staff posts, where you name it, choose the post whose access
          it carries and the post it sits under. People are put in a post on Staff posts (or <i>Change post</i> on their page).
        </p>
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
          <Loading what="the posts" />
        ) : (
          <>
            <div className="oa-bar">
              <Search value={find} onChange={setFind} placeholder="Find a post, department or person" />
              <span className="small muted">{`${data.posts.length} posts · ${filled} with people`}</span>
            </div>
            {!shown.length && (
              <Empty
                title="No post matches."
                action={
                  <button className="btn" onClick={() => setFind('')}>
                    Clear the search
                  </button>
                }
              >
                Try another word, such as finance or manager.
              </Empty>
            )}
            {GROUPS.map((g) => {
              const rows = shown.filter((p) => p.group === g.id);
              if (!rows.length) return null;
              return (
                <section key={g.id} className="pr-group" aria-label={g.title}>
                  <h3 className="oa-h3">
                    {g.title} <span className="muted small">{`(${rows.length})`}</span>
                  </h3>
                  <ul className="cr-list">
                    {rows.map((p) => {
                      const ch = customRoleChanges(p.role);
                      const hidden = p.role.prima_modules ? null : p.role.prima_hide.length;
                      return (
                        <li key={p.key} className="cr-row pr-row">
                          <button type="button" className="pr-open" onClick={() => setOpen(p.key)} aria-label={`Open ${p.label.en}`}>
                            <span className="cr-main">
                              <b data-no-translate>{p.label.en}</b>
                              <small className="muted" data-no-translate>
                                {p.works_like ? `Works like ${data.posts.find((x) => x.key === p.works_like)?.label.en ?? p.works_like}` : p.unit}
                              </small>
                              <span className="cr-facts small">
                                <Chip tone="info">{roleLabel(p.role.base_role)}</Chip>
                                <span className="cr-count">
                                  <UsersThreeIcon size={14} aria-hidden="true" /> {p.holders.length === 1 ? '1 person' : `${p.holders.length} people`}
                                </span>
                                <span className="muted">{`${p.views.length} Prima screens`}</span>
                                {!!hidden && <span className="cr-off">{`${hidden} hidden`}</span>}
                                {p.role.prima_modules && <span className="cr-off">{`Only ${p.role.prima_modules.length} screens`}</span>}
                                {ch.adds.length > 0 && <span className="cr-on">{`+${ch.adds.length} office`}</span>}
                                {ch.takes.length > 0 && <span className="cr-off">{`−${ch.takes.length} office`}</span>}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </>
        )}
      </div>
      {post && data && <PostDrawer key={post.key + post.role.updated_at} post={post} data={data} catalog={catalog.data ?? null} catalogError={catalog.error} onClose={() => setOpen(null)} />}
    </Card>
  );
}

// ---------- One post ----------

interface ScreenRow {
  id: string;
  title: string;
  group: string;
}
interface AppRows {
  id: string;
  title: string;
  rows: ScreenRow[];
}

/** Prima's screens in its own apps and groups (the office's catalog), with any screen the catalog does not list yet. */
function appsOf(catalog: PrimaCatalog | null, ids: string[]): AppRows[] {
  const want = new Set(ids);
  const placed = new Set<string>();
  const out: AppRows[] = [];
  for (const a of catalog?.apps ?? []) {
    const rows = a.groups.flatMap((g) => g.modules.filter((m) => want.has(m.id)).map((m) => ({ id: m.id, title: m.title, group: g.title })));
    rows.forEach((r) => placed.add(r.id));
    if (rows.length) out.push({ id: a.id, title: a.title, rows });
  }
  const rest = ids.filter((v) => !placed.has(v));
  if (rest.length) {
    // Not in the office's catalog: placed by Prima's own menu sections.
    const by = new Map<string, ScreenRow[]>();
    for (const v of rest) {
      const w = whereIs(v as ViewName);
      const sec = w?.section.title ?? 'More';
      by.set(sec, [...(by.get(sec) ?? []), { id: v, title: v.replace(/[-_]/g, ' '), group: w?.group.title ?? '' }]);
    }
    const order = NAV_SECTIONS.map((s) => s.title);
    for (const [sec, rows] of [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])))
      out.push({ id: `more-${sec}`, title: sec, rows: rows.sort((x, y) => x.title.localeCompare(y.title)) });
  }
  return out;
}

function PostDrawer({
  post,
  data,
  catalog,
  catalogError,
  onClose,
}: {
  post: PostRole;
  data: PostRoles;
  catalog: PrimaCatalog | null;
  catalogError: string | null;
  onClose: () => void;
}) {
  const { go } = useApp();
  const change = useChange();
  const role = post.role;
  const can = data.can_edit;
  const [base, setBase] = useState<OfficeRole>(role.base_role);
  const [grant, setGrant] = useState<string[]>(role.grant);
  const [revoke, setRevoke] = useState<string[]>(role.revoke);
  const [only, setOnly] = useState<string[] | null>(role.prima_modules);
  const [add, setAdd] = useState<string[]>(role.prima_add);
  const [hide, setHide] = useState<string[]>(role.prima_hide);
  const [reviewing, setReviewing] = useState(false);
  const [find, setFind] = useState('');

  const always = new Set(data.always);
  const docs = new Set<string>(data.docs);
  const opened = useMemo(() => [...new Set([...post.views, ...role.prima_add])].filter((v) => !docs.has(v)), [post.views, role.prima_add]); // eslint-disable-line react-hooks/exhaustive-deps
  const screenOn = (id: string) => always.has(id) || (only ? only.includes(id) : !hide.includes(id));
  const setScreen = (id: string, on: boolean) => {
    if (always.has(id)) return;
    if (only) return setOnly((xs) => (on ? [...new Set([...(xs ?? []), id])] : (xs ?? []).filter((x) => x !== id)));
    setHide((xs) => (on ? xs.filter((x) => x !== id) : [...new Set([...xs, id])]));
  };
  const docsOn = (d: string) => (only ? only.includes(d) : !hide.includes(d));
  const setDocs = (d: string, on: boolean) => {
    if (only) return setOnly((xs) => (on ? [...new Set([...(xs ?? []), d])] : (xs ?? []).filter((x) => x !== d)));
    setAdd((xs) => (on ? [...new Set([...xs, d])] : xs.filter((x) => x !== d)));
    setHide((xs) => (on ? xs.filter((x) => x !== d) : [...new Set([...xs, d])]));
  };

  const needle = find.trim().toLowerCase();
  const openApps = useMemo(() => appsOf(catalog, opened), [catalog, opened]);
  const notOpened = useMemo(() => {
    const all = (catalog?.apps ?? []).flatMap((a) => a.groups.flatMap((g) => g.modules.map((m) => m.id)));
    return all.filter((v) => !opened.includes(v) && !always.has(v) && !docs.has(v));
  }, [catalog, opened]); // eslint-disable-line react-hooks/exhaustive-deps
  const closedApps = useMemo(() => appsOf(catalog, notOpened), [catalog, notOpened]);
  const openersOf = (v: string) => data.posts.filter((p) => p.group !== 'added' && p.views.includes(v)).map((p) => p.label.en);
  const match = (r: ScreenRow, a: AppRows) => !needle || [r.title, r.group, a.title].join(' ').toLowerCase().includes(needle);

  // Office permissions (as the custom role editor does them).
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
  const pickBase = (b: OfficeRole) => {
    const has = new Set(data.bases?.[b] ?? []);
    setBase(b);
    setGrant((g) => g.filter((x) => !has.has(x)));
    setRevoke((r) => r.filter((x) => has.has(x)));
  };

  // What changes (for the review).
  const wasOn = (id: string) => always.has(id) || (role.prima_modules ? role.prima_modules.includes(id) : !role.prima_hide.includes(id));
  const titleOf = new Map((catalog?.apps ?? []).flatMap((a) => a.groups.flatMap((g) => g.modules.map((m) => [m.id, m.title] as const))));
  const nameOf = (id: string) => titleOf.get(id) ?? DOCS_TEXT[id as DocsScreen]?.label ?? id;
  const allScreens = [...opened, ...data.docs];
  const screensOn = allScreens.filter((id) => !wasOn(id) && (docs.has(id) ? docsOn(id) : screenOn(id)));
  const screensOff = allScreens.filter((id) => wasOn(id) && !(docs.has(id) ? docsOn(id) : screenOn(id)));
  const oldPerms = new Set([...(data.bases?.[role.base_role] ?? []), ...role.grant].filter((x) => !role.revoke.includes(x)));
  const permsOn = AREAS.filter((a) => isOn(now, a) && !isOn(oldPerms, a)).map((a) => a.label);
  const permsOff = AREAS.filter((a) => !isOn(now, a) && isOn(oldPerms, a)).map((a) => a.label);
  const dirty =
    base !== role.base_role ||
    !sameSet(grant, role.grant) ||
    !sameSet(revoke, role.revoke) ||
    (only === null) !== (role.prima_modules === null) ||
    (only ? !sameSet(only, role.prima_modules ?? []) : !sameSet(add, role.prima_add) || !sameSet(hide, role.prima_hide));
  const undo = () => {
    setBase(role.base_role);
    setGrant(role.grant);
    setRevoke(role.revoke);
    setOnly(role.prima_modules);
    setAdd(role.prima_add);
    setHide(role.prima_hide);
  };
  const save = () =>
    change(
      () =>
        office.updateCustomRole(role.id, {
          name: role.name,
          description: role.description,
          base_role: base,
          grant,
          revoke,
          prima_modules: only,
          prima_add: only ? [] : add,
          prima_hide: only ? [] : hide,
        }),
      post.holders.length
        ? `Saved. ${post.holders.length === 1 ? 'The 1 person' : `The ${post.holders.length} people`} in ${post.label.en} get it from their next click.`
        : `Saved. Whoever is put in ${post.label.en} gets it.`,
    );

  const onCount = (a: AppRows) => a.rows.filter((r) => screenOn(r.id)).length;
  const like = post.works_like ? data.posts.find((p) => p.key === post.works_like) : null;

  return (
    <Drawer
      title={<span data-no-translate>{post.label.en}</span>}
      sub={<span data-no-translate>{like ? `Added post · works like ${like.label.en}` : post.unit}</span>}
      onClose={onClose}
    >
      <div className="oa-stack cr-editor pr-drawer">
        {!can && <p className="notice small" data-tone="info">Only owners and global admins change what a post may do. You can see it here.</p>}

        {/* a. Prima */}
        <section className="cr-part" aria-labelledby="pr-prima">
          <h3 className="oa-h3" id="pr-prima">
            What this post opens in Prima
          </h3>
          <p className="small muted">
            {only
              ? `Only the screens ticked (${only.length}). Everyone keeps their home, clock and own work.`
              : `${opened.filter((v) => screenOn(v)).length} of ${opened.length} screens on, by Prima's own rule for this post. Switch one off to hide it from everyone in the post.`}
          </p>
          <Search value={find} onChange={setFind} placeholder="Search Prima screens" />
          {catalogError ? (
            <ErrorNotice error={catalogError} />
          ) : !catalog ? (
            <Loading what="Prima screens" />
          ) : !openApps.length ? (
            <p className="small muted">Prima opens no screens of its own for this post.</p>
          ) : (
            <div className="mp-apps">
              {openApps.map((a) => {
                const rows = a.rows.filter((r) => match(r, a));
                if (!rows.length) return null;
                return (
                  <details key={a.id} className="mp-app" open={!!needle || undefined}>
                    <summary>
                      <b>{a.title}</b>
                      <span className="mp-count">{`${onCount(a)} of ${a.rows.length} on`}</span>
                    </summary>
                    <ul className="cr-screens">
                      {rows.map((r) => {
                        const locked = always.has(r.id);
                        const extra = role.prima_add.includes(r.id) && !post.views.includes(r.id);
                        return (
                          <li key={r.id} className="cr-screen">
                            <span className="oa-list-main">
                              <b>{r.title}</b>
                              <small className="muted">
                                {r.group}
                                {locked && ' · everyone keeps it'}
                                {extra && ' · added to this post'}
                              </small>
                            </span>
                            {locked ? (
                              <span className="pr-locked" title="Everyone keeps it">
                                <LockSimpleIcon size={13} aria-hidden="true" />
                                <input type="checkbox" role="switch" className="oa-switch" checked disabled aria-label={`${r.title}: always on`} />
                              </span>
                            ) : (
                              <input
                                type="checkbox"
                                role="switch"
                                className="oa-switch"
                                checked={screenOn(r.id)}
                                disabled={!can}
                                aria-label={`${r.title} for ${post.label.en}`}
                                onChange={(e) => setScreen(r.id, e.target.checked)}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                );
              })}
            </div>
          )}
          <div className="cr-docs">
            {data.docs.map((d) => (
              <label key={d} className="cr-doc">
                <input type="checkbox" role="switch" className="oa-switch" checked={docsOn(d)} disabled={!can} onChange={(e) => setDocs(d, e.target.checked)} />
                <span className="oa-list-main">
                  <b>{DOCS_TEXT[d]?.label ?? d}</b>
                  <small className="muted">{DOCS_TEXT[d]?.hint}</small>
                </span>
              </label>
            ))}
          </div>
          {catalog && notOpened.length > 0 && (
            <details className="oa-more pr-closed">
              <summary>{`Not opened by this post (${notOpened.length})`}</summary>
              <p className="small muted">
                Prima itself does not open these for this post, so a switch here would not open them: Prima checks the post again on every screen.
                Each shows the posts that do open it; put the person in one of those posts instead.
              </p>
              {closedApps.map((a) => {
                const rows = a.rows.filter((r) => match(r, a));
                if (!rows.length) return null;
                return (
                  <div key={a.id} className="pr-closed-app">
                    <b className="small">{a.title}</b>
                    <ul className="cr-screens">
                      {rows.map((r) => {
                        const by = openersOf(r.id);
                        return (
                          <li key={r.id} className="cr-screen">
                            <span className="oa-list-main">
                              <b>{r.title}</b>
                              <small className="muted">
                                {by.length
                                  ? `Opened by: ${by.slice(0, 4).join(', ')}${by.length > 4 ? ` and ${by.length - 4} more` : ''}`
                                  : 'No post opens it: given by the office (a Prima department on the person’s page) or not in use.'}
                              </small>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </details>
          )}
        </section>

        {/* b. The office */}
        <section className="cr-part" aria-labelledby="pr-office">
          <h3 className="oa-h3" id="pr-office">
            In the Agentic office
          </h3>
          <label className="field">
            <span className="label">Office level</span>
            <SearchSelect
              className="select"
              aria-label="Office level"
              value={base}
              disabled={!can}
              options={data.levels.map((r) => ({ value: r, label: ROLE_INFO[r]?.label ?? r }))}
              onChange={(v) => pickBase(v as OfficeRole)}
            />
            <span className="small muted">{ROLE_INFO[base]?.blurb}</span>
          </label>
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
                          <input type="checkbox" checked={on} disabled={!can || blocked} onChange={(ev) => toggle(a, ev.target.checked)} />
                          <span className="mp-perm-text">
                            <span>{a.label}</span>
                            <small className="muted">{a.hint}</small>
                            {changed && <small className={on ? 'mp-added' : 'mp-need'}>{on ? 'Added for this post' : 'Taken away for this post'}</small>}
                            {blocked && can && <small className="muted">Only someone who has it can give it.</small>}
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

        {/* c. People */}
        <section className="cr-part" aria-labelledby="pr-people">
          <h3 className="oa-h3" id="pr-people">
            {`People in this post (${post.holders.length})`}
          </h3>
          {post.holders.length ? (
            <ul className="pr-people">
              {post.holders.map((h) => (
                <li key={h.id}>
                  <Chip tone="neutral">
                    <span data-no-translate>{h.name}</span>
                  </Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small muted">Nobody is in this post yet.</p>
          )}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'posts' as ViewName })}>
              <ArrowSquareOutIcon size={15} aria-hidden="true" /> Change people (Staff posts)
            </button>
          </div>
        </section>

        {/* d. Save */}
        {can && (
          <div className="oa-form-actions cr-sticky">
            <button type="button" className="btn" disabled={!dirty} onClick={undo}>
              Undo changes
            </button>
            <button type="button" className="btn btn-primary" disabled={!dirty} onClick={() => setReviewing(true)}>
              Review changes
            </button>
          </div>
        )}
      </div>
      {reviewing && (
        <ConfirmDialog
          title={
            <>
              Save the changes to <q data-no-translate>{post.label.en}</q>?
            </>
          }
          body={
            <ul className="oa-diff">
              {base !== role.base_role && (
                <li>
                  <b>Office level</b>
                  <span>{`${roleLabel(role.base_role)} → ${roleLabel(base)}`}</span>
                </li>
              )}
              {(screensOn.length > 0 || screensOff.length > 0) && (
                <li>
                  <b>Prima</b>
                  {screensOn.length > 0 && <span className="oa-on">{`Opens: ${screensOn.map(nameOf).join(', ')}`}</span>}
                  {screensOff.length > 0 && <span className="oa-off">{`Hidden: ${screensOff.map(nameOf).join(', ')}`}</span>}
                </li>
              )}
              {(permsOn.length > 0 || permsOff.length > 0) && (
                <li>
                  <b>Agentic office</b>
                  {permsOn.length > 0 && <span className="oa-on">{`Gets: ${permsOn.join(', ')}`}</span>}
                  {permsOff.length > 0 && <span className="oa-off">{`Loses: ${permsOff.join(', ')}`}</span>}
                </li>
              )}
              <li>
                <span className="muted">
                  {post.holders.length
                    ? `${post.holders.length === 1 ? '1 person is' : `${post.holders.length} people are`} in this post; they get it from their next click.`
                    : 'Nobody is in this post yet.'}
                </span>
              </li>
            </ul>
          }
          confirmLabel="Save changes"
          run={save}
          onClose={() => setReviewing(false)}
        />
      )}
    </Drawer>
  );
}

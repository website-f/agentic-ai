import { useEffect, useMemo, useState } from 'react';
import type { User } from '@prima/core';
import { api } from './api';
import type { Me } from './api/types';
import { setPostChoice, setViewAsTarget, viewAsTarget } from './api/view-as';
import { groupOf } from './DemoAdmin';

type Person = Awaited<ReturnType<NonNullable<typeof api.viewAsPeople>>>[number];

/** P187: inside the Agentic Office the bar is the system developer's (view-as.ts officeViewer). */
const inOffice = (api as { office?: boolean }).office === true;

/**
 * Staging View as bar (Fauzan, 30 Nov 2026; apps/api/src/view-as.ts). On any stage, a person the owner lets hold two
 * posts sees only the My post switch (Fauzan, 12 Dec 2026; apps/api/src/posts.ts). Shown only to a Microsoft account the staging
 * server lists as a viewer. Choosing a person opens Prima as that person sees it, read only: saving, approving and
 * sending are refused by the server until "Back to me".
 */
export function StaffViewAsBar({ me }: { me: Me }) {
  const [status, setStatus] = useState<{
    allowed: boolean;
    viewerId: string | null;
    posts?: { id: string; name: string; title: string }[];
    postId?: string | null;
  } | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const target = viewAsTarget();
  useEffect(() => {
    if (api.mode !== 'server' || !api.viewAsStatus) return;
    api.viewAsStatus().then(
      (s) => {
        setStatus(s);
        if (s.allowed) api.viewAsPeople?.().then(setPeople, (e: Error) => setError(e.message));
        // The server no longer allows it (switched off): go back to yourself.
        else if (target) setViewAsTarget(null);
      },
      () => setStatus({ allowed: false, viewerId: null }),
    );
  }, []);
  const groups = useMemo(() => {
    const m = new Map<string, Person[]>();
    for (const p of people ?? []) {
      const g = groupOf(p as User);
      if (!m.has(g)) m.set(g, []);
      m.get(g)!.push(p);
    }
    return [...m.entries()].sort((a, b) => (a[0] === 'Group leadership' ? -1 : b[0] === 'Group leadership' ? 1 : a[0].localeCompare(b[0])));
  }, [people]);
  // One person holding two posts for now (Fauzan, 12 Dec 2026): only the My post switch, on any stage the owner allows.
  if (!status?.allowed && (status?.posts?.length ?? 0) > 1)
    return (
      <div className="demo-admin-bar" role="region" aria-label="My post">
        <label className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <strong>My post</strong>
          <select
            id="staff-my-post"
            aria-label="My post"
            className="select"
            value={status!.postId ?? me.user.id}
            onChange={(e) => setPostChoice(e.target.value)}
          >
            {status!.posts!.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <span className="small hide-sm">Each post is its own account: what you do is recorded under the post you chose.</span>
      </div>
    );
  if (!status?.allowed) return null;
  const viewing = !!target && target !== status.viewerId;
  return (
    <div className="demo-admin-bar" role="region" aria-label="View as">
      {(status.posts?.length ?? 0) > 1 && (
        <label className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <strong>My post</strong>
          <select
            id="staff-my-post"
            aria-label="My post"
            className="select"
            value={status.viewerId ?? ''}
            onChange={(e) => setPostChoice(e.target.value)}
          >
            {status.posts!.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <strong>{viewing ? `Viewing as ${me.user.name}` : 'View as'}</strong>
      <label className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select
          id="staff-view-as"
          aria-label="View as"
          className="select"
          value={me.user.id}
          disabled={!people}
          onChange={(e) => setViewAsTarget(e.target.value === status.viewerId ? null : e.target.value)}
        >
          {!people && <option value={me.user.id}>{me.user.name}</option>}
          {groups.map(([g, ps]) => (
            <optgroup key={g} label={`${g} (${ps.length})`}>
              {ps.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}: {p.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <span className="small hide-sm">
        {viewing
          ? 'Read only: you see what this person sees, and nothing can be saved.'
          : inOffice
            ? 'For the system developer. Pick a person to see Prima as they see it, read only.'
            : 'Staging only. Pick a person to see Prima as they see it, read only.'}
      </span>
      <span className="grow" />
      {viewing && (
        <button className="btn btn-sm" onClick={() => setViewAsTarget(null)}>
          Back to me
        </button>
      )}
      {error && (
        <span className="small" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * P156 (Fitri, 2 Dec 2026: "the global admins in settings have the power to increase the limits; for now increase the
 * limits to 100mb and we can custom to increase it as well. and then have custom permission size, only allows some
 * users to upload this much of file size"): how large a file people may upload to the Library and the office
 * (routers/upload_limits.py).
 *   - UploadLimitCard (Office access): the default for everyone (owners, global admins and IT support, whose change
 *     waits for approval) and the people with their own limit (remove sends them back to the default).
 *   - MemberUploadLimit (a member's page, "Library, forms and reports"): "Largest file they may upload": the default
 *     or their own value (people who manage members; never their own unless an owner).
 */
import { useState } from 'react';
import { office, saved, type OfficeMember } from '../../api/office';
import { Card } from '../../kit';
import { ErrorNotice, Loading, useAction, useLoad } from '../../ui';
import { usePowers } from './shared';

const MIN = 1;
const MAX = 1024;

/** A whole number of MB in range, or null. */
function mbOf(raw: string): number | null {
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= MIN && n <= MAX ? n : null;
}

export function UploadLimitCard() {
  const p = usePowers();
  const mayRead = p.members || p.me.permissions.includes('storage.manage');
  const q = useLoad(() => (mayRead ? office.uploadLimits() : Promise.resolve(null)), [mayRead]);
  const act = useAction();
  const [typed, setTyped] = useState<string | null>(null);
  if (!mayRead) return null;
  const d = q.data;
  const value = typed ?? (d ? String(d.default_mb) : '');
  const mb = mbOf(value);
  const save = async () => {
    if (mb === null) return;
    const r = await act.run(() => office.setUploadDefault(mb), saved(`Saved. Everyone without their own limit may now upload files up to ${mb} MB.`));
    if (r) setTyped(null);
  };
  return (
    <Card id="oa-upload-limit" title="Upload size limit" sub="The largest single file a person may upload to the Library and the office.">
      {q.error ? (
        <ErrorNotice error={q.error} />
      ) : !d ? (
        <Loading what="the upload limits" />
      ) : (
        <div className="oa-stack">
          <div className="oa-form">
            <label className="field">
              <span className="label">Default for everyone (MB)</span>
              <input
                className="input"
                type="number"
                inputMode="numeric"
                min={d.min_mb}
                max={d.max_mb}
                step={1}
                value={value}
                disabled={!d.can_edit_default || act.busy}
                onChange={(e) => setTyped(e.target.value)}
              />
              <span className="small muted">{`From ${d.min_mb} to ${d.max_mb} MB. Without a setting it is ${d.built_in_mb} MB.`}</span>
            </label>
            {d.can_edit_default ? (
              <div className="oa-form-actions">
                {mb === null && value.trim() !== '' && <span className="small" role="alert">{`Enter a whole number from ${d.min_mb} to ${d.max_mb}.`}</span>}
                <button type="button" className="btn btn-primary" disabled={act.busy || mb === null || mb === d.default_mb} onClick={() => void save()}>
                  {act.busy ? 'Saving…' : 'Save'}
                </button>
              </div>
            ) : (
              <p className="small muted oa-wide">Owners, global admins and IT support change the default.</p>
            )}
          </div>
          <ErrorNotice error={act.error} />
          <section aria-labelledby="oa-upload-people">
            <h3 className="oa-h3" id="oa-upload-people">
              People with their own limit
            </h3>
            {d.people.length === 0 ? (
              <p className="small muted">Nobody yet. Give someone their own limit on their page in Members.</p>
            ) : (
              <ul className="oa-plain-list">
                {d.people.map((x) => (
                  <li key={x.user_id} className="oa-split-line">
                    <span>
                      <b data-no-translate>{x.name || x.email}</b> <span className="muted small" data-no-translate>{x.email}</span>
                    </span>
                    <span className="oa-bar">
                      <span className="lib-num">{`${x.mb} MB`}</span>
                      {d.can_edit_people && x.user_id !== p.me.user.id && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={act.busy}
                          onClick={() => void act.run(() => office.setMemberUploadLimit(x.user_id, null), saved(`${x.name || x.email} is back to the default.`))}
                        >
                          Remove
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Card>
  );
}

export function MemberUploadLimit({ member, isMe }: { member: OfficeMember; isMe: boolean }) {
  const p = usePowers();
  const mayRead = p.members || p.me.permissions.includes('storage.manage');
  const q = useLoad(() => (mayRead ? office.uploadLimits() : Promise.resolve(null)), [mayRead, member.user_id]);
  const act = useAction();
  const d = q.data;
  const own = d?.people.find((x) => x.user_id === member.user_id)?.mb ?? null;
  const [mode, setMode] = useState<'default' | 'own' | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  if (!mayRead) return null;
  const isOwnerTarget = member.role === 'owner';
  const editable = !!d?.can_edit_people && (!isMe || p.owner) && (!isOwnerTarget || p.owner);
  const picked = mode ?? (own === null ? 'default' : 'own');
  const value = typed ?? (own !== null ? String(own) : '');
  const mb = mbOf(value);
  const want = picked === 'default' ? null : mb;
  const changed = picked === 'default' ? own !== null : mb !== null && mb !== own;
  const save = async () => {
    if (picked === 'own' && mb === null) return;
    const r = await act.run(
      () => office.setMemberUploadLimit(member.user_id, want),
      saved(want === null ? 'Saved. They have the default limit.' : `Saved. They may upload files up to ${want} MB.`),
    );
    if (r) {
      setMode(null);
      setTyped(null);
    }
  };
  return (
    <section className="mp-sub" aria-labelledby="mp-upload-limit">
      <h3 className="oa-h3" id="mp-upload-limit">
        Largest file they may upload
      </h3>
      {q.error ? (
        <ErrorNotice error={q.error} />
      ) : !d ? (
        <Loading what="their upload limit" />
      ) : (
        <>
          <div role="radiogroup" aria-label="Largest file they may upload" className="mp-choices mp-choices-row">
            <button type="button" role="radio" aria-checked={picked === 'default'} className="mp-choice" disabled={!editable || act.busy} onClick={() => setMode('default')}>
              <b>{`Default (${d.default_mb} MB)`}</b>
              <small>The same as everyone, set in Office access.</small>
            </button>
            <button type="button" role="radio" aria-checked={picked === 'own'} className="mp-choice" disabled={!editable || act.busy} onClick={() => setMode('own')}>
              <b>{own !== null ? `Their own (${own} MB)` : 'Their own'}</b>
              <small>A larger or smaller limit for this person only.</small>
            </button>
          </div>
          {picked === 'own' && (
            <label className="field">
              <span className="label">Their limit (MB)</span>
              <input
                className="input"
                type="number"
                inputMode="numeric"
                min={d.min_mb}
                max={d.max_mb}
                step={1}
                value={value}
                placeholder={`e.g. ${Math.min(d.max_mb, d.default_mb * 2)}`}
                disabled={!editable || act.busy}
                onChange={(e) => setTyped(e.target.value)}
              />
              <span className="small muted">{`From ${d.min_mb} to ${d.max_mb} MB.`}</span>
            </label>
          )}
          {!editable && (
            <p className="small muted">
              {isMe && !p.owner ? 'Nobody sets their own upload limit. Ask an owner.' : isOwnerTarget && !p.owner ? 'Only an owner changes an owner’s limit.' : 'Owners, admins, management and HR set this.'}
            </p>
          )}
          {editable && (
            <>
              <ErrorNotice error={act.error} />
              <div className="oa-form-actions">
                <button type="button" className="btn btn-primary" disabled={act.busy || !changed} onClick={() => void save()}>
                  {act.busy ? 'Saving…' : 'Save upload limit'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

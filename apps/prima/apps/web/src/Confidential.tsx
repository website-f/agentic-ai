import { useState } from 'react';
import { api } from './api';
import { Named } from './named';
import { ErrorNotice, useAction, useLoad } from './ui';
import { setViewAsTarget } from './api/view-as';

/**
 * Fauzan, 28 Oct 2026: "Enforce secrecy in company." Before using Prima each person accepts the confidentiality rule
 * (SEC-CONFIDENTIAL); the acceptance is kept with the time. Nothing behind it opens until they accept.
 */
export function ConfidentialityGate({ userId }: { userId: string }) {
  const { data } = useLoad(() => api.confidentiality(), [userId]);
  const act = useAction();
  if (!data || data.accepted) return null;
  return (
    <div className="confid-gate" role="dialog" aria-modal="true" aria-labelledby="confid-title">
      <div className="confid-card">
        <div className="confid-mark">SULIT · CONFIDENTIAL</div>
        <h2 id="confid-title">Company information is confidential</h2>
        <ol>
          {data.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
        <ErrorNotice error={act.error} />
        {data.viewAs ? (
          // Staging View as: the rule is the viewer's own; it is agreed as yourself, never for the person viewed.
          <button className="btn btn-primary" onClick={() => setViewAsTarget(null)}>
            Back to me to agree
          </button>
        ) : (
          <button
            className="btn btn-primary"
            disabled={act.busy}
            onClick={() => act.run(() => api.acceptConfidentiality(), 'Thank you. Recorded.')}
          >
            I agree and will keep it confidential
          </button>
        )}
        <p className="muted small">Version {data.version}. Your agreement is recorded with the time.</p>
      </div>
    </div>
  );
}

/**
 * P179r (Fitri, 8 Dec 2026: "they can't access Prima if they haven't signed the RBA; it must be within their consent"):
 * the staff ethics declaration (RBA readiness), signed once on entering service. Used by the gate below and by the RBA
 * readiness screen. The Sign button says what is still missing instead of only staying grey.
 */
export function EthicsSignForm({ statements, onSigned }: { statements: { key: string; text: string }[]; onSigned?: () => void }) {
  const act = useAction();
  const [ticked, setTicked] = useState<string[]>([]);
  const [interests, setInterests] = useState('');
  const [none, setNone] = useState(false);
  const left = statements.filter((s) => !ticked.includes(s.key)).length;
  const why = left
    ? `Tick each statement above (${left} not ticked yet).`
    : !none && interests.trim().length < 10
      ? 'Write your interests (at least 10 characters), or tick "I have no such interests".'
      : '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 12 }}>
      <ErrorNotice error={act.error} />
      {statements.map((s) => (
        <label key={s.key} className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={ticked.includes(s.key)} onChange={(ev) => setTicked(ev.target.checked ? [...ticked, s.key] : ticked.filter((x) => x !== s.key))} />
          <span>{s.text}</span>
        </label>
      ))}
      <Named label="Interests"><textarea className="input" aria-label="Interests" rows={3} placeholder="Interests that could conflict with your work, such as a relative at a supplier or a side business" value={interests} disabled={none} onChange={(ev) => setInterests(ev.target.value)} /></Named>
      <label className="row" style={{ gap: 6 }}>
        <input type="checkbox" checked={none} onChange={(ev) => setNone(ev.target.checked)} />
        <span>I have no such interests</span>
      </label>
      {why && <span className="muted small">{why}</span>}
      <button
        className="btn btn-primary btn-sm"
        style={{ alignSelf: 'flex-start' }}
        disabled={act.busy || !!why}
        data-why={why || undefined}
        onClick={async () => {
          const r = await act.run(() => api.signEthicsDeclaration({ statements: ticked, interests: none ? '' : interests, interestsNone: none }), 'Declaration signed.');
          if (r) onSigned?.();
        }}
      >
        Sign
      </button>
    </div>
  );
}

/**
 * P179r: until the person has signed their own ethics declaration, Prima shows only this: the declaration, the
 * confidentiality rule and Sign out. The API refuses every other call until then (apps/api/src/ethics-gate.ts), so a
 * link, the office's "Prima inside" or an AI acting for the person opens nothing either.
 */
export function EthicsGate({ userId, name, statements, onSigned, onSignOut }: { userId: string; name: string; statements: { key: string; text: string }[]; onSigned: () => void; onSignOut: () => void }) {
  return (
    <div className="app" style={{ padding: 16, maxWidth: 760, margin: '0 auto' }}>
      <ConfidentialityGate userId={userId} />
      <div className="page">
        <div className="page-head">
          <h1>Your ethics declaration</h1>
          <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} onClick={onSignOut}>
            Sign out
          </button>
        </div>
        <span className="muted small">
          <span data-no-translate>{name}</span>, before Prima opens, read and sign your ethics declaration (RBA Code of Conduct). Everyone in the office signs it once on
          entering service. It is your own consent: nobody can sign it for you.
        </span>
        <section className="panel">
          <div className="panel-head">
            <h3>My ethics declaration</h3>
          </div>
          <EthicsSignForm statements={statements} onSigned={onSigned} />
        </section>
      </div>
    </div>
  );
}

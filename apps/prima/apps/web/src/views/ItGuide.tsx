import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Loading, useLoad } from '../ui';
import { IT_POLICY_DOCS, IT_POLICY_EFFECTIVE } from '@prima/core';
import { nextJobSteps, sourceTabs, workflows, type GuideTab } from '../it-guide/catalog';
export function ItGuide({ allowedTabs, onOpen }: { allowedTabs: string[]; onOpen: (tab: GuideTab) => void }) {
  const { me } = useApp();
  const owner = me.user.id;
  const [expanded, setExpanded] = useState<string | null>(null);
  const { data, error, reload } = useLoad(() => api.itGuidanceBoard(owner), [owner]);
  if (error)
    return (
      <section className="panel" aria-label="IT work guide">
        <ErrorNotice error={error} />
        <button className="btn" onClick={reload}>
          Reload my guidance
        </button>
      </section>
    );
  if (!data || data.userId !== owner) return <Loading what="your authorized workflow guide" />;
  const tabs = sourceTabs(data.board, allowedTabs),
    next = tabs.includes('jobs') ? nextJobSteps(data.board) : [];
  const counts = data.board.kpis ? [data.board.kpis.jobsOpen, data.board.kpis.jobsWaitingCheck, data.board.kpis.jobsLate] : null;
  const verifiedCounts = counts?.every((n) => Number.isSafeInteger(n) && n >= 0) ? counts : null;
  const open = (tab: GuideTab) => {
    if (tabs.includes(tab)) onOpen(tab);
  };
  return (
    <section className="panel" aria-label="IT work guide">
      <h3>Step-by-step IT work guide</h3>
      <p className="notice" data-tone="info">
        Fixed guidance from your own work list. It explains the next step; you enter the real data and use the normal button. This guide
        does not save, approve, provision, send messages or execute payments. Questions about this guide: ask the Project Director.
      </p>
      <p className="small">As of {data.observedAt}. Refresh before you decide; each screen checks again when you act.</p>
      <button className="btn" onClick={reload}>
        Refresh
      </button>
      {verifiedCounts && (
        <p className="small">
          Your IT board: {verifiedCounts[0]} open jobs · {verifiedCounts[1]} waiting for checks · {verifiedCounts[2]} late.
        </p>
      )}
      <h4>Your next IT jobs</h4>
      {!next.length && <p>Nothing for you to do right now. Other IT work may still be open; check the lists below.</p>}
      {next.map((j) => (
        <article className="card" key={j.id}>
          <strong>{j.title}</strong>
          <p>
            Status: {j.status} · due {j.dueOn} · next responsible person/route: {j.owner}
          </p>
          <p>{j.action}</p>
          <p className="small">{j.missing}</p>
          <button className="btn" onClick={() => open('jobs')}>
            Open Jobs to review {j.id}
          </button>
        </article>
      ))}
      <h4>Polisi IT Merdeka Network (berkuat kuasa {IT_POLICY_EFFECTIVE})</h4>
      <p className="small">
        Kerja IT mengikut dasar bertulis: tiket (respons P1 15 minit, P2 1 jam, P3 4 jam, P4 1 hari bekerja; hanya pemohon menutup tiket),
        perolehan (permohonan, penilaian teknikal, 3 sebut harga fizikal + 1 dalam talian, semakan bajet, GRN dan kuarantin), daftar aset
        sebelum serahan, pelupusan (satu rekod, IT Manager, ketua syarikat dan HQ meluluskan, pemadaman data disemak dahulu), perjanjian
        sewaan, akaun M365 (MFA wajib), domain baharu (CEO meluluskan) dan daftar harta intelek. Buka tab Polisi IT. Salinan BM yang
        ditandatangani dan salinan Inggeris yang disemak disimpan dalam perpustakaan polisi HR.
      </p>
      <ul className="small">
        {IT_POLICY_DOCS.map((d) => (
          <li key={d.code}>
            {d.code}: {d.title}
          </li>
        ))}
      </ul>
      <h4>Workflow catalog</h4>
      <p className="small">{workflows.length} IT workflows. A workflow shows a button only where you have its screen.</p>
      {workflows.map((flow) => {
        const accessible = flow.tab !== null && tabs.includes(flow.tab);
        return (
          <article className="card" key={flow.id}>
            <button
              className="link-button"
              aria-expanded={expanded === flow.id}
              onClick={() => setExpanded(expanded === flow.id ? null : flow.id)}
            >
              {flow.title}
            </button>{' '}
            <Chip tone={accessible ? 'info' : 'unknown'}>{accessible ? 'Your screen' : 'Not on your screens'}</Chip>
            {expanded === flow.id && (
              <div>
                <ol>
                  {flow.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                <p>
                  <strong>You will need:</strong> {flow.inputs}
                </p>
                <p>
                  <strong>Doer:</strong> Keys in the real details and proof on the workflow's own screen.
                </p>
                <p>
                  <strong>Monitor/checker:</strong> {flow.checker}
                </p>
                <p>
                  <strong>Approver:</strong> {flow.approver}
                </p>
                <p>
                  <strong>Overseer:</strong> {flow.overseer}
                </p>
                {flow.setup && (
                  <p className="notice" data-tone="unknown">
                    {flow.setup}
                  </p>
                )}
                {accessible ? (
                  <button className="btn" onClick={() => open(flow.tab!)}>
                    Open {flow.title}
                  </button>
                ) : (
                  <p>Nothing to do here. Ask the owner of this work to set it up or give you access; never use another person's account.</p>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

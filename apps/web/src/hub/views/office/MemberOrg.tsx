/**
 * P170 (Fitri, 2 Dec 2026: "same with their org and chart: show their visual chart there as well"): the Org tab of one
 * member's page (MemberPage.tsx). Their line drawn as a small chart, boxes and lines only (no chart library, and not
 * the org chart canvas): the people above them up to the top, them, and the people who report to them; who shares
 * their manager; their job role and unit from the group structure. A box opens that person's page.
 * Built from the members list the office gives this reader (reports_to_user_id), so it shows only who they may see.
 */
import { useMemo } from 'react';
import { ArrowSquareOutIcon, TreeStructureIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { useApp } from '../../App';
import type { OfficeMember } from '../../api/office';
import type { Structure } from '../../api/structure';
import { Card, Facts, Stat, Stats } from '../../kit';
import { Chip } from '../../ui';
import { openMember } from './member-route';
import { roleLabel } from './shared';

const MAX_UP = 5;
const MAX_KIDS = 24;

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase() || '?';
}

/** Their managers from the nearest up (stops at a loop or MAX_UP), and how many sit below them in all. */
export function lineOf(m: OfficeMember, all: OfficeMember[]) {
  const byId = new Map(all.map((x) => [x.user_id, x]));
  const up: OfficeMember[] = [];
  const seen = new Set([m.user_id]);
  let at = m.reports_to_user_id ? byId.get(m.reports_to_user_id) : undefined;
  while (at && !seen.has(at.user_id) && up.length < MAX_UP) {
    up.push(at);
    seen.add(at.user_id);
    at = at.reports_to_user_id ? byId.get(at.reports_to_user_id) : undefined;
  }
  const kids = new Map<string, OfficeMember[]>();
  for (const x of all) if (x.reports_to_user_id) kids.set(x.reports_to_user_id, [...(kids.get(x.reports_to_user_id) ?? []), x]);
  const direct = [...(kids.get(m.user_id) ?? [])].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name));
  let below = 0;
  const walk = new Set<string>([m.user_id]);
  const queue = [...direct];
  while (queue.length) {
    const x = queue.shift()!;
    if (walk.has(x.user_id)) continue;
    walk.add(x.user_id);
    below += 1;
    queue.push(...(kids.get(x.user_id) ?? []));
  }
  const peers = m.reports_to_user_id ? (kids.get(m.reports_to_user_id) ?? []).filter((x) => x.user_id !== m.user_id) : [];
  return { up, direct, below, peers, more: !!at && up.length >= MAX_UP };
}

function Box({ m, me, onOpen, sub }: { m: OfficeMember; me?: boolean; onOpen?: () => void; sub?: string }) {
  const body = (
    <>
      <span className="mpo-avatar" aria-hidden="true">
        {initials(m.name)}
      </span>
      <span className="mpo-text">
        <b data-no-translate>{m.name}</b>
        <small className="muted" data-no-translate>
          {sub || m.job_title || roleLabel(m.role)}
        </small>
      </span>
      {!m.is_active && <span className="mpo-off">Off</span>}
    </>
  );
  return onOpen ? (
    <button type="button" className="mpo-box" onClick={onOpen} title={`Open ${m.name}`}>
      {body}
    </button>
  ) : (
    <div className="mpo-box" data-me={me || undefined} aria-current={me ? 'true' : undefined}>
      {body}
    </div>
  );
}

export function OrgPanel({ member, members, struct }: { member: OfficeMember; members: OfficeMember[] | null; struct: Structure | null }) {
  const { go } = useApp();
  const all = useMemo(() => {
    const xs = members ?? [];
    return xs.some((x) => x.user_id === member.user_id) ? xs.map((x) => (x.user_id === member.user_id ? member : x)) : [...xs, member];
  }, [members, member]);
  const line = useMemo(() => lineOf(member, all), [member, all]);
  const open = (id: string) => openMember(go, id);
  const posId = member.position_id ?? struct?.members.find((y) => y.user_id === member.user_id)?.position_id;
  const position = posId ? struct?.positions.find((x) => x.id === posId) : undefined;
  const unit = position ? struct?.units.find((u) => u.id === position.unit_id) : undefined;
  const parentUnit = unit?.parent_id ? struct?.units.find((u) => u.id === unit.parent_id) : undefined;
  const top = [...line.up].reverse();
  const kids = line.direct.slice(0, MAX_KIDS);

  return (
    <div className="mpp-stack">
      <Stats>
        <Stat
          label="Reports to"
          value={member.reports_to_name ? <span data-no-translate>{member.reports_to_name}</span> : 'No one'}
          icon={<TreeStructureIcon size={16} />}
        />
        <Stat label="Report to them" value={line.direct.length} note="Directly" />
        <Stat label="Whole line below" value={line.below} note="Everyone under them" />
        <Stat label="Same manager" value={line.peers.length} icon={<UsersThreeIcon size={16} />} />
      </Stats>

      <Card
        title="Their line"
        sub="The people above them, them, and the people who report to them. Open a box to go to that person."
        actions={
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'orgchart' })}>
            <ArrowSquareOutIcon size={15} aria-hidden="true" /> Open the org chart
          </button>
        }
      >
        <div className="mpo-chart" role="group" aria-label="Their line">
          {line.more && <span className="mpo-more small muted">…</span>}
          {top.map((x) => (
            <div key={x.user_id} className="mpo-level">
              <Box m={x} onOpen={() => open(x.user_id)} />
            </div>
          ))}
          <div className="mpo-level">
            <Box m={member} me sub={position?.title || member.job_title || undefined} />
          </div>
          {kids.length > 0 && (
            <div className="mpo-kids" data-one={kids.length === 1 || undefined}>
              {kids.map((x) => (
                <div key={x.user_id} className="mpo-kid">
                  <Box m={x} onOpen={() => open(x.user_id)} />
                </div>
              ))}
            </div>
          )}
          {line.direct.length > MAX_KIDS && <p className="small muted">{`And ${line.direct.length - MAX_KIDS} more.`}</p>}
          {!top.length && !kids.length && <p className="small muted mpo-alone">No manager or people under them yet. Set who they report to on the Overview tab.</p>}
        </div>
      </Card>

      <div className="mpp-two">
        <Card title="Place in the group">
          <Facts
            items={[
              ['Job role', <span key="p" data-no-translate>{position?.title || '–'}</span>],
              ['Unit', <span key="u" data-no-translate>{unit ? (parentUnit ? `${parentUnit.name} › ${unit.name}` : unit.name) : '–'}</span>],
              ['Job title', <span key="j" data-no-translate>{member.job_title || '–'}</span>],
              ['Department', <span key="d" data-no-translate>{member.department_name || '–'}</span>],
              ['Heads the department', member.heads_department ? 'Yes' : 'No'],
            ]}
          />
        </Card>
        <Card title="Same manager" sub="People who report to the same person.">
          {line.peers.length === 0 ? (
            <p className="small muted">No one else.</p>
          ) : (
            <ul className="mpo-peers">
              {line.peers.slice(0, 30).map((x) => (
                <li key={x.user_id}>
                  <button type="button" className="mpo-peer" onClick={() => open(x.user_id)}>
                    <span className="mpo-avatar mpo-avatar-sm" aria-hidden="true">
                      {initials(x.name)}
                    </span>
                    <span data-no-translate>{x.name}</span>
                    {!x.is_active && <Chip tone="neutral">Off</Chip>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

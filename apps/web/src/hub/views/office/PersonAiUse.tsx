/**
 * P205b (Fitri, 17 Dec 2026): a person's AI use in their Sign-in and usage report: how much, what it was for, their
 * chats (open one to read what they asked and what the AI answered) and the tasks the AI did for them. For the same
 * period as the report. Read only; the office allows owners, admins, IT support and the developer, and audits opening
 * a person's report and each chat.
 */
import { useState } from 'react';
import { aiUsage, type AiConversation, type AiWhen } from '../../api/office-ai-usage';
import { Stat, Stats } from '../../kit';
import { Chip, ErrorNotice, Loading, useLoad } from '../../ui';
import '../../styles/ai-use.css';

const FEATURE: Record<string, string> = {
  chat: 'Chats with their AI',
  api: 'Through the API',
  agent_task: 'Tasks the AI worked on',
  workflows: 'Workflows',
  documents: 'Documents',
  meetings: 'Meetings and minutes',
  voice: 'Voice',
  mail: 'Email',
  learning: 'Learning and skills',
  broadcasts: 'Broadcasts',
  files: 'Files and pictures',
  images: 'Images',
  overview: 'Company overview',
  twin: 'Their twin',
  help: 'Help and guide',
  admin: 'Admin work',
  engine: 'AI engine tests',
  other: 'Other',
};

const num = (n: number) => n.toLocaleString('en-MY');
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const money = (n: number) => (n > 0 && n < 0.01 ? '< $0.01' : `$${n.toFixed(2)}`);
const when = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-MY', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
};
const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function PersonAiUse({ userId, when: w }: { userId: string; when: AiWhen }) {
  const key = `${userId}|${w.period}|${w.from ?? ''}|${w.to ?? ''}`;
  const report = useLoad(() => aiUsage.report(userId, w), [key]);

  // The office lets only owners, admins, IT support and the developer read AI use; others see why, not an error.
  if (report.error)
    return /^Only owners/.test(report.error) ? (
      <p className="muted small">Only owners, admins, IT support and the developer can see a person's AI use.</p>
    ) : (
      <ErrorNotice error={report.error} />
    );
  if (!report.data) return <Loading what="their AI use" />;
  const r = report.data;
  const t = r.totals;
  const features = [...r.by_feature].sort((a, b) => b.tokens - a.tokens || b.calls - a.calls);
  const peak = Math.max(1, ...features.map((f) => f.tokens));
  const agents = [...r.by_agent]
    .filter((a) => a.name)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 6);

  if (t.calls === 0)
    return (
      <p className="muted small">No AI use in this period. Pick a longer period at the top of Sign-in and usage to see earlier use.</p>
    );

  return (
    <div className="aiu">
      <Stats>
        <Stat
          label="AI requests"
          value={num(t.calls)}
          note={t.errors ? `${num(t.errors)} failed` : undefined}
          tone={t.errors ? 'warn' : undefined}
        />
        <Stat label="Tokens" value={tokens(t.tokens)} note={`${tokens(t.prompt)} in, ${tokens(t.completion)} out`} />
        <Stat label="Cost" value={money(t.cost_usd)} note={t.unpriced ? `${num(t.unpriced)} with no price` : 'USD'} />
        <Stat label="Tasks" value={num(r.tasks)} />
        {t.copilot_calls > 0 && (
          <Stat label="Answered by Copilot" value={num(t.copilot_calls)} note={`saved about ${tokens(t.saved_tokens)} tokens`} tone="ok" />
        )}
      </Stats>
      <p className="muted small">
        {r.first_used ? `First used ${when(r.first_used)}, last used ${when(r.last_used)} in this period.` : null}
      </p>

      <h4 className="aiu-h">What they used it for</h4>
      <ul className="aiu-bars">
        {features.map((f) => (
          <li key={f.feature}>
            <span className="aiu-bar-label">{FEATURE[f.feature] ?? f.feature}</span>
            <span className="aiu-track" aria-hidden="true">
              <span
                className="aiu-fill"
                style={{
                  width: `${Math.max(2, Math.round((f.tokens / peak) * 100))}%`,
                }}
              />
            </span>
            <span className="aiu-bar-num">
              {num(f.calls)} · {tokens(f.tokens)}
            </span>
          </li>
        ))}
      </ul>
      {agents.length > 0 && (
        <p className="small aiu-agents">
          <span className="muted">With: </span>
          {agents.map((a, i) => (
            <span key={a.agent_id ?? i} data-no-translate>
              {i > 0 ? ', ' : ''}
              {a.name} ({num(a.calls)})
            </span>
          ))}
        </p>
      )}

      <AiLists userId={userId} w={w} k={key} />
      <p className="muted small">Opening someone&apos;s AI use and each chat is recorded in the office&apos;s audit log.</p>
    </div>
  );
}

function AiLists({ userId, w, k }: { userId: string; w: AiWhen; k: string }) {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const chats = useLoad(() => aiUsage.conversations(userId, w, asked), [k, asked]);
  const tasks = useLoad(() => aiUsage.tasks(userId, w), [k]);
  return (
    <>
      <div className="aiu-head">
        <h4 className="aiu-h">Chats</h4>
        <form
          className="aiu-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setAsked(q.trim());
          }}
        >
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search their chats"
            aria-label="Search their chats"
          />
        </form>
      </div>
      {chats.error ? (
        <ErrorNotice error={chats.error} />
      ) : !chats.data ? (
        <Loading what="their chats" />
      ) : chats.data.length === 0 ? (
        <p className="muted small">{asked ? 'No chat matches.' : 'No chats in this period.'}</p>
      ) : (
        <ul className="aiu-list">
          {chats.data.map((c) => (
            <ChatRow key={c.id} userId={userId} c={c} w={w} />
          ))}
        </ul>
      )}

      <h4 className="aiu-h">Tasks the AI did for them</h4>
      {tasks.error ? (
        <ErrorNotice error={tasks.error} />
      ) : !tasks.data ? (
        <Loading what="their tasks" />
      ) : tasks.data.length === 0 ? (
        <p className="muted small">No tasks in this period.</p>
      ) : (
        <ul className="aiu-list">
          {tasks.data.map((x) => (
            <li key={x.task_id} className="aiu-item">
              <div className="aiu-item-top">
                <b data-no-translate>{x.title || 'Untitled task'}</b>
                {x.status && <Chip tone={x.status === 'done' ? 'ok' : x.status === 'failed' ? 'crit' : 'neutral'}>{x.status}</Chip>}
              </div>
              {x.brief && (
                <p className="small aiu-quote" data-no-translate>
                  {clip(x.brief, 240)}
                </p>
              )}
              <div className="muted small">
                {x.agent_name ? <span data-no-translate>{x.agent_name} · </span> : null}
                {num(x.calls)} requests · {tokens(x.tokens)} tokens · {money(x.cost_usd)} · last {when(x.last_at)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ChatRow({ userId, c, w }: { userId: string; c: AiConversation; w: AiWhen }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="aiu-item" data-open={open || undefined}>
      <button type="button" className="aiu-chat-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="aiu-item-top">
          <b data-no-translate>{c.title || 'Chat'}</b>
          <span className="muted small">{when(c.last_at)}</span>
        </span>
        {c.first_message && (
          <span className="small aiu-quote" data-no-translate>
            “{clip(c.first_message, 200)}”
          </span>
        )}
        <span className="muted small">
          {c.agent_name ? <span data-no-translate>{c.agent_name} · </span> : null}
          {num(c.asked)} asked · {num(c.messages)} messages · {tokens(c.tokens)} tokens
        </span>
      </button>
      {open && <ChatLines userId={userId} id={c.id} w={w} />}
    </li>
  );
}

function ChatLines({ userId, id, w }: { userId: string; id: string; w: AiWhen }) {
  const d = useLoad(() => aiUsage.conversation(userId, id, w), [userId, id]);
  if (d.error) return <ErrorNotice error={d.error} />;
  if (!d.data) return <Loading what="the chat" />;
  return (
    <div className="aiu-lines">
      {d.data.more && <p className="muted small">Older messages are left out: the newest 500 are shown.</p>}
      {d.data.lines.length === 0 && <p className="muted small">No messages.</p>}
      {d.data.lines.map((l) => (
        <div key={l.id} className="aiu-line" data-role={l.role}>
          <span className="aiu-line-who">{l.role === 'user' ? 'They wrote' : 'AI'}</span>
          <span className="aiu-line-at muted">{when(l.at)}</span>
          <p data-no-translate>{l.content}</p>
        </div>
      ))}
    </div>
  );
}

/** P180m: how each agent is doing (the dream's scorecards), what it works on next, how much of
 * the recalled memory was used, and the memory core's switches. */
import { ArrowDownRightIcon, ArrowUpRightIcon, ChartLineUpIcon, SlidersHorizontalIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { EmptyState, IconTile } from "@/components/page";
import { Card, CardHeader, ListCard } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { SwitchField } from "@/components/ui/switch";
import { msg, t as tr, useT } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import {
  feedbackQuery,
  memoryKeys,
  memorySettingsQuery,
  scorecardsQuery,
  type MemorySettings,
  type Scorecard,
  type ScorecardFocus,
} from "@/lib/brain";

const SWITCHES: Array<{ key: keyof MemorySettings; label: string; hint: string }> = [
  { key: "router", label: msg("Memory router"), hint: msg("Each request gets the memory it needs: more facts for a question, procedures and past tasks for a how-to, nothing for a greeting.") },
  { key: "feedback", label: msg("Learn what memory helps"), hint: msg("Memory that agents use ranks higher; memory recalled often but never used ranks lower and loses confidence at night.") },
  { key: "episodes", label: msg("Past tasks"), hint: msg("Each finished task is kept in a few lines, and a similar new task starts with what worked and what did not.") },
  { key: "graph", label: msg("Entity pages and automatic links"), hint: msg("Pages for the companies, people and sites the facts keep naming, with what is true now and what changed, linked to every page that names them.") },
  { key: "scorecard", label: msg("Agent scorecards"), hint: msg("Every night each agent is measured and the weakest area is worked on first.") },
  { key: "shared_episodes", label: msg("Learn from each other's past tasks"), hint: msg("An agent also sees how other team agents did similar work, after its own and labelled with who did it. Never across an isolated company, and never a private assistant's or a person's own AI's work.") },
  { key: "lesson_drafts", label: msg("Lesson drafts from weak spots"), hint: msg("At night, the work behind a scorecard's weak spot is turned into draft lessons and skill repairs for you to approve in Learning > Lessons and Skills > Proposals.") },
];

const FOCUS_LABEL: Record<ScorecardFocus["area"], string> = {
  send_backs: msg("Send-backs"),
  skill: msg("Skill to repair"),
  failures: msg("Failures"),
  tool_errors: msg("Tool errors"),
  memory: msg("Unused memory"),
  cost: msg("Cost"),
};

function pct(v: number | null | undefined): string {
  return v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`;
}

function Trend({ delta, good }: { delta: number | undefined; good: "up" | "down" }) {
  if (delta === undefined || Math.abs(delta) < 0.005) return null;
  const better = good === "up" ? delta > 0 : delta < 0;
  const Icon = delta > 0 ? ArrowUpRightIcon : ArrowDownRightIcon;
  return <Icon size={13} weight="bold" className={better ? "text-ok" : "text-danger"} aria-hidden />;
}

function CardRow({ card }: { card: Scorecard }) {
  const t = useT();
  const m = card.metrics;
  if (!m) return null;
  const cells: Array<{ label: string; value: string; trend?: { key: string; good: "up" | "down" } }> = [
    { label: t("Tasks"), value: String(m.tasks) },
    { label: t("Accepted"), value: pct(m.acceptance_rate), trend: { key: "acceptance_rate", good: "up" } },
    { label: t("Sent back"), value: pct(m.send_back_rate), trend: { key: "send_back_rate", good: "down" } },
    { label: t("Tool errors"), value: pct(m.tool_error_rate), trend: { key: "tool_error_rate", good: "down" } },
    { label: t("Memory used"), value: pct(m.recall_use_rate), trend: { key: "recall_use_rate", good: "up" } },
    { label: t("Cost per task"), value: m.cost_per_task === null ? "–" : `$${m.cost_per_task.toFixed(4)}`, trend: { key: "cost_per_task", good: "down" } },
  ];
  return (
    <li className="grid min-w-0 gap-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[14px] font-medium">{card.agent}</span>
        <span className="text-[12px] text-muted">{t("Last {days} days", { days: m.window_days })}</span>
      </div>
      <dl className="grid grid-cols-3 gap-x-4 gap-y-1.5 sm:grid-cols-6">
        {cells.map((c) => (
          <div key={c.label} className="grid min-w-0 gap-0.5">
            <dt className="truncate text-[11.5px] text-muted">{c.label}</dt>
            <dd className="flex items-center gap-1 text-[13.5px] font-medium tabular">
              {c.value}
              {c.trend ? <Trend delta={m.trend?.[c.trend.key]} good={c.trend.good} /> : null}
            </dd>
          </div>
        ))}
      </dl>
      {card.focus.length ? (
        <ul className="grid gap-1">
          {card.focus.map((f) => (
            <li key={f.area} className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <Pill tone={f.area === "skill" || f.area === "send_backs" ? "warn" : "info"}>{t(FOCUS_LABEL[f.area])}</Pill>
              <span className="min-w-0 break-words text-muted">{f.why}{f.action ? ` · ${f.action}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ScorecardsTab({ canManage }: { canManage: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const settings = useQuery(memorySettingsQuery);
  const cards = useQuery(scorecardsQuery);
  const fb = useQuery(feedbackQuery);
  const save = useMutation({
    mutationFn: (patch: Partial<MemorySettings>) => api<MemorySettings>("/api/brain/memory-settings", "PUT", patch),
    onSuccess: (next) => {
      qc.setQueryData(memoryKeys.settings, next);
      toast.success(tr("Saved."));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <Card>
        <CardHeader icon={<IconTile icon={ChartLineUpIcon} size="sm" tone="accent" />} title={t("How the agents are improving")}
          description={fb.data && fb.data.items
            ? t("Of {items} things recalled in the last 7 days, {used} were used ({pct}).", { items: fb.data.items, used: fb.data.used, pct: pct(fb.data.use_rate) })
            : t("Written every night by the dream, from finished tasks and what people said about them.")} />
        {cards.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div>
          : cards.error ? <p role="alert" className="px-4 py-3 text-danger">{errorMessage(cards.error)}</p>
          : cards.data && cards.data.some((c) => c.metrics) ? (
            <ListCard>{cards.data.map((c) => <CardRow key={c.agent_id} card={c} />)}</ListCard>
          ) : (
            <EmptyState icon={ChartLineUpIcon} title={t("No scorecards yet")}
              body={t("The nightly dream writes one for each agent that worked, with what to improve next.")} />
          )}
      </Card>
      <Card>
        <CardHeader icon={<IconTile icon={SlidersHorizontalIcon} size="sm" tone="violet" />} title={t("Memory core")}
          description={canManage ? t("Each part is on unless you switch it off.") : t("Only people who manage the brain can change these.")} />
        <div className="grid gap-4 px-4 py-4 sm:px-5">
          {settings.data ? SWITCHES.map((s) => (
            <SwitchField key={s.key} label={t(s.label)} hint={t(s.hint)} checked={settings.data[s.key]}
              disabled={!canManage || save.isPending} onCheckedChange={(v) => save.mutate({ [s.key]: v })} />
          )) : <Skeleton className="h-40" />}
        </div>
      </Card>
    </div>
  );
}

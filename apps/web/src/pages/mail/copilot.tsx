/** P147: "Microsoft 365 Copilot" on the Microsoft 365 page: whether the person's plain questions
 * to their own AI go to Copilot first (free with their Copilot licence) and, when not, the one
 * thing to do: Allow Copilot (a reconnect that asks for Copilot's permissions), check the licence
 * again, or wait while Microsoft asks to slow down. Shown once an owner switched Copilot first on
 * (AI Engine > Settings).
 * P179c: says exactly why when it is not ready: a personal-only account (add the work one), a
 * work account without the Microsoft 365 Copilot licence (Copilot Chat, the free one, has no API
 * for other apps: the office's AI engines answer), or the permissions the admin must grant. */
import { ArrowClockwiseIcon, CheckCircleIcon, ShieldCheckIcon, SparkleIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { msg, useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import {
  copilotStatusQuery,
  refreshCopilotStatus,
  startCopilotConnect,
  type CopilotState,
  type CopilotStatus,
  type MicrosoftAccount,
} from "@/lib/microsoft";
import { cn } from "@/lib/utils";

const LOOK: Record<CopilotState, { pill: string; tone: "ok" | "warn" | "neutral"; text: string }> = {
  ready: {
    pill: msg("Ready"),
    tone: "ok",
    text: msg("Your plain questions to your AI (summaries, drafts, translations, explanations) go to Microsoft 365 Copilot first, free with your licence. Bigger work uses the office's AI engine."),
  },
  no_scope: {
    pill: msg("Needs permission"),
    tone: "warn",
    text: msg("Allow Copilot once. Your Microsoft 365 admin must have approved the Copilot permissions for this app first."),
  },
  no_licence: {
    pill: msg("No licence"),
    tone: "neutral",
    text: msg("{email} has no Microsoft 365 Copilot licence. It has Microsoft 365 Copilot Chat (the free one), which Microsoft does not offer to other apps, so your AI uses the office's own AI engines. A Microsoft 365 Copilot licence from your admin turns it on here."),
  },
  throttled: {
    pill: msg("Paused"),
    tone: "warn",
    text: msg("Microsoft asked to slow down. The office's AI engine answers until {time}."),
  },
  no_microsoft: {
    pill: msg("Not available"),
    tone: "neutral",
    text: msg("Copilot needs a Microsoft 365 work account. If you sign in with a personal email, add your work account with Add another Microsoft account."),
  },
};

/** P179c: the reason in more detail than the state alone says. */
function detail(s: CopilotStatus): string {
  if (s.state === "no_microsoft" && s.personal_only)
    return msg("Your Microsoft account here is a personal one (Outlook.com, Hotmail). Microsoft lets other apps use Microsoft 365 Copilot only with a work or school account, so the Copilot of a personal account cannot be used here. Add your work account with Add another Microsoft account, then allow Copilot on it. Until then your AI uses the office's AI engines.");
  if (s.state === "no_licence" && s.licensed !== false)
    return msg("The Microsoft 365 Copilot licence of {email} could not be checked just now. Your AI uses the office's AI engines meanwhile.");
  if (s.state === "no_scope" && s.missing && s.missing.length > 0)
    return msg("Press Allow Copilot once for {email}. If Microsoft asks for admin approval, your Microsoft 365 admin must grant these delegated Microsoft Graph permissions to this app (Microsoft Entra admin center > App registrations > API permissions > Grant admin consent): {scopes}.");
  if (s.state === "no_scope")
    return msg("Microsoft refused Copilot for {email}. Press Allow Copilot again; if it still fails, your Microsoft 365 admin must check this app's Copilot permissions in Microsoft Entra.");
  return (LOOK[s.state] ?? LOOK.no_licence).text;
}

function clock(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function CopilotStatusRow({ account }: { account: MicrosoftAccount }) {
  const t = useT();
  const qc = useQueryClient();
  // P168: people whose main account is personal use the work account they connected beside it.
  const status = useQuery(copilotStatusQuery);
  const allow = useMutation({
    mutationFn: () => startCopilotConnect(status.data?.account_id),
    onSuccess: (r) => { window.location.href = r.url; },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const recheck = useMutation({
    mutationFn: refreshCopilotStatus,
    onSuccess: (d) => qc.setQueryData(copilotStatusQuery.queryKey, d),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (status.isPending) return <Skeleton className="h-14" />;
  if (status.isError || !status.data.on) return null; // an older server, or the owner left it off
  // P179c: a personal-only account is told why and what to do (no longer hidden); an older
  // server that does not say so keeps it hidden as before.
  if (account.personal && status.data.state === "no_microsoft" && !status.data.personal_only) return null;
  const s = status.data;
  const look = LOOK[s.state] ?? LOOK.no_licence;
  const until = clock(s.until);
  return (
    <div data-guide="mail.copilot"
      className={cn("flex flex-wrap items-start gap-3 rounded-[var(--radius-md)] border px-3 py-2.5", s.state === "ready" ? "border-border" : "border-dashed border-warn/40 bg-warn/5")}>
      <SparkleIcon size={18} weight="duotone" className={cn("mt-0.5 shrink-0", s.state === "ready" ? "text-info" : "text-muted")} />
      <span className="grid min-w-0 flex-1 basis-64 gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-medium">
          {t("Microsoft 365 Copilot")}
          <Pill tone={look.tone} className="py-0 text-[11.5px]">
            {s.state === "ready" ? <CheckCircleIcon size={11} weight="fill" /> : null}
            {s.state === "throttled" && until ? t("Paused (busy until {time})", { time: until }) : t(look.pill)}
          </Pill>
        </span>
        <span className="text-[12.5px] break-words text-muted">
          {t(detail(s), { time: until || "-", email: s.email || t("Your account"), scopes: (s.missing ?? []).join(", ") })}
        </span>
        {s.reason && s.state !== "ready" ? (
          <span className="text-[11.5px] break-words text-muted">{t("Microsoft said: {reason}", { reason: s.reason })}</span>
        ) : null}
        {s.state === "ready" && s.use_retrieval ? (
          <span className="flex items-start gap-1.5 text-[12px] text-muted">
            <ShieldCheckIcon size={14} className="mt-0.5 shrink-0 text-ok" />
            {t("Your AI can also search your SharePoint and OneDrive files through Copilot, only what you can already open.")}
          </span>
        ) : null}
      </span>
      {s.state === "no_scope" ? (
        <Button size="sm" variant="outline" loading={allow.isPending} onClick={() => allow.mutate()}>
          <SparkleIcon size={14} /> {t("Allow Copilot")}
        </Button>
      ) : s.state === "no_licence" ? (
        <Button size="sm" variant="ghost" loading={recheck.isPending} onClick={() => recheck.mutate()}>
          <ArrowClockwiseIcon size={14} /> {t("Check again")}
        </Button>
      ) : null}
    </div>
  );
}

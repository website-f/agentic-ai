/** P118 (Fitri, 19 Nov 2026: personal and work email tabs; a shared work email many people use):
 * which of the person's own Microsoft accounts the Microsoft 365 page shows. The main account
 * (their sign-in, their AI, Teams and Prima) first, then extra ones: personal, or a shared work
 * mailbox, marked "Shared with N" when others here connected it too. "Add another Microsoft
 * account" connects one more. The pick is remembered on this device and only applies on this
 * page; everywhere else uses the main account. */
import { BriefcaseIcon, CaretDownIcon, CheckIcon, EnvelopeSimpleIcon, PlusIcon, TrashIcon, UserIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { ResponsiveDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import {
  addSharedMailbox,
  getSharedMailboxes,
  myMailboxesQuery,
  nameMsAccount,
  removeMsAccount,
  removeSharedMailbox,
  sharedMailboxesKey,
  startAnotherConnect,
  startSharedMailConnect,
  type MsAccount,
  type SharedMailboxes,
} from "@/lib/microsoft";
import { meQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { refreshMsAccounts, useMailboxPick } from "./mailbox-pick";
import { SHARED_MAILBOXES_SHOWN } from "@/lib/shared-mailboxes-flag";

/** "Work", "Personal", "Shared" or the person's own word. */
export function useKindOf() {
  const t = useT();
  // P143a: a personal Microsoft account (Outlook.com, Hotmail) is Personal, even as the main one.
  return (a: MsAccount) => a.label || (a.consumer ? t("Personal") : a.primary || a.kind === "work" ? t("Work") : a.shared_with > 0 ? t("Shared") : t("Personal"));
}

/** P143a (owner, 27 Nov 2026: "Outlook personal accounts can't be found in Microsoft 365 in their
 * Calendar tab"): the Calendar tab names whose calendar it shows and lists each of the person's own
 * connected Microsoft accounts, work and personal (Outlook.com, Hotmail), main or extra. Picking
 * one is the same pick as the account menu beside the title (./mailbox-pick.ts). */
export function CalendarAccountPicker({ accounts, shownId, onPick }: {
  accounts: MsAccount[];
  /** The account shown now; null: none yet (the main one is not connected). */
  shownId: string | null;
  onPick: (a: MsAccount) => void;
}) {
  const t = useT();
  const kindOf = useKindOf();
  return (
    <div role="radiogroup" aria-label={t("Which calendar")} className="flex min-w-0 flex-wrap gap-1.5">
      {accounts.map((a) => {
        const on = a.id === shownId;
        return (
          <button key={a.id} type="button" role="radio" aria-checked={on} onClick={() => onPick(a)}
            className={cn("flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-[12.5px] transition-colors focus-visible:ring-3 focus-visible:ring-accent/25 focus-visible:outline-none",
              on ? "border-accent/50 bg-accent-soft text-accent" : "border-border bg-surface hover:border-accent/40")}>
            {a.consumer || (!a.primary && a.kind !== "work") ?<UserIcon size={14} className="shrink-0" /> : <BriefcaseIcon size={14} className="shrink-0" />}
            <span className="shrink-0 font-medium">{kindOf(a)}</span>
            <span className={cn("min-w-0 truncate", on ? "text-accent/80" : "text-muted")}>{a.email}</span>
          </button>
        );
      })}
    </div>
  );
}

/** P122: the pick itself lives in ./mailbox-pick.ts (shared with the Work / Personal tabs), and
 * the accounts come with the page's one list of mailboxes (no second request). */
export function AccountSwitcher() {
  const t = useT();
  const qc = useQueryClient();
  const kindOf = useKindOf();
  const { data: me } = useSuspenseQuery(meQuery);
  const accounts = useQuery(myMailboxesQuery);
  const picked = useMailboxPick((s) => s.ms);
  const pickMs = useMailboxPick((s) => s.pickMs);
  const box = useMailboxPick((s) => s.box);
  const pickBox = useMailboxPick((s) => s.pickBox);
  const [removing, setRemoving] = useState<MsAccount | null>(null);
  const [adding, setAdding] = useState(false);
  const [unsharing, setUnsharing] = useState<string | null>(null);
  const list = (accounts.data?.accounts ?? []).filter((a) => a.connected);
  const current = list.find((a) => a.id === picked && !a.primary) ?? list.find((a) => a.primary) ?? null;
  // P163: the shared mailboxes added under the account shown (read with its own sign-in).
  const shared = useQuery({
    queryKey: sharedMailboxesKey(current?.id ?? null),
    queryFn: getSharedMailboxes,
    enabled: !!current && SHARED_MAILBOXES_SHOWN,
    staleTime: 60_000,
  });
  const boxes = SHARED_MAILBOXES_SHOWN ? shared.data?.items ?? [] : [];
  const shownBox = box && boxes.some((b) => b.address === box) ? box : null;
  useEffect(() => {
    // A mailbox removed (or no longer in the list): back to the account's own mail.
    if (box && (!SHARED_MAILBOXES_SHOWN || (shared.data && !shownBox))) pickBox(null);
  }, [box, shared.data, shownBox, pickBox]);
  useEffect(() => {
    // Back from "Allow shared mailboxes": the add dialog opens again by itself.
    const q = new URLSearchParams(window.location.search);
    if (SHARED_MAILBOXES_SHOWN && q.get("shared") === "1" && q.get("ms") === "connected") setAdding(true);
  }, []);
  const pick = (a: MsAccount) => pickMs(a.primary ? null : a.id);
  const add = useMutation({
    mutationFn: startAnotherConnect,
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rename = useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) => nameMsAccount(id, label),
    onSuccess: () => refreshMsAccounts(qc),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!current) return null;
  const KindIcon = shownBox ? EnvelopeSimpleIcon : current.shared_with > 0 ? UsersThreeIcon : UserIcon;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" aria-label={t("Which account")}
            className="flex min-w-0 max-w-[16rem] items-center gap-1.5 rounded-full border border-border bg-surface-2/60 py-1 pr-2 pl-2.5 text-left text-[12.5px] transition-colors hover:border-accent/40">
            <KindIcon size={14} className="shrink-0 text-accent" />
            <span className="shrink-0 font-medium">{shownBox ? t("Shared mailbox") : kindOf(current)}</span>
            <span className="min-w-0 truncate text-muted max-sm:hidden">{shownBox ?? current.email}</span>
            <CaretDownIcon size={12} weight="bold" className="shrink-0 text-muted" />
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-80">
          <MenuLabel>{t("Your Microsoft accounts")}</MenuLabel>
          {(["work", "personal"] as const).map((kind) => {
            const group = list.filter((a) => (a.kind ?? (a.primary ? "work" : "personal")) === kind);
            if (!group.length) return null;
            return (
              <Fragment key={kind}>
                <p className="px-2.5 pt-1.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">{kind === "work" ? t("Work") : t("Personal")}</p>
                {group.map((a) => <AccountItem key={a.id} a={a} on={a.id === current.id && !shownBox} onPick={() => pick(a)} />)}
              </Fragment>
            );
          })}
          {SHARED_MAILBOXES_SHOWN ? (<>
          <MenuSeparator />
          <MenuLabel>{t("Shared mailboxes of {email}", { email: current.email })}</MenuLabel>
          {boxes.map((b) => (
            <MenuItem key={b.address} onSelect={() => pickBox(b.address)} className={cn(shownBox === b.address && "bg-accent-soft/50")}>
              <EnvelopeSimpleIcon size={15} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate" data-no-translate>{b.address}</span>
              {shownBox === b.address ? <CheckIcon size={15} weight="bold" className="shrink-0 text-accent" /> : null}
            </MenuItem>
          ))}
          <MenuItem icon={<PlusIcon />} onSelect={() => setAdding(true)}>{t("Add a shared mailbox")}</MenuItem>
          {shownBox ? (
            <MenuItem danger icon={<TrashIcon />} onSelect={() => setUnsharing(shownBox)}>{t("Remove this shared mailbox")}</MenuItem>
          ) : null}
          </>) : null}
          {!current.primary && !shownBox ? (
            <>
              <MenuSeparator />
              <MenuLabel>{t("Call this account")}</MenuLabel>
              {[t("Personal"), t("Shared"), t("Work")].map((w) => (
                <MenuItem key={w} onSelect={() => rename.mutate({ id: current.id, label: w })}>
                  <span className="flex-1">{w}</span>
                  {current.label === w ? <CheckIcon size={14} className="text-accent" /> : null}
                </MenuItem>
              ))}
              <MenuItem danger icon={<TrashIcon />} onSelect={() => setRemoving(current)}>{t("Remove this account")}</MenuItem>
            </>
          ) : null}
          <MenuSeparator />
          <MenuItem icon={<PlusIcon />} disabled={add.isPending} onSelect={() => add.mutate()}>{t("Add another Microsoft account")}</MenuItem>
          <p className="px-2.5 pt-1 pb-2 text-[11.5px] leading-snug text-muted">
            {t("You always sign in with {email}. Your AI, Teams and Prima use your main account.", { email: me.user.email })}
          </p>
        </MenuContent>
      </Menu>
      {SHARED_MAILBOXES_SHOWN ? <SharedMailboxDialog
        open={adding}
        onOpenChange={setAdding}
        accountEmail={current.email}
        accountId={current.id}
        personal={shared.data?.personal ?? !!current.consumer}
        allowed={shared.data?.allowed ?? false}
        onAdded={(address, fresh) => {
          qc.setQueryData(sharedMailboxesKey(current.id), fresh);
          pickBox(address);
        }}
      /> : null}
      <ConfirmDialog
        open={!!unsharing}
        onOpenChange={(o) => !o && setUnsharing(null)}
        title={t("Remove {email}?", { email: unsharing ?? "" })}
        body={t("It stops showing here. Nothing changes in the mailbox or in who may open it.")}
        confirmLabel={t("Remove")}
        danger
        onConfirm={async () => {
          if (!unsharing) return;
          try {
            const fresh = await removeSharedMailbox(unsharing);
            qc.setQueryData(sharedMailboxesKey(current.id), fresh);
            pickBox(null);
          } catch (e) {
            toast.error(errorMessage(e));
          }
          setUnsharing(null);
        }}
      />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t("Remove {email}?", { email: removing?.email ?? "" })}
        body={t("Its mail stops showing here and the office forgets its sign-in. Nothing is deleted in the mailbox itself.")}
        confirmLabel={t("Remove")}
        danger
        onConfirm={async () => {
          if (!removing) return;
          await removeMsAccount(removing.id);
          pickMs(null);
          setRemoving(null);
          refreshMsAccounts(qc);
        }}
      />
    </>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** P163: add a shared mailbox the person was given in Exchange (e.g. systemdeveloper@... under
 * system.dev@...). Microsoft is asked once to allow shared mailboxes; then the address is opened
 * with their own sign-in and kept only when it opens. */
function SharedMailboxDialog({ open, onOpenChange, accountEmail, accountId, personal, allowed, onAdded }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountEmail: string;
  /** P168: the account shown: "Allow shared mailboxes" signs in again this one (main or extra). */
  accountId: string;
  personal: boolean;
  allowed: boolean;
  onAdded: (address: string, fresh: SharedMailboxes) => void;
}) {
  const t = useT();
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const allow = useMutation({
    mutationFn: () => startSharedMailConnect(accountId),
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => setError(errorMessage(e)),
  });
  const addWork = useMutation({
    mutationFn: startAnotherConnect,
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e) => setError(errorMessage(e)),
  });
  const add = useMutation({
    mutationFn: (a: string) => addSharedMailbox(a),
    onSuccess: (fresh, a) => {
      toast.success(t("{email} added. Its mail shows here now.", { email: a.toLowerCase() }));
      onAdded(a.toLowerCase(), fresh);
      setAddress("");
      setError(null);
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const a = address.trim();
    if (!EMAIL_RE.test(a)) {
      setError(t("Type the shared mailbox's full email address."));
      return;
    }
    add.mutate(a);
  };
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setError(null);
        onOpenChange(o);
      }}
      title={t("Add a shared mailbox")}
      description={t("A shared mailbox you were given in Microsoft 365, opened with your own sign-in ({email}).", { email: accountEmail })}
      footer={
        personal ? (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Cancel")}</Button>
            <Button disabled={addWork.isPending} onClick={() => addWork.mutate()}>{t("Add your work account")}</Button>
          </>
        ) : allowed ? (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Cancel")}</Button>
            <Button type="submit" form="add-shared-mailbox" disabled={add.isPending || !address.trim()}>
              {add.isPending ? t("Checking…") : t("Add")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Cancel")}</Button>
            <Button disabled={allow.isPending} onClick={() => allow.mutate()}>{t("Allow shared mailboxes")}</Button>
          </>
        )
      }
    >
      {personal ? (
        <div className="grid gap-2 text-[13.5px]">
          <p>{t("{email} is a personal Microsoft account. A company's shared mailbox opens only with a work account.", { email: accountEmail })}</p>
          <p className="text-muted">{t("Add your work account (the one the shared mailbox was given to), then add the shared mailbox under it.")}</p>
          {error ? <p className="text-[12.5px] text-danger">{error}</p> : null}
        </div>
      ) : allowed ? (
        <form id="add-shared-mailbox" onSubmit={submit} className="grid gap-3">
          <Field
            label={t("Shared mailbox email")}
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="systemdeveloper@company.com"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            error={error ?? undefined}
            hint={t("It is checked with Microsoft now: it is added only if {email} can open it.", { email: accountEmail })}
            autoFocus
          />
        </form>
      ) : (
        <div className="grid gap-2 text-[13.5px]">
          <p>{t("First allow this app to open the shared mailboxes you were given. Microsoft asks you once, then you come back here to type the address.")}</p>
          <p className="text-muted">{t("Your own mail keeps working as it is.")}</p>
          {error ? <p className="text-[12.5px] text-danger">{error}</p> : null}
        </div>
      )}
    </ResponsiveDialog>
  );
}

function AccountItem({ a, on, onPick }: { a: MsAccount; on: boolean; onPick: () => void }) {
  const t = useT();
  const kindOf = useKindOf();
  return (
    <MenuItem onSelect={onPick} className={cn(on && "bg-accent-soft/50")}>
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="font-medium">{kindOf(a)}</span>
          {a.primary ? <span className="rounded-sm bg-surface-2 px-1 text-[11px] text-muted">{t("Main account")}</span> : null}
          {a.shared_with > 0 ? <span className="rounded-sm bg-warn/12 px-1 text-[11px] text-warn">{t("Shared with {n}", { n: a.shared_with })}</span> : null}
        </span>
        <span className="truncate text-[12px] text-muted">{a.email}</span>
      </span>
      {on ? <CheckIcon size={15} weight="bold" className="shrink-0 text-accent" /> : null}
    </MenuItem>
  );
}

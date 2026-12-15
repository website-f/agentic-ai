import { CaretDownIcon, SignInIcon } from "@phosphor-icons/react";
import { useQuery, useQueryClient, useSuspenseQuery, type QueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";

import { LanguageSwitch } from "@/components/language-switch";
import { EmailSignInForm, ResetPasswordForm } from "@/components/sign-in-emails";
import { CodeInput, RecoveryInput, TwoFactorSetup } from "@/components/two-factor";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { useT } from "@/i18n";
import { api, ApiError } from "@/lib/api";
import { isNativeApp } from "@/lib/native";
import { keys, meQuery } from "@/lib/queries";
import { safeNext } from "@/lib/search";
import { startsInPrima } from "@/lib/start-in-prima";
import { ssoKey, type SsoOptions } from "@/lib/signin-emails";
import { lastLoginPath, rememberLoginPath, staffQuery, type LoginPath } from "@/lib/staff";
import { staffOnly } from "@/lib/twin";
import { isChallenge, type TwoFactorChallenge } from "@/lib/two-factor";
import type { Me } from "@/lib/types";
import { useSignOut } from "@/lib/use-sign-out";
import { cn } from "@/lib/utils";

/** P201 (Fitri, 16 Dec 2026: "when it loads it should be Prima first, not Agentic first"): the sign-in pages wear
 * Prima's own sign-in look (as on Prima's staging site): the Prima mark, the language, "Sign in", Microsoft first. */
function PrimaMark() {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-white text-[19px] font-bold text-[#0b1220] shadow-[0_6px_18px_rgba(0,0,0,.35)]">P</span>
      <span className="min-w-0 leading-tight">
        <span className="block text-[18px] font-semibold tracking-tight text-white">Prima Secure App</span>
        <span className="block text-[12.5px] text-white/60">PWVSB Security Group</span>
      </span>
    </div>
  );
}

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div
      className="prima-auth dark relative grid min-h-dvh place-items-center bg-[#000] px-5 text-white sm:px-8"
      style={{ paddingTop: "max(3rem, env(safe-area-inset-top))", paddingBottom: "max(3rem, env(safe-area-inset-bottom))" }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(10,132,255,.16),transparent_70%)]" />
      <div className="relative w-full max-w-[34rem]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PrimaMark />
          <LanguageSwitch signedIn={false} />
        </div>
        <h1 className="mt-10 text-[34px] leading-[1.1] font-bold tracking-tight text-balance">{title}</h1>
        <p className="mt-3 mb-7 max-w-[60ch] text-[15px] leading-relaxed text-white/65">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}


function useAuthSubmit<T>(
  path: string,
  onDone: (me: Me) => void | Promise<void>,
  // P57: the password was right and the account uses two-step sign-in: a code comes next.
  onChallenge?: (c: TwoFactorChallenge) => void,
) {
  const t = useT();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const submit = async (body: T) => {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    setFields({});
    try {
      const res = await api<Me | TwoFactorChallenge>(path, "POST", body);
      if (isChallenge(res)) {
        onChallenge?.(res);
        return;
      }
      qc.setQueryData(keys.me, res);
      qc.setQueryData(keys.setup, { needs_setup: false });
      await onDone(res);
    } catch (e) {
      if (e instanceof ApiError) {
        setFields(e.fields);
        setErrorCode(e.code);
        setError(Object.keys(e.fields).length ? null : e.message);
      } else {
        setError(t("Something went wrong."));
      }
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, errorCode, fields, submit };
}

function formValues(e: FormEvent<HTMLFormElement>): Record<string, string> {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
}

export function SetupPage() {
  const t = useT();
  const navigate = useNavigate();
  const { busy, error, fields, submit } = useAuthSubmit("/api/auth/setup", () => {
    toast.success(t("Workspace created. Welcome in."));
    navigate({ to: "/" });
  });
  return (
    <AuthLayout title={t("Set up your workspace")} subtitle={t("You become the owner. You can add teammates after this.")}>
      <form className="grid gap-4" onSubmit={(e) => submit(formValues(e))} noValidate>
        <Field label={t("Workspace name")} name="workspace_name" required autoComplete="organization" placeholder={t("e.g. Maju Holdings")} error={fields.workspace_name} />
        <Field label={t("Your name")} name="name" required autoComplete="name" error={fields.name} />
        <Field label={t("Email")} name="email" type="email" required autoComplete="email" error={fields.email} />
        <Field label={t("Password")} name="password" type="password" required autoComplete="new-password" hint={t("At least 10 characters.")} error={fields.password} />
        <FormError message={error} />
        <Button type="submit" size="lg" loading={busy} className="mt-1">
          {t("Create workspace")}
        </Button>
      </form>
    </AuthLayout>
  );
}

/** Where a person goes after signing in (P19): staff who chose "I'm staff" hire their AI
 * worker first, if they have not yet; then everyone lands on their own workspace (P26),
 * unless they were on their way somewhere. */
async function landing(qc: QueryClient, me: Me, path: LoginPath, next?: string): Promise<string> {
  // Only an in-app path: "//host", "/\host" or a full URL never sends a person off-site.
  const wanted = safeNext(next, "") || undefined;
  // P99: a Prima-only person goes straight to Prima (the page sends them on to /prima/).
  if (me.access === "prima_only") return "/prima-only";
  // P201: Prima first: everyone who has Prima opens on it after signing in, unless they were on their way somewhere.
  if (startsInPrima(me)) return wanted && wanted !== "/" ? wanted : "/prima";
  if (path === "staff" && staffOnly(me.permissions)) {
    try {
      const s = await qc.fetchQuery(staffQuery);
      return s.onboarding.done ? (wanted ?? "/workspace") : "/welcome";
    } catch {
      return wanted ?? "/workspace";
    }
  }
  return wanted ?? "/workspace";
}

export function LoginPage() {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const search = useSearch({ strict: false }) as { next?: string; sso?: "done" | "code"; sso_error?: string };
  const [path] = useState<LoginPath>(lastLoginPath);
  const [challenge, setChallenge] = useState<{ token: string; email: string } | null>(() => ssoChallenge(search.sso));
  const [email, setEmail] = useState("");
    const signedIn = async (me: Me) => {
    rememberLoginPath(path);
    if (me.user.must_change_password) navigate({ to: "/change-password" });
    else if (me.user.two_factor_setup_required) navigate({ to: "/two-step-setup" });
    else navigate({ to: await landing(qc, me, path, search.next) });
  };
  const { busy, error, errorCode, fields, submit } = useAuthSubmit("/api/auth/login", signedIn, (c) => setChallenge({ token: c.challenge, email }));
  const finishing = useSsoDone(search.sso === "done", signedIn);
  const loginForm = useRef<HTMLFormElement>(null);
  // P92: "Email me a sign-in password" (first sign-in or a forgotten password), when offered.
  const sso = useQuery({ queryKey: ssoKey, queryFn: () => api<SsoOptions>("/api/auth/sso"), staleTime: 60_000 });
  const emailOn = !!sso.data?.email_signin;
  const [emailing, setEmailing] = useState<false | "password" | "reset">(false);
  const startEmailing = (how: "password" | "reset" = "password") => {
    const typed = loginForm.current?.elements.namedItem("email") as HTMLInputElement | null | undefined;
    setEmail(typed?.value.trim() ?? email);
    setEmailing(how);
  };
  if (challenge) {
    return <CodeStep challenge={challenge.token} email={challenge.email} onDone={signedIn} onBack={() => setChallenge(null)} />;
  }
  if (finishing) {
    return (
      <AuthLayout title={t("Signing you in")} subtitle={t("Microsoft confirmed it is you. Opening Prima…")}>
        <div className="grid place-items-center py-6"><span className="size-6 animate-spin rounded-full border-2 border-accent border-t-transparent" /></div>
      </AuthLayout>
    );
  }
  if (emailing === "reset") {
    return (
      <AuthLayout title={t("Reset your password")} subtitle={t("We email you a 6-digit code. Enter it with your new password. This is your Agentic Office password, not your email password.")}>
        <ResetPasswordForm initialEmail={email} onBack={() => setEmailing(false)}
          onDone={(e) => { setEmail(e); setEmailing(false); }} />
      </AuthLayout>
    );
  }
  if (emailing) {
    return (
      <AuthLayout title={t("Email me a sign-in password")} subtitle={t("For your first sign-in, or if you forgot your password. We email you a temporary password.")}>
        <EmailSignInForm initialEmail={email} onBack={() => setEmailing(false)} />
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={t("Sign in")}
      subtitle={t("Use your company Microsoft 365 account. Microsoft may ask for a second sign-in step (MFA).")}
    >
      <MicrosoftSignIn staff next={search.next} error={search.sso_error} form={loginForm} />
      {/* P201: the office's own password and emailed codes stay, folded under Microsoft (as Prima keeps Microsoft first). */}
      <details className="group mt-2 rounded-[14px] border border-white/10 bg-white/[.04] open:bg-white/[.06]" open={!!fields.email || !!fields.password || !!error}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[14.5px] font-medium text-white/80 hover:text-white [&::-webkit-details-marker]:hidden">
          {t("Sign in with email and password")}
          <CaretDownIcon size={16} weight="bold" className="shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <form
          ref={loginForm}
          className="grid gap-4 px-4 pt-1 pb-5 [&_input]:h-12 [&_input]:text-[16px]"
          onSubmit={(e) => {
            const v = formValues(e);
            setEmail(v.email ?? "");
            submit(v);
          }}
          noValidate
        >
          <Field label={t("Email")} name="email" type="email" required autoComplete="username" inputMode="email" error={fields.email} defaultValue={email} key={email} />
          <Field label={t("Password")} name="password" type="password" required autoComplete="current-password" error={fields.password} />
          <FormError message={error} />
          {emailOn && errorCode === "bad_credentials" ? (
            <p role="status" className="rounded-[10px] border border-[#0a84ff]/30 bg-[#0a84ff]/10 px-3 py-2 text-[13px]">
              {t("First time here? If your account is new, we have emailed a temporary password to you. Check your inbox (and Junk).")}
            </p>
          ) : null}
          <Button type="submit" size="lg" loading={busy} className="mt-1 h-12 rounded-[12px] bg-[#0a84ff] text-[16px] text-white hover:bg-[#0a84ff]/90">
            {!busy ? <SignInIcon size={17} weight="bold" /> : null} {t("Sign in")}
          </Button>
          {emailOn ? (
            <div className="grid justify-items-center gap-0.5 text-center">
              <button type="button" onClick={() => startEmailing("reset")} className="min-h-10 px-2 text-[13.5px] font-medium text-[#4da3ff] hover:underline">
                {t("Forgot your password? Reset it with a code")}
              </button>
              <button type="button" onClick={() => startEmailing("password")} className="min-h-10 px-2 text-[13.5px] font-medium text-[#4da3ff] hover:underline">
                {t("First time here? Email me a sign-in password")}
              </button>
            </div>
          ) : (
            <p className="text-center text-[12.5px] text-white/55">{t("Forgot your password? Ask an admin or your manager to reset it.")}</p>
          )}
        </form>
      </details>
    </AuthLayout>
  );
}

// ---------------------------------------------------------------- P63 Sign in with Microsoft

/** Back from Microsoft with the two-step code still to enter: the challenge is in the address's
 * fragment (never sent to a server), read once and cleared from the address bar. */
function ssoChallenge(sso: string | undefined): { token: string; email: string } | null {
  if (sso !== "code" || typeof window === "undefined") return null;
  const h = new URLSearchParams(window.location.hash.slice(1));
  const token = h.get("mfa");
  if (!token) return null;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return { token, email: h.get("email") ?? "" };
}

/** Back from Microsoft signed in: read who it is, then land them as a password sign-in does. */
function useSsoDone(on: boolean, signedIn: (me: Me) => Promise<void>): boolean {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(on);
  const started = useRef(false);
  useEffect(() => {
    if (!on || started.current) return;
    started.current = true;
    qc.fetchQuery({ ...meQuery, staleTime: 0 })
      .then(async (me) => {
        qc.setQueryData(keys.me, me);
        await signedIn(me);
      })
      .catch(() => setBusy(false));
  }, [on, qc, signedIn]);
  return busy;
}

/** The Microsoft logo, as Microsoft's sign-in button guidelines show it. */
function MicrosoftLogo() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 21 21">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

/** One button: Microsoft's own sign-in (with its multi-factor), then back here signed in. The
 * email typed above it, if any, picks the office and fills Microsoft's account box. */
function MicrosoftSignIn({ staff, next, error, form }: {
  staff: boolean; next?: string; error?: string; form: RefObject<HTMLFormElement | null>;
}) {
  const emailInput = () => form.current?.elements.namedItem("email") as HTMLInputElement | null | undefined;
  const t = useT();
  // P104: not in the phone app yet (Microsoft's page would sign in the phone's browser, not the app).
  const app = isNativeApp();
  const sso = useQuery({ queryKey: ["auth", "sso"], queryFn: () => api<{ microsoft: boolean }>("/api/auth/sso"), staleTime: 60_000, enabled: !app });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(error ?? null);
  if (app || !sso.data?.microsoft) return problem ? <div className="mb-4"><FormError message={problem} /></div> : null;
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await api<{ url: string }>("/api/auth/microsoft/start", "POST", {
        email: emailInput()?.value.trim() ?? "",
        next: safeNext(next, ""),
      });
      window.location.href = r.url;
    } catch (e) {
      setBusy(false);
      setProblem(e instanceof ApiError ? e.message : t("Something went wrong."));
      if (e instanceof ApiError && e.code === "email_needed") emailInput()?.focus();
    }
  };
  return (
    <div className="mb-5 grid gap-4">
      <Button type="button" size="lg" loading={busy} onClick={() => void go()} className={cn("h-13 gap-2.5 rounded-[12px] bg-[#0064d2] text-[16px] font-semibold text-white shadow-[0_8px_24px_rgba(0,100,210,.35)] hover:bg-[#0a72e6]", staff && "min-h-12")}>
        {!busy ? <MicrosoftLogo /> : null} {t("Sign in with Microsoft")}
      </Button>
      <FormError message={problem} />
    </div>
  );
}

/** P57: the second step of signing in: a code from the authenticator app, or a recovery code. */
function CodeStep({ challenge, email, onDone, onBack }: { challenge: string; email: string; onDone: (me: Me) => Promise<void>; onBack: () => void }) {
  const t = useT();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const { busy, error, errorCode, submit } = useAuthSubmit("/api/auth/login/2fa", onDone);
  // The challenge is gone (timed out, or too many wrong codes): only the password step helps.
  const expired = errorCode === "challenge_expired" || errorCode === "too_many_codes";
  const send = (c?: string) => {
    if (busy || expired) return;
    if (recovery) {
      if (recoveryCode.trim()) submit({ challenge, recovery_code: recoveryCode.trim() });
      return;
    }
    const value = c ?? code;
    if (value.length === 6) submit({ challenge, code: value }).then(() => setCode(""));
  };
  return (
    <AuthLayout
      title={recovery ? t("Use a recovery code") : t("Enter your code")}
      subtitle={
        recovery
          ? t("Type one of the recovery codes you saved when you set up two-step sign-in. Each works once.")
          : t("Open your authenticator app and type the 6-digit code for {email}.", { email: email || t("your account") })
      }
    >
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {recovery ? (
          <RecoveryInput label={t("Recovery code")} value={recoveryCode} onChange={setRecoveryCode} autoFocus />
        ) : (
          <CodeInput label={t("6-digit code")} value={code} onChange={setCode} onComplete={(c) => send(c)} autoFocus disabled={busy || expired} error={error} />
        )}
        <FormError message={error} />
        {expired ? (
          <Button type="button" size="lg" onClick={onBack}>
            {t("Enter your password again")}
          </Button>
        ) : (
          <Button type="submit" size="lg" loading={busy} disabled={recovery ? !recoveryCode.trim() : code.length !== 6}>
            {t("Sign in")}
          </Button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <button type="button" className="text-accent hover:underline" onClick={() => setRecovery((v) => !v)}>
            {recovery ? t("Use a code from your app instead") : t("Use a recovery code instead")}
          </button>
          <button type="button" className="text-muted hover:text-fg hover:underline" onClick={onBack}>
            {t("Back")}
          </button>
        </div>
        <p className="text-center text-[12.5px] text-muted">{t("Lost your phone and your recovery codes? Ask an owner to reset your two-step sign-in.")}</p>
      </form>
    </AuthLayout>
  );
}

/** P57: the company requires two-step sign-in and this person has not set it up. Nothing else
 * works until they do (the API answers 2fa_required everywhere else). */
export function TwoStepSetupPage() {
  const t = useT();
  const { data: me } = useSuspenseQuery(meQuery);
  const navigate = useNavigate();
  const signOut = useSignOut();
  const qc = useQueryClient();
  return (
    <AuthLayout title={t("Set up two-step sign-in")} subtitle={t("Your company requires two-step sign-in: set it up to continue.")}>
      <div className="grid gap-4">
        <TwoFactorSetup
          email={me.user.email}
          onDone={async () => {
            const fresh = await qc.fetchQuery({ ...meQuery, staleTime: 0 });
            toast.success(t("Two-step sign-in is on."));
            navigate({ to: await landing(qc, fresh, lastLoginPath()) });
          }}
        />
        <Button type="button" variant="ghost" onClick={signOut}>
          {t("Sign out instead")}
        </Button>
      </div>
    </AuthLayout>
  );
}

export function ChangePasswordPage() {
  const t = useT();
  const { data: me } = useSuspenseQuery(meQuery);
  const forced = me.user.must_change_password;
  const navigate = useNavigate();
  const signOut = useSignOut();
  const [mismatch, setMismatch] = useState<string | undefined>();
  const qc = useQueryClient();
  const { busy, error, fields, submit } = useAuthSubmit("/api/auth/change-password", async (fresh) => {
    toast.success(t("Password updated. Other devices were signed out."));
    // A first sign-in (temporary password) continues where the login choice pointed.
    if (fresh.user.two_factor_setup_required) navigate({ to: "/two-step-setup" });
    else navigate({ to: forced ? await landing(qc, fresh, lastLoginPath()) : "/" });
  });
  return (
    <AuthLayout
      title={forced ? t("Choose your own password") : t("Change password")}
      subtitle={forced ? t("You signed in with a temporary password. Replace it to continue.") : t("Every other device will be signed out.")}
    >
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          const v = formValues(e);
          if (v.new_password !== v.confirm) {
            setMismatch(t("The two new passwords do not match."));
            return;
          }
          setMismatch(undefined);
          submit({ current_password: v.current_password, new_password: v.new_password });
        }}
      >
        <Field label={forced ? t("Temporary password") : t("Current password")} name="current_password" type="password" required autoComplete="current-password" error={fields.current_password} />
        <Field label={t("New password")} name="new_password" type="password" required autoComplete="new-password" hint={t("At least 10 characters.")} error={fields.new_password} />
        <Field label={t("Repeat new password")} name="confirm" type="password" required autoComplete="new-password" error={mismatch} />
        <FormError message={error} />
        <Button type="submit" size="lg" loading={busy} className="mt-1">
          {t("Save password")}
        </Button>
        {forced ? (
          <Button type="button" variant="ghost" onClick={signOut}>
            {t("Sign out instead")}
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={() => navigate({ to: "/" })}>
            {t("Cancel")}
          </Button>
        )}
      </form>
    </AuthLayout>
  );
}

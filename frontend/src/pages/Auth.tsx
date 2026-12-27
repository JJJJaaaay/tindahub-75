import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Eye, EyeOff, Lock, Mail, ShieldCheck, Store } from "lucide-react";
import { loadMe, post, api, get, del } from "@/lib/api";
import { homeFor, useAuth, type Me } from "@/store/auth";
import { Button, Card, CardContent, CardHeader, CardTitle, Dialog, DialogContent, Field, Input, Select, Spinner } from "@/components/ui";
import { toast } from "@/store/toast";
import { slugify } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Shared premium authentication shell                                         */
/* -------------------------------------------------------------------------- */
function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-10 sm:px-8">
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-70 [background-image:radial-gradient(circle_at_20%_15%,hsl(173_78%_45%/0.16),transparent_40%),radial-gradient(circle_at_80%_85%,hsl(160_70%_40%/0.10),transparent_40%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-40 [background-image:linear-gradient(rgba(148,194,205,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(148,194,205,0.05)_1px,transparent_1px)] [background-size:48px_48px]" />
      <div className={`relative w-full ${wide ? "max-w-xl" : "max-w-md"}`}>
        <Link to="/" className="mb-7 flex items-center justify-center gap-2.5 text-lg font-bold tracking-tight">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-[0_8px_24px_-8px_hsl(var(--primary)/0.9)]"><Store className="h-5 w-5" aria-hidden /></span>
          <span>Tinda<span className="text-primary">HUB</span></span>
        </Link>
        <Card className="th-anim-in overflow-hidden shadow-2xl">
          <div className="h-1 w-full bg-gradient-to-r from-primary via-emerald-400 to-transparent" />
          <CardHeader className="pt-6">
            <CardTitle className="text-2xl tracking-tight">{title}</CardTitle>
            {subtitle && <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
          </CardHeader>
          <CardContent className="pb-6">{children}</CardContent>
        </Card>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          <Link className="transition hover:text-primary" to="/">Home</Link> · <Link className="transition hover:text-primary" to="/discover">Discover products</Link> · <Link className="transition hover:text-primary" to="/security">Security</Link>
        </p>
      </div>
    </div>
  );
}

function PasswordField({ id, label, error, autoComplete, value, onChange, placeholder }: { id: string; label: string; error?: string; autoComplete: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [show, setShow] = React.useState(false);
  return (
    <Field label={label} error={error} htmlFor={id}>
      <div className="relative">
        <Input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="pr-11" />
        <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((v) => !v)} className="absolute right-2 top-2.5 rounded-md p-1.5 text-muted-foreground transition hover:text-foreground">
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </Field>
  );
}

/* -------------------------------------------------------------------------- */
/* Login                                                                       */
/* -------------------------------------------------------------------------- */
const loginSchema = z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Enter your password") });

export function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const setMe = useAuth((s) => s.setMe);
  const [mfa, setMfa] = React.useState(false);
  const [remember, setRemember] = React.useState(() => !!localStorage.getItem("tindahub_remember_email"));
  const [forgot, setForgot] = React.useState(false);
  const [forgotEmail, setForgotEmail] = React.useState("");
  const [forgotMsg, setForgotMsg] = React.useState("");
  const [forgotBusy, setForgotBusy] = React.useState(false);
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: localStorage.getItem("tindahub_remember_email") || "", password: "" } });
  const { register, handleSubmit, formState: { errors, isSubmitting }, setError } = form;
  const [showPw, setShowPw] = React.useState(false);
  const go = (me: Me) => {
    if (me.mfa_required || me.mfa_enrollment_required) { navigate("/security"); return; }
    const next = params.get("next");
    navigate(next && next.startsWith("/") && !next.startsWith("//") ? next : homeFor(me), { replace: true });
  };
  const submit = handleSubmit(async (v) => {
    try {
      const me = await post<Me>("/auth/login", v);
      if (remember) localStorage.setItem("tindahub_remember_email", v.email); else localStorage.removeItem("tindahub_remember_email");
      setMe(me);
      if (me.mfa_required) setMfa(true); else go(me);
    } catch (e) { setError("root", { message: (e as Error).message }); }
  });
  if (mfa) return <AuthShell title="Two-factor verification" subtitle="Enter the 6-digit code from your authenticator app, or a recovery code."><MfaVerify onDone={go} /></AuthShell>;
  return (
    <AuthShell title="Welcome back" subtitle="Log in to manage your business or your orders.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" error={errors.email?.message} htmlFor="email"><Input id="email" type="email" autoComplete="username" {...register("email")} /></Field>
        <Field label="Password" error={errors.password?.message} htmlFor="password">
          <div className="relative">
            <Input id="password" type={showPw ? "text" : "password"} autoComplete="current-password" className="pr-11" {...register("password")} />
            <button type="button" aria-label={showPw ? "Hide password" : "Show password"} onClick={() => setShowPw((v) => !v)} className="absolute right-2 top-2.5 rounded-md p-1.5 text-muted-foreground transition hover:text-foreground">{showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
          </div>
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="flex items-center gap-2 text-muted-foreground"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="rounded border-input accent-primary" />Remember my email</label>
          <button type="button" className="font-medium text-primary hover:underline" onClick={() => { setForgotEmail(form.getValues("email")); setForgot(true); }}>Forgot password?</button>
        </div>
        {errors.root?.message && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.root.message}</p>}
        <Button type="submit" className="w-full" loading={isSubmitting}>Log in <ArrowRight className="h-4 w-4" aria-hidden /></Button>
        <p className="text-center text-sm text-muted-foreground">No account? <Link className="font-medium text-primary underline-offset-4 hover:underline" to="/register">Register</Link></p>
      </form>
      <Dialog open={forgot} onOpenChange={setForgot}>
        <DialogContent title="Reset your password" description="Enter your account email. A reset link is sent only when email delivery is configured.">
          <form className="space-y-3" onSubmit={async (e) => {
            e.preventDefault(); setForgotBusy(true); setForgotMsg("");
            try { const r = await post<{ message?: string; email_enabled?: boolean }>("/auth/forgot-password", { email: forgotEmail }); setForgotMsg(r.email_enabled ? "If an active account matches this email, a reset link has been sent." : "Email delivery is not configured on this deployment. Contact your platform administrator to reset your password."); }
            catch (x) { setForgotMsg((x as Error).message); } finally { setForgotBusy(false); }
          }}>
            <Field label="Email" htmlFor="forgot-email"><Input id="forgot-email" type="email" required value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} /></Field>
            {forgotMsg && <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">{forgotMsg}</p>}
            <Button type="submit" className="w-full" loading={forgotBusy}>Send reset link</Button>
          </form>
        </DialogContent>
      </Dialog>
    </AuthShell>
  );
}

export function MfaVerify({ onDone }: { onDone: (me: Me) => void }) {
  const setMe = useAuth((s) => s.setMe);
  const [code, setCode] = React.useState("");
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      try { const me = await post<Me>("/auth/mfa/verify", { code }); setMe(me); onDone(me); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
    }}>
      <Field label="Authentication code" error={err} htmlFor="code"><Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
      <Button type="submit" className="w-full" loading={busy}>Verify</Button>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Registration — structured onboarding                                        */
/* -------------------------------------------------------------------------- */
const baseReg = { email: z.string().email("Enter a valid email"), password: z.string().min(10, "At least 10 characters").regex(/[0-9]/, "Include a number").regex(/[A-Za-z]/, "Include a letter"), full_name: z.string().trim().min(2, "Enter your name"), phone: z.string().optional() };
const regSchemas = {
  customer: z.object(baseReg),
  merchant: z.object({ ...baseReg, business_name: z.string().trim().min(2, "Enter your business name"), slug: z.string().min(3, "At least 3 characters").regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "Lowercase letters, numbers and dashes"), business_type: z.string().min(2, "Choose a business type"), business_address: z.string().trim().min(8, "Enter your business address") }),
  supplier: z.object({ ...baseReg, business_name: z.string().trim().min(2, "Enter the supplier name"), kind: z.enum(["business", "individual"]), supplier_type: z.string().min(2, "Choose a supplier type"), address: z.string().optional() }),
};
type RegKind = keyof typeof regSchemas;
const STEPS = ["Account", "Business", "Verification", "Review"];

export function Register() {
  const [params] = useSearchParams();
  const initial = (params.get("as") as RegKind) ?? "customer";
  const [kind, setKind] = React.useState<RegKind>(["customer", "merchant", "supplier"].includes(initial) ? initial : "customer");
  const [step, setStep] = React.useState(0);
  const [done, setDone] = React.useState<string | null>(null);
  const [showPw, setShowPw] = React.useState(false);
  const form = useForm<any>({ resolver: zodResolver(regSchemas[kind] as any), defaultValues: { kind: "business", supplier_type: "wholesaler", business_type: "retail" } });
  const { register, handleSubmit, formState: { errors, isSubmitting }, setError, setValue, watch, reset, trigger } = form;
  React.useEffect(() => { reset({ kind: "business", supplier_type: "wholesaler", business_type: "retail" }); setStep(0); }, [kind, reset]);
  const submit = handleSubmit(async (v) => {
    try { const r = await post<{ message: string }>(`/auth/register-${kind}`, v); setDone(r.message); } catch (e) { setError("root", { message: (e as Error).message }); }
  });
  const next = async () => {
    const fields = step === 0 ? ["full_name", "email", "password"] : step === 1 ? (kind === "customer" ? ["phone"] : kind === "merchant" ? ["business_name", "slug", "business_type", "business_address"] : ["business_name", "kind", "supplier_type"]) : [];
    if (fields.length && !(await trigger(fields))) return;
    if (step === 0 && watch("password") !== watch("confirm_password")) { setError("confirm_password", { message: "Passwords do not match" }); return; }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };
  if (done) return (
    <AuthShell title="You're registered" subtitle="Your account is ready.">
      <div className="space-y-5">
        <span className="grid h-14 w-14 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary"><Check className="h-7 w-7" /></span>
        <p className="text-sm leading-relaxed text-muted-foreground">{done}</p>
        <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">Next: log in{kind !== "customer" ? " and complete online-only verification in your workspace (valid government ID + DTI/SEC registration — no physical-store permit)." : " to start shopping verified storefronts."}</p>
        <Button asChild className="w-full"><Link to="/login">Go to login <ArrowRight className="h-4 w-4" /></Link></Button>
      </div>
    </AuthShell>
  );
  const f = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} error={(errors as any)[name]?.message} htmlFor={name}><Input id={name} {...props} {...register(name)} /></Field>
  );
  const v = watch();
  return (
    <AuthShell title="Create your account" subtitle="A few organized steps to get your TindaHUB workspace ready." wide>
      <div role="tablist" aria-label="Account type" className="mb-5 grid grid-cols-3 gap-1 rounded-xl border border-border/60 bg-muted/40 p-1 text-sm">
        {(["customer", "merchant", "supplier"] as RegKind[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={`rounded-lg px-2 py-2 font-semibold capitalize transition ${kind === k ? "bg-primary/15 text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{k === "merchant" ? "Business" : k}</button>
        ))}
      </div>
      {/* Step progress */}
      <ol className="mb-6 grid grid-cols-4 gap-1.5" aria-label="Registration progress">
        {STEPS.map((label, i) => (
          <li key={label}>
            <div className={`h-1 rounded-full transition-colors ${i <= step ? "bg-primary" : "bg-muted"}`} />
            <p className={`mt-1.5 text-[10px] font-semibold uppercase tracking-wider ${i === step ? "text-primary" : "text-muted-foreground"}`}>{String(i + 1).padStart(2, "0")} {label}</p>
          </li>
        ))}
      </ol>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {step === 0 && (
          <div className="th-anim-in space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step 01 · Account information</p>
            {f("full_name", "Your full name", { autoComplete: "name" })}
            {f("email", "Email address", { type: "email", autoComplete: "username" })}
            <PasswordField id="password" label="Password" autoComplete="new-password" error={(errors as any).password?.message} value={v.password ?? ""} onChange={(val) => setValue("password", val, { shouldValidate: false })} placeholder="At least 10 characters, letter + number" />
            <PasswordField id="confirm_password" label="Confirm password" autoComplete="new-password" error={(errors as any).confirm_password?.message} value={v.confirm_password ?? ""} onChange={(val) => setValue("confirm_password", val)} />
            {v.password && v.confirm_password && v.password === v.confirm_password && <p className="flex items-center gap-1 text-xs text-emerald-400"><Check className="h-3.5 w-3.5" />Passwords match</p>}
          </div>
        )}
        {step === 1 && (
          <div className="th-anim-in space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step 02 · {kind === "customer" ? "Contact details" : "Business information"}</p>
            {kind === "customer" && <><p className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">Customers only need a name and email to shop. Adding a mobile number is optional for delivery updates.</p>{f("phone", "Mobile number (optional)", { type: "tel" })}</>}
            {kind !== "customer" && f("business_name", kind === "merchant" ? "Business / store name" : "Supplier / company name")}
            {kind === "merchant" && (
              <>
                <Field label="Store link" error={(errors as any).slug?.message} hint="Customers visit /s/your-store" htmlFor="slug">
                  <Input id="slug" {...register("slug")} onFocus={() => { if (!watch("slug") && watch("business_name")) setValue("slug", slugify(watch("business_name"))); }} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Business type" error={(errors as any).business_type?.message} htmlFor="business_type">
                    <Select id="business_type" {...register("business_type")}>{["retail", "wholesale", "online_seller", "sole_proprietor", "partnership", "corporation", "other"].map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}</Select>
                  </Field>
                  {f("phone", "Mobile number", { type: "tel" })}
                </div>
                <Field label="Business address" error={(errors as any).business_address?.message} htmlFor="business_address"><Input id="business_address" {...register("business_address")} /></Field>
              </>
            )}
            {kind === "supplier" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Type" htmlFor="kind"><Select id="kind" {...register("kind")}><option value="business">Business</option><option value="individual">Individual</option></Select></Field>
                  <Field label="Supplier kind" htmlFor="supplier_type"><Select id="supplier_type" {...register("supplier_type")}>{["manufacturer", "wholesaler", "distributor", "importer", "local", "individual", "other"].map((o) => <option key={o} value={o}>{o}</option>)}</Select></Field>
                </div>
                {f("phone", "Mobile number", { type: "tel" })}
                {f("address", "Business address (optional)")}
              </>
            )}
          </div>
        )}
        {step === 2 && (
          <div className="th-anim-in space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step 03 · Verification</p>
            {kind === "customer" ? (
              <div className="rounded-xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">No documents are needed for a customer account. You can browse and order from verified stores as soon as you log in.</div>
            ) : (
              <>
                <div className="rounded-xl border border-primary/25 bg-primary/[0.07] p-4">
                  <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><BadgeCheck className="h-4 w-4 text-primary" />Online-only dropshipping verification</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">TindaHUB runs entirely online, so no physical-store, barangay or BIR permit is required. After registration, upload:</p>
                  <ul className="mt-3 grid gap-2 text-xs text-foreground/90">
                    {[["Valid government ID (front & back)", "Identity"], ["Selfie holding the ID", "Identity"], ["DTI/SEC business registration proof", "Business registration"]].map(([label, cat]) => (
                      <li key={label} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/60 px-3 py-2"><span>{label}</span><span className="text-[10px] uppercase tracking-wider text-primary">{cat}</span></li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs text-muted-foreground">Documents are uploaded privately in your Verification page after you log in. They are never shown to customers or other businesses.</p>
              </>
            )}
          </div>
        )}
        {step === 3 && (
          <div className="th-anim-in space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step 04 · Review and submit</p>
            <dl className="divide-y rounded-xl border border-border bg-muted/30 text-sm">
              {[["Full name", v.full_name], ["Email", v.email], ["Account type", kind === "merchant" ? "Business (merchant)" : kind], ["Business / supplier name", v.business_name], ["Store link", v.slug ? `/s/${v.slug}` : undefined], ["Mobile", v.phone], ["Address", v.business_address ?? v.address]].filter(([, val]) => !!val).map(([k, val]) => (
                <div key={String(k)} className="flex justify-between gap-3 px-3.5 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="truncate font-medium">{String(val)}</dd></div>
              ))}
            </dl>
            {errors.root?.message && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.root.message}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setStep(1)}>Edit details</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setStep(0)}>Edit account</Button>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-4">
          <Button type="button" variant="ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}><ArrowLeft className="h-4 w-4" />Back</Button>
          {step < STEPS.length - 1 ? <Button type="button" onClick={() => void next()}>Continue <ArrowRight className="h-4 w-4" /></Button> : <Button type="submit" loading={isSubmitting}>Create account <ArrowRight className="h-4 w-4" /></Button>}
        </div>
        <p className="text-center text-xs text-muted-foreground">Already registered? <Link className="font-medium text-primary underline-offset-4 hover:underline" to="/login">Log in</Link></p>
      </form>
    </AuthShell>
  );
}

/* -------------------------------------------------------------------------- */
/* Account security                                                            */
/* -------------------------------------------------------------------------- */
export function Security() {
  const me = useAuth((s) => s.me);
  const setMe = useAuth((s) => s.setMe);
  const navigate = useNavigate();
  const [setup, setSetup] = React.useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  const [code, setCode] = React.useState("");
  const [err, setErr] = React.useState("");
  const [pw, setPw] = React.useState({ current: "", next: "", confirm: "" }); const [pwErr, setPwErr] = React.useState(""); const [pwBusy, setPwBusy] = React.useState(false);
  const [sessions, setSessions] = React.useState<any[] | null>(null);
  const [off, setOff] = React.useState({ password: "", code: "" }); const [offErr, setOffErr] = React.useState("");
  React.useEffect(() => { if (!me) void loadMe().then((m) => { if (!m) navigate("/login"); }); }, [me, navigate]);
  const loadSessions = React.useCallback(() => { get<any>("/auth/sessions").then((r) => setSessions(r.data)).catch(() => setSessions([])); }, []);
  React.useEffect(() => { if (me && !me.mfa_required && !me.mfa_enrollment_required) loadSessions(); }, [me, loadSessions]);
  if (!me) return <Spinner />;
  if (me.mfa_required) return <AuthShell title="Two-factor verification"><MfaVerify onDone={(m) => navigate(homeFor(m))} /></AuthShell>;
  const enrolling = me.mfa_enrollment_required;
  return (
    <AuthShell title="Account security" subtitle={enrolling ? "Platform administrators must enable two-factor authentication before continuing." : me.user.email} wide>
      <div className="space-y-6">
        <section aria-labelledby="mfa-h" className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4">
          <h2 id="mfa-h" className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" />Two-factor authentication</h2>
          {codes ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Two-factor authentication is on. Save these recovery codes somewhere safe. Each works once and they will not be shown again.</p>
              <pre className="rounded-lg border border-border bg-card p-3 text-sm">{codes.join("\n")}</pre>
              <Button className="w-full" onClick={async () => { const m = await loadMe(); navigate(homeFor(m)); }}>Continue</Button>
            </div>
          ) : me.user.mfa_enabled ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-emerald-400"><Check className="h-4 w-4" />Enabled on your account.</p>
              {me.user.role !== "platform_admin" && (
                <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); setOffErr(""); try { await post("/auth/mfa/disable", off); toast.success("Two-factor authentication turned off"); const m = await loadMe(); if (m) setMe(m); } catch (x) { setOffErr((x as Error).message); } }}>
                  <p className="text-xs text-muted-foreground">To turn it off, confirm your password and a current code.</p>
                  <Field label="Password" htmlFor="off-pw"><Input id="off-pw" type="password" autoComplete="current-password" value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} /></Field>
                  <Field label="Authenticator code" error={offErr} htmlFor="off-code"><Input id="off-code" inputMode="numeric" value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value })} /></Field>
                  <Button type="submit" variant="outline" size="sm">Turn off</Button>
                </form>
              )}
            </div>
          ) : setup ? (
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { const r = await post<{ recovery_codes: string[] }>("/auth/mfa/enable", { code }); setCodes(r.recovery_codes); const m = await loadMe(); if (m) setMe(m); } catch (x) { setErr((x as Error).message); } }}>
              <p className="text-sm text-muted-foreground">Add this key to your authenticator app (manual entry), then enter the 6-digit code.</p>
              <code className="block break-all rounded-lg border border-border bg-card p-2 text-sm">{setup.secret}</code>
              <Field label="Code from app" error={err} htmlFor="c"><Input id="c" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
              <Button type="submit" className="w-full">Turn on two-factor</Button>
            </form>
          ) : (
            <Button className="w-full" onClick={async () => { try { setSetup(await post("/auth/mfa/setup")); } catch (x) { toast.error((x as Error).message); } }}>Set up authenticator app</Button>
          )}
        </section>
        {!enrolling && (
          <>
            <section aria-labelledby="pw-h" className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4">
              <h2 id="pw-h" className="flex items-center gap-2 text-sm font-semibold"><Lock className="h-4 w-4 text-primary" />Change password</h2>
              <form className="space-y-3" onSubmit={async (e) => {
                e.preventDefault(); setPwErr("");
                if (pw.next !== pw.confirm) { setPwErr("The new passwords do not match"); return; }
                setPwBusy(true);
                try { await post("/auth/change-password", { current_password: pw.current, new_password: pw.next }); toast.success("Password changed. Your other sessions were logged out."); setPw({ current: "", next: "", confirm: "" }); const m = await loadMe(); if (m) setMe(m); loadSessions(); } catch (x) { setPwErr((x as Error).message); } finally { setPwBusy(false); }
              }}>
                <Field label="Current password" htmlFor="pw-cur"><Input id="pw-cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
                <Field label="New password" hint="At least 10 characters with a letter and a number" htmlFor="pw-new"><Input id="pw-new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
                <Field label="Confirm new password" error={pwErr} htmlFor="pw-conf"><Input id="pw-conf" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
                <Button type="submit" loading={pwBusy}>Change password</Button>
              </form>
            </section>
            <section aria-labelledby="ss-h" className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4">
              <h2 id="ss-h" className="flex items-center gap-2 text-sm font-semibold"><Mail className="h-4 w-4 text-primary" />Where you are logged in</h2>
              {sessions === null ? <Spinner /> : (
                <ul className="divide-y rounded-lg border border-border/60 bg-card/60 text-sm">
                  {sessions.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 p-3">
                      <span className="min-w-0"><span className="block truncate">{s.user_agent ?? "Unknown device"}</span><span className="block text-xs text-muted-foreground">{s.ip ?? "unknown address"} · last active {new Date(s.last_seen_at).toLocaleString("en-PH")}</span></span>
                      {s.current ? <span className="text-xs font-semibold text-primary">This device</span> : <Button size="sm" variant="outline" onClick={async () => { try { await del(`/auth/sessions/${s.id}`); loadSessions(); } catch (x) { toast.error((x as Error).message); } }}>Log out</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Button variant="ghost" className="w-full" onClick={() => navigate(homeFor(me))}>Back to workspace</Button>
          </>
        )}
      </div>
    </AuthShell>
  );
}
void api;

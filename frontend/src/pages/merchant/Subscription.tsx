import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post, qs } from "@/lib/api";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, ErrorBox, Field, PageHeader, Select, Spinner } from "@/components/ui";
import { dateOnly, dateTime, peso, titleCase } from "@/lib/utils";
import { toast } from "@/store/toast";

export default function Subscription() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [plan, setPlan] = React.useState("");
  const [periods, setPeriods] = React.useState(1);
  const [method, setMethod] = React.useState("card");
  const [notice, setNotice] = React.useState("");
  const verified = React.useRef(false);
  const q = useQuery({ queryKey: ["m-subscription"], queryFn: () => get<any>("/m/subscription"), retry: false });
  const plans: any[] = q.data?.plans ?? [];
  React.useEffect(() => { if (!plan && plans.length) setPlan(String(plans[0].id)); }, [plan, plans]);

  const verify = useMutation({
    mutationFn: (checkoutId: string) => post<any>("/m/subscription/verify", { checkout_id: checkoutId }),
    onSuccess: (r) => {
      setNotice(r.paid ? "Payment verified. Your subscription is active." : "Payment is not confirmed yet. It may take a moment; check again shortly.");
      void qc.invalidateQueries({ queryKey: ["m-subscription"] });
      setParams({}, { replace: true });
    },
    onError: (e: Error) => { toast.error(e.message); setParams({}, { replace: true }); },
  });
  React.useEffect(() => {
    if (verified.current || q.isLoading) return;
    if (params.get("verify") === "1" && params.get("checkout")) {
      verified.current = true;
      verify.mutate(String(params.get("checkout")));
    } else if (params.get("cancelled") === "1") {
      setNotice("Checkout was cancelled. No payment was recorded.");
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isLoading, params]);

  const checkout = useMutation({
    mutationFn: () => post<any>("/m/subscription/checkout", { plan_id: plan, periods, payment_method: method }),
    onSuccess: (r) => { window.location.assign(r.checkout_url); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <><PageHeader title="Subscription" /><ErrorBox error={q.error} retry={() => void qc.invalidateQueries({ queryKey: ["m-subscription"] })} /></>;
  const d = q.data;
  const current = d.current;
  return (
    <>
      <PageHeader title="Subscription" description="Choose a plan and pay through PayMongo. Your plan becomes active only after TindaHUB verifies the payment with PayMongo." />
      {notice && <p role="status" className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-100">{notice}</p>}
      {!d.eligible && <Card className="mb-4 border-amber-300"><CardContent className="p-4 text-sm"><p className="font-medium">Business verification is required first.</p><p className="mt-1 text-muted-foreground">Complete KYC before subscribing. Customers are never charged a merchant subscription fee.</p><Button asChild size="sm" className="mt-3"><Link to="/app/verification">Complete verification</Link></Button></CardContent></Card>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Available plans</CardTitle></CardHeader>
            <CardContent>
              {!plans.length ? <p className="text-sm text-muted-foreground">No plans are available yet. Ask the platform administrator to publish one.</p> : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {plans.map((p) => (
                    <label key={p.id} className={`cursor-pointer rounded-md border p-4 text-sm ${plan === p.id ? "border-primary ring-2 ring-primary/20" : ""}`}>
                      <span className="flex items-center justify-between gap-2"><span className="font-semibold">{p.name}</span>{plan === p.id && <Badge tone="blue">selected</Badge>}</span>
                      <span className="mt-1 block text-xl font-semibold">{peso(p.price)} <span className="text-xs font-normal text-muted-foreground">/ {p.billing_interval}</span></span>
                      {p.description && <span className="mt-1 block text-xs text-muted-foreground">{p.description}</span>}
                      <input type="radio" name="plan" className="sr-only" checked={plan === p.id} onChange={() => setPlan(p.id)} />
                    </label>
                  ))}
                </div>
              )}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Billing periods" htmlFor="periods" hint="1 to 36 periods, billed now."><Select id="periods" value={periods} onChange={(e) => setPeriods(Number(e.target.value))}>{[1, 2, 3, 6, 12, 24, 36].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
                <Field label="Payment method" htmlFor="method"><Select id="method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="card">Card</option><option value="gcash">GCash</option><option value="maya">Maya</option></Select></Field>
              </div>
              <Button className="mt-4" disabled={!plan || !d.eligible || !d.payment?.configured} loading={checkout.isPending} onClick={() => checkout.mutate()}>
                {d.payment?.configured ? "Continue to PayMongo" : "Payments not configured yet"}
              </Button>
              {!d.payment?.configured && <p className="mt-2 text-xs text-muted-foreground">The platform administrator must configure PayMongo subscription credentials first.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Payment and status history</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div><p className="mb-1 text-sm font-medium">Checkout attempts</p>
                {!(d.checkouts ?? []).length ? <p className="text-sm text-muted-foreground">No checkouts yet.</p> : (
                  <ul className="divide-y rounded-md border text-sm">{(d.checkouts as any[]).map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-2 p-2"><span>{c.plan} · {peso(c.amount)} · <Badge>{c.status}</Badge></span><span className="text-xs text-muted-foreground">{dateTime(c.created_at)} {c.checkout_url && c.status === "pending" && <a className="ml-2 text-primary underline" href={c.checkout_url} target="_blank" rel="noopener noreferrer">Resume</a>}</span></li>)}</ul>
                )}
              </div>
              <div><p className="mb-1 text-sm font-medium">Status changes</p>
                {!(d.history ?? []).length ? <p className="text-sm text-muted-foreground">No status changes yet.</p> : (
                  <ul className="divide-y rounded-md border text-sm">{(d.history as any[]).map((h: any, i: number) => <li key={i} className="flex flex-wrap justify-between gap-2 p-2"><span>{titleCase(String(h.from ?? "new"))} → {titleCase(String(h.to ?? ""))}{h.reason ? ` · ${h.reason}` : ""}</span><span className="text-xs text-muted-foreground">{dateTime(h.at)}</span></li>)}</ul>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Current subscription</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {!current ? <p className="text-muted-foreground">No subscription yet.</p> : <>
                <p className="text-lg font-semibold">{current.plan}</p>
                <p><Badge tone={current.status === "active" ? "green" : "gray"}>{titleCase(String(current.status))}</Badge></p>
                <p className="text-muted-foreground">{dateOnly(current.period_start)} – {dateOnly(current.period_end)}</p>
                <p>Amount: {peso(current.amount)}</p>
                {current.verified_at && <p className="text-xs text-muted-foreground">Verified {dateTime(current.verified_at)} via {current.provider}</p>}
              </>}
              <p className="mt-3 rounded-md bg-muted p-2 text-xs text-muted-foreground">An active subscription is required to edit catalogue, orders and other business records. Verification, billing and settings remain available.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Payment configuration</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-xs text-muted-foreground">
              <p>Mode: <strong>{d.payment?.configured ? (d.payment.live_mode ? "live" : "test") : "not configured"}</strong></p>
              <p>Webhook secret: <strong>{d.payment?.webhook_configured ? "set" : "missing"}</strong></p>
              {d.webhook_url && <p className="break-all">Webhook URL: <code>{d.webhook_url}</code></p>}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

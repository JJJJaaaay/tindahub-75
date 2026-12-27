import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Banknote, CheckCircle2, Clock, CreditCard, RotateCcw, Search, Undo2, Wallet } from "lucide-react";
import { get, post } from "@/lib/api";
import { useAuth } from "@/store/auth";
import { toast } from "@/store/toast";
import { dateTime, num, peso, titleCase } from "@/lib/utils";
import { Badge, Button, Card, CardContent, ConfirmButton, Dialog, DialogContent, EmptyState, ErrorBox, Field, Input, PageHeader, Pagination, Select, Skeleton, Stat } from "@/components/ui";
import { useDebounced } from "@/components/ListPage";

function useSafeList(endpoint: string, params: Record<string, unknown>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  const qs = sp.toString() ? `?${sp}` : "";
  return useQuery({ queryKey: [endpoint, qs], queryFn: () => get<any>(endpoint + qs), placeholderData: (p) => p });
}

function StatRow({ items }: { items: { label: string; value: React.ReactNode; hint?: string; icon: React.ComponentType<{ className?: string }> }[] }) {
  return <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map((s) => <Stat key={s.label} label={s.label} value={s.value} hint={s.hint} icon={s.icon} />)}</div>;
}

function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground/70" aria-hidden /><Input className="pl-9" aria-label="Search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></div>;
}

function TableShell({ children, loading, error, emptyTitle, emptyHint, retry, total, page, perPage, onPage }: {
  children: React.ReactNode; loading: boolean; error: unknown; emptyTitle: string; emptyHint: string; retry: () => void;
  total: number; page: number; perPage: number; onPage: (p: number) => void;
}) {
  return (
    <Card>
      {loading ? <Skeleton rows={5} /> : error ? <ErrorBox error={error} retry={retry} /> : total === 0 ? <EmptyState title={emptyTitle} hint={emptyHint} /> : (
        <>
          <div className="overflow-x-auto">{children}</div>
          <Pagination page={page} perPage={perPage} total={total} onPage={onPage} />
        </>
      )}
    </Card>
  );
}

const PAYMENT_STATUS = ["pending", "paid", "failed", "cancelled", "partially_refunded", "refunded"];
const METHODS: [string, string][] = [["cod", "COD"], ["gcash", "GCash"], ["maya", "Maya"], ["card", "Card"], ["bank_transfer", "Bank transfer"], ["cash", "Cash"]];

/* -------------------------------------------------------------------------- */
/* Payments                                                                    */
/* -------------------------------------------------------------------------- */
export function PaymentsPage() {
  const can = useAuth((s) => s.can);
  const qc = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const qSearch = useDebounced(search);
  const [status, setStatus] = React.useState("");
  const [method, setMethod] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [selected, setSelected] = React.useState<any | null>(null);
  const [ref, setRef] = React.useState("");
  const filters = { page, per_page: 25, status, method, from, to };
  const q = useSafeList("/m/payments", filters);
  const summary = useSafeList("/m/payments", { per_page: 200, status, method, from, to });
  const rows: any[] = q.data?.data ?? [];
  const filtered = React.useMemo(() => qSearch.trim() ? rows.filter((r) =>
    [r.order_no, r.customer, r.method, r.reference, r.provider_ref, r.status].some((v) => String(v ?? "").toLowerCase().includes(qSearch.trim().toLowerCase()))
  ) : rows, [rows, qSearch]);
  const recent: any[] = summary.data?.data ?? [];
  const collected = recent.filter((r) => ["paid", "partially_refunded"].includes(r.status)).reduce((s, r) => s + num(r.amount) - num(r.refunded_amount), 0);
  const pending = recent.filter((r) => r.status === "pending");
  const refunded = recent.reduce((s, r) => s + num(r.refunded_amount), 0);
  const markPaid = useMutation({
    mutationFn: (id: string) => post(`/m/payments/${id}/mark-paid`, ref.trim() ? { reference: ref.trim() } : {}),
    onSuccess: () => { toast.success("Payment recorded as received"); setSelected(null); setRef(""); void qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const set = (fn: (v: string) => void) => (v: string) => { fn(v); setPage(1); };
  return (
    <>
      <PageHeader title="Payments" description="Customer order payments, COD collections and bank transfers. Only confirmed payments are treated as paid." actions={<Button asChild variant="outline" size="sm"><Link to="/app/refunds">Refunds <ArrowRight className="h-3.5 w-3.5" /></Link></Button>} />
      <StatRow items={[
        { label: "Recent transactions", value: recent.length, hint: "Up to 200 with current filters", icon: CreditCard },
        { label: "Net collected", value: peso(collected), hint: "Paid minus refunded", icon: Wallet },
        { label: "Awaiting confirmation", value: pending.length, hint: "Pending payments", icon: Clock },
        { label: "Refunded", value: peso(refunded), hint: "Recorded against payments", icon: Undo2 },
      ]} />
      <Card className="mb-4"><CardContent className="flex flex-wrap items-end gap-3 p-3 sm:p-4">
        <div className="min-w-[190px] flex-1"><SearchInput value={search} onChange={setSearch} placeholder="Order, customer or reference…" /></div>
        <div className="w-40"><Select aria-label="Status" value={status} onChange={(e) => set(setStatus)(e.target.value)}><option value="">All statuses</option>{PAYMENT_STATUS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></div>
        <div className="w-40"><Select aria-label="Method" value={method} onChange={(e) => set(setMethod)(e.target.value)}><option value="">All methods</option>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>
        <div className="w-36"><Input aria-label="From" type="date" value={from} onChange={(e) => set(setFrom)(e.target.value)} /></div>
        <div className="w-36"><Input aria-label="To" type="date" value={to} onChange={(e) => set(setTo)(e.target.value)} /></div>
      </CardContent></Card>
      <TableShell loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} emptyTitle="No payments found" emptyHint="Payments appear here when customers place orders or COD/bank transfers are recorded." total={filtered.length} page={page} perPage={25} onPage={setPage}>
        <table className="w-full min-w-[720px] text-sm"><thead className="border-b border-border/70 bg-muted/30 text-left text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
          <th className="px-4 py-3">Date</th><th className="px-4 py-3">Order</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Method</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Mode</th><th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3 text-right">Refunded</th>
        </tr></thead>
          <tbody className="divide-y divide-border/50">{filtered.map((r) => (
            <tr key={r.id} className="cursor-pointer transition hover:bg-primary/[0.045]" onClick={() => { setSelected(r); setRef(""); }} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && (setSelected(r), setRef(""))}>
              <td className="px-4 py-3 whitespace-nowrap">{dateTime(r.created_at)}</td>
              <td className="px-4 py-3 font-medium">{r.order_no ?? "—"}</td>
              <td className="px-4 py-3 max-w-[180px] truncate" title={r.customer}>{r.customer ?? "Walk-in"}</td>
              <td className="px-4 py-3 uppercase text-xs">{r.method}</td>
              <td className="px-4 py-3"><Badge>{r.status}</Badge></td>
              <td className="px-4 py-3 text-xs text-muted-foreground">{r.provider === "sandbox" ? <Badge tone="amber">test mode</Badge> : r.provider === "paymongo" ? "PayMongo" : "manual record"}</td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums">{peso(r.amount)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{num(r.refunded_amount) ? peso(r.refunded_amount) : "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      </TableShell>
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent title="Payment details" description={selected ? `Order ${selected.order_no ?? "—"}` : ""}>
        {selected && <div className="space-y-4 text-sm">
          <dl className="divide-y rounded-lg border border-border/70 bg-muted/20 text-sm">
            {[["Status", <Badge key="s">{selected.status}</Badge>], ["Amount", peso(selected.amount)], ["Refunded", peso(selected.refunded_amount)], ["Method", titleCase(String(selected.method))], ["Provider", selected.provider === "sandbox" ? "Sandbox (test mode)" : selected.provider === "paymongo" ? "PayMongo" : "Manual record"], ["Reference", selected.reference || selected.provider_ref || "—"], ["Customer", selected.customer ?? "Walk-in"], ["Recorded", dateTime(selected.created_at)], ["Paid at", selected.paid_at ? dateTime(selected.paid_at) : "—"]].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between gap-3 px-3.5 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium break-all">{v}</dd></div>
            ))}
          </dl>
          {selected.order_no && <Link className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" to="/app/orders">View orders <ArrowRight className="h-3.5 w-3.5" /></Link>}
          {selected.status === "pending" && selected.provider === "manual" && can("payments.process") && (
            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
              <Field label="Payment reference (optional)" htmlFor="mref"><Input id="mref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. COD receipt or bank ref" /></Field>
              <ConfirmButton title="Record payment received?" description={`${peso(selected.amount)} via ${selected.method}. This records income and marks the payment paid.`} confirmLabel="Mark paid" onConfirm={() => markPaid.mutate(String(selected.id))}>Mark paid</ConfirmButton>
            </div>
          )}
          {(selected.status === "paid" || selected.status === "partially_refunded") && <Link to="/app/refunds" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Create or review refund <ArrowRight className="h-3.5 w-3.5" /></Link>}
        </div>}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Refunds                                                                     */
/* -------------------------------------------------------------------------- */
export function RefundsPage() {
  const can = useAuth((s) => s.can);
  const qc = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const qSearch = useDebounced(search);
  const [status, setStatus] = React.useState("");
  const [selected, setSelected] = React.useState<any | null>(null);
  const q = useSafeList("/m/refunds", { page, per_page: 25, status });
  const summary = useSafeList("/m/refunds", { per_page: 200 });
  const rows: any[] = q.data?.data ?? [];
  const filtered = React.useMemo(() => qSearch.trim() ? rows.filter((r) =>
    [r.order_no, r.reason, r.status, r.method].some((v) => String(v ?? "").toLowerCase().includes(qSearch.trim().toLowerCase()))
  ) : rows, [rows, qSearch]);
  const recent: any[] = summary.data?.data ?? [];
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => post(`/m/refunds/${id}/process`, { action }),
    onSuccess: (_r, v) => { toast.success(v.action === "reject" ? "Refund rejected" : "Refund processed and recorded"); setSelected(null); void qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <PageHeader title="Refunds" description="Review refund requests. Processing records the result against the payment and income — approval never fakes a gateway settlement." actions={<Button asChild variant="outline" size="sm"><Link to="/app/returns">Returns <ArrowRight className="h-3.5 w-3.5" /></Link></Button>} />
      <StatRow items={[
        { label: "Pending review", value: recent.filter((r) => r.status === "pending").length, hint: "Awaiting decision", icon: Clock },
        { label: "Processed", value: peso(recent.filter((r) => r.status === "processed").reduce((s, r) => s + num(r.amount), 0)), hint: "Recorded refunds", icon: CheckCircle2 },
        { label: "Rejected", value: recent.filter((r) => r.status === "rejected").length, hint: "Not recorded", icon: Undo2 },
        { label: "Total requests", value: recent.length, hint: "Up to 200 recent", icon: Banknote },
      ]} />
      <Card className="mb-4"><CardContent className="flex flex-wrap items-end gap-3 p-3 sm:p-4">
        <div className="min-w-[190px] flex-1"><SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Order, reason or method…" /></div>
        <div className="w-44"><Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{["pending", "processed", "rejected"].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></div>
      </CardContent></Card>
      <TableShell loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} emptyTitle="No refund requests" emptyHint="Refund requests created from paid customer orders appear here." total={filtered.length} page={page} perPage={25} onPage={setPage}>
        <table className="w-full min-w-[720px] text-sm"><thead className="border-b border-border/70 bg-muted/30 text-left text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
          <th className="px-4 py-3">Created</th><th className="px-4 py-3">Order</th><th className="px-4 py-3">Method</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3 text-right">Actions</th>
        </tr></thead>
          <tbody className="divide-y divide-border/50">{filtered.map((r) => (
            <tr key={r.id} className="transition hover:bg-primary/[0.045]">
              <td className="px-4 py-3 whitespace-nowrap">{dateTime(r.created_at)}</td>
              <td className="px-4 py-3 font-medium">{r.order_no ?? "—"}</td>
              <td className="px-4 py-3 uppercase text-xs">{r.method}{r.test_mode ? " (test)" : ""}</td>
              <td className="px-4 py-3 max-w-[220px] truncate" title={r.reason}>{r.reason || "—"}</td>
              <td className="px-4 py-3"><Badge>{r.status}</Badge></td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums">{peso(r.amount)}</td>
              <td className="px-4 py-3 text-right"><div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setSelected(r)}>Details</Button>
                {r.status === "pending" && can("refunds.approve") && <>
                  <ConfirmButton title="Process this refund?" description={`${peso(r.amount)} will be recorded against the original payment and deducted from income. PayMongo payments are refunded through PayMongo; manual recording is available separately.`} confirmLabel="Process" onConfirm={() => act.mutate({ id: r.id, action: "process" })}>Process</ConfirmButton>
                  <ConfirmButton title="Reject this refund?" description="No money will be recorded as refunded." confirmLabel="Reject" onConfirm={() => act.mutate({ id: r.id, action: "reject" })}>Reject</ConfirmButton>
                </>}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </TableShell>
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent title="Refund details" description={selected ? `Order ${selected.order_no ?? "—"}` : ""}>
        {selected && <div className="space-y-4 text-sm">
          <dl className="divide-y rounded-lg border border-border/70 bg-muted/20">
            {[["Status", <Badge key="s">{selected.status}</Badge>], ["Amount", peso(selected.amount)], ["Method", titleCase(String(selected.method))], ["Test mode", selected.test_mode ? "Yes" : "No"], ["Order", selected.order_no ?? "—"], ["Reason", selected.reason || "—"], ["Requested", dateTime(selected.created_at)], ["Processed", selected.processed_at ? dateTime(selected.processed_at) : "—"]].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between gap-3 px-3.5 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium break-words">{v}</dd></div>
            ))}
          </dl>
          {selected.status === "pending" && can("refunds.approve") && <div className="flex flex-wrap gap-2">
            <ConfirmButton variant="default" title="Process refund?" description="Records the refund against the payment and income." confirmLabel="Process" onConfirm={() => act.mutate({ id: selected.id, action: "process" })}>Process</ConfirmButton>
            <ConfirmButton variant="outline" title="Record manual refund?" description="Use only after the refund has already been processed externally (e.g. in the PayMongo dashboard). This records it in TindaHUB without calling PayMongo." confirmLabel="Record manually" onConfirm={() => act.mutate({ id: selected.id, action: "process_manual" })}>Record manual refund</ConfirmButton>
            <ConfirmButton title="Reject refund?" description="No refund will be recorded." confirmLabel="Reject" onConfirm={() => act.mutate({ id: selected.id, action: "reject" })}>Reject</ConfirmButton>
          </div>}
        </div>}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Returns                                                                     */
/* -------------------------------------------------------------------------- */
const RETURN_STATUS = ["requested", "approved", "received", "rejected", "closed"];
const NEXT_RETURN: Record<string, [string, string][]> = { requested: [["approved", "Approve"], ["rejected", "Reject"]], approved: [["received", "Mark received"]], received: [["closed", "Close"]] };

export function ReturnsPage() {
  const can = useAuth((s) => s.can);
  const qc = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const qSearch = useDebounced(search);
  const [status, setStatus] = React.useState("");
  const [selected, setSelected] = React.useState<any | null>(null);
  const q = useSafeList("/m/returns", { page, per_page: 25, status });
  const summary = useSafeList("/m/returns", { per_page: 200 });
  const rows: any[] = q.data?.data ?? [];
  const filtered = React.useMemo(() => qSearch.trim() ? rows.filter((r) =>
    [r.return_no, r.order_no, r.customer, r.reason].some((v) => String(v ?? "").toLowerCase().includes(qSearch.trim().toLowerCase()))
  ) : rows, [rows, qSearch]);
  const recent: any[] = summary.data?.data ?? [];
  const act = useMutation({
    mutationFn: ({ id, to }: { id: string; to: string }) => post(`/m/returns/${id}/transition`, { to }),
    onSuccess: (_r, v) => { toast.success(`Return ${v.to}`); setSelected(null); void qc.invalidateQueries(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <PageHeader title="Returns" description="Customer return requests, review and receiving. Stock is adjusted only when a return marked for restock is actually received." actions={<Button asChild variant="outline" size="sm"><Link to="/app/refunds">Refunds <ArrowRight className="h-3.5 w-3.5" /></Link></Button>} />
      <StatRow items={[
        { label: "Requested", value: recent.filter((r) => r.status === "requested").length, hint: "Awaiting review", icon: RotateCcw },
        { label: "Approved", value: recent.filter((r) => r.status === "approved").length, hint: "Awaiting receipt", icon: CheckCircle2 },
        { label: "Received", value: recent.filter((r) => r.status === "received").length, hint: "Inspected / in stock", icon: Clock },
        { label: "Closed / rejected", value: recent.filter((r) => ["closed", "rejected"].includes(r.status)).length, hint: "Completed", icon: Undo2 },
      ]} />
      <Card className="mb-4"><CardContent className="flex flex-wrap items-end gap-3 p-3 sm:p-4">
        <div className="min-w-[190px] flex-1"><SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Return no., order, customer or reason…" /></div>
        <div className="w-44"><Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{RETURN_STATUS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></div>
      </CardContent></Card>
      <TableShell loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} emptyTitle="No return requests" emptyHint="Customer return requests for delivered orders appear here." total={filtered.length} page={page} perPage={25} onPage={setPage}>
        <table className="w-full min-w-[780px] text-sm"><thead className="border-b border-border/70 bg-muted/30 text-left text-[11px] uppercase tracking-wider text-muted-foreground"><tr>
          <th className="px-4 py-3">Return</th><th className="px-4 py-3">Order</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Items</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th>
        </tr></thead>
          <tbody className="divide-y divide-border/50">{filtered.map((r) => (
            <tr key={r.id} className="transition hover:bg-primary/[0.045]">
              <td className="px-4 py-3 font-medium">{r.return_no}</td>
              <td className="px-4 py-3">{r.order_no}</td>
              <td className="px-4 py-3 max-w-[140px] truncate" title={r.customer}>{r.customer}</td>
              <td className="px-4 py-3 max-w-[220px] truncate" title={(r.items ?? []).map((i: any) => `${i.qty}× ${i.name}`).join(", ")}>{(r.items ?? []).map((i: any) => `${i.qty}× ${i.name}`).join(", ")}</td>
              <td className="px-4 py-3 max-w-[160px] truncate" title={r.reason}>{r.reason}</td>
              <td className="px-4 py-3 whitespace-nowrap">{dateTime(r.created_at)}</td>
              <td className="px-4 py-3"><Badge>{r.status}</Badge></td>
              <td className="px-4 py-3 text-right"><div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setSelected(r)}>Details</Button>
                {can("refunds.process") && (NEXT_RETURN[r.status] ?? []).map(([to, label]) => (
                  <ConfirmButton key={to} variant={to === "rejected" ? "destructive" : "outline"} title={`${label} return ${r.return_no}?`} description={to === "received" ? (r.restock ? "Marking received will restock merchant-managed items flagged for restock and may update the order status." : "Marking received will not restock items because restock was not requested.") : `Move this return to ${to}.`} confirmLabel={label} onConfirm={() => act.mutate({ id: r.id, to })}>{label}</ConfirmButton>
                ))}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </TableShell>
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent title="Return details" description={selected ? `${selected.return_no} · Order ${selected.order_no}` : ""}>
        {selected && <div className="space-y-4 text-sm">
          <dl className="divide-y rounded-lg border border-border/70 bg-muted/20">
            {[["Status", <Badge key="s">{selected.status}</Badge>], ["Order", selected.order_no], ["Customer", selected.customer], ["Reason", selected.reason], ["Restock on receipt", selected.restock ? "Yes (merchant-managed stock only)" : "No"], ["Submitted", dateTime(selected.created_at)]].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between gap-3 px-3.5 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium break-words">{v}</dd></div>
            ))}
          </dl>
          <div><p className="mb-1.5 font-medium">Returned items</p><ul className="divide-y rounded-lg border border-border/70 bg-muted/20">{(selected.items ?? []).map((i: any, n: number) => <li key={n} className="flex justify-between gap-2 px-3.5 py-2"><span>{i.name}</span><span className="font-semibold">{i.qty} ×</span></li>)}</ul></div>
          {can("refunds.process") && (NEXT_RETURN[selected.status] ?? []).length > 0 && <div className="flex flex-wrap gap-2">{(NEXT_RETURN[selected.status] ?? []).map(([to, label]) => <Button key={to} variant={to === "rejected" ? "destructive" : "default"} size="sm" onClick={() => act.mutate({ id: selected.id, to })}>{label}</Button>)}</div>}
        </div>}
        </DialogContent>
      </Dialog>
    </>
  );
}

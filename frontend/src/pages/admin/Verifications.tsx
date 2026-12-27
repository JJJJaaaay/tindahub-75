import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post, qs } from "@/lib/api";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, ConfirmButton, Dialog, DialogContent, ErrorBox, Field, Input, PageHeader, Pagination, Select, Spinner, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui";
import { RequirementsButton, RequirementsView } from "@/pages/Verification";
import { dateTime, titleCase } from "@/lib/utils";
import { toast } from "@/store/toast";

type Kind = "merchant" | "supplier";
const statuses = ["pending_review", "under_review", "requires_resubmission", "incomplete", "approved", "rejected"];
const endpoint = (kind: Kind) => `/admin/verifications/${kind === "merchant" ? "merchants" : "suppliers"}`;

function DocLinks({ kind, id, docs }: { kind: Kind; id: string; docs: any[] }) {
  if (!docs.length) return <p className="text-sm text-muted-foreground">No active documents.</p>;
  return (
    <ul className="divide-y rounded-md border text-sm">
      {docs.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
          <span><span className="font-medium">{titleCase(String(d.doc_type).replace(/_/g, " "))}</span><span className="ml-2 text-xs text-muted-foreground">{d.mime_type} · {Math.round(Number(d.size_bytes ?? 0) / 1024)} KB</span></span>
          <a className="text-sm text-primary underline" target="_blank" rel="noopener noreferrer" href={`/api/v1${endpoint(kind)}/${id}/documents/${d.id}`}>Open privately</a>
        </li>
      ))}
    </ul>
  );
}

function DecisionDialog({ kind, id, action, onDone, onClose, flaggedOptions }: { kind: Kind; id: string; action: "request-more" | "reject"; onDone: () => void; onClose: () => void; flaggedOptions: string[] }) {
  const [reason, setReason] = React.useState("");
  const [flagged, setFlagged] = React.useState<string[]>([]);
  const m = useMutation({
    mutationFn: () => post(`${endpoint(kind)}/${id}/${action}`, action === "request-more" ? { reason, flagged_docs: flagged } : { reason }),
    onSuccess: () => { toast.success(action === "request-more" ? "Requested more information; the applicant has 7 days" : "Application rejected"); onDone(); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={action === "request-more" ? "Request more information" : "Reject application"} description="The reason is recorded in the audit trail and shown to the applicant.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="Reason / what is needed" htmlFor="decision-reason"><Textarea id="decision-reason" value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
          {action === "request-more" && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">Flag documents that must be replaced</legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {flaggedOptions.map((f) => <label key={f} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={flagged.includes(f)} onChange={(e) => setFlagged(e.target.checked ? [...flagged, f] : flagged.filter((x) => x !== f))} />{titleCase(f.replace(/_/g, " "))}</label>)}
              </div>
            </fieldset>
          )}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant={action === "reject" ? "destructive" : "default"} loading={m.isPending} disabled={reason.trim().length < 3}>Confirm</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Detail({ kind, id, onDone }: { kind: Kind; id: string; onDone: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["verification-detail", kind, id], queryFn: () => get<any>(`${endpoint(kind)}/${id}`) });
  const [decision, setDecision] = React.useState<"request-more" | "reject" | null>(null);
  const action = useMutation({
    mutationFn: (name: string) => post(`${endpoint(kind)}/${id}/${name}`, {}),
    onSuccess: () => { toast.success("Application updated"); void qc.invalidateQueries({ queryKey: ["verification-detail", kind, id] }); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const purge = useMutation({
    mutationFn: () => post<any>(`${endpoint(kind)}/${id}/purge-documents`, {}),
    onSuccess: (r) => { toast.success(`Deleted ${r?.deleted ?? 0} document(s)`); void qc.invalidateQueries({ queryKey: ["verification-detail", kind, id] }); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const docs: any[] = d.documents ?? [];
  const flagged: string[] = d.flagged_docs ?? [];
  return (
    <div className="space-y-4">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p><span className="text-muted-foreground">Business: </span><span className="font-medium">{d.business_name ?? "—"}</span></p>
        <p><span className="text-muted-foreground">Status: </span><Badge>{titleCase(String(d.status ?? ""))}</Badge></p>
        <p><span className="text-muted-foreground">Setup: </span>{titleCase(String(d.business_setup ?? ""))}</p>
        <p><span className="text-muted-foreground">Owner: </span>{d.owner_name} ({d.owner_email})</p>
        {d.business_address && <p className="sm:col-span-2"><span className="text-muted-foreground">Address: </span>{d.business_address}</p>}
        {d.contact_number && <p><span className="text-muted-foreground">Contact: </span>{d.contact_number}</p>}
        {d.business_type && <p><span className="text-muted-foreground">Type: </span>{titleCase(d.business_type.replace(/_/g, " "))}</p>}
        {d.submitted_at && <p><span className="text-muted-foreground">Submitted: </span>{dateTime(d.submitted_at)}</p>}
        {d.more_info_deadline_at && <p><span className="text-muted-foreground">Resubmission deadline: </span>{dateTime(d.more_info_deadline_at)}</p>}
        {d.deletion_requested_at && <p className="sm:col-span-2 text-amber-700 dark:text-amber-300"><span className="text-muted-foreground">Deletion requested: </span>{dateTime(d.deletion_requested_at)}</p>}
        {d.closed_reason && <p className="sm:col-span-2"><span className="text-muted-foreground">Closed reason: </span>{titleCase(String(d.closed_reason).replace(/_/g, " "))}</p>}
      </div>
      {(d.decision_reason || !!flagged.length || !!(d.missing ?? []).length) && (
        <div className="rounded-md bg-muted p-3 text-sm">
          {d.decision_reason && <p><span className="font-medium">Reviewer note: </span>{d.decision_reason}</p>}
          {!!flagged.length && <p className="mt-1">Flagged: {flagged.map((f) => titleCase(f.replace(/_/g, " "))).join(", ")}</p>}
          {!!(d.missing ?? []).length && <p className="mt-1">Missing: {(d.missing as string[]).map((f) => titleCase(f.replace(/_/g, " "))).join(", ")}</p>}
        </div>
      )}
      <div><p className="mb-2 text-sm font-medium">Documents</p><DocLinks kind={kind} id={id} docs={docs} /></div>
      <div><p className="mb-2 text-sm font-medium">Requirements for this setup</p><RequirementsView data={d.requirements} /></div>
      {!!(d.history ?? []).length && (
        <div><p className="mb-2 text-sm font-medium">History</p><ul className="divide-y rounded-md border text-sm">{(d.history as any[]).map((h, i) => <li key={i} className="flex flex-wrap justify-between gap-2 p-2"><span>{titleCase(String(h.from ?? "new"))} → {titleCase(String(h.to ?? ""))}{h.reason ? ` · ${h.reason}` : ""}</span><span className="text-xs text-muted-foreground">{dateTime(h.at)}</span></li>)}</ul></div>
      )}
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {d.status === "pending_review" && <Button size="sm" loading={action.isPending} onClick={() => action.mutate("start-review")}>Start review</Button>}
        {d.status === "under_review" && <Button size="sm" loading={action.isPending} onClick={() => action.mutate("approve")}>Approve</Button>}
        {["pending_review", "under_review"].includes(d.status) && <Button size="sm" variant="outline" onClick={() => setDecision("request-more")}>Request more info</Button>}
        {["pending_review", "under_review"].includes(d.status) && <Button size="sm" variant="destructive" onClick={() => setDecision("reject")}>Reject</Button>}
        {d.deletion_requested_at && ["incomplete", "rejected", "requires_resubmission"].includes(d.status) && <ConfirmButton title="Delete verification documents?" description="Permanently removes the uploaded files and marks the document records deleted. This cannot be undone." confirmLabel="Delete documents" disabled={purge.isPending} onConfirm={() => purge.mutate()}>Delete documents</ConfirmButton>}
      </div>
      {decision && <DecisionDialog kind={kind} id={id} action={decision} onClose={() => setDecision(null)} onDone={onDone} flaggedOptions={docs.map((x) => String(x.doc_type))} />}
    </div>
  );
}

function VerificationList({ kind }: { kind: Kind }) {
  const qc = useQueryClient();
  const [status, setStatus] = React.useState("");
  const [q, setQ] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const list = useQuery({
    queryKey: ["verification-list", kind, status, search, page],
    queryFn: () => get<any>(endpoint(kind) + qs({ status, q: search, page, per_page: 20 })),
  });
  const done = () => { void qc.invalidateQueries({ queryKey: ["verification-list", kind] }); void qc.invalidateQueries({ queryKey: ["admin-pending-counts"] }); };
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { setPage(1); setSearch(q); } }} />
        <Button variant="outline" onClick={() => { setPage(1); setSearch(q); }}>Search</Button>
        <Select className="w-56" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map((s) => <option key={s} value={s}>{titleCase(s.replace(/_/g, " "))}</option>)}</Select>
      </div>
      {list.isLoading ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => void qc.invalidateQueries({ queryKey: ["verification-list", kind] })} /> : (
        <>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground"><tr><th className="p-3">Applicant</th><th className="p-3">Setup</th><th className="p-3">Status</th><th className="p-3">Submitted</th><th className="p-3">Documents</th><th className="p-3 text-right">Actions</th></tr></thead>
              <tbody className="divide-y">
                {(list.data.data ?? []).map((r: any) => <tr key={r.id} className="hover:bg-muted/30">
                  <td className="p-3"><span className="font-medium">{r.business_name}</span><span className="block text-xs text-muted-foreground">{r.owner_name} · {r.owner_email}</span></td>
                  <td className="p-3">{titleCase(String(r.business_setup ?? ""))}</td>
                  <td className="p-3"><Badge>{titleCase(String(r.status ?? ""))}</Badge></td>
                  <td className="p-3 text-xs text-muted-foreground">{dateTime(r.submitted_at)}</td>
                  <td className="p-3">{r.doc_count}</td>
                  <td className="p-3 text-right"><div className="flex flex-wrap justify-end gap-1"><RequirementsButton label="View Requirements" /><Button size="sm" onClick={() => setSelected(r.id)}>Review</Button></div></td>
                </tr>)}
                {!(list.data.data ?? []).length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No applications found.</td></tr>}
              </tbody>
            </table>
          </div>
          <Card className="mt-3"><Pagination page={list.data.page} perPage={list.data.per_page} total={list.data.total} onPage={setPage} /></Card>
        </>
      )}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent title="Verification application" description="Private documents are only shown to platform administrators and are audited when opened." wide>
          {selected && <Detail kind={kind} id={selected} onDone={done} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function Verifications() {
  return (
    <>
      <PageHeader title="Verification reviews" description="Merchant and supplier KYC. Review documents, request more information, approve or reject with a recorded reason." />
      <Tabs defaultValue="merchant">
        <TabsList><TabsTrigger value="merchant">Merchants</TabsTrigger><TabsTrigger value="supplier">Suppliers</TabsTrigger></TabsList>
        <TabsContent value="merchant"><VerificationList kind="merchant" /></TabsContent>
        <TabsContent value="supplier"><VerificationList kind="supplier" /></TabsContent>
      </Tabs>
    </>
  );
}

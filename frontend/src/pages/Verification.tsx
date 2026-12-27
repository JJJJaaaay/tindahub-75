import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, post, put, uploadForm, qs } from "@/lib/api";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, ConfirmButton, Dialog, DialogContent, ErrorBox, Field, Input, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { toast } from "@/store/toast";
import { dateTime, titleCase } from "@/lib/utils";

type Audience = "merchant" | "supplier";
const base = (a: Audience) => (a === "merchant" ? "/m/verification" : "/s/verification");
const businessTypes = ["sole_proprietor", "partnership", "corporation", "cooperative", "online_seller", "other"];

export function RequirementsView({ data }: { data: any }) {
  if (!data) return <Spinner label="Loading requirements" />;
  const docs: any[] = data.documents ?? [];
  return (
    <div className="space-y-4">
      <div className="rounded-md bg-muted p-3 text-sm">
        <p className="font-medium">Declared setup: {titleCase(String(data.business_setup ?? ""))}</p>
        <p className="mt-1 text-muted-foreground">{data.identity_vs_business_registration?.note}</p>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">Identity documents</p>
        <p className="text-xs text-muted-foreground">{(data.identity_vs_business_registration?.identity ?? []).map((d: string) => titleCase(d.replace(/_/g, " "))).join(", ")}</p>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">Business registration proof</p>
        <p className="text-xs text-muted-foreground">{(data.identity_vs_business_registration?.business_registration ?? []).map((d: string) => titleCase(d.replace(/_/g, " "))).join(", ")}</p>
      </div>
      <ul className="divide-y rounded-md border text-sm">
        {docs.map((d) => (
          <li key={d.type} className="flex flex-wrap items-start justify-between gap-2 p-3">
            <span>
              <span className="font-medium">{d.label}</span>
              {d.required && <Badge tone="amber" className="ml-2">required</Badge>}
              {d.note && <span className="mt-1 block text-xs text-muted-foreground">{d.note}</span>}
            </span>
            <span className="text-xs uppercase text-muted-foreground">{d.category === "identity" ? "identity" : "business"}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{data.review_sla}</p>
    </div>
  );
}

export function RequirementsButton({ label = "View Requirements" }: { label?: string }) {
  const [open, setOpen] = React.useState(false);
  const q = useQuery({ queryKey: ["verification-requirements", "online_only"], queryFn: () => get<any>("/verification/requirements?business_setup=online_only"), enabled: open });
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Verification requirements" description="What is required for the declared business setup." wide>
          {q.isLoading ? <Spinner /> : q.isError ? <ErrorBox error={q.error} /> : <RequirementsView data={q.data} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function BusinessCard({ audience, data }: { audience: Audience; data: any }) {
  const qc = useQueryClient();
  const app = data.application ?? {};
  const [form, setForm] = React.useState({
    business_name: "", business_address: "", contact_number: "", business_type: "", business_setup: "online_only", privacy_ack: false, store_slug: "",
  });
  React.useEffect(() => {
    setForm({
      business_name: String(app.business_name ?? ""),
      business_address: String(app.business_address ?? ""),
      contact_number: String(app.contact_number ?? ""),
      business_type: String(app.business_type ?? "online_seller"),
      business_setup: "online_only",
      privacy_ack: !!app.privacy_ack_at,
      store_slug: "",
    });
  }, [app.business_name, app.business_address, app.contact_number, app.business_type, app.business_setup, app.privacy_ack_at]);
  const save = useMutation({
    mutationFn: (v: typeof form) => put(`${base(audience)}/business`, v),
    onSuccess: (r: any) => { toast.success("Business information saved"); void qc.invalidateQueries({ queryKey: [audience + "-verification"] }); void qc.invalidateQueries({ queryKey: ["verification-requirements", r.requirements?.business_setup] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const set = (k: keyof typeof form, v: string | boolean) => setForm({ ...form, [k]: v });
  return (
    <Card>
      <CardHeader><CardTitle>Business information</CardTitle></CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}>
          <Field label="Registered business / store name" htmlFor="v-name"><Input id="v-name" value={form.business_name} onChange={(e) => set("business_name", e.target.value)} required /></Field>
          <Field label="Contact number" htmlFor="v-phone"><Input id="v-phone" value={form.contact_number} onChange={(e) => set("contact_number", e.target.value)} required /></Field>
          <Field label="Business type" htmlFor="v-type"><Select id="v-type" value={form.business_type} onChange={(e) => set("business_type", e.target.value)}>{businessTypes.map((t) => <option key={t} value={t}>{titleCase(t.replace(/_/g, " "))}</option>)}</Select></Field>
          <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground sm:col-span-2">
            <p className="font-medium text-foreground">Online-only dropshipping verification</p>
            <p className="mt-1">Identity documents + DTI/SEC business registration only. No physical-store, barangay or BIR permit is required.</p>
          </div>
          <div className="sm:col-span-2"><Field label="Full business address" htmlFor="v-address"><Textarea id="v-address" value={form.business_address} onChange={(e) => set("business_address", e.target.value)} required /></Field></div>
          {audience === "merchant" && (
            <div className="sm:col-span-2"><Field label="Change store link (optional)" htmlFor="v-slug" hint="Only while your application is not under review."><Input id="v-slug" value={form.store_slug} placeholder="your-store" onChange={(e) => set("store_slug", e.target.value)} /></Field></div>
          )}
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-1" checked={form.privacy_ack} onChange={(e) => set("privacy_ack", e.target.checked)} />
            <span>I consent to TindaHUB processing these documents for identity/business verification, and I have read the privacy notice. I understand private documents are never shown to customers.</span>
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" loading={save.isPending} disabled={!data.editable}>Save information</Button>
            <RequirementsButton />
            {!data.editable && <span className="text-xs text-muted-foreground">Locked while under review or after approval.</span>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function DocumentsCard({ audience, data }: { audience: Audience; data: any }) {
  const qc = useQueryClient();
  const [uploading, setUploading] = React.useState<string>("");
  const docs: any[] = data.documents ?? [];
  const flagged: string[] = data.application?.flagged_docs ?? [];
  const optional: string[] = [];
  const refresh = () => void qc.invalidateQueries({ queryKey: [audience + "-verification"] });
  const upload = async (docType: string, file: File | undefined) => {
    if (!file) return;
    setUploading(docType);
    try {
      const fd = new FormData(); fd.append("doc_type", docType); fd.append("file", file);
      await uploadForm(`${base(audience)}/documents`, fd);
      toast.success("Document uploaded"); refresh();
    } catch (e) { toast.error((e as Error).message); } finally { setUploading(""); }
  };
  const remove = useMutation({
    mutationFn: (id: string) => del(`${base(audience)}/documents/${id}`),
    onSuccess: () => { toast.success("Document removed"); refresh(); }, onError: (e: Error) => toast.error(e.message),
  });
  const link = (id: string) => `/api/v1${base(audience)}/documents/${id}`;
  return (
    <Card>
      <CardHeader><CardTitle>Verification documents</CardTitle></CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">Upload JPG, PNG or PDF. Images up to {data.limits?.image_mb ?? 5} MB, PDFs up to {data.limits?.pdf_mb ?? 8} MB. Files are stored privately and streamed only through authenticated links.</p>
        <ul className="divide-y rounded-md border">
          {(data.requirements?.documents ?? []).map((d: any) => {
            const current = docs.find((x) => x.doc_type === d.type);
            return (
              <li key={d.type} className="grid gap-2 p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <div>
                  <p className="text-sm font-medium">{d.label} {d.required && <Badge tone="amber">required</Badge>} {flagged.includes(d.type) && <Badge tone="red">flagged - replace</Badge>}</p>
                  <p className="text-xs text-muted-foreground">{d.note || (d.required ? "Required for online-only dropshipping verification." : "Optional; provide if applicable.")}</p>
                  {current && <p className="mt-1 text-xs text-muted-foreground">{current.mime_type} · {Math.round(num(current.size_bytes) / 1024)} KB · {dateTime(current.uploaded_at)}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {current && <a href={link(current.id)} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">View</a>}
                  {current && optional.includes(d.type) && data.editable && <ConfirmButton title="Remove document?" description="You can upload a replacement at any time before submission." onConfirm={() => remove.mutate(String(current.id))}>Remove</ConfirmButton>}
                  {data.editable && (
                    <label className="cursor-pointer text-sm text-primary underline">
                      {current ? "Replace" : "Upload"}
                      <input type="file" accept=".jpg,.jpeg,.png,.pdf" className="sr-only" disabled={!!uploading} onChange={(e) => void upload(d.type, e.target.files?.[0])} />
                      {uploading === d.type && <span className="ml-1">uploading…</span>}
                    </label>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {!!(data.missing ?? []).length && <p role="alert" className="mt-3 text-sm text-destructive">Missing required documents: {(data.missing as string[]).map((m) => titleCase(m.replace(/_/g, " "))).join(", ")}</p>}
      </CardContent>
    </Card>
  );
}
const num = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));

function DecisionCard({ audience, data }: { audience: Audience; data: any }) {
  const qc = useQueryClient();
  const [reason, setReason] = React.useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: [audience + "-verification"] });
  const submit = useMutation({ mutationFn: () => post(`${base(audience)}/submit`, {}), onSuccess: () => { toast.success("Application submitted for review"); refresh(); }, onError: (e: Error) => toast.error(e.message) });
  const deletion = useMutation({ mutationFn: () => post(`${base(audience)}/deletion-request`, { reason }), onSuccess: () => { toast.success("Deletion request sent to the platform administrator"); setReason(""); refresh(); }, onError: (e: Error) => toast.error(e.message) });
  const deadline = data.application?.more_info_deadline_at;
  return (
    <Card>
      <CardHeader><CardTitle>Submit and privacy</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {data.application?.status === "requires_resubmission" && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
            <p className="font-medium">More information requested</p>
            <p className="mt-1">{data.application.decision_reason}</p>
            <p className="mt-1 text-xs">Please resubmit by {dateTime(deadline)} (7 calendar days). After that the application is closed; you may start again.</p>
          </div>
        )}
        {data.application?.status === "incomplete" && data.application?.closed_reason === "more_info_deadline_passed" && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
            <p className="font-medium">Resubmission window expired</p>
            <p className="mt-1">The 7-day window to submit the requested information passed, so the application was closed. You can update your details and resubmit below.</p>
          </div>
        )}
        {!!data.application?.decision_reason && !["requires_resubmission", "rejected"].includes(String(data.application.status)) && (
          <p className="rounded-md bg-muted p-3 text-sm">{data.application.decision_reason}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!data.editable || !!data.missing?.length} loading={submit.isPending} onClick={() => submit.mutate()}>Submit for review</Button>
          <span className="text-xs text-muted-foreground">Status: <Badge>{titleCase(String(data.application?.status ?? ""))}</Badge></span>
        </div>
        <div className="border-t pt-3">
          {["incomplete", "rejected", "requires_resubmission"].includes(String(data.application?.status)) ? (
            <Field label="Request deletion of verification documents" htmlFor="del-reason" hint={data.application?.deletion_requested_at ? "A deletion request is already pending with the platform administrator." : "You can ask the platform administrator to delete the documents of an unfinished, rejected or expired application."}>
              <div className="flex gap-2"><Input id="del-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" /><Button variant="outline" disabled={deletion.isPending} onClick={() => deletion.mutate()}>{data.application?.deletion_requested_at ? "Resend request" : "Send request"}</Button></div>
            </Field>
          ) : (
            <p className="text-xs text-muted-foreground">Verification documents are retained while an application is submitted, under review or approved. Deletion requests are available for unfinished, rejected or expired applications.</p>
          )}
        </div>
        {!!(data.history ?? []).length && (
          <div>
            <p className="mb-1 text-sm font-medium">Status history</p>
            <ul className="divide-y rounded-md border text-sm">
              {(data.history as any[]).map((h, i) => <li key={i} className="flex flex-wrap justify-between gap-2 p-2"><span>{titleCase(String(h.from ?? "new"))} → {titleCase(String(h.to ?? ""))}{h.reason ? ` · ${h.reason}` : ""}</span><span className="text-xs text-muted-foreground">{dateTime(h.at)}</span></li>)}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function VerificationPage({ audience }: { audience: Audience }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [audience + "-verification"], queryFn: () => get<any>(base(audience)), retry: false });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <><PageHeader title="Business verification" /><ErrorBox error={q.error} retry={() => void qc.invalidateQueries({ queryKey: [audience + "-verification"] })} /></>;
  const d = q.data;
  return (
    <>
      <PageHeader title="Business verification" description="Tell us how your business operates, upload private documents, and submit for platform review." actions={<RequirementsButton />} />
      <div className="space-y-4">
        <BusinessCard audience={audience} data={d} />
        <DocumentsCard audience={audience} data={d} />
        <DecisionCard audience={audience} data={d} />
      </div>
    </>
  );
}

export default function MerchantVerification() { return <VerificationPage audience="merchant" />; }
export function SupplierVerification() { return <VerificationPage audience="supplier" />; }

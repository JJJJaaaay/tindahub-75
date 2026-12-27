import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as AlertPrimitive from "@radix-ui/react-alert-dialog";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 active:translate-y-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-[0_6px_22px_-8px_hsl(var(--primary)/0.7)] hover:brightness-110 hover:-translate-y-0.5",
        secondary: "bg-secondary text-secondary-foreground border border-border/60 hover:bg-secondary/80",
        outline: "border border-border bg-card/70 hover:border-primary/50 hover:bg-accent/50 hover:text-accent-foreground",
        ghost: "hover:bg-accent/60 hover:text-accent-foreground",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: { default: "h-10 px-4 py-2", sm: "h-8 px-3 text-xs", lg: "h-11 px-6", icon: "h-9 w-9" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { asChild?: boolean; loading?: boolean }
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild, loading, children, disabled, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
      {asChild ? children : (<>{loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{children}</>)}
    </Comp>
  );
});
Button.displayName = "Button";

const fieldClass = "flex w-full rounded-lg border border-input bg-card/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/70 shadow-sm transition-colors focus:border-primary/70 focus:ring-2 focus:ring-primary/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, type, ...props }, ref) => (
  <input ref={ref} type={type} className={cn(fieldClass, "h-10", className)} {...props} />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldClass, "min-h-[84px] resize-y", className)} {...props} />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select ref={ref} className={cn(fieldClass, "h-10 cursor-pointer", className)} {...props}>{children}</select>
));
Select.displayName = "Select";

export const Label = ({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
  <label className={cn("text-xs font-semibold tracking-wide text-foreground/90", className)} {...props} />
);

export const Card = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("relative min-w-0 rounded-xl border border-border/70 bg-card/90 text-card-foreground shadow-[0_10px_34px_-22px_rgba(0,0,0,0.9)] backdrop-blur-sm", className)} {...props} />
);
export const CardHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn("flex flex-col gap-1 p-4 sm:p-5", className)} {...props} />;
export const CardTitle = ({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => <h3 className={cn("text-base font-semibold tracking-tight", className)} {...props} />;
export const CardContent = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn("p-4 pt-0 sm:p-5 sm:pt-0", className)} {...props} />;

const badgeColors: Record<string, string> = {
  green: "border-emerald-500/25 bg-emerald-500/12 text-emerald-300",
  red: "border-red-500/25 bg-red-500/12 text-red-300",
  amber: "border-amber-500/25 bg-amber-500/12 text-amber-300",
  blue: "border-sky-500/25 bg-sky-500/12 text-sky-300",
  gray: "border-border bg-secondary/80 text-secondary-foreground",
  purple: "border-violet-500/25 bg-violet-500/12 text-violet-300",
};
const statusColor: Record<string, string> = {
  active: "green", approved: "green", paid: "green", completed: "green", delivered: "green", processed: "green", received: "green", closed: "green", sent: "blue", confirmed: "blue", accepted: "blue", processing: "blue", shipped: "blue", in_transit: "blue", picked: "blue", packed: "blue", put_away: "green",
  pending: "amber", draft: "gray", open: "amber", requested: "amber", unmatched: "amber", cod_pending: "amber", partially_shipped: "purple", partially_refunded: "purple", partial: "purple", unpaid: "amber",
  cancelled: "red", rejected: "red", failed: "red", suspended: "red", deactivated: "red", refunded: "red", voided: "red", returned: "red", disabled: "red", matched: "green", ignored: "gray", sold: "green",
};
export const Badge = ({ children, tone, className }: { children: React.ReactNode; tone?: string; className?: string }) => {
  const key = tone ?? statusColor[String(children).toLowerCase().replace(/ /g, "_")] ?? "gray";
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide", badgeColors[key] ?? badgeColors.gray, className)}>{typeof children === "string" ? children.replace(/_/g, " ") : children}</span>;
};

/** Image with a graceful fallback when the file is missing or fails to load. */
export function SafeImage({ src, alt, className, fallback }: { src?: string | null; alt?: string; className?: string; fallback?: React.ReactNode }) {
  const [failed, setFailed] = React.useState(false);
  if (!src || failed) return <>{fallback ?? null}</>;
  return <img src={src} alt={alt ?? ""} className={className} loading="lazy" onError={() => setFailed(true)} />;
}

export const Spinner = ({ label = "Loading" }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2.5 p-10 text-sm text-muted-foreground">
    <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /> {label}…
  </div>
);

/** Skeleton rows for loading tables and detail panels without layout shift. */
export function Skeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-3 p-4", className)} aria-hidden>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="th-skeleton h-9 w-full" style={{ opacity: 1 - i * 0.1 }} />)}
    </div>
  );
}

export const EmptyState = ({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) => (
  <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
    <span className="mb-1 grid h-14 w-14 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-inner"><Inbox className="h-6 w-6" aria-hidden /></span>
    <p className="text-base font-semibold tracking-tight">{title}</p>
    {hint && <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{hint}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);

export const ErrorBox = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
    <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />{error instanceof Error ? error.message : "Something went wrong"}</span>
    {retry && <Button size="sm" variant="outline" onClick={retry}>Try again</Button>}
  </div>
);

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogContent = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { title: string; description?: string; wide?: boolean }>(
  ({ className, children, title, description, wide, ...props }, ref) => (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm th-overlay-in" />
      <DialogPrimitive.Content ref={ref} aria-describedby={description ? undefined : undefined} className={cn("fixed left-1/2 top-1/2 z-50 flex max-h-[94dvh] w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xl th-anim-pop sm:max-h-[min(90dvh,820px)] sm:w-[calc(100%-2rem)] sm:rounded-2xl", wide ? "sm:max-w-3xl" : "sm:max-w-lg", className)} {...props}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border/60 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-base font-semibold tracking-tight sm:text-lg">{title}</DialogPrimitive.Title>
            {description ? <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close className="shrink-0 rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground" aria-label="Close"><X className="h-4 w-4" /></DialogPrimitive.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-5 sm:py-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  ),
);
DialogContent.displayName = "DialogContent";

export function ConfirmButton({ children, title, description, onConfirm, variant = "destructive", size = "sm", confirmLabel = "Confirm", disabled }: { children: React.ReactNode; title: string; description: string; onConfirm: () => void | Promise<void>; variant?: ButtonProps["variant"]; size?: ButtonProps["size"]; confirmLabel?: string; disabled?: boolean }) {
  return (
    <AlertPrimitive.Root>
      <AlertPrimitive.Trigger asChild><Button variant={variant} size={size} disabled={disabled}>{children}</Button></AlertPrimitive.Trigger>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm th-overlay-in" />
        <AlertPrimitive.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xl th-anim-pop sm:max-w-md sm:rounded-2xl">
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            <AlertPrimitive.Title className="text-base font-semibold tracking-tight sm:text-lg">{title}</AlertPrimitive.Title>
            <AlertPrimitive.Description className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</AlertPrimitive.Description>
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-border/60 px-4 py-3 sm:px-5">
            <AlertPrimitive.Cancel asChild><Button variant="outline">Cancel</Button></AlertPrimitive.Cancel>
            <AlertPrimitive.Action asChild><Button variant={variant === "destructive" ? "destructive" : "default"} onClick={() => void onConfirm()}>{confirmLabel}</Button></AlertPrimitive.Action>
          </div>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  );
}

export const Tabs = TabsPrimitive.Root;
export const TabsList = ({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) => (
  <TabsPrimitive.List className={cn("mb-5 flex flex-wrap gap-1 rounded-xl border border-border/60 bg-muted/50 p-1", className)} {...props} />
);
export const TabsTrigger = ({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger className={cn("rounded-lg px-3.5 py-1.5 text-sm font-medium text-muted-foreground transition-all hover:text-foreground data-[state=active]:bg-primary/15 data-[state=active]:text-primary data-[state=active]:shadow-sm", className)} {...props} />
);
export const TabsContent = TabsPrimitive.Content;

export function Field({ label, error, children, hint, htmlFor }: { label: string; error?: string; children: React.ReactNode; hint?: string; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="th-anim-in mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, icon: Icon }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <Card className="group overflow-hidden transition duration-300 hover:border-primary/35 hover:shadow-[0_16px_40px_-24px_hsl(var(--primary)/0.5)]">
      <div className="h-[2px] w-full bg-gradient-to-r from-primary/60 via-primary/20 to-transparent opacity-70 transition-opacity group-hover:opacity-100" />
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
          {Icon && <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" aria-hidden /></span>}
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function Pagination({ page, perPage, total, onPage }: { page: number; perPage: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3 text-sm text-muted-foreground">
      <span className="text-xs">{total} {total === 1 ? "record" : "records"}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft className="h-3.5 w-3.5" />Previous</Button>
        <span className="text-xs font-medium tabular-nums">Page {page} of {pages}</span>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next<ChevronRight className="h-3.5 w-3.5" /></Button>
      </div>
    </div>
  );
}

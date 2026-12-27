import { CheckCircle2, AlertTriangle, X } from "lucide-react";
import { useToasts } from "@/store/toast";
import { cn } from "@/lib/utils";

export function Toaster() {
  const { items, dismiss } = useToasts();
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(92vw,23rem)] flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} role="status" className={cn("th-anim-toast pointer-events-auto flex items-start justify-between gap-3 rounded-xl border bg-card/95 px-4 py-3 text-sm shadow-2xl backdrop-blur", t.kind === "error" ? "border-destructive/50" : "border-primary/30")}>
          <span className="flex items-start gap-2.5">
            {t.kind === "error" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />}
            <span className="leading-snug">{t.title}</span>
          </span>
          <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="rounded p-0.5 text-muted-foreground transition hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
      ))}
    </div>
  );
}

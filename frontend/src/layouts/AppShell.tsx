import * as React from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronLeft, ChevronRight, LogOut, Menu, ShieldCheck, Store, X, type LucideIcon } from "lucide-react";
import { get, post } from "@/lib/api";
import { badgeCount, usePendingCounts } from "@/lib/pending";
import { homeFor, useAuth } from "@/store/auth";
import { Badge, Button } from "@/components/ui";
import { cn, titleCase } from "@/lib/utils";

export interface NavItem { to: string; label: string; icon: LucideIcon; perm?: string; end?: boolean }
export interface NavSection { title?: string; items: NavItem[] }

export function AppShell({ brand, nav, notifPath }: { brand: string; nav: NavSection[]; notifPath: string }) {
  const [open, setOpen] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);
  const me = useAuth((s) => s.me);
  const can = useAuth((s) => s.can);
  const setMe = useAuth((s) => s.setMe);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const notif = useQuery({ queryKey: ["notifications-count"], queryFn: () => get<{ unread: number }>("/me/notifications"), refetchInterval: 60000 });
  const pending = usePendingCounts();
  const pendingByRoute: Record<string, number | undefined> = {
    "/admin/merchants": pending.data?.pending_merchants,
    "/admin/suppliers": pending.data?.pending_suppliers,
    "/admin/verifications": pending.data?.pending_verifications,
  };
  const logout = async () => { try { await post("/auth/logout"); } finally { setMe(null); qc.clear(); navigate("/login"); } };
  const visible = nav.map((s) => ({ ...s, items: s.items.filter((i) => !i.perm || can(i.perm)) })).filter((s) => s.items.length > 0);
  const sidebar = (mobile = false) => (
    <nav aria-label="Main" className="flex h-full flex-col gap-4 overflow-y-auto overflow-x-hidden px-2.5 py-3">
      {visible.map((s, i) => (
        <div key={i}>
          {s.title && !collapsed && <p className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground/70">{s.title}</p>}
          <ul className="space-y-0.5">
            {s.items.map((it) => {
              const count = badgeCount(pendingByRoute[it.to]);
              const badge = count ? (
                <span
                  aria-label={`${count} pending`}
                  className={cn(
                    "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-400/20 px-1 text-[10px] font-bold leading-none text-amber-300 ring-1 ring-amber-400/35",
                    collapsed && !mobile && "absolute right-1 top-1 h-4 min-w-4 px-0.5 text-[9px]",
                  )}
                >{count}</span>
              ) : null;
              return (
                <li key={it.to}>
                  <NavLink
                    to={it.to} end={it.end} onClick={() => mobile && setOpen(false)}
                    title={collapsed && !mobile ? (count ? `${it.label} (${count} pending)` : it.label) : undefined}
                    className={({ isActive }) => cn(
                      "group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-all duration-200",
                      "hover:bg-primary/[0.07] hover:text-foreground",
                      isActive && "bg-primary/12 font-semibold text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.18)]",
                      collapsed && !mobile && "justify-center px-0",
                    )}
                  >
                    {({ isActive }) => <>
                      {isActive && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary" aria-hidden />}
                      <it.icon className="h-[18px] w-[18px] shrink-0 transition-transform group-hover:scale-105" aria-hidden />
                      {!(collapsed && !mobile) && <span className="truncate">{it.label}</span>}
                      {badge}
                    </>}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-screen bg-background">
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border/70 bg-card/95 shadow-2xl lg:flex transition-[width] duration-300", collapsed ? "w-[72px]" : "w-64")}>
        <div className={cn("flex h-16 items-center border-b border-border/70", collapsed ? "justify-center px-2" : "gap-2.5 px-4")}>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-[0_6px_18px_-6px_hsl(var(--primary)/0.8)]"><Store className="h-4 w-4" aria-hidden /></span>
          {!collapsed && <div className="min-w-0"><p className="truncate text-sm font-bold tracking-tight">{brand}</p><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{me ? titleCase(me.user.role).replace(" ", "") : "Workspace"}</p></div>}
        </div>
        <div className="min-h-0 flex-1">{sidebar()}</div>
        {!collapsed && me && (
          <div className="border-t border-border/70 p-3">
            <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-muted/30 p-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">{me.user.full_name.charAt(0).toUpperCase()}</span>
              <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{me.user.full_name}</p><p className="truncate text-[11px] text-muted-foreground">{me.tenant?.name ?? titleCase(me.user.role)}</p></div>
            </div>
          </div>
        )}
        <button type="button" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="flex h-9 items-center justify-center border-t border-border/70 text-muted-foreground transition hover:bg-muted/40 hover:text-foreground">
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-0 flex h-full w-72 flex-col bg-card shadow-2xl th-anim-pop">
            <div className="flex h-16 items-center justify-between border-b border-border/70 px-4"><span className="flex items-center gap-2.5 font-bold"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Store className="h-4 w-4" /></span>{brand}</span><button aria-label="Close menu" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="h-5 w-5" /></button></div>
            <div className="min-h-0 flex-1">{sidebar(true)}</div>
            {me && <div className="border-t border-border/70 p-3"><Button variant="outline" className="w-full" onClick={() => void logout()}><LogOut className="h-4 w-4" />Log out</Button></div>}
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border/70 bg-card/90 px-3 shadow-sm backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><Menu className="h-5 w-5" /></Button>
            {me?.tenant && <span className="truncate text-sm font-semibold">{me.tenant.name}</span>}
            {me?.tenant && me.tenant.status !== "active" && <Badge>{me.tenant.status}</Badge>}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" onClick={() => navigate(notifPath)} className="relative">
              <Bell className="h-5 w-5" aria-hidden /><span className="sr-only">Notifications{notif.data?.unread ? `, ${notif.data.unread} unread` : ""}</span>
              {!!notif.data?.unread && <span aria-hidden className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">{notif.data.unread}</span>}
            </Button>
            <div className="hidden text-right text-xs leading-tight sm:block"><div className="font-semibold">{me?.user.full_name}</div><div className="text-muted-foreground">{me && titleCase(me.user.role)}</div></div>
            <Button asChild variant="ghost" size="sm"><NavLink to="/security" aria-label="Security"><ShieldCheck className="h-4 w-4" aria-hidden /><span className="hidden md:inline">Security</span></NavLink></Button>
            <Button variant="outline" size="sm" onClick={logout}><LogOut className="h-4 w-4" /><span className="hidden sm:inline">Log out</span></Button>
          </div>
        </header>
        <main className="flex-1 bg-muted/10 p-3 sm:p-6"><div className="th-anim-in mx-auto w-full max-w-[1440px]"><Outlet /></div></main>
      </div>
    </div>
  );
}

export function RequireRole({ roles, children }: { roles: string[]; children: React.ReactNode }) {
  const me = useAuth((s) => s.me);
  const loaded = useAuth((s) => s.loaded);
  const navigate = useNavigate();
  React.useEffect(() => {
    if (!loaded) return;
    if (!me) navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, { replace: true });
    else if (me.mfa_required || me.mfa_enrollment_required) navigate("/security", { replace: true });
    else if (!roles.includes(me.user.role)) navigate(homeFor(me), { replace: true });
  }, [me, loaded, roles, navigate]);
  if (!loaded || !me || !roles.includes(me.user.role) || me.mfa_required || me.mfa_enrollment_required) return <div className="flex min-h-screen items-center justify-center"><div className="th-skeleton h-10 w-40" /></div>;
  return <>{children}</>;
}

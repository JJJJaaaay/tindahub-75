import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";
import { useAuth } from "@/store/auth";

export interface PendingCounts {
  pending_merchants: number;
  pending_suppliers: number;
  pending_verifications: number;
}

/** Live pending-action counts for platform administrators (polling fallback, no SSE/WS in stack). */
export function usePendingCounts() {
  const isAdmin = useAuth((s) => s.me?.user.role === "platform_admin");
  return useQuery({
    queryKey: ["admin-pending-counts"],
    queryFn: () => get<PendingCounts>("/admin/pending-counts"),
    enabled: isAdmin,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function badgeCount(n?: number): string | null {
  if (!n || n <= 0) return null;
  return n > 99 ? "99+" : String(n);
}

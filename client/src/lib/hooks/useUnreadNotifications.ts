import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { SLOW_POLLING_FALLBACK_MS, useSocketConnected } from "@/hooks/use-notifications";

export function useUnreadNotificationsCount() {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const { isAuthenticated } = useAuth();
  const socketConnected = useSocketConnected();

  return useQuery<{ count: number }, Error>({
    queryKey: ["unread-alerts-count", isAuthenticated],
    queryFn: async () => {
      const res = await apiRequest<{ count: number }>("GET", "/alerts/unread-count");
      if (!res.ok) throw new Error(res.error || "Failed to fetch unread alerts count");
      return res.data as { count: number };
    },
    enabled: isOnline && isAuthenticated,
    retry: false,
    // Événementiel via Socket.IO ; fallback lent (120 s) uniquement si WebSocket coupée
    refetchInterval: isOnline && isAuthenticated && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: isOnline && isAuthenticated,
    staleTime: 60_000,
  });
}

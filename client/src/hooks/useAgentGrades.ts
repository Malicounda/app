import { apiRequest } from "@/lib/api";
import { useQuery } from "@tanstack/react-query";

export interface AgentGradeOption {
  id: number;
  code: string;
  label: string;
  isActive?: boolean;
}

/**
 * Charge dynamiquement les grades actifs depuis `/api/agent-grades`
 * pour alimenter tous les formulaires de création et d'édition d'agents.
 */
export function useAgentGrades(enabled = true) {
  const { data: rawGrades = [], isLoading } = useQuery<AgentGradeOption[]>({
    queryKey: ["/api/agent-grades"],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const resp = await apiRequest<AgentGradeOption[]>("GET", "/api/agent-grades");
      if (!resp.ok || !Array.isArray(resp.data)) return [];
      return resp.data;
    },
  });

  const grades = rawGrades.filter((g) => g && g.isActive !== false && String(g.label || "").trim().length > 0);
  return { grades, isLoading };
}

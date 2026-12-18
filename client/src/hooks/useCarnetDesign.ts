import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  DEFAULT_CARNET_DESIGN_CONFIG,
  resolveCarnetDesign,
  sanitizeCarnetDesignConfig,
  type CarnetDesignConfig,
  type CarnetDesignModel,
  type CarnetResolutionContext,
} from '@shared/carnetDesign';
import { apiRequest } from '@/lib/api';

const STORAGE_KEY = 'scodi_carnet_design_v1';
export const CARNET_DESIGN_QUERY_KEY = ['/api/settings/carnet-design'] as const;

function readCachedCarnetDesign(): CarnetDesignConfig | undefined {
  try {
    if (typeof window === 'undefined') return undefined;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    return sanitizeCarnetDesignConfig(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function writeCachedCarnetDesign(config: CarnetDesignConfig): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Quota localStorage plein ou navigation privée : ignorer silencieusement
  }
}

export function useCarnetDesignConfig(enabled = true) {
  const cached = useMemo(() => readCachedCarnetDesign(), []);

  const query = useQuery<CarnetDesignConfig>({
    queryKey: CARNET_DESIGN_QUERY_KEY,
    enabled,
    staleTime: 30_000,
    gcTime: 30 * 60_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    placeholderData: cached ?? DEFAULT_CARNET_DESIGN_CONFIG,
    queryFn: async () => {
      const resp = await apiRequest<{ ok?: boolean; data?: CarnetDesignConfig }>(
        'GET',
        '/api/settings/carnet-design'
      );
      const raw = (resp?.data as any)?.data ?? resp?.data;
      if (resp?.ok && raw) {
        const clean = sanitizeCarnetDesignConfig(raw);
        writeCachedCarnetDesign(clean);
        return clean;
      }
      return readCachedCarnetDesign() ?? DEFAULT_CARNET_DESIGN_CONFIG;
    },
  });

  return {
    config: query.data ?? cached ?? DEFAULT_CARNET_DESIGN_CONFIG,
    isLoading: query.isLoading && !cached,
    refetch: query.refetch,
  };
}

export function useResolvedCarnetDesign(
  ctx: CarnetResolutionContext,
  enabled = true
): CarnetDesignModel {
  const { config } = useCarnetDesignConfig(enabled);

  const keysSignature = (ctx.permitCategoryKeys || []).filter(Boolean).join('|');
  const genresSignature = (ctx.permitGenres || []).filter(Boolean).join('|');
  const groupsSignature = (ctx.permitGroups || []).filter(Boolean).join('|');

  return useMemo(
    () =>
      resolveCarnetDesign(config, {
        userId: ctx.userId,
        isGuide: ctx.isGuide,
        permitCategoryKeys: ctx.permitCategoryKeys,
        permitGenres: ctx.permitGenres,
        permitGroups: ctx.permitGroups,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config, ctx.userId, ctx.isGuide, keysSignature, genresSignature, groupsSignature]
  );
}

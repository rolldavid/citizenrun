import { useQuery } from '@tanstack/react-query';

import { queryClient } from '@/platform/query-client';

/**
 * Whether "How we count" and the corrections page are there to be linked: the question Settings > About
 * asks, asked once in a visit and only while `wanted`. False until the server has said so, so no link
 * leads nowhere. The request is loaded on demand, since the shell stands on every page. The client is
 * the platform module's, so the root view-model may call this outside the query provider.
 */
export function useMethodPagesOpen(wanted: boolean): boolean {
  const { data } = useQuery(
    {
      queryKey: ['method-pages-open'],
      queryFn: async () => (await import('./method-pages-request')).askMethodPages(),
      enabled: wanted,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    queryClient.get(),
  );
  return wanted && data === true;
}

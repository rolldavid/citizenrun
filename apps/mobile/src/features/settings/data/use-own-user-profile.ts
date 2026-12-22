import type { UserProfile } from '@citizenrun/shared';
import { useGetUser } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-USR-01 for the viewer's own handle; nothing is asked without one. */
export function useOwnUserProfile(handle: string | null): UseQueryResult<UserProfile> {
  // The data is typed as the shared UserProfile, the response's schema.
  return useGetUser<UserProfile, Error>(handle ?? '', { query: { enabled: handle !== null } });
}

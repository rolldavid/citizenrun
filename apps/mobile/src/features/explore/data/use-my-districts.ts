import type { GetMyDistrictsResponse, ViewerDistrict } from '@citizenrun/shared';
import { useGetMyDistricts } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

function districtsOf(response: GetMyDistrictsResponse): readonly ViewerDistrict[] {
  return response.districts;
}

/** E-ME-18: the viewer's own districts with their outlines; invalidated when E-ME-13 succeeds. */
export function useMyDistricts(enabled: boolean): UseQueryResult<readonly ViewerDistrict[]> {
  return useGetMyDistricts<readonly ViewerDistrict[], Error>({
    query: { enabled, staleTime: Infinity, select: districtsOf },
  });
}

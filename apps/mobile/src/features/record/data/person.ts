import type { PersonDetail } from '@citizenrun/shared';
import { useGetPerson } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * E-PPL-01 by slug, with the same hook and parameters as the person page, so every feature that reads
 * a person shares one cache entry. Typed as the shared PersonDetail, the response's schema.
 */
export function usePersonBySlugQuery(slug: string): UseQueryResult<PersonDetail> {
  return useGetPerson<PersonDetail, Error>(slug);
}

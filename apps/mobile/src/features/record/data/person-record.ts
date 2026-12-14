import type { PersonRecord } from '@citizenrun/shared';
import { useGetPersonRecord } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * E-REC-01: one person's Record section. Typed as the shared PersonRecord, the response's schema.
 * Disabled until the section shows and the person is known.
 */
export function usePersonRecordQuery(
  personId: string | null,
  enabled: boolean,
): UseQueryResult<PersonRecord> {
  return useGetPersonRecord<PersonRecord, Error>(personId ?? '', {
    query: { enabled: enabled && personId !== null },
  });
}

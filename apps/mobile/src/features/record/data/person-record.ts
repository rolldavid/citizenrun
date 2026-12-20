import type { PersonRecord } from '@citizenrun/shared';
import {
  getGetPersonRecordQueryKey,
  getPersonRecord,
  useGetPersonRecord,
} from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

import { useRecordSharing } from './hold-query';
import { holdRecordQuote } from './quotes';

/**
 * E-REC-01: one person's Record section. Typed as the shared PersonRecord, the response's schema.
 * Disabled until the section shows and the person is known.
 */
export function usePersonRecordQuery(
  personId: string | null,
  enabled: boolean,
): UseQueryResult<PersonRecord> {
  return useGetPersonRecord<PersonRecord, Error>(personId ?? '', {
    query: {
      enabled: enabled && personId !== null,
      structuralSharing: useRecordSharing(getGetPersonRecordQueryKey(personId ?? '')),
      queryFn: async ({ client, signal }) => {
        const record = await getPersonRecord(personId ?? '', { signal });
        if (!signal.aborted && personId !== null) {
          for (const { ownWords } of record.topics) {
            if (ownWords?.underReview)
              holdRecordQuote(client, personId, ownWords.reportTarget.targetKey);
          }
        }
        return record;
      },
    },
  });
}

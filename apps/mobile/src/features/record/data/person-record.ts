import type { PersonRecord } from '@citizenrun/shared';
import {
  getGetPersonRecordQueryKey,
  getPersonRecord,
  useGetPersonRecord,
} from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

import { useRecordSharing } from './hold-query';
import { holdRecordQuote } from './quotes';
import { recordHoldMark } from './vote-holds';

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
        const id = personId ?? '';
        let mark: number;
        let record: Awaited<ReturnType<typeof getPersonRecord>>;
        // Counts read before a newly seen vote hold still include it: read them again.
        do {
          mark = recordHoldMark(client, id);
          record = await getPersonRecord(id, { signal });
        } while (!signal.aborted && recordHoldMark(client, id) !== mark);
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

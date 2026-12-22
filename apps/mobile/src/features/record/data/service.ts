import type { PersonDocuments, PersonService } from '@citizenrun/shared';
import { useGetPersonDocuments, useGetPersonService } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * `GET /v1/people/:id/service`: the person's committee seats and attendance per body and period, as
 * sent. Typed as the shared PersonService, the response's schema. Disabled until the section shows
 * and the person is known.
 */
export function usePersonServiceQuery(
  personId: string | null,
  enabled: boolean,
): UseQueryResult<PersonService> {
  return useGetPersonService<PersonService, Error>(personId ?? '', {
    query: { enabled: enabled && personId !== null },
  });
}

/**
 * `GET /v1/people/:id/documents`: the person's financial disclosures and ethics records, newest
 * first in each family, as sent. Typed as the shared PersonDocuments. Disabled as the section is.
 */
export function usePersonDocumentsQuery(
  personId: string | null,
  enabled: boolean,
): UseQueryResult<PersonDocuments> {
  return useGetPersonDocuments<PersonDocuments, Error>(personId ?? '', {
    query: { enabled: enabled && personId !== null },
  });
}

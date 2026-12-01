import type { FormView } from '@citizenrun/shared';
import { useListDeclarationForms } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** A page of E-FORM-01 as its schema has it; `nextCursor` is always null. */
export type DeclarationFormsPage = { items: readonly FormView[]; nextCursor: string | null };

// The blank's presigned URL lives 24 to 36 hours, so an answer is never reused across a day.
const FORMS_STALE_MS = 10 * 60 * 1000;

/** E-FORM-01: the official forms that apply to the declaration's ballot line. */
export function useDeclarationForms(
  declarationId: string | null,
  enabled: boolean,
): UseQueryResult<DeclarationFormsPage> {
  return useListDeclarationForms<DeclarationFormsPage, Error>(declarationId ?? '', {
    query: { enabled: enabled && declarationId !== null, staleTime: FORMS_STALE_MS },
  });
}

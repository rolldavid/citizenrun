import type { DeclarationDetail } from '@citizenrun/shared';
import { useGetDeclaration } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-RUN-03: the declaration and its run plan; nothing is fetched without an id. */
export function useDeclaration(declarationId: string | null): UseQueryResult<DeclarationDetail> {
  return useGetDeclaration<DeclarationDetail, Error>(declarationId ?? '', {
    query: { enabled: declarationId !== null },
  });
}

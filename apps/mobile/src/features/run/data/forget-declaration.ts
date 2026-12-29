import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  getListOfficeDeclarationsInfiniteQueryKey,
  getListOfficeDeclarationsQueryKey,
} from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';

import { patchOfficeViewerEverywhere } from '@/features/office';

/** After the server has ended a run: its office reads Run again, and nothing cached names the run. */
export function forgetDeclaration(
  client: QueryClient,
  run: { declarationId: string; officeId: string; officeSlug: string },
): void {
  const { declarationId, officeId, officeSlug } = run;
  patchOfficeViewerEverywhere(client, officeId, { running: false, declarationId: null });
  void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(officeSlug) });
  void client.invalidateQueries({ queryKey: getListOfficeDeclarationsQueryKey(officeId) });
  void client.invalidateQueries({
    queryKey: getListOfficeDeclarationsInfiniteQueryKey(officeId),
  });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
  client.removeQueries({ queryKey: getGetDeclarationQueryKey(declarationId), exact: true });
}

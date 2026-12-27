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
import { applyFeedPatch } from '@/lib/optimistic-feed';
import { calendar } from '@/platform/calendar';

/** After the server has ended a run: the phone's events of it go, and its office reads Run again. */
export async function forgetDeclaration(
  client: QueryClient,
  run: { declarationId: string; officeId: string; officeSlug: string },
): Promise<void> {
  const { declarationId, officeId, officeSlug } = run;
  // D-172: Android deletes the app's events of this declaration; iOS and the web do nothing.
  await calendar.removeDeclarationEvents(declarationId);
  patchOfficeViewerEverywhere(client, officeId, { running: false, declarationId: null });
  applyFeedPatch(client, { entity: 'office', id: officeId, running: false });
  void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(officeSlug) });
  void client.invalidateQueries({ queryKey: getListOfficeDeclarationsQueryKey(officeId) });
  void client.invalidateQueries({
    queryKey: getListOfficeDeclarationsInfiniteQueryKey(officeId),
  });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
  client.removeQueries({ queryKey: getGetDeclarationQueryKey(declarationId), exact: true });
}

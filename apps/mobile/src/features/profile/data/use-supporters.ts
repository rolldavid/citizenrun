import { useListHelpOffers } from '@citizenrun/shared/api';
import type { HelpOfferViewPage } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** The Supporters list's one page (E-HELP-03 received, 50 offers, newest first). */
export const SUPPORTERS_PAGE_SIZE = 50;

/** E-HELP-03: the first page of offers the viewer received; nothing is asked while not enabled. */
export function useSupportersPage(enabled: boolean): UseQueryResult<HelpOfferViewPage> {
  return useListHelpOffers<HelpOfferViewPage, Error>(
    { direction: 'received', limit: SUPPORTERS_PAGE_SIZE },
    { query: { enabled } },
  );
}

import type { CardContext } from '@citizenrun/cards';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { incomingWords } from '@citizenrun/shared/pages/office-holder';

import type { PersonRowProps } from '@/ui/components/person-row';

import { OFFICE_TEST_IDS } from './office-test-ids';

/** The winners who do not hold the office yet (D-1134), each as the same row as a holder. */
export function presentIncoming(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): PersonRowProps[] {
  return incomingWords(office, t, ctx).map(({ name, line }, index) => ({
    image: null,
    name,
    handle: null,
    line,
    tag: null,
    action: null,
    // The name comes from the election result, which has no page of the person.
    href: null,
    testID: `${OFFICE_TEST_IDS.incoming}-${String(index + 1)}`,
  }));
}

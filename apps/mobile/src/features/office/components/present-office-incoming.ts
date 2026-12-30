import type { CardContext } from '@citizenrun/cards';
import { incomingDayText, sentOrNull } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import type { PersonRowProps } from '@/ui/components/person-row';

import { OFFICE_TEST_IDS } from './office-test-ids';

type IncomingDay = Omit<NonNullable<OfficeDetail['incomingWinners']>, 'earlier'>;

/**
 * The winners who do not hold the office yet (D-1134), each as the same row as a holder, with the
 * line that says when the term begins (`incomingDayText`): the result proves no more. Empty where
 * the answer sends nobody.
 */
export function presentIncoming(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): PersonRowProps[] {
  const incoming = sentOrNull(office.incomingWinners);
  if (incoming === null) {
    return [];
  }
  // The seats of a board can be won in the general and in a runoff after it, each on its own day.
  const days: IncomingDay[] = [incoming, ...(sentOrNull(incoming.earlier) ?? [])];
  return days
    .flatMap((day) =>
      day.names.map((name) => ({
        name,
        line: incomingDayText(day, office.jurisdiction.timezone, ctx.now, t, ctx.locale),
      })),
    )
    .map(({ name, line }, index) => ({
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

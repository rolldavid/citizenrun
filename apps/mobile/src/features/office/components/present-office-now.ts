import { formatNumber, saysSeatsNotKnown, saysWhyUnnamed, sentOrNull } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { formatList } from '@/ui/present';

/** The holders the one row of a board names before it counts the rest. */
const NAMED = 2;

type Held = Pick<OfficeReadyData, 'office' | 'officeholders'>;

/**
 * Whether one person holds the office and nothing more is to be said of who does: the page's top then
 * shows the person, and there is no section of holders under it. A board of which one member is on
 * file is no such office.
 */
export function standsAlone({ office, officeholders }: Held): boolean {
  return (
    officeholders.length === 1 &&
    office.seats === 1 &&
    office.openSeat === null &&
    sentOrNull(office.endedOn) === null &&
    sentOrNull(office.incomingWinners) === null &&
    !saysWhyUnnamed(office) &&
    !saysSeatsNotKnown(office) &&
    (sentOrNull(office.holdersNotKnown) ?? 0) === 0
  );
}

/**
 * The holders of a board in one row: how many there are, and the first of them by name. Where a name
 * or the number of seats is not known the row gives no number, so the people on file are never taken
 * for the whole board.
 */
export function presentHeldBy(
  data: Held,
  t: TFunction,
  locale: string,
): { title: string; line: string } | null {
  const { office, officeholders } = data;
  const total = officeholders.length;
  if (total === 0 || standsAlone(data) || sentOrNull(office.endedOn) !== null) {
    return null;
  }
  const names = officeholders.slice(0, NAMED).map(({ holder }) => holder.person.name);
  const more = total - names.length;
  const whole =
    !saysSeatsNotKnown(office) &&
    !saysWhyUnnamed(office) &&
    (sentOrNull(office.holdersNotKnown) ?? 0) === 0;
  return {
    title: whole
      ? t('office:now.heldBy', { count: total, number: formatNumber(total, locale) })
      : t('office:section.holders'),
    line: formatList(
      more === 0
        ? names
        : [...names, t('office:now.more', { count: more, number: formatNumber(more, locale) })],
      t,
    ),
  };
}

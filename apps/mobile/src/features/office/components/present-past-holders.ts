import type { TFunction } from '@citizenrun/shared';

import type { PastHolderEntry, PastHolders } from '@/lib/view-models/over-time.types';
import { joinDots } from '@/ui/present/present-over-time';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type PastHolderRow = {
  key: string;
  name: string;
  /** "Seat 3 · 2015 to 2019"; null where neither is known. */
  line: string | null;
  /** The person's page; null for a name without one. */
  href: string | null;
  testID: string;
};

type Days = Pick<PastHolderEntry, 'from' | 'to' | 'days'>;

/** The year of a year, a month or a day; null where it names none. */
function yearOf(day: string | null): string | null {
  return /^\d{4}(?=$|-)/u.exec(day ?? '')?.[0] ?? null;
}

/**
 * The years in office, as far as they are known: "2015 to 2019", "2019", "until 2019", "from 2015".
 * Where the days are those of the lists that name the person, the words say so: they may have come
 * before the first of them and left after the last.
 */
export function pastYears({ from: first, to: last, days }: Days, t: TFunction): string | null {
  const [from, to] = [yearOf(first), yearOf(last)];
  if (days === 'listed') {
    if (from !== null && to !== null && from < to) {
      return t('office:past.listedRange', { from, to });
    }
    const year = to ?? from;
    return year === null ? null : t('office:past.listed', { year });
  }
  if (from !== null && to !== null) {
    return from < to ? t('office:past.range', { from, to }) : to;
  }
  if (to !== null) {
    return t('office:past.until', { year: to });
  }
  return from === null ? null : t('office:past.from', { year: from });
}

/** The people who held the office before, the newest first as sent. */
export function presentPastHolders(
  { entries }: PastHolders,
  t: TFunction,
  /** Whether the office has more than one seat: only then does a row name its own. */
  seats: boolean,
): PastHolderRow[] {
  return entries.map((entry, place) => {
    const parts = [seats ? entry.seatLabel : null, pastYears(entry, t)].filter(
      (part): part is string => part !== null && part !== '',
    );
    return {
      key: entry.key,
      name: entry.name,
      line: parts.length === 0 ? null : joinDots(parts, t),
      href: entry.href,
      testID: `${OFFICE_TEST_IDS.pastHolder}-${String(place + 1)}`,
    };
  });
}

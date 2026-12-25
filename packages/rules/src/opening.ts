import { toDayNumber } from './dates.ts';
import type { Citation, Computed, IsoDate, OpeningNotSet, OpeningOut } from './types.ts';

/** True when `opensOn` carries a computed opening date. */
export function isOpeningDate(opensOn: OpeningOut | null): opensOn is Computed<IsoDate> {
  return opensOn !== null && opensOn.value !== null;
}

/** True when `opensOn` records that statute sets a deadline with no opening date. */
export function isOpeningNotSet(opensOn: OpeningOut | null): opensOn is OpeningNotSet {
  return opensOn !== null && 'kind' in opensOn;
}

/**
 * Constructs a verified `not_set_by_law` opening entry. Throws RangeError if `readOn` is not a
 * calendar date or `sectionsRead` is empty.
 */
export function openingNotSet(
  citation: Citation,
  readOn: IsoDate,
  sectionsRead: readonly string[],
): OpeningNotSet {
  toDayNumber(readOn);
  const cleaned = sectionsRead.map((section) => section.trim()).filter((section) => section !== '');
  if (cleaned.length === 0) {
    throw new RangeError('not_set_by_law requires at least one statutory section in sectionsRead');
  }
  return {
    kind: 'not_set_by_law',
    value: null,
    citation,
    readOn,
    sectionsRead: cleaned,
  };
}

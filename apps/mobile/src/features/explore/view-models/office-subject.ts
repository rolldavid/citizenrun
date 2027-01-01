// What a visitor's press is about, as the sign-up prompt words it.
import type { CardContext } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { officeRowClosing, officeRowPlace } from '@citizenrun/shared/pages/office-row';

const BETWEEN = ' · ';

/** An office's place and, where one is known, when its filing closes. */
export function officeSubjectDetail(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const place = officeRowPlace(office, t);
  return office.filingDeadline === null
    ? place
    : [place, officeRowClosing(office, t, ctx, true).text].join(BETWEEN);
}

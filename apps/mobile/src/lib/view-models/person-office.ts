import { sentOrNull } from '@citizenrun/shared';
import type { PersonSearchItem } from '@citizenrun/shared';

import type { PersonOffice } from './common.types';

/**
 * The office a search says a person holds or runs for today; null where it says neither, as an
 * answer from before it said so does.
 */
export function personOfficeOf(
  item: Pick<PersonSearchItem, 'office'> & Partial<Pick<PersonSearchItem, 'officeStatus'>>,
): PersonOffice | null {
  const status = sentOrNull(item.officeStatus);
  return item.office === null || status === null ? null : { office: item.office, status };
}

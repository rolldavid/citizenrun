import { sentOrNull } from '@citizenrun/shared';
import type { PersonSearchItem } from '@citizenrun/shared';

import type { PersonOffice } from './common.types';

/**
 * The office a search says a person holds or runs for today; null where it says neither, as an
 * answer from before it said so does, and where it says what this app does not know.
 */
export function personOfficeOf(
  item: Pick<PersonSearchItem, 'office'> & Partial<Pick<PersonSearchItem, 'officeStatus'>>,
): PersonOffice | null {
  const status = sentOrNull(item.officeStatus);
  if (item.office === null || (status !== 'holds' && status !== 'runs')) return null;
  return { office: item.office, status };
}

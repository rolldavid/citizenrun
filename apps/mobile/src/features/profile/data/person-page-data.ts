import type { PersonDetail } from '@citizenrun/shared';

import type { PersonPageAnswer } from './use-person-page-answer';

/**
 * The person query's placeholder built from the page's data. The page leaves its owner out
 * (PERSON_USER_CONTENT_KEYS), so claimedBy is null, as it is of an unclaimed person. Null for a
 * claimed one: drawn without its owner the page would say another thing and then move under a
 * finger, so the server's own first view stays until the API has answered.
 */
export function personPlaceholderFromPage(answer: PersonPageAnswer): PersonDetail | null {
  if (answer.data.claimed) {
    return null;
  }
  return { ...answer.data, claimedBy: null };
}

import type { PersonDetail } from '@citizenrun/shared';

import type { PersonPageAnswer } from './use-person-page-answer';

/**
 * The person query's placeholder built from the page's data, with claimedBy, which the page leaves
 * out (PERSON_USER_CONTENT_KEYS), set to null: the value the API itself sends when the owner is not
 * visible.
 */
export function personPlaceholderFromPage(answer: PersonPageAnswer): PersonDetail {
  return { ...answer.data, claimedBy: null };
}

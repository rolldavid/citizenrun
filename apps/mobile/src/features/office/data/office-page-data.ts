import type { OfficeDetail } from '@citizenrun/shared';

import type { OfficePageAnswer } from './use-office-page-answer';

/**
 * The office query's placeholder built from the page's data: every key as sent, plus the two keys
 * the page leaves out (OFFICE_USER_CONTENT_KEYS) completed as [] and 0 only to satisfy the type.
 * While the query shows this placeholder the view-model sets userContentPending, and nothing draws
 * those two keys.
 */
export function officePlaceholderFromPage(answer: OfficePageAnswer): OfficeDetail {
  return { ...answer.data, declaredRunners: [], declaredRunnersCount: 0 };
}

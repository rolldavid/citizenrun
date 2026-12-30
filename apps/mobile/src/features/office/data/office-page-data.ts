import type { OfficeDetail } from '@citizenrun/shared';

import type { OfficePageAnswer } from './use-office-page-answer';

/**
 * The office query's placeholder built from the page's data: every key as sent, plus the one
 * the page leaves out (OFFICE_USER_CONTENT_KEYS) completed as [] only to satisfy the type. While the
 * query shows this placeholder the view-model sets userContentPending: nothing draws that key, and of
 * how many there are only the places kept for them.
 */
export function officePlaceholderFromPage(answer: OfficePageAnswer): OfficeDetail {
  return { ...answer.data, declaredRunners: [] };
}

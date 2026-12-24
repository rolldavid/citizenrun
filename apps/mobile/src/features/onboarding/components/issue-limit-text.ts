import { assertNever } from '@citizenrun/shared';

import type { IssueLimit } from '@/features/onboarding/view-models/use-issue-selection';

import type { StepT } from './step-translation';

/** The sentence of a limit that a press ran into. */
export function issueLimitText(limit: IssueLimit, t: StepT): string {
  switch (limit) {
    case 'selected':
      return t('onboarding:issues.maxPicked');
    case 'starred':
      return t('onboarding:issues.maxStarred');
    default:
      return assertNever(limit);
  }
}

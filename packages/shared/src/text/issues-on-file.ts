import type { OfficeSummary } from '../schemas/civic.ts';

/**
 * Whether anything on file says which issues an office decides. Without it the scores by a person's
 * issues are 0 for want of data: they say nothing of the office, and none of them is shown.
 */
export function issuesOnFile(office: Pick<OfficeSummary, 'issues'>): boolean {
  return office.issues.length > 0;
}

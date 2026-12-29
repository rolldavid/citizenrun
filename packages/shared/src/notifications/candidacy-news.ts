import { z } from 'zod';

/**
 * What a notice can say about a candidacy that is already known (D-1180): the status a list states, or
 * that a person who had left the race is a candidate again.
 */
export const CandidacyNewsSchema = z
  .enum(['qualified', 'on_ballot', 'advanced', 'withdrawn', 'disqualified', 'again'])
  .meta({ id: 'CandidacyNews' });

export type CandidacyNews = z.infer<typeof CandidacyNewsSchema>;

/**
 * The news only the followers of the person hear. A list certified for a whole ballot would give the
 * followers of its office one notice a candidate.
 */
const PERSON_ONLY: ReadonlySet<CandidacyNews> = new Set(['qualified', 'on_ballot', 'advanced']);

/** True when the followers of the office, and who runs for it, hear this news as well. */
export function officeHears(news: CandidacyNews): boolean {
  return !PERSON_ONLY.has(news);
}

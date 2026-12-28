import type { OfficeSummary, PersonSummary, UserSummary } from '@citizenrun/shared';

import type { PersonOffice } from '@/lib/view-models/common.types';

import type { CreateViewModel, TagResult } from './create.types';

// SCR-create: the pure parts of the tag picker. No React, no clock, no wording.

/** The shortest text the tag picker searches with, after one leading `@` is removed. */
export const TAG_SEARCH_MIN_CHARS = 2;

/** The text a search is asked with: trimmed, with one leading `@` removed. */
export function tagQueryOf(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
}

/** The tag picker's rows: offices, then people, then accounts, each in API order, de-duplicated by kind and id. */
export function mergeTagResults(
  offices: readonly OfficeSummary[],
  people: readonly { person: PersonSummary; office: PersonOffice | null }[],
  users: readonly UserSummary[],
): CreateViewModel['tagPicker']['results'] {
  const seen = new Set<string>();
  const results: TagResult[] = [];
  const add = (key: string, result: TagResult): void => {
    if (seen.has(key)) return;
    seen.add(key);
    results.push(result);
  };
  for (const office of offices) add(`office:${office.id}`, { kind: 'office', office });
  for (const { person, office } of people) {
    // E-EXP-04 already leaves out roster-only and retired people; they are never tagged.
    if (person.rosterOnly || person.retiredAt !== null) continue;
    add(`person:${person.id}`, {
      kind: 'person',
      person,
      ...(office === null ? {} : { office }),
    });
  }
  for (const user of users) add(`user:${user.id}`, { kind: 'user', user });
  return results;
}

/** The picker's status from the three queries. */
export function tagPickerStatus(
  queries: readonly { isPending: boolean; count: number | null }[],
  queryText: string,
): CreateViewModel['tagPicker']['status'] {
  if (tagQueryOf(queryText).length < TAG_SEARCH_MIN_CHARS) return 'idle';
  if (queries.some((query) => query.isPending)) return 'loading';
  // A query that failed counts as one that found nothing.
  if (queries.every((query) => (query.count ?? 0) === 0)) return 'empty';
  return 'ready';
}

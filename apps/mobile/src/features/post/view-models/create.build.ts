import type { FollowListItem, SearchResult } from '@citizenrun/shared';

import { personOfficeOf } from '@/lib/view-models/person-office';

import type { CreateViewModel, TagResult } from './create.types';

// SCR-create: the pure parts of the tag picker. No React, no clock, no wording.

/** The shortest text the tag picker searches with, after one leading `@` is removed. */
export const TAG_SEARCH_MIN_CHARS = 2;

/** The text a search is asked with: trimmed, with one leading `@` removed. */
export function tagQueryOf(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
}

/** The tag picker's rows in the order of the API's items, de-duplicated by kind and id; an item of a kind this app does not know is dropped. */
export function mergeTagResults(
  items: SearchResult['items'],
): CreateViewModel['tagPicker']['results'] {
  const seen = new Set<string>();
  const results: TagResult[] = [];
  const add = (key: string, result: TagResult): void => {
    if (seen.has(key)) return;
    seen.add(key);
    results.push(result);
  };
  for (const item of items) {
    switch (item.kind) {
      case 'office':
        add(`office:${item.office.id}`, { kind: 'office', office: item.office });
        break;
      case 'person': {
        const { person } = item;
        // E-EXP-04 already leaves out roster-only and retired people; they are never tagged.
        if (person.rosterOnly || person.retiredAt !== null) break;
        const office = personOfficeOf(item);
        add(`person:${person.id}`, {
          kind: 'person',
          person,
          ...(office === null ? {} : { office }),
        });
        break;
      }
      case 'user':
        add(`user:${item.user.id}`, { kind: 'user', user: item.user });
        break;
    }
  }
  return results;
}

/** The people and accounts among what the author follows: the offices tag no one. */
export function followedTags(items: readonly FollowListItem[]): readonly TagResult[] {
  return items.flatMap((item): TagResult[] => {
    if (item.targetType === 'user') return [{ kind: 'user', user: item.user }];
    if (item.targetType !== 'person') return [];
    const { person } = item;
    return person.rosterOnly || person.retiredAt !== null ? [] : [{ kind: 'person', person }];
  });
}

/** The picker's status from its queries. */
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

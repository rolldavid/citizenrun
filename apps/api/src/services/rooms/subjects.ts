import { readDiscussionCards, subjectKey } from '@citizenrun/db';
import type { DiscussionRecord } from '@citizenrun/db';
import { displayPersonName } from '@citizenrun/shared';
import type { DiscussionSubject, RoomSubject } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf, loadPersonSummaries } from '../civic/loaders.ts';

// The public record of a discussion as it is called now. No room keeps a title of its own.

type Card =
  Awaited<ReturnType<typeof readDiscussionCards>> extends Map<string, infer C> ? C : never;

/** The public record as others may see it; null without a public page. */
export function publicSubject(
  record: DiscussionRecord,
  card: Card | undefined,
): DiscussionSubject | null {
  if (record.standing === 'gone' || card === undefined) {
    return null;
  }
  return {
    kind: record.kind,
    id: record.id,
    slug: card.slug,
    name: record.kind === 'person' ? displayPersonName(card.name) : card.name,
    place: card.place,
  };
}

/** What a link may show anybody: which record it is and where. Null without a public page. */
export async function discussionSubject(
  deps: Deps,
  record: DiscussionRecord,
): Promise<DiscussionSubject | null> {
  if (record.standing === 'gone') {
    return null;
  }
  const cards = await readDiscussionCards(deps.db, [record]);
  return publicSubject(record, cards.get(subjectKey(record)));
}

/**
 * The same of many records by `subjectKey`, with the photo a person's page shows, its credit, and
 * whether new members are taken. A fixed number of statements; a record without a page is left out.
 */
export async function roomSubjects(
  deps: Deps,
  records: readonly DiscussionRecord[],
  viewerId: string,
  now: Date,
): Promise<Map<string, RoomSubject>> {
  const shown = records.filter((record) => record.standing !== 'gone');
  const subjects = new Map<string, RoomSubject>();
  if (shown.length === 0) {
    return subjects;
  }
  const cards = await readDiscussionCards(deps.db, shown);
  const personIds = shown.flatMap((record) => (record.kind === 'person' ? [record.id] : []));
  const people =
    personIds.length === 0
      ? null
      : await loadPersonSummaries(deps.db, {
          ids: [...new Set(personIds)],
          viewerId,
          now,
          ctx: civicReadContextOf(deps),
        });
  for (const record of shown) {
    const key = subjectKey(record);
    const subject = publicSubject(record, cards.get(key));
    if (subject !== null) {
      const person = record.kind === 'person' ? people?.get(record.id) : undefined;
      subjects.set(key, {
        ...subject,
        photo: person?.photo ?? null,
        photoCredit: person?.photoCredit ?? null,
        officeTypeId: cards.get(key)?.officeTypeId ?? null,
        standing: record.standing === 'ended' ? 'ended' : 'current',
      });
    }
  }
  return subjects;
}

/** The subject of one room; null without a public page. */
export async function roomSubject(
  deps: Deps,
  record: DiscussionRecord,
  viewerId: string,
  now: Date,
): Promise<RoomSubject | null> {
  const subjects = await roomSubjects(deps, [record], viewerId, now);
  return subjects.get(subjectKey(record)) ?? null;
}

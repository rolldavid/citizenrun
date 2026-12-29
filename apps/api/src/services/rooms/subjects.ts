import { readDiscussionCards, subjectKey } from '@citizenrun/db';
import type { DiscussionRecord } from '@citizenrun/db';
import { displayPersonName } from '@citizenrun/shared';
import type { DiscussionSubject, RoomSubject } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf, loadPersonSummaries } from '../civic/loaders.ts';

// The public record of a discussion as it is called now. No room keeps a title of its own.

/** What a link may show anybody: which record it is and where. Null without a public page. */
export async function discussionSubject(
  deps: Deps,
  record: DiscussionRecord,
): Promise<DiscussionSubject | null> {
  if (record.standing === 'gone') {
    return null;
  }
  const card = (await readDiscussionCards(deps.db, [record])).get(subjectKey(record));
  if (card === undefined) {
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

/** The same with the photo a person's page shows, its credit, and whether new members are taken. */
export async function roomSubject(
  deps: Deps,
  record: DiscussionRecord,
  viewerId: string,
  now: Date,
): Promise<RoomSubject | null> {
  const subject = await discussionSubject(deps, record);
  if (subject === null) {
    return null;
  }
  const standing = record.standing === 'ended' ? 'ended' : 'current';
  if (record.kind === 'office') {
    return { ...subject, photo: null, photoCredit: null, standing };
  }
  const people = await loadPersonSummaries(deps.db, {
    ids: [record.id],
    viewerId,
    now,
    ctx: civicReadContextOf(deps),
  });
  const person = people.get(record.id);
  return {
    ...subject,
    photo: person?.photo ?? null,
    photoCredit: person?.photoCredit ?? null,
    standing,
  };
}

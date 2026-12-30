import {
  candidacyChangedRow,
  newFilingRow,
  newRegistrationRow,
  standingCandidacyNews,
} from '@citizenrun/db';
import type { CandidacyLine, NotificationRowInput } from '@citizenrun/db';
import { assertNever, officeHears } from '@citizenrun/shared';
import type { FollowedEvent } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { readCandidacySubject, readFilingSubject } from './new-candidacy.ts';
import type { NewCandidacyDrop, Subject } from './new-candidacy.ts';

// The news of a candidacy, which the followers of its office and of its person hear (D-1180). It is read
// again for each page of them, so a page says what is true when it is written.

export type FollowedNews = {
  row: NotificationRowInput;
  subject: Subject;
  /** False for news only the followers of the person hear. */
  officeHears: boolean;
};

type Read = { news: FollowedNews } | { dropped: NewCandidacyDrop | 'undone' };

/** Every candidacy of the person in the election: one for each party line. */
async function readLines(ctx: JobContext, subject: Subject): Promise<CandidacyLine[]> {
  // index: candidacies_person_election_key
  return ctx.db.execute<CandidacyLine>(
    sql`select c.id, c.status, c.status_history as history from candidacies c
        where c.person_id = ${subject.person_id}::uuid and c.election_id = ${subject.election_id}::uuid`,
    'objects',
  );
}

async function readChange(
  ctx: JobContext,
  event: Extract<FollowedEvent, { event: 'candidacy_changed' }>,
): Promise<Read> {
  const { candidacyId, news, step } = event;
  const subject = await readCandidacySubject(ctx.db, { candidacyId, now: ctx.now() });
  if (subject === undefined) {
    return { dropped: 'gone' };
  }
  if (!subject.current_contest) {
    return { dropped: 'not_notifiable' };
  }
  if (subject.reported) {
    return { dropped: 'reported' };
  }
  const standing = standingCandidacyNews(candidacyId, await readLines(ctx, subject));
  if (standing?.news !== news || standing.step !== step) {
    return { dropped: 'undone' };
  }
  const row = candidacyChangedRow({
    ...standing,
    officeId: subject.office_id,
    personId: subject.person_id,
  });
  return { news: { row, subject, officeHears: officeHears(news) } };
}

/** What the event says now and who hears it, or why it says nothing any more. */
export async function readFollowedNews(ctx: JobContext, event: FollowedEvent): Promise<Read> {
  if (event.event === 'candidacy_changed') {
    return readChange(ctx, event);
  }
  const { candidacyId } = event;
  const found = await readFilingSubject(ctx.db, { candidacyId, now: ctx.now() }, event.event);
  if ('dropped' in found) {
    return found;
  }
  const { subject } = found;
  const about = {
    candidacyId: subject.id,
    officeId: subject.office_id,
    personId: subject.person_id,
  };
  switch (event.event) {
    case 'new_candidacy':
      return { news: { row: newFilingRow(about), subject, officeHears: true } };
    case 'new_registration':
      return { news: { row: newRegistrationRow(about), subject, officeHears: true } };
    default:
      return assertNever(event);
  }
}

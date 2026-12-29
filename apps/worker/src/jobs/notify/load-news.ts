import { newMoneyRow, newVoteRow } from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import { noticeWanted } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import { FIRST_USER_ID, followedPeople } from './followers.ts';
import { moneyFollowerBatch, readMoneyOffices } from './money-recipients.ts';
import {
  heardOf,
  holderNews,
  newsFollowerBatch,
  readTold,
  resultNews,
  rowsFor,
  waysOf,
} from './office-news-rows.ts';
import type { OfficeNews } from './office-news-rows.ts';
import { editionBefore, readCertifiedResults, readNewHolders } from './office-news.ts';
import type { Recipient } from './social-recipients.ts';
import { planVote, readVoteOffices, voteFollowerBatch, votesOf } from './vote-recipients.ts';
import type { VoteFollower } from './vote-recipients.ts';
import { NO_EMAIL, drop, finish, heartbeat, writePlanned } from './write-rows.ts';
import type { Counts, Planned } from './write-rows.ts';

// The news a load of the records, the money or a full one brings, told by J-notify.event: first to the
// followers of the office, then, while `activity_reader_on` is on, to those of the person who have not
// heard it with the office (D-1180). No row says which of the two it was.

type NotifyEventPayload = JobPayload<'notify.event'>;
type NewVotesEvent = Extract<NotifyEventPayload, { event: 'new_votes' }>;
type NewMoneyEvent = Extract<NotifyEventPayload, { event: 'new_money' }>;
type OfficeNewsEvent = Extract<NotifyEventPayload, { event: 'office_news' }>;

/** The ids to look for followers under, for each of these people somebody follows; empty while the switch is off. */
async function peopleToTell(
  ctx: JobContext,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  return (await ctx.flags.isOn('activity_reader_on'))
    ? followedPeople(ctx.db, personIds)
    : new Map();
}

/** Writes a row for each follower `read` gives, a batch at a time; no email. */
async function tell<T extends Recipient>(
  ctx: JobContext,
  totals: Counts,
  read: (after: string) => Promise<readonly T[]>,
  rowOf: (follower: T) => NotificationRowInput | null,
): Promise<void> {
  let after = FIRST_USER_ID;
  for (;;) {
    const batch = await read(after);
    const planned = batch.flatMap((recipient): Planned[] => {
      const row = rowOf(recipient);
      return row === null ? [] : [{ recipient, row }];
    });
    totals.recipients += planned.length;
    totals.inserted += await writePlanned(ctx, planned, NO_EMAIL);
    await heartbeat(ctx);
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      return;
    }
    after = last.userId;
  }
}

/**
 * A holder's recorded votes in one records load (D-945 item 4, D-948): one `new_vote` row per follower
 * and office, carrying the count, the follower's matching issues and the headline vote; and one per
 * person for who follows the person alone, with that person's votes. Sent only while `records_on` is on;
 * each follower batch is written in its own transaction, with its pushes debounced 15 minutes per user.
 */
export async function newVotes(payload: NewVotesEvent, ctx: JobContext): Promise<void> {
  const { bundleId, event } = payload;
  if (!(await ctx.flags.isOn('records_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const offices = await readVoteOffices(ctx.db, payload);
  const totals: Counts = { recipients: 0, inserted: 0 };
  for (const office of offices) {
    await tell(
      ctx,
      totals,
      (after) =>
        voteFollowerBatch(ctx.db, {
          targetType: 'office',
          targetIds: [office.officeId],
          after,
          notTold: [],
        }),
      (follower: VoteFollower) => {
        const plan = planVote(office, follower.issueIds);
        return plan === null ? null : newVoteRow({ officeId: office.officeId, bundleId, ...plan });
      },
    );
  }
  const voters = offices.flatMap((office) => office.votes.map((vote) => vote.personId));
  for (const [personId, targetIds] of await peopleToTell(ctx, voters)) {
    const own = votesOf(offices, personId);
    const [office] = own;
    if (office === undefined) {
      continue;
    }
    // The row an office's follower has of this load, whomever of its holders it names.
    const notTold = own.map(({ officeId }) => `new_vote:${officeId}:${bundleId}`);
    await tell(
      ctx,
      totals,
      (after) => voteFollowerBatch(ctx.db, { targetType: 'person', targetIds, after, notTold }),
      (follower: VoteFollower) => {
        const plan = planVote(office, follower.issueIds);
        return plan === null
          ? null
          : newVoteRow({ officeId: office.officeId, bundleId, ofPersonOnly: true, ...plan });
      },
    );
  }
  finish(ctx, event, totals);
}

/**
 * New money in one scope (D-948): one `new_money` row per follower, office and person whose covered
 * cycle total the load changed; who follows the person alone gets one, whatever offices they hold or run
 * for. Sent only while `funding_on` is on; a scope with no loaded cycle admits no person (fundingShown).
 * Batches and pushes as `new_votes`.
 */
export async function newMoney(payload: NewMoneyEvent, ctx: JobContext): Promise<void> {
  const { bundleId, event, scope } = payload;
  if (!(await ctx.flags.isOn('funding_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const news = (await readMoneyOffices(ctx.db, { ...payload, now: ctx.now() })).map((office) => ({
    ...office,
    row: newMoneyRow({ ...office, bundleId, scope }),
  }));
  const totals: Counts = { recipients: 0, inserted: 0 };
  for (const { officeId, row } of news) {
    await tell(
      ctx,
      totals,
      (after) =>
        moneyFollowerBatch(ctx.db, {
          targetType: 'office',
          targetIds: [officeId],
          after,
          notTold: [],
        }),
      () => row,
    );
  }
  const reported = news.map(({ personId }) => personId);
  for (const [personId, targetIds] of await peopleToTell(ctx, reported)) {
    const rows = news.filter((one) => one.personId === personId).map(({ row }) => row);
    const [row] = rows;
    if (row === undefined) {
      continue;
    }
    const notTold = rows.map(({ dedupeKey }) => dedupeKey);
    await tell(
      ctx,
      totals,
      (after) => moneyFollowerBatch(ctx.db, { targetType: 'person', targetIds, after, notTold }),
      () => row,
    );
  }
  finish(ctx, event, totals);
}

/**
 * The certified results and the new holders of a full load: a row per follower, office and election day,
 * or office and new holder, the newest first. Someone who follows more offices with news than
 * NEWS_PER_PERSON_MAX gets one row of the type, which says how many. A follower is read when their row is
 * written, so one who has unfollowed gets none. Pushes debounced 15 minutes per user and type.
 */
export async function officeNews(
  payload: OfficeNewsEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { bundleId, event } = payload;
  if ((await editionBefore(ctx.db, bundleId)) === null) {
    drop(ctx, event, 'first_load');
    return;
  }
  const totals: Counts = { recipients: 0, inserted: 0 };
  const load = { bundleId, now, tellPeople: await ctx.flags.isOn('activity_reader_on') };
  await tellFollowers(resultNews(bundleId, await readCertifiedResults(ctx.db, load)), {
    bundleId,
    ctx,
    totals,
  });
  await tellFollowers(holderNews(bundleId, await readNewHolders(ctx.db, load)), {
    bundleId,
    ctx,
    totals,
  });
  finish(ctx, event, totals);
}

// Writes the news of one type to the followers of its offices and people, a batch of them at a time, so
// that each is told of all their offices at once and a count says the true number.
async function tellFollowers(
  { type, items }: OfficeNews,
  { bundleId, ctx, totals }: { bundleId: string; ctx: JobContext; totals: Counts },
): Promise<void> {
  const people = await peopleToTell(
    ctx,
    items.flatMap((item) => item.people),
  );
  const ways = waysOf(items, people);
  let counted = 0;
  let leftOut = 0;
  let after = FIRST_USER_ID;
  while (ways.length > 0) {
    const batch = await newsFollowerBatch(ctx.db, ways, after);
    const told = await readTold(ctx.db, {
      type,
      bundleId,
      userIds: batch.map((follower) => follower.userId),
    });
    const planned = batch.flatMap((recipient) => {
      const news = rowsFor(heardOf(items, recipient.places), told.get(recipient.userId));
      if (noticeWanted(recipient.notificationSettings, type)) {
        counted += news.counted;
        leftOut += news.leftOut;
      }
      return news.rows.map((row) => ({ recipient, row }));
    });
    totals.recipients += batch.length;
    totals.inserted += await writePlanned(ctx, planned, NO_EMAIL);
    await heartbeat(ctx);
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      break;
    }
    after = last.userId;
  }
  // The offices told of only as a number, and those a person was not told of.
  if (counted + leftOut > 0) {
    ctx.log.info('notify.event.capped', { notifyEvent: 'office_news', type, counted, leftOut });
  }
}

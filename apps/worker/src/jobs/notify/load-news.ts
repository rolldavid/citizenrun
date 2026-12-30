import { newMoneyRow, newVoteKey, newVoteRow } from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import { LoadNewsPlaceSchema, idTime, noticeWanted, uuidFloor } from '@citizenrun/shared';
import type { LoadNewsEvent, LoadNewsPlace } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { LOAD_NEWS_PAGES, NOTIFY_BATCH_SIZE, PAGE_ONCE_SECONDS } from './batching.ts';
import { subjectOf } from './bundle-wait.ts';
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

type Of<E extends LoadNewsEvent['event']> = Extract<LoadNewsEvent, { event: E }>;

/** Whose followers are told, in the order of LoadNewsPlace. */
type Where = Omit<LoadNewsPlace, 'accountsSinceMs'>;

/** One job's part of the telling: where it starts, what it may still read, and where the next goes on. */
type Leg = {
  from: LoadNewsPlace | null;
  pages: number;
  rest: LoadNewsPlace | null;
  totals: Counts;
};

const PARTS = LoadNewsPlaceSchema.shape.part.options;

function sortKey({ part, targetId, personId }: Where): string {
  return `${String(PARTS.indexOf(part))}:${targetId ?? ''}:${personId ?? ''}`;
}

/** The first user id a leg reads after; null when an earlier job has told these followers. */
function startOf({ from }: Leg, where: Where): string | null {
  if (from === null || sortKey(where) > sortKey(from)) {
    return FIRST_USER_ID;
  }
  return sortKey(where) === sortKey(from) ? uuidFloor(new Date(from.accountsSinceMs)) : null;
}

/** Counts a page, or notes where the next job goes on. */
function mayRead(leg: Leg, where: Where, after: string): boolean {
  if (leg.pages > 0) {
    leg.pages -= 1;
    return true;
  }
  leg.rest = { ...where, accountsSinceMs: idTime(after) };
  return false;
}

/** The ids to look for followers under, for each of these people somebody follows, by id; empty while the switch is off. */
async function peopleToTell(
  ctx: JobContext,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (!(await ctx.flags.isOn('activity_reader_on'))) {
    return new Map();
  }
  const people = await followedPeople(ctx.db, personIds);
  return new Map([...people].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Writes a row for each follower `read` gives, a batch at a time, as far as the leg goes; no email. */
async function tell<T extends Recipient>(
  ctx: JobContext,
  leg: Leg,
  where: Where,
  read: (after: string) => Promise<readonly T[]>,
  rowOf: (follower: T) => NotificationRowInput | null,
): Promise<void> {
  const { totals } = leg;
  let after = leg.rest === null ? startOf(leg, where) : null;
  while (after !== null && mayRead(leg, where, after)) {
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
async function newVotes(payload: Of<'new_votes'>, ctx: JobContext, leg: Leg): Promise<void> {
  const { bundleId, event } = payload;
  if (!(await ctx.flags.isOn('records_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const offices = await readVoteOffices(ctx.db, payload);
  for (const office of offices) {
    // A second run can name another holder first, by issues chosen since.
    const toldKeys = [...new Set(office.votes.map((vote) => vote.personId))].map((personId) =>
      newVoteKey({ officeId: office.officeId, personId, bundleId }),
    );
    await tell(
      ctx,
      leg,
      { part: 'office', targetId: office.officeId, personId: null },
      (after) =>
        voteFollowerBatch(
          ctx.db,
          { targetType: 'office', targetIds: [office.officeId], after, notTold: [] },
          toldKeys,
        ),
      (follower: VoteFollower & { told: boolean }) => {
        const plan = follower.told ? null : planVote(office, follower.issueIds);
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
    const notOf = own.map(({ officeId }) => officeId);
    await tell(
      ctx,
      leg,
      { part: 'person', targetId: personId, personId: null },
      (after) =>
        voteFollowerBatch(ctx.db, { targetType: 'person', targetIds, after, notTold: [], notOf }),
      (follower: VoteFollower) => {
        const plan = planVote(office, follower.issueIds);
        return plan === null ? null : newVoteRow({ officeId: office.officeId, bundleId, ...plan });
      },
    );
  }
  finish(ctx, event, leg.totals);
}

/**
 * New money in one scope (D-948): one `new_money` row per follower, office and person whose covered
 * cycle total the load changed; who follows the person alone gets one, whatever offices they hold or run
 * for. Sent only while `funding_on` is on; a scope with no loaded cycle admits no person (fundingShown).
 * Batches and pushes as `new_votes`.
 */
async function newMoney(payload: Of<'new_money'>, ctx: JobContext, leg: Leg): Promise<void> {
  const { bundleId, event, scope } = payload;
  if (!(await ctx.flags.isOn('funding_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const news = (await readMoneyOffices(ctx.db, { ...payload, now: ctx.now() })).map((office) => ({
    ...office,
    row: newMoneyRow({ ...office, bundleId, scope }),
  }));
  for (const { officeId, personId, row } of news) {
    await tell(
      ctx,
      leg,
      { part: 'office', targetId: officeId, personId },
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
      leg,
      { part: 'person', targetId: personId, personId: null },
      (after) => moneyFollowerBatch(ctx.db, { targetType: 'person', targetIds, after, notTold }),
      () => row,
    );
  }
  finish(ctx, event, leg.totals);
}

/**
 * The certified results and the new holders of a full load: a row per follower, office and election day,
 * or office and new holder, the newest first. Someone who follows more offices with news than
 * NEWS_PER_PERSON_MAX gets one row of the type, which says how many. A follower is read when their row is
 * written, so one who has unfollowed gets none. Pushes debounced 15 minutes per user and type.
 */
async function officeNews(payload: Of<'office_news'>, ctx: JobContext, leg: Leg): Promise<void> {
  const { bundleId, event } = payload;
  if ((await editionBefore(ctx.db, bundleId)) === null) {
    drop(ctx, event, 'first_load');
    return;
  }
  const load = { bundleId, now: ctx.now(), tellPeople: await ctx.flags.isOn('activity_reader_on') };
  await tellFollowers(resultNews(bundleId, await readCertifiedResults(ctx.db, load)), {
    bundleId,
    ctx,
    leg,
  });
  await tellFollowers(holderNews(bundleId, await readNewHolders(ctx.db, load)), {
    bundleId,
    ctx,
    leg,
  });
  finish(ctx, event, leg.totals);
}

// Writes the news of one type to the followers of its offices and people, a batch of them at a time, so
// that each is told of all their offices at once and a count says the true number.
async function tellFollowers(
  { type, items }: OfficeNews,
  { bundleId, ctx, leg }: { bundleId: string; ctx: JobContext; leg: Leg },
): Promise<void> {
  const where: Where = { part: type, targetId: null, personId: null };
  let after = leg.rest === null ? startOf(leg, where) : null;
  if (after === null) {
    return;
  }
  const { totals } = leg;
  const people = await peopleToTell(
    ctx,
    items.flatMap((item) => item.people),
  );
  const ways = waysOf(items, people);
  let counted = 0;
  let leftOut = 0;
  while (ways.length > 0 && mayRead(leg, where, after)) {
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

/**
 * Tells the news of a load, from the start or from where an earlier job stopped. After LOAD_NEWS_PAGES
 * pages a job of its own goes on, so that no number of followers outlasts a job.
 */
export async function loadNews(
  payload: LoadNewsEvent,
  ctx: JobContext,
  from: LoadNewsPlace | null = null,
): Promise<void> {
  const leg: Leg = {
    from,
    pages: LOAD_NEWS_PAGES,
    rest: null,
    totals: { recipients: 0, inserted: 0 },
  };
  switch (payload.event) {
    case 'new_votes':
      await newVotes(payload, ctx, leg);
      break;
    case 'new_money':
      await newMoney(payload, ctx, leg);
      break;
    case 'office_news':
      await officeNews(payload, ctx, leg);
      break;
  }
  if (leg.rest !== null) {
    const load = { ...payload, waitingSinceMs: undefined }; // a walk that has to wait starts its count anew
    const place = `${sortKey(leg.rest)}:${String(leg.rest.accountsSinceMs)}`;
    await ctx.enqueue(
      'notify.walk',
      { load, from: leg.rest },
      {
        throttle: {
          seconds: PAGE_ONCE_SECONDS,
          key: `${payload.event}:${subjectOf(payload)}:${payload.bundleId}:${place}`,
        },
      },
    );
  }
}

import { claimPromptRow, readMergedPeople } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { FollowedEvent } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { PAGE_ONCE_SECONDS } from './batching.ts';
import { bundleAllows } from './bundle-wait.ts';
import { readFollowedNews } from './followed-news.ts';
import type { FollowedNews } from './followed-news.ts';
import { followerPage } from './followers.ts';
import type { FollowTarget } from './followers.ts';
import { loadNews } from './load-news.ts';
import { drop, writeBatch } from './write-rows.ts';

function before(a: FollowTarget, b: FollowTarget): boolean {
  return a.type === b.type ? a.id < b.id : a.type === 'office';
}

/**
 * Whose followers hear the news, in the order they are walked: the office's, then those of the person and
 * of every record joined to the person. The followers of a person hear nothing while the switch is off.
 */
async function targetsOf(ctx: JobContext, news: FollowedNews): Promise<FollowTarget[]> {
  const { office_id: officeId, person_id: personId } = news.subject;
  const people = (await ctx.flags.isOn('activity_reader_on'))
    ? ((await readMergedPeople(ctx.db, [personId])).get(personId) ?? [])
    : [];
  return [
    ...(news.officeHears ? [{ type: 'office' as const, id: officeId }] : []),
    ...people.map((id) => ({ type: 'person' as const, id })),
  ].sort((a, b) => (before(a, b) ? -1 : 1));
}

/** Sends the first page of the followers who hear the news. */
export async function startWalk(
  ctx: JobContext,
  about: FollowedEvent,
  news: FollowedNews,
): Promise<void> {
  const [first] = await targetsOf(ctx, news);
  if (first === undefined) {
    return;
  }
  await ctx.enqueue('notify.walk', {
    walkId: newId(),
    about: { ...about, waitingSinceMs: undefined }, // a walk that has to wait starts its count anew
    targetType: first.type,
    targetId: first.id,
    before: null,
  });
}

/**
 * J-notify.walk: writes the news of a candidacy to one page of the followers of its office or its person,
 * and sends the next page, in one transaction. Whoever follows both has one row, by its key, and it says
 * nothing of the way it came. What a page says is read again when it is written. The news of a load goes on
 * here when one job could not tell it to everybody (loadNews). Logs counts only.
 */
export const notifyWalk: JobDefinition<'notify.walk'> = {
  name: 'notify.walk',
  queue: QUEUE_OPTIONS['notify.walk'].queue,
  work: QUEUE_OPTIONS['notify.walk'].work,
  async handle(payload, ctx) {
    if ('load' in payload) {
      if (await bundleAllows(ctx, payload.load, ctx.now())) {
        await loadNews(payload.load, ctx, payload.from);
      }
      return;
    }
    const { about, walkId } = payload;
    if (!(await bundleAllows(ctx, about, ctx.now()))) {
      return;
    }
    const read = await readFollowedNews(ctx, about);
    if ('dropped' in read) {
      drop(ctx, about.event, read.dropped);
      return;
    }
    const { news } = read;
    const { row, subject } = news;
    const here: FollowTarget = { type: payload.targetType, id: payload.targetId };
    const targets = await targetsOf(ctx, news);
    const heard = targets.some((target) => target.type === here.type && target.id === here.id);
    // Whoever was asked "Is this you?" is not told of the filing as well.
    const asked = claimPromptRow({
      candidacyId: subject.id,
      officeId: subject.office_id,
      personId: subject.person_id,
    }).dedupeKey;
    const page = heard
      ? await followerPage(ctx.db, {
          target: here,
          before: payload.before,
          notTold: about.event === 'new_candidacy' ? asked : null,
        })
      : { followers: [], next: null };
    const next =
      page.next === null
        ? { target: targets.find((target) => before(here, target)), before: null }
        : { target: here, before: page.next };
    const inserted = await ctx.db.transaction(async (tx) => {
      const written = await writeBatch(
        ctx,
        tx,
        page.followers.map((recipient) => ({ recipient, row })),
      );
      if (next.target !== undefined) {
        const { type: targetType, id: targetId } = next.target;
        await ctx.enqueue(
          'notify.walk',
          { walkId, about, targetType, targetId, before: next.before },
          {
            tx,
            throttle: {
              seconds: PAGE_ONCE_SECONDS,
              key: `${walkId}:${targetId}:${String(next.before)}`,
            },
          },
        );
      }
      return written;
    });
    ctx.log.info('notify.walk.page', {
      notifyEvent: about.event,
      recipients: page.followers.length,
      inserted,
    });
  },
};

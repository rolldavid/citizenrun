import { canTagUser, createLogger } from '@citizenrun/shared';
import type { TagPolicy } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../client.ts';
import { createEnqueue } from '../../queue/enqueue.ts';
import {
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  listTestKeys,
  resetStorage,
} from '../../testing/index.ts';
import { restorePowersAfterEach } from '../../testing/keep-powers.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { runSeed } from '../index.ts';
import type { SeedStep } from '../index.ts';
import { step as users } from './010-users.ts';
import { step as sampleBundle } from './020-sample-bundle.ts';
import { step as locations } from './030-locations.ts';
import { step as posts } from './050-posts.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

// TEST-seed-posts: steps 010, 020 and 030 on the committed sample, then 050. Every expectation is
// recomputed here from the formulas, never read back from the step's own helpers.

const NOW = new Date('2027-03-05T12:00:30.000Z');
const ANCHOR = new Date('2027-03-05T12:00:00.000Z');
const SEED_TIMEOUT_MS = 300_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const STEPS: readonly SeedStep[] = [users, sampleBundle, locations, posts];
const VIDEO_POSTS = [7, 37, 67, 97];

function key(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey;
}

function user(n: number): string {
  return SEED_USER_IDS[key(n)];
}

/** Member number of a seed user id: 1 to 49, the admin 50. */
const NUMBER_OF = new Map<string, number>([
  [SEED_USER_IDS.admin, 50],
  ...Array.from({ length: 49 }, (_, index): [string, number] => [user(index + 1), index + 1]),
]);

function numberOf(id: string): number {
  const n = NUMBER_OF.get(id);
  if (n === undefined) {
    throw new Error('not a seed user');
  }
  return n;
}

function after(n: number, step: number): number {
  return ((n - 1 + step) % 49) + 1;
}

function authorOf(k: number): number {
  if (k <= 120) return ((k - 1) % 30) + 1;
  if (k <= 125) return k - 76;
  return k === 126 ? 29 : 30;
}

function createdAtOf(k: number, anchor: Date): Date {
  const offset = k > 120 && k <= 125 ? (k - 120) * 10 * MINUTE_MS : k * HOUR_MS;
  return new Date(anchor.getTime() - offset);
}

function postId(k: number, anchor: Date = ANCHOR): string {
  return seedId('post', k, createdAtOf(k, anchor));
}

async function seed(now: Date = NOW, steps: readonly SeedStep[] = STEPS): Promise<void> {
  await runSeed(getTestDb(), {
    appEnv: 'local',
    allowStaging: false,
    now,
    media: await getTestBucket('media'),
    enqueue: createEnqueue(await createTestBoss()),
    log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
    steps,
  });
}

async function rows<T extends Record<string, unknown>>(
  db: Db,
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return db.execute<T>(query, 'objects');
}

const SEED_IDS = `{${Object.values(SEED_USER_IDS).join(',')}}`;

type PostRow = {
  id: string;
  author_id: string;
  caption: string | null;
  status: string;
  ai_screen_status: string | null;
  removed_at: string | null;
  created_at: string;
  like_count: number;
  comment_count: number;
  ranked_like_count: number;
  ranked_comment_count: number;
};

async function seedPostRows(db: Db): Promise<Map<string, PostRow>> {
  const found = await rows<PostRow>(
    db,
    sql`select id::text as id, author_id::text as author_id, caption, status, ai_screen_status,
               removed_at, created_at, like_count, comment_count, ranked_like_count,
               ranked_comment_count
        from posts where author_id = any(${SEED_IDS}::uuid[])`,
  );
  return new Map(found.map((row) => [row.id, row]));
}

/** Every media key the rows name, sorted. */
async function mediaKeys(db: Db): Promise<string[]> {
  const found = await rows<{ key: string }>(
    db,
    sql`select object_key as key from post_media
        union all select thumb_key from post_media where thumb_key is not null
        union all select poster_key from post_media where poster_key is not null`,
  );
  return found.map((row) => row.key).sort();
}

beforeEach(async () => {
  await resetStorage();
});

describe('seed step 050-posts', () => {
  it("posts are exactly 10's rows", { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const stored = await seedPostRows(db);
    expect(stored.size).toBe(127);
    const statuses = [...stored.values()].map((row) => row.status);
    expect(statuses.filter((status) => status === 'live')).toHaveLength(125);
    for (let k = 1; k <= 127; k += 1) {
      const row = stored.get(postId(k));
      expect(row, `post ${String(k)}`).toBeDefined();
      if (row === undefined) continue;
      expect(row.author_id, `post ${String(k)}`).toBe(user(authorOf(k)));
      expect(new Date(row.created_at)).toEqual(createdAtOf(k, ANCHOR));
      const caption = k <= 125 && k % 10 === 3 ? null : `Seed post ${String(k)}.`;
      expect(row.caption, `post ${String(k)}`).toBe(caption);
      expect(row.ai_screen_status, `post ${String(k)}`).toBe(k > 120 && k <= 125 ? 'ok' : null);
      expect(row.status).toBe(k === 126 ? 'held' : k === 127 ? 'removed' : 'live');
      if (k === 127) {
        expect(new Date(row.removed_at ?? '')).toEqual(new Date(ANCHOR.getTime() - 2 * DAY_MS));
      } else {
        expect(row.removed_at).toBeNull();
      }
    }
    for (let k = 121; k <= 125; k += 1) {
      expect(stored.get(postId(k))?.author_id).toBe(user(k - 76));
    }
    const flags = await rows<Record<string, unknown>>(
      db,
      sql`select target_type, target_id::text as target_id, field, source, label, verdict, reason
          from moderation_flags`,
    );
    expect(flags).toEqual([
      {
        target_type: 'post',
        target_id: postId(126),
        field: 'caption',
        source: 'keyword',
        label: 'threats',
        verdict: 'hold',
        reason: null,
      },
    ]);
  });

  it(
    'media are exactly 163 images and 4 videos, all finished',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const media = await rows<{
        post_id: string;
        kind: string;
        position: number;
        width: number | null;
        height: number | null;
        blurhash: string | null;
        duration_ms: number | null;
        sha256: string | null;
        upload_id: string | null;
        original_sha256: string | null;
        dhash: string | null;
        nsfw_score: number | null;
        nsfl_score: number | null;
        object_key: string;
        thumb_key: string | null;
        poster_key: string | null;
      }>(
        db,
        sql`select post_id::text as post_id, kind, position, width, height, blurhash, duration_ms,
                 sha256, upload_id, original_sha256, dhash::text as dhash, nsfw_score, nsfl_score,
                 object_key, thumb_key, poster_key
          from post_media order by post_id, position`,
      );
      expect(media.filter((row) => row.kind === 'image')).toHaveLength(163);
      expect(media.filter((row) => row.kind === 'video')).toHaveLength(4);
      const byPost = new Map<string, typeof media>();
      for (const row of media) {
        byPost.set(row.post_id, [...(byPost.get(row.post_id) ?? []), row]);
      }
      for (let k = 1; k <= 127; k += 1) {
        const items = byPost.get(postId(k)) ?? [];
        if (VIDEO_POSTS.includes(k)) {
          expect(
            items.map((row) => row.kind),
            `post ${String(k)}`,
          ).toEqual(['video']);
        } else if (k <= 125 && k % 6 === 0) {
          expect(
            items.map((row) => row.kind),
            `post ${String(k)}`,
          ).toEqual(['image', 'image', 'image']);
          expect(items.map((row) => row.position)).toEqual([0, 1, 2]);
        } else {
          expect(
            items.map((row) => row.kind),
            `post ${String(k)}`,
          ).toEqual(['image']);
        }
      }
      for (const row of media) {
        expect(row.width).not.toBeNull();
        expect(row.height).not.toBeNull();
        expect(row.blurhash).toMatch(/^.{28}$/);
        expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
        // No value is invented: the original's hash, the difference hash and the scores stay null.
        expect([
          row.upload_id,
          row.original_sha256,
          row.dhash,
          row.nsfw_score,
          row.nsfl_score,
        ]).toEqual([null, null, null, null, null]);
        if (row.kind === 'video') {
          expect([row.width, row.height, row.duration_ms]).toEqual([1280, 720, 6000]);
          expect(row.poster_key).not.toBeNull();
        } else {
          expect([row.width, row.height, row.duration_ms]).toEqual([1080, 1350, null]);
          expect(row.poster_key).toBeNull();
        }
      }
      // Every key has its object, nothing else is under posts/, and nothing is under incoming/.
      const named = await mediaKeys(db);
      expect(named).toHaveLength(163 * 2 + 4 * 3);
      expect(await listTestKeys('media', 'posts/')).toEqual(named);
      expect(await listTestKeys('media', 'incoming/')).toEqual([]);
      const image = media.find((row) => row.kind === 'image');
      const thumb =
        image?.thumb_key === null ? null : await getTestObject('media', image?.thumb_key ?? '');
      const large = await getTestObject('media', image?.object_key ?? '');
      expect(await sharp(large ?? new Uint8Array()).metadata()).toMatchObject({
        width: 1080,
        height: 1350,
        format: 'jpeg',
      });
      expect(await sharp(thumb ?? new Uint8Array()).metadata()).toMatchObject({
        width: 320,
        height: 400,
        format: 'jpeg',
      });
      const video = media.find((row) => row.kind === 'video');
      const poster = await getTestObject('media', video?.poster_key ?? '');
      expect(await sharp(poster ?? new Uint8Array()).metadata()).toMatchObject({
        width: 1080,
        format: 'jpeg',
      });
    },
  );

  it('tags follow the rules', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const tags = await rows<{ post_id: string; target_type: string; target_id: string }>(
      db,
      sql`select post_id::text as post_id, target_type, target_id::text as target_id from post_tags`,
    );
    const policies = new Map(
      (
        await rows<{ id: string; tag_policy: TagPolicy }>(
          db,
          sql`select id::text as id, tag_policy from users`,
        )
      ).map((row) => [row.id, row.tag_policy]),
    );
    const userFollows = new Set(
      (
        await rows<{ pair: string }>(
          db,
          sql`select follower_id::text || ':' || target_id::text as pair from follows
              where target_type = 'user'`,
        )
      ).map((row) => row.pair),
    );
    const tagsOf = (k: number) => tags.filter((tag) => tag.post_id === postId(k));
    for (let k = 1; k <= 127; k += 1) {
      const own = tagsOf(k);
      expect(own.length, `post ${String(k)}`).toBeLessThanOrEqual(3);
      const offices = own.filter((tag) => tag.target_type === 'office');
      expect(offices, `post ${String(k)}`).toHaveLength(k <= 125 && k % 4 === 0 ? 1 : 0);
      if (k <= 125 && k % 12 === 0) {
        const author = authorOf(k);
        const target = ((k / 12) % 49) + 1;
        const admitted = canTagUser({
          blockedEitherWay: [author, target].sort().join(':') === '10:11',
          targetTagPolicy: policies.get(user(target)) ?? 'everyone',
          targetFollowsAuthor: userFollows.has(`${user(target)}:${user(author)}`),
          targetActive: true,
          self: author === target,
        });
        expect(
          own.some((tag) => tag.target_type === 'user' && tag.target_id === user(target)),
          `post ${String(k)}`,
        ).toBe(admitted);
      }
    }
    expect(tagsOf(12).some((tag) => tag.target_type === 'user' && tag.target_id === user(1))).toBe(
      true,
    );
    // A person tag names a current, active holder of the post's tagged office.
    const people = tags.filter((tag) => tag.target_type === 'person');
    for (const tag of people) {
      const office = tags.find((t) => t.post_id === tag.post_id && t.target_type === 'office');
      const [holder] = await rows<{ ok: boolean }>(
        db,
        sql`select exists (
              select 1 from officeholders oh join people p on p.id = oh.person_id
              where oh.office_id = ${office?.target_id ?? null}::uuid
                and oh.person_id = ${tag.target_id}::uuid and oh.until is null
                and p.retired_at is null and p.merged_into is null and not p.roster_only) as ok`,
      );
      expect(holder?.ok).toBe(true);
    }
    // No tag joins the block pair.
    const authors = new Map(
      (
        await rows<{ id: string; author_id: string }>(
          db,
          sql`select id::text as id, author_id::text as author_id from posts`,
        )
      ).map((row) => [row.id, row.author_id]),
    );
    for (const tag of tags.filter((t) => t.target_type === 'user')) {
      const pair = [numberOf(authors.get(tag.post_id) ?? ''), numberOf(tag.target_id)].sort(
        (a, b) => a - b,
      );
      expect(pair).not.toEqual([10, 11]);
    }
  });

  it(
    "an office tag is the author's first followed office with issues",
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const found = await rows<{ k: number; tagged: string; expected: string | null }>(
        db,
        sql`select substring(p.caption from 'Seed post ([0-9]+)')::int as k,
                   t.target_id::text as tagged,
                   (select o.id::text from follows f join offices o on o.id = f.target_id
                     where f.follower_id = p.author_id and f.target_type = 'office'
                       and exists (select 1 from office_powers op
                         join issue_powers ip on ip.power_id = op.power_id
                         where op.office_id = o.id)
                     order by o.slug collate "C" limit 1) as expected
              from posts p join post_tags t on t.post_id = p.id and t.target_type = 'office'`,
      );
      const withExpected = found.filter((row) => row.expected !== null);
      expect(withExpected.length).toBeGreaterThan(0);
      for (const row of withExpected) {
        expect(row.tagged, `post ${String(row.k)}`).toBe(row.expected);
      }
      // seed_user_01's Explore can show a post: an established author's post tags an office that
      // shares one of seed_user_01's issues.
      const [match] = await rows<{ count: number }>(
        db,
        sql`select count(*)::int as count
              from posts p
              join users a on a.id = p.author_id
              join post_tags t on t.post_id = p.id and t.target_type = 'office'
              where a.created_at <= ${ANCHOR.toISOString()}::timestamptz - interval '7 days'
                and exists (select 1 from office_powers op
                  join issue_powers ip on ip.power_id = op.power_id
                  join user_issues ui on ui.issue_id = ip.issue_id
                  where op.office_id = t.target_id and ui.user_id = ${user(1)}::uuid)`,
      );
      expect(match?.count ?? 0).toBeGreaterThan(0);
    },
  );

  it('tag policies are set', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await rows<{ id: string; tag_policy: string }>(
      getTestDb(),
      sql`select id::text as id, tag_policy from users where tag_policy <> 'everyone'`,
    );
    expect(found.sort((a, b) => numberOf(a.id) - numberOf(b.id))).toEqual([
      { id: user(46), tag_policy: 'following' },
      { id: user(49), tag_policy: 'none' },
    ]);
  });

  it("follows are the formula's pairs", { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const expected = new Set<string>();
    for (let n = 1; n <= 49; n += 1) {
      for (let d = 1; d <= 5; d += 1) expected.add(`${String(n)}:${String(after(n, d))}`);
      if (n >= 2) expected.add(`${String(n)}:1`);
    }
    expected.delete('10:11');
    expected.delete('11:10');
    const found = await rows<{ follower_id: string; target_id: string; created_at: string }>(
      getTestDb(),
      sql`select follower_id::text as follower_id, target_id::text as target_id, created_at
          from follows where target_type = 'user'`,
    );
    const pairs = found.map(
      (row) => `${String(numberOf(row.follower_id))}:${String(numberOf(row.target_id))}`,
    );
    expect(pairs).toHaveLength(expected.size);
    expect(new Set(pairs)).toEqual(expected);
    for (const row of found) {
      expect(new Date(row.created_at)).toEqual(new Date(ANCHOR.getTime() - 7 * DAY_MS));
    }
  });

  it('likes and their counters agree', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    let expected = 0;
    for (let k = 1; k <= 125; k += 1) {
      for (let j = 1; j <= k % 9; j += 1) {
        if (((k + j) % 49) + 1 !== authorOf(k)) expected += 1;
      }
    }
    const likeRows = await rows<{ user_id: string; post_id: string }>(
      db,
      sql`select user_id::text as user_id, post_id::text as post_id from likes`,
    );
    expect(likeRows).toHaveLength(expected);
    const stored = await seedPostRows(db);
    for (const [id, post] of stored) {
      const own = likeRows.filter((row) => row.post_id === id);
      expect(post.like_count).toBe(own.length);
      // Users 45 to 49 are new accounts: their likes stay out of the ranked counter.
      const ranked = own.filter(
        (row) => numberOf(row.user_id) <= 44 || numberOf(row.user_id) === 50,
      );
      expect(post.ranked_like_count).toBe(ranked.length);
    }
    expect([...stored.values()].some((post) => post.ranked_like_count < post.like_count)).toBe(
      true,
    );
  });

  it('comments are 107 with their counters', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const found = await rows<{
      id: string;
      post_id: string;
      author_id: string;
      parent_id: string | null;
      body: string;
      status: string;
    }>(
      db,
      sql`select id::text as id, post_id::text as post_id, author_id::text as author_id,
                 parent_id::text as parent_id, body, status
          from comments order by id`,
    );
    expect(found).toHaveLength(107);
    expect(found.every((row) => row.status === 'live')).toBe(true);
    expect(new Set(found.map((row) => row.body))).toEqual(
      new Set(Array.from({ length: 107 }, (_, index) => `Seed comment ${String(index + 1)}.`)),
    );
    let topLevel = 0;
    let replies = 0;
    for (let k = 1; k <= 120; k += 1) {
      const own = found.filter((row) => row.post_id === postId(k));
      if (k % 4 === 1) {
        const top = own.filter((row) => row.parent_id === null);
        expect(top.map((row) => numberOf(row.author_id)).sort((a, b) => a - b)).toEqual(
          [1, 2, 3].map((i) => after(authorOf(k), i)).sort((a, b) => a - b),
        );
        topLevel += top.length;
        const reply = own.filter((row) => row.parent_id !== null);
        expect(reply, `post ${String(k)}`).toHaveLength(k % 8 === 1 ? 1 : 0);
        for (const row of reply) {
          expect(row.author_id).toBe(user(authorOf(k)));
          const parent = top.find((c) => c.id === row.parent_id);
          expect(parent?.author_id).toBe(user(after(authorOf(k), 1)));
          replies += 1;
        }
      } else if (k !== 2) {
        expect(own, `post ${String(k)}`).toEqual([]);
      }
    }
    expect([topLevel, replies]).toEqual([90, 15]);
    const onSecond = found.filter((row) => row.post_id === postId(2));
    const comment = onSecond.find((row) => row.parent_id === null);
    expect(comment?.author_id).toBe(user(1));
    expect(onSecond.filter((row) => row.parent_id !== null)).toEqual([
      expect.objectContaining({ author_id: user(2), parent_id: comment?.id }),
    ]);
    for (const [id, post] of await seedPostRows(db)) {
      const count = found.filter((row) => row.post_id === id).length;
      expect(post.comment_count).toBe(count);
      // Every commenter is an established account.
      expect(post.ranked_comment_count).toBe(count);
    }
  });

  it(
    'the block pair, the reports and the notifications are written',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const blocks = await rows<{ blocker_id: string; blocked_id: string; created_at: string }>(
        db,
        sql`select blocker_id::text as blocker_id, blocked_id::text as blocked_id, created_at from blocks`,
      );
      expect(blocks).toEqual([
        {
          blocker_id: user(10),
          blocked_id: user(11),
          created_at: expect.any(String),
        },
      ]);
      expect(new Date(blocks[0]?.created_at ?? '')).toEqual(
        new Date(ANCHOR.getTime() - 3 * DAY_MS),
      );
      const reports = await rows<Record<string, unknown>>(
        db,
        sql`select reporter_id::text as reporter_id, target_type, target_id::text as target_id,
                 reason, note, status, counts_toward_hide, reporter_addr_hash,
                 decided_by::text as decided_by
          from reports order by created_at`,
      );
      expect(reports).toEqual([
        {
          reporter_id: user(12),
          target_type: 'post',
          target_id: postId(40),
          reason: 'spam',
          note: 'Seed report.',
          status: 'open',
          counts_toward_hide: true,
          reporter_addr_hash: null,
          decided_by: null,
        },
        expect.objectContaining({
          reporter_id: user(13),
          target_type: 'post',
          target_id: postId(41),
          reason: 'spam',
          note: null,
          status: 'dismissed',
          decided_by: SEED_USER_IDS.admin,
        }),
      ]);
      const stored = await rows<{
        user_id: string;
        type: string;
        actor_id: string | null;
        target: Record<string, unknown>;
        group_key: string | null;
        read_at: string | null;
        created_at: string;
      }>(
        db,
        sql`select user_id::text as user_id, type, actor_id::text as actor_id, target, group_key,
                 read_at, created_at
          from notifications
          where type in ('like', 'comment', 'reply', 'follow', 'tag', 'report_outcome', 'admin_alert')`,
      );
      const first = stored.filter((row) => row.user_id === user(1));
      const ofType = (type: string) => first.filter((row) => row.type === type);
      const likes = ofType('like');
      expect(likes.map((row) => numberOf(row.actor_id ?? '')).sort()).toEqual([33, 34, 35]);
      for (const row of likes) expect(row.target).toEqual({ type: 'post', id: postId(31) });
      // One group: the same group key, all in the anchor's UTC day.
      expect(new Set(likes.map((row) => row.group_key))).toEqual(new Set([`like:${postId(31)}`]));
      expect(
        new Set(likes.map((row) => new Date(row.created_at).toISOString().slice(0, 10))),
      ).toEqual(new Set([ANCHOR.toISOString().slice(0, 10)]));
      const [comment] = ofType('comment');
      expect(ofType('comment')).toHaveLength(1);
      expect(comment?.actor_id).toBe(user(2));
      expect(comment?.target['post_id']).toBe(postId(1));
      const [reply] = ofType('reply');
      expect(ofType('reply')).toHaveLength(1);
      expect(reply?.actor_id).toBe(user(2));
      expect(reply?.target['post_id']).toBe(postId(2));
      expect(
        ofType('follow')
          .map((row) => numberOf(row.actor_id ?? ''))
          .sort(),
      ).toEqual([2, 3]);
      expect(ofType('tag').map((row) => row.target)).toEqual([{ type: 'post', id: postId(12) }]);
      expect(first).toHaveLength(8);
      const outcome = stored.filter((row) => row.user_id === user(13));
      expect(outcome).toHaveLength(1);
      expect(outcome[0]?.type).toBe('report_outcome');
      expect(outcome[0]?.target['outcome']).toBe('dismissed');
      for (const row of stored) {
        expect(row.read_at).toBeNull();
        expect(new Date(row.created_at)).toEqual(ANCHOR);
      }
    },
  );

  it(
    'seed_admin holds one admin alert naming the open report',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const [open] = await rows<{ id: string; created_at: string }>(
        db,
        sql`select id::text as id, created_at from reports where status = 'open'`,
      );
      expect(new Date(open?.created_at ?? '')).toEqual(new Date(ANCHOR.getTime() - 21 * HOUR_MS));
      const alerts = await rows<{
        user_id: string;
        target: Record<string, unknown>;
        dedupe_key: string;
        read_at: string | null;
      }>(
        db,
        sql`select user_id::text as user_id, target, dedupe_key, read_at
          from notifications where type = 'admin_alert'`,
      );
      expect(alerts).toEqual([
        {
          user_id: SEED_USER_IDS.admin,
          target: { type: 'queue', id: open?.id, alert: 'report_sla', subject_type: 'report' },
          dedupe_key: `admin_alert:report_sla:${open?.id ?? ''}`,
          read_at: null,
        },
      ]);
    },
  );

  it('running twice leaves one copy', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    await seed();
    const counts = async () =>
      rows<Record<string, number>>(
        db,
        sql`select (select count(*)::int from posts) as posts,
                   (select count(*)::int from post_media) as media,
                   (select count(*)::int from post_tags) as tags,
                   (select count(*)::int from likes) as likes,
                   (select count(*)::int from comments) as comments,
                   (select count(*)::int from follows where target_type = 'user') as follows,
                   (select count(*)::int from blocks) as blocks,
                   (select count(*)::int from reports) as reports,
                   (select count(*)::int from moderation_flags) as flags,
                   (select count(*)::int from notifications) as notifications`,
      );
    const first = await counts();
    const later = new Date(NOW.getTime() + 90 * MINUTE_MS);
    const secondAnchor = new Date(ANCHOR.getTime() + 90 * MINUTE_MS);
    await seed(later, [users, locations, posts]);
    expect(await counts()).toEqual(first);
    // Every row is dated from the second anchor.
    const stored = await seedPostRows(db);
    for (let k = 1; k <= 127; k += 1) {
      expect(stored.get(postId(k, secondAnchor))?.created_at, `post ${String(k)}`).toBeDefined();
    }
    const [dates] = await rows<{ notified: string; flagged: string; followed: string }>(
      db,
      sql`select (select max(created_at)::text from notifications
                  where type in ('like', 'comment', 'reply', 'follow', 'tag', 'report_outcome', 'admin_alert')) as notified,
                 (select max(created_at)::text from moderation_flags) as flagged,
                 (select max(created_at)::text from follows where target_type = 'user') as followed`,
    );
    expect(new Date(dates?.notified ?? '')).toEqual(secondAnchor);
    expect(new Date(dates?.flagged ?? '')).toEqual(secondAnchor);
    expect(new Date(dates?.followed ?? '')).toEqual(new Date(secondAnchor.getTime() - 7 * DAY_MS));
    // No object under posts/ is left without a row.
    expect(await listTestKeys('media', 'posts/')).toEqual(await mediaKeys(db));
  });
});

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { Table, getTableName, is, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import * as recordsSchema from '../schema/records.ts';
import { createEnqueue } from '../queue/enqueue.ts';
import {
  KEEP_TABLES,
  SEED_USER_IDS,
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  listTestKeys,
  resetStorage,
} from '../testing/index.ts';
import {
  SEED_QUEUES,
  SEED_STEPS,
  SeedError,
  SeedRefusedError,
  ensureSeedQueues,
  runSeed,
} from './index.ts';
import type { SeedMedia, SeedStep } from './index.ts';
import { seedId } from './ids.ts';
import { step as sanity } from './steps/000-sanity.ts';
import { step as users } from './steps/010-users.ts';
import { seedMoneyRecords } from './steps/090-money-records.ts';
import { SUGGESTION_RULES } from '../sql/suggestions.ts';
import { restorePowersAfterEach } from '../testing/keep-powers.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

const STEPS_DIR = new URL('./steps/', import.meta.url);
const NOW = new Date('2027-03-05T22:17:42.123Z');
// The full seed loads the sample bundle; every case that runs it may take longer than the default.
const SEED_TIMEOUT_MS = 300_000;

/**
 * The declarations of a run at `now` other than step 080's own: the private one it gives
 * seed_user_09 when step 040 gave none on the claimed office.
 */
async function declarationCounts(db: Db, now: Date): Promise<{ n: number; public: number }> {
  const anchor = Math.floor(now.getTime() / 60_000) * 60_000;
  const own = seedId('declaration-080', 1, new Date(anchor - 3 * 24 * 60 * 60_000));
  const [found] = await db.execute<{ n: number; public: number }>(
    sql`select count(*)::int as n, count(*) filter (where is_public)::int as public
        from declarations where id <> ${own}::uuid`,
    'objects',
  );
  return found ?? { n: -1, public: -1 };
}
// The tables steps 010, 030, 040, 050, 060, 070 and 080 write; step 060 also rebuilds
// office_issues from the loaded powers, as J-score.issues does.
const SEEDED_TABLES = [
  'auth_identities',
  'blocks',
  'bookmarks',
  'claims',
  'comments',
  'conversation_members',
  'conversations',
  'data_exports',
  'declarations',
  'field_reports',
  'follows',
  'help_offers',
  'likes',
  'messages',
  'moderation_flags',
  'notifications',
  'office_issues',
  'post_media',
  'post_tags',
  'posts',
  'reports',
  'suggestions',
  'uploads',
  'user_consents',
  'user_districts',
  'user_issues',
  'users',
];
// The tables only the loader and its filing match write (step 020), each holding rows once the
// sample is loaded.
const CIVIC_TABLES = [
  'bundle_changes',
  'candidacies',
  'candidacy_filings',
  'data_bundles',
  'district_display',
  'district_fallbacks',
  'district_parts',
  'districts',
  'elections',
  'filing_tracks',
  'forms',
  'given_name_aliases',
  'jurisdictions',
  'office_power_tops',
  'office_powers',
  'officeholders',
  'offices',
  // Emptied by the scoring job the load queues, which a worker runs after the seed.
  'offices_to_score',
  'people',
  'person_aliases',
  'results',
  'search_synonyms',
  'search_words',
  'unmatched_filings',
  'zip_centroids',
];
// The tables only the money loader writes (step 090), empty while no sample money folder exists.
const MONEY_TABLES = [
  'donor_entities',
  'donor_entity_names',
  'entity_groups',
  'entity_links',
  'finance_filer_links',
  'money_comparisons',
  'money_filers',
  'money_filings',
  'money_person_cycles',
  'money_receipts',
  'money_scopes',
];
// The tables only the records loader writes (step 090): every table of schema/records.ts but
// record_scope_rules, which its migration fills; empty while no sample records folder exists.
const RECORD_TABLES = (Object.values(recordsSchema) as unknown[]) // the module's exports, tables and others
  .filter((value): value is Table => is(value, Table))
  .map((table) => getTableName(table))
  .filter((name) => name !== 'record_scope_rules');
// Every bio a seed user may carry.
const BIO_TEMPLATE = /^Seed account \d{2} for local testing\.$/;
// Every caption, comment body and report note the seed writes.
const CAPTION_TEMPLATE = /^Seed post \d+\.$/;
const COMMENT_TEMPLATE = /^Seed comment \d+\.$/;
const REPORT_NOTE_TEMPLATE = /^Seed report\.$/;
// Every repost note and message body the seed writes.
const REPOST_NOTE_TEMPLATE = /^Seed repost note \d+\.$/;
const MESSAGE_TEMPLATE = /^Seed message \d+\.$/;

async function media(): Promise<SeedMedia> {
  return getTestBucket('media');
}

/** What every run needs besides its own options: the media bucket, the test boss's enqueue, a quiet log. */
async function seedOptions() {
  return {
    media: await media(),
    enqueue: createEnqueue(await createTestBoss()),
    log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
  };
}

/** Every media key a seed post's media rows name: object, thumbnail and poster keys. */
async function seedPostMediaKeys(db: Db): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select object_key as key from post_media
        union all select thumb_key from post_media where thumb_key is not null
        union all select poster_key from post_media where poster_key is not null`,
    'objects',
  );
  return rows.map((row) => row.key).sort();
}

/** Every media key a seed message names: each photo's 1080 object and its thumbnail. */
async function seedMessageMediaKeys(db: Db): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select media_key as key from messages where media_key is not null
        union all select media->>'thumb_key' from messages where media is not null`,
    'objects',
  );
  return rows.map((row) => row.key).sort();
}

/** Every media key a seed row names: the avatar keys and their 1080 siblings. */
async function seedMediaKeys(db: Db): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select avatar_key as key from users where avatar_key is not null
        union all
        select regexp_replace(avatar_key, '/320[.]jpg$', '/1080.jpg') from users
        where avatar_key is not null`,
    'objects',
  );
  return rows.map((row) => row.key).sort();
}

async function texts(db: Db, query: ReturnType<typeof sql>): Promise<string[]> {
  const rows = await db.execute<{ value: string }>(query, 'objects');
  return rows.map((row) => row.value);
}

beforeEach(async () => {
  await resetStorage();
});

// Row counts of every application table of schema `public` (extension tables left out).
async function rowCounts(db: Db): Promise<Record<string, number>> {
  const tables = await db.execute<{ name: string }>(
    sql`select c.relname as name from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          and not exists (
            select 1 from pg_depend d
            where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
          )
        order by c.relname`,
    'objects',
  );
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    const rows = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier('public')}.${sql.identifier(name)}`,
      'objects',
    );
    counts[name] = rows[0]?.n ?? 0;
  }
  return counts;
}

const OFFICE_SUGGESTED_USER = SEED_USER_IDS['42'];

/** seed_user_42's office bookmarks and office follows, one row per stored row. */
async function officePairRows(db: Db): Promise<{ bookmarks: string[]; follows: string[] }> {
  const bookmarks = await texts(
    db,
    sql`select office_id::text as value from bookmarks
        where user_id = ${OFFICE_SUGGESTED_USER}::uuid order by 1`,
  );
  const follows = await texts(
    db,
    sql`select target_id::text as value from follows
        where follower_id = ${OFFICE_SUGGESTED_USER}::uuid and target_type = 'office' order by 1`,
  );
  return { bookmarks, follows };
}

/** seed_user_42's suggestions as `target_type target_id reason`, sorted. */
async function officeSuggestedKeys(db: Db): Promise<string[]> {
  return texts(
    db,
    sql`select concat_ws(' ', target_type, target_id::text, reason) as value from suggestions
        where user_id = ${OFFICE_SUGGESTED_USER}::uuid order by 1`,
  );
}

// Every suggestion as `user target_type target_id reason`, sorted, for set equality.
async function suggestionKeys(db: Db): Promise<string[]> {
  return texts(
    db,
    sql`select concat_ws(' ', user_id::text, target_type, target_id::text, reason) as value
        from suggestions order by 1`,
  );
}

describe('runSeed', () => {
  it('runs every step in order', async () => {
    const files = readdirSync(STEPS_DIR)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .map((file) => file.slice(0, -'.ts'.length))
      .sort();
    expect(SEED_STEPS.map((step) => step.name)).toEqual(files);
    expect(SEED_STEPS.map((step) => step.name)).toEqual([
      '000-sanity',
      '010-users',
      '020-sample-bundle',
      '030-locations',
      '040-declarations',
      '050-posts',
      '060-feed',
      '070-reposts-conversations',
      '080-candidates',
      '090-money-records',
    ]);
    expect(SEED_STEPS.filter((step) => step.ownTransactions === true).map((s) => s.name)).toEqual([
      '020-sample-bundle',
    ]);

    const db = getTestDb();
    const seen: { name: string; txid: string; anchor: Date }[] = [];
    const received: { name: string; handle: Db | Tx; enqueue: unknown }[] = [];
    const recording = (name: string): SeedStep => ({
      name,
      async run(tx, ctx) {
        const rows = await tx.execute<{ txid: string }>(
          sql`select txid_current()::text as txid`,
          'objects',
        );
        seen.push({ name, txid: rows[0]?.txid ?? '', anchor: ctx.anchor });
        received.push({ name, handle: tx, enqueue: ctx.enqueue });
      },
    });
    const ownTransactions = (name: string): SeedStep => ({
      name,
      ownTransactions: true,
      async run(handle, ctx) {
        seen.push({ name, txid: '', anchor: ctx.anchor });
        received.push({ name, handle, enqueue: ctx.enqueue });
        return Promise.resolve();
      },
    });
    const options = await seedOptions();
    const result = await runSeed(db, {
      appEnv: 'local',
      allowStaging: false,
      now: NOW,
      ...options,
      steps: [recording('003-c'), recording('001-a'), ownTransactions('002-b')],
    });

    expect(result.ran).toEqual(['001-a', '002-b', '003-c']);
    expect(seen.map((entry) => entry.name)).toEqual(['001-a', '002-b', '003-c']);
    const txids = seen.filter((entry) => entry.txid !== '').map((entry) => entry.txid);
    expect(new Set(txids).size).toBe(2);
    for (const entry of seen) {
      expect(entry.anchor).toEqual(new Date('2027-03-05T22:17:00.000Z'));
    }
    // The own-transaction step got the runner's db itself; the others got a transaction.
    expect(received.find((entry) => entry.name === '002-b')?.handle).toBe(db);
    for (const entry of received.filter((e) => e.name !== '002-b')) {
      expect(entry.handle).not.toBe(db);
    }
    for (const entry of received) expect(entry.enqueue).toBe(options.enqueue);
  });

  it('is idempotent', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const before = await rowCounts(db);
    await runSeed(db, { appEnv: 'local', allowStaging: false, now: NOW, ...(await seedOptions()) });
    const first = await rowCounts(db);
    const firstSuggestions = await suggestionKeys(db);
    const firstPair = await officePairRows(db);
    const firstOfficeSuggested = await officeSuggestedKeys(db);
    await runSeed(db, {
      appEnv: 'local',
      allowStaging: false,
      now: new Date(NOW.getTime() + 60 * 60_000),
      ...(await seedOptions()),
    });
    expect(await rowCounts(db)).toEqual(first);
    // Step 060 replaces each seed user's suggestions: the same rows after a run at another anchor.
    expect(await suggestionKeys(db)).toEqual(firstSuggestions);
    // One copy of seed_user_42's bookmark and of each of its three office follows, and the same
    // suggestions.
    const secondPair = await officePairRows(db);
    expect(secondPair).toEqual(firstPair);
    expect(secondPair.bookmarks).toHaveLength(1);
    expect(secondPair.follows).toHaveLength(3);
    expect(new Set(secondPair.follows).size).toBe(3);
    expect(await officeSuggestedKeys(db)).toEqual(firstOfficeSuggested);
    // Step 040's rows: ten declarations, one copy of each seed notification, one export.
    const declarations = await declarationCounts(db, new Date(NOW.getTime() + 60 * 60_000));
    expect(declarations.n).toBe(10);
    const dedupe = await db.execute<{ key: string; n: number }>(
      sql`select dedupe_key as key, count(*)::int as n from notifications group by 1`,
      'objects',
    );
    expect(dedupe.length).toBeGreaterThan(0);
    for (const row of dedupe) expect(row.n, row.key).toBe(1);
    const [exports] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from data_exports where user_id = ${SEED_USER_IDS['01']}::uuid`,
      'objects',
    );
    expect(exports?.n).toBe(1);
    // Step 090 turned the record switches on, and a second run keeps them so.
    const [rules] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from record_scope_rules`,
      'objects',
    );
    expect(rules?.n).toBe(57);
    const directions = await texts(
      db,
      sql`select scope as value from record_scope_rules where directions = 'on' order by scope`,
    );
    expect(directions).toEqual(['NC', 'US', 'WA']);

    // The reference tables a migration fills keep their rows across resets: the seed leaves
    // them as it found them. The seeded and civic tables hold rows; every other table stays empty.
    const keep = new Set(KEEP_TABLES);
    for (const name of KEEP_TABLES) {
      expect(first[name]).toBeGreaterThan(0);
      expect(first[name]).toBe(before[name]);
    }
    for (const name of [...SEEDED_TABLES, ...CIVIC_TABLES]) {
      expect(first[name], name).toBeGreaterThan(0);
    }
    // The load lists each of its offices once, and the second run, which loads nothing, no more.
    expect(first['offices_to_score']).toBe(first['offices']);
    const seeded = new Set([...SEEDED_TABLES, ...CIVIC_TABLES]);
    const others = Object.entries(first).filter(([name]) => !keep.has(name) && !seeded.has(name));
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter(([, count]) => count !== 0)).toEqual([]);

    // Every media key in a seed row has its object, and no avatar object is left without a row.
    const named = await seedMediaKeys(db);
    expect(named).toHaveLength(60);
    for (const key of named) {
      expect(await getTestObject('media', key), key).not.toBeNull();
    }
    expect((await listTestKeys('media', 'avatars/')).sort()).toEqual(named);
    // The same for the seed posts' media, and no object under posts/ is left without a row.
    const postKeys = await seedPostMediaKeys(db);
    expect(postKeys).toHaveLength(163 * 2 + 4 * 3);
    expect((await listTestKeys('media', 'posts/')).sort()).toEqual(postKeys);
    // The same for the message photos, and no object under messages/ is left without a row.
    const messageKeys = await seedMessageMediaKeys(db);
    expect(messageKeys).toHaveLength(2);
    expect((await listTestKeys('media', 'messages/')).sort()).toEqual(messageKeys);
  });

  it('060-feed writes suggestions for every seed user', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    await runSeed(db, { appEnv: 'local', allowStaging: false, now: NOW, ...(await seedOptions()) });
    const seedIds = Object.values(SEED_USER_IDS);
    const off = await texts(
      db,
      sql`select id::text as value from users
          where id = any(${sql.param(seedIds)}::uuid[]) and not personalize`,
    );
    expect(off).toEqual([SEED_USER_IDS['44']]);
    const on = await texts(
      db,
      sql`select id::text as value from users
          where id = any(${sql.param(seedIds)}::uuid[]) and personalize`,
    );
    expect(on).toHaveLength(seedIds.length - 1);

    const [own] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from suggestions where user_id = ${SEED_USER_IDS['01']}::uuid`,
      'objects',
    );
    expect(own?.n).toBeGreaterThanOrEqual(1);
    const [most] = await db.execute<{ n: number | null }>(
      sql`select max(n)::int as n from (select count(*) as n from suggestions group by user_id) c`,
      'objects',
    );
    expect(most?.n ?? 0).toBeLessThanOrEqual(30);
    const [selfOrFollowed] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from suggestions s
          where (s.target_type = 'user' and s.target_id = s.user_id)
             or exists (select 1 from follows f
                        where f.follower_id = s.user_id and f.target_type = s.target_type
                          and f.target_id = s.target_id)`,
      'objects',
    );
    expect(selfOrFollowed?.n).toBe(0);
    const [blocked] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from suggestions
          where target_type = 'user'
            and ((user_id = ${SEED_USER_IDS['10']}::uuid and target_id = ${SEED_USER_IDS['11']}::uuid)
              or (user_id = ${SEED_USER_IDS['11']}::uuid and target_id = ${SEED_USER_IDS['10']}::uuid))`,
      'objects',
    );
    expect(blocked?.n).toBe(0);
    const reasons = await texts(
      db,
      sql`select distinct reason as value from suggestions where target_type = 'user' order by 1`,
    );
    for (const reason of reasons) {
      expect(['co_follow', 'declared_in_district', 'posts_in_district']).toContain(reason);
    }
    const counts = await rowCounts(db);
    for (const name of [
      'feed_events',
      'feed_snapshots',
      'feed_seen',
      'feed_hides',
      'user_affinities',
    ]) {
      expect(counts[name], name).toBe(0);
    }
  });

  it('060-feed gives seed_user_42 an office suggestion', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    await runSeed(db, { appEnv: 'local', allowStaging: false, now: NOW, ...(await seedOptions()) });
    const pair = await officePairRows(db);
    expect(pair.bookmarks).toHaveLength(1);
    expect(pair.follows).toHaveLength(3);
    const [districts] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from user_districts
          where user_id = ${OFFICE_SUGGESTED_USER}::uuid`,
      'objects',
    );
    expect(districts?.n).toBe(0);
    const [sameState] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from suggestions
          where user_id = ${OFFICE_SUGGESTED_USER}::uuid and target_type = 'office'
            and reason = 'similar_office'
            and round(score::numeric, 6)
                = round(${SUGGESTION_RULES.similarOfficeSameState}::numeric, 6)`,
      'objects',
    );
    expect(sameState?.n).toBeGreaterThanOrEqual(1);
    // E-FEED-04's order.
    const firstThree = await texts(
      db,
      sql`select target_type as value from suggestions
          where user_id = ${OFFICE_SUGGESTED_USER}::uuid
          order by score desc, target_type, target_id limit 3`,
    );
    expect(firstThree).toContain('office');
    const [own] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from suggestions s
          where s.user_id = ${OFFICE_SUGGESTED_USER}::uuid and s.target_type = 'office'
            and (s.target_id = any(${sql.param([...pair.bookmarks, ...pair.follows])}::uuid[]))`,
      'objects',
    );
    expect(own?.n).toBe(0);
  });

  it(
    'similar_office rows follow the rule for every seed user',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      await runSeed(db, {
        appEnv: 'local',
        allowStaging: false,
        now: NOW,
        ...(await seedOptions()),
      });
      const r = SUGGESTION_RULES;
      const seedIds = Object.values(SEED_USER_IDS);
      const [written] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from suggestions where reason = 'similar_office'`,
        'objects',
      );
      expect(written?.n).toBeGreaterThan(0);
      const violations = await db.execute<{ user_id: string; target_id: string; why: string }>(
        sql`with seeds as (
              select f.follower_id as user_id, f.target_id as office_id from follows f
              where f.target_type = 'office'
              union
              select b.user_id, b.office_id from bookmarks b
            ),
            live_seeds as (
              select s.user_id, o.id, o.office_type_id, o.state
              from seeds s join offices o on o.id = s.office_id
              where o.retired_at is null
            ),
            tops as (
              select x.office_id, x.issue_id
              from (select oi.office_id, oi.issue_id, oi.relevance,
                           max(oi.relevance) over (partition by oi.office_id) as top_rel
                    from office_issues oi) x
              where x.relevance = x.top_rel and x.top_rel >= ${r.similarOfficeMinRelevance}::int
            ),
            sug as (
              select s.user_id, s.target_type, s.target_id, s.score
              from suggestions s
              where s.reason = 'similar_office'
                and s.user_id = any(${sql.param(seedIds)}::uuid[])
            )
            select r.user_id::text, r.target_id::text, 'not an office' as why
            from sug r where r.target_type <> 'office'
            union all
            select r.user_id::text, r.target_id::text, 'retired or placeholder'
            from sug r join offices o on o.id = r.target_id
            where o.retired_at is not null or o.placeholder
            union all
            select r.user_id::text, r.target_id::text, 'missing office'
            from sug r where not exists (select 1 from offices o where o.id = r.target_id)
            union all
            select r.user_id::text, r.target_id::text, 'a seed of the user'
            from sug r
            where exists (select 1 from seeds s where s.user_id = r.user_id and s.office_id = r.target_id)
            union all
            select r.user_id::text, r.target_id::text, 'no matching seed'
            from sug r join offices o on o.id = r.target_id
            where not exists (
              select 1 from live_seeds ls
              join tops t on t.office_id = ls.id
              join office_issues ci on ci.office_id = o.id and ci.issue_id = t.issue_id
                                   and ci.relevance >= ${r.similarOfficeMinRelevance}::int
              where ls.user_id = r.user_id and ls.office_type_id = o.office_type_id
            )
            union all
            select r.user_id::text, r.target_id::text, 'wrong score'
            from sug r join offices o on o.id = r.target_id
            where round(r.score::numeric, 6) <> round(
              case when exists (select 1 from live_seeds ls
                                where ls.user_id = r.user_id and ls.state = o.state)
                   then ${r.similarOfficeSameState}::numeric
                   else ${r.similarOfficeOtherState}::numeric end, 6)`,
        'objects',
      );
      expect(violations).toEqual([]);
      const [most] = await db.execute<{ n: number | null }>(
        sql`select max(n)::int as n from (
              select count(*) as n from suggestions where reason = 'similar_office' group by user_id
            ) c`,
        'objects',
      );
      expect(most?.n ?? 0).toBeLessThanOrEqual(r.similarOfficePerUser);
    },
  );

  it('marks every person and account as fake', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    await runSeed(db, { appEnv: 'local', allowStaging: false, now: NOW, ...(await seedOptions()) });
    const handles = await texts(db, sql`select handle::text as value from users`);
    expect(handles).toHaveLength(50);
    for (const handle of handles) {
      expect(handle.startsWith('seed_')).toBe(true);
    }
    const emails = await texts(
      db,
      sql`select email::text as value from users
          union all select email::text from auth_identities`,
    );
    expect(emails).toHaveLength(100);
    for (const email of emails) {
      expect(email.endsWith('@example.test')).toBe(true);
    }
    const bios = await texts(db, sql`select bio as value from users where bio is not null`);
    expect(bios).toHaveLength(20);
    for (const bio of bios) {
      expect(bio).toMatch(BIO_TEMPLATE);
    }
    const captions = await texts(
      db,
      sql`select caption as value from posts where kind = 'post' and caption is not null`,
    );
    expect(captions.length).toBeGreaterThan(0);
    for (const caption of captions) {
      expect(caption).toMatch(CAPTION_TEMPLATE);
    }
    const bodies = await texts(db, sql`select body as value from comments`);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).toMatch(COMMENT_TEMPLATE);
    }
    const notes = await texts(db, sql`select note as value from reports where note is not null`);
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      expect(note).toMatch(REPORT_NOTE_TEMPLATE);
    }
    // Repost notes and message bodies, read raw: this is a test file.
    const repostNotes = await texts(
      db,
      sql`select caption as value from posts where kind = 'repost' and caption is not null`,
    );
    expect(repostNotes).toHaveLength(10);
    for (const note of repostNotes) {
      expect(note).toMatch(REPOST_NOTE_TEMPLATE);
    }
    const messageBodies = await texts(
      db,
      sql`select body as value from messages where body is not null`,
    );
    expect(messageBodies).toHaveLength(89);
    for (const body of messageBodies) {
      expect(body).toMatch(MESSAGE_TEMPLATE);
    }
  });

  it('writes civic rows only through the loader', async () => {
    const db = getTestDb();
    const loadsNothing: SeedStep = {
      name: '020-sample-bundle',
      ownTransactions: true,
      run: () => Promise.resolve(),
    };
    // Step 090 with its money and records loads stubbed (neither folder exists): it writes no
    // money or record row of its own, only the switches.
    const loadsNoMoney: SeedStep = {
      name: '090-money-records',
      async run(tx, ctx) {
        await seedMoneyRecords(tx, ctx.anchor, {
          moneyManifestPath: fileURLToPath(
            new URL('./no-sample/money/manifest.json', import.meta.url),
          ),
          recordsManifestPath: fileURLToPath(
            new URL('./no-sample/records/manifest.json', import.meta.url),
          ),
          enqueue: ctx.enqueue,
        });
      },
    };
    await runSeed(db, {
      appEnv: 'local',
      allowStaging: false,
      now: NOW,
      ...(await seedOptions()),
      steps: [sanity, users, loadsNothing, loadsNoMoney],
    });
    const counts = await rowCounts(db);
    expect(RECORD_TABLES).toHaveLength(15);
    for (const name of [...CIVIC_TABLES, ...MONEY_TABLES, ...RECORD_TABLES]) {
      expect(counts[name] ?? 0, name).toBe(0);
    }
    const keep = new Set(KEEP_TABLES);
    const written = new Set([
      'auth_identities',
      'uploads',
      'user_consents',
      'user_issues',
      'users',
    ]);
    const others = Object.entries(counts).filter(([name]) => !keep.has(name) && !written.has(name));
    expect(others.filter(([, count]) => count !== 0)).toEqual([]);
  });

  it('matches the seed counts', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    await runSeed(db, { appEnv: 'local', allowStaging: false, now: NOW, ...(await seedOptions()) });
    const counts = await rowCounts(db);
    expect(counts['users']).toBe(50);
    expect(counts['auth_identities']).toBe(50);
    expect(counts['user_consents']).toBe(150);
    expect(counts['uploads']).toBe(30);
    expect(counts['user_issues']).toBe(321);
    const [bios] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users where bio is not null`,
      'objects',
    );
    const [links] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users where link is not null`,
      'objects',
    );
    expect(bios?.n).toBe(20);
    expect(links?.n).toBe(5);
    const [located] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users where location_precision = 'exact'`,
      'objects',
    );
    const [withDistricts] = await db.execute<{ n: number }>(
      sql`select count(distinct user_id)::int as n from user_districts`,
      'objects',
    );
    expect(located?.n).toBe(40);
    expect(withDistricts?.n).toBe(40);
    expect(await declarationCounts(db, NOW)).toEqual({ n: 10, public: 4 });
    const [posted] = await db.execute<{
      live: number;
      held: number;
      removed: number;
      images: number;
      videos: number;
      comments: number;
    }>(
      sql`select (select count(*)::int from posts where kind = 'post' and status = 'live') as live,
                 (select count(*)::int from posts where kind = 'post' and status = 'held') as held,
                 (select count(*)::int from posts where kind = 'post' and status = 'removed') as removed,
                 (select count(*)::int from post_media where kind = 'image') as images,
                 (select count(*)::int from post_media where kind = 'video') as videos,
                 (select count(*)::int from comments) as comments`,
      'objects',
    );
    expect(posted).toEqual({
      live: 125,
      held: 1,
      removed: 1,
      images: 163,
      videos: 4,
      comments: 107,
    });
    const [social] = await db.execute<{
      reposts: number;
      shares: number;
      conversations: number;
      messages: number;
    }>(
      sql`select (select count(*)::int from posts where repost_of is not null) as reposts,
                 (select count(*)::int from posts where shared_office_id is not null) as shares,
                 (select count(*)::int from conversations) as conversations,
                 (select count(*)::int from messages) as messages`,
      'objects',
    );
    expect(social).toEqual({ reposts: 34, shares: 10, conversations: 10, messages: 90 });
  });

  it('refuses where it must', { timeout: SEED_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const options = await seedOptions();
    await expect(
      runSeed(db, { appEnv: 'production', allowStaging: true, now: NOW, ...options }),
    ).rejects.toThrow(SeedRefusedError);
    await expect(
      runSeed(db, { appEnv: 'staging', allowStaging: false, now: NOW, ...options }),
    ).rejects.toThrow(SeedRefusedError);
    await expect(
      runSeed(db, { appEnv: 'staging', allowStaging: true, now: NOW, ...options }),
    ).resolves.toEqual({ ran: SEED_STEPS.map((step) => step.name) });
    // Nobody has a readable chat of two people there: those are for the tests of a stack.
    const [chats] = await db.execute(
      sql`select (select count(*)::int from conversations) as conversations,
                 (select count(*)::int from messages) as messages,
                 (select count(*)::int from posts where repost_of is not null) as reposts`,
      'objects',
    );
    expect(chats).toEqual({ conversations: 0, messages: 0, reposts: 34 });
    // Once staging holds a bundle (the sample loaded above), the flag no longer lets it run.
    const ran: string[] = [];
    const recorder: SeedStep = {
      name: '000-recorder',
      run: () => {
        ran.push('000-recorder');
        return Promise.resolve();
      },
    };
    await expect(
      runSeed(db, {
        appEnv: 'staging',
        allowStaging: true,
        now: NOW,
        ...options,
        steps: [recorder],
      }),
    ).rejects.toThrow('staging already holds bundles');
    expect(ran).toEqual([]);
    await expect(
      runSeed(db, {
        appEnv: 'local',
        allowStaging: false,
        now: NOW,
        ...options,
        steps: [recorder],
      }),
    ).resolves.toEqual({ ran: ['000-recorder'] });
  });

  it('000-sanity fails when an extension is missing', async () => {
    const db = getTestDb();
    const bucket = await media();
    // The drop runs inside the transaction and cascades to the objects built on the
    // extension (the name-key functions and columns); every path ends the transaction
    // with an error, so PostgreSQL undoes the drop and its cascade.
    const error: unknown = await db
      .transaction(async (tx) => {
        await tx.execute(sql`drop extension unaccent cascade`);
        await sanity.run(tx, { anchor: NOW, media: bucket });
        throw new Error('000-sanity passed without unaccent');
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedError);
    expect(String(error)).toContain('unaccent');
    expect(String(error)).not.toContain('postgis');

    const restored = await texts(
      db,
      sql`select table_name as value from information_schema.columns
          where table_schema = 'public' and column_name = 'name_key'
            and table_name in ('people', 'candidacies')
          order by table_name`,
    );
    expect(restored).toEqual(['candidacies', 'people']);
    expect(
      await texts(db, sql`select extname as value from pg_extension where extname = 'unaccent'`),
    ).toEqual(['unaccent']);
  });
});

describe('ensureSeedQueues', () => {
  it('creates each queue the seed sends to that is missing, and keeps one that exists', async () => {
    const boss = await createTestBoss();
    try {
      for (const name of SEED_QUEUES) {
        await boss.deleteQueue(name);
        expect(await boss.getQueue(name)).toBeNull();
      }
      await ensureSeedQueues(boss);
      for (const name of SEED_QUEUES) {
        expect((await boss.getQueue(name))?.name).toBe(name);
      }
      const created = await boss.getQueue(SEED_QUEUES[0]);
      await ensureSeedQueues(boss);
      expect(await boss.getQueue(SEED_QUEUES[0])).toEqual(created);
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});

import {
  LOADER_SCHEMA_REVISION,
  campaignLinkSourceKey,
  civicId,
  newId,
  officeholderKey,
  pastTermKey,
  personFactKey,
  personPairKey,
} from '@citizenrun/shared';
import type { BPersonMerge } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  insertPost,
  insertUser,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows, LoadFixtureOptions } from '../testing/index.ts';
import { JOINED_PEOPLE_MAX, takeBackPersonMerge } from './join-people.ts';
import { revertBundle } from './revert.ts';
import { clearStaging } from './stage.ts';

// Two records of one person made one by a pair of keys of an edition (T-person_merges). The danger is
// a wrong pair: whoever opens, follows or shares the first page is sent to somebody else.

const TODAY = '2027-01-15';
const SEAT = 'zz-fixture-seat-001';
const OTHER_SEAT = 'zz-fixture-seat-002';
const OLD = 'list:alex-example-1';
const NEW = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';

type Who = {
  key: string;
  name?: string;
  party?: string | null;
  suffix?: string | null;
  rosterOnly?: boolean;
  /** Office key to first day; one seat with no known day by default. */
  seats?: Record<string, string | null>;
};

type Edition = {
  who: Who[];
  pairs?: Partial<BPersonMerge>[];
  /** What the edition says of people, by the key it says it under. */
  facts?: Record<string, unknown>[];
  links?: Record<string, unknown>[];
  terms?: Record<string, unknown>[];
};

const slugOf = (key: string): string => `alex-example-${key.replace(/[^a-z0-9]/gu, '').slice(-24)}`;

function pair(old_key: string, new_key: string, over: Partial<BPersonMerge> = {}): BPersonMerge {
  return {
    source_key: personPairKey(old_key, new_key),
    old_key,
    new_key,
    proof: null,
    source_url: null,
    quote: null,
    ...over,
  };
}

const PROVEN = {
  proof: 'shared_id',
  source_url: 'https://example.test/register',
  quote: 'id 77',
} as const;

function files(edition: Edition): FixtureRows {
  const rows = zzBundle({ today: TODAY, offices: 45, electionsPerOffice: 1 });
  const seats = new Set(edition.who.flatMap((one) => Object.keys(one.seats ?? { [SEAT]: null })));
  rows.officeholders = (rows.officeholders ?? []).filter(
    (row) => !seats.has(String(row.office_key)),
  );
  for (const one of edition.who) {
    const [first, ...rest] = (one.name ?? 'Alex Example').split(' ');
    rows.people?.push({
      source_key: one.key,
      slug: slugOf(one.key),
      name: one.name ?? 'Alex Example',
      first_name: first,
      middle_name: null,
      last_name: rest.at(-1),
      suffix: one.suffix ?? null,
      party: one.party ?? null,
      photo: null,
      website: null,
      roster_only: one.rosterOnly ?? false,
      origin: { created_by: 'bundle', key: one.key, datasets: ['zz-list'] },
    });
    for (const [office, since] of Object.entries(one.seats ?? { [SEAT]: null })) {
      rows.officeholders.push({
        source_key: officeholderKey(office, one.key, null),
        office_key: office,
        person_key: one.key,
        seat_label: null,
        since,
        until: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
      });
    }
  }
  if (edition.pairs !== undefined) {
    rows.person_merges = edition.pairs.map((row) => ({ ...row }));
  }
  if (edition.facts !== undefined) {
    rows.person_facts = edition.facts;
  }
  if (edition.links !== undefined) {
    rows.campaign_links = edition.links;
  }
  if (edition.terms !== undefined) {
    rows.office_past_terms = edition.terms;
  }
  return rows;
}

const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 15, 6, minute));

async function load(minute: number, edition: Edition, options: LoadFixtureOptions = {}) {
  const iso = at(minute).toISOString();
  return loadFixture(
    getTestDb(),
    {
      version: fixtureVersion(iso, 'full'),
      files: files(edition),
      geometry: zzGeometry(),
      manifest: { schema_revision: LOADER_SCHEMA_REVISION },
    },
    { now: at(minute), approved: true, ...options },
  );
}

async function one<T extends Record<string, unknown>>(query: SQL): Promise<T> {
  const [row] = await getTestDb().execute<T>(query, 'objects');
  if (row === undefined) {
    throw new Error('No row.');
  }
  return row;
}

type Page = { id: string; to: string | null; retired: boolean };

async function page(key: string): Promise<Page> {
  return one<Page>(
    sql`select p.id, t.source_key as "to", p.retired_at is not null as retired
        from people p left join people t on t.id = p.merged_into where p.source_key = ${key}`,
  );
}

const LIVE = { to: null, retired: false };

/** The pages of both stand on their own, or the first forwards to the second. */
async function expectApart(oldRetired = true): Promise<void> {
  expect(await page(OLD)).toMatchObject({ to: null, retired: oldRetired });
  expect(await page(NEW)).toMatchObject(LIVE);
}

async function expectJoined(): Promise<void> {
  expect(await page(OLD)).toMatchObject({ to: NEW, retired: true });
  expect(await page(NEW)).toMatchObject(LIVE);
}

async function followersOf(key: string): Promise<string[]> {
  const rows = await getTestDb().execute<{ id: string }>(
    sql`select follower_id as id from follows
        where target_type = 'person' and target_id = ${civicId('people', key)}::uuid order by 1`,
    'objects',
  );
  return rows.map((row) => row.id);
}

async function follow(userId: string, key: string): Promise<void> {
  await getTestDb().execute(
    sql`insert into follows (follower_id, target_type, target_id)
        values (${userId}::uuid, 'person', ${civicId('people', key)}::uuid)`,
  );
}

async function post(authorId: string): Promise<string> {
  return (await insertPost(getTestDb(), { authorId })).id;
}

async function tag(postId: string, key: string): Promise<void> {
  await getTestDb().execute(
    sql`insert into post_tags (post_id, target_type, target_id)
        values (${postId}::uuid, 'person', ${civicId('people', key)}::uuid)`,
  );
}

async function tagsOf(key: string): Promise<string[]> {
  const rows = await getTestDb().execute<{ id: string }>(
    sql`select post_id as id from post_tags
        where target_type = 'person' and target_id = ${civicId('people', key)}::uuid order by 1`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** A candidacy of the person of `key` in the first election of `office`. */
async function run(key: string, office: string, party: string | null = null): Promise<string> {
  const id = newId();
  await getTestDb().execute(
    sql`insert into candidacies (id, filing_key, source, person_id, election_id, party, status, raw_name)
        select ${id}::uuid, ${`ZZ|zz-fixture-list|${id}`}, 'zz-fixture-list',
               ${civicId('people', key)}::uuid, e.id, ${party}, 'filed', 'Fixture Candidate'
        from elections e join offices o on o.id = e.office_id
        where o.source_key = ${office} order by e.source_key limit 1`,
  );
  return id;
}

async function runnerOf(candidacyId: string): Promise<string> {
  const row = await one<{ key: string }>(
    sql`select p.source_key as key from candidacies c join people p on p.id = c.person_id
        where c.id = ${candidacyId}::uuid`,
  );
  return row.key;
}

const CHECKED = '2027-01-14T06:10:00.000Z';

/** A fact named by one word, said of the person or the filing of `subject`. */
function fact(subject: string, job: string): Record<string, unknown> {
  const source = `https://example.test/facts/${job}`;
  return {
    source_key: personFactKey(subject, 'job', null, source),
    subject_key: subject,
    kind: 'job',
    values: [job],
    issuer: null,
    year: null,
    stated_by: 'dataset',
    source_url: source,
    quote: `occupation: ${job}`,
    confidence: 'medium',
    checked_at: CHECKED,
  };
}

/** A campaign link named by one word. */
function link(subject: string, word: string): Record<string, unknown> {
  const url = `https://${word}.example.test/`;
  return {
    source_key: campaignLinkSourceKey(subject, 'website', url),
    subject_key: subject,
    kind: 'website',
    url,
    source_kind: 'state_list',
    source_url: 'https://example.test/list',
    reachable: true,
    checked_at: CHECKED,
    field_meta: {},
  };
}

/** A past term in the third office, known by its last year. */
function term(person: string | null, last: string): Record<string, unknown> {
  const office = 'zz-fixture-seat-003';
  return {
    source_key: pastTermKey(office, 'Alex Example', last),
    office_key: office,
    person_key: person,
    name: 'Alex Example',
    seat_label: null,
    first_listed: null,
    last_listed: last,
    next_listed: null,
    basis: 'register',
    chosen: null,
    source_url: 'https://example.test/register',
    next_source_url: null,
    quote: 'Alex Example',
    checked_at: CHECKED,
  };
}

/** What is said of the person of `key`: facts, campaign links and past terms, by their words. */
async function saidOf(key: string): Promise<string[]> {
  const rows = await getTestDb().execute<{ said: string }>(
    sql`with p as (select id from people where source_key = ${key})
        select f.values[1] as said from person_facts f, p where f.person_id = p.id and f.retired_at is null
        union all
        select l.url from campaign_links l, p where l.person_id = p.id and l.retired_at is null
        union all
        select t.last_listed from office_past_terms t, p where t.person_id = p.id`,
    'objects',
  );
  return rows.map((row) => row.said).sort();
}

const day = { [SEAT]: '2023-01-09' };
const FIRST: Edition = { who: [{ key: OLD, seats: day }] };
const SECOND: Edition = { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW)] };

/** Loads both editions and returns why the pair was refused, by reason. */
async function refusalOf(first: Edition, second: Edition): Promise<Record<string, number>> {
  expect((await load(0, first)).result.status).toBe('loaded');
  const { result } = await load(1, second);
  expect(result.status).toBe('loaded');
  return result.stats.refused_rows?.person_merges ?? {};
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('two people are never taken for one', () => {
  it.each<[string, Edition, Edition, Record<string, number>]>([
    [
      'a son who followed his father into the seat',
      { who: [{ key: OLD, seats: { [SEAT]: '2003-01-13' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW)] },
      { other_term: 1 },
    ],
    [
      'the same, whatever the pair says shows it',
      { who: [{ key: OLD, seats: { [SEAT]: '2003-01-13' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW, PROVEN)] },
      { other_term: 1 },
    ],
    [
      'a name with a suffix and the same name without one',
      { who: [{ key: OLD, name: 'Alex Example', seats: day }] },
      {
        who: [{ key: NEW, name: 'Alex Example Jr.', seats: day }],
        pairs: [pair(OLD, NEW, PROVEN)],
      },
      { two_people: 1 },
    ],
    [
      'one name in one seat, with no day to compare and no proof',
      { who: [{ key: OLD }] },
      { who: [{ key: NEW }], pairs: [pair(OLD, NEW)] },
      { not_proven: 1 },
    ],
    [
      'one name in two seats at one time',
      { who: [{ key: OLD, seats: { [OTHER_SEAT]: '2021-01-04' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW, PROVEN)] },
      { other_seat: 1 },
    ],
    [
      'two parties, one day',
      { who: [{ key: OLD, seats: day, party: 'democratic' }] },
      { who: [{ key: NEW, seats: day, party: 'republican' }], pairs: [pair(OLD, NEW)] },
      { two_people: 1 },
    ],
  ])('%s', async (_, first, second, refused) => {
    expect(await refusalOf(first, second)).toEqual(refused);
    await expectApart();
    expect(await getTestDb().execute(sql`select id from person_merges`, 'objects')).toEqual([]);
  });

  it('who both stand in one contest', async () => {
    await load(0, { who: [...FIRST.who, { key: NEW, seats: {} }] });
    const mine = await run(OLD, SEAT, 'democratic');
    const theirs = await run(NEW, SEAT, 'republican');
    const { result } = await load(1, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({ race: 1 });
    await expectApart();
    expect(await runnerOf(mine)).toBe(OLD);
    expect(await runnerOf(theirs)).toBe(NEW);
  });
});

describe('a pair that cannot be followed', () => {
  it.each<[string, Edition, Edition, Record<string, number>]>([
    [
      'names a key nobody ever had',
      FIRST,
      { who: SECOND.who, pairs: [pair('list:nobody', NEW, PROVEN)] },
      { unknown_person: 1 },
    ],
    [
      'leads to a key the edition has not',
      FIRST,
      { who: [], pairs: [pair(OLD, NEW, PROVEN)] },
      { unknown_person: 1 },
    ],
    [
      'is of two people the edition lists both',
      FIRST,
      {
        who: [
          { key: OLD, seats: day },
          { key: NEW, seats: {} },
        ],
        pairs: [pair(OLD, NEW, PROVEN)],
      },
      { still_listed: 1 },
    ],
    [
      'leads to somebody on a roster only',
      FIRST,
      {
        who: [{ key: NEW, seats: day, rosterOnly: true }],
        pairs: [pair(OLD, NEW, PROVEN)],
      },
      { no_page: 1 },
    ],
    [
      'has a second answer beside it',
      FIRST,
      {
        who: [
          { key: NEW, seats: day },
          { key: 'list:third', seats: {} },
        ],
        pairs: [pair(OLD, NEW, PROVEN), pair(OLD, 'list:third', PROVEN)],
      },
      { two_answers: 2 },
    ],
    [
      'makes a circle with another',
      FIRST,
      { who: SECOND.who, pairs: [pair(OLD, NEW, PROVEN), pair(NEW, OLD, PROVEN)] },
      { circle: 2 },
    ],
  ])('%s', async (_, first, second, refused) => {
    expect(await refusalOf(first, second)).toEqual(refused);
    expect((await page(OLD)).to).toBeNull();
  });

  it('leaves the edition whole when its rows are wrong', async () => {
    await load(0, FIRST);
    const { result } = await load(1, {
      who: SECOND.who,
      pairs: [
        { ...pair(OLD, NEW), source_key: 'something else' },
        pair(OLD, OLD),
        { ...pair(OLD, NEW), proof: 'shared_id' },
        pair(OLD, NEW),
        pair(OLD, NEW),
      ],
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows?.person_merges).toEqual({ row_not_valid: 3, repeated: 1 });
    await expectJoined();
  });

  it('waits for a look at the edition where there are more than a load joins on its own', async () => {
    const many = Array.from({ length: JOINED_PEOPLE_MAX + 1 }, (_, n) => String(n + 1000));
    const people = (kind: string): Who[] =>
      many.map((n) => ({ key: `${kind}:alex-example-${n}`, seats: {} }));
    await load(0, { who: people('list') });
    const next = {
      who: people('registry'),
      pairs: many.map((n) => pair(`list:alex-example-${n}`, `registry:alex-example-${n}`, PROVEN)),
    };
    const { result: held } = await load(1, next, { approved: false });
    expect(held.status).toBe('held');
    expect(held.stats.holds).toContain('joined_people');
    expect(await page(`list:alex-example-${many[0] ?? ''}`)).toEqual(expect.objectContaining(LIVE));
    const { result: approved } = await load(2, next);
    expect(approved.status).toBe('loaded');
    expect(approved.stats.joined_people?.joined).toBe(many.length);
  });

  it('is refused for a claimed page, a claim that waits, and a takedown', async () => {
    const db = getTestDb();
    await load(0, FIRST);
    const user = await insertUser(db);
    await db.execute(
      sql`insert into claims (id, user_id, person_id, website, sender_email, code)
          values (${newId()}::uuid, ${user.id}::uuid, ${civicId('people', OLD)}::uuid,
                  'https://alex.example.test', 'owner@example.test', 'ABCD')`,
    );
    expect((await load(1, SECOND)).result.stats.refused_rows?.person_merges).toEqual({
      claimed: 1,
    });
    await db.execute(sql`update claims set status = 'approved'`);
    await db.execute(
      sql`update people set claimed_by = ${user.id}::uuid where source_key = ${OLD}`,
    );
    expect((await load(2, SECOND)).result.stats.refused_rows?.person_merges).toEqual({
      claimed: 1,
    });
    await db.execute(sql`update people set claimed_by = null where source_key = ${OLD}`);
    await db.execute(sql`delete from claims`);
    await db.execute(
      sql`insert into suppressions (id, target_table, target_key, reason)
          values (${newId()}::uuid, 'people', ${OLD}, 'legal')`,
    );
    expect((await load(3, SECOND)).result.stats.refused_rows?.person_merges).toEqual({
      taken_down: 1,
    });
    await expectApart();
  });
});

describe('a pair that is one person', () => {
  it('forwards the page and moves what hangs on it, once', async () => {
    const db = getTestDb();
    await load(0, { who: [...FIRST.who, { key: NEW, seats: {} }] });
    const [mine, both, theirs] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    await follow(mine.id, OLD);
    await follow(both.id, OLD);
    await follow(both.id, NEW);
    await follow(theirs.id, NEW);
    const [first, second] = [await post(mine.id), await post(mine.id)];
    await tag(first, OLD);
    await tag(second, OLD);
    await tag(second, NEW);
    const candidacy = await run(OLD, OTHER_SEAT);

    const { result, bundleId } = await load(1, SECOND);
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows?.person_merges).toEqual({});
    expect(result.stats.joined_people).toEqual({ joined: 1, separated: 0 });
    await expectJoined();
    expect(await followersOf(OLD)).toEqual([]);
    expect(await followersOf(NEW)).toEqual([mine.id, both.id, theirs.id].sort());
    expect(await tagsOf(OLD)).toEqual([]);
    expect(await tagsOf(NEW)).toEqual([first, second].sort());
    expect(await runnerOf(candidacy)).toBe(NEW);
    expect(
      await one(sql`select kind, bundle_id, admin_id, moved -> 'candidacy_ids' as candidacies,
                           moved -> 'both_follower_ids' as both
                    from person_merges`),
    ).toEqual({
      kind: 'merge',
      bundle_id: bundleId,
      admin_id: null,
      candidacies: [candidacy],
      both: [both.id],
    });

    const again = await load(2, SECOND);
    expect(again.result.stats.joined_people).toEqual({ joined: 0, separated: 0 });
    expect(again.result.stats.refused_rows?.person_merges).toEqual({});
    expect(await one(sql`select count(*)::int as n from person_merges`)).toEqual({ n: 1 });
    // The pair is gone from the next file and the page still forwards.
    await load(3, { who: SECOND.who });
    await expectJoined();
  });

  it('is taken with a proof where no day is known', async () => {
    expect(
      await refusalOf(
        { who: [{ key: OLD }] },
        { who: [{ key: NEW }], pairs: [pair(OLD, NEW, PROVEN)] },
      ),
    ).toEqual({});
    await expectJoined();
  });

  it('reaches a page that went an edition before the pair came', async () => {
    const db = getTestDb();
    await load(0, FIRST);
    const user = await insertUser(db);
    await follow(user.id, OLD);
    await load(1, { who: SECOND.who });
    await expectApart();
    await load(2, { who: SECOND.who, pairs: [pair(OLD, NEW, PROVEN)] });
    await expectJoined();
    expect(await followersOf(NEW)).toEqual([user.id]);
  });

  it('follows two pairs in a row to the last page', async () => {
    const between = 'list:alex-example-2';
    await load(0, {
      who: [
        { key: OLD, seats: day },
        { key: between, seats: {} },
      ],
    });
    const { result } = await load(1, {
      who: SECOND.who,
      pairs: [pair(OLD, between, PROVEN), pair(between, NEW, PROVEN)],
    });
    expect(result.stats.joined_people).toEqual({ joined: 2, separated: 0 });
    expect(await page(OLD)).toMatchObject({ to: NEW });
    expect(await page(between)).toMatchObject({ to: NEW });
  });

  it('compares the second record with the first that was joined', async () => {
    const between = 'list:alex-example-2';
    await load(0, {
      who: [
        { key: OLD, seats: { [OTHER_SEAT]: '2015-01-05' } },
        { key: between, seats: { 'zz-fixture-seat-003': '2015-01-05' } },
      ],
    });
    const { result } = await load(1, {
      who: [{ key: NEW, seats: {} }],
      pairs: [pair(OLD, NEW, PROVEN), pair(between, NEW, PROVEN)],
    });
    expect(result.stats.joined_people).toEqual({ joined: 1, separated: 0 });
    expect(result.stats.refused_rows?.person_merges).toEqual({ other_seat: 1 });
  });

  it('leaves a page alone that an admin sent somewhere else', async () => {
    const db = getTestDb();
    await load(0, { who: [...FIRST.who, { key: 'list:third', seats: {} }] });
    await db.execute(
      sql`update people set retired_at = now(), merged_into = ${civicId('people', 'list:third')}::uuid
          where source_key = ${OLD}`,
    );
    const { result } = await load(1, {
      who: [...SECOND.who, { key: 'list:third', seats: {} }],
      pairs: [pair(OLD, NEW, PROVEN)],
    });
    expect(result.stats.refused_rows?.person_merges).toEqual({ joined_elsewhere: 1 });
    expect((await page(OLD)).to).toBe('list:third');
  });
});

describe('a pair that was wrong', () => {
  it('is taken back by an admin and stays back', async () => {
    const db = getTestDb();
    await load(0, { who: [...FIRST.who, { key: NEW, seats: {} }] });
    const admin = await insertUser(db, { role: 'admin' });
    const [mine, both, left] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    for (const user of [mine, both, left]) {
      await follow(user.id, OLD);
    }
    await follow(both.id, NEW);
    const tagged = await post(mine.id);
    await tag(tagged, OLD);
    const candidacy = await run(OLD, OTHER_SEAT);
    await load(1, SECOND);
    await db.execute(sql`delete from follows where follower_id = ${left.id}::uuid`);
    const { id: mergeId } = await one<{ id: string }>(sql`select id from person_merges`);

    const taken = await db.transaction((tx) =>
      takeBackPersonMerge(tx, { mergeId, adminId: admin.id, now: at(2) }),
    );
    expect(taken).toEqual({
      fromPersonId: civicId('people', OLD),
      toPersonId: civicId('people', NEW),
    });
    expect(await page(OLD)).toMatchObject(LIVE); // it still has the candidacy
    expect(await followersOf(OLD)).toEqual([mine.id, both.id].sort());
    expect(await followersOf(NEW)).toEqual([both.id]);
    expect(await tagsOf(OLD)).toEqual([tagged]);
    expect(await tagsOf(NEW)).toEqual([]);
    expect(await runnerOf(candidacy)).toBe(OLD);
    expect(
      await one(
        sql`select count(*)::int as n from person_aliases a join people p on p.id = a.person_id
            where p.source_key = ${NEW}`,
      ),
    ).toEqual({ n: 0 });

    const { result } = await load(3, { who: SECOND.who, pairs: [pair(OLD, NEW, PROVEN)] });
    expect(result.stats.refused_rows?.person_merges).toEqual({ taken_back: 1 });
    expect((await page(OLD)).to).toBeNull();
    // Nothing is left to take back.
    expect(
      await db.transaction((tx) =>
        takeBackPersonMerge(tx, { mergeId, adminId: admin.id, now: at(4) }),
      ),
    ).toBeNull();
  });

  it('is undone when a later edition lists both people', async () => {
    const db = getTestDb();
    await load(0, FIRST);
    const user = await insertUser(db);
    await follow(user.id, OLD);
    await load(1, SECOND);
    await expectJoined();
    const { result } = await load(2, {
      who: [
        { key: OLD, seats: { [OTHER_SEAT]: '2003-01-13' } },
        { key: NEW, seats: day },
      ],
    });
    expect(result.stats.joined_people).toEqual({ joined: 0, separated: 1 });
    await expectApart(false);
    expect(await followersOf(OLD)).toEqual([user.id]);
    expect(
      await one(
        sql`select p.source_key as key from officeholders h join people p on p.id = h.person_id
            join offices o on o.id = h.office_id where o.source_key = ${OTHER_SEAT}`,
      ),
    ).toEqual({ key: OLD });
  });

  it('is undone with the edition that made it', async () => {
    const db = getTestDb();
    await load(0, FIRST);
    const user = await insertUser(db);
    await follow(user.id, OLD);
    const candidacy = await run(OLD, OTHER_SEAT);
    const { bundleId } = await load(1, SECOND);
    await revertBundle(db, bundleId, at(2));
    expect(await page(OLD)).toMatchObject(LIVE);
    expect((await page(NEW)).retired).toBe(true);
    expect(await followersOf(OLD)).toEqual([user.id]);
    expect(await followersOf(NEW)).toEqual([]);
    expect(await runnerOf(candidacy)).toBe(OLD);
    expect(
      await one(
        sql`select p.source_key as key from officeholders h join people p on p.id = h.person_id
            join offices o on o.id = h.office_id where o.source_key = ${SEAT}`,
      ),
    ).toEqual({ key: OLD });
  });

  // The father has OLD and the son NEW: what is said of one must not stay with the other.
  const father = (more: string) => ({
    facts: [fact(OLD, `Farmer${more}`)],
    links: [link(OLD, `farmer${more}`)],
    terms: [term(OLD, `199${more === '' ? '1' : '2'}`)],
  });
  const FATHERS = ['1991', 'Farmer', 'https://farmer.example.test/'];
  const son = {
    facts: [fact(NEW, 'Teacher')],
    links: [link(NEW, 'teacher')],
    terms: [term(NEW, '2015')],
  };
  const SONS = ['2015', 'Teacher', 'https://teacher.example.test/'];
  type Said = Pick<Edition, 'facts' | 'links' | 'terms'>;
  const both = (...said: Said[]): Said => ({
    facts: said.flatMap((one) => one.facts ?? []),
    links: said.flatMap((one) => one.links ?? []),
    terms: said.flatMap((one) => one.terms ?? []),
  });
  const APART: Edition = { who: [...FIRST.who, { key: NEW, seats: day }] };
  const takeBack = async (minute: number): Promise<void> => {
    const { id: mergeId } = await one<{ id: string }>(
      sql`select m.id from person_merges m join people p on p.id = m.from_person_id
          where p.source_key = ${OLD} and m.kind = 'merge'`,
    );
    await getTestDb().transaction((tx) =>
      takeBackPersonMerge(tx, { mergeId, adminId: null, now: at(minute) }),
    );
  };

  it('takes what is said of the first page along, and gives back exactly that', async () => {
    await load(0, { ...APART, ...both(father(''), son) });
    expect(await saidOf(OLD)).toEqual(FATHERS);
    // The edition with the pair has none of the three files.
    await load(1, SECOND);
    await expectJoined();
    expect(await saidOf(OLD)).toEqual([]);
    expect(await saidOf(NEW)).toEqual([...FATHERS, ...SONS].sort());
    await takeBack(2);
    expect(await saidOf(OLD)).toEqual(FATHERS);
    expect(await saidOf(NEW)).toEqual(SONS);
  });

  it('gives back what came under the first key while they were joined', async () => {
    await load(0, { ...APART, ...both(father(''), son) });
    await run(OLD, OTHER_SEAT); // so that what is said of him stands without his seat too
    await load(1, { ...SECOND, ...both(father(''), son) });
    await load(2, { ...SECOND, ...both(father(''), father('two'), son) });
    const all = ['1992', 'Farmertwo', 'https://farmertwo.example.test/'];
    expect(await saidOf(NEW)).toEqual([...FATHERS, ...all, ...SONS].sort());
    await takeBack(3);
    expect(await saidOf(OLD)).toEqual([...FATHERS, ...all].sort());
    expect(await saidOf(NEW)).toEqual(SONS);
    // The next edition, with the pair or without it, leaves it so.
    await load(4, { ...SECOND, ...both(father(''), father('two'), son) });
    expect(await saidOf(OLD)).toEqual([...FATHERS, ...all].sort());
    expect(await saidOf(NEW)).toEqual(SONS);
  });

  it('gives back what is said of a filing with the candidacy it is of', async () => {
    const db = getTestDb();
    await load(0, APART);
    const candidacy = await run(OLD, OTHER_SEAT);
    const filing = `ZZ|zz-fixture-list|2027-08-03|fixture county commission|Alex Example`;
    await db.execute(
      sql`insert into candidacy_filings (filing_key, candidacy_id, source, status)
          values (${filing}, ${candidacy}::uuid, 'zz-fixture-list', 'filed')`,
    );
    await load(1, SECOND);
    await load(2, {
      ...SECOND,
      facts: [fact(`filing:${filing}`, 'Farmer')],
      links: [link(`filing:${filing}`, 'farmer')],
    });
    expect(await saidOf(NEW)).toEqual(['Farmer', 'https://farmer.example.test/']);
    await takeBack(3);
    expect(await runnerOf(candidacy)).toBe(OLD);
    expect(await saidOf(OLD)).toEqual(['Farmer', 'https://farmer.example.test/']);
    expect(await saidOf(NEW)).toEqual([]);
  });

  it('leaves what is said as it was when the edition with the pair is undone', async () => {
    await load(0, { ...APART, ...both(father(''), son) });
    const changed = both(father(''), son);
    const { bundleId } = await load(1, {
      ...SECOND,
      facts: (changed.facts ?? []).map((row) => ({ ...row, confidence: 'high' })),
      links: (changed.links ?? []).map((row) => ({ ...row, reachable: false })),
      terms: (changed.terms ?? []).map((row) => ({ ...row, chosen: 'elected' })),
    });
    expect(await saidOf(NEW)).toEqual([...FATHERS, ...SONS].sort());
    await revertBundle(getTestDb(), bundleId, at(2));
    expect(await saidOf(OLD)).toEqual(FATHERS);
    expect(await saidOf(NEW)).toEqual(SONS);
  });

  it('gives each of two records joined in a row its own back', async () => {
    const between = 'list:alex-example-2';
    const middle = {
      facts: [fact(between, 'Baker')],
      links: [link(between, 'baker')],
      terms: [term(between, '2001')],
    };
    const BAKERS = ['2001', 'Baker', 'https://baker.example.test/'];
    await load(0, {
      who: [...FIRST.who, { key: between, seats: day }, { key: NEW, seats: day }],
      ...both(father(''), middle, son),
    });
    await load(1, {
      who: [
        { key: between, seats: day },
        { key: NEW, seats: day },
      ],
      pairs: [pair(OLD, between, PROVEN)],
    });
    expect(await saidOf(between)).toEqual([...FATHERS, ...BAKERS].sort());
    const last = { who: SECOND.who, pairs: [pair(between, NEW, PROVEN)] };
    await load(2, last);
    await load(3, { ...last, ...both(father(''), father('two'), middle, son) });
    const later = ['1992', 'Farmertwo', 'https://farmertwo.example.test/'];
    expect(await saidOf(NEW)).toEqual([...FATHERS, ...later, ...BAKERS, ...SONS].sort());
    // Without the second join, the first one still stands.
    const { id: mergeId } = await one<{ id: string }>(
      sql`select m.id from person_merges m join people p on p.id = m.from_person_id
          where p.source_key = ${between}`,
    );
    await getTestDb().transaction((tx) =>
      takeBackPersonMerge(tx, { mergeId, adminId: null, now: at(4) }),
    );
    expect(await saidOf(NEW)).toEqual(SONS);
    expect(await saidOf(between)).toEqual([...FATHERS, ...later, ...BAKERS].sort());
    await takeBack(5);
    expect(await saidOf(OLD)).toEqual([...FATHERS, ...later].sort());
    expect(await saidOf(between)).toEqual(BAKERS);
  });

  it('brings back what each of two joined records had', async () => {
    const db = getTestDb();
    const between = 'list:alex-example-2';
    await load(0, {
      who: [
        { key: OLD, seats: day },
        { key: between, seats: {} },
      ],
    });
    const user = await insertUser(db);
    await follow(user.id, OLD);
    await follow(user.id, between);
    await load(1, {
      who: SECOND.who,
      pairs: [pair(OLD, NEW, PROVEN), pair(between, NEW, PROVEN)],
    });
    expect(await followersOf(NEW)).toEqual([user.id]);
    const { id: mergeId } = await one<{ id: string }>(
      sql`select m.id from person_merges m join people p on p.id = m.from_person_id
          where p.source_key = ${OLD}`,
    );
    await db.transaction((tx) => takeBackPersonMerge(tx, { mergeId, adminId: null, now: at(2) }));
    // The follow of the other record is on the page still.
    expect(await followersOf(NEW)).toEqual([user.id]);
    expect(await followersOf(OLD)).toEqual([user.id]);
  });
});

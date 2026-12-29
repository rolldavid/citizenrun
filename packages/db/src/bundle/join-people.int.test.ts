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
import type { BPersonMerge, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  insertDataBundle,
  insertPost,
  insertRemovalRequest,
  insertUser,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows, LoadFixtureOptions } from '../testing/index.ts';
import { JOINED_PEOPLE_MAX, allowPersonPair, takeBackPersonMerge } from './join-people.ts';
import { revertBundle, revertTogether } from './revert.ts';
import { clearStaging } from './stage.ts';
import { liftTakedown, takeDown } from './takedown.ts';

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
  website?: string;
  suffix?: string | null;
  rosterOnly?: boolean;
  /** Office key to first day; one seat with no known day by default. */
  seats?: Record<string, string | null>;
  /** What else the row of each of their seats says. */
  holding?: Record<string, unknown>;
};

type Edition = {
  who: Who[];
  pairs?: Partial<BPersonMerge>[];
  /** What the edition says of people, by the key it says it under. */
  facts?: Record<string, unknown>[];
  links?: Record<string, unknown>[];
  terms?: Record<string, unknown>[];
  /** What the row of the first office says of its seats. */
  office?: {
    seats?: number;
    seats_known?: boolean;
    body_size?: number | null;
    placeholder?: boolean;
  };
  /** How many offices the edition has, and what the row of each says of its seats. */
  offices?: { count: number; seats: number };
};

const slugOf = (key: string): string => `alex-example-${key.replace(/[^a-z0-9]/gu, '').slice(-24)}`;

function pair(old_key: string, new_key: string, over: Partial<BPersonMerge> = {}): BPersonMerge {
  return {
    source_key: personPairKey(old_key, new_key),
    old_key,
    new_key,
    proof: 'shared_id',
    source_url: 'https://example.test/register',
    quote: 'id 77',
    former_surname: null,
    ...over,
  };
}

const BARE = { proof: null, source_url: null, quote: null } as const;

function files(edition: Edition): FixtureRows {
  const rows = zzBundle({
    today: TODAY,
    offices: edition.offices?.count ?? 45,
    electionsPerOffice: 1,
  });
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
      party: null,
      photo: null,
      website: one.website ?? null,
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
        ...one.holding,
      });
    }
  }
  for (const row of rows.offices ?? []) {
    Object.assign(
      row,
      edition.offices === undefined ? {} : { seats: edition.offices.seats, seats_known: true },
      row.source_key === SEAT ? edition.office : {},
    );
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

/** How many joins and partings are on record. */
async function recorded(): Promise<{ joins: number; splits: number }> {
  return one(
    sql`select count(*) filter (where kind = 'merge')::int as joins,
               count(*) filter (where kind = 'split')::int as splits from person_merges`,
  );
}

async function takeBack(minute: number, adminId: string | null = null): Promise<void> {
  const { id: mergeId } = await one<{ id: string }>(
    sql`select id from person_merges where kind = 'merge'`,
  );
  await getTestDb().transaction((tx) =>
    takeBackPersonMerge(tx, { mergeId, adminId, now: at(minute) }),
  );
}

async function suppress(
  table: string,
  key: string,
  field = '*',
  requestId: string | null = null,
): Promise<void> {
  await getTestDb().execute(
    sql`insert into suppressions (id, target_table, target_key, field, reason, request_id)
        values (${newId()}::uuid, ${table}, ${key}, ${field}, 'legal', ${requestId}::uuid)`,
  );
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

/** The keys of whoever holds the first office, one for each row. */
async function holders(): Promise<string[]> {
  const rows = await getTestDb().execute<{ key: string }>(
    sql`select p.source_key as key from officeholders h join people p on p.id = h.person_id
        join offices o on o.id = h.office_id where o.source_key = ${SEAT} order by 1`,
    'objects',
  );
  return rows.map((row) => row.key);
}

/** Claims the page of `key`, at the time given or now. */
async function claim(
  key: string,
  status: string,
  when: Date | null = null,
  decided: Date | null = null,
): Promise<void> {
  const user = await insertUser(getTestDb());
  await getTestDb().execute(
    sql`insert into claims (id, user_id, person_id, website, sender_email, code, status, created_at, decided_at)
        values (${newId()}::uuid, ${user.id}::uuid, ${civicId('people', key)}::uuid,
                'https://alex.example.test', 'owner@example.test', 'ABCD', ${status},
                coalesce(${when?.toISOString() ?? null}::timestamptz, now()),
                ${decided?.toISOString() ?? null}::timestamptz)`,
  );
  if (decided !== null) {
    await getTestDb().execute(
      sql`update people set claimed_by = ${user.id}::uuid where source_key = ${key}`,
    );
  }
}

type Correction = {
  type: string;
  key: string;
  person: string;
  status?: 'released' | 'carried' | 'withdrawn';
};

/** An admin's hold on an item of money or record. */
async function hold({ type, key, person, status }: Correction): Promise<void> {
  const target = type === 'topic_line' || key.endsWith('|*') ? null : newId();
  await getTestDb().execute(
    sql`insert into record_holds (id, target_type, target_id, person_id, issue_id, measure_id, target_key,
                                  placed_by, status, released_at, release_reason)
        values (${newId()}::uuid, ${type}, ${target}::uuid, ${civicId('people', person)}::uuid,
                ${type === 'topic_line' ? 'housing' : null}, ${type === 'member_vote' ? newId() : null}::uuid,
                ${key}, 'admin', ${status === undefined ? 'active' : 'released'},
                ${status === undefined ? null : at(0).toISOString()}::timestamptz,
                ${status === undefined ? null : 'admin'})`,
  );
}

/** An admin's correction of an item of money or record: it is withdrawn. */
async function correct({ type, key, person, status }: Correction): Promise<void> {
  const carried = status === 'carried' ? (await insertDataBundle(getTestDb(), {})).id : null;
  await getTestDb().execute(
    sql`insert into record_overrides (id, target_type, target_id, person_id, target_key, action, value,
                                      status, retired_at, retire_reason, retired_by_bundle_id)
        values (${newId()}::uuid, ${type}, ${newId()}::uuid, ${civicId('people', person)}::uuid, ${key},
                'withdraw', '{"action": "withdraw"}'::jsonb,
                ${status === undefined ? 'active' : 'retired'},
                ${status === undefined ? null : at(0).toISOString()}::timestamptz,
                ${status === undefined ? null : status === 'carried' ? 'carried_by_bundle' : 'withdrawn'},
                ${carried}::uuid)`,
  );
}

/** The holds and corrections in force, by key, with the row and the person each is of. */
async function inForce(): Promise<Record<string, unknown>[]> {
  return getTestDb().execute(
    sql`select c.of, c.target_key as key, c.target_id as row, p.source_key as person
        from (select 'hold' as of, target_key, target_id, person_id from record_holds where status = 'active'
              union all
              select 'correction', target_key, target_id, person_id from record_overrides
              where status = 'active') c
        left join people p on p.id = c.person_id order by 1, 2`,
    'objects',
  );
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

const BOTH: Edition = {
  who: [
    { key: OLD, seats: day },
    { key: NEW, seats: day },
  ],
};
const MIDDLE = 'list:alex-example-2';

describe('two people are never taken for one', () => {
  it.each<[string, Edition, Edition, Record<string, number>]>([
    [
      'two of one council from one day, whose names begin alike',
      { who: [{ key: OLD, name: 'Don Example', seats: day }] },
      {
        who: [{ key: NEW, name: 'Donna Example', seats: day }],
        pairs: [pair(OLD, NEW, BARE)],
      },
      { not_proven: 1 },
    ],
    [
      'the same two, whatever the pair says shows it',
      { who: [{ key: OLD, name: 'Don Example', seats: day }] },
      { who: [{ key: NEW, name: 'Donna Example', seats: day }], pairs: [pair(OLD, NEW)] },
      { two_people: 1 },
    ],
    [
      'a son who came some days after his father left',
      { who: [{ key: OLD, seats: { [SEAT]: '2023-01-02' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW, BARE)] },
      { not_proven: 1 },
    ],
    [
      'the same two, with something that shows it',
      { who: [{ key: OLD, seats: { [SEAT]: '2023-01-02' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW)] },
      { other_term: 1 },
    ],
    [
      'one name in one seat from one day, with nothing that shows it',
      FIRST,
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW, BARE)] },
      { not_proven: 1 },
    ],
    [
      'a name with a suffix and the same name without one',
      FIRST,
      { who: [{ key: NEW, name: 'Alex Example Jr.', seats: day }], pairs: [pair(OLD, NEW)] },
      { two_people: 1 },
    ],
    [
      'two other names',
      { who: [{ key: OLD, name: 'Mary Other', seats: {} }] },
      { who: [{ key: NEW, seats: {} }], pairs: [pair(OLD, NEW)] },
      { two_people: 1 },
    ],
    [
      'one name in two seats at one time',
      { who: [{ key: OLD, seats: { [OTHER_SEAT]: '2021-01-04' } }] },
      { who: [{ key: NEW, seats: day }], pairs: [pair(OLD, NEW)] },
      { other_seat: 1 },
    ],
  ])('%s', async (_, first, second, refused) => {
    expect(await refusalOf(first, second)).toEqual(refused);
    await expectApart();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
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

  it('but a woman may have taken another surname, where the pair says so', async () => {
    expect(
      await refusalOf(
        { who: [{ key: OLD, name: 'Mary Elm', seats: day }] },
        {
          who: [{ key: NEW, name: 'Mary Reyes', seats: day }],
          pairs: [pair(OLD, NEW, { proof: 'official_page', former_surname: 'Elm' })],
        },
      ),
    ).toEqual({});
    await expectJoined();
  });
});

describe('a pair that cannot be followed', () => {
  it.each<[string, Edition, Edition, Record<string, number>]>([
    [
      'names a key nobody ever had',
      FIRST,
      { who: SECOND.who, pairs: [pair('list:nobody', NEW)] },
      { unknown_person: 1 },
    ],
    [
      'leads to a key the edition has not',
      FIRST,
      { who: [], pairs: [pair(OLD, NEW)] },
      { unknown_person: 1 },
    ],
    [
      'is of two people the edition lists both',
      FIRST,
      { who: BOTH.who, pairs: [pair(OLD, NEW)] },
      { still_listed: 1 },
    ],
    [
      'leads to somebody on a roster only',
      FIRST,
      { who: [{ key: NEW, seats: day, rosterOnly: true }], pairs: [pair(OLD, NEW)] },
      { no_page: 1 },
    ],
    [
      'has a second answer beside it',
      FIRST,
      {
        who: [...SECOND.who, { key: MIDDLE, seats: {} }],
        pairs: [pair(OLD, NEW), pair(OLD, MIDDLE)],
      },
      { chain: 2 },
    ],
    [
      'makes a circle with another',
      FIRST,
      { who: SECOND.who, pairs: [pair(OLD, NEW), pair(NEW, OLD)] },
      { chain: 2 },
    ],
    [
      'goes on in another',
      { who: [...FIRST.who, { key: MIDDLE, seats: {} }] },
      { who: SECOND.who, pairs: [pair(OLD, MIDDLE), pair(MIDDLE, NEW)] },
      { chain: 2 },
    ],
    [
      'leads to one page with another',
      { who: [...FIRST.who, { key: MIDDLE, seats: {} }] },
      { who: SECOND.who, pairs: [pair(OLD, NEW), pair(MIDDLE, NEW)] },
      { chain: 2 },
    ],
  ])('%s', async (_, first, second, refused) => {
    expect(await refusalOf(first, second)).toEqual(refused);
    expect((await page(OLD)).to).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });

  it('comes an edition after the page went, with nothing left to compare', async () => {
    await load(0, FIRST);
    await load(1, { who: SECOND.who });
    const { result } = await load(2, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({ gone: 1 });
    await expectApart();
  });

  it.each([
    ['the page that stands goes on to a third', pair(NEW, MIDDLE), { key: MIDDLE, seats: {} }],
    ['a second record goes to the page that stands', pair(MIDDLE, NEW), { key: NEW, seats: day }],
    ['the page that went goes somewhere else', pair(OLD, MIDDLE), { key: MIDDLE, seats: {} }],
  ])('is of somebody who is joined already: %s', async (_, next, who) => {
    await load(0, { who: [...FIRST.who, { key: MIDDLE, seats: {} }] });
    await load(1, { ...SECOND, who: [...SECOND.who, { key: MIDDLE, seats: {} }] });
    await expectJoined();
    const { result } = await load(2, { who: [who], pairs: [next] });
    expect(result.stats.joined_people).toEqual({ joined: 0, separated: 0 });
    expect(result.stats.refused_rows?.person_merges).toEqual({ chain: 1 });
    expect((await page(OLD)).to).toBe(NEW);
    expect(await recorded()).toEqual({ joins: 1, splits: 0 });
  });

  it('is of a page an admin sent somewhere else', async () => {
    await load(0, { who: [...FIRST.who, { key: MIDDLE, seats: {} }] });
    await getTestDb().execute(
      sql`update people set retired_at = now(), merged_into = ${civicId('people', MIDDLE)}::uuid
          where source_key = ${OLD}`,
    );
    const { result } = await load(1, {
      ...SECOND,
      who: [...SECOND.who, { key: MIDDLE, seats: {} }],
    });
    expect(result.stats.refused_rows?.person_merges).toEqual({ chain: 1 });
    expect((await page(OLD)).to).toBe(MIDDLE);
  });

  it('leaves the edition whole when its rows are wrong', async () => {
    await load(0, FIRST);
    const { result } = await load(1, {
      who: SECOND.who,
      pairs: [
        { ...pair(OLD, NEW), source_key: 'something else' },
        pair(OLD, OLD),
        { ...pair(OLD, NEW), source_url: null },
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
      pairs: many.map((n) => pair(`list:alex-example-${n}`, `registry:alex-example-${n}`)),
    };
    const { result: held } = await load(1, next, { approved: false });
    expect(held.status).toBe('held');
    expect(held.stats.holds).toContain('joined_people');
    expect(await page(`list:alex-example-${many[0] ?? ''}`)).toEqual(expect.objectContaining(LIVE));
    const { result: approved } = await load(2, next);
    expect(approved.status).toBe('loaded');
    expect(approved.stats.joined_people?.joined).toBe(many.length);
  });
});

describe('a page somebody decided something about joins nobody', () => {
  const LINK = (key: string) => ({
    type: 'finance_link',
    key: `${key}|ZZ:FIX001|2025`,
    person: key,
  });
  const decisions: [string, (key: string) => Promise<unknown>][] = [
    ['a claim that waits', (key) => claim(key, 'pending')],
    ['a claim that was granted', (key) => claim(key, 'approved')],
    [
      'an account that has the page',
      async (key) => {
        const user = await insertUser(getTestDb());
        await getTestDb().execute(
          sql`update people set claimed_by = ${user.id}::uuid where source_key = ${key}`,
        );
      },
    ],
    ['a takedown', (key) => suppress('people', key)],
    ['a removed website', (key) => suppress('people', key, 'website')],
    ['a removed photo', (key) => suppress('people', key, 'photo_key')],
    ['a seat taken down', (key) => suppress('officeholders', officeholderKey(SEAT, key, null))],
    [
      'an admin’s correction',
      (key) =>
        getTestDb().execute(
          sql`update people set overrides = '{"name": {"role": "admin"}}'::jsonb where source_key = ${key}`,
        ),
    ],
    [
      'a request for removal nobody has decided yet',
      (key) =>
        insertRemovalRequest(getTestDb(), {
          targetType: 'person',
          targetId: civicId('people', key),
        }),
    ],
    ['a money link an admin withdrew', (key) => correct(LINK(key))],
    ['the same, since the files carry it', (key) => correct({ ...LINK(key), status: 'carried' })],
    ['a hold on a money link', (key) => hold(LINK(key))],
    [
      'a hold on a vote of theirs',
      (key) => hold({ type: 'member_vote', key: `zz:fixture-roll-1|${key}`, person: key }),
    ],
    [
      'a hold on an item whose key does not name them',
      (key) => hold({ type: 'person_document', key: 'doc:zz-fixture:1', person: key }),
    ],
  ];
  it.each(
    decisions.flatMap(([what, decide]) =>
      [OLD, NEW].map((key) => [what, key === OLD ? 'goes' : 'stays', key, decide] as const),
    ),
  )('%s, of the page that %s', async (_what, _which, key, decide) => {
    await load(0, BOTH);
    await decide(key);
    const { result } = await load(1, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({ decided: 1 });
    expect((await page(OLD)).to).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });
});

describe('two lists of one office name one holder', () => {
  const ONE_SEAT = { ...BARE, proof: 'one_seat' } as const;
  const mayor = { seats: 1, seats_known: true, body_size: null };
  type Shape = { old?: Partial<Who>; now?: Partial<Who>; office?: Edition['office']; more?: Who[] };
  const editions = ({
    old = {},
    now = {},
    office = mayor,
    more = [],
  }: Shape): [Edition, Edition] => {
    const first: Who = { key: OLD, seats: { [SEAT]: '2023-01-09' }, ...old };
    const second: Who = { key: NEW, seats: { [SEAT]: '2023-01-15' }, ...now };
    return [
      { who: [first, second, ...more], office },
      { who: [second, ...more], office, pairs: [pair(OLD, NEW, ONE_SEAT)] },
    ];
  };

  it('and are joined by the seat itself, also once the office has more seats', async () => {
    const [both, next] = editions({ now: { name: 'Alex B. Example' } });
    expect(await refusalOf(both, next)).toEqual({});
    await expectJoined();
    await load(2, { ...next, office: { seats: 5, seats_known: true } });
    await expectJoined();
  });

  it.each<[string, Shape]>([
    ['the office has two seats', { office: { seats: 2, seats_known: true } }],
    ['nobody knows how many seats it has', { office: { seats: 1, seats_known: false } }],
    ['the first day of one is missing', { old: { seats: { [SEAT]: null } } }],
    ['the first days are eight days apart', { now: { seats: { [SEAT]: '2023-01-17' } } }],
    ['one of them has left', { old: { holding: { until: '2026-12-31' } } }],
    ['the term of one is over', { old: { holding: { term_end: '2027-01-04' } } }],
    [
      'the term of one ended by law',
      {
        old: {
          holding: {
            term_ended_on: '2027-01-04',
            field_meta: {
              term_ended_on: {
                source_url: 'https://example.test/law',
                quote: 'the term ends on 4 January',
                confidence: 'high',
                checked_at: CHECKED,
              },
            },
          },
        },
      },
    ],
    [
      'the office stands for a board nobody has counted',
      {
        office: { ...mayor, placeholder: true },
        now: { seats: { [SEAT]: '2023-01-09' } },
      },
    ],
    ['the office is one seat of a board of seven', { office: { ...mayor, body_size: 7 } }],
    ['a third one is in the office', { more: [{ key: MIDDLE, seats: { [SEAT]: '2020-01-06' } }] }],
    ['they hold two offices', { old: { seats: { [OTHER_SEAT]: '2023-01-09' } } }],
    ['the names are of two people', { old: { name: 'Mary Example' } }],
    ['the first name of one is an initial', { old: { name: 'A. Example' } }],
    ['both have initials', { old: { name: 'A.B. Example' }, now: { name: 'A.B. Example' } }],
    ['one name has a suffix', { now: { name: 'Alex Example Jr.' } }],
  ])('but not where %s', async (_, shape) => {
    expect(await refusalOf(...editions(shape))).toEqual({ not_proven: 1 });
    expect((await page(OLD)).to).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });

  it.each<[string, Partial<Who>, Partial<Who>]>([
    ['a father by his son of the same name', { seats: { [SEAT]: '2023-01-15' } }, {}],
    ['a husband by his widow', { name: 'J. Example' }, { name: 'Jane Example' }],
    [
      'one who was appointed by one who was elected',
      { name: 'M. Example', seats: { [SEAT]: '2026-12-28' } },
      { name: 'Mary Example', seats: { [SEAT]: '2027-01-01' } },
    ],
  ])('nor where the office changes hands: %s', async (_, old, now) => {
    const [both, next] = editions({ old, now });
    expect(await refusalOf({ ...both, who: both.who.slice(0, 1) }, next)).toEqual({
      not_proven: 1,
    });
    expect((await page(OLD)).to).toBeNull();
  });

  it('nor where the page that stays was on file, but not in this seat', async () => {
    const [both, next] = editions({});
    const [old, now] = [both.who[0] ?? { key: OLD }, both.who[1] ?? { key: NEW }];
    const before = { ...both, who: [old, { ...now, seats: { [OTHER_SEAT]: '2023-01-15' } }] };
    expect(await refusalOf(before, next)).toEqual({ not_proven: 1 });
  });

  it('and more than a load joins on its own wait, also where their number of seats comes with it', async () => {
    const count = JOINED_PEOPLE_MAX + 1;
    const keys = Array.from({ length: count }, (_, n) => String(n + 2).padStart(3, '0'));
    const holder = (kind: string, n: string): Who => ({
      key: `${kind}:alex-example-${n}`,
      seats: { [`zz-fixture-seat-${n}`]: '2023-01-09' },
    });
    const board = { seats: count, seats_known: true };
    const lists = keys.map((n) => holder('list', n));
    const registry = keys.map((n) => holder('registry', n));
    const offices = (seats: number) => ({ offices: { count: count + 1, seats }, office: board });
    await load(0, { who: [...lists, ...registry], ...offices(5) });
    const next = {
      // As many new members of a board, so that the edition has no fewer people.
      who: [...registry, ...keys.map((n) => ({ key: `list:new-example-${n}` }))],
      ...offices(1),
      pairs: keys.map((n) =>
        pair(`list:alex-example-${n}`, `registry:alex-example-${n}`, ONE_SEAT),
      ),
    };
    const { result: held } = await load(1, next, { approved: false });
    expect(held.stats.holds).toContain('joined_people');
    const { result } = await load(2, next);
    expect(result.stats.joined_people?.joined).toBe(count);
  }, 120_000);

  it('nor where a third one was in the office until this edition', async () => {
    const [both, next] = editions({});
    const third: Who = { key: MIDDLE, seats: { [SEAT]: null } };
    expect(await refusalOf({ ...both, who: [...both.who, third] }, next)).toEqual({
      not_proven: 1,
    });
  });

  it('nor where somebody decided something about one of the pages', async () => {
    const [both, next] = editions({});
    await load(0, both);
    await claim(OLD, 'pending');
    const { result } = await load(1, next);
    expect(result.stats.refused_rows?.person_merges).toEqual({ decided: 1 });
  });
});

describe('a pair with nothing decided any more', () => {
  it('is joined: a hold was released and a correction taken back', async () => {
    await load(0, BOTH);
    const link = { type: 'finance_link', key: `${OLD}|ZZ:FIX001|2025`, person: OLD };
    await hold({ ...link, status: 'released' });
    await correct({ ...link, status: 'withdrawn' });
    await load(1, SECOND);
    await expectJoined();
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
      await refusalOf({ who: [{ key: OLD }] }, { who: [{ key: NEW }], pairs: [pair(OLD, NEW)] }),
    ).toEqual({});
    await expectJoined();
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

    const { result } = await load(3, { who: SECOND.who, pairs: [pair(OLD, NEW)] });
    expect(result.stats.refused_rows?.person_merges).toEqual({ taken_back: 1 });
    expect((await page(OLD)).to).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 1 });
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
    // The same pair comes again, and they stay two with a follower each.
    const { result: again } = await load(3, SECOND);
    expect(again.stats.refused_rows?.person_merges).toEqual({ taken_back: 1 });
    expect((await page(OLD)).to).toBeNull();
    expect(await followersOf(OLD)).toEqual([user.id]);
    expect(await followersOf(NEW)).toEqual([]);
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

  it('may come again after its edition was undone, and be parted again', async () => {
    const db = getTestDb();
    await load(0, BOTH);
    const [first, between] = [await insertUser(db), await insertUser(db)];
    await follow(first.id, OLD);
    const { bundleId } = await load(1, SECOND);
    await revertBundle(db, bundleId, at(2));
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
    const { result } = await load(3, SECOND);
    expect(result.stats.joined_people).toEqual({ joined: 1, separated: 0 });
    await follow(between.id, NEW);
    await takeBack(4);
    expect(await followersOf(OLD)).toEqual([first.id]);
    expect(await followersOf(NEW)).toEqual([between.id]);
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
  it('takes what is said of the first page along, and gives back exactly that', async () => {
    await load(0, { ...BOTH, ...both(father(''), son) });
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
    await load(0, { ...BOTH, ...both(father(''), son) });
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
    await load(0, BOTH);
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
    await load(0, { ...BOTH, ...both(father(''), son) });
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
});

describe('an edition whose pair was parted before it is undone', () => {
  const says = {
    facts: [fact(OLD, 'Farmer'), fact(NEW, 'Teacher')],
    links: [link(OLD, 'farmer'), link(NEW, 'teacher')],
    terms: [term(OLD, '1991'), term(NEW, '2015')],
  };
  const FATHERS = ['1991', 'Farmer', 'https://farmer.example.test/'];
  const SONS = ['2015', 'Teacher', 'https://teacher.example.test/'];
  type Ways = [string, (first: string) => Promise<unknown>];
  const ways: Ways[] = [
    [
      'by an admin',
      async (first) => {
        await takeBack(2);
        await revertBundle(getTestDb(), first, at(3));
      },
    ],
    [
      'by a later edition, which is undone with it',
      async (first) => {
        const { bundleId } = await load(2, { ...BOTH, ...says });
        await revertTogether(getTestDb(), [first, bundleId], at(3));
      },
    ],
  ];

  it.each(ways)('gives everybody their seat and their page back: %s', async (_, part) => {
    await load(0, { ...BOTH, ...says });
    const { bundleId } = await load(1, { ...SECOND, ...says });
    await expectJoined();
    await part(bundleId);
    await expectApart(false);
    expect(await holders()).toEqual([OLD, NEW]);
    expect(await saidOf(OLD)).toEqual(FATHERS);
    expect(await saidOf(NEW)).toEqual(SONS);
    const { result } = await load(4, { ...BOTH, ...says });
    expect(result.status).toBe('loaded');
    expect(await holders()).toEqual([OLD, NEW]);
  });

  it.each(ways)(
    'leaves the holder a page where only the first was on file: %s',
    async (_, part) => {
      await load(0, FIRST);
      const { bundleId } = await load(1, SECOND);
      await part(bundleId);
      expect(await page(OLD)).toMatchObject(LIVE);
      expect(await page(NEW)).toMatchObject({ to: null, retired: true });
      expect(await holders()).toEqual([OLD]);
    },
  );

  it('gives both their seats where the edition that parted them stands', async () => {
    await load(0, BOTH);
    const { bundleId } = await load(1, SECOND);
    await load(2, BOTH);
    await revertBundle(getTestDb(), bundleId, at(3));
    await expectApart(false);
    expect(await holders()).toEqual([OLD, NEW]);
  });

  it('gives back a past term that a later edition had dropped, when that one alone is undone', async () => {
    // Many others stay, or the edition is refused for what it lacks.
    const others = Array.from({ length: 40 }, (_, n) => term(NEW, String(1950 + n)));
    await load(0, { ...BOTH, terms: [term(OLD, '1991'), ...others] });
    await load(1, { ...SECOND, terms: [term(OLD, '1991'), ...others] });
    const { result, bundleId } = await load(2, { ...SECOND, terms: others });
    expect(result.status).toBe('loaded');
    expect(await saidOf(NEW)).not.toContain('1991');
    await takeBack(3);
    await revertBundle(getTestDb(), bundleId, at(4));
    expect(await saidOf(OLD)).toEqual(['1991']);
    expect(await saidOf(NEW)).not.toContain('1991');
  });

  it('leaves the seat with the third page an admin has sent both to', async () => {
    const third: Who = { key: MIDDLE, seats: {} };
    await load(0, { who: [...FIRST.who, third] });
    const { bundleId } = await load(1, { ...SECOND, who: [...SECOND.who, third] });
    const [merged, stands] = [civicId('people', NEW), civicId('people', MIDDLE)];
    const db = getTestDb();
    await db.execute(
      sql`update people set merged_into = ${stands}::uuid, retired_at = now() where id = ${merged}::uuid`,
    );
    await db.execute(
      sql`update officeholders set person_id = ${stands}::uuid where person_id = ${merged}::uuid`,
    );
    await revertBundle(db, bundleId, at(3));
    expect(await page(OLD)).toMatchObject({ to: NEW, retired: true });
    expect(await holders()).toEqual([MIDDLE]);
  });
});

describe('an edition that parted two people is undone', () => {
  const parted = async () => {
    const db = getTestDb();
    await load(0, BOTH);
    const [mine, both] = [await insertUser(db), await insertUser(db)];
    await follow(mine.id, OLD);
    await follow(both.id, OLD);
    await follow(both.id, NEW);
    const tagged = await post(mine.id);
    await tag(tagged, OLD);
    const first = await load(1, SECOND);
    const second = await load(2, { ...BOTH, terms: [term(OLD, '1991')] });
    expect(await recorded()).toEqual({ joins: 0, splits: 1 });
    await expectApart(false);
    return { first, second, mine: mine.id, both: both.id, tagged };
  };

  it('and the join stands again, with the forward and the followers', async () => {
    const { first, second, mine, both, tagged } = await parted();
    const between = await insertUser(getTestDb());
    await follow(between.id, OLD);
    await revertBundle(getTestDb(), second.bundleId, at(3));
    await expectJoined();
    expect(await recorded()).toEqual({ joins: 1, splits: 0 });
    expect(await holders()).toEqual([NEW]);
    expect(await followersOf(OLD)).toEqual([]);
    expect(await followersOf(NEW)).toEqual([mine, both, between.id].sort());
    expect(await tagsOf(NEW)).toEqual([tagged]);
    const again = await load(4, SECOND);
    expect(again.result.stats.refused_rows?.person_merges).toEqual({});
    await expectJoined();
    // It is the join of the first edition, and goes with it.
    await revertTogether(getTestDb(), [first.bundleId, again.bundleId], at(5));
    await expectApart(false);
    expect(await holders()).toEqual([OLD, NEW]);
    expect(await followersOf(OLD)).toEqual([mine, both, between.id].sort());
    expect(await followersOf(NEW)).toEqual([both]);
  });

  it('but not a parting by an admin', async () => {
    await load(0, BOTH);
    await load(1, SECOND);
    await takeBack(2);
    const { bundleId } = await load(3, BOTH);
    await revertBundle(getTestDb(), bundleId, at(4));
    expect(await recorded()).toEqual({ joins: 0, splits: 1 });
    const { result } = await load(5, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({ taken_back: 1 });
  });

  it('and stands again whatever was decided about the page while they were one', async () => {
    await load(0, BOTH);
    await load(1, SECOND);
    await claim(NEW, 'approved', at(2), at(2));
    await getTestDb().execute(
      sql`update people set overrides = jsonb_build_object('website', jsonb_build_object(
            'value', 'https://alex.example.test', 'role', 'owner', 'at', ${at(2).toISOString()}::text))
          where source_key = ${NEW}`,
    );
    const { bundleId } = await load(3, BOTH);
    await expectApart(false);
    await revertBundle(getTestDb(), bundleId, at(4));
    await expectJoined();
  });

  it.each<[string, () => Promise<unknown>]>([
    ['claimed the first page', () => claim(OLD, 'pending', at(3))],
    ['got the page they had asked for before', () => claim(NEW, 'approved', at(1), at(3))],
    [
      'took one page down',
      async () => {
        await suppress('people', NEW);
        await getTestDb().execute(
          sql`update suppressions set created_at = ${at(3).toISOString()}::timestamptz`,
        );
      },
    ],
    [
      'corrected the first page',
      () =>
        getTestDb().execute(
          sql`update people set overrides = '{"name": {"role": "admin"}}'::jsonb where source_key = ${OLD}`,
        ),
    ],
    [
      'stood in one contest with the other',
      async () => {
        await run(OLD, OTHER_SEAT, 'democratic');
        await run(NEW, OTHER_SEAT, 'republican');
      },
    ],
  ])('nor where somebody has since %s', async (_, since) => {
    const { second } = await parted();
    await since();
    await revertBundle(getTestDb(), second.bundleId, at(4));
    expect((await page(OLD)).to).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });
});

describe('an admin says that a parted pair is one person after all', () => {
  const allow = async (minute: number) => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const answer = await getTestDb().transaction((tx) =>
      allowPersonPair(tx, {
        personIds: [civicId('people', NEW), civicId('people', OLD)],
        adminId: admin.id,
        now: at(minute),
      }),
    );
    return { admin: admin.id, answer };
  };
  const lines = () =>
    getTestDb().execute(
      sql`select admin_id, target from admin_actions where action = 'person.pair_allowed'`,
      'objects',
    );
  const people = { fromPersonId: civicId('people', OLD), toPersonId: civicId('people', NEW) };

  it('and the page that had gone forwards again at once', async () => {
    await load(0, BOTH);
    const user = await insertUser(getTestDb());
    await follow(user.id, OLD);
    await load(1, SECOND);
    await takeBack(2);
    await expectApart();
    const { admin, answer } = await allow(3);
    expect(answer).toEqual({ ...people, joined: true });
    await expectJoined();
    expect(await followersOf(NEW)).toEqual([user.id]);
    expect(await recorded()).toEqual({ joins: 1, splits: 0 });
    expect(await lines()).toEqual([
      {
        admin_id: admin,
        target: {
          type: 'person',
          id: people.fromPersonId,
          other_id: people.toPersonId,
          joined: true,
        },
      },
    ]);
    const { result } = await load(4, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({});
    await expectJoined();
  });

  /** The two after an admin took the join back, with a filing and a follower at the first page. */
  const takenBack = async () => {
    await load(0, BOTH);
    const user = await insertUser(getTestDb());
    await follow(user.id, OLD);
    const filing = await run(OLD, OTHER_SEAT);
    const { bundleId } = await load(1, SECOND);
    await takeBack(2);
    await expectApart(false);
    expect(await runnerOf(filing)).toBe(OLD);
    return { bundleId, filing, follower: user.id };
  };

  it('and is one again at once where an admin had parted the two, also with a filing at the first page', async () => {
    const { filing, follower } = await takenBack();
    // What an admin's parting holds counts from the parting, and is no decision after it.
    for (const key of [OLD, NEW]) {
      await hold({ type: 'claim', key: `${key}|*`, person: key });
    }
    await getTestDb().execute(
      sql`update record_holds set placed_by = 'split', created_at = ${at(2).toISOString()}::timestamptz`,
    );
    expect((await allow(3)).answer).toEqual({ ...people, joined: true });
    await expectJoined();
    expect(await runnerOf(filing)).toBe(NEW);
    expect(await followersOf(NEW)).toEqual([follower]);
    expect(await followersOf(OLD)).toEqual([]);

    const { result } = await load(4, SECOND);
    expect(result.stats.refused_rows?.person_merges).toEqual({});
    await expectJoined();
    expect(await runnerOf(filing)).toBe(NEW);
    expect(await recorded()).toEqual({ joins: 1, splits: 0 });
  });

  it('and gives everything back when the edition of the join is undone after that', async () => {
    const { bundleId, filing, follower } = await takenBack();
    expect((await allow(3)).answer?.joined).toBe(true);
    await revertBundle(getTestDb(), bundleId, at(4));
    await expectApart(false);
    expect(await holders()).toContain(OLD);
    expect(await runnerOf(filing)).toBe(OLD);
    expect(await followersOf(OLD)).toEqual([follower]);
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });

  it('but stays two where one page was taken down since the admin parted them', async () => {
    const { filing } = await takenBack();
    await suppress('people', NEW, 'website');
    await getTestDb().execute(
      sql`update suppressions set created_at = ${at(3).toISOString()}::timestamptz`,
    );
    expect((await allow(4)).answer).toEqual({ ...people, joined: false });
    await expectApart(false);
    expect(await runnerOf(filing)).toBe(OLD);
  });

  it('and the next edition with the pair joins two that both stand', async () => {
    await load(0, BOTH);
    await load(1, SECOND);
    await load(2, BOTH);
    expect((await allow(3)).answer).toEqual({ ...people, joined: false });
    await expectApart(false);
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
    const { result } = await load(4, SECOND);
    expect(result.stats.joined_people).toEqual({ joined: 1, separated: 0 });
    await expectJoined();
  });

  it('and nothing happens to two who were never parted, or whom an admin split by hand', async () => {
    await load(0, BOTH);
    expect((await allow(1)).answer).toBeNull();
    await getTestDb().execute(
      sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved)
          values (${newId()}::uuid, 'split', ${people.toPersonId}::uuid, ${people.fromPersonId}::uuid,
                  '{"candidacy_ids": ["x"]}'::jsonb)`,
    );
    expect((await allow(2)).answer).toBeNull();
    expect(await recorded()).toEqual({ joins: 0, splits: 1 });
    expect(await lines()).toEqual([]);
  });
});

describe('what comes to the page that goes while the edition is loaded', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('goes on to the page that stands, and back when they are parted', async () => {
    const db = getTestDb();
    await load(0, BOTH);
    const [early, late, both] = [await insertUser(db), await insertUser(db), await insertUser(db)];
    await follow(early.id, OLD);
    await follow(both.id, NEW);
    const tagged = await post(late.id);
    const written: Promise<unknown>[] = [];
    const transaction = db.transaction.bind(db);
    const during = async () => {
      await follow(late.id, OLD);
      await follow(both.id, OLD);
      await tag(tagged, OLD);
      return insertRemovalRequest(db, { targetType: 'person', targetId: civicId('people', OLD) });
    };
    const log = {
      info: (event: string, fields?: Record<string, unknown>) => {
        if (event === 'bundle.load_progress' && fields?.step === 'merge_committed') {
          written.push(during());
          // What the load writes last waits for it, however slow the machine is.
          vi.spyOn(db, 'transaction').mockImplementation(async (...args) => {
            await Promise.all(written);
            return transaction(...args);
          });
        }
      },
      warn: () => undefined,
      error: () => undefined,
    };
    await load(1, SECOND, { log: log as unknown as NonNullable<LoadFixtureOptions['log']> });
    expect(written).toHaveLength(1);
    await expectJoined();
    expect(await followersOf(OLD)).toEqual([]);
    expect(await followersOf(NEW)).toEqual([early.id, late.id, both.id].sort());
    expect(await tagsOf(NEW)).toEqual([tagged]);
    expect(
      await one(sql`select target_id as id from removal_requests where target_type = 'person'`),
    ).toEqual({ id: civicId('people', NEW) });
    // One that was made for the page that stands stays there.
    await insertRemovalRequest(db, { targetType: 'person', targetId: civicId('people', NEW) });
    await takeBack(2);
    expect(await followersOf(OLD)).toEqual([early.id, late.id, both.id].sort());
    expect(await followersOf(NEW)).toEqual([both.id]);
    expect(await tagsOf(OLD)).toEqual([tagged]);
    expect(
      await db.execute(
        sql`select target_id as id from removal_requests where target_type = 'person' order by id`,
        'objects',
      ),
    ).toEqual([{ id: civicId('people', OLD) }, { id: civicId('people', NEW) }]);
  });

  it('holds no page of a pair that is refused', async () => {
    await load(0, BOTH);
    const free = { ...SECOND, pairs: [pair(OLD, NEW, BARE)] };
    const { result } = await getTestDb().transaction(async (tx) => {
      await tx.execute(
        sql`select id from people where source_key in (${OLD}, ${NEW}) for key share`,
      );
      return load(1, free);
    });
    expect(result.stats.refused_rows?.person_merges).toEqual({ not_proven: 1 });
  });

  it('goes on with the next load where it came later still', async () => {
    await load(0, BOTH);
    await load(1, SECOND);
    const user = await insertUser(getTestDb());
    await follow(user.id, OLD);
    await load(2, { who: SECOND.who });
    expect(await followersOf(NEW)).toEqual([user.id]);
    expect(await followersOf(OLD)).toEqual([]);
  });
});

describe('what was taken down while two were one stays down for both', () => {
  const WITH_SITES: Edition = {
    who: [
      { key: OLD, seats: day, website: 'https://one.example.test' },
      { key: NEW, seats: day, website: 'https://two.example.test' },
    ],
  };
  const undone: [string, () => Promise<unknown>][] = [
    ['by an admin', () => takeBack(3)],
    ['by an edition that lists both', () => load(3, WITH_SITES)],
    [
      'with the edition that joined them',
      async () => {
        const { id } = await one<{ id: string }>(
          sql`select bundle_id as id from person_merges where kind = 'merge'`,
        );
        await revertBundle(getTestDb(), id, at(3));
      },
    ],
  ];
  const lines = () =>
    getTestDb().execute(
      sql`select admin_id, target from admin_actions where action = 'person.parted_kept_down'`,
      'objects',
    );
  const line = {
    admin_id: '00000000-0000-0000-0000-000000000000',
    target: {
      type: 'person',
      id: civicId('people', OLD),
      other_id: civicId('people', NEW),
    },
  };
  const join = async (): Promise<void> => {
    await load(0, WITH_SITES);
    await run(OLD, OTHER_SEAT);
    await load(1, { ...SECOND, who: WITH_SITES.who.slice(1) });
    await expectJoined();
  };
  const sites = async () =>
    getTestDb().execute(
      sql`select source_key as key, website, overrides ? 'website' as marked from people
          where source_key in (${OLD}, ${NEW}) order by 1`,
      'objects',
    );

  it.each(undone)('the page: parted %s', async (_, part) => {
    const db = getTestDb();
    await join();
    const { id: requestId } = await insertRemovalRequest(db, {
      targetType: 'person',
      targetId: civicId('people', NEW),
    });
    await suppress('people', NEW, '*', requestId);
    await db.transaction((tx) => takeDown(tx, { table: 'people', keys: [NEW], now: at(2) }));
    await part();
    expect(await page(OLD)).toMatchObject({ to: null, retired: true });
    expect(await page(NEW)).toMatchObject({ to: null, retired: true });
    expect(await lines()).toEqual([line]);
    // The next edition brings neither back, and lifting the request brings back both.
    await load(4, WITH_SITES);
    expect(await page(OLD)).toMatchObject({ retired: true });
    await db.transaction((tx) => liftTakedown(tx, { requestId }));
    await load(5, WITH_SITES);
    await expectApart(false);
  });

  it.each(undone)('a part of it: parted %s', async (_, part) => {
    await join();
    await suppress('people', NEW, 'website');
    await getTestDb().execute(
      sql`update people set website = null, overrides = '{"website": {"suppressed": true}}'::jsonb
          where source_key = ${NEW}`,
    );
    await part();
    expect((await page(OLD)).retired).toBe(false);
    const removed = [
      { key: OLD, website: null, marked: true },
      { key: NEW, website: null, marked: true },
    ];
    expect(await sites()).toEqual(removed);
    expect(await lines()).toEqual([line]);
    await load(4, WITH_SITES);
    expect(await sites()).toEqual(removed);
  });

  it.each(undone)('a seat: parted %s', async (_, part) => {
    await join();
    await suppress('officeholders', officeholderKey(SEAT, NEW, null));
    await load(2, { ...SECOND, who: WITH_SITES.who.slice(1) });
    await part();
    await load(4, WITH_SITES);
    expect(
      await getTestDb().execute(
        sql`select p.source_key from officeholders h join people p on p.id = h.person_id
            join offices o on o.id = h.office_id where o.source_key = ${SEAT}`,
        'objects',
      ),
    ).toEqual([]);
    expect(await lines()).toEqual([line]);
  });

  it.each(undone)('a seat, whatever first day each record knows: parted %s', async (_, part) => {
    const from = (since: string | null): Edition => ({
      who: [
        { key: OLD, seats: { [SEAT]: since }, website: 'https://one.example.test' },
        WITH_SITES.who[1] ?? SECOND.who[0] ?? { key: NEW },
      ],
    });
    await load(0, from(null));
    await run(OLD, OTHER_SEAT);
    await load(1, { ...SECOND, who: WITH_SITES.who.slice(1) });
    await expectJoined();
    await suppress('officeholders', officeholderKey(SEAT, NEW, '2023-01-09'));
    await getTestDb().transaction((tx) =>
      takeDown(tx, { table: 'officeholders', keys: [], now: at(2) }),
    );
    await part();
    for (const [minute, since] of [
      [4, null],
      [5, '2023-01-09'],
      [6, '2023-02-01'],
    ] as const) {
      await load(minute, from(since));
      expect(await holders()).not.toContain(OLD);
    }
  });

  it.each(undone)('a correction of money or record: parted %s', async (_, part) => {
    await join();
    const link = (key: string) => `${key}|ZZ:FIX001|2025`;
    const vote = (key: string) => `zz:fixture-roll-1|${key}`;
    await correct({ type: 'finance_link', key: link(NEW), person: NEW });
    await correct({
      type: 'person_quote',
      key: `${NEW}|housing|0123456789abcdef`,
      person: NEW,
      status: 'withdrawn',
    });
    await hold({ type: 'finance_link', key: link(OLD), person: NEW });
    await hold({ type: 'claim', key: `${NEW}|*`, person: NEW });
    await hold({ type: 'member_vote', key: vote(NEW), person: NEW });
    const before = await inForce();
    const rollCall = before.find((row) => row.key === vote(NEW))?.row;
    await part();
    const rows = await inForce();
    expect(rows.map(({ of, key }) => [of, key])).toEqual([
      ['correction', link(OLD)],
      ['correction', link(NEW)],
      ['hold', `${OLD}|*`],
      ['hold', link(OLD)],
      ['hold', `${NEW}|*`],
      ['hold', link(NEW)],
      ['hold', vote(OLD)],
      ['hold', vote(NEW)],
    ]);
    expect(rows.find(({ of, key }) => of === 'correction' && key === link(OLD))).toMatchObject({
      row: civicId('finance_filer_links', link(OLD)),
      person: OLD,
    });
    expect(rows.find(({ key }) => key === vote(OLD))).toMatchObject({ row: rollCall, person: OLD });
    expect(rows.find(({ key }) => key === `${OLD}|*`)).toMatchObject({ row: null, person: OLD });
    expect(await lines()).toEqual([line]);
  });

  it.each(undone)(
    'a photo two requests are about, while one of them stands: parted %s',
    async (_, part) => {
      const db = getTestDb();
      await join();
      const [first, second] = [
        await insertRemovalRequest(db, { targetType: 'person', targetId: civicId('people', NEW) }),
        await insertRemovalRequest(db, { targetType: 'person', targetId: civicId('people', NEW) }),
      ];
      await suppress('people', NEW, 'photo_key', first.id);
      await part();
      const of = () =>
        db.execute(
          sql`select target_key as key, request_id as id from suppressions where field = 'photo_key' order by 1`,
          'objects',
        );
      expect(await of()).toEqual([
        { key: OLD, id: first.id },
        { key: NEW, id: first.id },
      ]);
      const kept = { table: 'people', key: NEW, field: 'photo_key', reason: 'photo_removal' };
      await db.transaction((tx) =>
        liftTakedown(tx, { requestId: first.id, kept: [{ ...kept, requestId: second.id }] }),
      );
      expect(await of()).toEqual([
        { key: OLD, id: second.id },
        { key: NEW, id: second.id },
      ]);
      await db.transaction((tx) => liftTakedown(tx, { requestId: second.id }));
      expect(await of()).toEqual([]);
    },
  );

  it('and nothing is written where nothing was taken down', async () => {
    await join();
    await takeBack(3);
    expect(await lines()).toEqual([]);
  });
});

describe('what shows two records to be one person', () => {
  const QUOTE = 'Fixture register: <b>Alex Example</b>, id 77';
  const shown = { proof: 'official_page', source_url: 'https://example.test/alex', quote: QUOTE };
  const EDITION: Edition = {
    who: SECOND.who,
    pairs: [
      pair(OLD, NEW, {
        proof: 'official_page',
        source_url: 'https://example.test/alex',
        quote: QUOTE,
      }),
    ],
  };
  /** The one record there is: what it keeps of the pair, for a join and for a parted one. */
  const kept = (): Promise<{ kind: string; join: unknown; parted: unknown }> =>
    one(
      sql`select kind, moved -> 'shown' as join, moved -> 'join' -> 'shown' as parted from person_merges`,
    );
  const allow = async (minute: number): Promise<boolean | undefined> => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const answer = await getTestDb().transaction((tx) =>
      allowPersonPair(tx, {
        personIds: [civicId('people', OLD), civicId('people', NEW)],
        adminId: admin.id,
        now: at(minute),
      }),
    );
    return answer?.joined;
  };

  it('is on the record of the join, on that of a parting, and on that of the join after it', async () => {
    await load(0, FIRST);
    await load(1, EDITION);
    expect(await kept()).toEqual({ kind: 'merge', join: shown, parted: null });
    await takeBack(2);
    expect(await kept()).toEqual({ kind: 'split', join: null, parted: shown });
    expect(await allow(3)).toBe(true);
    expect(await kept()).toEqual({ kind: 'merge', join: shown, parted: null });
    await takeBack(4);
    expect(await kept()).toEqual({ kind: 'split', join: null, parted: shown });
  });

  it('comes back with the join when the edition that parted the two is undone', async () => {
    await load(0, FIRST);
    await load(1, EDITION);
    const { bundleId } = await load(2, BOTH);
    expect(await kept()).toEqual({ kind: 'split', join: null, parted: shown });
    await revertBundle(getTestDb(), bundleId, at(3));
    expect(await kept()).toEqual({ kind: 'merge', join: shown, parted: null });
  });

  it('is the seat alone where the pair has no source', async () => {
    const seated = { office: { seats: 1, seats_known: true, body_size: 1, placeholder: false } };
    await load(0, { ...BOTH, ...seated });
    await load(1, {
      ...seated,
      who: SECOND.who,
      pairs: [pair(OLD, NEW, { ...BARE, proof: 'one_seat' })],
    });
    expect((await kept()).join).toEqual({ proof: 'one_seat', source_url: null, quote: null });
  });

  it('is missing from the record of an earlier release, which is parted and joined all the same', async () => {
    await load(0, FIRST);
    await load(1, EDITION);
    await getTestDb().execute(sql`update person_merges set moved = moved - 'shown'`);
    await takeBack(2);
    expect(await kept()).toEqual({ kind: 'split', join: null, parted: null });
    expect(
      await one(sql`select jsonb_exists(moved -> 'join', 'shown') as listed from person_merges`),
    ).toEqual({ listed: false });
    expect(await allow(3)).toBe(true);
    expect(await kept()).toEqual({ kind: 'merge', join: null, parted: null });
    await expectJoined();
  });

  it('never reaches a line of the log, the figures of an edition or the list of actions', async () => {
    const lines: unknown[] = [];
    const write = (...line: unknown[]): void => void lines.push(line);
    const log = {
      debug: write,
      info: write,
      warn: write,
      error: write,
      child: () => log,
    } as Logger;
    await load(0, FIRST, { log });
    await load(1, EDITION, { log });
    await suppress('people', NEW, 'website');
    await takeBack(2);
    await allow(3);
    await load(4, EDITION, { log });
    expect(lines.length).toBeGreaterThan(0);
    const elsewhere = await getTestDb().execute(
      sql`select to_jsonb(b) as row from data_bundles b
          union all select to_jsonb(c) from bundle_changes c
          union all select to_jsonb(a) from admin_actions a`,
      'objects',
    );
    expect(elsewhere.length).toBeGreaterThan(0);
    const written = JSON.stringify([lines, elsewhere]);
    expect(written).not.toContain('Fixture register');
    expect(written).not.toContain('example.test/alex');
  });

  it.each<[string, Partial<BPersonMerge>]>([
    ['an address without https', { source_url: 'http://example.test/alex' }],
    ['an address that is code', { source_url: 'javascript:alert(1)' }],
    ['more words than a quote may have', { quote: 'x'.repeat(2001) }],
  ])('is not taken from a pair with %s, which joins nobody', async (_, over) => {
    await load(0, FIRST);
    const { result } = await load(1, { who: SECOND.who, pairs: [pair(OLD, NEW, over)] });
    const [said] = Object.values(over);
    expect(JSON.stringify(result)).not.toContain(said);
    await expectApart();
    expect(await recorded()).toEqual({ joins: 0, splits: 0 });
  });
});

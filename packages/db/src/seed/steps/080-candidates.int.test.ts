import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createEnqueue } from '../../queue/enqueue.ts';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  insertCandidacy,
  insertPerson,
  resetStorage,
} from '../../testing/index.ts';
import { restorePowersAfterEach } from '../../testing/keep-powers.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { SEED_STEPS, runSeed } from '../index.ts';
import type { SeedStep } from '../index.ts';
import { step } from './080-candidates.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

// TEST-seed-candidates: both forms of step 080 on the committed sample. The harness empties the
// database before every case, so each case seeds what it reads: the claim form on the sample's
// candidacy (or, when the sample holds none, on one factory candidacy of test set-up), and the
// no-candidacy form on the same database after its candidacies are removed. Every expectation is
// recomputed here, never read back from the step's own helpers.

const NOW = new Date('2027-03-05T12:00:30.000Z');
const ANCHOR = new Date('2027-03-05T12:00:00.000Z');
const SEED_TIMEOUT_MS = 600_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const BEFORE_080: readonly SeedStep[] = SEED_STEPS.filter((s) => s.name < '080');
const FROM_030: readonly SeedStep[] = SEED_STEPS.filter((s) => s.name >= '030');
const RERUN_030_TO_080: readonly SeedStep[] = SEED_STEPS.filter(
  (s) => s.name >= '030' && s.name <= '080-candidates',
);

const LINKS = {
  website: 'https://example.test/seed-candidate',
  donate_url: 'https://example.test/seed-candidate/donate',
  volunteer_url: 'https://example.test/seed-candidate/volunteer',
} as const;
const LINK_COLUMNS = ['website', 'donate_url', 'volunteer_url'] as const;
const OFFERERS = [10, 12, 13, 14, 15] as const;
const STEP_TYPES = ['new_filing', 'claim_prompt', 'claim_decision', 'help_offer'] as const;
// The types of T-notifications that exist by this milestone.
const NOTIFICATION_TYPES = [
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'help_offer',
  'new_filing',
  'public_declaration',
  'claim_prompt',
  'deadline_reminder',
  'deadline_changed',
  'claim_decision',
  'report_outcome',
  'account_notice',
  'admin_alert',
] as const;
const USER_01_TYPES = [
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'new_filing',
  'public_declaration',
  'claim_prompt',
  'deadline_reminder',
  'deadline_changed',
  'account_notice',
] as const;
const NO_CANDIDACY_ERROR =
  'seed 080: the sample bundle holds no candidacy in the four sample counties';

function user(n: number | 'admin'): string {
  return SEED_USER_IDS[(n === 'admin' ? 'admin' : String(n).padStart(2, '0')) as SeedUserKey];
}

const SEED_IDS = sql`${sql.param(Object.values(SEED_USER_IDS))}::uuid[]`;

function minus(anchor: Date, ms: number): Date {
  return new Date(anchor.getTime() - ms);
}

async function rows<T extends Record<string, unknown>>(query: SQL): Promise<T[]> {
  return getTestDb().execute<T>(query, 'objects');
}

async function one<T extends Record<string, unknown>>(query: SQL): Promise<T> {
  const [row] = await rows<T>(query);
  if (row === undefined) {
    throw new Error('the query returned no row');
  }
  return row;
}

/** A timestamp column as read raw (Postgres text), as a Date; null stays null. */
function when(value: unknown): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value;
  }
  if (typeof value !== 'string') {
    throw new Error('a timestamp column came back as neither text nor a date');
  }
  return new Date(value);
}

function silent(): Logger {
  return createLogger({ service: 'api', level: 'error', sink: () => undefined });
}

async function seed(steps: readonly SeedStep[], now: Date, log: Logger = silent()): Promise<void> {
  await runSeed(getTestDb(), {
    appEnv: 'local',
    allowStaging: false,
    now,
    media: await getTestBucket('media'),
    enqueue: createEnqueue(await createTestBoss()),
    log,
    steps,
  });
}

async function anyCandidacy(): Promise<boolean> {
  const row = await one<{ any: boolean }>(sql`select exists (select 1 from candidacies) as any`);
  return row.any;
}

/**
 * Test set-up for a sample with no candidacy: one filed person and candidacy on the newest
 * election of the first Durham County office, by slug, that has an election.
 */
async function insertFixtureCandidacy(): Promise<void> {
  const db = getTestDb();
  const [office] = await rows<{ id: string }>(
    sql`select o.id::text as id
        from offices o
        join districts d on d.id = o.district_id
        join districts cty on cty.level = 'county' and cty.name = 'Durham County'
        join jurisdictions cj on cj.id = cty.jurisdiction_id and cj.state = 'NC'
        where st_covers(cty.geom, d.label_point)
          and exists (select 1 from elections e where e.office_id = o.id)
        order by o.slug
        limit 1`,
  );
  if (office === undefined) {
    throw new Error('the sample has no Durham County office with an election');
  }
  const election = await one<{ id: string }>(
    sql`select id::text as id from elections where office_id = ${office.id}::uuid
        order by election_date desc, id limit 1`,
  );
  const person = await insertPerson(db, {
    origin: { created_by: 'filing', key: 'fixture:080:1', datasets: [] },
  });
  await insertCandidacy(db, {
    personId: person.id,
    electionId: election.id,
    filingKey: 'fixture:080:1',
    status: 'filed',
  });
}

/** Steps 000 to 070, a factory candidacy when the sample holds none, then step 080 alone. */
async function claimForm(now: Date = NOW): Promise<void> {
  await seed(BEFORE_080, now);
  if (!(await anyCandidacy())) {
    await insertFixtureCandidacy();
  }
  await seed([step], now);
}

/** The state the no-list path leaves: the claim form first, then every candidacy removed. */
async function removeCandidacies(): Promise<void> {
  const db = getTestDb();
  await db.execute(sql`update declarations set candidacy_id = null where candidacy_id is not null`);
  await db.execute(sql`delete from campaign_links where candidacy_id is not null`);
  await db.execute(sql`delete from candidacies`);
}

const NO_CANDIDACY_NOW = new Date(NOW.getTime() + HOUR_MS);
const NO_CANDIDACY_ANCHOR = new Date(ANCHOR.getTime() + HOUR_MS);

/** The no-candidacy form: steps 030 to 090 at an anchor one hour after the claim form's. */
async function noCandidacyForm(log: Logger = silent()): Promise<void> {
  await claimForm();
  await removeCandidacies();
  await seed(FROM_030, NO_CANDIDACY_NOW, log);
}

type Claimed = { id: string; overrides: Record<string, Record<string, unknown>> } & Record<
  (typeof LINK_COLUMNS)[number],
  string | null
>;

async function claimedPeople(): Promise<Claimed[]> {
  return rows<Claimed>(
    sql`select id::text as id, website, donate_url, volunteer_url, overrides
        from people where claimed_by is not null`,
  );
}

async function ownerEntryPeople(): Promise<string[]> {
  const found = await rows<{ id: string }>(
    sql`select id::text as id from people p
        where exists (select 1 from jsonb_each(p.overrides) e where e.value ->> 'role' = 'owner')
        order by id`,
  );
  return found.map((row) => row.id);
}

async function claimedCandidacy(): Promise<{ id: string; person_id: string; office_id: string }> {
  return one(
    sql`select c.id::text as id, c.person_id::text as person_id, e.office_id::text as office_id
        from declarations d
        join candidacies c on c.id = d.candidacy_id
        join elections e on e.id = c.election_id
        where d.user_id = ${user(9)}::uuid and d.ended_at is null`,
  );
}

function ownerEntry(value: string, anchor: Date): Record<string, unknown> {
  return {
    value,
    suppressed: false,
    by: user(9),
    role: 'owner',
    at: minus(anchor, 2 * DAY_MS).toISOString(),
  };
}

type Offer = {
  user_id: string;
  candidate_user_id: string;
  created_at: Date;
  notified_at: Date | null;
  withdrawn_at: Date | null;
};

async function seedOffers(): Promise<Offer[]> {
  const found = await rows<Offer>(
    sql`select user_id::text as user_id, candidate_user_id::text as candidate_user_id,
               created_at, notified_at, withdrawn_at
        from help_offers
        where user_id = any(${SEED_IDS}) and candidate_user_id = any(${SEED_IDS})
        order by created_at desc`,
  );
  return found.map((offer) => ({
    ...offer,
    created_at: when(offer.created_at) ?? offer.created_at,
    notified_at: when(offer.notified_at),
    withdrawn_at: when(offer.withdrawn_at),
  }));
}

function expectFiveOffers(offers: Offer[], recipient: string, anchor: Date): void {
  expect(offers).toHaveLength(5);
  OFFERERS.forEach((offerer, index) => {
    const k = index + 1;
    const offer = offers[index];
    const createdAt = minus(anchor, k * HOUR_MS);
    expect(offer?.user_id, `offer ${String(k)}`).toBe(user(offerer));
    expect(offer?.candidate_user_id).toBe(recipient);
    expect(offer?.created_at).toEqual(createdAt);
    expect(offer?.notified_at).toEqual(createdAt);
    expect(offer?.withdrawn_at ?? null).toEqual(k === 5 ? minus(anchor, 30 * MINUTE_MS) : null);
  });
}

async function acceptsHelpOff(): Promise<string[]> {
  const found = await rows<{ id: string }>(
    sql`select id::text as id from users where id = any(${SEED_IDS}) and not accepts_help`,
  );
  return found.map((row) => row.id);
}

type Notice = {
  id: string;
  user_id: string;
  type: string;
  actor_id: string | null;
  target: Record<string, unknown>;
  group_key: string | null;
  dedupe_key: string;
  pinned: boolean;
  read_at: Date | null;
  created_at: Date;
};

async function stepNotices(): Promise<Notice[]> {
  const found = await rows<Notice>(
    sql`select id::text as id, user_id::text as user_id, type, actor_id::text as actor_id, target,
               group_key, dedupe_key, pinned, read_at, created_at
        from notifications
        where user_id = any(${SEED_IDS})
          and type = any(${sql.param([...STEP_TYPES])}::text[])
        order by created_at desc`,
  );
  return found.map((notice) => ({
    ...notice,
    read_at: when(notice.read_at),
    created_at: when(notice.created_at) ?? notice.created_at,
  }));
}

function helpOfferNotice(anchor: Date, recipient: string): Partial<Notice> {
  const createdAt = minus(anchor, 4 * HOUR_MS);
  return {
    id: seedId('notification-080', 4, createdAt),
    user_id: recipient,
    type: 'help_offer',
    actor_id: user(10),
    target: { type: 'user', id: user(10) },
    group_key: 'help_offer',
    dedupe_key: `help_offer:${user(10)}:${createdAt.toISOString().slice(0, 10)}`,
    pinned: false,
    read_at: null,
    created_at: createdAt,
  };
}

async function exists(table: string, id: unknown): Promise<boolean> {
  expect(typeof id).toBe('string');
  const row = await one<{ found: boolean }>(
    sql`select exists (select 1 from ${sql.identifier(table)} where id = ${String(id)}::uuid) as found`,
  );
  return row.found;
}

/** The counts a re-run must keep. */
async function stepCounts(): Promise<Record<string, number>> {
  return one<Record<string, number>>(
    sql`select (select count(*)::int from claims where user_id = any(${SEED_IDS})) as claims,
               (select count(*)::int from help_offers
                where user_id = any(${SEED_IDS}) and candidate_user_id = any(${SEED_IDS})) as offers,
               (select count(*)::int from notifications
                where user_id = any(${SEED_IDS})
                  and type = any(${sql.param([...STEP_TYPES])}::text[])) as notices`,
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('with a candidacy', () => {
  it('the claim is approved and owned', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const found = (
      await rows<Record<string, unknown>>(
        sql`select user_id::text as user_id, person_id::text as person_id, evidence, website,
                   sender_email, code, status, decided_by::text as decided_by, decided_at,
                   created_at
            from claims where user_id = any(${SEED_IDS})`,
      )
    ).map((claim) => ({
      ...claim,
      decided_at: when(claim['decided_at']),
      created_at: when(claim['created_at']),
    }));
    const candidacy = await claimedCandidacy();
    expect(found).toEqual([
      {
        user_id: user(9),
        person_id: candidacy.person_id,
        evidence: null,
        website: 'https://example.test/seed-candidate',
        sender_email: 'seed-candidate@example.test',
        code: 'SEED-9999',
        status: 'approved',
        decided_by: user('admin'),
        decided_at: minus(ANCHOR, 2 * DAY_MS),
        created_at: minus(ANCHOR, 3 * DAY_MS),
      },
    ]);
    const owner = await one<{ claimed_by: string | null }>(
      sql`select claimed_by::text as claimed_by from people where id = ${candidacy.person_id}::uuid`,
    );
    expect(owner.claimed_by).toBe(user(9));
    // seed_user_09's open declaration on the office is linked to the candidacy.
    const linked = await rows<{ office_id: string; candidacy_id: string }>(
      sql`select office_id::text as office_id, candidacy_id::text as candidacy_id
          from declarations where user_id = ${user(9)}::uuid and ended_at is null
            and candidacy_id is not null`,
    );
    expect(linked).toEqual([{ office_id: candidacy.office_id, candidacy_id: candidacy.id }]);
  });

  it('the claimed person carries the three owner links', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const claimed = await claimedPeople();
    expect(claimed).toHaveLength(1);
    const person = claimed[0];
    for (const column of LINK_COLUMNS) {
      expect(person?.[column], column).toBe(LINKS[column]);
      expect(person?.overrides[column], column).toEqual(ownerEntry(LINKS[column], ANCHOR));
    }
    expect(await ownerEntryPeople()).toEqual([person?.id]);
  });

  it(
    'nobody in the sample is claimed: the candidate is invented',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed(BEFORE_080, NOW);
      if (!(await anyCandidacy())) {
        await insertFixtureCandidacy();
      }
      const everybody = sql`select to_jsonb(p)::text as person from people p order by p.id`;
      const filed = sql`select to_jsonb(c)::text as candidacy from candidacies c order by c.id`;
      const peopleBefore = (await rows<{ person: string }>(everybody)).map((row) => row.person);
      const filedBefore = (await rows<{ candidacy: string }>(filed)).map((row) => row.candidacy);
      await seed([step], NOW);
      const peopleAfter = (await rows<{ person: string }>(everybody)).map((row) => row.person);
      const filedAfter = (await rows<{ candidacy: string }>(filed)).map((row) => row.candidacy);
      // Every row of the sample is as it was; the step adds one person and one filing.
      const added = peopleAfter.filter((person) => !peopleBefore.includes(person));
      expect(peopleAfter.filter((person) => peopleBefore.includes(person))).toEqual(peopleBefore);
      expect(filedAfter.filter((each) => filedBefore.includes(each))).toEqual(filedBefore);
      expect(filedAfter).toHaveLength(filedBefore.length + 1);
      expect(added).toHaveLength(1);
      const [claimed] = await claimedPeople();
      expect(JSON.parse(added[0] ?? '{}')).toMatchObject({
        id: claimed?.id,
        name: 'Seed Candidate',
        party: null,
        photo_key: null,
        roster_only: false,
        retired_at: null,
        origin: { created_by: 'filing' },
      });
      expect((await claimedCandidacy()).person_id).toBe(claimed?.id);
    },
  );

  it('the candidacy lies in Durham or Orange County', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const claimed = await claimedCandidacy();
    const pick = (counties: SQL) =>
      rows<{ election_id: string; filed_on: string | null }>(
        sql`select c.election_id::text as election_id, c.filed_on::text as filed_on
            from candidacies c
            join elections e on e.id = c.election_id
            join offices o on o.id = e.office_id
            join districts d on d.id = o.district_id
            join districts cty on cty.level = 'county'
            join jurisdictions cj on cj.id = cty.jurisdiction_id
            where (${counties}) and st_covers(cty.geom, d.label_point)
              and c.id <> ${claimed.id}::uuid
            order by c.filing_key
            limit 1`,
      );
    const [nearby] = await pick(
      sql`cj.state = 'NC' and cty.name in ('Durham County', 'Orange County')`,
    );
    const [fourCounties] = await pick(
      sql`(cj.state = 'NC' and cty.name in ('Durham County', 'Orange County'))
          or (cj.state = 'WA' and cty.name in ('Thurston County', 'Mason County'))`,
    );
    const expected = nearby ?? fourCounties;
    expect(expected).toBeDefined();
    // The race of the first candidacy of the sample there, and the day of its filing.
    expect(
      await one(
        sql`select election_id::text as election_id, filed_on::text as filed_on, status
            from candidacies where id = ${claimed.id}::uuid`,
      ),
    ).toEqual({ ...expected, status: 'filed' });
  });

  it(
    'five help offers reach seed_user_09 and the last is withdrawn',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      expectFiveOffers(await seedOffers(), user(9), ANCHOR);
    },
  );

  it('user 11 made no offer', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const offers = await rows<{ n: number }>(
      sql`select count(*)::int as n from help_offers where user_id = ${user(11)}::uuid`,
    );
    expect(offers).toEqual([{ n: 0 }]);
    expect((await seedOffers()).map((offer) => offer.user_id)).not.toContain(user(11));
  });

  it(
    'seed_user_43 has accepts_help off and every other seed user on',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      expect(await acceptsHelpOff()).toEqual([user(43)]);
    },
  );

  it(
    'the four notifications name rows the seed created',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      const candidacy = await claimedCandidacy();
      const [claim] = await rows<{ id: string }>(
        sql`select id::text as id from claims where user_id = ${user(9)}::uuid`,
      );
      const notices = await stepNotices();
      expect(notices.map((notice) => notice.type)).toEqual([
        'new_filing',
        'claim_prompt',
        'claim_decision',
        'help_offer',
      ]);
      const fixed = (n: number, recipient: string) => {
        const createdAt = minus(ANCHOR, n * HOUR_MS);
        return {
          id: seedId('notification-080', n, createdAt),
          user_id: recipient,
          read_at: null,
          created_at: createdAt,
        };
      };
      expect(notices[0]).toEqual({
        ...fixed(1, user(1)),
        type: 'new_filing',
        actor_id: null,
        target: {
          type: 'office',
          id: candidacy.office_id,
          candidacy_id: candidacy.id,
          person_id: candidacy.person_id,
        },
        group_key: null,
        dedupe_key: `new_filing:${candidacy.id}`,
        pinned: false,
      });
      expect(notices[1]).toEqual({
        ...fixed(2, user(1)),
        type: 'claim_prompt',
        actor_id: null,
        target: {
          type: 'person',
          id: candidacy.person_id,
          office_id: candidacy.office_id,
          candidacy_id: candidacy.id,
        },
        group_key: null,
        dedupe_key: `claim_prompt:${candidacy.id}`,
        pinned: true,
      });
      expect(notices[2]).toEqual({
        ...fixed(3, user(9)),
        type: 'claim_decision',
        actor_id: null,
        target: {
          type: 'claim',
          id: claim?.id,
          person_id: candidacy.person_id,
          decision: 'approved',
        },
        group_key: null,
        dedupe_key: `claim_decision:${String(claim?.id)}:approved`,
        pinned: false,
      });
      expect(notices[3]).toEqual(helpOfferNotice(ANCHOR, user(9)));
      // Each target names a row that exists.
      const [filing, prompt, decision, offer] = notices.map((notice) => notice.target);
      expect(await exists('offices', filing?.['id'])).toBe(true);
      expect(await exists('candidacies', filing?.['candidacy_id'])).toBe(true);
      expect(await exists('people', filing?.['person_id'])).toBe(true);
      expect(await exists('people', prompt?.['id'])).toBe(true);
      expect(await exists('offices', prompt?.['office_id'])).toBe(true);
      expect(await exists('candidacies', prompt?.['candidacy_id'])).toBe(true);
      expect(await exists('claims', decision?.['id'])).toBe(true);
      expect(await exists('people', decision?.['person_id'])).toBe(true);
      expect(await exists('users', offer?.['id'])).toBe(true);
    },
  );

  it('the claim prompt is pinned', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const pinned = await rows<{ type: string; pinned: boolean }>(
      sql`select type, pinned from notifications
          where user_id = any(${SEED_IDS}) and type = any(${sql.param([...STEP_TYPES])}::text[])
          order by type`,
    );
    expect(pinned).toEqual([
      { type: 'claim_decision', pinned: false },
      { type: 'claim_prompt', pinned: true },
      { type: 'help_offer', pinned: false },
      { type: 'new_filing', pinned: false },
    ]);
  });

  it('no state_rules row changed', { timeout: SEED_TIMEOUT_MS }, async () => {
    const snapshot = sql`select coalesce(jsonb_agg(s order by s.state), '[]'::jsonb)::text as rules
                         from state_rules s`;
    await seed(BEFORE_080, NOW);
    if (!(await anyCandidacy())) {
      await insertFixtureCandidacy();
    }
    const before = await one<{ rules: string }>(snapshot);
    await seed([step], NOW);
    expect(await stepCounts()).toEqual({ claims: 1, offers: 5, notices: 4 });
    expect(await one<{ rules: string }>(snapshot)).toEqual(before);
    const off = await rows<{ state: string }>(
      sql`select state::text as state from state_rules where not candidate_tools`,
    );
    expect(off).toEqual([]);
  });

  it(
    'running the seed twice with two anchors leaves one copy of each row',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      const first = await stepCounts();
      const [person] = await claimedPeople();
      expect(person).toBeDefined();
      const personId = person?.id ?? '';
      await getTestDb().execute(
        sql`update people
            set overrides = jsonb_set(overrides, '{website,at}', '"2000-01-01T00:00:00.000Z"')
            where id = ${personId}::uuid`,
      );
      const secondNow = new Date(NOW.getTime() + 3 * HOUR_MS);
      const secondAnchor = new Date(ANCHOR.getTime() + 3 * HOUR_MS);
      await seed(RERUN_030_TO_080, secondNow);
      expect(await stepCounts()).toEqual(first);
      expect(first).toEqual({ claims: 1, offers: 5, notices: 4 });
      const claimed = await claimedPeople();
      expect(claimed.map((row) => row.id)).toEqual([personId]);
      for (const column of LINK_COLUMNS) {
        expect(claimed[0]?.[column], column).toBe(LINKS[column]);
        expect(claimed[0]?.overrides[column], column).toEqual(
          ownerEntry(LINKS[column], secondAnchor),
        );
      }
      expect(await ownerEntryPeople()).toEqual([personId]);
      // Every row moved with the anchor.
      expectFiveOffers(await seedOffers(), user(9), secondAnchor);
      const notices = await stepNotices();
      notices.forEach((notice, index) => {
        expect(notice.created_at).toEqual(minus(secondAnchor, (index + 1) * HOUR_MS));
      });
      const claims = await rows<{ created_at: unknown }>(
        sql`select created_at from claims where user_id = ${user(9)}::uuid`,
      );
      expect(claims.map((claim) => when(claim.created_at))).toEqual([
        minus(secondAnchor, 3 * DAY_MS),
      ]);
    },
  );

  it('a re-run clears the links with the claim', { timeout: SEED_TIMEOUT_MS }, async () => {
    await claimForm();
    const db = getTestDb();
    const [p] = await claimedPeople();
    const pId = p?.id ?? '';
    const q = await one<{ id: string }>(
      sql`select id::text as id from people where id <> ${pId}::uuid order by id limit 1`,
    );
    // The claim and links move by hand from P to Q, as the step would have written them on Q.
    await db.execute(
      sql`update people
          set claimed_by = null, website = null, donate_url = null, volunteer_url = null,
              overrides = overrides - 'website' - 'donate_url' - 'volunteer_url'
          where id = ${pId}::uuid`,
    );
    const entry = (value: string) => JSON.stringify(ownerEntry(value, ANCHOR));
    await db.execute(
      sql`update people
          set claimed_by    = ${user(9)}::uuid,
              website       = ${LINKS.website},
              donate_url    = ${LINKS.donate_url},
              volunteer_url = ${LINKS.volunteer_url},
              overrides = overrides
                || jsonb_build_object('website', ${entry(LINKS.website)}::jsonb,
                                      'donate_url', ${entry(LINKS.donate_url)}::jsonb,
                                      'volunteer_url', ${entry(LINKS.volunteer_url)}::jsonb)
          where id = ${q.id}::uuid`,
    );
    expect(await ownerEntryPeople()).toEqual([q.id]);
    await seed([step], new Date(NOW.getTime() + HOUR_MS));
    const after = await one<{
      website: string | null;
      donate_url: string | null;
      volunteer_url: string | null;
      claimed_by: string | null;
    }>(
      sql`select website, donate_url, volunteer_url, claimed_by::text as claimed_by
          from people where id = ${q.id}::uuid`,
    );
    expect(after).toEqual({
      website: null,
      donate_url: null,
      volunteer_url: null,
      claimed_by: null,
    });
    const claimed = await claimedPeople();
    expect(claimed.map((row) => row.id)).toEqual([pId]);
    for (const column of LINK_COLUMNS) {
      expect(claimed[0]?.[column], column).toBe(LINKS[column]);
    }
    expect(await ownerEntryPeople()).toEqual([pId]);
  });

  it(
    'every type of T-notifications has a seed row, and seed_user_01 holds twelve of them',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      const types = await rows<{ type: string }>(
        sql`select distinct type from notifications order by type`,
      );
      expect(types.map((row) => row.type)).toEqual(expect.arrayContaining([...NOTIFICATION_TYPES]));
      const first = await rows<{ type: string }>(
        sql`select distinct type from notifications where user_id = ${user(1)}::uuid`,
      );
      expect(first.map((row) => row.type)).toEqual(expect.arrayContaining([...USER_01_TYPES]));
    },
  );
});

describe('with no candidacy', () => {
  it(
    'with no candidacy, the step exits without a claim',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      const [p] = await claimedPeople();
      const pId = p?.id ?? '';
      expect(pId).not.toBe('');
      captureLogs().clear();
      await expect(
        noCandidacyFormAfterClaim(
          createLogger({ service: 'api', level: 'info', sink: captureLogs().sink }),
        ),
      ).resolves.toBeUndefined();
      expect(await rows(sql`select id from claims where user_id = any(${SEED_IDS})`)).toEqual([]);
      expect(await claimedPeople()).toEqual([]);
      expect(await ownerEntryPeople()).toEqual([]);
      const links = await one<Record<string, unknown>>(
        sql`select website, donate_url, volunteer_url from people where id = ${pId}::uuid`,
      );
      expect(links).toEqual({ website: null, donate_url: null, volunteer_url: null });
      expect(
        await rows(
          sql`select id from declarations
            where user_id = any(${SEED_IDS}) and candidacy_id is not null`,
        ),
      ).toEqual([]);
      const declarationId = seedId('declaration-080', 1, minus(NO_CANDIDACY_ANCHOR, 3 * DAY_MS));
      expect(
        await rows(sql`select id from declarations where id = ${declarationId}::uuid`),
      ).toEqual([]);
      // One warn line, with the step and the owner input and nothing else.
      const warned = captureLogs().lines.filter(
        (line) => line.parsed['event'] === 'seed.no_candidacy',
      );
      expect(warned).toHaveLength(1);
      const { time, ...fields } = warned[0]?.parsed ?? {};
      expect(typeof time).toBe('string');
      expect(fields).toEqual({
        level: 'warn',
        service: 'api',
        event: 'seed.no_candidacy',
        step: '080-candidates',
        ownerInput: 'OI-local-fetches',
      });
    },
  );

  it(
    'once the sample loses its candidacies, the invented one goes too and its person is not shown',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await claimForm();
      const [p] = await claimedPeople();
      const pId = p?.id ?? '';
      const own = await claimedCandidacy();
      await getTestDb().execute(sql`delete from campaign_links where candidacy_id is not null`);
      await getTestDb().execute(sql`delete from candidacies where id <> ${own.id}::uuid`);
      const retired = () =>
        one<{ retired: boolean }>(
          sql`select retired_at is not null as retired from people where id = ${pId}::uuid`,
        );
      await seed([step], NO_CANDIDACY_NOW);
      expect(await anyCandidacy()).toBe(false);
      expect(await stepCounts()).toEqual({ claims: 0, offers: 5, notices: 1 });
      expect(await retired()).toEqual({ retired: true });
      // The sample gains a candidacy: the same person comes back with the claim.
      await insertFixtureCandidacy();
      await seed([step], new Date(NO_CANDIDACY_NOW.getTime() + HOUR_MS));
      expect(await stepCounts()).toEqual({ claims: 1, offers: 5, notices: 4 });
      expect((await claimedPeople()).map((row) => row.id)).toEqual([pId]);
      expect(await retired()).toEqual({ retired: false });
    },
  );

  it(
    'with no candidacy, five help offers reach seed_user_02 and the last is withdrawn',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await noCandidacyForm();
      const offers = await seedOffers();
      expectFiveOffers(offers, user(2), NO_CANDIDACY_ANCHOR);
      expect(offers.map((offer) => offer.candidate_user_id)).not.toContain(user(9));
      const declared = await rows<{ n: number }>(
        sql`select count(*)::int as n from declarations
            where user_id = ${user(2)}::uuid and is_public and ended_at is null`,
      );
      expect(declared[0]?.n).toBeGreaterThan(0);
    },
  );

  it(
    'with no candidacy, seed_user_43 has accepts_help off and every other seed user on',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await noCandidacyForm();
      expect(await acceptsHelpOff()).toEqual([user(43)]);
    },
  );

  it(
    'with no candidacy, only the help_offer row of this step is written',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await noCandidacyForm();
      const notices = await stepNotices();
      expect(notices).toHaveLength(1);
      expect(notices[0]).toEqual(helpOfferNotice(NO_CANDIDACY_ANCHOR, user(2)));
      const types = await rows<{ type: string }>(
        sql`select distinct type from notifications order by type`,
      );
      const others = NOTIFICATION_TYPES.filter(
        (type) => !['new_filing', 'claim_prompt', 'claim_decision'].includes(type),
      );
      expect(types.map((row) => row.type)).toEqual(expect.arrayContaining(others));
    },
  );

  it(
    'with no candidacy, a second run leaves one copy of each row',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await noCandidacyForm();
      const first = await stepCounts();
      expect(first).toEqual({ claims: 0, offers: 5, notices: 1 });
      const laterNow = new Date(NO_CANDIDACY_NOW.getTime() + HOUR_MS);
      const laterAnchor = new Date(NO_CANDIDACY_ANCHOR.getTime() + HOUR_MS);
      await seed(FROM_030, laterNow);
      expect(await stepCounts()).toEqual(first);
      expectFiveOffers(await seedOffers(), user(2), laterAnchor);
      expect(await stepNotices()).toEqual([helpOfferNotice(laterAnchor, user(2))]);
    },
  );

  it(
    'a candidacy outside the four sample counties still fails the step with its message',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await noCandidacyForm();
      const offersBefore = await seedOffers();
      const noticesBefore = await stepNotices();
      expect(offersBefore).toHaveLength(5);
      // A candidacy in the fixture state, its district a square in open ocean.
      await insertCandidacy(getTestDb());
      await expect(seed([step], new Date(NO_CANDIDACY_NOW.getTime() + HOUR_MS))).rejects.toThrow(
        NO_CANDIDACY_ERROR,
      );
      // The step's transaction rolled back: its deletes left nothing gone.
      expect(await seedOffers()).toEqual(offersBefore);
      expect(await stepNotices()).toEqual(noticesBefore);
    },
  );
});

/** The no-candidacy form after a claim form that already ran in this case. */
async function noCandidacyFormAfterClaim(log: Logger): Promise<void> {
  await removeCandidacies();
  await seed(FROM_030, NO_CANDIDACY_NOW, log);
}

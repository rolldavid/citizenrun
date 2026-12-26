import { civicId, looksPersonal, parseName, personSlug } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { NAME_PAIR_NICKNAMES, NAME_PAIRS } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  fixtureSurname,
  getTestDb,
  insertCandidacy,
  insertDataBundle,
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertSuppression,
  insertUnmatchedFiling,
  insertUser,
} from '../testing/index.ts';
import { matchFilings } from './match.ts';
import type { MatchResult } from './match.ts';
import {
  fixtureFiling,
  fullSource,
  noticeEnqueue,
  noticeJobs,
  readNow,
  stageFilings,
  zzElection,
} from './match.fixtures.ts';
import type { FixtureFilingOverrides, ZzElection } from './match.fixtures.ts';
import type { FilingSourceEntry } from './match-staged.ts';

// PIPE-filing-match and J-filings.match's core: the bundle's filings become candidacies, filings,
// unmatched rows and aliases, per state, behind the withdrawal gate and the new-candidacy hold.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const LATER = new Date('2027-01-16T18:00:00Z');
const ELECTION_DATE = '2027-11-02';
const LIST_URL = 'https://example.test/zz-list';
/** The read of the next day: a filing is gone once the reads of two days lack it. */
const NEXT_READ = '2027-01-16T05:00:00.000Z';

let db: Db;
let zz: ZzElection;
let sent: string[];

beforeEach(async () => {
  db = getTestDb();
  sent = [];
  zz = await zzElection(db, {
    today: TODAY,
    jurisdictionName: 'Fixture County',
    officeTitle: 'Fixture Council',
    electionDate: ELECTION_DATE,
  });
});

/** noticeEnqueue, also remembering every queue name it was asked to send to. */
function enqueue(): Enqueue {
  const send = noticeEnqueue();
  return (name, payload, options) => {
    sent.push(name);
    return send(name, payload, options);
  };
}

async function bundleWith(
  rows: readonly BFiling[],
  sources: readonly FilingSourceEntry[] = [],
): Promise<string> {
  const bundle = await insertDataBundle(db, {
    stats: {
      gates: [],
      holds: [],
      notices: { deadline_changed: 0, new_candidacies: 0 },
      matched_at: null,
      match: null,
    },
  });
  await stageFilings(db, bundle.id, rows, sources);
  return bundle.id;
}

async function run(
  rows: readonly BFiling[],
  options: { sources?: readonly FilingSourceEntry[]; approved?: boolean; now?: Date } = {},
): Promise<{ bundleId: string; result: MatchResult }> {
  const now = options.now ?? NOW;
  const bundleId = await bundleWith(rows, options.sources ?? readNow(rows, now));
  const result = await matchFilings(db, bundleId, {
    approved: options.approved ?? true,
    now,
    enqueue: enqueue(),
  });
  return { bundleId, result };
}

function named(name: string, overrides: FixtureFilingOverrides = {}): BFiling {
  const parts = parseName(name);
  return fixtureFiling({
    ...overrides,
    raw: {
      name,
      first_name: parts.first,
      middle_name: parts.middle,
      last_name: parts.last,
      suffix: parts.suffix,
      ...overrides.raw,
    },
  });
}

async function personNamed(name: string): Promise<string> {
  const parts = parseName(name);
  return (
    await insertPerson(db, {
      name,
      firstName: parts.first,
      middleName: parts.middle,
      lastName: parts.last,
      suffix: parts.suffix,
    })
  ).id;
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await db.execute<{ n: number }>(query, 'objects');
  return row?.n ?? -1;
}

async function candidacyOf(filingKey: string) {
  const [row] = await db.execute<{
    id: string;
    person_id: string;
    status: string;
    match_confidence: string | null;
  }>(
    sql`select c.id, c.person_id, c.status, c.match_confidence::text as match_confidence
        from candidacy_filings f join candidacies c on c.id = f.candidacy_id
        where f.filing_key = ${filingKey}`,
    'objects',
  );
  return row;
}

async function unmatchedOf(filingKey: string) {
  const [row] = await db.execute<{ reason: string | null; suggested: unknown }>(
    sql`select reason, suggested from unmatched_filings where filing_key = ${filingKey}`,
    'objects',
  );
  return row;
}

/** `n` filed candidacies of the source zz-list on the fixture election, named Fixture Runner 1 to n. */
async function bulkCandidacies(n: number, electionId = zz.electionId): Promise<void> {
  await db.execute(
    sql`with p as (
          insert into people (id, source_key, slug, name, first_name, last_name)
          select gen_random_uuid(), 'fixture:bulk:' || i, 'fixture-bulk-' || i,
                 'Fixture Runner ' || i, 'Fixture', 'Runner ' || i
          from generate_series(1, ${n}::int) i
          returning id, name
        ), c as (
          insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name,
                                   source_url)
          select gen_random_uuid(), 'ZZ|zz-list|' || ${ELECTION_DATE} || '|fixture council|' || p.name,
                 'zz-list', p.id, ${electionId}::uuid, 'filed', p.name, ${LIST_URL}
          from p
          returning id, filing_key
        )
        insert into candidacy_filings (filing_key, candidacy_id, source, status, source_url, last_seen_at)
        select filing_key, id, 'zz-list', 'filed', ${LIST_URL}, '2027-01-01T00:00:00Z' from c`,
  );
}

function runners(from: number, to: number): BFiling[] {
  const rows: BFiling[] = [];
  for (let i = from; i <= to; i += 1) {
    rows.push(
      fixtureFiling({
        raw: {
          name: `Fixture Runner ${String(i)}`,
          first_name: 'Fixture',
          last_name: `Runner ${String(i)}`,
        },
      }),
    );
  }
  return rows;
}

describe('matchFilings', () => {
  it('the name-pair fixture gives auto, queue and new outcomes', async () => {
    for (const pair of NAME_PAIR_NICKNAMES) {
      const [canonical = '', alias = ''] = pair.split('|');
      await insertGivenNameAlias(db, { canonical, alias, source: 'nicknames' });
    }
    const rows: BFiling[] = [];
    const people = new Map<number, string>();
    for (const fixture of NAME_PAIRS) {
      const place = `Pair Town ${String(fixture.id)}`;
      const seat = await zzElection(db, {
        today: TODAY,
        jurisdictionName: place,
        officeTitle: 'Fixture Council',
        electionDate: ELECTION_DATE,
      });
      if (fixture.person !== null) {
        const office = fixture.sameOffice
          ? seat.officeId
          : (
              await insertOffice(db, {
                jurisdictionId: seat.jurisdictionId,
                title: 'Fixture Treasurer',
              })
            ).id;
        for (let i = 0; i < (fixture.twoPeople ? 2 : 1); i += 1) {
          const personId = await personNamed(fixture.person);
          people.set(fixture.id, personId);
          await insertOfficeholder(db, { officeId: office, personId });
          if (fixture.notSamePerson) {
            await db.execute(
              sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved)
                  values (gen_random_uuid(), 'split', ${personId}::uuid,
                          ${await personNamed('Fixture Split')}::uuid,
                          ${JSON.stringify({ candidacy_ids: [], officeholder_ids: [], aliases: [fixture.filing], follower_ids: [], tag_post_ids: [], claim_id: null })}::jsonb)`,
            );
          }
        }
      }
      // Rows with the same name would share a filing key; a source per row keeps each key apart.
      rows.push(
        named(fixture.filing, {
          source: `zz-list-${String(fixture.id)}`,
          raw: { jurisdiction_text: place },
        }),
      );
    }
    const { result } = await run(rows);
    expect(result.status).toBe('matched');
    for (const fixture of NAME_PAIRS) {
      const key = rows[fixture.id - 1]?.filing_key ?? '';
      const candidacy = await candidacyOf(key);
      const unmatched = await unmatchedOf(key);
      if (fixture.expected === 'match') {
        expect(candidacy?.person_id, `row ${String(fixture.id)}`).toBe(people.get(fixture.id));
        expect(Number(candidacy?.match_confidence)).toBeGreaterThanOrEqual(0.92);
      } else if (fixture.expected === 'new') {
        expect(candidacy?.person_id, `row ${String(fixture.id)}`).toBe(
          civicId('people', `filing:${key}`),
        );
        expect(candidacy?.match_confidence).toBeNull();
      } else {
        expect(candidacy, `row ${String(fixture.id)}`).toBeUndefined();
        expect(unmatched?.reason).toBe('queue');
        const suggested = unmatched?.suggested as { reasons: string[] }[];
        for (const s of suggested) {
          expect(s.reasons, `row ${String(fixture.id)}`).toEqual(fixture.reasons);
        }
      }
    }
    const expected = { match: 0, queue: 0, new: 0 };
    for (const fixture of NAME_PAIRS) {
      expected[fixture.expected] += 1;
    }
    expect(result.match).toMatchObject({
      queued: expected.queue,
      created: expected.match + expected.new,
    });
  });

  it('the same filing in two consecutive bundles makes one candidacy and one notification', async () => {
    const row = named('Jane Filer');
    const first = await run([row]);
    expect(first.result.match).toEqual({
      known: 0,
      matched: 0,
      created: 1,
      queued: 0,
      gone: 0,
      results_closed: 0,
      skipped: 0,
    });
    const second = await run([row], { now: LATER });
    expect(second.result.match).toEqual({
      known: 1,
      matched: 0,
      created: 0,
      queued: 0,
      gone: 0,
      results_closed: 0,
      skipped: 0,
    });
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    const jobs = await noticeJobs(db);
    expect(jobs).toHaveLength(1);
    const [lastSeen] = await db.execute<{ later: boolean }>(
      sql`select last_seen_at = ${LATER.toISOString()}::timestamptz as later from candidacy_filings`,
      'objects',
    );
    expect(lastSeen?.later).toBe(true);
  });

  it('a second source reporting the same person adds a filing row only', async () => {
    await run([named('Jane Filer')]);
    const second = named('Jane Filer', { source: 'zz-finance' });
    const { result } = await run([second], { now: LATER });
    expect(result.match).toMatchObject({ matched: 1, created: 0 });
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    expect(await count(sql`select count(*)::int as n from candidacy_filings`)).toBe(2);
    expect(await noticeJobs(db)).toHaveLength(1);
    const aliases = await count(sql`select count(*)::int as n from person_aliases`);
    expect(aliases).toBe(1);
  });

  it('a snapshot missing 15 of 500 candidacies rejects that state, and the other state commits', async () => {
    await bulkCandidacies(500);
    const wa = await zzElection(db, {
      today: TODAY,
      state: 'WA',
      jurisdictionName: 'Fixture Wa County',
      officeTitle: 'Fixture Council',
      electionDate: ELECTION_DATE,
    });
    expect(wa.officeId).not.toBe(zz.officeId);
    const waRow = named('Wade Filer', {
      state: 'WA',
      raw: { jurisdiction_text: 'Fixture Wa County' },
    });
    const dayBefore = await run(runners(1, 485), { sources: [fullSource('zz-list', 'ZZ', 485)] });
    expect(dayBefore.result.failedGates).toEqual([]);
    const { bundleId, result } = await run([...runners(1, 485), waRow], {
      sources: [
        fullSource('zz-list', 'ZZ', 485, NEXT_READ),
        fullSource('zz-list', 'WA', 1, NEXT_READ),
      ],
      now: LATER,
    });
    expect(result.failedGates).toEqual(['withdrawal:ZZ']);
    expect(result.status).toBe('matched');
    expect(result.match).toMatchObject({ known: 0, created: 1, gone: 0 });
    expect(
      await count(sql`select count(*)::int as n from candidacy_filings where gone_at is not null`),
    ).toBe(0);
    expect(
      await count(sql`select count(*)::int as n from candidacies where status = 'withdrawn'`),
    ).toBe(0);
    expect(await candidacyOf(waRow.filing_key)).toBeDefined();
    const [stats] = await db.execute<{ gates: unknown }>(
      sql`select stats -> 'gates' as gates from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(stats?.gates).toEqual([{ name: 'withdrawal:ZZ', passed: false, detail: null }]);
  });

  it('a snapshot missing 3 of 100 is not rejected', async () => {
    await bulkCandidacies(100);
    await run(runners(1, 97), { sources: [fullSource('zz-list', 'ZZ', 97)] });
    const { result } = await run(runners(1, 97), {
      sources: [fullSource('zz-list', 'ZZ', 97, NEXT_READ)],
      now: LATER,
    });
    expect(result.failedGates).toEqual([]);
    expect(result.match).toMatchObject({ known: 97, gone: 3 });
    expect(
      await count(sql`select count(*)::int as n from candidacies where status = 'withdrawn'`),
    ).toBe(3);
    const [history] = await db.execute<{ status_history: unknown }>(
      sql`select status_history from candidacies where status = 'withdrawn' limit 1`,
      'objects',
    );
    expect(history?.status_history).toEqual([
      { status: 'withdrawn', on: '2027-01-16', source_url: LIST_URL, absent: true },
    ]);
  });

  it('a missing source sets nothing gone, and neither does a source marked none', async () => {
    await bulkCandidacies(2);
    await run([], { sources: [fullSource('zz-other', 'ZZ', 0)] });
    await run([], {
      sources: [
        {
          source: 'zz-list',
          state: 'ZZ',
          snapshot: 'none',
          fetched_at: null,
          rows: 0,
          complete: false,
        },
      ],
    });
    expect(
      await count(sql`select count(*)::int as n from candidacy_filings where gone_at is not null`),
    ).toBe(0);
    await run([], { sources: [fullSource('zz-list', 'ZZ', 0)] });
    const { result } = await run([], {
      sources: [fullSource('zz-list', 'ZZ', 0, NEXT_READ)],
      now: LATER,
    });
    expect(result.match.gone).toBe(2);
  });

  it('a filing of a past election is never marked gone', async () => {
    const past = await zzElection(db, {
      today: TODAY,
      officeId: zz.officeId,
      jurisdictionId: zz.jurisdictionId,
      districtId: zz.districtId,
      electionDate: '2026-11-03',
      window: 'none',
    });
    await bulkCandidacies(2, past.electionId);
    await run([], { sources: [fullSource('zz-list', 'ZZ', 0)] });
    const { result } = await run([], {
      sources: [fullSource('zz-list', 'ZZ', 0, NEXT_READ)],
      now: LATER,
    });
    expect(result.match.gone).toBe(0);
    expect(
      await count(sql`select count(*)::int as n from candidacy_filings where gone_at is not null`),
    ).toBe(0);
  });

  it('keeps an archived filing and registration without announcing either or a later upgrade', async () => {
    const election_date = '2026-11-03';
    await zzElection(db, {
      today: TODAY,
      officeId: zz.officeId,
      jurisdictionId: zz.jurisdictionId,
      districtId: zz.districtId,
      electionDate: election_date,
      window: 'none',
    });
    const archived = named('Fixture Past', { raw: { election_date, status: 'on_ballot' } });
    const registered = named('Fixture Registered', {
      raw: { election_date, status: 'committee_registered' },
    });
    const { result } = await run([archived, registered]);
    expect(result.match.created).toBe(2);
    expect((await candidacyOf(archived.filing_key))?.status).toBe('on_ballot');
    const filed = named('Fixture Registered', { source: 'zz-clerk', raw: { election_date } });
    const second = await run([registered, filed], { now: LATER });
    expect(second.result.match.matched).toBe(1);
    expect((await candidacyOf(registered.filing_key))?.status).toBe('filed');
    expect(await noticeJobs(db)).toEqual([]);
    expect(sent).toEqual([]);
    const [office] = await db.execute<{ changed: boolean }>(
      sql`select changed_at in (${NOW.toISOString()}::timestamptz,${LATER.toISOString()}::timestamptz) as changed from offices where id = ${zz.officeId}::uuid`,
      'objects',
    );
    expect(office?.changed).not.toBe(true);
  });

  it('counts each candidacy on local election day and excludes filings after local midnight', async () => {
    await db.execute(
      sql`update jurisdictions set timezone = 'America/Los_Angeles' where id = ${zz.jurisdictionId}::uuid`,
    );
    const first = await run([named('Current One'), named('Current Two')], {
      now: new Date('2027-11-03T06:59:59Z'),
    });
    expect(first.result.match.created).toBe(2);
    expect(await noticeJobs(db)).toHaveLength(2);
    const second = await run([named('Later Three')], { now: new Date('2027-11-03T07:00:00Z') });
    expect(second.result.match.created).toBe(1);
    expect(await noticeJobs(db)).toHaveLength(2);
    const stats = await db.execute<{ n: number }>(
      sql`select (stats -> 'notices' ->> 'new_candidacies')::int as n from data_bundles where id in (${first.bundleId}::uuid, ${second.bundleId}::uuid) order by n`,
      'objects',
    );
    expect(stats.map((r) => r.n)).toEqual([0, 2]);
  });

  it('a filing for an election after the last day of its government is kept and not told', async () => {
    await db.execute(
      sql`update jurisdictions set ended_on = '2027-11-01' where id = ${zz.jurisdictionId}::uuid`,
    );
    const { result } = await run([
      named('Fixture Filed'),
      named('Fixture Registered', { raw: { status: 'committee_registered' } }),
    ]);
    expect(result.match.created).toBe(2);
    expect(await noticeJobs(db)).toEqual([]);
  });

  it('a committee_registered filing enqueues one new_registration and no new_candidacy', async () => {
    const row = named('Jane Committee', { raw: { status: 'committee_registered' } });
    const { bundleId, result } = await run([row]);
    expect(result.match.created).toBe(1);
    const candidacy = await candidacyOf(row.filing_key);
    expect(candidacy?.status).toBe('committee_registered');
    expect(await noticeJobs(db)).toEqual([
      {
        data: { event: 'new_registration', candidacyId: candidacy?.id, bundleId },
        delaySeconds: 1800,
      },
    ]);
    const [office] = await db.execute<{ changed: boolean }>(
      sql`select changed_at = ${NOW.toISOString()}::timestamptz as changed from offices
          where id = ${zz.officeId}::uuid`,
      'objects',
    );
    expect(office?.changed).toBe(true);
    const [stats] = await db.execute<{ notices: unknown }>(
      sql`select stats -> 'notices' as notices from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(stats?.notices).toEqual({ deadline_changed: 0, new_candidacies: 0 });
  });

  it("a registered candidacy's later filing enqueues one new_candidacy, and a re-run nothing", async () => {
    const registered = named('Jane Committee', { raw: { status: 'committee_registered' } });
    const first = await run([registered]);
    const candidacy = await candidacyOf(registered.filing_key);
    // The clerk's list reports the same person filed: rule 2 attaches it, rule 5 moves the status.
    const filed = named('Jane Committee', { source: 'zz-clerk' });
    const second = await run([registered, filed], { now: LATER });
    expect(second.result.match).toMatchObject({ known: 1, matched: 1, created: 0 });
    expect((await candidacyOf(filed.filing_key))?.id).toBe(candidacy?.id);
    expect((await candidacyOf(registered.filing_key))?.status).toBe('filed');
    const third = await run([registered, filed], { now: new Date('2027-01-17T18:00:00Z') });
    expect(third.result.match).toMatchObject({ known: 2, matched: 0, created: 0 });
    expect(await noticeJobs(db)).toEqual([
      {
        data: {
          event: 'new_registration',
          candidacyId: candidacy?.id,
          bundleId: first.bundleId,
        },
        delaySeconds: 1800,
      },
      {
        data: { event: 'new_candidacy', candidacyId: candidacy?.id, bundleId: second.bundleId },
        delaySeconds: 1800,
      },
    ]);
    const [stats] = await db.execute<{ notices: unknown }>(
      sql`select stats -> 'notices' as notices from data_bundles where id = ${second.bundleId}::uuid`,
      'objects',
    );
    expect(stats?.notices).toEqual({ deadline_changed: 0, new_candidacies: 1 });
  });

  it('a registered candidacy that stays registered is not told again', async () => {
    const registered = named('Jane Committee', { raw: { status: 'committee_registered' } });
    await run([registered]);
    await run([registered], { now: LATER });
    expect((await noticeJobs(db)).map((job) => (job.data as { event: string }).event)).toEqual([
      'new_registration',
    ]);
  });

  it('a new candidacy enqueues new_candidacy after 1800 seconds and sets offices.changed_at', async () => {
    const row = named('Jane Filer');
    const { bundleId } = await run([row]);
    const candidacy = await candidacyOf(row.filing_key);
    expect(await noticeJobs(db)).toEqual([
      {
        data: { event: 'new_candidacy', candidacyId: candidacy?.id, bundleId },
        delaySeconds: 1800,
      },
    ]);
    const [office] = await db.execute<{ changed: boolean }>(
      sql`select changed_at = ${NOW.toISOString()}::timestamptz as changed from offices
          where id = ${zz.officeId}::uuid`,
      'objects',
    );
    expect(office?.changed).toBe(true);
    const [stats] = await db.execute<{ notices: unknown }>(
      sql`select stats -> 'notices' as notices from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(stats?.notices).toEqual({ deadline_changed: 0, new_candidacies: 1 });
  });

  describe('the new-candidacy hold', () => {
    /** `n` new candidates from the `from`th surname on. */
    const crowd = (from: number, n: number, overrides: FixtureFilingOverrides = {}): BFiling[] =>
      Array.from({ length: n }, (_, i) => named(`Fixture ${fixtureSurname(from + i)}`, overrides));

    it('a quiet state has 25 new candidacies and is held at 26', async () => {
      const under = await run(crowd(0, 25), { approved: false });
      expect(under.result).toMatchObject({ status: 'matched', holds: [] });
      expect(under.result.match.created).toBe(25);
      const over = await run(crowd(100, 26), { approved: false });
      expect(over.result).toMatchObject({ status: 'held', holds: ['new_candidacies:ZZ'] });
      expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(25);
      const [held] = await db.execute<{ status: string; holds: unknown; matched_at: unknown }>(
        sql`select status, stats -> 'holds' as holds, stats -> 'matched_at' as matched_at
            from data_bundles where id = ${over.bundleId}::uuid`,
        'objects',
      );
      expect(held).toEqual({ status: 'held', holds: ['new_candidacies:ZZ'], matched_at: null });
      expect(await noticeJobs(db)).toHaveLength(25);
      const approved = await run(crowd(100, 26), { approved: true });
      expect(approved.result).toMatchObject({ status: 'matched', holds: [] });
      expect(approved.result.match.created).toBe(26);
    });

    it('each state is held by its own counts', async () => {
      await zzElection(db, {
        today: TODAY,
        state: 'ZY',
        jurisdictionName: 'Fixture Parish',
        officeTitle: 'Fixture Board',
        window: 'none',
      });
      const elsewhere = {
        state: 'ZY',
        raw: { jurisdiction_text: 'Fixture Parish', office_text: 'Fixture Board' },
      };
      const { result } = await run([...crowd(0, 2), ...crowd(100, 26, elsewhere)], {
        approved: false,
      });
      expect(result.holds).toEqual(['new_candidacies:ZY']);
      expect(result.match.created).toBe(2);
    });

    it('more open windows than the floor raise the threshold to their number', async () => {
      const jurisdiction = await insertJurisdiction(db, { state: 'WA', name: 'Fixture Wa County' });
      let electionId = '';
      for (let i = 0; i < 27; i += 1) {
        const seat = await zzElection(db, {
          today: TODAY,
          state: 'WA',
          jurisdictionId: jurisdiction.id,
          officeTitle: i === 0 ? 'Fixture Council' : `Fixture ${fixtureSurname(200 + i)}`,
          electionDate: ELECTION_DATE,
        });
        if (i === 0) electionId = seat.electionId;
      }
      const wa = { state: 'WA', raw: { jurisdiction_text: 'Fixture Wa County' } };
      const over = await run(crowd(0, 28, wa), { approved: false });
      expect(over.result).toMatchObject({ status: 'held', holds: ['new_candidacies:WA'] });
      const at = await run(crowd(0, 27, wa), { approved: false });
      expect(at.result).toMatchObject({ status: 'matched', holds: [] });
      expect(
        await count(
          sql`select count(*)::int as n from candidacies where election_id = ${electionId}::uuid`,
        ),
      ).toBe(27);
    });

    it('the threshold is three times the daily average of the last 7 days', async () => {
      const closed = await zzElection(db, {
        today: TODAY,
        state: 'WA',
        jurisdictionName: 'Fixture Wa County',
        officeTitle: 'Fixture Council',
        electionDate: ELECTION_DATE,
        window: 'none',
      });
      // 70 in 7 days are 10 a day, so 30 pass and 31 do not.
      for (let i = 0; i < 70; i += 1) {
        await insertCandidacy(db, {
          electionId: closed.electionId,
          createdAt: new Date(NOW.getTime() - 86_400_000),
        });
      }
      const wa = { state: 'WA', raw: { jurisdiction_text: 'Fixture Wa County' } };
      const over = await run(crowd(0, 31, wa), { approved: false });
      expect(over.result).toMatchObject({ status: 'held', holds: ['new_candidacies:WA'] });
      const under = await run(crowd(0, 30, wa), { approved: false });
      expect(under.result.status).toBe('matched');
    });

    /** A run at `now`, whose candidacies the database would otherwise date by its own clock. */
    async function runAt(now: Date, rows: readonly BFiling[], approved = false) {
      const before = await db.execute<{ id: string }>(sql`select id from candidacies`, 'objects');
      // Each run brings new filings only, so its list is not one that was read in full.
      const ran = await run(rows, { approved, now, sources: [] });
      await db.execute(
        sql`update candidacies set created_at = ${now.toISOString()}::timestamptz
            where id <> all(${sql.param(before.map(({ id }) => id))}::uuid[])`,
      );
      return ran.result;
    }
    const hour = (n: number): Date => new Date(NOW.getTime() + n * 3_600_000);
    const HELD = { status: 'held', holds: ['new_candidacies:ZZ'] };
    const MATCHED = { status: 'matched', holds: [] };

    it('the floor is of a day: 20 an hour are held in the second run', async () => {
      expect(await runAt(hour(0), crowd(0, 20))).toMatchObject(MATCHED);
      expect(await runAt(hour(1), crowd(20, 20))).toMatchObject(HELD);
    });

    it('a run that brings nothing new is not held, however many the day already has', async () => {
      expect(await runAt(hour(0), crowd(0, 40), true)).toMatchObject(MATCHED);
      // A reload of the edition writes its stats anew, without the approval.
      await db.execute(sql`update data_bundles set stats = stats - 'match_approved'`);
      expect(await runAt(hour(1), crowd(0, 40))).toMatchObject(MATCHED);
      expect(await runAt(hour(2), crowd(40, 1))).toMatchObject(HELD);
    });

    it('the 26th of a day is held, and the next day starts anew at midnight in Pago Pago', async () => {
      // Midnight in Pago Pago is 11:00 UTC.
      expect(await runAt(new Date('2027-01-15T10:59:00Z'), crowd(0, 25))).toMatchObject(MATCHED);
      expect(await runAt(new Date('2027-01-15T11:01:00Z'), crowd(25, 25))).toMatchObject(MATCHED);
      expect(await runAt(new Date('2027-01-16T10:59:00Z'), crowd(50, 1))).toMatchObject(HELD);
      expect(await runAt(new Date('2027-01-16T11:01:00Z'), crowd(50, 1))).toMatchObject(MATCHED);
    });

    it('after a match an admin approved the day starts again', async () => {
      expect(await runAt(hour(0), crowd(0, 20))).toMatchObject(MATCHED);
      expect(await runAt(hour(1), crowd(20, 20))).toMatchObject(HELD);
      expect(await runAt(hour(2), crowd(20, 20), true)).toMatchObject(MATCHED);
      expect(await runAt(hour(3), crowd(40, 5))).toMatchObject(MATCHED);
      expect(await runAt(hour(4), crowd(45, 20))).toMatchObject(MATCHED);
      expect(await runAt(hour(5), crowd(65, 1))).toMatchObject(HELD);
    });

    it('a day at its limit takes one more after the approval of what was held', async () => {
      for (let i = 0; i < 187; i += 1) {
        await insertCandidacy(db, {
          electionId: zz.electionId,
          createdAt: new Date(NOW.getTime() - 86_400_000),
        });
      }
      // 187 in the week before: 80 today.
      expect(await runAt(hour(0), crowd(0, 80))).toMatchObject(MATCHED);
      expect(await runAt(hour(1), crowd(80, 20))).toMatchObject(HELD);
      expect(await runAt(hour(2), crowd(80, 20), true)).toMatchObject(MATCHED);
      expect(await runAt(hour(3), crowd(100, 1))).toMatchObject(MATCHED);
    });

    it('an approval of the day before does not move the start of today', async () => {
      expect(await runAt(hour(0), crowd(0, 1), true)).toMatchObject(MATCHED);
      expect(await runAt(hour(1), crowd(1, 5))).toMatchObject(MATCHED);
      expect(await runAt(hour(24), crowd(6, 25))).toMatchObject(MATCHED);
      expect(await runAt(hour(25), crowd(31, 1))).toMatchObject(HELD);
    });

    it('the threshold of the average is of a day too, and today is no part of the average', async () => {
      for (let i = 0; i < 70; i += 1) {
        await insertCandidacy(db, {
          electionId: zz.electionId,
          createdAt: new Date(NOW.getTime() - 86_400_000),
        });
      }
      // 10 a day until yesterday: 30 today, in however many runs.
      expect(await runAt(hour(0), crowd(0, 20))).toMatchObject(MATCHED);
      expect(await runAt(hour(1), crowd(20, 11))).toMatchObject(HELD);
      expect(await runAt(hour(2), crowd(20, 10))).toMatchObject(MATCHED);
    });

    it('a candidacy an admin made counts towards no hold', async () => {
      for (let i = 0; i < 25; i += 1) {
        await insertCandidacy(db, { electionId: zz.electionId, createdAt: hour(-1) });
      }
      expect(await runAt(hour(0), crowd(0, 25))).toMatchObject(MATCHED);
    });

    it('the stop on removals is as it was in a quiet state', async () => {
      await bulkCandidacies(80);
      await run(runners(1, 60), {
        sources: [fullSource('zz-list', 'ZZ', 60)],
        approved: false,
      });
      const { result } = await run(runners(1, 60), {
        sources: [fullSource('zz-list', 'ZZ', 60, NEXT_READ)],
        approved: false,
        now: LATER,
      });
      expect(result.failedGates).toEqual(['withdrawal:ZZ']);
      expect(result.holds).toEqual([]);
    });
  });

  it('suppressed keys are skipped', async () => {
    const suppressed = named('Jane Suppressed');
    await insertSuppression(db, {
      targetTable: 'candidacies',
      targetKey: suppressed.filing_key,
      field: '*',
      reason: 'wrong_match',
    });
    const noPerson = named('Joe Removed');
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: `filing:${noPerson.filing_key}`,
      field: '*',
      reason: 'other',
    });
    const { result } = await run([suppressed, noPerson]);
    expect(result.match).toEqual({
      known: 0,
      matched: 0,
      created: 0,
      queued: 0,
      gone: 0,
      results_closed: 0,
      skipped: 2,
    });
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(0);
    expect(await count(sql`select count(*)::int as n from people`)).toBe(0);
    expect(await count(sql`select count(*)::int as n from unmatched_filings`)).toBe(0);
  });

  it('known unmatched keys: open and rejected are skipped, a resolved one is re-applied once', async () => {
    const admin = await insertUser(db);
    const person = await personNamed('Chris Rodriguez');
    const open = named('Open Filer');
    const rejected = named('Rejected Filer');
    const resolved = named('Chris Rodriguez');
    await insertUnmatchedFiling(db, {
      filingKey: open.filing_key,
      raw: open.raw,
      source: 'zz-list',
      reason: 'queue',
    });
    await insertUnmatchedFiling(db, {
      filingKey: rejected.filing_key,
      raw: rejected.raw,
      source: 'zz-list',
      reason: 'queue',
      resolution: 'rejected',
      decidedBy: admin.id,
      resolvedAt: NOW,
    });
    const features = {
      name_sim: 0.6522,
      same_office: true,
      same_place: true,
      alias_hit: false,
      party_match: null,
      last_sim: 1,
      first_sim: 0.4,
      nickname_hit: true,
      suffix_conflict: false,
    };
    await insertUnmatchedFiling(db, {
      filingKey: resolved.filing_key,
      raw: resolved.raw,
      source: 'zz-list',
      reason: 'queue',
      resolution: 'matched',
      officeId: zz.officeId,
      personId: person,
      decidedBy: admin.id,
      resolvedAt: new Date('2027-01-10T00:00:00Z'),
      features,
    });
    const before = await db.execute(
      sql`select filing_key, resolution, decided_by, resolved_at::text, features from unmatched_filings order by filing_key`,
      'objects',
    );
    const READ = '2027-01-15T05:00:00.000Z';
    const first = await run([open, rejected, resolved], {
      sources: [fullSource('zz-list', 'ZZ', 3, READ)],
    });
    expect(first.result.match).toEqual({
      known: 3,
      matched: 0,
      created: 0,
      queued: 0,
      gone: 0,
      results_closed: 0,
      skipped: 0,
    });
    const candidacy = await candidacyOf(resolved.filing_key);
    expect(candidacy).toMatchObject({ person_id: person, match_confidence: '1' });
    // The list was read before it was loaded, and that read is the last sight of the filing.
    expect(
      await count(sql`select count(*)::int as n from candidacy_filings
                      where filing_key = ${resolved.filing_key}
                        and last_seen_at = ${READ}::timestamptz`),
    ).toBe(1);
    expect(await candidacyOf(open.filing_key)).toBeUndefined();
    expect(await candidacyOf(rejected.filing_key)).toBeUndefined();
    expect(
      await db.execute(
        sql`select filing_key, resolution, decided_by, resolved_at::text, features from unmatched_filings order by filing_key`,
        'objects',
      ),
    ).toEqual(before);
    expect(await noticeJobs(db)).toHaveLength(1);
    await run([open, rejected, resolved], { now: LATER });
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    expect(await noticeJobs(db)).toHaveLength(1);
  });

  it('each queue reason is written', async () => {
    const twin = await zzElection(db, {
      today: TODAY,
      jurisdictionName: 'Twin County',
      officeTitle: 'Fixture Council',
    });
    await insertOffice(db, { jurisdictionId: twin.jurisdictionId, title: 'Fixture Council' });
    const holder = await personNamed('John Smith');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: holder });
    const rows = {
      no_jurisdiction: named('Ann One', { raw: { jurisdiction_text: 'Nowhere Parish' } }),
      no_office: named('Ann Two', { raw: { office_text: 'Harbor Master' } }),
      ambiguous_office: named('Ann Three', { raw: { jurisdiction_text: 'Twin County' } }),
      no_election: named('Ann Four', { raw: { election_date: '2028-11-07' } }),
      queue: named('Jon Smith'),
    };
    const { result } = await run(Object.values(rows));
    expect(result.match.queued).toBe(5);
    for (const [reason, row] of Object.entries(rows)) {
      const unmatched = await unmatchedOf(row.filing_key);
      expect(unmatched?.reason).toBe(reason);
      if (reason !== 'queue') {
        expect(unmatched?.suggested).toBeNull();
      }
    }
    const queued = await unmatchedOf(rows.queue.filing_key);
    expect(queued?.suggested).toEqual([
      {
        person_id: holder,
        office_id: zz.officeId,
        election_id: zz.electionId,
        score: expect.closeTo(0.6154, 3) as unknown,
        reasons: ['name_similar_in_jurisdiction', 'same_office_last_similar'],
      },
    ]);
    const [stored] = await db.execute<{
      kind: string;
      source: string;
      state: string;
      raw: unknown;
    }>(
      sql`select kind, source, state, raw from unmatched_filings where filing_key = ${rows.no_office.filing_key}`,
      'objects',
    );
    expect(stored).toEqual({
      kind: 'filing',
      source: 'zz-list',
      state: 'ZZ',
      raw: rows.no_office.raw,
    });
  });

  it('a created person has the filing origin and the slug, and the nickname alias is stored', async () => {
    const row = named('Robert "Bob" Smith');
    await run([row]);
    const sourceKey = `filing:${row.filing_key}`;
    const [person] = await db.execute(
      sql`select id, source_key, slug, name, first_name, last_name, origin from people`,
      'objects',
    );
    expect(person).toEqual({
      id: civicId('people', sourceKey),
      source_key: sourceKey,
      slug: personSlug('Robert "Bob" Smith', sourceKey),
      name: 'Robert "Bob" Smith',
      first_name: 'Robert',
      last_name: 'Smith',
      origin: { created_by: 'filing', key: row.filing_key, datasets: [] },
    });
    const aliases = await db.execute<{ alias: string }>(
      sql`select alias from person_aliases order by alias`,
      'objects',
    );
    expect(aliases.map((a) => a.alias)).toEqual(['Bob Smith', 'Robert "Bob" Smith']);
  });

  it('every write records bundle_changes with its row_key', async () => {
    const known = named('Kate Known');
    await run([known]);
    const fresh = named('Nina New');
    const queued = named('Quinn Queued', { raw: { office_text: 'Harbor Master' } });
    const update = named('Kate Known', { raw: { status: 'qualified' } });
    expect(update.filing_key).toBe(known.filing_key);
    const { bundleId } = await run([update, fresh, queued], { now: LATER });
    const changes = await db.execute<{
      table_name: string;
      row_key: Record<string, string>;
      op: string;
      before: Record<string, unknown> | null;
    }>(
      sql`select table_name, row_key, op, before from bundle_changes
          where bundle_id = ${bundleId}::uuid order by id`,
      'objects',
    );
    const knownCandidacy = await candidacyOf(known.filing_key);
    const freshPerson = civicId('people', `filing:${fresh.filing_key}`);
    expect(changes).toEqual([
      {
        table_name: 'candidacy_filings',
        row_key: { filing_key: known.filing_key },
        op: 'update',
        before: {
          status: 'filed',
          source_url: LIST_URL,
          last_seen_at: expect.stringMatching(/^2027-01-15T18:00:00/) as unknown,
          gone_at: null,
          missed_at: null,
        },
      },
      { table_name: 'people', row_key: { id: freshPerson }, op: 'insert', before: null },
      {
        table_name: 'candidacies',
        row_key: { id: civicId('candidacies', fresh.filing_key) },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'candidacy_filings',
        row_key: { filing_key: fresh.filing_key },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'person_aliases',
        row_key: { person_id: freshPerson, alias: 'Nina New' },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'unmatched_filings',
        row_key: { id: civicId('unmatched_filings', queued.filing_key) },
        op: 'insert',
        before: null,
      },
      {
        table_name: 'candidacies',
        row_key: { id: knownCandidacy?.id ?? '' },
        op: 'update',
        before: {
          status: 'filed',
          status_history: [{ status: 'filed', on: TODAY, source_url: LIST_URL }],
        },
      },
    ]);
    expect(knownCandidacy?.status).toBe('qualified');
  });

  it('stats.matched_at and stats.match are written and staged rows are deleted', async () => {
    const { bundleId, result } = await run([named('Jane Filer')], {
      sources: [fullSource('zz-list', 'ZZ', 1)],
    });
    const [bundle] = await db.execute<{ status: string; matched_at: unknown; match: unknown }>(
      sql`select status, stats -> 'matched_at' as matched_at, stats -> 'match' as match
          from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(bundle).toEqual({
      status: 'loaded',
      matched_at: NOW.toISOString(),
      match: result.match,
    });
    expect(Object.keys(result.match)).toEqual([
      'known',
      'matched',
      'created',
      'queued',
      'gone',
      'results_closed',
      'skipped',
    ]);
    expect(
      await count(
        sql`select count(*)::int as n from staging.bundle_rows where bundle_id = ${bundleId}::uuid`,
      ),
    ).toBe(0);
  });

  it('no output holds an address-shaped value', async () => {
    await personNamed('John Smith');
    const { result } = await run([
      named('Jane Filer'),
      named('Jon Smith'),
      named('Ann Four', { raw: { office_text: 'Harbor Master' } }),
    ]);
    const tables = [
      'people',
      'person_aliases',
      'candidacies',
      'candidacy_filings',
      'unmatched_filings',
      'bundle_changes',
    ];
    const strings: string[] = [JSON.stringify(result)];
    for (const table of tables) {
      const rows = await db.execute<{ row: unknown }>(
        sql`select to_jsonb(t) as row from ${sql.identifier(table)} t`,
        'objects',
      );
      for (const row of rows) {
        strings.push(JSON.stringify(row.row));
      }
    }
    const collect = (value: unknown): string[] =>
      typeof value === 'string'
        ? [value]
        : Array.isArray(value)
          ? value.flatMap(collect)
          : value !== null && typeof value === 'object'
            ? Object.values(value).flatMap(collect)
            : [];
    const values = strings.flatMap((s) => collect(JSON.parse(s)));
    expect(values.length).toBeGreaterThan(10);
    expect(values.filter((v) => looksPersonal(v))).toEqual([]);
  });

  it('the written tables are analyzed', async () => {
    const [start] = await db.execute<{ at: string }>(
      sql`select clock_timestamp()::text as at`,
      'objects',
    );
    await run([named('Fixture Ashdown')]);
    const rows = await db.execute<{ relname: string }>(
      sql`select relname from pg_stat_user_tables
          where relname in ('candidacies', 'candidacy_filings', 'unmatched_filings', 'people', 'person_aliases')
            and last_analyze >= ${start?.at ?? 'infinity'}::timestamptz
          order by relname`,
      'objects',
    );
    expect(rows.map((row) => row.relname)).toEqual([
      'candidacies',
      'candidacy_filings',
      'people',
      'person_aliases',
      'unmatched_filings',
    ]);
  });

  it('no score.offices is enqueued', async () => {
    // Two filers whose first initials differ, so the second is not queued against the first.
    await run([named('Jane Filer'), named('Pat Doe')]);
    expect(sent).toEqual(['notify.event', 'notify.event']);
    expect(
      await count(sql`select count(*)::int as n from pgboss.job where name = 'score.offices'`),
    ).toBe(0);
  });
});

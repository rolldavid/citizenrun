import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NOT_SCORED_COLUMNS, SCORED_OFFICE_META, SCORE_LIST_KEY } from '@citizenrun/db/bundle';
import {
  captureLogs,
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import type { FixtureRows } from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { civicId, electionKey, filingTrackKey, officePowerKey } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { createScoreOfficesJob, scoreOffices } from './offices.ts';

// J-score.offices after a load: the offices whose scoring inputs the load changed, kept in
// offices_to_score until they are scored (D-1140).

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const LISTED = { scope: 'offices', reason: 'bundle' } as const;
const FULL = { scope: 'all', reason: 'nightly' } as const;
const TIMEOUT = 120_000;

type Row = Record<string, unknown>;

const slugOf = (n: number): string => `zz-fixture-seat-${String(n).padStart(3, '0')}`;

/** The proof of one value of an office, read on `day`. */
const proof = (day: string): Row => ({
  source_url: 'https://example.test/fixture-fee',
  quote: 'Fixture fee of 100 dollars.',
  confidence: 'medium',
  checked_at: `${day}T00:00:00.000Z`,
});

/** The ZZ bundle: 30 seats, each with a past result, the last three in places of their own. */
function firstEdition(): FixtureRows {
  const files = zzBundle({ today: TODAY, offices: 30, results: 1 });
  const [state, , , cedar, water] = files.jurisdictions ?? [];
  const [stateDistrict, , , cedarDistrict, waterDistrict] = files.districts ?? [];
  for (const [n, place, district] of [
    [28, water, waterDistrict],
    [29, cedar, cedarDistrict],
    [30, state, stateDistrict],
  ] as const) {
    Object.assign(rowOf(files, 'offices', slugOf(n)), {
      jurisdiction_key: place?.['source_key'],
      district_key: district?.['source_key'],
    });
  }
  Object.assign(rowOf(files, 'offices', slugOf(19)), {
    filing_fee_cents: 10_000,
    field_meta: { filing_fee_cents: proof('2027-01-10') },
  });
  Object.assign(rowOf(files, 'offices', slugOf(21)), {
    where_to_file: 'Fixture office of the clerk',
    field_meta: { where_to_file: proof('2027-01-10') },
  });
  // The votes of these have a stated day, so they are next votes.
  for (const row of rowsOf(files, 'elections')) {
    if ([5, 6, 7].map(slugOf).includes(String(row['office_key']))) {
      row['field_meta'] = { election_date: proof('2027-01-10') };
    }
  }
  return files;
}

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Row[] {
  const rows = files[file];
  if (rows === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return rows;
}

function rowOf(files: FixtureRows, file: keyof FixtureRows, key: unknown): Row {
  const row = rowsOf(files, file).find(
    (each) => each['source_key'] === key || each['office_key'] === key,
  );
  if (row === undefined) {
    throw new Error(`No ${file} row ${String(key)}.`);
  }
  return row;
}

let minute = 0;

/** Loads the rows as the next full edition. */
async function load(files: FixtureRows): Promise<void> {
  minute += 1;
  const { result } = await loadFixture(
    getTestDb(),
    {
      version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
      files: structuredClone(files),
      geometry: zzGeometry(),
    },
    { now: NOW, approved: true },
  );
  expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect(result.status).toBe('loaded');
}

/** The slugs of the offices that wait. */
async function waiting(): Promise<string[]> {
  const rows = await getTestDb().execute<{ slug: string }>(
    sql`select o.slug from offices_to_score q join offices o on o.id = q.office_id order by o.slug`,
    'objects',
  );
  return rows.map((row) => row.slug);
}

/** Every stored score of every live office. */
async function scores(): Promise<Row[]> {
  return getTestDb().execute<Row>(
    sql`select slug, scale, pivot, term_factor, ease, ease_inputs, ease_confidence, entrenched,
               decided_in, votes_to_win, votes_low, votes_high, votes_estimated, effort, rank_base,
               next_election_id, next_filing_deadline, pay_sort_cents, pay_sort_basis,
               term_pay_cents, effective_hourly_cents, pay_factor, relevance_basis,
               confidence_factor, overall_base, retention_only
        from offices where retired_at is null order by slug`,
    'objects',
  );
}

async function openingOrder(): Promise<Row[]> {
  return getTestDb().execute<Row>(
    sql`select place, office_id, created_at::text as at from office_opening_order order by place`,
    'objects',
  );
}

/** The stored day of the next vote on the seat `n`, null for none. */
async function nextVoteOf(n: number): Promise<string | null> {
  const [row] = await getTestDb().execute<{ day: string }>(
    sql`select v.vote_on::text as day from office_next_votes v join offices o on o.id = v.office_id
        where o.slug = ${slugOf(n)}`,
    'objects',
  );
  return row?.day ?? null;
}

/** Stands for the orders an earlier full pass made: one of 24 places needs more kinds of office. */
async function haveOpeningOrder(): Promise<void> {
  await getTestDb().execute(
    sql`insert into office_level_order (level, place, office_id)
        select 'local', 1, id from offices where slug = ${slugOf(20)} on conflict do nothing`,
  );
  await getTestDb().execute(
    sql`insert into office_opening_order (place, office_id)
        select 1, id from offices where slug = ${slugOf(20)} on conflict do nothing`,
  );
  await getTestDb().execute(
    sql`insert into office_bucket_order (bucket, place, office_id)
        select 'complete', 1, id from offices where slug = ${slugOf(20)} on conflict do nothing`,
  );
}

const score = (
  payload: JobPayload<'score.offices'>,
  overrides: Parameters<typeof runJob>[2] = {},
): Promise<RunJobResult> =>
  runJob(scoreOffices, payload, { clock: new FakeClock(NOW), ...overrides });

function lastRun(): Row | undefined {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'score.offices.done')
    .at(-1)?.parsed;
}

/** The first edition loaded and scored whole, with no job left. */
async function scoredFirstEdition(): Promise<FixtureRows> {
  const files = firstEdition();
  await load(files);
  expect((await score(FULL)).outcome).toBe('completed');
  expect(await waiting()).toEqual([]);
  await haveOpeningOrder();
  await getTestDb().execute(sql`delete from pgboss.job where name = 'score.offices'`);
  return files;
}

const DAY_MS = 86_400_000;
const plusDays = (days: number): string =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

beforeEach(async () => {
  minute = 0;
  await resetStorage();
});

describe('the offices of a load', () => {
  it(
    'are those whose holder, result, contest, pay, powers or place changed, scored as a full pass would',
    { timeout: TIMEOUT },
    async () => {
      const files = await scoredFirstEdition();
      const next = structuredClone(files);
      const office = (n: number): Row => rowOf(next, 'offices', slugOf(n));
      const general = (n: number): string => electionKey(slugOf(n), plusDays(200), 'general', null);
      const primary = (n: number): string => electionKey(slugOf(n), plusDays(140), 'primary', null);
      const without = (file: keyof FixtureRows, drop: (row: Row) => boolean): void => {
        next[file] = rowsOf(next, file).filter((row) => !drop(row));
      };

      // 1: another person holds the seat. 2: what is known of the holder. 17: no holder any more.
      const holder = rowOf(next, 'officeholders', slugOf(1));
      const other = rowOf(next, 'officeholders', slugOf(18));
      holder['person_key'] = other['person_key'];
      holder['source_key'] = `${String(holder['source_key'])}-next`;
      rowOf(next, 'officeholders', slugOf(2))['term_limited'] = true;
      without('officeholders', (row) => row['office_key'] === slugOf(17));
      // 3: a corrected count. 4: another result.
      Object.assign(rowOf(next, 'results', slugOf(3)), {
        winner_votes: 700,
        total_votes: 1100,
        margin_votes: 300,
      });
      const newer = structuredClone(rowOf(next, 'results', slugOf(4)));
      newer['election_date'] = plusDays(-400);
      newer['source_key'] = electionKey(slugOf(4), plusDays(-400), 'general', null);
      rowsOf(next, 'results').push(newer);
      // 5: the general on another day. 6: another last day to file. 7: a track taken away.
      const moved = electionKey(slugOf(5), plusDays(210), 'general', null);
      Object.assign(rowOf(next, 'elections', general(5)), {
        source_key: moved,
        election_date: plusDays(210),
      });
      Object.assign(rowOf(next, 'filing_tracks', filingTrackKey(general(5), 'nonpartisan')), {
        source_key: filingTrackKey(moved, 'nonpartisan'),
        election_key: moved,
      });
      rowOf(next, 'filing_tracks', filingTrackKey(primary(6), 'nonpartisan'))['closes_on'] =
        plusDays(50);
      without('filing_tracks', (row) => row['election_key'] === primary(7));
      // 8: the pay. 9: the fee and its proof. 10 and 11: the powers. 14: the seats.
      Object.assign(office(8), {
        pay_annual_cents: 5_000_000,
        pay_kind: 'salary',
        pay_amount_cents: 5_000_000,
        pay_period: 'year',
      });
      Object.assign(office(9), {
        filing_fee_cents: 10_000,
        field_meta: { filing_fee_cents: proof(TODAY) },
      });
      // 19: the fee as it was, its page read again. 21: the same of what no score reads.
      office(19)['field_meta'] = { filing_fee_cents: proof(TODAY) };
      office(21)['field_meta'] = { where_to_file: proof(TODAY) };
      rowOf(next, 'office_powers', slugOf(10))['relevance'] = 1;
      rowsOf(next, 'office_powers').push({
        ...rowOf(next, 'office_powers', slugOf(11)),
        source_key: officePowerKey(slugOf(11), 'rent-tenant-rules'),
        power_id: 'rent-tenant-rules',
      });
      office(14)['seats'] = 2;
      // 22: how many terms the law allows. 23: the name of its holder.
      office(22)['term_limit_terms'] = 2;
      const named = rowOf(next, 'officeholders', slugOf(23))['person_key'];
      Object.assign(rowOf(next, 'people', named), {
        name: 'Fixture Renamed',
        first_name: 'Fixture',
        last_name: 'Renamed',
      });
      // 12 and 13: what no score reads. 15: an office taken away. 31: a new one.
      office(12)['title'] = 'Fixture Seat 012, renamed';
      office(13)['where_to_file'] = 'Fixture office of the clerk';
      for (const file of [
        'offices',
        'office_powers',
        'elections',
        'officeholders',
        'results',
      ] as const) {
        without(
          file,
          (row) => row['source_key'] === slugOf(15) || row['office_key'] === slugOf(15),
        );
      }
      without('filing_tracks', (row) => String(row['election_key']).startsWith(slugOf(15)));
      rowsOf(next, 'offices').push({
        ...office(16),
        source_key: slugOf(31),
        slug: slugOf(31),
        title: 'Fixture Seat 031',
      });
      const holderOf16 = rowOf(next, 'officeholders', slugOf(16));
      rowsOf(next, 'officeholders').push({
        ...holderOf16,
        source_key: `${String(holderOf16['source_key'])}-next`,
        office_key: slugOf(31),
      });
      // 28: its district's adults. 29: its place's time zone. 30: its district's registered voters.
      const place = (n: number, file: 'districts' | 'jurisdictions'): Row =>
        rowOf(next, file, office(n)[file === 'districts' ? 'district_key' : 'jurisdiction_key']);
      place(28, 'districts')['population_18'] = 40_000;
      place(29, 'jurisdictions')['timezone'] = 'America/Chicago';
      // 13: what the budget of its place is, which no score reads.
      Object.assign(place(13, 'jurisdictions'), {
        budget_cents: 100_000_000,
        budget_year: 2024,
        budget_basis: 'census_total_expenditure',
      });
      next.district_registrations = [
        {
          source_key: `${String(office(30)['district_key'])}|2026-11-01|state_statistics`,
          district_key: office(30)['district_key'],
          as_of: '2026-11-01',
          registered: 30_000,
          active: null,
          basis: 'state_statistics',
          source_url: 'https://example.test/fixture-register',
          quote: null,
          checked_at: `${TODAY}T00:00:00.000Z`,
        },
      ];
      await load(next);

      const changed = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 17, 19, 22, 23, 28, 29, 30, 31].map(
        slugOf,
      );
      expect(await waiting()).toEqual(changed);
      const before = await scores();
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'offices', offices: changed.length });
      expect(await waiting()).toEqual([]);

      const after = await scores();
      // The comparison is of something: the new office and the paid one have new values.
      const of = (rows: Row[], n: number) => rows.find((row) => row['slug'] === slugOf(n));
      expect(of(before, 31)?.['scale']).toBeNull();
      expect(of(after, 31)?.['scale']).not.toBeNull();
      expect(of(after, 8)?.['pay_sort_cents']).not.toEqual(of(before, 8)?.['pay_sort_cents']);
      expect((await score(FULL)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'all', offices: 30, updated: 0 });
      expect(await scores()).toEqual(after);
    },
  );

  it('names every column the scoring query reads', async () => {
    const source = await readFile(
      fileURLToPath(new URL('./offices-inputs.ts', import.meta.url)),
      'utf8',
    );
    const query = /async function readOffices[\s\S]*?\n}\n/.exec(source)?.[0] ?? '';
    // The rule for an open seat reads columns of the office and its place too.
    const rule = await readFile(
      fileURLToPath(new URL('../../../../../packages/db/src/sql/open-seat.ts', import.meta.url)),
      'utf8',
    );
    const read = (alias: string): string[] => [
      ...new Set(
        [...`${query}${rule}`.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, 'g'))].map(
          (m) => m[1] ?? '',
        ),
      ),
    ];
    for (const [alias, table] of [
      ['o', 'offices'],
      ['d', 'districts'],
      ['j', 'jurisdictions'],
    ] as const) {
      const columns = read(alias).filter((name) => name !== 'field_meta');
      expect(columns.length, table).toBeGreaterThan(2);
      const left: readonly string[] = NOT_SCORED_COLUMNS[table];
      expect(
        columns.filter((name) => left.includes(name)),
        table,
      ).toEqual([]);
    }
    const proofs = [...query.matchAll(/o\.field_meta -> '(\w+)'/g)].map((m) => m[1] ?? '');
    expect(proofs.sort()).toEqual([...SCORED_OFFICE_META].sort());
  });
});

describe('two waiting lists', () => {
  /** Another edition with the pay of seat `n` changed. */
  async function loadPayOf(files: FixtureRows, n: number): Promise<void> {
    Object.assign(rowOf(files, 'offices', slugOf(n)), {
      pay_annual_cents: 1_000_000 * n,
      pay_kind: 'salary',
      pay_amount_cents: 1_000_000 * n,
      pay_period: 'year',
    });
    await load(files);
  }

  /** The seats whose stored pay of the ranking is the one loaded. */
  async function paid(): Promise<string[]> {
    const rows = await getTestDb().execute<{ slug: string }>(
      sql`select slug from offices where pay_sort_cents = pay_annual_cents order by slug`,
      'objects',
    );
    return rows.map((row) => row.slug);
  }

  it('are one: the send the queue drops loses no office', { timeout: TIMEOUT }, async () => {
    const files = await scoredFirstEdition();
    await loadPayOf(files, 3);
    await loadPayOf(files, 4);
    const jobs = await peekQueue('score.offices');
    expect(jobs.map((job) => [job.data, job.singletonKey])).toEqual([[LISTED, SCORE_LIST_KEY]]);
    expect(await waiting()).toEqual([slugOf(3), slugOf(4)]);
    const ran = await runQueued({ queues: ['score.offices'], clock: new FakeClock(NOW) });
    expect(ran.map((job) => job.outcome)).toEqual(['completed']);
    expect(await paid()).toEqual([slugOf(3), slugOf(4)]);
  });

  it(
    'a load during a run or its wait to try again sends another job',
    { timeout: TIMEOUT },
    async () => {
      const files = await scoredFirstEdition();
      await loadPayOf(files, 3);
      await getTestDb().execute(
        sql`update pgboss.job set state = 'active', started_on = now() where name = 'score.offices'`,
      );
      await loadPayOf(files, 4);
      expect((await peekQueue('score.offices')).map((job) => job.data)).toContainEqual(LISTED);
      const [count] = await getTestDb().execute<{ n: number }>(
        sql`select count(*)::int as n from pgboss.job where name = 'score.offices' and state = 'created'`,
        'objects',
      );
      expect(count?.n).toBe(1);
      expect(await waiting()).toEqual([slugOf(3), slugOf(4)]);
    },
  );

  it('a run that fails keeps what it had not scored', { timeout: TIMEOUT }, async () => {
    const db = getTestDb();
    const files = await scoredFirstEdition();
    for (const n of [3, 4, 5]) {
      await loadPayOf(files, n);
    }
    // One office a batch: the first is scored, then the worker shuts down.
    let asked = 0;
    const signal = {
      get aborted(): boolean {
        asked += 1;
        return asked > 1;
      },
    } as AbortSignal;
    const oneByOne = createScoreOfficesJob({ batchSize: 1 });
    const stopped = await runJob(oneByOne, LISTED, { clock: new FakeClock(NOW), signal });
    expect(stopped.error).toBeInstanceOf(RetryableJobError);
    expect(await paid()).toHaveLength(1);
    expect(await waiting()).toHaveLength(2);
    expect([...(await paid()), ...(await waiting())].sort()).toEqual([3, 4, 5].map(slugOf));

    // A write that fails gives the offices of its batch back.
    await db.execute(
      sql`alter table offices add constraint fixture_no_pay check (pay_sort_cents is null) not valid`,
    );
    try {
      expect((await score(LISTED)).outcome).toBe('failed');
      expect(await waiting()).toHaveLength(2);
    } finally {
      await db.execute(sql`alter table offices drop constraint fixture_no_pay`);
    }
    expect((await score(LISTED)).outcome).toBe('completed');
    expect(await paid()).toEqual([3, 4, 5].map(slugOf));
    expect(await waiting()).toEqual([]);
  });

  it('a list that waits for the lock never takes the place of a full pass', async () => {
    const db = getTestDb();
    const busy = await withCivicLock(db, async () => {
      await score(LISTED);
      await score(LISTED);
      await score(FULL);
      await score(FULL);
    });
    expect(busy.ran).toBe(true);
    const jobs = await peekQueue('score.offices');
    expect(jobs.map((job) => [job.data, job.singletonKey])).toHaveLength(2);
    expect(jobs.map((job) => [job.data, job.singletonKey])).toEqual(
      expect.arrayContaining([
        [LISTED, SCORE_LIST_KEY],
        [FULL, null],
      ]),
    );
  });
});

describe('a list while a full pass waits', () => {
  type Waiting = { state?: 'created' | 'retry' | 'active' | 'failed'; seconds?: number };

  /** A pass over all offices that met a busy civic lock, starting in `seconds`, in the given state. */
  async function fullPassWaits(
    reason: 'nightly' | 'revert' | 'manual' = 'nightly',
    { state = 'created', seconds = 0 }: Waiting = {},
  ): Promise<void> {
    await withCivicLock(getTestDb(), () => score({ scope: 'all', reason }));
    await getTestDb().execute(
      sql`update pgboss.job
          set state = ${state}::pgboss.job_state, start_after = now() + make_interval(secs => ${seconds}::int)
          where name = 'score.offices' and data ->> 'scope' = 'all'`,
    );
  }

  /** The first edition scored whole, and a second one that lists seat 3. */
  async function oneListed(): Promise<void> {
    const files = await scoredFirstEdition();
    rowOf(files, 'offices', slugOf(3))['seats'] = 2;
    await load(files);
    await getTestDb().execute(
      sql`delete from pgboss.job where name in ('score.offices', 'tiles.prewarm')`,
    );
    expect(await waiting()).toEqual([slugOf(3)]);
  }

  const eventsOf = (name: string): Row[] =>
    captureLogs()
      .lines.map((line): Row => line.parsed)
      .filter((line) => line['event'] === name);

  it(
    'leaves the work to it: one log line, the list untouched, and one pre-warm at the end',
    { timeout: TIMEOUT },
    async () => {
      await oneListed();
      await fullPassWaits();
      const before = await scores();
      const done = eventsOf('score.offices.done').length;
      const left = await score(LISTED);
      expect(left.outcome).toBe('completed');
      expect(await peekQueue('tiles.prewarm')).toEqual([]);
      expect((await peekQueue('score.offices')).map((job) => job.data)).toEqual([FULL]);
      expect(eventsOf('score.offices.left_to_full_pass')).toEqual([
        expect.objectContaining({ reason: 'bundle' }),
      ]);
      expect(eventsOf('score.offices.done')).toHaveLength(done);
      expect(await waiting()).toEqual([slugOf(3)]);
      expect(await scores()).toEqual(before);

      const ran = await runQueued({ queues: ['score.offices'], clock: new FakeClock(NOW) });
      expect(ran.map((job) => job.outcome)).toEqual(['completed']);
      expect(lastRun()).toMatchObject({ scope: 'all', offices: 30 });
      expect(await waiting()).toEqual([]);
      expect(await peekQueue('tiles.prewarm')).toHaveLength(1);
      expect(await peekQueue('score.offices')).toEqual([]);
    },
  );

  it.each([
    ['deferred by the civic lock', 'nightly', { seconds: 120 }],
    ['waiting to try again', 'nightly', { state: 'retry', seconds: 600 }],
    ['of a revert', 'revert', {}],
    ['of an admin', 'manual', {}],
  ] as const)('leaves the work to a full pass %s', { timeout: TIMEOUT }, async (_, reason, job) => {
    await oneListed();
    await fullPassWaits(reason, job);
    expect((await score(LISTED)).outcome).toBe('completed');
    expect(eventsOf('score.offices.left_to_full_pass')).toHaveLength(1);
    expect(await waiting()).toEqual([slugOf(3)]);
  });

  it.each([
    ['that starts much later', { state: 'retry', seconds: 1200 }],
    ['that failed for good', { state: 'failed' }],
  ] as const)('is scored beside a full pass %s', { timeout: TIMEOUT }, async (_, job) => {
    await oneListed();
    await fullPassWaits('nightly', job);
    expect((await score(LISTED)).outcome).toBe('completed');
    expect(lastRun()).toMatchObject({ scope: 'offices', offices: 1 });
    expect(await waiting()).toEqual([]);
  });

  it(
    'leaves it also while the lock is busy, and is not sent again',
    { timeout: TIMEOUT },
    async () => {
      await oneListed();
      await fullPassWaits();
      await withCivicLock(getTestDb(), async () => {
        expect((await score(LISTED)).outcome).toBe('completed');
      });
      expect((await peekQueue('score.offices')).map((job) => job.data)).toEqual([FULL]);
    },
  );

  it('never makes a full pass step back for it', { timeout: TIMEOUT }, async () => {
    await oneListed();
    await withCivicLock(getTestDb(), () => score(LISTED));
    expect(await peekQueue('score.offices')).toHaveLength(1);
    expect((await score(FULL)).outcome).toBe('completed');
    expect(lastRun()).toMatchObject({ scope: 'all', offices: 30 });
    expect(await waiting()).toEqual([]);
  });

  it(
    'the offices of a full pass that fails stay listed, and the next list takes them',
    { timeout: TIMEOUT },
    async () => {
      const db = getTestDb();
      await oneListed();
      await fullPassWaits();
      expect((await score(LISTED)).outcome).toBe('completed');
      // The worker shuts down before the first batch.
      const signal = AbortSignal.abort();
      expect((await score(FULL, { signal })).error).toBeInstanceOf(RetryableJobError);
      expect(await waiting()).toEqual([slugOf(3)]);
      await db.execute(sql`delete from pgboss.job where name = 'score.offices'`);
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'offices', offices: 1 });
      expect(await waiting()).toEqual([]);
    },
  );

  it(
    'a database with no opening order yet does not wait for it',
    { timeout: TIMEOUT },
    async () => {
      await load(firstEdition());
      await getTestDb().execute(sql`delete from pgboss.job where name = 'score.offices'`);
      await fullPassWaits();
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'all', offices: 30 });
    },
  );
});

describe('what the full pass alone makes', () => {
  it('a scoped run leaves the order the office list opens with', { timeout: TIMEOUT }, async () => {
    const files = await scoredFirstEdition();
    const order = await openingOrder();
    expect(order).toHaveLength(1);
    rowOf(files, 'offices', slugOf(3))['seats'] = 2;
    await load(files);
    expect((await score(LISTED)).outcome).toBe('completed');
    expect(lastRun()).toMatchObject({ scope: 'offices', offices: 1 });
    expect(await openingOrder()).toEqual(order);
    // The full pass decides it again: these seats are of one kind and one state, so it has none.
    expect((await score(FULL)).outcome).toBe('completed');
    expect(await openingOrder()).toEqual([]);
  });

  it(
    'a scoped run stores the next votes of its offices, and the full pass drops those of offices that are gone',
    { timeout: TIMEOUT },
    async () => {
      const files = await scoredFirstEdition();
      const [first, second] = [await nextVoteOf(5), await nextVoteOf(6)];
      expect(first).not.toBeNull();
      const gone = plusDays(1);
      await getTestDb().execute(
        sql`update office_next_votes v set vote_on = ${gone}::date from offices o
            where o.id = v.office_id and o.slug in (${slugOf(5)}, ${slugOf(6)}, ${slugOf(7)})`,
      );
      rowOf(files, 'offices', slugOf(5))['seats'] = 2;
      await load(files);
      await getTestDb().execute(
        sql`update offices set retired_at = now() where slug = ${slugOf(7)}`,
      );
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'offices', offices: 1 });
      expect([await nextVoteOf(5), await nextVoteOf(6), await nextVoteOf(7)]).toEqual([
        first,
        gone,
        gone,
      ]);
      expect((await score(FULL)).outcome).toBe('completed');
      expect([await nextVoteOf(5), await nextVoteOf(6), await nextVoteOf(7)]).toEqual([
        first,
        second,
        null,
      ]);
    },
  );

  it.each(['office_opening_order', 'office_level_order', 'office_bucket_order'])(
    'a load is scored by a full pass while %s alone is empty',
    { timeout: TIMEOUT },
    async (table) => {
      const files = await scoredFirstEdition();
      await getTestDb().execute(sql`delete from ${sql.identifier(table)}`);
      rowOf(files, 'offices', slugOf(3))['seats'] = 2;
      await load(files);
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'all', offices: 30 });
    },
  );

  it(
    'with no order yet the first load is scored by a full pass',
    { timeout: TIMEOUT },
    async () => {
      await load(firstEdition());
      await getTestDb().execute(
        sql`delete from offices_to_score where office_id = ${civicId('offices', slugOf(1))}::uuid`,
      );
      expect((await score(LISTED)).outcome).toBe('completed');
      expect(lastRun()).toMatchObject({ scope: 'all', offices: 30 });
      expect(await waiting()).toEqual([]);
    },
  );

  it(
    'a full pass empties the list, also of offices retired since',
    { timeout: TIMEOUT },
    async () => {
      const db = getTestDb();
      await load(firstEdition());
      await db.execute(sql`update offices set retired_at = now() where slug = ${slugOf(1)}`);
      expect(await waiting()).toHaveLength(30);
      expect((await score(FULL)).outcome).toBe('completed');
      expect(await waiting()).toEqual([]);

      // A scoped run passes over one, and goes on with the rest.
      await haveOpeningOrder();
      await db.execute(
        sql`insert into offices_to_score (office_id) select id from offices where slug in (${slugOf(1)}, ${slugOf(2)}, ${slugOf(3)})`,
      );
      const oneByOne = createScoreOfficesJob({ batchSize: 1 });
      expect((await runJob(oneByOne, LISTED, { clock: new FakeClock(NOW) })).outcome).toBe(
        'completed',
      );
      expect(lastRun()).toMatchObject({ scope: 'offices', offices: 2 });
      expect(await waiting()).toEqual([]);
    },
  );
});

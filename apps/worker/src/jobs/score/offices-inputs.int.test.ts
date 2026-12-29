import {
  captureStatements,
  getTestDb,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertMoneyScope,
  insertMoneyWinBenchmark,
  insertOffice,
  insertOfficePower,
  insertOfficeholder,
  insertResult,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { benchmarkGroupOf, loadScoringBatch, measuredTurnoutOf } from './offices-inputs.ts';
import type { ResultRow, ScoringBatch } from './offices-inputs.ts';

// loadScoringBatch: the rows J-score.offices scores, read in six set queries.

const NOW = new Date('2027-11-15T18:00:00.000Z');
const CHECKED_AT = '2027-01-04T00:00:00.000Z';

function meta(input: string): Record<string, unknown> {
  return {
    source_url: `https://example.test/fixture-${input}`,
    quote: 'Fixture quote.',
    confidence: 'high',
    checked_at: CHECKED_AT,
  };
}

function load(afterId: string | null, limit: number): Promise<ScoringBatch> {
  return getTestDb().transaction((tx) =>
    loadScoringBatch(tx, { afterId, limit, now: NOW, votesModels: null }),
  );
}

function entryOf(
  batch: ScoringBatch,
  officeId: string,
): NonNullable<ReturnType<ScoringBatch['inputs']['get']>> {
  const entry = batch.inputs.get(officeId);
  if (entry === undefined) {
    throw new Error('No entry for the office.');
  }
  return entry;
}

describe('loadScoringBatch', () => {
  it('reads every input of an office in the forms scoring takes', async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, {
      timezone: 'America/Chicago',
      population: 250_000,
    });
    const district = await insertDistrict(db, {
      jurisdictionId: jurisdiction.id,
      population: 100_000,
      population18: 76_000,
      lean: '-12.5',
      leanBasis: 'precinct',
      fieldMeta: { lean: meta('lean'), population_18: meta('population') },
    });
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      officeTypeId: 'city-council',
      partisan: true,
      seats: 3,
      bodySize: 7,
      seatsUpNext: 3,
      vacantSeatsUpNext: 0,
      termYears: '2.5',
      electorate: 1_200,
      signaturesRequired: 500,
      filingFeeCents: 150_000,
      fieldMeta: {
        signatures_required: meta('signatures'),
        filing_fee_cents: meta('fee'),
        vacant_seats_up_next: meta('vacancy'),
      },
    });
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: '2028-11-07',
      kind: 'general',
      turnoutClass: 'presidential_general',
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: '2027-11-01',
      closesOn: '2027-12-05',
      closesTime: '17:00',
      sourceUrl: 'https://example.test/fixture-track',
      checkedAt: new Date(CHECKED_AT),
    });
    const result = await insertResult(db, {
      officeId: office.id,
      electionDate: '2027-11-02',
      kind: 'general',
      turnoutClass: 'odd_year_general',
      totalVotes: 3_700,
      winnerVotes: 1_850,
      marginVotes: 296,
      contested: true,
      certified: true,
      sourceUrl: 'https://example.test/fixture-result',
      checkedAt: new Date(CHECKED_AT),
    });
    const holder = await insertOfficeholder(db, {
      officeId: office.id,
      since: '2020-01-06',
      seatUpNext: true,
      termLimited: false,
      notRunning: false,
      cashOnHandCents: 12_500_000,
      cashAsOf: '2027-09-30',
      cashSourceUrl: 'https://example.test/fixture-cash',
    });

    const batch = await load(null, 10);
    expect(batch.offices.map((row) => row.id)).toEqual([office.id]);
    const entry = entryOf(batch, office.id);
    expect(entry.zone).toBe('America/Chicago');
    expect(entry.storedNextElectionId).toBeNull();
    const proof = (input: string): { sourceUrl: string; checkedAt: string } => ({
      sourceUrl: `https://example.test/fixture-${input}`,
      checkedAt: CHECKED_AT,
    });
    expect(entry.input).toEqual({
      officeTypeId: 'city-council',
      partisan: true,
      placeholder: false,
      seats: 3,
      seatsKnown: true,
      bodySize: 7,
      seatsUpNext: 3,
      termYears: 2.5,
      vacantSeatsUpNext: 0,
      districtPopulation: 100_000,
      jurisdictionPopulation: 250_000,
      population18: 76_000,
      geometryQuality: 'exact',
      electorateKind: 'public',
      electorateCount: 1_200,
      leanPoints: -12.5,
      leanBasis: 'precinct',
      signaturesRequired: 500,
      filingFeeCents: 150_000,
      notarizationCents: null,
      requiredAdsCents: null,
      elections: [
        {
          id: election.id,
          electionDate: '2028-11-07',
          kind: 'general',
          party: null,
          filingOpens: '2027-11-01',
          filingDeadline: '2027-12-05',
          filingDeadlineTime: '17:00',
          closingDisputed: false,
          turnoutClass: 'presidential_general',
        },
      ],
      results: [
        {
          id: result.id,
          electionDate: '2027-11-02',
          kind: 'general',
          party: null,
          turnoutClass: 'odd_year_general',
          totalVotes: 3_700,
          winnerVotes: 1_850,
          marginVotes: 296,
          contested: true,
          hadOpponent: true,
          certified: true,
          sourceUrl: 'https://example.test/fixture-result',
          checkedAt: CHECKED_AT,
        },
      ],
      holders: [
        {
          personId: holder.personId,
          since: '2020-01-06',
          until: null,
          seatUpNext: true,
          termLimited: false,
          notRunning: false,
          cashOnHandCents: 12_500_000,
          cashAsOf: '2027-09-30',
          cashSourceUrl: 'https://example.test/fixture-cash',
        },
      ],
      zone: 'America/Chicago',
      proofs: {
        signatures: proof('signatures'),
        fee: proof('fee'),
        deadline: proof('track'),
        lean: proof('lean'),
        population18: { checkedAt: CHECKED_AT },
        vacancy: proof('vacancy'),
      },
      registeredVoters: null,
      // The target is a presidential general and the one result an odd-year general.
      measuredTurnout: null,
      payAnnualCents: null,
      payKind: null,
      payMaxAnnualCents: null,
      hoursPerWeek: null,
      powers: [],
      recordActivity: null,
      cashBenchmark: { state: null, national: null, fundingShown: false },
      state: 'ZZ',
      votesModels: null,
    });
  });

  it('an office whose number of seats is not known says so to scoring', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { seats: 1, seatsKnown: false });
    const entry = entryOf(await load(null, 10), office.id);
    expect(entry.input).toMatchObject({ seats: 1, seatsKnown: false, bodySize: null });
  });

  it('the number of seats of a placeholder is not known to scoring, unless an admin stated it', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { placeholder: true });
    const stated = await insertOffice(db, {
      placeholder: true,
      overrides: { seats: { value: 1 } },
    });
    const loaded = await load(null, 10);
    expect(entryOf(loaded, office.id).input).toMatchObject({ seats: 1, seatsKnown: false });
    expect(entryOf(loaded, stated.id).input).toMatchObject({ seats: 1, seatsKnown: true });
  });

  it("the deadline proof is the headline track's closes_on entry when stored", async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { officeTypeId: 'city-council' });
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: '2028-11-07',
      turnoutClass: 'presidential_general',
    });
    // Two tracks close the same day; the one with no closing time comes after the timed one.
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'write_in',
      opensOn: '2027-11-01',
      closesOn: '2027-12-05',
      sourceUrl: 'https://example.test/fixture-write-in',
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: '2027-11-01',
      closesOn: '2027-12-05',
      closesTime: '12:00',
      sourceUrl: 'https://example.test/fixture-track',
      fieldMeta: { closes_on: meta('closes-on') },
    });
    const entry = entryOf(await load(null, 10), office.id);
    expect(entry.input.proofs.deadline).toEqual({
      sourceUrl: 'https://example.test/fixture-closes-on',
      checkedAt: CHECKED_AT,
    });
  });

  it('absent proofs are null and an office with no rows has empty lists', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { officeTypeId: 'city-council' });
    const entry = entryOf(await load(null, 10), office.id);
    expect(entry.input).toMatchObject({
      elections: [],
      results: [],
      holders: [],
      zone: null,
      leanPoints: null,
      termYears: null,
      filingFeeCents: null,
      proofs: {
        signatures: null,
        fee: null,
        deadline: null,
        lean: null,
        population18: null,
        vacancy: null,
      },
    });
  });

  it('pages the live offices in id order and leaves retired ones out', async () => {
    const db = getTestDb();
    const live: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      live.push((await insertOffice(db)).id);
    }
    await insertOffice(db, { retiredAt: new Date('2027-01-01T00:00:00.000Z') });
    // A retired election of a live office is not read.
    for (const officeId of live) {
      await insertElection(db, { officeId, retiredAt: new Date('2027-01-01T00:00:00.000Z') });
    }
    live.sort();
    const first = await load(null, 2);
    expect(first.offices.map((row) => row.id)).toEqual(live.slice(0, 2));
    const second = await load(first.offices.at(-1)?.id ?? null, 2);
    expect(second.offices.map((row) => row.id)).toEqual(live.slice(2));
    expect((await load(live[2] ?? null, 2)).offices).toEqual([]);
    for (const id of live) {
      const entry = [...first.inputs, ...second.inputs].find(([key]) => key === id)?.[1];
      expect(entry?.elections, id).toEqual([]);
    }
    const [count] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from elections where retired_at is not null`,
      'objects',
    );
    expect(count?.n).toBe(3);
  });

  it('the inputs are read in the same number of statements as before plus two', async () => {
    const db = getTestDb();
    await insertMoneyScope(db);
    await insertMoneyWinBenchmark(db);
    for (const officeTypeId of ['city-council', 'us-house', 'mayor']) {
      const office = await insertOffice(db, { officeTypeId });
      await insertElection(db, { officeId: office.id });
      await insertResult(db, { officeId: office.id });
      await insertOfficeholder(db, { officeId: office.id });
      await insertOfficePower(db, { officeId: office.id });
    }
    const read = async (limit: number): Promise<string[]> =>
      db.transaction(async (tx) => {
        const { result, statements } = await captureStatements(() =>
          loadScoringBatch(tx, { afterId: null, limit, now: NOW, votesModels: null }),
        );
        expect(result.inputs.size).toBe(limit);
        return statements;
      });
    // Offices, elections, results and holders as before; the powers and the money read added.
    const three = await read(3);
    expect(three).toHaveLength(6);
    expect(await read(1)).toHaveLength(6);
    const money = three.filter((statement) => /money_|app_flags/.test(statement));
    expect(money).toHaveLength(1);
    expect(money[0]?.trimStart().startsWith('/* score-money */')).toBe(true);
  });

  it("registered voters are the district's newest live count, a state count first on a date", async () => {
    const db = getTestDb();
    const district = await insertDistrict(db);
    const office = await insertOffice(db, {
      jurisdictionId: district.jurisdictionId,
      districtId: district.id,
    });
    const insert = async (asOf: string, registered: number, basis: string, retired = false) => {
      await db.execute(
        sql`insert into district_registrations
              (id, source_key, district_id, as_of, registered, basis, source_url, checked_at,
               retired_at)
            values (gen_random_uuid(), ${`fixture-${asOf}-${basis}-${String(retired)}`},
                    ${district.id}::uuid, ${asOf}::date, ${registered}, ${basis},
                    'https://example.test/fixture-registration', ${CHECKED_AT}::timestamptz,
                    ${retired ? CHECKED_AT : null}::timestamptz)`,
      );
    };
    await insert('2025-10-01', 21_000, 'state_statistics');
    await insert('2026-10-01', 22_500, 'eavs');
    await insert('2026-10-01', 22_000, 'state_statistics');
    await insert('2027-10-01', 99_000, 'state_statistics', true);
    expect(entryOf(await load(null, 10), office.id).input.registeredVoters).toBe(22_000);
  });

  it('powers carry their quote, confidence and issues', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    const [power] = await db.execute<{ power_id: string; issue_ids: string[] }>(
      sql`select power_id, array_agg(issue_id order by issue_id) as issue_ids
          from issue_powers group by power_id order by power_id limit 1`,
      'objects',
    );
    if (power === undefined) {
      throw new Error('No issue_powers row.');
    }
    await insertOfficePower(db, {
      officeId: office.id,
      powerId: power.power_id,
      relevance: 3,
      confidence: 'high',
      quote: 'Fixture quote of the statute.',
      sourceUrl: 'https://example.test/fixture-statute',
    });
    const entry = entryOf(await load(null, 10), office.id);
    expect(entry.input.powers).toEqual([
      {
        relevance: 3,
        confidence: 'high',
        quote: 'Fixture quote of the statute.',
        issueIds: power.issue_ids,
      },
    ]);
    expect(entry.input.recordActivity).toBeNull();
    await db.execute(sql`update offices set record_activity = 9 where id = ${office.id}::uuid`);
    expect(entryOf(await load(null, 10), office.id).input.recordActivity).toBe(9);
  });

  it('a derived holder fact carries its derived mark', async () => {
    const db = getTestDb();
    const office = await insertOffice(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      termLimited: true,
      notRunning: false,
      termEnd: '2030-12-31',
      fieldMeta: {
        term_limited: {
          source_url: 'https://example.test/fixture-result',
          quote: null,
          confidence: 'low',
          checked_at: CHECKED_AT,
          derived: { rule: 'result_winner', inputs: ['fixture-result-key'] },
        },
        not_running: meta('not-running'),
      },
    });
    const [holder] = entryOf(await load(null, 10), office.id).input.holders;
    expect(holder).toMatchObject({
      termLimitedProof: {
        sourceUrl: 'https://example.test/fixture-result',
        checkedAt: CHECKED_AT,
        derived: true,
      },
      notRunningProof: {
        sourceUrl: 'https://example.test/fixture-not-running',
        checkedAt: CHECKED_AT,
      },
    });
    // A stated fact carries no derived key at all: the one mark is term_limited's.
    expect(JSON.stringify(holder).match(/"derived"/g)).toHaveLength(1);
  });

  it("the group's benchmarks reach the input", async () => {
    const db = getTestDb();
    await db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
    await insertMoneyScope(db);
    await insertMoneyWinBenchmark(db, { medianReceiptsCents: null, sample: 2 });
    await insertMoneyWinBenchmark(db, {
      state: null,
      medianReceiptsCents: 20_000_000,
      sample: 30,
      checkedAt: new Date(CHECKED_AT),
    });
    const house = await insertOffice(db, { officeTypeId: 'us-house' });
    const council = await insertOffice(db, { officeTypeId: 'city-council' });
    const batch = await load(null, 10);
    expect(entryOf(batch, house.id).input.cashBenchmark).toMatchObject({
      state: { medianReceiptsCents: null },
      national: { medianReceiptsCents: 20_000_000, checkedAt: CHECKED_AT },
      fundingShown: true,
    });
    // The state scope has no loaded row, so money is not shown for its offices.
    expect(entryOf(batch, council.id).input.cashBenchmark).toEqual({
      state: null,
      national: null,
      fundingShown: false,
    });
  });
});

describe('benchmarkGroupOf', () => {
  it('the federal scope for the two federal legislative types, else the state', () => {
    expect(benchmarkGroupOf({ office_type_id: 'us-house', level: 'federal', state: 'ZZ' })).toEqual(
      {
        scope: 'federal',
        officeTypeId: 'us-house',
        state: 'ZZ',
      },
    );
    expect(
      benchmarkGroupOf({ office_type_id: 'us-senate', level: 'federal', state: 'ZZ' }).scope,
    ).toBe('federal');
    expect(
      benchmarkGroupOf({ office_type_id: 'us-president', level: 'federal', state: 'ZZ' }).scope,
    ).toBe('federal');
    expect(
      benchmarkGroupOf({ office_type_id: 'city-council', level: 'local', state: 'ZZ' }).scope,
    ).toBe('ZZ');
  });
});

describe('measuredTurnoutOf', () => {
  let seq = 0;
  function result(overrides: Partial<ResultRow>): ResultRow {
    seq += 1;
    return {
      id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
      office_id: '00000000-0000-4000-8000-000000000000',
      election_date: '2025-11-04',
      kind: 'general',
      party: null,
      turnout_class: 'standalone_local',
      total_votes: 5_520,
      winner_votes: null,
      margin_votes: null,
      contested: true,
      candidates: null,
      certified: true,
      source_url: 'https://example.test/fixture-result',
      checked_at: CHECKED_AT,
      ...overrides,
    };
  }
  const REGISTERED = { registeredVoters: 30_000, population18: 40_000 };

  it('V16: a result of the class over the registered voters', () => {
    expect(measuredTurnoutOf([result({})], 'standalone_local', REGISTERED)).toEqual({
      turnoutClass: 'standalone_local',
      rateBp: 1_840,
      baseKind: 'registered',
      electionDate: '2025-11-04',
      sourceUrl: 'https://example.test/fixture-result',
      checkedAt: CHECKED_AT,
    });
  });

  it('the adults when no registered count is known', () => {
    const measured = measuredTurnoutOf([result({ total_votes: 3_120 })], 'standalone_local', {
      registeredVoters: null,
      population18: 12_000,
    });
    expect(measured).toMatchObject({ rateBp: 2_600, baseKind: 'adults' });
    expect(
      measuredTurnoutOf([result({})], 'standalone_local', {
        registeredVoters: null,
        population18: null,
      }),
    ).toBeNull();
  });

  it('another class, a runoff, a count above the base or no votes is no measurement', () => {
    expect(
      measuredTurnoutOf(
        [result({ turnout_class: 'midterm_general' })],
        'standalone_local',
        REGISTERED,
      ),
    ).toBeNull();
    expect(
      measuredTurnoutOf([result({ kind: 'general_runoff' })], 'standalone_local', REGISTERED),
    ).toBeNull();
    expect(
      measuredTurnoutOf([result({ total_votes: 30_001 })], 'standalone_local', REGISTERED),
    ).toBeNull();
    expect(
      measuredTurnoutOf([result({ total_votes: 0 })], 'standalone_local', REGISTERED),
    ).toBeNull();
    expect(
      measuredTurnoutOf([result({ total_votes: null })], 'standalone_local', REGISTERED),
    ).toBeNull();
  });

  it('the newest of the two newest dates of the class; an older one is not read', () => {
    const newest = result({ election_date: '2025-11-04', total_votes: null });
    const primary = result({ election_date: '2025-08-05', kind: 'primary', total_votes: 3_000 });
    const oldest = result({ election_date: '2023-11-07', total_votes: 6_000 });
    expect(
      measuredTurnoutOf([oldest, primary, newest], 'standalone_local', REGISTERED),
    ).toMatchObject({ rateBp: 1_000, electionDate: '2025-08-05' });
    const empty = result({ election_date: '2025-08-05', kind: 'primary', total_votes: null });
    expect(measuredTurnoutOf([oldest, empty, newest], 'standalone_local', REGISTERED)).toBeNull();
  });

  it('on one date a general comes before a primary', () => {
    const general = result({ total_votes: 6_000 });
    const primary = result({ kind: 'primary', total_votes: 3_000 });
    expect(measuredTurnoutOf([primary, general], 'standalone_local', REGISTERED)?.rateBp).toBe(
      2_000,
    );
  });
});

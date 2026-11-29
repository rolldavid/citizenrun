import {
  getTestDb,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertResult,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadScoringBatch } from './offices-inputs.ts';
import type { ScoringBatch } from './offices-inputs.ts';

// loadScoringBatch: the rows J-score.offices scores, read in four set queries.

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
  return getTestDb().transaction((tx) => loadScoringBatch(tx, { afterId, limit, now: NOW }));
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
      vacantSeatsUpNext: 1,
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
      bodySize: 7,
      seatsUpNext: 3,
      termYears: 2.5,
      vacantSeatsUpNext: 1,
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
    });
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
});

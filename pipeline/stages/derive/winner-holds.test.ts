import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person } from '../../bundle/testing/rows.ts';
import { loadWinnerHolds } from '../../lib/data-files.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from './holders.ts';
import { applyWinnerHolds } from './winner-holds.ts';

const JAN_1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
const TX_SESSION_START: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 2, weekday: 'tue' },
  year_offset: 1,
};

function makeResult(
  officeKey: string,
  electionDate: string,
  candidates: NonNullable<BResult['candidates']>,
  kind: BResult['kind'] = 'general',
): BResult {
  const sorted = [...candidates].sort((a, b) => b.votes - a.votes);
  const topVotes = sorted[0]?.votes ?? 0;
  const secondVotes = sorted[1]?.votes ?? 0;
  return BResultSchema.parse({
    source_key: `${officeKey}|${electionDate}|${kind}|`,
    office_key: officeKey,
    election_key: null,
    election_date: electionDate,
    kind,
    party: null,
    turnout_class: 'midterm_general',
    certified: true,
    total_votes: candidates.reduce((sum, c) => sum + c.votes, 0),
    winner_votes: topVotes,
    margin_votes: topVotes - secondVotes,
    contested: candidates.length > 1,
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
    candidates,
    source_url: 'https://results.example.gov/official',
    checked_at: '2026-12-01T00:00:00.000Z',
  });
}

describe('winner holds before holder derivation', () => {
  it('prevents a resigned winner from replacing a December-appointed county assessor or showing as elect', async () => {
    const holds = await loadWinnerHolds();
    const assessor = office('ar-boone-county-assessor', {
      office_type_id: 'county-assessor',
      jurisdiction_key: 'census:122821',
      district_key: 'tiger:county:05009',
      title: 'Boone County Assessor',
      seats: 1,
      term_years: 4,
    });
    const appointeePerson = person('local:ar-boone:brandi-kernodle', { name: 'Brandi Kernodle' });
    // Sourced appointee read in December without a since date (the exact case that otherwise gets replaced).
    const appointeeHolder = holder(assessor.slug, appointeePerson.source_key, {
      since: null,
      term_end: null,
    });
    const novResult = makeResult(assessor.slug, '2026-11-03', [
      { name: 'Brandi Diffey', party: 'republican', votes: 12400, winner: true },
    ]);

    const held = applyWinnerHolds({
      state: 'AR',
      offices: [assessor],
      results: [novResult],
      holds,
    });
    expect(held.heldCount).toBe(1);
    // Underlying Stage 7 result object is never mutated.
    expect(novResult.candidates?.[0]?.winner).toBe(true);

    // Before handover: resigned winner must not appear in elects.
    const beforeJan1 = deriveHolders({
      today: '2026-12-26',
      state: 'AR',
      offices: [assessor],
      termStarts: new Map([[assessor.slug, JAN_1]]),
      results: held.results,
      resultsCheckedAt: '2026-12-26T00:00:00.000Z',
      datasetOf: () => 'ar-results',
      holders: [appointeeHolder],
      people: new Map([[appointeePerson.source_key, appointeePerson]]),
    });
    expect(beforeJan1.elects).toEqual([]);
    expect(beforeJan1.officeholders).toEqual([]);

    // On and after handover: resigned winner must NOT replace the sourced appointee.
    const onJan1 = deriveHolders({
      today: '2027-01-01',
      state: 'AR',
      offices: [assessor],
      termStarts: new Map([[assessor.slug, JAN_1]]),
      results: held.results,
      resultsCheckedAt: '2026-12-26T00:00:00.000Z',
      datasetOf: () => 'ar-results',
      holders: [appointeeHolder],
      people: new Map([[appointeePerson.source_key, appointeePerson]]),
    });
    expect(onJan1.officeholders).toEqual([]);
    expect(onJan1.counts['derived_replaced_sourced']).toBeUndefined();
  });

  it('prevents an ineligible legislative winner from showing as elect or seated while leaving later special elections intact', async () => {
    const holds = await loadWinnerHolds();
    const hd93 = office('tx-texas-state-representative-district-93', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:TX',
      district_key: 'tiger:sldl:48093',
      title: 'State Representative, District 93',
      seats: 1,
      term_years: 2,
    });
    const novResult = makeResult(hd93.slug, '2026-11-03', [
      { name: 'Lomick, Ericka', party: 'democratic', votes: 31200, winner: true },
      { name: 'Opponent Name', party: 'republican', votes: 29800, winner: false },
    ]);

    const held = applyWinnerHolds({
      state: 'TX',
      offices: [hd93],
      results: [novResult],
      holds,
    });
    expect(held.heldCount).toBe(1);

    const beforeSession = deriveHolders({
      today: '2026-12-26',
      state: 'TX',
      offices: [hd93],
      termStarts: new Map([[hd93.slug, TX_SESSION_START]]),
      results: held.results,
      resultsCheckedAt: '2026-12-26T00:00:00.000Z',
      datasetOf: () => 'tx-results',
      holders: [],
      people: new Map(),
    });
    expect(beforeSession.elects).toEqual([]);
    expect(beforeSession.officeholders).toEqual([]);

    const onSessionStart = deriveHolders({
      today: '2027-01-12',
      state: 'TX',
      offices: [hd93],
      termStarts: new Map([[hd93.slug, TX_SESSION_START]]),
      results: held.results,
      resultsCheckedAt: '2026-12-26T00:00:00.000Z',
      datasetOf: () => 'tx-results',
      holders: [],
      people: new Map(),
    });
    expect(onSessionStart.officeholders).toEqual([]);
    expect(onSessionStart.elects).toEqual([]);
  });

  it('holds only the named person on a multi-seat board so co-winners still take office', () => {
    const board = office('zz-sample-city-council', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990001',
      district_key: 'tiger:place:9900001',
      title: 'Sample City Council',
      seats: 3,
      term_years: 4,
    });
    const novResult = makeResult(board.slug, '2026-11-03', [
      { name: 'Alex Rivera', party: null, votes: 900, winner: true },
      { name: 'Jordan Lee', party: null, votes: 850, winner: true },
      { name: 'Taylor Moss', party: null, votes: 810, winner: true },
    ]);
    const held = applyWinnerHolds({
      state: 'ZZ',
      offices: [board],
      results: [novResult],
      holds: [
        {
          id: 'zz-2026-sample-council-hold',
          state: 'ZZ',
          office_slug: board.slug,
          winner_name: 'Jordan Lee',
          election_date: '2026-11-03',
          reason: 'declined',
          source_url: 'https://sample.gov/council-minutes',
          quote: 'Jordan Lee declined to take office.',
          verified_on: '2026-12-26',
          next_look: '2027-01-20',
          notes: null,
        },
      ],
    });
    expect(held.heldCount).toBe(1);

    const seated = deriveHolders({
      today: '2027-01-05',
      state: 'ZZ',
      offices: [board],
      termStarts: new Map([[board.slug, JAN_1]]),
      results: held.results,
      resultsCheckedAt: '2026-12-26T00:00:00.000Z',
      datasetOf: () => 'zz-results',
      holders: [],
      people: new Map(),
    });
    expect(seated.people.map((p) => p.name)).toEqual(['Alex Rivera', 'Taylor Moss']);
  });

  it('excludes recalled Oregon officials from prior election results while preserving co-winners and successors', async () => {
    const holds = await loadWinnerHolds();
    const prairieMayor = office('or-prairie-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:155551',
      district_key: 'tiger:place:4159550',
      title: 'Prairie City Mayor',
      seats: 1,
      term_years: 4,
    });
    const lakeBoard = office('or-lake-county-school-district-7-board', {
      office_type_id: 'school-board',
      jurisdiction_key: 'census:155552',
      district_key: 'tiger:unsd:4107140',
      title: 'Lake County School District 7',
      seats: 5,
      term_years: 4,
    });
    const prairieResult = makeResult(prairieMayor.slug, '2024-11-05', [
      { name: 'Ed Clark', party: null, votes: 240, winner: true },
    ]);
    const lakeResult = makeResult(lakeBoard.slug, '2025-05-20', [
      { name: "Amanda O'Bryan", party: null, votes: 510, winner: true },
      { name: 'Morgan Reed', party: null, votes: 495, winner: true },
    ]);

    const held = applyWinnerHolds({
      state: 'OR',
      offices: [prairieMayor, lakeBoard],
      results: [prairieResult, lakeResult],
      holds,
    });
    expect(held.heldCount).toBe(2);
    expect(held.results[0]?.candidates?.[0]?.winner).toBe(false);
    expect(held.results[1]?.candidates?.find((c) => c.name === "Amanda O'Bryan")?.winner).toBe(
      false,
    );
    expect(held.results[1]?.candidates?.find((c) => c.name === 'Morgan Reed')?.winner).toBe(true);
  });
});

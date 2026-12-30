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

  it('holds all four November 2026 Richland Township (Monroe County, IN) winners without affecting other Richland Townships', async () => {
    const holds = await loadWinnerHolds();
    const monroeTrustee = office('in-richland-township-monroe-trustee', {
      office_type_id: 'township-officer',
      jurisdiction_key: 'census:164024',
      district_key: 'tiger:cousub:1810564152',
      title: 'Richland township Trustee',
      seats: 1,
      term_years: 4,
    });
    const monroeBoard = office('in-richland-township-monroe-board', {
      office_type_id: 'township-board',
      jurisdiction_key: 'census:164024',
      district_key: 'tiger:cousub:1810564152',
      title: 'Richland township Board',
      seats: 3,
      term_years: 4,
    });
    const bentonTrustee = office('in-richland-township-benton-trustee', {
      office_type_id: 'township-officer',
      jurisdiction_key: 'census:163739',
      district_key: 'tiger:cousub:1800764116',
      title: 'Richland township Trustee',
      seats: 1,
      term_years: 4,
    });
    const trusteeResult = makeResult(monroeTrustee.slug, '2026-11-03', [
      { name: 'Dawn M. Durnil', party: 'republican', votes: 3337, winner: true },
    ]);
    const boardResult = makeResult(monroeBoard.slug, '2026-11-03', [
      { name: 'Jay M. Thrasher', party: 'republican', votes: 2318, winner: true },
      { name: 'Elaine Thomsen', party: 'republican', votes: 2238, winner: true },
      { name: 'David Willibey', party: 'republican', votes: 1801, winner: true },
    ]);
    const bentonResult = makeResult(bentonTrustee.slug, '2026-11-03', [
      { name: 'Other County Trustee', party: 'republican', votes: 250, winner: true },
    ]);

    const held = applyWinnerHolds({
      state: 'IN',
      offices: [monroeTrustee, monroeBoard, bentonTrustee],
      results: [trusteeResult, boardResult, bentonResult],
      holds,
    });
    expect(held.heldCount).toBe(4);
    // Underlying Stage 7 election results remain intact for historical record.
    expect(trusteeResult.candidates?.[0]?.winner).toBe(true);
    expect(boardResult.candidates?.every((c) => c.winner)).toBe(true);

    const termStarts = new Map([
      [monroeTrustee.slug, JAN_1],
      [monroeBoard.slug, JAN_1],
      [bentonTrustee.slug, JAN_1],
    ]);

    const beforeJan1 = deriveHolders({
      today: '2026-12-27',
      state: 'IN',
      offices: [monroeTrustee, monroeBoard, bentonTrustee],
      termStarts,
      results: held.results,
      resultsCheckedAt: '2026-12-27T00:00:00.000Z',
      datasetOf: () => 'in-results',
      holders: [],
      people: new Map(),
    });
    expect(beforeJan1.elects.map((e) => e.office_key)).toEqual([bentonTrustee.slug]);

    const onJan1 = deriveHolders({
      today: '2027-01-01',
      state: 'IN',
      offices: [monroeTrustee, monroeBoard, bentonTrustee],
      termStarts,
      results: held.results,
      resultsCheckedAt: '2026-12-27T00:00:00.000Z',
      datasetOf: () => 'in-results',
      holders: [],
      people: new Map(),
    });
    expect(onJan1.officeholders.map((h) => h.office_key)).toEqual([bentonTrustee.slug]);
    expect(onJan1.people.map((p) => p.name)).toEqual(['Other County Trustee']);
  });

  it('holds resigned Nevada November winners and activates the Department 6 judge hold on January 5, 2027', async () => {
    const holds = await loadWinnerHolds();
    const assembly3 = office('nv-assembly-district-3', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldl:32003',
      title: 'Nevada State Assembly, District 3',
      seats: 1,
      term_years: 2,
    });
    const assembly37 = office('nv-assembly-district-37', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldl:32037',
      title: 'Nevada State Assembly, District 37',
      seats: 1,
      term_years: 2,
    });
    const senate6 = office('nv-senate-district-6', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldu:32006',
      title: 'Nevada State Senate, District 6',
      seats: 1,
      term_years: 4,
    });
    const dept6 = office('nv-district-court-judge-8-department-6', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NV',
      district_key: 'county_union:NV:court-district-8',
      title: 'Nevada District Court Judge, Eighth Judicial District, Department 6',
      seats: 1,
      term_years: 6,
    });

    const results = [
      makeResult(assembly3.slug, '2026-11-03', [
        { name: 'Selena Torres-Fossett', party: 'democratic', votes: 14100, winner: true },
      ]),
      makeResult(assembly37.slug, '2026-11-03', [
        { name: 'Shea M. Backus', party: 'democratic', votes: 16200, winner: true },
      ]),
      makeResult(senate6.slug, '2024-11-05', [
        { name: 'Nicole Cannizzaro', party: 'democratic', votes: 37171, winner: true },
      ]),
      makeResult(dept6.slug, '2026-11-03', [
        { name: 'Jacqueline M. Bluth', party: null, votes: 486175, winner: true },
      ]),
    ];

    // On January 4, 2027 (before Judge Bluth retires effective January 5), the 3 legislative holds apply.
    const onJan4 = applyWinnerHolds({
      state: 'NV',
      today: '2027-01-04',
      offices: [assembly3, assembly37, senate6, dept6],
      results,
      holds,
    });
    expect(onJan4.heldCount).toBe(3);

    // On January 5, 2027, all 4 Nevada holds apply while leaving Stage 7 results unmutated.
    const onJan5 = applyWinnerHolds({
      state: 'NV',
      today: '2027-01-05',
      offices: [assembly3, assembly37, senate6, dept6],
      results,
      holds,
    });
    expect(onJan5.heldCount).toBe(4);
    expect(results.every((r) => r.candidates?.[0]?.winner === true)).toBe(true);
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

  it('holds the 2023 Moriarty mayor winner and 21 Pennsylvania municipal winners so sitting officials are preserved', async () => {
    const holds = await loadWinnerHolds();
    const moriartyHold = holds.find((h) => h.id === 'nm-2023-moriarty-mayor');
    expect(moriartyHold).toBeDefined();
    expect(moriartyHold?.election_date).toBe('2023-11-07');

    const moriartyMayor = office('nm-moriarty-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:170410',
      district_key: 'tiger:place:3550090',
      title: 'Moriarty city Mayor',
      seats: 1,
      term_years: 4,
    });
    const sittingMayor = person('roster:nm-moriarty:sitting-mayor', { name: 'Morgan Sample' });
    const sittingHolder = holder(moriartyMayor.slug, sittingMayor.source_key, {
      since: null,
      term_end: '2028-01-01',
    });
    const moriartyResult = makeResult(moriartyMayor.slug, '2023-11-07', [
      { name: moriartyHold?.winner_name ?? '', party: null, votes: 210, winner: true },
      { name: 'Morgan Sample', party: null, votes: 185, winner: false },
    ]);

    const heldNm = applyWinnerHolds({
      state: 'NM',
      offices: [moriartyMayor],
      results: [moriartyResult],
      holds,
    });
    expect(heldNm.heldCount).toBe(1);
    expect(heldNm.results[0]?.candidates?.[0]?.winner).toBe(false);

    const derivedNm = deriveHolders({
      today: '2026-12-28',
      state: 'NM',
      offices: [moriartyMayor],
      termStarts: new Map([[moriartyMayor.slug, JAN_1]]),
      results: heldNm.results,
      resultsCheckedAt: '2026-12-28T00:00:00.000Z',
      datasetOf: () => 'nm-results',
      holders: [sittingHolder],
      people: new Map([[sittingMayor.source_key, sittingMayor]]),
    });
    expect(derivedNm.officeholders).toEqual([]);
    expect(derivedNm.counts['derived_replaced_sourced']).toBeUndefined();

    // Verify all 21 Pennsylvania municipal winner holds load and suppress their matching winners.
    const paHolds = holds.filter((h) => h.state === 'PA');
    expect(paHolds).toHaveLength(21);
    const paSlugs = [...new Set(paHolds.map((h) => h.office_slug).filter(Boolean))] as string[];
    const paOffices = paSlugs.map((slug) =>
      office(slug, {
        office_type_id: 'township-officer',
        jurisdiction_key: 'census:999000',
        district_key: 'tiger:cousub:4200000001',
        title: slug,
        seats: 3,
        term_years: 4,
      }),
    );
    const resultsByKey = new Map<string, { slug: string; date: string; names: string[] }>();
    for (const h of paHolds) {
      const slug = h.office_slug ?? '';
      const date = h.election_date ?? '';
      const key = `${slug}|${date}`;
      const existing = resultsByKey.get(key) ?? { slug, date, names: [] };
      existing.names.push(h.winner_name);
      resultsByKey.set(key, existing);
    }
    const paResults = [...resultsByKey.values()].map((item) =>
      makeResult(
        item.slug,
        item.date,
        item.names.map((name, idx) => ({ name, party: null, votes: 100 - idx, winner: true })),
      ),
    );
    const heldPa = applyWinnerHolds({
      state: 'PA',
      offices: paOffices,
      results: paResults,
      holds,
    });
    expect(heldPa.heldCount).toBe(21);
  });

  it('keeps all five additional November 2026 held winners (AR, GA, IA, LA, MN) including quoted nicknames out of derived holder and elect rows', async () => {
    const holds = await loadWinnerHolds();
    const cases: readonly {
      readonly state: string;
      readonly seat: ReturnType<typeof office>;
      readonly winnerName: string;
      readonly termStart: TermStartRule;
      readonly handoverDate: string;
    }[] = [
      {
        state: 'AR',
        seat: office('ar-sharp-county-coroner', {
          office_type_id: 'county-row-other',
          jurisdiction_key: 'census:122901',
          district_key: 'tiger:county:05135',
          title: 'Sharp County Coroner',
          seats: 1,
          term_years: 4,
        }),
        winnerName: 'Seth H. Wortham',
        termStart: JAN_1,
        handoverDate: '2027-01-05',
      },
      {
        state: 'MN',
        seat: office('mn-nisswa-mayor', {
          office_type_id: 'mayor',
          jurisdiction_key: 'census:167450',
          district_key: 'tiger:place:2746348',
          title: 'Nisswa Mayor',
          seats: 1,
          term_years: 2,
        }),
        winnerName: 'Andy Schaefer',
        termStart: JAN_1,
        handoverDate: '2027-01-05',
      },
      {
        state: 'GA',
        seat: office('ga-georgia-state-representative-district-161', {
          office_type_id: 'state-house',
          jurisdiction_key: 'state:GA',
          district_key: 'tiger:sldl:13161',
          title: 'State Representative, District 161',
          seats: 1,
          term_years: 2,
        }),
        winnerName: 'David Dillie',
        termStart: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        handoverDate: '2027-01-12',
      },
      {
        state: 'IA',
        seat: office('ia-iowa-state-representative-district-20', {
          office_type_id: 'state-house',
          jurisdiction_key: 'state:IA',
          district_key: 'tiger:sldl:19020',
          title: 'Iowa State Representative, District 20',
          seats: 1,
          term_years: 2,
        }),
        winnerName: 'Eric Armstrong',
        termStart: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        handoverDate: '2027-01-12',
      },
      {
        state: 'LA',
        seat: office('la-elizabeth-chief-of-police', {
          office_type_id: 'city-officer',
          jurisdiction_key: 'census:128410',
          district_key: 'tiger:place:2223235',
          title: 'Elizabeth Chief of Police',
          seats: 1,
          term_years: 4,
        }),
        winnerName: 'Chris Paul',
        termStart: JAN_1,
        handoverDate: '2027-01-05',
      },
    ];

    for (const c of cases) {
      const novResult = makeResult(c.seat.slug, '2026-11-03', [
        { name: c.winnerName, party: null, votes: 1200, winner: true },
      ]);
      const held = applyWinnerHolds({
        state: c.state,
        offices: [c.seat],
        results: [novResult],
        holds,
      });
      expect(held.heldCount, c.seat.slug).toBe(1);
      expect(novResult.candidates?.[0]?.winner, c.seat.slug).toBe(true);

      const afterStart = deriveHolders({
        today: c.handoverDate,
        state: c.state,
        offices: [c.seat],
        termStarts: new Map([[c.seat.slug, c.termStart]]),
        results: held.results,
        resultsCheckedAt: '2026-12-26T00:00:00.000Z',
        datasetOf: () => `${c.state.toLowerCase()}-results`,
        holders: [],
        people: new Map(),
      });
      expect(afterStart.elects, c.seat.slug).toEqual([]);
      expect(afterStart.officeholders, c.seat.slug).toEqual([]);
    }
  });
});

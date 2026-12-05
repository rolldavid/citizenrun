import type { Citation, StateRules, TrackOut } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { EXECUTIVE_URL, currentHolders } from '../sources/congress-executive.ts';
import {
  NATIONAL_OFFICES,
  apportionmentCovers,
  buildNational,
  presidentialElectionDates,
  presidentialSuccessorYear,
} from './national.ts';
import { PRESIDENTIAL_TERM_START, PRESIDENT_TERM_LIMIT, PRESIDENCY_PAY } from './presidency.ts';
import {
  UNGROUNDED,
  fixtureExecutive,
  nationalInput,
  presidencyMarks,
} from './s02-known.fixtures.ts';

const TODAY = '2026-12-01';
const PRESIDENT = 'president-of-the-united-states';
const VICE_PRESIDENT = 'vice-president-of-the-united-states';
const ELECTION = '2028-11-07';

const FIXTURE_CITATION: Citation = {
  citation: 'Fixture Code 1-1',
  sourceUrl: 'https://example.test/fixture/presidential-ballot',
  quote: 'Fixture text: a petition for the presidential ballot is due on August 1.',
  validFrom: '2000-01-01',
  validTo: null,
};

/**
 * A rules module that only answers presidentialTracks (none when `tracks` is null); every other
 * method is never called.
 */
function tracksOnly(
  state: string,
  tracks: ((electionDate: string) => readonly TrackOut[]) | null,
): StateRules {
  const never = (): never => {
    throw new Error('not called by the national step');
  };
  const rules: StateRules = {
    state,
    schedules: [],
    trackSets: [],
    holidays: never,
    contests: never,
    filingTracks: never,
    certificationDate: never,
    countyPay: never,
    runPlan: never,
  };
  return tracks === null
    ? rules
    : { ...rules, presidentialTracks: ({ electionDate }) => tracks(electionDate) };
}

const PETITION: TrackOut = {
  track: 'independent',
  opensOn: null,
  closesOn: { value: '2028-08-01', citation: FIXTURE_CITATION },
  closesTime: null,
  petitionOpens: null,
  petitionDue: { value: '2028-08-01', citation: FIXTURE_CITATION },
  fee: { value: { kind: 'none' }, citation: FIXTURE_CITATION },
  signatures: { value: { kind: 'fixed', count: 1000 }, citation: FIXTURE_CITATION },
  alternatives: [],
  whereToFile: null,
  withdrawalDeadline: null,
};

describe('buildNational', () => {
  it('at 2026-12-01 one general on 2028-11-07 per office, presidential_general', async () => {
    const out = buildNational(await nationalInput(TODAY));
    expect(out.offices.map((office) => office.slug)).toEqual([PRESIDENT, VICE_PRESIDENT]);
    expect(
      out.elections.map((e) => [e.office_key, e.election_date, e.kind, e.party, e.turnout_class]),
    ).toEqual([
      [PRESIDENT, ELECTION, 'general', null, 'presidential_general'],
      [VICE_PRESIDENT, ELECTION, 'general', null, 'presidential_general'],
    ]);
    for (const election of out.elections) {
      expect(election.source_key).toBe(`${election.office_key}|${ELECTION}|general|`);
      expect(election.field_meta['election_date']).toMatchObject({
        source_url: 'https://uscode.house.gov/us/usc/t3/s21/',
        rule_citation: '3 U.S.C. 21(1)',
      });
    }
    expect(out.counts.nation_offices).toBe(2);
    expect(out.counts.presidential_elections).toBe(2);
  });

  it('51 state units plus 5 district units per election and office, the electors summing to 538', async () => {
    const out = buildNational(await nationalInput(TODAY));
    expect(out.electorContests).toHaveLength(112);
    expect(out.counts.elector_contests).toBe(112);
    for (const slug of [PRESIDENT, VICE_PRESIDENT]) {
      const mine = out.electorContests.filter((c) => c.office_key === slug);
      const states = mine.filter((c) => c.unit === 'state');
      expect(states).toHaveLength(51);
      expect(new Set(states.map((c) => c.state)).size).toBe(51);
      const districts = mine.filter((c) => c.unit !== 'state');
      expect(districts.map((c) => c.source_key).sort()).toEqual(
        [
          `${slug}|${ELECTION}|ME-cd1`,
          `${slug}|${ELECTION}|ME-cd2`,
          `${slug}|${ELECTION}|NE-cd1`,
          `${slug}|${ELECTION}|NE-cd2`,
          `${slug}|${ELECTION}|NE-cd3`,
        ].sort(),
      );
      expect(districts.every((c) => c.electoral_votes === 1 && c.allocation === 'district')).toBe(
        true,
      );
      expect(mine.reduce((sum, c) => sum + c.electoral_votes, 0)).toBe(538);
      const maine = mine.find((c) => c.state === 'ME' && c.unit === 'state');
      expect(maine).toMatchObject({ electoral_votes: 2, allocation: 'district' });
      const california = mine.find((c) => c.state === 'CA');
      expect(california).toMatchObject({
        source_key: `${slug}|${ELECTION}|CA`,
        election_key: `${slug}|${ELECTION}|general|`,
        allocation: 'statewide',
        electoral_votes: 54,
        certified: false,
        candidates: null,
        total_votes: null,
      });
      // Two sources state each State's electors: the Census table and the Archives' page.
      expect(california?.field_meta['electoral_votes']).toMatchObject({
        confidence: 'high',
        second_source_url: expect.stringMatching(/^https:\/\//) as unknown,
      });
      expect(california?.field_meta['allocation']?.confidence).toBe('low');
    }
  });

  it('a rules stub with presidentialTracks fills one state’s ballot_tracks, the others null', async () => {
    const out = buildNational(
      await nationalInput(TODAY, {
        rulesByState: { NC: tracksOnly('NC', () => [PETITION]) },
      }),
    );
    const withTracks = out.electorContests.filter((c) => c.ballot_tracks !== null);
    expect(new Set(withTracks.map((c) => c.state))).toEqual(new Set(['NC']));
    expect(withTracks).toHaveLength(2); // one per office
    const [nc] = withTracks;
    expect(nc?.ballot_tracks).toEqual([
      expect.objectContaining({
        track: 'independent',
        closes_on: '2028-08-01',
        petition_due: '2028-08-01',
        fee_cents: 0,
        signatures: 1000,
        basis: 'computed',
        source_url: FIXTURE_CITATION.sourceUrl,
        rule_citation: FIXTURE_CITATION.citation,
        confidence: 'medium',
      }),
    ]);
    expect(out.counts.ballot_tracks_known).toBe(2);
  });

  it('a module without presidentialTracks leaves every ballot null', async () => {
    const out = buildNational(
      await nationalInput(TODAY, { rulesByState: { NC: tracksOnly('NC', null) } }),
    );
    expect(out.electorContests.every((c) => c.ballot_tracks === null)).toBe(true);
  });

  it("an incumbent's term_end 2029-01-20 agreeing with the rule is high with second_source_url", async () => {
    const out = buildNational(await nationalInput(TODAY));
    const president = out.officeholders.find((h) => h.office_key === PRESIDENT);
    expect(president).toMatchObject({
      source_key: `${PRESIDENT}|uspres:900001|`,
      person_key: 'uspres:900001',
      since: '2025-01-20',
      term_end: '2029-01-20',
      seat_up_next: true,
    });
    expect(president?.field_meta['term_end']).toMatchObject({
      source_url: EXECUTIVE_URL,
      confidence: 'high',
      second_source_url: PRESIDENTIAL_TERM_START.source_url,
    });
    const vice = out.officeholders.find((h) => h.office_key === VICE_PRESIDENT);
    expect(vice?.person_key).toBe('bioguide:Z000099');
    expect(out.counts.holders_term_end_agree).toBe(2);
    expect(out.conflicts).toEqual([]);
  });

  it('a term end the rule does not give is kept as a conflict', async () => {
    const early = [
      fixtureExecutive(900003, 'Early', [
        { type: 'prez', start: '2025-01-20', end: '2029-01-19', party: null, how: 'election' },
      ]),
    ];
    const input = await nationalInput(TODAY);
    const withHolder = buildNational({
      ...input,
      executive: {
        people: early,
        holders: currentHolders({ people: early }, TODAY),
        invalid: 0,
        checkedAt: input.now.toISOString(),
      },
    });
    expect(withHolder.officeholders.map((h) => h.person_key)).toEqual(['uspres:900003']);
    expect(withHolder.officeholders[0]?.term_end).toBe('2029-01-19');
    expect(withHolder.officeholders[0]?.field_meta['term_end']?.confidence).toBe('medium');
    expect(withHolder.conflicts).toHaveLength(1);
    expect(withHolder.conflicts[0]).toMatchObject({
      table: 'officeholders',
      row_key: `${PRESIDENT}|uspres:900003|`,
      field: 'term_end',
    });
    expect(withHolder.counts.holders_term_end_conflict).toBe(1);
  });

  it('without the executive file the offices stand with no holder and no person', async () => {
    const out = buildNational(await nationalInput(TODAY, { executive: null }));
    expect(out.offices).toHaveLength(2);
    expect(out.officeholders).toEqual([]);
    expect(out.people).toEqual([]);
  });

  it('writes the cited facts of each office', async () => {
    const out = buildNational(await nationalInput(TODAY));
    const [president, vice] = out.offices;
    expect(president).toMatchObject({
      jurisdiction_key: 'nation:US',
      district_key: 'nation:US',
      office_type_id: 'us-president',
      title: 'President of the United States',
      term_years: 4,
      term_limit_terms: 2,
      partisan: null,
      seats: 1,
      seats_up_next: 1,
      pay_kind: 'salary',
      pay_period: 'year',
      pay_annual_cents: PRESIDENCY_PAY['us-president']?.value,
    });
    expect(president?.field_meta['term_limit_terms']).toMatchObject({
      quote: PRESIDENT_TERM_LIMIT.quote,
      confidence: 'medium',
    });
    expect(vice).toMatchObject({ term_years: 4, term_limit_terms: null });
    expect(vice?.field_meta['term_limit_terms']).toBeUndefined();
    expect(president?.eligibility?.map((item) => item.kind)).toEqual([
      'other',
      'min_age',
      'residency',
    ]);
  });

  it('an ungrounded quote is low', async () => {
    const out = buildNational(
      await nationalInput(TODAY, {
        marks: presidencyMarks({ president_term: UNGROUNDED, president_pay: UNGROUNDED }),
      }),
    );
    const [president] = out.offices;
    expect(president?.field_meta['term_years']?.confidence).toBe('low');
    expect(president?.field_meta['pay_annual_cents']?.confidence).toBe('low');
  });

  it('the Vice President’s contests carry no popular figure', async () => {
    const out = buildNational(await nationalInput(TODAY));
    for (const contest of out.electorContests) {
      expect([contest.total_votes, contest.winner_votes, contest.margin_votes]).toEqual([
        null,
        null,
        null,
      ]);
    }
  });

  it('the people carry no address and name no dataset but the executive file', async () => {
    const out = buildNational(await nationalInput(TODAY));
    expect(out.people.map((p) => [p.source_key, p.party, p.origin.datasets])).toEqual([
      ['bioguide:Z000099', 'democratic', ['congress-executive']],
      ['uspres:900001', 'republican', ['congress-executive']],
    ]);
    expect(out.personSources.map((s) => s.bioguide)).toEqual(['Z000099', null]);
  });
});

describe('the window and the apportionment', () => {
  it('the next presidential general is kept when the window holds none ahead', () => {
    expect(presidentialElectionDates('2026-12-01')).toEqual(['2028-11-07']);
    expect(presidentialElectionDates('2025-06-01')).toEqual(['2024-11-05', '2028-11-07']);
    expect(presidentialElectionDates('2024-11-06')).toContain('2028-11-07');
  });

  it("the successor's election year turns on January 20", () => {
    expect(presidentialSuccessorYear('2026-12-01')).toBe(2028);
    expect(presidentialSuccessorYear('2028-12-01')).toBe(2028);
    expect(presidentialSuccessorYear('2029-01-20')).toBe(2032);
  });

  it('the 2020 apportionment serves 2024 and 2028, not 2032', async () => {
    expect(apportionmentCovers(2020, 2024)).toBe(true);
    expect(apportionmentCovers(2020, 2028)).toBe(true);
    expect(apportionmentCovers(2020, 2032)).toBe(false);
    const out = buildNational(await nationalInput('2030-06-01'));
    expect(out.elections.map((e) => e.election_date)).toEqual(['2032-11-02', '2032-11-02']);
    expect(out.electorContests).toEqual([]);
    expect(out.counts.elector_elections_unapportioned).toBe(2);
  });

  it('the same input gives the same output', async () => {
    const input = await nationalInput(TODAY);
    expect(JSON.stringify(buildNational(input))).toBe(JSON.stringify(buildNational(input)));
    expect(NATIONAL_OFFICES).toHaveLength(2);
  });
});

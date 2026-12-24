import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NJ_PARTY_FIXTURES } from '../../__fixtures__/nj/party/index.ts';
import {
  BURLINGTON_DEMOCRATIC_COMMITTEE,
  SALEM_DEMOCRATIC_COMMITTEE,
  SUSSEX_DEMOCRATIC_COMMITTEE,
  SUSSEX_REPUBLICAN_COMMITTEE,
} from '../../__fixtures__/nj/party/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CERTIFICATION,
  COUNTY_COMMITTEE_TYPE,
  DECLINATION,
  FILING_DEADLINE,
  FIRST_SERVED_YEAR,
  NJ_PARTY_COUNTY_CHAIR,
  NJ_PARTY_COUNTY_COMMITTEE,
  NJ_PARTY_NO_FILING,
  PARTY_MEMBER,
  PETITIONS_2025,
  PLACE_OF_FILING,
  PRIMARY_2025,
  PRIMARY_DATE,
  SIGNATURES,
  SIGNATURES_2024,
  njPartyPart,
} from './party.ts';

/** The part composed alone with the federal holidays (a family other than statewide gives none, D-951). */
const rules = partRulesForTest('NJ', njPartyPart);

const sussexDemocratic: OfficeRef = fixtureOffice('NJ', SUSSEX_DEMOCRATIC_COMMITTEE, 'sussex d');
const sussexRepublican: OfficeRef = fixtureOffice('NJ', SUSSEX_REPUBLICAN_COMMITTEE, 'sussex r');
const salemDemocratic: OfficeRef = fixtureOffice('NJ', SALEM_DEMOCRATIC_COMMITTEE, 'salem d');
/** A seat whose by-laws name no year: section 19:5-3 gives it none, so it has no cycle. */
const noCycle: OfficeRef = fixtureOffice('NJ', BURLINGTON_DEMOCRATIC_COMMITTEE, 'burlington d');

const petitionDeclaration: RuleDeclaration = {
  id: 'nj.nj_party_county_committee.party_primary',
  trackSet: NJ_PARTY_COUNTY_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn', 'petitionDue'],
    reason:
      'The petition is due on the 71st day before the primary, the Tuesday after the first Monday in June (2 to 8 June): always a Monday from 23 to 29 March. P.L.2024, c.107 kept the 2025 deadline on 71 days before the original Tuesday 3 June, Monday 24 March 2025. No federal holiday, and no New Jersey holiday (Good Friday is a Friday), falls on a Monday from 23 to 29 March',
  },
};

const SUITE: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures: NJ_PARTY_FIXTURES,
  declaredRules: [petitionDeclaration],
  officialHosts: ['nj.gov', 'pub.njleg.gov', 'dspace.njstatelib.org'],
  // A county committee member is elected at the party's primary only, nominated by the party's own
  // members by petition (N.J.S.A. 19:23-5): no independent filer exists (PIPE-rules-fixtures rule 2).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return NJ_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('NJ', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

function primary(date: string, party = 'democratic'): ContestRef {
  return { date, kind: 'primary', party };
}

describe('New Jersey party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nj/party.yaml names each id.
    expect(njPartyPart.family).toBe('party');
    expect(njPartyPart.schedules).toEqual([NJ_PARTY_COUNTY_COMMITTEE, NJ_PARTY_COUNTY_CHAIR]);
    expect(njPartyPart.trackSets).toEqual([NJ_PARTY_COUNTY_COMMITTEE, NJ_PARTY_NO_FILING]);
    for (const id of [...njPartyPart.schedules, ...njPartyPart.trackSets]) {
      expect(id).toMatch(/^nj_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(njPartyPart.schedules);
    expect(rules.trackSets).toEqual(njPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // 2023, 2024, 2025 and 2027, one primary per party each.
      expect(contests).toHaveLength(8);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(njPartyPart.runPlanOfficeTypes).toEqual([COUNTY_COMMITTEE_TYPE]);
    const plan = rules.runPlan(COUNTY_COMMITTEE_TYPE, 'party_primary', '2026-01-05');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'NJ');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    const notes = Object.fromEntries(plan.steps.map((s) => [s.id, s.note?.quote ?? null]));
    expect(notes['check_eligibility']).toBe(PARTY_MEMBER.quote);
    expect(notes['collect_signatures']).toBe(FILING_DEADLINE.quote);
    expect(notes['file_paperwork']).toBe(PLACE_OF_FILING.quote);
    // No other track has a plan of this part, nor a date before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(COUNTY_COMMITTEE_TYPE, track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan(COUNTY_COMMITTEE_TYPE, 'party_primary', '2022-12-31')).toBeNull();
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-05')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-01-05')).toBeNull();
  });

  it('county committee seats on the primary ballot', async () => {
    // Worked by hand: the Tuesday after the first Monday in June. Sussex County's Democratic seats
    // every four years from 2027 (so 2023, 2031 and 2035 too): 5 June 2023 is a Monday, so 6 June;
    // 2 June 2031 is the first Monday, so 3 June; 4 June 2035, so 5 June.
    const expected: Record<number, string> = {
      2023: '2023-06-06',
      2027: '2027-06-08',
      2031: '2031-06-03',
      2035: '2035-06-05',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2035; year += 1) {
        const contests = rules.contests({ office: sussexDemocratic, year });
        const date = expected[year];
        if (date === undefined) {
          expect(contests, String(year)).toEqual([]);
          continue;
        }
        expect(
          contests.map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation]),
        ).toEqual([
          [date, 'primary', 'democratic', true, PRIMARY_DATE],
          [date, 'primary', 'republican', true, PRIMARY_DATE],
        ]);
        for (const c of contests) {
          const tracks = rules.filingTracks({ office: sussexDemocratic, contest: c });
          expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
        }
      }
    });
    // Salem County's Democratic seats at the presidential-year primaries, 2024 and 2028.
    expect(rules.contests({ office: salemDemocratic, year: 2024 }).map((c) => c.date)).toEqual([
      '2024-06-04',
      '2024-06-04',
    ]);
    expect(rules.contests({ office: salemDemocratic, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: salemDemocratic, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-06-06',
      '2028-06-06',
    ]);
  });

  it('a seat whose by-laws name no year gets no contest', () => {
    for (let year = FIRST_SERVED_YEAR; year <= 2035; year += 1) {
      expect(rules.contests({ office: noCycle, year })).toEqual([]);
    }
  });

  it('one-time primary moves are versions', () => {
    // P.L.2024, c.107: the 2025 primary on 10 June, the petition deadline 71 days before 3 June.
    const [contest] = rules.contests({ office: sussexRepublican, year: 2025 });
    expect(contest?.date).toBe('2025-06-10');
    expect(contest?.dateCitation).toEqual(PRIMARY_2025);
    const [track] = rules.filingTracks({
      office: sussexRepublican,
      contest: primary('2025-06-10', 'republican'),
    });
    expect(track?.closesOn).toEqual({ value: '2025-03-24', citation: PETITIONS_2025 });
    expect(track?.petitionDue).toEqual({ value: '2025-03-24', citation: PETITIONS_2025 });
    // The statute's own date that year is not a primary of the part.
    expect(
      rules.filingTracks({ office: sussexRepublican, contest: primary('2025-06-03') }),
    ).toEqual([]);
    // Each fixtured year's primary and the text in force for it.
    for (const [date, citation] of [
      ['2023-06-06', PRIMARY_DATE],
      ['2024-06-04', PRIMARY_DATE],
      ['2025-06-10', PRIMARY_2025],
      ['2027-06-08', PRIMARY_DATE],
    ] as const) {
      const year = Number(date.slice(0, 4));
      const office =
        year === 2024 ? salemDemocratic : year === 2025 ? sussexRepublican : sussexDemocratic;
      const contests = rules.contests({ office, year });
      expect(contests.map((c) => [c.date, c.dateCitation])).toEqual([
        [date, citation],
        [date, citation],
      ]);
    }
  });

  it('the petition is filed with the municipal clerk before four o’clock of the 71st day', () => {
    // 2030 by hand: the primary is Tuesday 4 June (1 June 2030 is a Saturday, so the first Monday
    // is 3 June); 71 days before is Monday 25 March; three days after, Thursday 28 March.
    const [track, ...rest] = rules.filingTracks({
      office: noCycle,
      contest: primary('2030-06-04'),
    });
    expect(rest).toEqual([]);
    expect(track?.track).toBe('party_primary');
    expect(track?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track?.petitionOpens).toBeNull();
    expect(track?.closesOn).toEqual({ value: '2030-03-25', citation: FILING_DEADLINE });
    expect(track?.petitionDue).toEqual({ value: '2030-03-25', citation: FILING_DEADLINE });
    expect(track?.closesTime).toEqual({ value: '16:00', citation: FILING_DEADLINE });
    expect(track?.withdrawalDeadline).toEqual({ value: '2030-03-28', citation: DECLINATION });
    expect(track?.whereToFile).toEqual({ value: 'the municipal clerk', citation: PLACE_OF_FILING });
    // No section read sets a fee.
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it('petition signatures are cited counts', () => {
    const signatures = (date: string) =>
      rules.filingTracks({ office: noCycle, contest: primary(date) })[0]?.signatures ?? null;
    // From 3 February 2025 (P.L.2025, c.20): at least 10, or five per cent of the party's vote if
    // fewer, and never fewer than one.
    expect(signatures('2026-06-02')).toEqual({
      value: { kind: 'range', min: 1, max: 10 },
      citation: SIGNATURES,
    });
    expect(signatures('2025-06-10')?.citation).toEqual(SIGNATURES);
    // From 16 January 2024 to 2 February 2025, P.L.2023, c.288's text says the same.
    expect(signatures('2024-06-04')).toEqual({
      value: { kind: 'range', min: 1, max: 10 },
      citation: SIGNATURES_2024,
    });
    // Before it, no text was read: not known.
    expect(signatures('2023-06-06')).toBeNull();
  });

  it('no write-in track without a filing rule', () => {
    for (const date of ['2023-06-06', '2024-06-04', '2025-06-10', '2026-06-02', '2027-06-08']) {
      const kinds = rules
        .filingTracks({ office: noCycle, contest: primary(date, 'republican') })
        .map((t) => t.track);
      expect(kinds).toEqual(['party_primary']);
    }
  });

  it('the county clerk certifies the members elected thirteen days after the primary', () => {
    // The timelines' county clerk deadlines: 19 June 2023, 17 June 2024, 23 June 2025, 15 June
    // 2026, 21 June 2027.
    for (const [date, certified] of [
      ['2023-06-06', '2023-06-19'],
      ['2024-06-04', '2024-06-17'],
      ['2025-06-10', '2025-06-23'],
      ['2026-06-02', '2026-06-15'],
      ['2027-06-08', '2027-06-21'],
    ] as const) {
      expect(rules.certificationDate({ office: noCycle, contest: primary(date) })).toEqual({
        value: certified,
        citation: CERTIFICATION,
      });
    }
  });

  it('a contest other than the primary has no track and no certification', () => {
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-06-09', kind: 'primary', party: 'democratic' },
    ] as const) {
      expect(rules.filingTracks({ office: noCycle, contest })).toEqual([]);
      expect(rules.certificationDate({ office: noCycle, contest })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NJ', year, holidays: [] });
    expect(() =>
      njPartyPart.contests(
        { office: { ...noCycle, schedule: 'nj_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('NJ party: unknown schedule nj_primary'));
    expect(() =>
      njPartyPart.filingTracks(
        {
          office: { ...noCycle, trackSet: 'nj_partisan' },
          contest: primary('2026-06-02'),
        },
        holidays,
      ),
    ).toThrow(new RangeError('NJ party: unknown track set nj_partisan'));
    expect(() => rules.contests({ office: sussexDemocratic, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: sussexDemocratic, year: 2101 })).toThrow(RangeError);
  });
});

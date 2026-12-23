// Wisconsin's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from Wis. Stat. 5.02(21), 8.10,
// 8.25(4)(a), 119.08 and 120.06.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WI_SCHOOLS_FIXTURES } from '../../__fixtures__/wi/schools/index.ts';
import {
  MILWAUKEE_AT_LARGE,
  MILWAUKEE_DISTRICT,
  SCHOOL_BOARD,
  STATE_SUPERINTENDENT,
} from '../../__fixtures__/wi/schools/offices.ts';
import { TUESDAY, weekdayOf } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { WI_SCHOOL_SPRING, WI_SCHOOL_SUPERINTENDENT, wiSchoolsPart } from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('WI', wiSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_school_spring.nonpartisan',
    trackSet: WI_SCHOOL_SPRING,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026, 2027],
      // 1 January 2030 is a Tuesday, New Year's Day: 8.10(2)(a) and 120.06(6)(b)2. move the last
      // day to the next day, Wednesday 2 January.
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        'The last day is the first Tuesday in January (1 to 7 January), which only New Year’s Day can meet; it last did in 2019 and next does in 2030, and the 2024 to 2027 notices show the Tuesday unmoved.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures: WI_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: [
    'fredericsd.org',
    'townofnevawi.gov',
    'nicolet.k12.wi.us',
    'cedarburg.k12.wi.us',
    'docs.legis.wisconsin.gov',
  ],
  // No party designation appears on the spring ballot (5.60(1)(ar)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

type Office = typeof SCHOOL_BOARD;

function tracks(office: Office, contest: ContestRef, caseId = 'hand'): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('WI', office, caseId), contest });
}

function spring(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('WI school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(wiSchoolsPart.schedules).toEqual([WI_SCHOOL_SPRING, WI_SCHOOL_SUPERINTENDENT]);
    expect(wiSchoolsPart.trackSets).toEqual([WI_SCHOOL_SPRING]);
    for (const id of [...wiSchoolsPart.schedules, ...wiSchoolsPart.trackSets]) {
      expect(id.startsWith('wi_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WI_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    for (const office of [MILWAUKEE_AT_LARGE, MILWAUKEE_DISTRICT]) {
      expect(tracks(office, spring('2026-04-07')).map((t) => t.track)).toEqual(['nonpartisan']);
    }
    // The spring primary files nothing of its own: candidates file once, for the election.
    expect(tracks(SCHOOL_BOARD, { date: '2026-02-17', kind: 'primary', party: null })).toEqual([]);
  });

  it('the spring primary is not a contest', () => {
    // 5.02(21): the first Tuesday in April; the February primary is held only when needed
    // (120.06(7)(b), 8.11), so it is never a contest.
    const board = fixtureOffice('WI', SCHOOL_BOARD, 'hand');
    expect(rules.contests({ office: board, year: 2026 }).map((c) => [c.date, c.kind])).toEqual([
      ['2026-04-07', 'general'],
    ]);
    expect(rules.contests({ office: board, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-04-04', 'general'],
    ]);
    for (const c of rules.contests({ office: board, year: 2027 })) {
      expect(c.party).toBeNull();
      expect(c.electsOutright).toBe(false);
    }
    expect(() => rules.contests({ office: board, year: 2023 })).toThrow(RangeError);
  });

  it('the State Superintendent is elected every fourth spring from 1917', () => {
    const superintendent = fixtureOffice('WI', STATE_SUPERINTENDENT, 'hand');
    const years = [2025, 2026, 2027, 2028, 2029].filter(
      (year) => rules.contests({ office: superintendent, year }).length > 0,
    );
    expect(years).toEqual([2025, 2029]);
    // The first Tuesday in April 2029 is 3 April.
    const [c] = rules.contests({ office: superintendent, year: 2029 });
    expect([c?.date, c?.kind, c?.dateCitation.citation]).toEqual([
      '2029-04-03',
      'general',
      'Wis. Stat. 8.25(4)(a)',
    ]);
  });

  it('preserves the declaration deadline when nomination papers are conditional', () => {
    const [track] = tracks(SCHOOL_BOARD, spring('2026-04-07'));
    expect(track?.petitionOpens).toBeNull();
    expect(track?.closesOn.value).toBe('2026-01-06');
    expect(track?.closesOn.citation.citation).toBe('Wis. Stat. 120.06(6)(b)2.');
    expect(track?.closesOn.citation.sourceUrl).toBe(
      'https://docs.legis.wisconsin.gov/statutes/statutes/120/i/06',
    );
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.quote).toContain('no later than 5 p.m.');
    expect(track?.petitionDue).toBeNull();
    expect(track?.opensOn).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.withdrawalDeadline).toBeNull();
    expect(track?.whereToFile?.value).toBe('the school district clerk');
  });

  it('requires a district and election match for the Cedarburg notice', () => {
    const office = { ...SCHOOL_BOARD, districtKey: 'tiger:unsd:5502460' };
    const contest = spring('2027-04-06');
    const [track] = tracks(office, contest);
    expect(track?.petitionOpens?.value).toBe('2026-12-01');
    expect(track?.petitionDue?.value).toBe('2027-01-05');
    expect(track?.petitionDue?.citation).toEqual(track?.petitionOpens?.citation);
    expect(track?.petitionDue?.citation.quote).toContain('Nomination papers are required.');
    expect(track?.petitionDue?.citation.sourceUrl).toContain('cedarburg.k12.wi.us/');
    expect(track?.signatures).toBeNull();
    expect(track?.closesOn.citation.citation).toBe('Wis. Stat. 120.06(6)(b)2.');
    for (const [other] of [
      tracks({ ...office, districtKey: 'tiger:elsd:5502460' }, contest),
      tracks({ ...office, jurisdictionKind: 'city' }, contest),
      tracks({ ...office, templateKey: 'other' }, contest),
      tracks(SCHOOL_BOARD, contest),
      tracks(office, spring('2026-04-07')),
      tracks(office, spring('2027-04-07')),
      tracks(office, spring('2028-04-04')),
    ]) {
      expect(other?.petitionOpens).toBeNull();
      expect(other?.petitionDue).toBeNull();
    }
  });

  it('signatures are a range', () => {
    // 8.10(3)(a): statewide offices 2,000 to 4,000; 8.10(3)(i): Milwaukee election districts 400
    // to 800. A candidate must reach the minimum.
    const [state] = tracks(STATE_SUPERINTENDENT, spring('2025-04-01'));
    expect(state?.signatures?.value).toEqual({ kind: 'range', min: 2000, max: 4000 });
    expect(state?.signatures?.citation.citation).toBe('Wis. Stat. 8.10(3)(a)');
    expect(state?.whereToFile?.value).toBe('the office of the elections commission');
    if (state?.signatures) {
      const office = fixtureOffice('WI', STATE_SUPERINTENDENT, 'hand');
      expect(evaluateSignatures(state.signatures.value, { office })).toBe(2000);
    }
    const [district] = tracks(MILWAUKEE_DISTRICT, spring('2026-04-07'));
    expect(district?.signatures?.value).toEqual({ kind: 'range', min: 400, max: 800 });
    expect(district?.closesOn.citation.citation).toBe('Wis. Stat. 8.10(2)(a)');
    expect(district?.whereToFile?.value).toBe(
      'the municipal clerk or board of election commissioners',
    );
    // Neither the papers a ch. 120 board needs nor the at-large Milwaukee range is known.
    expect(tracks(SCHOOL_BOARD, spring('2026-04-07'))[0]?.signatures).toBeNull();
    expect(tracks(MILWAUKEE_AT_LARGE, spring('2026-04-07'))[0]?.signatures).toBeNull();
  });

  it('the deadline on New Year’s Day', () => {
    // No published year from 2021 shows it (the last was 2019); worked by hand: the first Tuesday
    // in January 2030 is 1 January, a holiday, so the last day is Wednesday 2 January.
    const [track] = tracks(SCHOOL_BOARD, spring('2030-04-02'));
    expect(track?.closesOn.value).toBe('2030-01-02');
    expect(track?.petitionDue).toBeNull();
    const [milwaukee] = tracks(MILWAUKEE_DISTRICT, spring('2030-04-02'));
    expect(milwaukee?.petitionDue?.value).toBe('2030-01-02');
    expect(milwaukee?.petitionOpens?.value).toBe('2029-12-01');
    expect(track?.closesOn.citation.quote).toContain('or on the next day if Tuesday is a holiday');
    // The years around it keep the Tuesday: 4 January 2028, 2 January 2029, 7 January 2031.
    for (const [election, closes] of [
      ['2028-04-04', '2028-01-04'],
      ['2029-04-03', '2029-01-02'],
      ['2031-04-01', '2031-01-07'],
    ] as const) {
      const [t] = tracks(SCHOOL_BOARD, spring(election));
      expect(t?.closesOn.value, election).toBe(closes);
      expect(weekdayOf(closes)).toBe(TUESDAY);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of WI_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const statesHour = /5(:00)? p\.m\./.test(fixtureCase.quote);
        for (const expected of fixtureCase.expect) {
          if (!statesHour) {
            expect(expected.closesTime ?? null, fixtureCase.id).toBeNull();
          }
        }
        for (const track of tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('no certification date', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('WI', SCHOOL_BOARD, 'hand'),
        contest: spring('2026-04-07'),
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(wiSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'state-education-board']);
    for (const officeTypeId of wiSchoolsPart.runPlanOfficeTypes) {
      const template = rules.runPlan(officeTypeId, 'nonpartisan', '2026-01-06');
      expect(template, officeTypeId).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'WI');
        }).not.toThrow();
        expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['register_committee', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(
      rules.runPlan('school-board', 'nonpartisan', '2026-01-06')?.steps[0]?.note?.ruleCitation,
    ).toBe('Wis. Stat. 120.05(1)(d)');
    const filing = rules
      .runPlan('school-board', 'nonpartisan', '2027-01-05')
      ?.steps.find((s) => s.id === 'file_paperwork');
    expect(filing?.when).toBe('always');
    expect(filing?.note?.quote).toContain('If the school district contains territory');
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-06')).toBeNull();
    expect(rules.runPlan('state-house', 'nonpartisan', '2026-01-06')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // The 2030 roll case and any 2028 date are worked by hand, never fixtures (D-380).
    for (const fixture of WI_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/2028-|2029-|2030-/.test(text), fixture.source.url).toBe(false);
    }
  });
});

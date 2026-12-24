import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OR_MUNICIPAL_EARLIER_FIXTURES,
  OR_MUNICIPAL_FIXTURES,
} from '../../__fixtures__/or/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  INCUMBENT,
  INCUMBENT_FROM,
  OR_MUNI_GENERAL,
  OR_MUNI_NONPARTISAN,
  orMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('OR', orMunicipalPart);

// The general election falls on a Tuesday from November 2 to 8. The 70th day before it is a
// Tuesday from August 24 to 30, the 77th a Tuesday from August 17 to 23, the 67th a Friday from
// August 27 to September 2; the primary is a Tuesday from May 15 to 21, so the 15th day after it is
// a Wednesday from May 30 to June 5. The holidays of ORS 187.010 in those weeks are Memorial Day
// (a Monday, May 25 to 31) and Labor Day (a Monday, September 1 to 7); none is ever observed on a
// Tuesday, a Wednesday or a Friday of those ranges.
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'or.or_muni_nonpartisan.nonpartisan',
    trackSet: OR_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 221.180(2) fixes the window on a Wednesday from May 30 to June 5 and a Tuesday from August 24 to 30, days no holiday of the state list can take',
    },
  },
  {
    id: 'or.or_muni_nonpartisan.incumbent',
    trackSet: OR_MUNI_NONPARTISAN,
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'HB 4024 (2024) section 17b closes an elected incumbent seven days before the 70th day, a Tuesday from August 17 to 23; the opening is that of the nonpartisan rule; no holiday can take either',
    },
    years: {
      newRegime: true,
      since: INCUMBENT_FROM,
      statute: INCUMBENT,
      fields: ['closesOn'],
      reason:
        'HB 4024 (2024) section 17b became operative on 1 January 2026; its only published general election is 2026',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OR',
  rules,
  fixtures: OR_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['oregonlegislature.gov', 'olis.oregonlegislature.gov', 'sos.oregon.gov'],
  // City offices are nonpartisan (the Secretary of State's manual: "Mayor, City Councilor").
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'OR',
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: OR_MUNI_GENERAL,
    trackSet: OR_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function tracksOf(date: string) {
  return rules.filingTracks({ office: COUNCIL, contest: general(date) });
}

describe('Oregon municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
    it('the published 2024 and 2026 calendars are present', () => {
      const years = OR_MUNICIPAL_FIXTURES.flatMap((f) => f.contests.map((c) => c.year));
      expect(years).toEqual(expect.arrayContaining([2024, 2026]));
    });
    it('the 2020 calendar matches, with no roll walk', async () => {
      // Its roll walk would read the 2019 and 2020 holiday lists, which the federal list lacks;
      // the dates need no holiday (the declared never-roll arithmetic covers them).
      const earlier: StateSuiteInput = { ...suite, fixtures: OR_MUNICIPAL_EARLIER_FIXTURES };
      await eachZone(() => {
        for (const check of [
          checkMatchesCalendar,
          checkCitesStatute,
          checkValidFrom,
          checkOfficialSource,
        ]) {
          expect(check(earlier)).toEqual([]);
        }
      });
      expect(
        OR_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toEqual(['2020-11-03']);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...orMunicipalPart.schedules, ...orMunicipalPart.trackSets];
    expect(ids).toEqual(['or_muni_general', 'or_muni_nonpartisan']);
    for (const id of ids) {
      expect(id.startsWith('or_muni_'), id).toBe(true);
    }
    expect(orMunicipalPart.family).toBe('municipal');
    // That the fragment names each id, and only these, is the expansion test's check.
  });

  it('one track of each kind', () => {
    for (const fixture of [...OR_MUNICIPAL_FIXTURES, ...OR_MUNICIPAL_EARLIER_FIXTURES]) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(tracksOf('2024-11-05').map((t) => t.track)).toEqual(['nonpartisan']);
    expect(tracksOf('2028-11-07').map((t) => t.track)).toEqual(['nonpartisan', 'incumbent']);
  });

  it('cities elect at the even-year November general', () => {
    // ORS 254.056(1): the first Tuesday after the first Monday in November of each even year.
    expect(contestsOf(COUNCIL, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(COUNCIL, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(COUNCIL, 2027)).toEqual([]);
    expect(contestsOf(COUNCIL, 2029)).toEqual([]);
    const [contest] = rules.contests({ office: COUNCIL, year: 2028 });
    expect([contest?.dateCitation.citation, contest?.electsOutright]).toEqual([
      'ORS 254.056(1)',
      false,
    ]);
  });

  it('the window of 2028, worked by hand', () => {
    // November 7, 2028; the primary is May 16 (the third Tuesday in May). Opens May 16 + 15 days =
    // May 31; closes 70 days before the general, August 29; an incumbent 77 days before, August 22;
    // withdrawal 67 days before, September 1.
    const [declaration, incumbent] = tracksOf('2028-11-07');
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
      declaration?.whereToFile?.value,
      declaration?.fee,
      declaration?.signatures,
    ]).toEqual([
      'nonpartisan',
      '2028-05-31',
      '2028-08-29',
      '17:00',
      '2028-09-01',
      'the city elections officer',
      null,
      null,
    ]);
    expect([
      declaration?.opensOn?.citation.citation,
      declaration?.closesOn.citation.citation,
      declaration?.closesTime?.citation.citation,
      declaration?.withdrawalDeadline?.citation.citation,
      declaration?.whereToFile?.citation.citation,
    ]).toEqual([
      'ORS 221.180(2)',
      'ORS 221.180(2)',
      'ORS 246.021(1)',
      'ORS 249.830(2)(b)',
      'ORS 221.180(3)',
    ]);
    expect([
      incumbent?.track,
      incumbent?.opensOn?.value,
      incumbent?.closesOn.value,
      incumbent?.closesTime?.value,
      incumbent?.withdrawalDeadline?.value,
      incumbent?.closesOn.citation.citation,
    ]).toEqual([
      'incumbent',
      '2028-05-31',
      '2028-08-22',
      '17:00',
      '2028-09-01',
      '2024 Oregon Laws, HB 4024 (Enrolled) section 17b',
    ]);
  });

  it('no incumbent track before HB 4024 section 17b became operative', () => {
    expect(tracksOf('2024-11-05').map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2024-08-27'],
    ]);
    expect(tracksOf('2026-11-03').map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-08-25'],
      ['incumbent', '2026-08-18'],
    ]);
  });

  it('no track before the calendars read, and none for a contest that is not the general', () => {
    expect(tracksOf('2018-11-06')).toEqual([]);
    expect(
      rules.filingTracks({
        office: COUNCIL,
        contest: { date: '2028-05-16', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of [...OR_MUNICIPAL_FIXTURES, ...OR_MUNICIPAL_EARLIER_FIXTURES]) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('no canvass date is given', () => {
    expect(
      rules.certificationDate({ office: COUNCIL, contest: general('2028-11-07') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(orMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'city-officer']);
    const tracks: readonly (TrackKind | null)[] = [
      'nonpartisan',
      'incumbent',
      'write_in',
      'party_primary',
      null,
    ];
    for (const type of orMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = orMunicipalPart.runPlan(type, track, '2026-06-03');
        if (track !== 'nonpartisan' && track !== 'incumbent') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'OR');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('ORS 221.180(3)');
      }
    }
    expect(orMunicipalPart.runPlan('mayor', 'nonpartisan', '2019-12-31')).toBeNull();
    expect(orMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-06-03')).toBeNull();
  });
});

import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_MUNICIPAL_FIXTURES } from '../../__fixtures__/mt/municipal/index.ts';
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
  HB_207_FROM,
  MT_MUNI_MUNICIPAL,
  MT_MUNI_NONPARTISAN,
  MT_MUNI_UNANCHORED,
  WINDOW_2025,
  WRITE_IN_2025,
  mtMayorNextCycle,
  mtMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('MT', mtMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_muni_nonpartisan.nonpartisan',
    trackSet: MT_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // 105 days before the Tuesday primary is a Tuesday (May 27 to June 2) and 90 days before it a
    // Wednesday (June 11 to 17): Memorial Day is a Monday and no other holiday falls in those weeks.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'MCA 13-10-201(7) as amended in 2025 opens the period on a Tuesday from May 27 to June 2 and closes it on a Wednesday from June 11 to 17, days no holiday of the state list can take',
    },
    years: {
      newRegime: true,
      since: HB_207_FROM,
      statute: WINDOW_2025,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) set the 105- and 90-day window on its approval, 12 May 2025; its only published municipal year is 2025, and the next municipal election is in 2027',
    },
  },
  {
    id: 'mt.mt_muni_nonpartisan.write_in',
    trackSet: MT_MUNI_NONPARTISAN,
    track: 'write_in',
    // The 90th day before the Tuesday general is a Wednesday from August 4 to 10: no holiday.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'MCA 13-1-403(2)(a) as amended in 2025 closes the write-in declaration on the 90th day before the general, a Wednesday from August 4 to 10 that no holiday can take',
    },
    years: {
      newRegime: true,
      since: HB_207_FROM,
      statute: WRITE_IN_2025,
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) moved the write-in deadline to the 90th day on its approval, 12 May 2025; its only published municipal year is 2025, and the next municipal general is in 2027',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MT',
  rules,
  fixtures: MT_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['mca.legmt.gov', 'archive.legmt.gov', 'flatheadcounty.gov'],
  // Each municipality's plan of government elects on a partisan or a nonpartisan basis (MCA
  // 7-3-219): no municipal office type is partisan statewide.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MT',
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: null,
    schedule: MT_MUNI_MUNICIPAL,
    trackSet: MT_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const MAYOR = office({ templateKey: 'mayor', officeTypeId: 'mayor', schedule: MT_MUNI_UNANCHORED });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: null };
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('Montana municipal family', () => {
  // Municipal officers are elected only in odd years (MCA 13-1-104(3)): the 2024 and 2026 cycles
  // are the even-year elections of other families, so the cycles check is the state test's.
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
  });

  it('ids carry the family prefix', () => {
    const ids = [...mtMunicipalPart.schedules, ...mtMunicipalPart.trackSets];
    expect(ids).toEqual(['mt_muni_municipal', 'mt_muni_unanchored', 'mt_muni_nonpartisan']);
    for (const id of ids) {
      expect(id.startsWith('mt_muni_'), id).toBe(true);
    }
    expect(mtMunicipalPart.family).toBe('municipal');
    // That the fragment names each id, and only these, is the expansion test's check.
  });

  it('one track of each kind', () => {
    for (const fixture of MT_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    const kinds = (contest: ContestRef) =>
      rules.filingTracks({ office: COUNCIL, contest }).map((t) => t.track);
    expect(kinds(primary('2027-09-14'))).toEqual(['nonpartisan']);
    expect(kinds(general('2027-11-02'))).toEqual(['write_in']);
  });

  it('municipal elections are held in odd years', () => {
    // 13-1-107(2): the Tuesday following the second Monday in September; 13-1-104(1), (3)(a): the
    // first Tuesday after the first Monday in November of each odd-numbered year.
    expect(contestsOf(COUNCIL, 2025)).toEqual([
      ['2025-09-09', 'primary', null],
      ['2025-11-04', 'general', null],
    ]);
    expect(contestsOf(COUNCIL, 2023)).toEqual([
      ['2023-09-12', 'primary', null],
      ['2023-11-07', 'general', null],
    ]);
    expect(contestsOf(COUNCIL, 2027)).toEqual([
      ['2027-09-14', 'primary', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(contestsOf(COUNCIL, 2026)).toEqual([]);
    expect(rules.contests({ office: COUNCIL, year: 2027 }).map((c) => c.electsOutright)).toEqual([
      false,
      false,
    ]);
  });

  it('a mayor with no cited cycle has no contest, and one with a derived cycle has its years', () => {
    for (const year of [2025, 2026, 2027]) {
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    const derived = office({
      ...MAYOR,
      derivedCycle: {
        first: 2025,
        every: 4,
        citation: WINDOW_2025,
      },
    });
    expect(contestsOf(derived, 2027)).toEqual([]);
    expect(contestsOf(derived, 2029)).toEqual([
      ['2029-09-11', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
  });

  it('the 2025 window, from 105 days to 5 p.m. 90 days before the primary', () => {
    const [track] = rules.filingTracks({ office: COUNCIL, contest: primary('2027-09-14') });
    // 2027 worked by hand: September 14 less 105 days is Tuesday June 1; less 90, Wednesday June 16.
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime?.value,
    ]).toEqual(['nonpartisan', '2027-06-01', '2027-06-16', '17:00']);
    expect(track?.closesOn.citation.citation).toBe('MCA 13-10-201(7)');
    expect(track?.whereToFile?.value).toBe('the county election administrator');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.withdrawalDeadline?.value).toBe('2027-06-16');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('MCA 13-1-403(3)');
    expect(track?.fee).toBeNull();
  });

  it('the 2023 window and write-in deadline under the text in force before HB 207', () => {
    // Beaverhead County's notice of April 19, 2023: "Candidate filing for the 2023 Municipal
    // Elections opens on Thursday, April 20, 2023 and closes on Monday, June 19, 2023 at 5:00 PM."
    // September 12 less 145 days is April 20 and less 85 days June 19. Montana's legal holidays
    // (MCA 1-1-216) have none in June, so this case runs on weekends alone (the federal list's
    // Juneteenth is not a Montana holiday; the state test runs it with Montana's own list).
    const weekendsOnly = partRulesForTest('MT', mtMunicipalPart, (year) => ({
      state: 'MT',
      year,
      holidays: [],
    }));
    const [declaration] = weekendsOnly.filingTracks({
      office: COUNCIL,
      contest: primary('2023-09-12'),
    });
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2023-04-20',
      '2023-06-19',
    ]);
    expect(declaration?.closesOn.citation.validTo).toBe('2025-05-11');
    // The write-in deadline, the 65th day before November 7, 2023, is Sunday September 3; Monday
    // September 4 is Labor Day, so 1-1-307 moves it to Tuesday September 5.
    const [writeIn] = rules.filingTracks({ office: COUNCIL, contest: general('2023-11-07') });
    expect([writeIn?.track, writeIn?.closesOn.value, writeIn?.closesTime?.value]).toEqual([
      'write_in',
      '2023-09-05',
      '17:00',
    ]);
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.closesOn.citation.citation).toBe('MCA 1-1-307');
  });

  it('the write-in declaration is due on the 90th day before the general from 2025', () => {
    const due = (date: string) =>
      rules.filingTracks({ office: COUNCIL, contest: general(date) })[0]?.closesOn.value;
    // 2025: November 4 less 90 days is Wednesday August 6; 2027: November 2, Wednesday August 4.
    expect(due('2025-11-04')).toBe('2025-08-06');
    expect(due('2027-11-02')).toBe('2027-08-04');
  });

  it('canvass closes within 14 days after the election (MCA 13-15-401(1))', () => {
    expect(
      rules.certificationDate({ office: COUNCIL, contest: general('2025-11-04') }),
    ).toMatchObject({
      value: '2025-11-18',
      citation: { citation: 'MCA 13-15-401(1)' },
    });
    expect(
      rules.certificationDate({ office: COUNCIL, contest: general('2027-11-02') })?.value,
    ).toBe('2027-11-16');
  });

  it('derives the next odd-year mayor cycle from official results or candidate lists', () => {
    const regular = mtMayorNextCycle({
      electionDate: '2025-11-04',
      contestTitle: 'City of Fixture Mayor',
      sourceUrl: 'https://flatheadcounty.gov/elections/2025-municipal-results',
    });
    expect(regular).toMatchObject({ first: 2025, every: 4 });
    expect(contestsOf(office({ ...MAYOR, derivedCycle: regular }), 2029)).toEqual([
      ['2029-09-11', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(contestsOf(office({ ...MAYOR, derivedCycle: regular }), 2027)).toEqual([]);

    const candidateList = mtMayorNextCycle({
      electionDate: '2025-11-04',
      contestTitle: 'Mayor - Unexpired Term',
      sourceUrl: 'https://yellowstonecountymt.gov/elections/2025-candidates',
      sourceKind: 'candidate_list',
    });
    expect(candidateList).toMatchObject({
      first: 2027,
      every: 4,
      citation: { citation: 'Official 2025 municipal candidate list; MCA 7-4-4302' },
    });

    // Rejects even-year dates, non-November dates, and private sites.
    expect(
      mtMayorNextCycle({
        electionDate: '2026-11-03',
        contestTitle: 'Mayor',
        sourceUrl: 'https://flatheadcounty.gov/results',
      }),
    ).toBeNull();
    expect(
      mtMayorNextCycle({
        electionDate: '2025-11-04',
        contestTitle: 'Mayor',
        sourceUrl: 'https://example.invalid/results',
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(mtMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    const tracks: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    for (const type of mtMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = mtMunicipalPart.runPlan(type, track, '2027-06-01');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'MT');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('MCA 13-10-201(2)(b)');
      }
    }
    expect(mtMunicipalPart.runPlan('school-board', 'nonpartisan', '2027-06-01')).toBeNull();
  });
});

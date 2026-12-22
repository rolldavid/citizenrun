import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ID_MUNICIPAL_EARLIER_FIXTURES,
  ID_MUNICIPAL_FIXTURES,
} from '../../__fixtures__/id/municipal/index.ts';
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
  CH_113_FROM,
  ID_MUNI_GENERAL,
  ID_MUNI_NONPARTISAN,
  ID_MUNI_UNANCHORED,
  WINDOW_2025,
  WRITE_IN_2025,
  idMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('ID', idMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'id.id_muni_nonpartisan.nonpartisan',
    trackSet: ID_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // The general city election falls on a Tuesday from November 2 to 8. To 30 June 2025 the window
    // ran from the eleventh Monday (71 days before: August 23 to 29) to the ninth Friday (60 days
    // before: September 3 to 9); from 1 July 2025 from the twelfth Monday (78 days before: August 16
    // to 22) to the tenth Friday (67 days before: August 27 to September 2). Labor Day, the only
    // holiday of those weeks, is a Monday from September 1 to 7.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 50-410(1) (to 30 June 2025) and 34-1404 (from 1 July 2025) fix the window on a Monday in late August and a Friday from August 27 to September 9, days no holiday of the state list can take',
    },
  },
  {
    id: 'id.id_muni_nonpartisan.write_in',
    trackSet: ID_MUNI_NONPARTISAN,
    track: 'write_in',
    // The ninth Friday before a Tuesday from November 2 to 8 is 60 days before it: September 3 to 9,
    // when no holiday falls on a Friday.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-1407(1) closes the write-in declaration at 5 p.m. on the ninth Friday before the election, a Friday from September 3 to 9 that no holiday can take',
    },
    years: {
      newRegime: true,
      since: CH_113_FROM,
      statute: WRITE_IN_2025,
      fields: ['closesOn'],
      reason:
        '2025 Idaho Sess. Laws ch. 113 set the ninth Friday for city write-ins from 1 July 2025; its published general city elections are 2025 and the 2027 calendar',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'ID',
  rules,
  fixtures: ID_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['legislature.idaho.gov', 'sos.idaho.gov', 'voteidaho.gov'],
  // City elections are nonpartisan: "There shall be no mention relating to party" (50-406).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'ID',
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: ID_MUNI_GENERAL,
    trackSet: ID_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const MAYOR = office({ templateKey: 'mayor', officeTypeId: 'mayor', schedule: ID_MUNI_UNANCHORED });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function tracksOf(date: string) {
  return rules.filingTracks({ office: COUNCIL, contest: general(date) });
}

describe('Idaho municipal family', () => {
  // City offices are elected only in odd years (50-402(a)): the 2024 and 2026 cycles are the
  // even-year elections of other families, so the cycles check is the state test's.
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
    it('the 2019 and 2021 calendars match, with no roll walk', async () => {
      // Their roll walk would read the 2018 and 2020 holiday lists, which the federal list lacks;
      // the dates themselves need no holiday (the declared never-roll arithmetic covers them).
      const earlier: StateSuiteInput = { ...suite, fixtures: ID_MUNICIPAL_EARLIER_FIXTURES };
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
        ID_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toEqual(['2019-11-05', '2021-11-02']);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...idMunicipalPart.schedules, ...idMunicipalPart.trackSets];
    expect(ids).toEqual(['id_muni_general', 'id_muni_unanchored', 'id_muni_nonpartisan']);
    for (const id of ids) {
      expect(id.startsWith('id_muni_'), id).toBe(true);
    }
    expect(idMunicipalPart.family).toBe('municipal');
    // That the fragment names each id, and only these, is the expansion test's check.
  });

  it('one track of each kind', () => {
    for (const fixture of ID_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(tracksOf('2029-11-06').map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    expect(tracksOf('2023-11-07').map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it('cities elect in odd Novembers', () => {
    // 50-402(a): the first Tuesday succeeding the first Monday in November of each odd year.
    expect(contestsOf(COUNCIL, 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contestsOf(COUNCIL, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(contestsOf(COUNCIL, 2029)).toEqual([['2029-11-06', 'general', null]]);
    expect(contestsOf(COUNCIL, 2026)).toEqual([]);
    expect(contestsOf(COUNCIL, 2028)).toEqual([]);
    expect(rules.contests({ office: COUNCIL, year: 2027 })[0]?.dateCitation.citation).toBe(
      'Idaho Code § 50-402(a)',
    );
    expect(rules.contests({ office: COUNCIL, year: 2027 })[0]?.electsOutright).toBe(false);
  });

  it('a mayor with no cited cycle has no contest, and one with a derived cycle has its years', () => {
    for (const year of [2025, 2026, 2027]) {
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    const derived = office({
      ...MAYOR,
      derivedCycle: { first: 2025, every: 4, citation: WINDOW_2025 },
    });
    expect(contestsOf(derived, 2027)).toEqual([]);
    expect(contestsOf(derived, 2029)).toEqual([['2029-11-06', 'general', null]]);
  });

  it('the window from 1 July 2025, worked by hand for 2029', () => {
    // November 6, 2029: the twelfth Monday before is August 20 (the Monday before is November 5,
    // less 77 days), the tenth Friday August 31 (November 2 less 63 days), the ninth Friday
    // September 7.
    const [declaration, writeIn] = tracksOf('2029-11-06');
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
      declaration?.whereToFile?.value,
    ]).toEqual([
      'nonpartisan',
      '2029-08-20',
      '2029-08-31',
      '17:00',
      '2029-09-07',
      'the city clerk',
    ]);
    expect(declaration?.closesOn.citation.citation).toBe(
      'Idaho Code § 34-1404(4) (§ 34-1404(3) before 1 July 2026)',
    );
    expect(declaration?.whereToFile?.citation.citation).toBe('Idaho Code § 50-410(1)');
    expect(declaration?.withdrawalDeadline?.citation.citation).toBe('Idaho Code § 34-1405A');
    expect([writeIn?.track, writeIn?.closesOn.value, writeIn?.closesTime?.value]).toEqual([
      'write_in',
      '2029-09-07',
      '17:00',
    ]);
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.withdrawalDeadline?.value).toBe('2029-09-07');
    expect(writeIn?.closesOn.citation.citation).toBe('Idaho Code § 34-1407(1)');
  });

  it('the window to 30 June 2025, from the eleventh Monday to the ninth Friday', () => {
    // November 7, 2023: the Monday before is November 6; less 70 days, August 28. The Friday before
    // is November 3; less 56 days, September 8. Before ch. 113 no write-in track is given and the
    // withdrawal deadline is not known.
    const [declaration] = tracksOf('2023-11-07');
    expect([
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.withdrawalDeadline,
    ]).toEqual(['2023-08-28', '2023-09-08', null]);
    expect(declaration?.closesOn.citation.validTo).toBe('2025-06-30');
  });

  it('the fee of $40, or a petition of five electors in its place', () => {
    for (const date of ['2023-11-07', '2027-11-02']) {
      const [declaration] = tracksOf(date);
      expect(declaration?.fee?.value).toEqual({ kind: 'fixed', cents: 4000 });
      expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
      expect(
        declaration?.alternatives.map((a) => [
          a.kind,
          a.signatures.value,
          a.signatures.citation.citation,
        ]),
      ).toEqual([['petition_in_lieu_of_fee', { kind: 'fixed', count: 5 }, 'Idaho Code § 50-406']]);
    }
  });

  it('no track before the 2014 text, and none for a contest that is not the general', () => {
    expect(tracksOf('2013-11-05')).toEqual([]);
    expect(
      rules.filingTracks({
        office: COUNCIL,
        contest: { date: '2027-12-02', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('no canvass date is given', () => {
    expect(rules.certificationDate({ office: COUNCIL, contest: general('2027-11-02') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(idMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    const tracks: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    for (const type of idMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = idMunicipalPart.runPlan(type, track, '2027-08-16');
        if (track === null) {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'ID');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe(
          track === 'write_in' ? 'Idaho Code § 34-1407(1)' : 'Idaho Code § 50-410(1)',
        );
      }
    }
    expect(idMunicipalPart.runPlan('mayor', 'nonpartisan', '2014-06-30')).toBeNull();
    expect(idMunicipalPart.runPlan('school-board', 'nonpartisan', '2027-08-16')).toBeNull();
  });
});

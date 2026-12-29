import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MS_MUNICIPAL_FIXTURES } from '../../__fixtures__/ms/municipal/index.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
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
  MS_MUNI_PARTISAN,
  MS_MUNI_REGULAR,
  msMunicipalPart,
  municipalGeneralDate,
  municipalPrimaryDate,
  qualifyingDeadline,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test. `federalHolidays`
// lists the holidays of 5 U.S.C. 6103 from 2021; the fixtures reach back to the 2017 and 2021
// cycles, whose roll proofs read the calendars of 2016 and 2020, so those earlier years are given
// no holiday here: their published deadlines (Friday 3 March 2017, Friday 5 February 2021) moved
// for none. The state test runs the same cases on the state's own holidays.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'MS',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('MS', msMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_muni_partisan.party_primary',
    trackSet: MS_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The fee is due sixty days before the first municipal primary (23-15-309(1)), always a Tuesday, so the deadline is always a Friday: from 31 January to 6 February before an April primary, and from 2 to 8 March before the May primary of 2017; no legal holiday of the state or the nation falls on a Friday in either range',
    },
  },
  {
    id: 'ms.ms_muni_partisan.independent',
    trackSet: MS_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due on the day the party fee is due (23-15-361(1)), sixty days before a Tuesday primary: always a Friday from 31 January to 6 February (2 to 8 March in 2017), on which no legal holiday of the state or the nation falls',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures: MS_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  // Municipal officers are nominated at party primaries (23-15-309(1)).
  partisanOfficeTypes: ['mayor', 'city-council'],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MS',
    templateKey: 'municipal-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '28049',
    partisan: true,
    schedule: MS_MUNI_REGULAR,
    trackSet: MS_MUNI_PARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const BOARD = office({ templateKey: 'municipal-governing-board', officeTypeId: 'city-council' });

const PRIMARY_2025: ContestRef = { date: '2025-04-01', kind: 'primary', party: 'democratic' };
const RUNOFF_2025: ContestRef = { date: '2025-04-22', kind: 'primary_runoff', party: 'democratic' };
const GENERAL_2025: ContestRef = { date: '2025-06-03', kind: 'general', party: null };

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return tracksOf(target, contest).find((t) => t.track === kind);
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('Mississippi municipal family', () => {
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
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ms.municipal.test.ts (this package reads no file).
    expect(msMunicipalPart.family).toBe('municipal');
    expect([...msMunicipalPart.schedules, ...msMunicipalPart.trackSets]).toEqual([
      'ms_muni_regular',
      'ms_muni_partisan',
    ]);
    for (const id of [...msMunicipalPart.schedules, ...msMunicipalPart.trackSets]) {
      expect(id.startsWith('ms_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = MS_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(MAYOR, PRIMARY_2025).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracksOf(MAYOR, GENERAL_2025).map((t) => t.track)).toEqual(['independent']);
  });

  it('second primaries take no papers', () => {
    expect(tracksOf(MAYOR, RUNOFF_2025)).toEqual([]);
    expect(tracksOf(BOARD, { ...RUNOFF_2025, party: 'republican' })).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    expect(msMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of msMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent'] as const) {
        const t = msMunicipalPart.runPlan(type, kind, '2029-01-02');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'MS');
        expect(t.steps.map((s) => s.id)).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
        const fee = t.steps.find((s) => s.id === 'pay_filing_fee');
        expect([fee?.anchor, fee?.note?.ruleCitation]).toEqual([
          'closes_on',
          'Miss. Code Ann. 23-15-309(1)',
        ]);
      }
      expect(msMunicipalPart.runPlan(type, 'nonpartisan', '2029-01-02')).toBeNull();
      expect(msMunicipalPart.runPlan(type, null, '2029-01-02')).toBeNull();
    }
    expect(msMunicipalPart.runPlan('county-clerk', 'party_primary', '2029-01-02')).toBeNull();
  });

  it('municipalities elect every fourth year from 1985', () => {
    expect(contestsOf(MAYOR, 2029)).toEqual([
      ['2029-04-03', 'primary', 'democratic'],
      ['2029-04-03', 'primary', 'republican'],
      ['2029-04-24', 'primary_runoff', 'democratic'],
      ['2029-04-24', 'primary_runoff', 'republican'],
      ['2029-06-05', 'general', null],
    ]);
    for (const year of [2026, 2027, 2028, 2030]) {
      expect(contestsOf(BOARD, year)).toEqual([]);
    }
    // No cited text of 23-15-171 is read for the cycles before 2017.
    expect(contestsOf(MAYOR, 2013)).toEqual([]);
    expect(rules.contests({ office: MAYOR, year: 2029 }).every((c) => !c.electsOutright)).toBe(
      true,
    );
  });

  it('the primary moved from May to April on 1 July 2017', () => {
    expect([municipalPrimaryDate(2017), municipalGeneralDate(2017)]).toEqual([
      '2017-05-02',
      '2017-06-06',
    ]);
    expect(rules.contests({ office: MAYOR, year: 2017 })[0]?.dateCitation.quote).toContain(
      'first Tuesday in May',
    );
    expect(rules.contests({ office: MAYOR, year: 2021 })[0]?.dateCitation.quote).toContain(
      'first Tuesday in April',
    );
    expect(rules.contests({ office: MAYOR, year: 2021 })[2]?.dateCitation.quote).toContain(
      'fourth Tuesday in April',
    );
  });

  it('qualifying comes from the code', () => {
    const party = trackOf(MAYOR, PRIMARY_2025, 'party_primary');
    expect([party?.closesOn.value, party?.closesTime?.value, party?.opensOn]).toEqual([
      '2025-01-31',
      '17:00',
      null,
    ]);
    expect(party?.closesOn.citation.citation).toBe('Miss. Code Ann. 23-15-309(1)');
    expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(party?.signatures?.value).toEqual({ kind: 'none' });
    expect(party?.whereToFile?.value).toBe('the clerk of the municipality');
    const independent = trackOf(MAYOR, GENERAL_2025, 'independent');
    expect([independent?.closesOn.value, independent?.petitionDue?.value]).toEqual([
      '2025-01-31',
      '2025-01-31',
    ]);
    expect(independent?.closesOn.citation.citation).toBe('Miss. Code Ann. 23-15-361(1)');
    expect(independent?.fee?.value).toEqual({ kind: 'none' });
    expect(independent?.whereToFile?.value).toBe('the clerk of the municipality');
  });

  it("an independent's signatures follow the municipality's population", () => {
    const at = (population: number | null, target = MAYOR) =>
      trackOf({ ...target, population }, GENERAL_2025, 'independent')?.signatures;
    expect(at(1000)?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(at(1000)?.citation.citation).toBe('Miss. Code Ann. 23-15-361(1)(a)');
    expect(at(999)?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(at(999)?.citation.citation).toBe('Miss. Code Ann. 23-15-361(1)(b)');
    expect(at(null)).toBeNull();
    // A board member may be elected by a ward, whose population the office does not carry.
    expect(at(5000, BOARD)).toBeNull();
  });

  it('a legal holiday on the sixtieth day moves the deadline from 1 July 2017', () => {
    // Test-only calendars: a holiday on the sixtieth day before the 2029 primary (Friday 2 February
    // 2029), and one on the sixtieth day before the 2017 primary (Friday 3 March 2017).
    const withHoliday =
      (date: string): StateHolidays =>
      (year) => ({
        state: 'MS',
        year,
        holidays: [
          ...federalHolidays(year),
          ...(Number(date.slice(0, 4)) === year
            ? [{ date, name: 'test holiday', citation: anyCitation() }]
            : []),
        ],
      });
    expect(qualifyingDeadline(2029, withHoliday('2029-02-02'))).toBe('2029-02-05');
    expect(qualifyingDeadline(2029, withHoliday('2029-01-31'))).toBe('2029-02-02');
    // Before HB 467 the section moved no deadline.
    expect(qualifyingDeadline(2017, withHoliday('2017-03-03'))).toBe('2017-03-03');
  });

  it('certification is ten days after the municipal election under Miss. Code Ann. § 23-15-601(1)', () => {
    const general = rules.certificationDate({ office: MAYOR, contest: GENERAL_2025 });
    expect(general?.value).toBe('2025-06-13');
    expect(general?.citation.citation).toBe('Miss. Code Ann. §§ 23-15-611, 23-15-601, 23-15-603');
    expect(rules.certificationDate({ office: MAYOR, contest: PRIMARY_2025 })?.value).toBe(
      '2025-04-11',
    );
  });

  it('no computed 2028 or 2029 date in a fixture', () => {
    const text = JSON.stringify(MS_MUNICIPAL_FIXTURES);
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});

/** Any citation, for a test-only holiday. */
function anyCitation() {
  const [general] = rules
    .contests({ office: MAYOR, year: 2025 })
    .filter((c) => c.kind === 'general');
  if (general === undefined) {
    throw new Error('no 2025 general');
  }
  return general.dateCitation;
}

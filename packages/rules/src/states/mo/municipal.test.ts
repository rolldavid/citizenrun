import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MO_MUNICIPAL_FIXTURES } from '../../__fixtures__/mo/municipal/index.ts';
import { MUNICIPAL_OFFICES } from '../../__fixtures__/mo/municipal/offices.ts';
import { TUESDAY } from '../../dates.ts';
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
  MO_CITY_BLACK_JACK,
  MO_CITY_CHILLICOTHE,
  MO_CITY_ELLISVILLE,
  MO_CITY_FERGUSON,
  MO_CITY_JACKSON,
  MO_CITY_KANSAS_CITY,
  MO_CITY_RAYMORE,
  MO_CITY_SPRINGFIELD,
  MO_MUNI_APRIL,
  MO_MUNI_NONPARTISAN,
  MO_MUNI_OPENING_HOUR,
  MO_MUNI_STL,
  MO_MUNI_STL_MAYOR,
  MO_MUNI_STL_PRESIDENT,
  MO_MUNI_TOWNSHIP,
  generalMunicipalElectionDay,
  moMayorCycleFromCertifiedVote,
  moMayorUnknownYearNote,
  moMunicipalPart,
  secondFridayBefore,
  tuesdayBefore,
} from './municipal.ts';

// The family test runs on the federal holiday list (D-950). No published date of these fixtures
// moved, and the one roll the declaration works by hand is over New Year's Day, which the federal
// list holds, so no case is left to the state test.
const rules = partRulesForTest('MO', moMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_muni_nonpartisan.nonpartisan',
    trackSet: MO_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: TUESDAY },
        { field: 'closesOn', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2023, 2024, 2025, 2026, 2027],
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        'The election is the first Tuesday after the first Monday in April (April 2 to 8). From 28 August 2026 filing opens on the sixteenth Tuesday before (December 11 to 17, no holiday) and closes on the thirteenth (January 1 to 7), which moves to the next day that is not a state or federal holiday; before, the seventeenth and fourteenth Tuesdays (December 4 to 10 and December 25 to 31) moved for nothing, and no searched year met Christmas. The calendars of 2022 to 2027 show no move. The election of April 2, 2030 puts the thirteenth Tuesday on January 1, 2030, New Year’s Day, so filing closes on Wednesday, January 2, 2030.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MO',
  rules,
  fixtures: MO_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mo.gov', 'www.stlouis-mo.gov'],
  // Every office of the family is elected without a party primary (RSMo 115.124, 115.127.5).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MO',
    derivedCycle: null,
    ...MUNICIPAL_OFFICES.villageBoard,
    ...overrides,
  };
}

const VILLAGE = office({});
const COUNCIL = office({ ...MUNICIPAL_OFFICES.cityCouncil });
const MAYOR = office({ ...MUNICIPAL_OFFICES.cityMayor });
const TRUSTEE = office({ ...MUNICIPAL_OFFICES.townshipTrustee });
const CLERK = office({ ...MUNICIPAL_OFFICES.townshipClerk });
const BOARD = office({ ...MUNICIPAL_OFFICES.townshipBoard });
const STL_PRESIDENT = office({ ...MUNICIPAL_OFFICES.stLouisBoardPresident });
const STL_MAYOR = office({ ...MUNICIPAL_OFFICES.stLouisMayor });
const STL_WARD_1 = office({ ...MUNICIPAL_OFFICES.stLouisAlderpersonWard1 });
const STL_WARD_2 = office({ ...MUNICIPAL_OFFICES.stLouisAlderpersonWard2 });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function april(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('Missouri municipal family', () => {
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

  it('the published 2024 and 2026 calendars are present', () => {
    const years = new Set(
      MO_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => Number(c.contest.date.slice(0, 4)))),
    );
    expect([...years].sort()).toEqual([2022, 2023, 2024, 2025, 2026, 2027]);
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of data/templates/mo/municipal.yaml is asserted where the
    // fragment is read: pipeline/stages/pilots/mo.municipal.test.ts.
    expect(moMunicipalPart.family).toBe('municipal');
    const ids = [...moMunicipalPart.schedules, ...moMunicipalPart.trackSets];
    expect(ids).toEqual([
      MO_MUNI_APRIL,
      MO_MUNI_TOWNSHIP,
      MO_MUNI_STL_MAYOR,
      MO_MUNI_STL_PRESIDENT,
      MO_MUNI_NONPARTISAN,
      MO_MUNI_STL,
    ]);
    for (const id of ids) {
      expect(id.startsWith('mo_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = MO_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(VILLAGE, april('2026-04-07')).map((t) => t.track)).toEqual([
      'nonpartisan',
      'write_in',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(moMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'city-officer',
      'township-board',
      'township-officer',
    ]);
    const kinds: readonly TrackKind[] = ['nonpartisan', 'write_in'];
    for (const type of moMunicipalPart.runPlanOfficeTypes) {
      for (const kind of kinds) {
        const t = moMunicipalPart.runPlan(type, kind, '2026-12-15');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'MO');
        expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
      expect(moMunicipalPart.runPlan(type, 'party_primary', '2026-12-15')).toBeNull();
      expect(moMunicipalPart.runPlan(type, null, '2026-12-15')).toBeNull();
      expect(moMunicipalPart.runPlan(type, 'nonpartisan', '2021-01-01')).toBeNull();
    }
    expect(moMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-12-15')).toBeNull();
  });

  it('the April window counts Tuesdays', () => {
    // A city office at the April 7, 2026 election: 8:00 a.m. December 9 to 5:00 p.m. December 30,
    // 2025 (the seventeenth and fourteenth Tuesdays, RSMo 115.127.5 as in force from 2021).
    const [declaration] = tracksOf(COUNCIL, april('2026-04-07'));
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
    ]).toEqual(['nonpartisan', '2025-12-09', '2025-12-30', '17:00', '2026-02-10']);
    expect(declaration?.closesTime?.citation.quote).toContain('5:00 p.m., the fourteenth Tuesday');
    expect(declaration?.opensOn?.citation.quote).toContain('8:00 a.m., the seventeenth Tuesday');
    expect(MO_MUNI_OPENING_HOUR).toBe('08:00');
    // From the 2026 amendment: the sixteenth and thirteenth Tuesdays (April 6, 2027).
    const [amended] = tracksOf(COUNCIL, april('2027-04-06'));
    expect([amended?.opensOn?.value, amended?.closesOn.value]).toEqual([
      '2026-12-15',
      '2027-01-05',
    ]);
    expect(amended?.closesOn.citation.quote).toContain(
      'the thirteenth Tuesday prior to the election',
    );
    expect(tuesdayBefore('2026-04-07', 17)).toBe('2025-12-09');
    expect(() => tuesdayBefore('2026-04-08', 1)).toThrow(RangeError);
  });

  it("the thirteenth Tuesday on New Year's Day moves to the next day", () => {
    // April 2, 2030: the thirteenth Tuesday before is January 1, 2030 (a rule test of the statute's
    // words, not a fixture).
    expect(generalMunicipalElectionDay(2030)).toBe('2030-04-02');
    expect(tuesdayBefore('2030-04-02', 13)).toBe('2030-01-01');
    const [declaration] = tracksOf(VILLAGE, april('2030-04-02'));
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2029-12-11',
      '2030-01-02',
    ]);
  });

  it('a write-in declaration closes on the second Friday before the election', () => {
    expect(secondFridayBefore('2026-04-07')).toBe('2026-03-27');
    const writeIn = tracksOf(TRUSTEE, april('2027-04-06')).find((t) => t.track === 'write_in');
    expect([
      writeIn?.closesOn.value,
      writeIn?.closesTime?.value,
      writeIn?.whereToFile?.value,
    ]).toEqual(['2027-03-26', '17:00', 'the proper election authority']);
    expect(writeIn?.closesOn.citation.citation).toBe('RSMo 115.453(4)');
  });

  it('multi-seat councils and villages elect every April; townships in odd years; unanchored mayors emit no fabricated race', () => {
    for (const target of [VILLAGE, COUNCIL]) {
      expect(contestsOf(target, 2026)).toEqual([['2026-04-07', 'general', null]]);
      expect(contestsOf(target, 2027)).toEqual([['2027-04-06', 'general', null]]);
      expect(contestsOf(target, 2028)).toEqual([['2028-04-04', 'general', null]]);
    }
    // Single-seat city mayors without a verified notice or prior-vote cycle do not emit fabricated
    // annual April elections.
    expect(contestsOf(MAYOR, 2026)).toEqual([]);
    expect(contestsOf(MAYOR, 2027)).toEqual([]);
    expect(contestsOf(MAYOR, 2028)).toEqual([]);
    expect(moMayorUnknownYearNote(2027)).toContain('every two or four years');
    expect(moMayorUnknownYearNote(2027)).toContain('ask the city clerk whether 2027 is the year');

    for (const target of [TRUSTEE, CLERK, BOARD]) {
      expect(contestsOf(target, 2025)).toEqual([['2025-04-08', 'general', null]]);
      expect(contestsOf(target, 2026)).toEqual([]);
      expect(contestsOf(target, 2029)).toEqual([['2029-04-03', 'general', null]]);
    }
  });

  it('single-seat city mayors emit April 2027 and Jan 5 17:00 only when proven by a city notice or certified prior vote', () => {
    // Verified 2027 city notices: Black Jack, Jackson, Chillicothe have a mayor race on April 6, 2027
    // with the statutory Jan 5, 2027 17:00 closing deadline preserved.
    for (const [label, key] of [
      ['Black Jack', MO_CITY_BLACK_JACK],
      ['Jackson', MO_CITY_JACKSON],
      ['Chillicothe', MO_CITY_CHILLICOTHE],
    ] as const) {
      const mayor = office({ ...MUNICIPAL_OFFICES.cityMayor, jurisdictionKey: key });
      const contests2027 = rules.contests({ office: mayor, year: 2027 });
      expect(
        contests2027.map((c) => [c.date, c.kind, c.party]),
        label,
      ).toEqual([['2027-04-06', 'general', null]]);
      const [declaration] = tracksOf(mayor, april('2027-04-06'));
      expect(
        [declaration?.opensOn?.value, declaration?.closesOn.value, declaration?.closesTime?.value],
        label,
      ).toEqual(['2026-12-15', '2027-01-05', '17:00']);
      // Off-years without a derived cycle stay empty.
      expect(contestsOf(mayor, 2028), label).toEqual([]);
    }

    // Cities whose mayor is NOT on the April 2027 ballot (Gladstone, Ellisville, Ferguson) emit no
    // April 2027 mayor contest.
    for (const [label, key] of [
      ['Gladstone', 'census:168821'],
      ['Ellisville', MO_CITY_ELLISVILLE],
      ['Ferguson', MO_CITY_FERGUSON],
    ] as const) {
      const mayor = office({ ...MUNICIPAL_OFFICES.cityMayor, jurisdictionKey: key });
      expect(contestsOf(mayor, 2027), label).toEqual([]);
      // Their multi-seat staggered councils still elect in April 2027.
      const council = office({ ...MUNICIPAL_OFFICES.cityCouncil, jurisdictionKey: key });
      expect(contestsOf(council, 2027), `${label} council`).toEqual([
        ['2027-04-06', 'general', null],
      ]);
    }

    // Certified April 2025 result with a 2-year term proves April 6, 2027 (and Jan 5 17:00 close).
    const twoYearFrom2025 = moMayorCycleFromCertifiedVote({
      electionDate: '2025-04-08',
      termYears: 2,
      sourceUrl: 'https://www.sos.mo.gov/elections/2025-certified-results',
    });
    expect(twoYearFrom2025).not.toBeNull();
    const mayor2Yr = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      derivedCycle: twoYearFrom2025,
    });
    expect(contestsOf(mayor2Yr, 2026)).toEqual([]);
    expect(contestsOf(mayor2Yr, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(mayor2Yr, 2028)).toEqual([]);
    expect(contestsOf(mayor2Yr, 2029)).toEqual([['2029-04-03', 'general', null]]);
    const [mayor2YrTrack] = tracksOf(mayor2Yr, april('2027-04-06'));
    expect([mayor2YrTrack?.closesOn.value, mayor2YrTrack?.closesTime?.value]).toEqual([
      '2027-01-05',
      '17:00',
    ]);

    // Certified April 2025 result with a 4-year term skips 2027 and emits 2029.
    const fourYearFrom2025 = moMayorCycleFromCertifiedVote({
      electionDate: '2025-04-08',
      termYears: 4,
      sourceUrl: 'https://www.sos.mo.gov/elections/2025-certified-results',
    });
    const mayor4Yr = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      derivedCycle: fourYearFrom2025,
    });
    expect(contestsOf(mayor4Yr, 2027)).toEqual([]);
    expect(contestsOf(mayor4Yr, 2029)).toEqual([['2029-04-03', 'general', null]]);

    // Certified April 2026 result with a 2-year term skips 2027 and emits 2028.
    const twoYearFrom2026 = moMayorCycleFromCertifiedVote({
      electionDate: '2026-04-07',
      termYears: 2,
      sourceUrl: 'https://www.sos.mo.gov/elections/2026-certified-results',
    });
    const mayorEven = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      derivedCycle: twoYearFrom2026,
    });
    expect(contestsOf(mayorEven, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(mayorEven, 2027)).toEqual([]);
    expect(contestsOf(mayorEven, 2028)).toEqual([['2028-04-04', 'general', null]]);

    // Rejects non-April-election dates or non-HTTPS URLs.
    expect(
      moMayorCycleFromCertifiedVote({
        electionDate: '2025-04-01',
        termYears: 2,
        sourceUrl: 'https://www.sos.mo.gov/elections/2025-certified-results',
      }),
    ).toBeNull();
    expect(
      moMayorCycleFromCertifiedVote({
        electionDate: '2025-04-08',
        termYears: 2,
        sourceUrl: 'http://www.sos.mo.gov/elections/2025-certified-results',
      }),
    ).toBeNull();
  });

  it('the City of St. Louis elects after a March primary, every fourth odd year', () => {
    expect(contestsOf(STL_MAYOR, 2025)).toEqual([
      ['2025-03-04', 'primary', null],
      ['2025-04-08', 'general', null],
    ]);
    expect(contestsOf(STL_MAYOR, 2027)).toEqual([]);
    expect(contestsOf(STL_MAYOR, 2029).map((c) => c[0])).toEqual(['2029-03-06', '2029-04-03']);
    expect(contestsOf(STL_PRESIDENT, 2027)).toEqual([
      ['2027-03-02', 'primary', null],
      ['2027-04-06', 'general', null],
    ]);
    expect(contestsOf(STL_PRESIDENT, 2029)).toEqual([]);
  });

  it("the City of St. Louis's alderpersons follow their ward's years", () => {
    // The Board of Election Commissioners: odd-numbered wards with the mayor (2025, 2029, 2033),
    // even-numbered wards with the president of the board (2027, 2031, 2035).
    expect(contestsOf(STL_WARD_1, 2025)).toEqual(contestsOf(STL_MAYOR, 2025));
    expect(contestsOf(STL_WARD_1, 2027)).toEqual([]);
    expect(contestsOf(STL_WARD_1, 2029).map((c) => c[0])).toEqual(['2029-03-06', '2029-04-03']);
    expect(contestsOf(STL_WARD_2, 2027)).toEqual(contestsOf(STL_PRESIDENT, 2027));
    expect(contestsOf(STL_WARD_2, 2029)).toEqual([]);
    const general = (o: OfficeRef, year: number) =>
      rules.contests({ office: o, year }).find((c) => c.kind === 'general');
    expect(general(STL_WARD_1, 2029)?.dateCitation.quote).toMatch(/odd-numbered wards/);
    expect(general(STL_WARD_2, 2027)?.dateCitation.quote).toMatch(/even-numbered wards/);
    expect(general(STL_PRESIDENT, 2027)?.dateCitation.citation).toBe(
      'St. Louis City Charter, art. II, §§ 1 and 3',
    );
  });

  it("the City of St. Louis's filing window is the Board's, undeclared", async () => {
    await eachZone(() => {
      // The Board's dates page: "8:00am, 100 Days before the primary election" to "5:00pm, 60 days
      // before the primary election"; its box for the March 2, 2027 primary shows "Filing begins :
      // 11/23/26" and "Filing ends : 01/04/27": November 22, 2026 is a Sunday and January 1, 2027
      // New Year's Day, so both move to the next business day. The withdrawal, "by 5:00pm 50 days
      // prior", is Monday, January 11, 2027.
      const primary2027: ContestRef = { date: '2027-03-02', kind: 'primary', party: null };
      const [president] = tracksOf(STL_PRESIDENT, primary2027);
      expect(president?.track).toBe('nonpartisan');
      expect(president?.opensOn?.value).toBe('2026-11-23');
      expect(president?.closesOn.value).toBe('2027-01-04');
      expect(president?.closesTime?.value).toBe('17:00');
      expect(president?.withdrawalDeadline?.value).toBe('2027-01-11');
      expect(president?.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
      expect(president?.whereToFile?.value).toBe('the Board of Election Commissioners');
      expect(president?.signatures).toBeNull();
      const [ward] = tracksOf(STL_WARD_2, primary2027);
      expect(ward?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(ward?.closesOn.value).toBe('2027-01-04');
      // 2029 (computed): the primary is March 6; the hundredth day before is Sunday, November 26,
      // 2028, and the sixtieth Friday, January 5, 2029.
      const [mayor2029] = tracksOf(STL_MAYOR, { date: '2029-03-06', kind: 'primary', party: null });
      expect([mayor2029?.opensOn?.value, mayor2029?.closesOn.value]).toEqual([
        '2028-11-27',
        '2029-01-05',
      ]);
      // The general election takes no papers, and a primary before the pages were read none.
      expect(tracksOf(STL_PRESIDENT, { date: '2027-04-06', kind: 'general', party: null })).toEqual(
        [],
      );
      expect(tracksOf(STL_MAYOR, { date: '2025-03-04', kind: 'primary', party: null })).toEqual([]);
      // Undeclared (D-997 item 6): no declaration names the track set, and no fixture case
      // exercises it.
      expect(declaredRules.some((rule) => rule.trackSet === MO_MUNI_STL)).toBe(false);
      expect(
        MO_MUNICIPAL_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === MO_MUNI_STL)),
      ).toBe(false);
    });
  });

  it('Raymore, Kansas City and Springfield follow their charter filing calendars', () => {
    // Raymore: council opens Dec 8 and closes Dec 29, 2026 at 5:00 p.m. with a $20 fee; mayor is
    // not on the 2027 ballot.
    const raymoreCouncil = office({
      ...MUNICIPAL_OFFICES.cityCouncil,
      jurisdictionKey: MO_CITY_RAYMORE,
    });
    const raymoreMayor = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      jurisdictionKey: MO_CITY_RAYMORE,
    });
    expect(contestsOf(raymoreMayor, 2027)).toEqual([]);
    expect(contestsOf(raymoreCouncil, 2027)).toEqual([['2027-04-06', 'general', null]]);
    const [raymoreTrack] = tracksOf(raymoreCouncil, april('2027-04-06'));
    expect([
      raymoreTrack?.opensOn?.value,
      raymoreTrack?.closesOn.value,
      raymoreTrack?.closesTime?.value,
      raymoreTrack?.fee?.value,
      raymoreTrack?.signatures,
    ]).toEqual(['2026-12-08', '2026-12-29', '17:00', { kind: 'fixed', cents: 2_000 }, null]);
    expect(raymoreTrack?.whereToFile?.value).toContain('Raymore City Clerk');

    // Kansas City: quadrennial primary on April 6, 2027 and general on June 22, 2027; filing closes
    // January 12, 2027 at 5:00 p.m. with charter signature ranges and no stated filing fee.
    const kcMayor = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      jurisdictionKey: MO_CITY_KANSAS_CITY,
    });
    const kcAtLarge = office({
      ...MUNICIPAL_OFFICES.cityCouncil,
      templateKey: 'kansas-city-council-at-large',
      jurisdictionKey: MO_CITY_KANSAS_CITY,
    });
    const kcDistrict = office({
      ...MUNICIPAL_OFFICES.cityCouncil,
      templateKey: 'kansas-city-council-district',
      jurisdictionKey: MO_CITY_KANSAS_CITY,
    });
    const kcGenericCouncil = office({
      ...MUNICIPAL_OFFICES.cityCouncil,
      jurisdictionKey: MO_CITY_KANSAS_CITY,
    });
    expect(contestsOf(kcMayor, 2027)).toEqual([
      ['2027-04-06', 'primary', null],
      ['2027-06-22', 'general', null],
    ]);
    expect(contestsOf(kcMayor, 2026)).toEqual([]);
    expect(contestsOf(kcMayor, 2028)).toEqual([]);
    const kcPrimary: ContestRef = { date: '2027-04-06', kind: 'primary', party: null };
    const [kcMayorTrack] = tracksOf(kcMayor, kcPrimary);
    expect([
      kcMayorTrack?.opensOn?.value,
      kcMayorTrack?.closesOn.value,
      kcMayorTrack?.closesTime?.value,
      kcMayorTrack?.petitionDue?.value,
      kcMayorTrack?.fee,
      kcMayorTrack?.signatures?.value,
    ]).toEqual([
      '2026-12-08',
      '2027-01-12',
      '17:00',
      '2027-01-12',
      null,
      { kind: 'range', min: 1_000, max: 2_500 },
    ]);
    expect(tracksOf(kcAtLarge, kcPrimary)[0]?.signatures?.value).toEqual({
      kind: 'range',
      min: 500,
      max: 1_500,
    });
    expect(tracksOf(kcDistrict, kcPrimary)[0]?.signatures?.value).toEqual({
      kind: 'range',
      min: 300,
      max: 750,
    });
    expect(tracksOf(kcGenericCouncil, kcPrimary)[0]?.signatures).toBeNull();
    expect(tracksOf(kcMayor, { date: '2027-06-22', kind: 'general', party: null })).toEqual([]);

    // Springfield: petition from the city clerk due January 19, 2027 at 5:00 p.m.; opening day unknown.
    // The April 6, 2027 ballot elects four City Council seats only; Mayor is on a four-year cycle
    // starting April 2025 (next election April 2029, no 2027 contest).
    const springfieldCouncil = office({
      ...MUNICIPAL_OFFICES.cityCouncil,
      jurisdictionKey: MO_CITY_SPRINGFIELD,
    });
    const springfieldMayor = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      jurisdictionKey: MO_CITY_SPRINGFIELD,
    });
    expect(contestsOf(springfieldCouncil, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(springfieldMayor, 2025)).toEqual([['2025-04-08', 'general', null]]);
    expect(contestsOf(springfieldMayor, 2027)).toEqual([]);
    expect(contestsOf(springfieldMayor, 2029)).toEqual([['2029-04-03', 'general', null]]);
    const [springfieldTrack] = tracksOf(springfieldCouncil, april('2027-04-06'));
    expect([
      springfieldTrack?.opensOn,
      springfieldTrack?.closesOn.value,
      springfieldTrack?.closesTime?.value,
      springfieldTrack?.petitionDue?.value,
      springfieldTrack?.fee,
      springfieldTrack?.signatures,
    ]).toEqual([null, '2027-01-19', '17:00', '2027-01-19', null, null]);
    expect(springfieldTrack?.whereToFile?.value).toContain('Springfield City Clerk');
  });

  it('unsourced Missouri cities leave fee and signatures null and point to the city clerk, while verified cities carry their fees', () => {
    const [unsourced] = tracksOf(COUNCIL, april('2027-04-06'));
    expect(unsourced?.fee).toBeNull();
    expect(unsourced?.signatures).toBeNull();
    expect(unsourced?.whereToFile?.value).toContain('ask the city clerk');

    const cityPlan = moMunicipalPart.runPlan('city-council', 'nonpartisan', '2026-12-15');
    expect(cityPlan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toContain(
      'Ask the city clerk',
    );
    expect(
      cityPlan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation,
    ).toContain('Ask the city clerk');

    const verifiedFees: readonly [string, number, number][] = [
      ['census:194586', 3_000, 5_000], // Ballwin
      ['census:129566', 5_000, 10_000], // Sedalia
      ['census:204835', 1_000, 1_000], // Ferguson
      ['census:169137', 2_500, 2_500], // Manchester
      ['census:168924', 500, 500], // Grain Valley
      ['census:194587', 2_000, 2_000], // Chillicothe
      ['census:208651', 500, 500], // Sunset Hills
      ['census:186255', 500, 500], // Brentwood
    ];
    for (const [key, councilCents, mayorCents] of verifiedFees) {
      const [councilTrack] = tracksOf(
        office({ ...MUNICIPAL_OFFICES.cityCouncil, jurisdictionKey: key }),
        april('2027-04-06'),
      );
      const [mayorTrack] = tracksOf(
        office({ ...MUNICIPAL_OFFICES.cityMayor, jurisdictionKey: key }),
        april('2027-04-06'),
      );
      expect(councilTrack?.fee?.value, `${key} council`).toEqual({
        kind: 'fixed',
        cents: councilCents,
      });
      expect(mayorTrack?.fee?.value, `${key} mayor`).toEqual({ kind: 'fixed', cents: mayorCents });
    }
    // Sedalia also specifies petition signatures: 25 for ward councilman and 100 for mayor.
    expect(
      tracksOf(
        office({ ...MUNICIPAL_OFFICES.cityCouncil, jurisdictionKey: 'census:129566' }),
        april('2027-04-06'),
      )[0]?.signatures?.value,
    ).toEqual({ kind: 'fixed', count: 25 });
    expect(
      tracksOf(
        office({ ...MUNICIPAL_OFFICES.cityMayor, jurisdictionKey: 'census:129566' }),
        april('2027-04-06'),
      )[0]?.signatures?.value,
    ).toEqual({ kind: 'fixed', count: 100 });
  });

  it('a contest before the texts read takes no papers', () => {
    expect(tracksOf(VILLAGE, april('2021-04-06'))).toEqual([]);
    expect(tracksOf(VILLAGE, { date: '2026-04-07', kind: 'primary', party: null })).toEqual([]);
  });

  it('certification is the second Tuesday after the election', () => {
    const at = (contest: ContestRef) =>
      rules.certificationDate({ office: VILLAGE, contest })?.value ?? null;
    expect(at(april('2026-04-07'))).toBe('2026-04-21');
    expect(at({ date: '2027-03-02', kind: 'primary', party: null })).toBe('2027-03-16');
    expect(at({ date: '2026-04-07', kind: 'primary_runoff', party: null })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's Missouri row (basis computed_from_statute) opens 2027-12-14.
    const text = JSON.stringify(MO_MUNICIPAL_FIXTURES);
    expect(text).not.toContain('2027-12-14');
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
  });
});

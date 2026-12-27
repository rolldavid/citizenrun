import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IN_MUNICIPAL_FIXTURES } from '../../__fixtures__/in/municipal/index.ts';
import { MUNICIPAL_OFFICES } from '../../__fixtures__/in/municipal/offices.ts';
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
import { IN_CITY_EVEN_YEAR_FIRST_YEAR, IN_SMALL_TOWN_PRIMARY_UNITS } from './cycle-data.ts';
import {
  IN_MUNI_MUNICIPAL,
  IN_MUNI_PARTISAN,
  IN_MUNI_TOWN,
  IN_MUNI_TOWNSHIP,
  IN_MUNI_TOWN_PARTISAN,
  hasSmallTownPrimaryOrdinance,
  inMunicipalPart,
  isSmallTown,
  primaryDate,
} from './municipal.ts';

// The family test runs on the federal holiday list (D-950). Every published roll of these fixtures
// is over a weekend or Independence Day, which the federal list holds, so no case is left to the
// state test.
const rules = partRulesForTest('IN', inMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'in.in_muni_partisan.party_primary',
    trackSet: IN_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The primary is the first Tuesday after the first Monday in May (May 2 to 8), so the declaration opens on the Wednesday 118 days before (January 4 to 10) and closes on the Friday 88 days before (February 3 to 9); no holiday of the state (IC 1-1-9-1) or the nation falls on a Wednesday from January 4 to 10 or on a Friday from February 3 to 9',
    },
  },
  {
    id: 'in.in_muni_partisan.independent',
    trackSet: IN_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'in-2023-independent-city-mayor',
      field: 'closesOn',
      unrolled: '2023-07-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_partisan.write_in',
    trackSet: IN_MUNI_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-write-in-township-trustee',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.party_primary',
    trackSet: IN_MUNI_TOWN_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'in-2027-convention-town-council-small',
      field: 'closesOn',
      unrolled: '2027-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.independent',
    trackSet: IN_MUNI_TOWN_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'in-2023-independent-town-council-large',
      field: 'closesOn',
      unrolled: '2023-07-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.write_in',
    trackSet: IN_MUNI_TOWN_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'in-2027-write-in-town-council-large',
      field: 'closesOn',
      unrolled: '2027-07-03',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IN',
  rules,
  fixtures: IN_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['in.gov', 'www.scstatehouse.gov'],
  // Every office of the family is nominated at a party primary (or, in a small town's municipal
  // year, on a declaration for the party's town convention).
  partisanOfficeTypes: [
    'mayor',
    'city-council',
    'city-officer',
    'township-board',
    'township-officer',
  ],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'IN',
    derivedCycle: null,
    ...MUNICIPAL_OFFICES.cityMayor,
    ...overrides,
  };
}

const MAYOR = office({});
const TRUSTEE = office({ ...MUNICIPAL_OFFICES.townshipTrustee });
const BOARD = office({ ...MUNICIPAL_OFFICES.townshipBoard });
const LARGE_TOWN = office({ ...MUNICIPAL_OFFICES.townCouncilLarge });
const SMALL_TOWN = office({ ...MUNICIPAL_OFFICES.townCouncilSmall });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: 'democratic' };
}

describe('Indiana municipal family', () => {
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

  it('uses the 2027 municipal calendar for convention and write-in declarations and the first certification submission', () => {
    for (const target of [
      MAYOR,
      LARGE_TOWN,
      SMALL_TOWN,
      office({ ...MUNICIPAL_OFFICES.cityMayor, officeTypeId: 'trial-judge' }),
    ]) {
      const tracks = tracksOf(target, general('2027-11-02'));
      const independent = tracks.find((t) => t.track === 'independent');
      const writeIn = tracks.find((t) => t.track === 'write_in');
      const convention = tracks.find((t) => t.track === 'party_primary');
      expect(independent?.opensOn).toBeNull();
      expect(independent?.petitionOpens?.value).toBe('2027-01-06');
      expect(independent?.petitionOpens?.citation.quote).toContain(
        'county voter registration office',
      );
      expect(independent?.petitionDue?.value).toBe('2027-06-30');
      expect(independent?.closesOn.value).toBe('2027-07-15');
      expect(writeIn?.opensOn?.value).toBe('2027-01-06');
      expect(writeIn?.opensOn?.citation.quote).toContain('write-in');
      expect(writeIn?.closesOn.value).toBe('2027-07-06');
      expect(writeIn?.whereToFile?.citation.sourceUrl).toContain('2027%20Candidate%20Guide');
      expect(convention?.opensOn?.value).toBe(target === SMALL_TOWN ? '2027-01-06' : undefined);
      if (convention) expect(convention.closesOn.value).toBe('2027-08-02');
      for (const item of tracks)
        expect((item.opensOn ?? item.petitionOpens)?.citation).toMatchObject({
          validFrom: '2027-01-01',
          validTo: '2027-12-31',
        });
    }
  });
  it('does not carry the municipal calendar to townships, off-date or later contests', () => {
    for (const target of [MAYOR, SMALL_TOWN, BOARD]) {
      for (const date of [
        '2023-11-07',
        '2027-11-09',
        '2028-11-07',
        '2031-11-04',
        ...(target === BOARD ? ['2027-11-02'] : []),
      ]) {
        for (const item of tracksOf(target, general(date))) {
          expect(item.opensOn).toBeNull();
          expect(item.petitionOpens).toBeNull();
        }
      }
    }
  });

  it('the published 2026 calendar is present and 2024 has no contest of this family', () => {
    // The township offices are elected in 2026 (and 2022); cities and towns in 2023 and 2027. The
    // 2024 calendar elects none of this family's offices, so its fixture is the statewide
    // family's; the state test checks both years over every family's fixtures.
    const years = new Set(
      IN_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => Number(c.contest.date.slice(0, 4)))),
    );
    expect([...years].sort()).toEqual([2022, 2023, 2026, 2027]);
    for (const target of [MAYOR, TRUSTEE, BOARD, LARGE_TOWN, SMALL_TOWN]) {
      expect(contestsOf(target, 2024)).toEqual([]);
    }
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of data/templates/in/municipal.yaml is asserted where the
    // fragment is read: pipeline/stages/pilots/in.municipal.test.ts.
    expect(inMunicipalPart.family).toBe('municipal');
    const ids = [...inMunicipalPart.schedules, ...inMunicipalPart.trackSets];
    expect(ids).toEqual([
      IN_MUNI_MUNICIPAL,
      IN_MUNI_TOWN,
      IN_MUNI_TOWNSHIP,
      IN_MUNI_PARTISAN,
      IN_MUNI_TOWN_PARTISAN,
    ]);
    for (const id of ids) {
      expect(id.startsWith('in_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = IN_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(MAYOR, primary('2027-05-04')).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracksOf(MAYOR, general('2027-11-02')).map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
    expect(tracksOf(SMALL_TOWN, general('2027-11-02')).map((t) => t.track)).toEqual([
      'party_primary',
      'independent',
      'write_in',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(inMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'city-officer',
      'township-board',
      'township-officer',
    ]);
    const kinds: readonly TrackKind[] = ['party_primary', 'independent', 'write_in'];
    for (const type of inMunicipalPart.runPlanOfficeTypes) {
      for (const kind of kinds) {
        const t = inMunicipalPart.runPlan(type, kind, '2027-01-06');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'IN');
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
      expect(inMunicipalPart.runPlan(type, 'nonpartisan', '2027-01-06')).toBeNull();
      expect(inMunicipalPart.runPlan(type, null, '2027-01-06')).toBeNull();
    }
    expect(inMunicipalPart.runPlan('county-clerk', 'party_primary', '2027-01-06')).toBeNull();
  });

  it('the 2026 declaration window closes at the stated hour', () => {
    // A township trustee's declaration for the May 5, 2026 primary: January 7 to noon, February 6.
    const [declaration] = tracksOf(TRUSTEE, primary('2026-05-05'));
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
    ]).toEqual(['party_primary', '2026-01-07', '2026-02-06', '12:00', '2026-02-13']);
    expect(declaration?.closesTime?.citation.quote).toContain('noon (prevailing local time)');
    expect(declaration?.closesOn.citation.citation).toBe('IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6');
    expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
    expect(declaration?.whereToFile?.value).toBe('the county election board');
  });

  it('the odd-year municipal primary', () => {
    // Cities and large towns elect in 2023 and 2027 (the brief's 2025 is no municipal year:
    // municipal elections fall in the odd year between the non-presidential and presidential ones).
    const cycle: [string, string, string | null][] = [
      ['2027-05-04', 'primary', 'democratic'],
      ['2027-05-04', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ];
    const council = office({ ...MUNICIPAL_OFFICES.cityCommonCouncil });
    expect(contestsOf(council, 2027)).toEqual(cycle);
    expect(contestsOf(LARGE_TOWN, 2027)).toEqual(cycle);
    for (const year of [2024, 2025, 2026, 2028, 2029, 2030]) {
      expect(contestsOf(council, year), String(year)).toEqual([]);
    }
    expect(contestsOf(council, 2031)[0]).toEqual(['2031-05-06', 'primary', 'democratic']);
    expect(primaryDate(2023)).toBe('2023-05-02');
  });

  it("a small town's municipal year has no primary, and its candidates declare for the convention", () => {
    expect(contestsOf(SMALL_TOWN, 2027)).toEqual([['2027-11-02', 'general', null]]);
    const [convention] = tracksOf(SMALL_TOWN, general('2027-11-02'));
    expect([
      convention?.track,
      convention?.closesOn.value,
      convention?.closesTime?.value,
      convention?.whereToFile?.value,
    ]).toEqual(['party_primary', '2027-08-02', '12:00', 'the county clerk']);
    expect(convention?.closesOn.citation.citation).toBe('IC 3-8-5-10.5; IC 3-5-4-1.5');
    // August 1, 2023 was a Tuesday.
    expect(tracksOf(SMALL_TOWN, general('2023-11-07'))[0]?.closesOn.value).toBe('2023-08-01');
    // In an even year a small town that elects then nominates at the primary.
    expect(tracksOf(SMALL_TOWN, general('2026-11-03')).map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
  });

  it('a town in Marion County holds a primary whatever its population', () => {
    const marion = office({ ...MUNICIPAL_OFFICES.townCouncilSmall, countyGeoid: '18097' });
    expect(isSmallTown(marion)).toBe(false);
    expect(isSmallTown(SMALL_TOWN)).toBe(true);
    expect(isSmallTown(LARGE_TOWN)).toBe(false);
    expect(isSmallTown(office({ ...MUNICIPAL_OFFICES.townCouncilSmall, population: 3500 }))).toBe(
      false,
    );
    expect(isSmallTown(office({ ...MUNICIPAL_OFFICES.townCouncilSmall, population: null }))).toBe(
      false,
    );
    expect(contestsOf(marion, 2027).map((c) => c[1])).toEqual(['primary', 'primary', 'general']);
  });

  it('the 36 small towns with a verified primary ordinance hold the May 4, 2027 primary and close February 5 at noon', () => {
    expect(IN_SMALL_TOWN_PRIMARY_UNITS.size).toBe(36);
    for (const unitKey of IN_SMALL_TOWN_PRIMARY_UNITS) {
      const council = office({
        ...MUNICIPAL_OFFICES.townCouncilSmall,
        jurisdictionKey: unitKey,
        population: 806,
      });
      const clerk = office({
        ...MUNICIPAL_OFFICES.townClerkTreasurerLarge,
        jurisdictionKey: unitKey,
        population: 806,
      });
      expect(hasSmallTownPrimaryOrdinance(council), unitKey).toBe(true);
      expect(isSmallTown(council), unitKey).toBe(false);
      expect(isSmallTown(clerk), unitKey).toBe(false);

      const contests2027 = rules.contests({ office: clerk, year: 2027 });
      expect(
        contests2027.map((c) => [c.date, c.kind, c.party]),
        unitKey,
      ).toEqual([
        ['2027-05-04', 'primary', 'democratic'],
        ['2027-05-04', 'primary', 'republican'],
        ['2027-11-02', 'general', null],
      ]);
      expect(contests2027[0]?.dateCitation.citation, unitKey).toBe('IC 3-8-5-2');
      expect(contests2027[0]?.dateCitation.quote, unitKey).toContain('adopt an ordinance');

      const [decl] = tracksOf(clerk, primary('2027-05-04'));
      expect(
        [
          decl?.track,
          decl?.opensOn?.value,
          decl?.closesOn.value,
          decl?.closesTime?.value,
          decl?.withdrawalDeadline?.value,
          decl?.whereToFile?.value,
        ],
        unitKey,
      ).toEqual([
        'party_primary',
        '2027-01-06',
        '2027-02-05',
        '12:00',
        '2027-02-12',
        'the county election board',
      ]);

      // No town convention track on the general election when the town nominates by primary.
      expect(
        tracksOf(clerk, general('2027-11-02')).map((t) => t.track),
        unitKey,
      ).toEqual(['independent', 'write_in']);
    }

    // Walkerton's town court shares the town primary ordinance path.
    const walkertonCourt = office({
      ...MUNICIPAL_OFFICES.townCouncilSmall,
      templateKey: 'walkerton-town-court',
      officeTypeId: 'trial-judge',
      jurisdictionKey: 'census:207965',
      population: 2098,
    });
    expect(contestsOf(walkertonCourt, 2027)).toEqual([
      ['2027-05-04', 'primary', 'democratic'],
      ['2027-05-04', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);

    // A small town without a verified primary ordinance keeps the town convention path.
    const unverifiedSmallTown = office({
      ...MUNICIPAL_OFFICES.townCouncilSmall,
      jurisdictionKey: 'census:163464',
      population: 900,
    });
    expect(hasSmallTownPrimaryOrdinance(unverifiedSmallTown)).toBe(false);
    expect(isSmallTown(unverifiedSmallTown)).toBe(true);
    expect(contestsOf(unverifiedSmallTown, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(tracksOf(unverifiedSmallTown, general('2027-11-02'))[0]?.closesOn.value).toBe(
      '2027-08-02',
    );
  });

  it('Attica and Covington vote on the even-year cycle (2026 and 2030, not 2027) under IC 3-10-6.5', () => {
    expect(IN_CITY_EVEN_YEAR_FIRST_YEAR.size).toBe(2);
    const atticaOffices = [
      office({
        ...MUNICIPAL_OFFICES.cityMayor,
        jurisdictionKey: 'census:126014',
        population: 3036,
      }),
      office({
        ...MUNICIPAL_OFFICES.cityCommonCouncil,
        jurisdictionKey: 'census:126014',
        population: 3036,
      }),
      office({
        ...MUNICIPAL_OFFICES.cityClerk,
        jurisdictionKey: 'census:126014',
        population: 3036,
      }),
      office({
        ...MUNICIPAL_OFFICES.cityMayor,
        templateKey: 'attica-city-court',
        officeTypeId: 'trial-judge',
        jurisdictionKey: 'census:126014',
        population: 3036,
      }),
    ];
    const covingtonOffices = [
      office({
        ...MUNICIPAL_OFFICES.cityMayor,
        jurisdictionKey: 'census:103791',
        population: 2668,
      }),
      office({
        ...MUNICIPAL_OFFICES.cityCommonCouncil,
        jurisdictionKey: 'census:103791',
        population: 2668,
      }),
      office({
        ...MUNICIPAL_OFFICES.cityClerk,
        jurisdictionKey: 'census:103791',
        population: 2668,
      }),
    ];

    for (const target of [...atticaOffices, ...covingtonOffices]) {
      const label = `${target.jurisdictionKey ?? ''} ${target.templateKey}`;
      // Elected in 2023 (transition term) and 2026; NOT on the 2027 ballot; next vote in 2030.
      expect(contestsOf(target, 2023), `${label} 2023`).toEqual([
        ['2023-05-02', 'primary', 'democratic'],
        ['2023-05-02', 'primary', 'republican'],
        ['2023-11-07', 'general', null],
      ]);
      expect(contestsOf(target, 2026), `${label} 2026`).toEqual([
        ['2026-05-05', 'primary', 'democratic'],
        ['2026-05-05', 'primary', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
      for (const offYear of [2024, 2025, 2027, 2028, 2029, 2031]) {
        expect(contestsOf(target, offYear), `${label} ${String(offYear)}`).toEqual([]);
      }
      const contests2030 = rules.contests({ office: target, year: 2030 });
      expect(
        contests2030.map((c) => [c.date, c.kind, c.party]),
        `${label} 2030`,
      ).toEqual([
        ['2030-05-07', 'primary', 'democratic'],
        ['2030-05-07', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
      expect(contests2030[2]?.dateCitation.citation, label).toBe('IC 3-10-6.5-1; IC 3-10-6.5-3');
    }

    // Standard Indiana cities still hold their municipal primary and election in 2027.
    const fortWayneMayor = office({
      ...MUNICIPAL_OFFICES.cityMayor,
      jurisdictionKey: 'census:163465',
    });
    expect(contestsOf(fortWayneMayor, 2027)).toEqual([
      ['2027-05-04', 'primary', 'democratic'],
      ['2027-05-04', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
    expect(contestsOf(fortWayneMayor, 2030)).toEqual([]);
  });

  it('township offices are elected every fourth even year; Marion boards from 2028', () => {
    const cycle = (year: number, may: string, nov: string): [string, string, string | null][] => [
      [may, 'primary', 'democratic'],
      [may, 'primary', 'republican'],
      [nov, 'general', null],
    ];
    expect(contestsOf(TRUSTEE, 2026)).toEqual(cycle(2026, '2026-05-05', '2026-11-03'));
    expect(contestsOf(BOARD, 2030)).toEqual(cycle(2030, '2030-05-07', '2030-11-05'));
    for (const year of [2023, 2024, 2027, 2028]) {
      expect(contestsOf(TRUSTEE, year), String(year)).toEqual([]);
    }
    const marionBoard = office({ ...MUNICIPAL_OFFICES.townshipBoard, countyGeoid: '18097' });
    expect(contestsOf(marionBoard, 2026)).toEqual([]);
    expect(contestsOf(marionBoard, 2028)).toEqual(cycle(2028, '2028-05-02', '2028-11-07'));
    // A Marion County trustee is elected with every other trustee.
    const marionTrustee = office({ ...MUNICIPAL_OFFICES.townshipTrustee, countyGeoid: '18097' });
    expect(contestsOf(marionTrustee, 2026).length).toBe(3);
  });

  it('petitions and write-ins roll off a closed day', () => {
    const petition = (target: OfficeRef, date: string) =>
      tracksOf(target, general(date)).find((t) => t.track === 'independent');
    // July 15, 2023 was a Saturday; June 30, 2024 a Sunday (a town that elects in 2024).
    expect(petition(MAYOR, '2023-11-07')?.closesOn.value).toBe('2023-07-17');
    expect(petition(LARGE_TOWN, '2024-11-05')?.petitionDue?.value).toBe('2024-07-01');
    // The petition nominee's July 15 withdrawal is first published for 2023.
    expect(petition(TRUSTEE, '2022-11-08')?.withdrawalDeadline).toBeNull();
    expect(petition(TRUSTEE, '2026-11-03')?.withdrawalDeadline?.value).toBe('2026-07-15');
    expect(petition(TRUSTEE, '2026-11-03')?.petitionOpens?.value).toBe('2026-01-07');
    expect(petition(TRUSTEE, '2026-11-03')?.petitionOpens?.citation.citation).toBe('IC 3-8-6-10');
    const writeInTrack = (date: string) =>
      tracksOf(TRUSTEE, general(date)).find((t) => t.track === 'write_in');
    // July 3, 2026 is the observed Independence Day.
    expect(writeInTrack('2026-11-03')?.closesOn.value).toBe('2026-07-06');
    expect(writeInTrack('2026-11-03')?.opensOn?.value).toBe('2026-01-07');
    expect(writeInTrack('2026-11-03')?.opensOn?.citation.citation).toBe('IC 3-8-2-2.5; IC 3-8-2-4');
    expect(writeInTrack('2030-11-05')?.closesOn.value).toBe('2030-07-03');
  });

  it('a Central county keeps local dates', () => {
    // Lake County (Central zone): the same calendar dates as an Eastern county (00 section 4.3).
    const central = office({ ...MUNICIPAL_OFFICES.townshipTrustee, countyGeoid: '18089' });
    const dates = (target: OfficeRef) =>
      tracksOf(target, primary('2026-05-05')).map((t) => [t.opensOn?.value, t.closesOn.value]);
    expect(dates(central)).toEqual(dates(TRUSTEE));
    expect(dates(central)).toEqual([['2026-01-07', '2026-02-06']]);
  });

  it('a contest before the texts read takes no papers', () => {
    expect(tracksOf(MAYOR, primary('2019-05-07'))).toEqual([]);
    expect(tracksOf(MAYOR, { date: '2027-05-25', kind: 'primary_runoff', party: null })).toEqual(
      [],
    );
  });

  it('certification is the second Monday after the election', () => {
    const at = (contest: ContestRef) =>
      rules.certificationDate({ office: MAYOR, contest })?.value ?? null;
    expect(at(general('2027-11-02'))).toBe('2027-11-15');
    expect(at(primary('2027-05-04'))).toBe('2027-05-17');
    expect(at({ date: '2027-05-04', kind: 'primary_runoff', party: null })).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Indiana row (basis computed_from_statute) opens 2028-01-05.
    const text = JSON.stringify(IN_MUNICIPAL_FIXTURES);
    expect(text).not.toContain('2028-01-05');
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
  });
});

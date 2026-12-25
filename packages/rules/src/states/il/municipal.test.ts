import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IL_MUNICIPAL_FIXTURES } from '../../__fixtures__/il/municipal/index.ts';
import { THURSDAY } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { ilBaseRules } from './base.ts';
import { IL_MUNI_CHICAGO, IL_MUNI_NONPARTISAN_PRIMARY, ilMunicipalPart } from './municipal.ts';

const rules = partRulesForTest('IL', ilMunicipalPart, (year) => ilBaseRules.holidays(year));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'il.il_muni_nonpartisan_primary.nonpartisan',
    trackSet: IL_MUNI_NONPARTISAN_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Nonpartisan municipal papers are filed 127 to 120 days (before P.A. 103-600, 99 to 92) before the last Tuesday in February: the Mondays 18 October to 1 November (15 to 29 November), which no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
  {
    id: 'il.il_muni_nonpartisan_primary.write_in',
    trackSet: IL_MUNI_NONPARTISAN_PRIMARY,
    track: 'write_in',
    rolled: {
      published: false,
      contestKinds: ['primary'],
      fields: [{ field: 'closesOn', weekday: THURSDAY }],
      direction: 'next_business_day',
      searchedYears: [2023, 2025, 2027],
      rollCase: { year: 2043, field: 'closesOn', unrolled: '2042-12-25', expected: '2042-12-26' },
      reason:
        "The write-in declaration is due 61 days before the last Tuesday in February, a Thursday from 23 to 29 December; of Chicago's election years Christmas Day first meets it in 2043, and the 2023, 2025 and 2027 calendars show it unmoved",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IL',
  rules,
  fixtures: IL_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['cookcountyclerkil.gov', 'ilga.gov'],
  // Chicago's offices are elected on a nonpartisan ballot (65 ILCS 20/21-5).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'IL',
    templateKey: 'chicago-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: '17031',
    partisan: false,
    schedule: IL_MUNI_CHICAGO,
    trackSet: IL_MUNI_NONPARTISAN_PRIMARY,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const CLERK = office({
  templateKey: 'chicago-clerk',
  officeTypeId: 'city-officer',
  termYears: null,
});
const ALDERPERSON = office({ templateKey: 'chicago-alderpersons', officeTypeId: 'city-council' });

describe('Illinois municipal family', () => {
  // The 2024 and 2026 cycles are the even-year elections of other families: this part's offices
  // are elected only in odd years, so the cycles check is the state test's.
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
    for (const id of [...ilMunicipalPart.schedules, ...ilMunicipalPart.trackSets]) {
      expect(id.startsWith('il_muni_'), id).toBe(true);
    }
    expect(ilMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    const contest: ContestRef = { date: '2027-02-23', kind: 'primary', party: null };
    for (const target of [MAYOR, CLERK, ALDERPERSON]) {
      const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
      expect(kinds).toEqual(['nonpartisan', 'write_in']);
    }
    // The runoff takes no papers.
    const runoff: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    expect(rules.filingTracks({ office: MAYOR, contest: runoff })).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan: the municipal office types keep the state module's.
    expect(ilMunicipalPart.runPlanOfficeTypes).toEqual([]);
    for (const type of ['mayor', 'city-council', 'city-officer', 'township-board']) {
      expect(ilMunicipalPart.runPlan(type, 'nonpartisan', '2026-10-19')).toBeNull();
    }
  });

  it("Chicago's offices are elected in 1943 and every fourth year", () => {
    // 65 ILCS 20/21-5(a) and 21-22(a): 2023 and 2027 are election years, 2025 and 2026 are not.
    const contestsOf = (target: OfficeRef, year: number) =>
      rules
        .contests({ office: target, year })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
    for (const target of [MAYOR, CLERK, ALDERPERSON]) {
      expect(contestsOf(target, 2023)).toEqual([
        ['2023-02-28', 'primary', null, true],
        ['2023-04-04', 'general', null, false],
      ]);
      expect(contestsOf(target, 2031)).toEqual([
        ['2031-02-25', 'primary', null, true],
        ['2031-04-01', 'general', null, false],
      ]);
      expect(contestsOf(target, 2025)).toEqual([]);
      expect(contestsOf(target, 2026)).toEqual([]);
    }
  });

  it('each office cites its own election section', () => {
    const cited = (target: OfficeRef) =>
      rules.contests({ office: target, year: 2027 }).map((c) => c.dateCitation.citation);
    expect(cited(MAYOR)).toEqual(['65 ILCS 20/21-5(a)', '65 ILCS 20/21-5(a)']);
    expect(cited(ALDERPERSON)).toEqual(['65 ILCS 20/21-22(a)', '65 ILCS 20/21-25']);
    expect(cited(CLERK)).toEqual(['65 ILCS 5/3.1-20-5', '10 ILCS 5/2A-1.2']);
  });

  it('Chicago petitions name their signatures and the Board', () => {
    const contest: ContestRef = { date: '2027-02-23', kind: 'primary', party: null };
    const papers = (target: OfficeRef) => {
      const found = rules
        .filingTracks({ office: target, contest })
        .find((t) => t.track === 'nonpartisan');
      return [found?.signatures?.value, found?.whereToFile?.value, found?.petitionDue?.value];
    };
    // 65 ILCS 20/21-28: 473 voters of the ward; 12,500 voters of the city.
    expect(papers(ALDERPERSON)).toEqual([
      { kind: 'fixed', count: 473 },
      'the Board of Election Commissioners of the City of Chicago',
      '2026-10-26',
    ]);
    expect(papers(MAYOR)).toEqual([
      { kind: 'fixed', count: 12500 },
      'the Board of Election Commissioners of the City of Chicago',
      '2026-10-26',
    ]);
    const mayorTrack = rules
      .filingTracks({ office: MAYOR, contest })
      .find((t) => t.track === 'nonpartisan');
    expect(mayorTrack?.petitionOpens?.value).toBe('2026-07-28');
    expect(mayorTrack?.petitionOpens?.citation.citation).toBe('10 ILCS 5/10-4');
    // Another nonpartisan municipality files with its local election official, with no count.
    const other = office({ templateKey: 'nonpartisan-municipal-office' });
    expect(papers(other)).toEqual([undefined, 'the local election official', undefined]);
  });

  it('keeps Chicago’s ordinary date and identifies its Board without extending every deadline', () => {
    const contest: ContestRef = { date: '2027-02-23', kind: 'primary', party: null };
    const writeIn = (target: OfficeRef, override: Partial<ContestRef> = {}) =>
      rules
        .filingTracks({ office: target, contest: { ...contest, ...override } })
        .find((t) => t.track === 'write_in');
    const treasurer = { ...CLERK, templateKey: 'chicago-treasurer', partisan: null };
    for (const target of [MAYOR, CLERK, ALDERPERSON, treasurer]) {
      expect(writeIn(target)).toMatchObject({
        closesOn: {
          value: '2026-12-24',
          citation: {
            sourceUrl: expect.stringContaining('K18-9.1.htm'),
            citation: expect.stringContaining('February 16, 2027 applies only if'),
            quote: expect.stringContaining('sustained under Section 10-10 after the 61st day'),
          },
        },
        closesTime: null,
        opensOn: null,
        signatures: { value: { kind: 'none' } },
        fee: { value: { kind: 'none' } },
        whereToFile: {
          value: 'the Board of Election Commissioners of the City of Chicago',
          citation: {
            sourceUrl: expect.stringContaining('Calendar-ADOPTED.pdf'),
            validTo: '2027-02-23',
          },
        },
      });
    }
    for (const track of [
      writeIn(office({ countyGeoid: null })),
      writeIn(office({ jurisdictionKind: 'township' })),
      writeIn(office({ partisan: true })),
      writeIn(office({ templateKey: 'chicago-other' })),
      writeIn(office({ officeTypeId: 'city-officer' })),
      writeIn(MAYOR, { date: '2023-02-28' }),
      writeIn(MAYOR, { date: '2031-02-25' }),
      writeIn(MAYOR, { party: 'democratic' }),
    ]) {
      expect(track?.whereToFile?.value).toBe('the proper election authority');
      expect(track?.closesOn.citation.citation).toBe('10 ILCS 5/17-16.1');
    }
    expect(writeIn(MAYOR, { kind: 'general', date: '2027-04-06' })).toBeUndefined();
  });

  it('the write-in declaration first rolls in 2043', () => {
    // 61 days before Tuesday 24 February 2043 is Thursday 25 December 2042, Christmas Day (10 ILCS
    // 5/1-6(b)); 1-6(a) moves it to Friday 26 December 2042. In 2031 it is Thursday 26 December 2030.
    const writeIn = (date: string) =>
      rules
        .filingTracks({ office: MAYOR, contest: { date, kind: 'primary', party: null } })
        .find((t) => t.track === 'write_in')?.closesOn.value;
    expect(writeIn('2043-02-24')).toBe('2042-12-26');
    expect(writeIn('2031-02-25')).toBe('2030-12-26');
  });

  it('the runoff and consolidated municipal elections are certified 21 days after close', () => {
    const at = (target: OfficeRef, kind: ContestRef['kind'], date: string) =>
      rules.certificationDate({ office: target, contest: { date, kind, party: null } });
    expect(at(MAYOR, 'general', '2027-04-06')?.value).toBe('2027-04-27');
    expect(at(MAYOR, 'general', '2027-04-06')?.citation.citation).toBe('10 ILCS 5/22-17');
    expect(at(MAYOR, 'primary', '2027-02-23')).toBeNull();
    const village = office({ schedule: 'il_consolidated', templateKey: 'village-trustee' });
    const villageCert = ilMunicipalPart.certificationDate(
      { office: village, contest: { date: '2025-04-01', kind: 'general', party: null } },
      (year) => ilBaseRules.holidays(year),
    );
    expect(villageCert?.value).toBe('2025-04-22');
    expect(villageCert?.citation.citation).toBe('10 ILCS 5/22-17');
    const township = office({ schedule: 'il_township', templateKey: 'township-supervisor' });
    const townshipCert = ilMunicipalPart.certificationDate(
      { office: township, contest: { date: '2025-04-01', kind: 'general', party: null } },
      (year) => ilBaseRules.holidays(year),
    );
    expect(townshipCert?.value).toBe('2025-04-22');
  });
});

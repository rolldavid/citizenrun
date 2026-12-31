import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_MUNICIPAL_FIXTURES } from '../../__fixtures__/mn/municipal/index.ts';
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
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MN_MUNI_CITY,
  MN_MUNI_CITY_CHARTER,
  MN_MUNI_CITY_WITH_PRIMARY,
  MN_MUNI_NO_PRIMARY,
  MN_MUNI_TOWN,
  MN_MUNI_TOWN_MARCH,
  MN_MUNI_WITH_PRIMARY,
  mnCharterTermYears,
  mnMunicipalPart,
} from './municipal.ts';
import {
  MN_NOVEMBER_TOWN_SCHEDULES,
  MN_UNCONFIRMED_MARCH_TREASURER_TOWNS,
} from './november-towns.ts';
import { MN_ODD_YEAR_CITIES } from './odd-year-cities.ts';

// The family runs alone with the federal holidays (D-951): every date its fixtures hold is a
// business day under Minnesota's list too (645.44, subd. 5), so no case waits for the state test.
const rules = partRulesForTest('MN', mnMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_muni_no_primary.nonpartisan',
    trackSet: MN_MUNI_NO_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Affidavits for a November election with no primary are filed 112 to 98 days (98 to 84 before 2026) before the first Tuesday after the first Monday in November: Tuesdays from 13 July to 2 August (27 July to 16 August), which no legal holiday of 645.44 reaches',
    },
  },
  {
    id: 'mn.mn_muni_with_primary.nonpartisan',
    trackSet: MN_MUNI_WITH_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Affidavits before a city primary are filed 84 to 70 days before the second Tuesday in August: Tuesdays from 16 to 22 May and from 30 May to 5 June, which no legal holiday of 645.44 reaches',
    },
  },
  {
    id: 'mn.mn_muni_town.nonpartisan',
    trackSet: MN_MUNI_TOWN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Affidavits for the March town election close 56 days before the second Tuesday in March: a Tuesday from 11 to 18 January, which no legal holiday of 645.44 reaches (the third Monday in January is a Monday); 645.15 moves only a last day, so the opening is not rolled',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mn.gov', 'revisor.mn.gov'],
  // City and town offices are on the ballot without partisan designation (205.13, subd. 1(a)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MN',
    templateKey: 'city-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: MN_MUNI_CITY,
    trackSet: MN_MUNI_NO_PRIMARY,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const MAYOR = office({});
const NEW_HOPE = office({
  templateKey: 'new-hope-council',
  officeTypeId: 'city-council',
  schedule: MN_MUNI_CITY_WITH_PRIMARY,
  trackSet: MN_MUNI_WITH_PRIMARY,
});
const MINNEAPOLIS = office({ templateKey: 'minneapolis-mayor', schedule: MN_MUNI_CITY_CHARTER });
const TOWN = office({
  templateKey: 'town-supervisors',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: MN_MUNI_TOWN_MARCH,
  trackSet: MN_MUNI_TOWN,
});

function contestsOf(target: OfficeRef, year: number): [string, string, string | null][] {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function trackOf(target: OfficeRef, contest: ContestRef) {
  const [only, ...rest] = rules.filingTracks({ office: target, contest });
  expect(rest).toEqual([]);
  if (only === undefined) {
    throw new Error('no track');
  }
  return only;
}

describe('Minnesota municipal family', () => {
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
      const years = new Set(
        MN_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
      );
      expect([years.has('2024'), years.has('2026')]).toEqual([true, true]);
    });
  });

  // That each id is named by an entry of data/templates/mn/municipal.yaml is checked in the
  // pipeline's family test, which reads the fragment.
  it('ids carry the family prefix', () => {
    for (const id of [...mnMunicipalPart.schedules, ...mnMunicipalPart.trackSets]) {
      expect(id.startsWith('mn_muni_'), id).toBe(true);
    }
    expect(mnMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of MN_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(item.office), contest: item.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, item.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of mnMunicipalPart.runPlanOfficeTypes) {
      const plan = rules.runPlan(type, 'nonpartisan', '2026-07-14');
      expect(plan, type).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'MN');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
      // No party or independent paper is filed for a city or town office.
      expect(rules.runPlan(type, 'party_primary', '2026-07-14')).toBeNull();
    }
    expect(mnMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'township-board',
      'township-officer',
    ]);
  });

  it('the 2026 period with no primary', () => {
    // 112 and 98 days before 3 November 2026 (205.13, subd. 1a, from 1 January 2026).
    const track = trackOf(MAYOR, { date: '2026-11-03', kind: 'general', party: null });
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-07-14',
      '2026-07-28',
      '17:00',
    ]);
    // The same contest under the old text: 98 and 84 days before 4 November 2025.
    const old = trackOf(MAYOR, { date: '2025-11-04', kind: 'general', party: null });
    expect([old.opensOn?.value, old.closesOn.value]).toEqual(['2025-07-29', '2025-08-12']);
    expect([old.closesOn.citation.validTo, track.closesOn.citation.validFrom]).toEqual([
      '2025-12-31',
      '2026-01-01',
    ]);
  });

  it('the windows count back from the election', () => {
    // A city primary: 84 days before (12 weeks) and 70 days before (10 weeks), each a Tuesday.
    const cases: [string, string, string][] = [
      ['2025-08-12', '2025-05-20', '2025-06-03'],
      ['2024-08-13', '2024-05-21', '2024-06-04'],
      ['2026-08-11', '2026-05-19', '2026-06-02'],
    ];
    for (const [primary, opens, closes] of cases) {
      const track = trackOf(NEW_HOPE, { date: primary, kind: 'primary', party: null });
      expect([track.opensOn?.value, track.closesOn.value], primary).toEqual([opens, closes]);
    }
    // The general after the primary takes no papers.
    expect(
      rules.filingTracks({
        office: NEW_HOPE,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('the default schedules use November of even years for cities and March for towns', () => {
    expect(contestsOf(MAYOR, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(MAYOR, 2027)).toEqual([]);
    expect(contestsOf(NEW_HOPE, 2026)).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(NEW_HOPE, 2025)).toEqual([]);
    expect(contestsOf(TOWN, 2027)).toEqual([['2027-03-09', 'general', null]]);
    expect(contestsOf(TOWN, 2028)).toEqual([['2028-03-14', 'general', null]]);
    // Minneapolis holds odd-year elections on its 2025/2029 four-year cycle; an unkeyed charter
    // city whose charter was not read still gives no contest.
    expect(contestsOf(MINNEAPOLIS, 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contestsOf(MINNEAPOLIS, 2026)).toEqual([]);
    expect(contestsOf(MINNEAPOLIS, 2027)).toEqual([]);
    expect(contestsOf(MINNEAPOLIS, 2029)).toEqual([['2029-11-06', 'general', null]]);
    const unknownCharter = office({
      templateKey: 'other-charter-mayor',
      schedule: MN_MUNI_CITY_CHARTER,
    });
    expect(contestsOf(unknownCharter, 2025)).toEqual([]);
    expect(contestsOf(unknownCharter, 2027)).toEqual([]);
  });

  it('routes all 15 verified odd-year Minnesota cities to their exact 2027 or 2029 schedules by place code', () => {
    expect(MN_ODD_YEAR_CITIES.size).toBe(15);
    expect(MN_ODD_YEAR_CITIES.has('30140')).toBe(false);
    const mayor2027: string[] = [];
    const mayor2029: string[] = [];
    const council2027: string[] = [];
    const council2029: string[] = [];
    for (const [fips, entry] of MN_ODD_YEAR_CITIES) {
      const districtKey = `tiger:place:27${fips}`;
      const schedule = fips === '43000' ? MN_MUNI_CITY_CHARTER : MN_MUNI_CITY;
      const mayor = office({
        templateKey: fips === '43000' ? 'minneapolis-mayor' : 'city-mayor',
        officeTypeId: 'mayor',
        schedule,
        districtKey,
      });
      const council = office({
        templateKey: fips === '43000' ? 'minneapolis-council' : 'city-council',
        officeTypeId: 'city-council',
        schedule,
        districtKey,
      });
      // Odd-year cities never get even-year contests.
      expect(contestsOf(mayor, 2026), entry.city).toEqual([]);
      expect(contestsOf(mayor, 2028), entry.city).toEqual([]);
      expect(contestsOf(council, 2026), entry.city).toEqual([]);
      expect(contestsOf(council, 2028), entry.city).toEqual([]);
      if (contestsOf(mayor, 2027).length > 0) mayor2027.push(entry.city);
      else if (contestsOf(mayor, 2029).length > 0) mayor2029.push(entry.city);
      if (contestsOf(council, 2027).length > 0) council2027.push(entry.city);
      else if (contestsOf(council, 2029).length > 0) council2029.push(entry.city);
    }
    expect(mayor2027).toHaveLength(12);
    expect(mayor2029.sort()).toEqual(['Minneapolis', 'Minnetonka', 'White Bear Lake']);
    expect(council2027).toHaveLength(14);
    expect(council2029).toEqual(['Minneapolis']);
    // Hopkins voters approved moving city elections to even years and four-year mayoral terms in
    // November 2025; emit no contest (including no November 2027 vote) until Ordinance 2025-1231
    // is read.
    for (const hopkins of [
      office({
        templateKey: 'city-mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:194571',
        districtKey: 'tiger:place:2730140',
      }),
      office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:194571',
        districtKey: 'tiger:place:2730140',
      }),
      office({
        templateKey: 'city-mayor',
        officeTypeId: 'mayor',
        districtKey: 'tiger:place:2730140',
        schedule: MN_MUNI_CITY_CHARTER,
      }),
    ]) {
      for (const year of [2026, 2027, 2028, 2029, 2030]) {
        expect(contestsOf(hopkins, year), `${hopkins.templateKey} ${String(year)}`).toEqual([]);
      }
    }
    // St. Paul moved to presidential even years: sitting council and mayor run through end of 2028,
    // next vote 2028-11-07, with no 2027 or 2029 elections.
    const stPaulMayor = office({
      templateKey: 'st-paul-mayor',
      officeTypeId: 'mayor',
      schedule: MN_MUNI_CITY_CHARTER,
      districtKey: 'tiger:place:2758000',
    });
    const stPaulCouncil = office({
      templateKey: 'st-paul-council',
      officeTypeId: 'city-council',
      schedule: MN_MUNI_CITY_CHARTER,
      districtKey: 'tiger:place:2758000',
    });
    expect(contestsOf(stPaulMayor, 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contestsOf(stPaulMayor, 2027)).toEqual([]);
    expect(contestsOf(stPaulMayor, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stPaulMayor, 2029)).toEqual([]);
    expect(contestsOf(stPaulCouncil, 2027)).toEqual([]);
    expect(contestsOf(stPaulCouncil, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stPaulCouncil, 2029)).toEqual([]);
    expect(mnCharterTermYears(stPaulMayor, 2025, 4)).toBe(3);
    expect(mnCharterTermYears(stPaulCouncil, 2023, 4)).toBe(5);
    expect(mnCharterTermYears(stPaulCouncil, 2025, 4)).toBe(3);
    expect(mnCharterTermYears(stPaulCouncil, 2028, 4)).toBe(4);
    expect(rules.contests({ office: stPaulCouncil, year: 2028 })[0]?.dateCitation).toMatchObject({
      sourceUrl: 'https://www.stpaul.gov/department/city-council',
      quote: expect.stringContaining('The City Charter was changed in 2024 to move City elections'),
    });
    // St. Cloud odd-year transition (Charter §§ 2.10, 3.10, 4.10): wards move from 2026 (3-year
    // term) to Nov 2029/2033; mayor and at-large council move from 2028 (3-year term) to Nov
    // 2031/2035; no city vote in Nov 2030.
    const stCloudWard = office({
      templateKey: 'city-council',
      officeTypeId: 'city-council',
      jurisdictionKey: 'census:194666',
      districtKey: 'ward:2756896:ward-1',
    });
    const stCloudAtLarge = office({
      templateKey: 'city-council',
      officeTypeId: 'city-council',
      jurisdictionKey: 'census:194666',
      districtKey: 'tiger:place:2756896',
    });
    const stCloudMayor = office({
      templateKey: 'city-mayor',
      officeTypeId: 'mayor',
      jurisdictionKey: 'census:194666',
      districtKey: 'tiger:place:2756896',
    });
    expect(contestsOf(stCloudWard, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(stCloudWard, 2027)).toEqual([]);
    expect(contestsOf(stCloudWard, 2028)).toEqual([]);
    expect(contestsOf(stCloudWard, 2029)).toEqual([['2029-11-06', 'general', null]]);
    expect(contestsOf(stCloudWard, 2030)).toEqual([]);
    expect(contestsOf(stCloudWard, 2033)).toEqual([['2033-11-08', 'general', null]]);
    expect(contestsOf(stCloudAtLarge, 2026)).toEqual([]);
    expect(contestsOf(stCloudAtLarge, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stCloudAtLarge, 2029)).toEqual([]);
    expect(contestsOf(stCloudAtLarge, 2030)).toEqual([]);
    expect(contestsOf(stCloudAtLarge, 2031)).toEqual([['2031-11-04', 'general', null]]);
    expect(contestsOf(stCloudMayor, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stCloudMayor, 2030)).toEqual([]);
    expect(contestsOf(stCloudMayor, 2031)).toEqual([['2031-11-04', 'general', null]]);
    const stCloudWardPrimary = {
      ...stCloudWard,
      schedule: MN_MUNI_CITY_WITH_PRIMARY,
      trackSet: MN_MUNI_WITH_PRIMARY,
    };
    expect(contestsOf(stCloudWardPrimary, 2029)).toEqual([
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'city-council',
          title: 'St. Cloud city Council Member, Ward 1',
        },
        2026,
        4,
      ),
    ).toBe(3);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'city-council',
          title: 'St. Cloud city Council Member, Ward 1',
        },
        2029,
        4,
      ),
    ).toBe(4);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'city-council',
          title: 'St. Cloud city Council Member At Large',
        },
        2024,
        4,
      ),
    ).toBe(4);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'city-council',
          title: 'St. Cloud city Council Member At Large',
        },
        2028,
        4,
      ),
    ).toBe(3);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'city-council',
          title: 'St. Cloud city Council Member At Large',
        },
        2031,
        4,
      ),
    ).toBe(4);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'mayor',
          title: 'St. Cloud city Mayor',
        },
        2028,
        4,
      ),
    ).toBe(3);
    expect(
      mnCharterTermYears(
        {
          state: 'MN',
          jurisdictionKey: 'census:194666',
          officeTypeId: 'mayor',
          title: 'St. Cloud city Mayor',
        },
        2031,
        4,
      ),
    ).toBe(4);
    // St. Anthony (Stearns County, 2756698) keeps even years; St. Anthony (Hennepin/Ramsey, 2756680) votes 2027.
    const stAnthonyStearns = office({ districtKey: 'tiger:place:2756698' });
    const stAnthonyMetro = office({ districtKey: 'tiger:place:2756680' });
    expect(contestsOf(stAnthonyStearns, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stAnthonyStearns, 2027)).toEqual([]);
    expect(contestsOf(stAnthonyMetro, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(contestsOf(stAnthonyMetro, 2028)).toEqual([]);
  });

  it('respects four-year mayoral cycles counted from the last regular vote while preserving St. Cloud and Hopkins', () => {
    const regular2026 = {
      first: 2026,
      every: 4,
      citation: {
        citation: 'Certified results, 2026-11-03 general',
        sourceUrl: 'https://electionresultsfiles.sos.mn.gov/20261103/localprct.txt',
        quote: 'Fixture Winner 1000',
        validFrom: '2026-11-03',
        validTo: null,
      },
    };
    const regular2024 = {
      first: 2024,
      every: 4,
      citation: {
        citation: 'Certified results, 2024-11-05 general',
        sourceUrl: 'https://electionresultsfiles.sos.mn.gov/20241105/local.txt',
        quote: 'Fixture Winner 900',
        validFrom: '2024-11-05',
        validTo: null,
      },
    };

    // Rochester (4-year mayor elected Nov 2026): next vote 2030, no 2028 vote.
    const rochesterMayor = office({
      districtKey: 'tiger:place:2754880',
      termYears: 4,
      derivedCycle: regular2026,
    });
    expect(contestsOf(rochesterMayor, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(rochesterMayor, 2028)).toEqual([]);
    expect(contestsOf(rochesterMayor, 2030)).toEqual([['2030-11-05', 'general', null]]);
    expect(rules.contests({ office: rochesterMayor, year: 2030 })[0]?.dateCitation.sourceUrl).toBe(
      'https://www.revisor.mn.gov/statutes/cite/205.07',
    );

    // 4-year mayor elected in 2024 (including one with a 2026 unexpired-remainder special): keeps 2028, no 2030.
    const mayor2024 = office({
      districtKey: 'tiger:place:2720618',
      termYears: 4,
      derivedCycle: regular2024,
    });
    expect(contestsOf(mayor2024, 2026)).toEqual([]);
    expect(contestsOf(mayor2024, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(mayor2024, 2030)).toEqual([]);

    // 4-year mayor with a primary also skips off-cycle 2028 primary and general.
    const primaryMayor = office({
      schedule: MN_MUNI_CITY_WITH_PRIMARY,
      trackSet: MN_MUNI_WITH_PRIMARY,
      termYears: 4,
      derivedCycle: regular2026,
    });
    expect(contestsOf(primaryMayor, 2028)).toEqual([]);
    expect(contestsOf(primaryMayor, 2030)).toEqual([
      ['2030-08-13', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);

    // 2-year mayor still votes every even year.
    const twoYearMayor = office({
      districtKey: 'tiger:place:2700262',
      termYears: 2,
      derivedCycle: { ...regular2026, every: 2 },
    });
    expect(contestsOf(twoYearMayor, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(twoYearMayor, 2030)).toEqual([['2030-11-05', 'general', null]]);

    // St. Cloud charter rule (2028, then 2031) and Hopkins hold still override generic cycles.
    const stCloudMayor = office({
      jurisdictionKey: 'census:194666',
      districtKey: 'tiger:place:2756896',
      termYears: 4,
      derivedCycle: regular2026,
    });
    expect(contestsOf(stCloudMayor, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestsOf(stCloudMayor, 2030)).toEqual([]);
    const hopkinsMayor = office({
      jurisdictionKey: 'census:194571',
      districtKey: 'tiger:place:2730140',
      termYears: 4,
      derivedCycle: regular2026,
    });
    expect(contestsOf(hopkinsMayor, 2028)).toEqual([]);
    expect(contestsOf(hopkinsMayor, 2030)).toEqual([]);
  });

  it('returns no contest for November town clerk or treasurer offices whose firstYear is null', () => {
    let nullClerks = 0;
    let nullTreasurers = 0;
    for (const [jurisdictionKey, schedule] of MN_NOVEMBER_TOWN_SCHEDULES) {
      if (schedule.clerkFirstYear === null) {
        nullClerks += 1;
        const clerk = office({
          templateKey: 'town-clerk',
          officeTypeId: 'township-officer',
          jurisdictionKind: 'township',
          jurisdictionKey,
          schedule: MN_MUNI_TOWN_MARCH,
          trackSet: MN_MUNI_TOWN,
        });
        expect(contestsOf(clerk, 2028), `${jurisdictionKey} clerk 2028`).toEqual([]);
        expect(contestsOf(clerk, 2030), `${jurisdictionKey} clerk 2030`).toEqual([]);
      }
      if (schedule.treasurerFirstYear === null) {
        nullTreasurers += 1;
        const treasurer = office({
          templateKey: 'town-treasurer',
          officeTypeId: 'township-officer',
          jurisdictionKind: 'township',
          jurisdictionKey,
          schedule: MN_MUNI_TOWN_MARCH,
          trackSet: MN_MUNI_TOWN,
        });
        expect(contestsOf(treasurer, 2028), `${jurisdictionKey} treasurer 2028`).toEqual([]);
        expect(contestsOf(treasurer, 2030), `${jurisdictionKey} treasurer 2030`).toEqual([]);
      }
    }
    expect(nullClerks + nullTreasurers).toBe(372);
    // A November town present in MN_NOVEMBER_TOWNS without a checked clerk/treasurer schedule also
    // gets no clerk or treasurer contests.
    for (const templateKey of ['town-clerk', 'town-treasurer'] as const) {
      const unknownCycle = office({
        templateKey,
        officeTypeId: 'township-officer',
        jurisdictionKind: 'township',
        jurisdictionKey: 'census:211366',
        schedule: MN_MUNI_TOWN_MARCH,
        trackSet: MN_MUNI_TOWN,
      });
      expect(contestsOf(unknownCycle, 2028), templateKey).toEqual([]);
      expect(contestsOf(unknownCycle, 2030), templateKey).toEqual([]);
    }
  });

  it('omits the March 2027 treasurer contest for the 24 towns whose full filing notice names no treasurer while keeping their supervisor contest', () => {
    expect(MN_UNCONFIRMED_MARCH_TREASURER_TOWNS.size).toBe(24);
    for (const jurisdictionKey of MN_UNCONFIRMED_MARCH_TREASURER_TOWNS) {
      const treasurer = office({
        templateKey: 'town-treasurer',
        officeTypeId: 'township-officer',
        jurisdictionKind: 'township',
        jurisdictionKey,
        schedule: MN_MUNI_TOWN_MARCH,
        trackSet: MN_MUNI_TOWN,
      });
      expect(contestsOf(treasurer, 2027), `${jurisdictionKey} treasurer`).toEqual([]);

      const board = office({
        templateKey: 'town-supervisors',
        officeTypeId: 'township-board',
        jurisdictionKind: 'township',
        jurisdictionKey,
        schedule: MN_MUNI_TOWN_MARCH,
        trackSet: MN_MUNI_TOWN,
      });
      expect(contestsOf(board, 2027), `${jurisdictionKey} board`).toEqual([
        ['2027-03-09', 'general', null],
      ]);
    }
  });

  it('shows the March default and alternative November calendar where the filing dates are sourced', () => {
    const [general] = rules.contests({ office: TOWN, year: 2027 });
    expect(general?.dateCitation.quote).toContain('except as provided in subdivision 2');
    const current = trackOf(TOWN, { date: '2027-03-09', kind: 'general', party: null });
    expect([current.opensOn?.value, current.closesOn.value]).toEqual(['2026-12-29', '2027-01-12']);
    expect(current.closesOn.citation.quote).toContain('held in March in any year');
    expect(current.closesOn.citation.quote).toContain(
      '112 days nor less than 98 days before the municipal general election held in November',
    );
    expect(current.opensOn?.citation).toEqual(current.closesOn.citation);
    const earlier = trackOf(TOWN, { date: '2025-03-11', kind: 'general', party: null });
    expect(earlier.closesOn.citation.sourceUrl).toBe(
      'https://www.revisor.mn.gov/statutes/2024/cite/205.13',
    );
    expect(earlier.closesOn.citation.quote).toContain(
      '98 days nor less than 84 days before the municipal general election held in November',
    );
    expect(earlier.closesOn.citation.validTo).toBe('2025-12-31');
  });

  it('flags the local calendar check on the first visible township step only', () => {
    for (const type of ['township-board', 'township-officer']) {
      expect(rules.runPlan(type, 'nonpartisan', '2026-12-20')?.steps[0]).toMatchObject({
        id: 'check_eligibility',
        when: 'always',
        anchor: null,
        note: {
          sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/205.075',
          quote: expect.stringContaining(
            'November of either the even-numbered or the odd-numbered year',
          ),
          ruleCitation: expect.stringContaining(
            'March is the default. Check the town clerk’s filing notice',
          ),
        },
      });
    }
    for (const type of ['mayor', 'city-council'])
      expect(rules.runPlan(type, 'nonpartisan', '2026-12-20')?.steps[0]?.note).toBeNull();
  });

  it('a town pays two dollars and files with the clerk', () => {
    const track = trackOf(TOWN, { date: '2027-03-09', kind: 'general', party: null });
    expect([track.fee?.value, track.whereToFile?.value, track.withdrawalDeadline?.value]).toEqual([
      { kind: 'fixed', cents: 200 },
      'the municipal clerk',
      '2027-01-14',
    ]);
    // A city's fee depends on its class and its own ordinance (205.13, subd. 3): not known yet.
    expect(trackOf(MAYOR, { date: '2026-11-03', kind: 'general', party: null }).fee).toBeNull();
  });

  it('the town opening stays where it falls', () => {
    // 70 days before Tuesday 12 March 2030 is Tuesday 1 January 2030, New Year's Day; 645.15 moves
    // only the last day, so the opening stays and the close (56 days before) is 15 January.
    const track = trackOf(TOWN, { date: '2030-03-12', kind: 'general', party: null });
    expect([track.opensOn?.value, track.closesOn.value]).toEqual(['2030-01-01', '2030-01-15']);
  });

  it('certification is the last day of the canvass', () => {
    const at = (target: OfficeRef, kind: ContestRef['kind'], date: string) =>
      rules.certificationDate({ office: target, contest: { date, kind, party: null } })?.value ??
      null;
    // 205.185, subd. 3: the tenth day before 1 August 2026, the 14th from it; a March town within
    // two days, while a November town follows the municipal general canvass (10/14 days).
    expect(at(MAYOR, 'general', '2024-11-05')).toBe('2024-11-15');
    expect(at(MAYOR, 'general', '2026-11-03')).toBe('2026-11-17');
    expect(at(TOWN, 'general', '2026-03-10')).toBe('2026-03-12');
    expect(at(TOWN, 'general', '2026-11-03')).toBe('2026-11-17');
    expect(at(TOWN, 'general', '2024-11-05')).toBe('2024-11-15');
    // 205.065, subd. 5: the second or third day after the primary.
    expect(at(NEW_HOPE, 'primary', '2026-08-11')).toBe('2026-08-14');
    // Charter cities follow Minn. Stat. § 205.185, subd. 3 too (10 days pre-Aug 2026, 14 from it).
    expect(at(MINNEAPOLIS, 'general', '2025-11-04')).toBe('2025-11-14');
    expect(at(MINNEAPOLIS, 'general', '2026-11-03')).toBe('2026-11-17');
  });

  it('covers Canosia, Ellsburg, Pokegama, and Shafer Dec 29 - Jan 12 March-township filing windows cleanly', () => {
    const marchTownships = [
      { name: 'Canosia', jurisdictionKey: 'census:168380' },
      { name: 'Ellsburg', jurisdictionKey: 'census:129070' },
      { name: 'Pokegama', jurisdictionKey: 'census:129022' },
      { name: 'Shafer', jurisdictionKey: 'census:128850' },
    ] as const;

    for (const town of marchTownships) {
      const supervisors = office({
        templateKey: 'town-supervisors',
        officeTypeId: 'township-board',
        jurisdictionKind: 'township',
        jurisdictionKey: town.jurisdictionKey,
        schedule: MN_MUNI_TOWN_MARCH,
        trackSet: MN_MUNI_TOWN,
      });
      expect(contestsOf(supervisors, 2027), `${town.name} 2027 contest`).toEqual([
        ['2027-03-09', 'general', null],
      ]);
      const track = trackOf(supervisors, { date: '2027-03-09', kind: 'general', party: null });
      expect(
        [
          track.opensOn?.value,
          track.closesOn.value,
          track.closesTime?.value,
          track.withdrawalDeadline?.value,
        ],
        `${town.name} filing window`,
      ).toEqual(['2026-12-29', '2027-01-12', '17:00', '2027-01-14']);
      expect(
        rules.certificationDate({
          office: supervisors,
          contest: { date: '2027-03-09', kind: 'general', party: null },
        })?.value,
        `${town.name} canvass cutoff`,
      ).toBe('2027-03-11');
    }
  });
});

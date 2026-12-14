// Montana's composed rules module (D-950): every family's fixtures through the shared checker with
// the state's own holidays (MCA 1-1-216), the union of the families' declarations, and the cases of
// the state brief, each worked by hand from the cited sections and the published calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_FIXTURES } from '../__fixtures__/mt/index.ts';
import { PRECINCT_COMMITTEE_MALE } from '../__fixtures__/mt/party/offices.ts';
import { COUNTY_SUPERINTENDENT, TRUSTEE } from '../__fixtures__/mt/schools/offices.ts';
import { COMMISSION, SHERIFF } from '../__fixtures__/mt/counties/offices.ts';
import {
  CHIEF_JUSTICE,
  JUSTICE_4,
  JUSTICE_OF_THE_PEACE_BEAVERHEAD,
} from '../__fixtures__/mt/courts/offices.ts';
import { commissioner } from '../__fixtures__/mt/statewide/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../types.ts';
import { mtRules } from './mt.ts';
import { HB_207_FROM as COURTS_HB_207_FROM, MT_COURT_DISTRICT } from './mt/courts.ts';
import { HB_207_FROM as MUNI_HB_207_FROM, WINDOW_2025, WRITE_IN_2025 } from './mt/municipal.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

/** 13-10-211(1) as Ch. 643, L. 2025 (HB 207) left it: the 90th day before the election. */
const WRITE_IN_STATUTE = {
  citation: 'MCA 13-10-211(1)',
  sourceUrl:
    'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html',
  quote: 'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  validFrom: '2025-01-01',
  validTo: null,
};

const PRIMARY_WINDOW_NEVER =
  'MCA 13-10-201(7) counts whole days back from the June primary, a Tuesday from June 2 to 8: before HB 207 145 and 85 days (a Thursday, January 8 to 14, and a Monday, March 9 to 15), from HB 207 105 and 90 days (a Tuesday, February 17 to 23, and a Wednesday, March 4 to 10). No Montana holiday of MCA 1-1-216 falls on those weekdays in those ranges.';
const WRITE_IN_NEVER =
  'MCA 13-10-211(1) from HB 207: the 90th day before the election, a Wednesday: March 4 to 10 before the June primary and August 4 to 10 before the November general. No Montana holiday of MCA 1-1-216 falls there.';

/** The union of the seven families' declarations (each family record's "Rules and fixtures"). */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'mt.mt_partisan.party_primary',
    trackSet: 'mt_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: PRIMARY_WINDOW_NEVER },
  },
  {
    // The petitions' week-before day is the last Monday in May, Memorial Day, so 1-1-307 moves it.
    id: 'mt.mt_partisan.independent',
    trackSet: 'mt_partisan',
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-house-independent',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_partisan.write_in',
    trackSet: 'mt_partisan',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER },
    years: {
      newRegime: true,
      since: '2025-01-01',
      statute: WRITE_IN_STATUTE,
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 set the 90-day write-in deadline; its first contests are the 2026 primary and general, both fixtured from the 2026 calendar.',
    },
  },
  // Counties.
  {
    id: 'mt.mt_county_partisan.party_primary',
    trackSet: 'mt_county_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_WINDOW_NEVER },
  },
  {
    id: 'mt.mt_county_partisan.independent',
    trackSet: 'mt_county_partisan',
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-sheriff',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_county_partisan.write_in',
    trackSet: 'mt_county_partisan',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER },
    years: {
      newRegime: true,
      since: '2025-01-01',
      statute: WRITE_IN_STATUTE,
      fields: ['closesOn'],
      reason:
        'HB 207 (Ch. 643, L. 2025) set the 90-day write-in deadline; its first county contests are the 2026 primary and general, both fixtured from the 2026 calendar.',
    },
  },
  // Municipal.
  {
    id: 'mt.mt_muni_nonpartisan.nonpartisan',
    trackSet: 'mt_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'MCA 13-10-201(7) as amended in 2025 opens the period on a Tuesday from May 27 to June 2 and closes it on a Wednesday from June 11 to 17, days no holiday of the state list can take',
    },
    years: {
      newRegime: true,
      since: MUNI_HB_207_FROM,
      statute: WINDOW_2025,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) set the 105- and 90-day window on its approval, 12 May 2025; its only published municipal year is 2025, and the next municipal election is in 2027',
    },
  },
  {
    id: 'mt.mt_muni_nonpartisan.write_in',
    trackSet: 'mt_muni_nonpartisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'MCA 13-1-403(2)(a) as amended in 2025 closes the write-in declaration on the 90th day before the general, a Wednesday from August 4 to 10 that no holiday can take',
    },
    years: {
      newRegime: true,
      since: MUNI_HB_207_FROM,
      statute: WRITE_IN_2025,
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) moved the write-in deadline to the 90th day on its approval, 12 May 2025; its only published municipal year is 2025, and the next municipal general is in 2027',
    },
  },
  // Schools.
  {
    id: 'mt.mt_school_trustee.nonpartisan',
    trackSet: 'mt_school_trustee',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window opens 145 days (a Thursday from 7 to 13 December) before a Tuesday election held from 2 to 8 May, and closes 40 days before it (a Thursday from 23 to 29 March) until 2025 HB 406 and 85 days before it (a Monday from 6 to 12 February) after; no holiday of 1-1-216 falls on those days.',
    },
  },
  {
    id: 'mt.mt_school_trustee.write_in',
    trackSet: 'mt_school_trustee',
    track: 'write_in',
    rolled: {
      caseId: 'mt-2026-school-trustee-filing',
      field: 'closesOn',
      unrolled: '2026-03-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_school_partisan.party_primary',
    trackSet: 'mt_school_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_WINDOW_NEVER },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: {
        citation: 'MCA 13-10-201(7)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0010/0130-0100-0020-0010.html',
        quote:
          "Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
        validFrom: '2026-01-01',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The 105-to-90-day window of 13-10-201(7) as 2025 HB 207 left it first applies to the 2026 primary; 2026 is its only published year.',
    },
  },
  {
    id: 'mt.mt_school_partisan.independent',
    trackSet: 'mt_school_partisan',
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-county-superintendent-independent',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: {
        citation: 'MCA 13-10-503(2)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0050/section_0030/0130-0100-0050-0030.html',
        quote:
          'each petition for nomination must be filed before the scheduled primary election or the filing deadline for the special or general election if a primary election is not scheduled.',
        validFrom: '2026-01-01',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The part serves the county superintendent from the 2026 cycle (13-10-503 as 2025 HB 207 left it); the 2026 general is its only published year.',
    },
  },
  // Special districts.
  {
    id: 'mt.mt_district_may.nonpartisan',
    trackSet: 'mt_district_may',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The May election is a Tuesday from May 2 to May 8 (20-20-105). Before Chapter 643 of 2025 the window opened 145 days before (a Thursday, December 8 to 14) and closed 85 days before (a Monday, February 6 to 12); since, 105 days before (a Tuesday, January 17 to 23) and 90 days before (a Wednesday, January 31 to February 6). No holiday of 1-1-216 falls on those weekdays in those ranges.',
    },
  },
  {
    id: 'mt.mt_district_may.write_in',
    trackSet: 'mt_district_may',
    track: 'write_in',
    rolled: {
      caseId: 'mt-2025-may-resortAreaDirector',
      field: 'closesOn',
      unrolled: '2025-03-02',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_district_conservation.nonpartisan',
    trackSet: 'mt_district_conservation',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_WINDOW_NEVER },
    years: {
      newRegime: true,
      since: '2025-05-12',
      statute: {
        citation: 'MCA 13-1-502(1)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0010/part_0050/section_0020/0130-0010-0050-0020.html',
        quote:
          'the candidate filing deadline for election to a special purpose district office is no sooner than 105 days and no later than 90 days before the election.',
        validFrom: '2025-05-12',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        "Chapter 643 of 2025 set the 105-to-90-day window; the supervisors first file under it for the 2026 general, fixtured from Lake County's 2026 notice.",
    },
  },
  // Courts.
  {
    id: 'mt.mt_court_judicial.nonpartisan',
    trackSet: 'mt_court_judicial',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_WINDOW_NEVER },
  },
  {
    id: 'mt.mt_court_judicial.write_in',
    trackSet: 'mt_court_judicial',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER },
    years: {
      newRegime: true,
      since: COURTS_HB_207_FROM,
      statute: { ...WRITE_IN_STATUTE, validFrom: COURTS_HB_207_FROM },
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 (HB 207) set the 90th day before the election and took effect on passage and approval; 2026 is the first election year under it.',
    },
  },
  // Party.
  {
    id: 'mt.mt_party_precinct_committee.party_primary',
    trackSet: 'mt_party_precinct_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_WINDOW_NEVER },
  },
];

const SUITE: StateSuiteInput = {
  state: 'MT',
  rules: mtRules,
  fixtures: MT_FIXTURES,
  declaredRules,
  // The Legislature's code hosts and the county election offices whose pages publish the
  // Secretary of State's calendars and their own notices (the Secretary of State's host refuses
  // automated requests), with the Office of Public Instruction's hosts.
  officialHosts: [
    'legmt.gov',
    'sosmt.gov',
    'mt.gov',
    'yellowstonecountymt.gov',
    'bighorncountymt.gov',
    'beaverheadcountymt.gov',
    'beaverheadcounty.org',
    'jeffersoncounty-mt.gov',
    'lincolncountymt.us',
    'flatheadcounty.gov',
    'sgcountymt.gov',
    'cascadecountymt.gov',
    'lakemt.gov',
  ],
  // Nominated at a party primary (13-10-601(1)) and by an independent petition (13-10-501): the
  // statewide, legislative and county offices and the county superintendent of schools. The State
  // Superintendent's first contest the module serves is 2028's, not yet published; municipal,
  // school board, district, court and party offices are not passed (their families' records).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'utility-commission',
    'state-senate',
    'state-house',
    'county-commission',
    'district-attorney',
    'county-clerk',
    'sheriff',
    'county-treasurer',
    'county-assessor',
    'county-row-other',
    'school-superintendent',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

const sheriff = fixtureOffice('MT', SHERIFF, 'sheriff');
const commission = fixtureOffice('MT', COMMISSION, 'commission');
const trustee = fixtureOffice('MT', TRUSTEE, 'trustee');
const superintendent = fixtureOffice('MT', COUNTY_SUPERINTENDENT, 'county superintendent');
const precinct = fixtureOffice('MT', PRECINCT_COMMITTEE_MALE, 'precinct committee');

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return mtRules.filingTracks({ office, contest }).find((t) => t.track === kind);
}

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (mtRules.contests({ office, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('MT composed rules', () => {
  it('the 2026 declaration window', async () => {
    await eachZone(() => {
      // A county office: 17 February to 5 p.m. 4 March 2026 (13-10-201(7)); the independent
      // petition by Monday 1 June, its signatures by Tuesday 26 May (Memorial Day, 1-1-307).
      const party = track(sheriff, primary('2026-06-02', 'republican'), 'party_primary');
      expect([party?.opensOn?.value, party?.closesOn.value, party?.closesTime?.value]).toEqual([
        '2026-02-17',
        '2026-03-04',
        '17:00',
      ]);
      const independent = track(sheriff, general('2026-11-03'), 'independent');
      expect([independent?.closesOn.value, independent?.petitionDue?.value]).toEqual([
        '2026-06-01',
        '2026-05-26',
      ]);
    });
  });

  it('the May school election', () => {
    // The first Tuesday after the first Monday in May (20-20-105(1)): 6 May 2025, 5 May 2026.
    for (const [year, date] of [
      [2025, '2025-05-06'],
      [2026, '2026-05-05'],
    ] as const) {
      expect(
        mtRules.contests({ office: trustee, year }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([[date, 'general', null]]);
    }
    // From 2025 HB 406: 145 to 85 days before the election.
    const declaration = track(trustee, general('2026-05-05'), 'nonpartisan');
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2025-12-11',
      '2026-02-09',
    ]);
  });

  it('precinct committees file for the primary', () => {
    // One primary per listed party in 2026, with the declaration's window (13-10-201(7)).
    expect(
      mtRules.contests({ office: precinct, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
    ]);
    const filing = track(precinct, primary('2026-06-02', 'democratic'), 'party_primary');
    expect([filing?.opensOn?.value, filing?.closesOn.value]).toEqual(['2026-02-17', '2026-03-04']);
    expect(filing?.closesOn.citation.citation).toBe('MCA 13-10-201(7)');
  });

  it('the public service commission rotates by district', () => {
    // Districts 1 and 5 from 2022, districts 2 to 4 from 2024, every four years (69-1-105(1)).
    const office = (n: 1 | 2 | 3 | 4 | 5) =>
      fixtureOffice('MT', commissioner(n), `psc ${String(n)}`);
    expect(years(office(1), 2022, 2030)).toEqual([2022, 2026, 2030]);
    expect(years(office(3), 2022, 2030)).toEqual([2024, 2028]);
  });

  it('the county superintendent and the commission share the even-year primary', () => {
    expect(years(superintendent, 2026, 2030)).toEqual([2026, 2028, 2030]);
    expect(years(commission, 2026, 2030)).toEqual([2026, 2028, 2030]);
  });

  it("the state's holidays: the 2023 municipal window closed on Juneteenth, unmoved", () => {
    // Beaverhead County's 2023 notice: "closes on Monday, June 19, 2023 at 5:00 PM". June 19 is
    // a federal holiday but not one of MCA 1-1-216, so 1-1-307 does not move it.
    const council = fixtureOffice(
      'MT',
      {
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'mt_muni_municipal',
        trackSet: 'mt_muni_nonpartisan',
        termYears: 4,
        staggerGroup: null,
        countyGeoid: null,
        partisan: false,
        payAnnualCents: null,
        population: null,
      },
      'council 2023',
    );
    const window = track(
      council,
      { date: '2023-09-12', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect([window?.opensOn?.value, window?.closesOn.value]).toEqual(['2023-04-20', '2023-06-19']);
  });

  it('one track of each kind', () => {
    for (const fixture of MT_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('MT', fixtureCase.office, fixtureCase.id);
        const kinds = mtRules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    const plans = [
      ['county-commission', 'party_primary', '2026-02-17'],
      ['county-commission', 'independent', '2026-02-17'],
      ['school-board', 'nonpartisan', '2026-01-01'],
      ['governor', 'party_primary', '2028-02-22'],
      ['state-house', 'independent', '2026-02-17'],
      ['school-superintendent', 'independent', '2026-02-17'],
      ['trial-judge', 'nonpartisan', '2026-02-17'],
      ['party-precinct-committee', 'party_primary', '2026-02-17'],
      ['fire-district-board', 'nonpartisan', '2026-01-01'],
      ['mayor', 'nonpartisan', '2027-06-01'],
    ] as const;
    for (const [type, filer, on] of plans) {
      const template = mtRules.runPlan(type, filer, on);
      expect(template, `${type} ${filer}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'MT');
        }).not.toThrow();
        const ids = template.steps.map((s) => s.id);
        expect(ids.slice(0, 2), `${type} ${filer}`).toEqual([
          'check_eligibility',
          'choose_ballot_line',
        ]);
        expect(ids.at(-1), `${type} ${filer}`).toBe('confirm_on_ballot');
      }
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Montana row is computed_from_statute: 2027-12-09.
    for (const fixture of MT_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2027-12-09');
    }
  });
});

// The courts family's statute pass through the composed module (D-942): the part is unchanged, so
// its cycle holds in the state's rules, and no seat ever gets a retention contest.
describe('Montana statute pass, composed rules', () => {
  /** A whole office ref of a court fixture office, as the courts fragment writes it. */
  const court = (fixture: typeof JUSTICE_OF_THE_PEACE_BEAVERHEAD): OfficeRef => ({
    state: 'MT',
    templateKey: fixture.templateKey,
    officeTypeId: fixture.officeTypeId,
    jurisdictionKind: fixture.jurisdictionKind ?? 'state',
    countyGeoid: fixture.countyGeoid ?? null,
    partisan: false,
    schedule: fixture.schedule,
    trackSet: fixture.trackSet,
    staggerGroup: null,
    termYears: fixture.termYears ?? null,
    payAnnualCents: null,
    population: null,
    derivedCycle: fixture.derivedCycle ?? null,
  });
  const chief = court(CHIEF_JUSTICE);
  const justice4 = court(JUSTICE_4);
  const jp = court(JUSTICE_OF_THE_PEACE_BEAVERHEAD);
  const district = (key: string): OfficeRef => ({
    ...chief,
    templateKey: key,
    officeTypeId: 'trial-judge',
    termYears: 6,
    schedule: MT_COURT_DISTRICT,
  });

  it('judicial contests follow their cycle', () => {
    // Department 4 of the 13th district was elected in 2026 for six years (Mont. Const. art. VII,
    // sec. 7): contests in 2032, none in 2030; Justice No. 4's eight-year seat is next in 2034.
    const dept = district('district-court-judge-13-4');
    expect(mtRules.contests({ office: dept, year: 2032 }).map((c) => [c.date, c.kind])).toEqual([
      ['2032-06-08', 'primary'],
      ['2032-11-02', 'general'],
    ]);
    expect(mtRules.contests({ office: dept, year: 2030 })).toEqual([]);
    expect(mtRules.contests({ office: justice4, year: 2034 }).map((c) => c.kind)).toEqual([
      'primary',
      'general',
    ]);
    expect(mtRules.contests({ office: justice4, year: 2030 })).toEqual([]);
  });

  it('no retention without a filing-independent rule', () => {
    // Mont. Const. art. VII, sec. 8(3) and MCA 13-14-212 put an unopposed incumbent to the voters,
    // which only the filings show, so no year of any court seat has a retention contest.
    const seats = [
      chief,
      justice4,
      jp,
      district('district-court-judge-13-4'),
      district('district-court-judge-20-1'),
    ];
    for (const seat of seats) {
      for (let year = 2022; year <= 2060; year += 1) {
        const kinds = mtRules.contests({ office: seat, year }).map((c) => c.kind);
        expect(kinds.includes('retention'), `${seat.templateKey} ${String(year)}`).toBe(false);
      }
    }
  });
});

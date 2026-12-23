// Wyoming's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (W.S. 8-4-101), and the state brief's cases through the composed module.
// Every expected date is written by hand from the cited sections and the published calendars,
// never read from the module: the primary on the first Tuesday after the third Monday in August
// (W.S. 22-2-104(b)), 20 August 2024 and 18 August 2026; the general on the Tuesday after the first
// Monday in November, 5 November 2024 and 3 November 2026.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WY_COURTS_DECLARED_RULES,
  WY_FIXTURES,
  WY_SCHOOLS_DECLARED_RULES,
  WY_STATE_TEST_CASES,
} from '../__fixtures__/wy/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { NeverRolls, RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { wyRules } from './wy.ts';
import { wyCountiesPart } from './wy/counties.ts';
import { wyCourtsPart } from './wy/courts.ts';
import { wyHolidays } from './wy/holidays.ts';
import { wyMunicipalPart } from './wy/municipal.ts';
import { wyPartyPart } from './wy/party.ts';
import { wySchoolsPart } from './wy/schools.ts';
import { wySpecialDistrictsPart } from './wy/special-districts.ts';
import { wyStatewidePart } from './wy/statewide.ts';

import { CALENDAR_2026 } from '../__fixtures__/wy/statewide/2026-primary.fixtures.ts';

const PARTS = [
  wyStatewidePart,
  wyCountiesPart,
  wyMunicipalPart,
  wySchoolsPart,
  wySpecialDistrictsPart,
  wyCourtsPart,
  wyPartyPart,
] as const;

/** The parts whose own tests run on the state's holidays; the others run on the federal list. */
const ON_STATE_HOLIDAYS: ReadonlySet<(typeof PARTS)[number]> = new Set([
  wyStatewidePart,
  wyMunicipalPart,
]);

const never = (fields: NeverRolls['fields'], reason: string): NeverRolls => ({
  never: true,
  fields,
  reason,
});

const MAY_WINDOW =
  'The application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); W.S. 8-4-101 names no holiday on those days.';
const AUGUST_PETITION =
  'The petition is due seventy-one days before the general of November 2 to 8: a Monday, August 23 to 29. W.S. 8-4-101 names no holiday then; Labor Day is the first Monday in September.';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'wy.wy_partisan.party_primary',
    trackSet: 'wy_partisan',
    track: 'party_primary',
    rolled: never(['opensOn', 'closesOn'], MAY_WINDOW),
  },
  {
    id: 'wy.wy_partisan.independent',
    trackSet: 'wy_partisan',
    track: 'independent',
    rolled: never(['closesOn'], AUGUST_PETITION),
  },
  // Counties.
  {
    id: 'wy.wy_county_partisan.party_primary',
    trackSet: 'wy_county_partisan',
    track: 'party_primary',
    rolled: never(['opensOn', 'closesOn'], MAY_WINDOW),
  },
  {
    id: 'wy.wy_county_partisan.independent',
    trackSet: 'wy_county_partisan',
    track: 'independent',
    rolled: never(['closesOn'], AUGUST_PETITION),
  },
  // Municipal.
  {
    id: 'wy.wy_muni_nonpartisan.nonpartisan',
    trackSet: 'wy_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: never(['opensOn', 'closesOn'], MAY_WINDOW),
  },
  // Schools.
  ...WY_SCHOOLS_DECLARED_RULES,
  // Courts.
  ...WY_COURTS_DECLARED_RULES,
  // Party.
  {
    id: 'wy.wy_party_precinct_committee.party_primary',
    trackSet: 'wy_party_precinct_committee',
    track: 'party_primary',
    rolled: never(['opensOn', 'closesOn'], MAY_WINDOW),
  },
  // Special districts: the fixtures hold contests only, so no (track set, track) pair is exercised.
];

const STATE_ONLY: ReadonlySet<string> = new Set(WY_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = WY_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

runStateRulesSuite({
  state: 'WY',
  rules: wyRules,
  fixtures,
  declaredRules,
  // The Secretary of State and the Legislature, and the cities of Cheyenne and Laramie, whose
  // clerks publish their own election notices.
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov', 'cheyennecity.org', 'cityoflaramie.org'],
  // The statewide officers, the legislators, the county officers and the Superintendent are
  // nominated at a party primary (22-5-204) or by an independent petition (22-5-301); municipal,
  // school trustee, district, court and party offices are on no party's ballot.
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'statewide-executive-other',
    'state-treasurer',
    'state-senate',
    'state-house',
    ...wyCountiesPart.runPlanOfficeTypes,
    'state-education-board',
  ],
  partyPrimaryExempt: false,
});

function ref(overrides: Partial<OfficeRef> & Pick<OfficeRef, 'templateKey' | 'officeTypeId'>) {
  return {
    state: 'WY',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: 'wy_statewide',
    trackSet: 'wy_partisan',
    staggerGroup: 'A',
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  } satisfies OfficeRef;
}

const TREASURER = ref({ templateKey: 'state-treasurer', officeTypeId: 'state-treasurer' });
const senator = (group: 'A' | 'B') =>
  ref({
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    schedule: 'wy_senate',
    staggerGroup: group,
  });
const COUNTY_CLERK = ref({
  templateKey: 'county-clerk',
  officeTypeId: 'county-clerk',
  jurisdictionKind: 'county',
  countyGeoid: '56021',
  schedule: 'wy_county_officers',
  trackSet: 'wy_county_partisan',
  staggerGroup: null,
});
const TRUSTEE = ref({
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  partisan: false,
  schedule: 'wy_school_trustee',
  trackSet: 'wy_school_nonpartisan',
  staggerGroup: null,
});
const COMMITTEEMAN = ref({
  templateKey: 'precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  countyGeoid: '56021',
  schedule: 'wy_party_primary',
  trackSet: 'wy_party_precinct_committee',
  staggerGroup: null,
  termYears: 2,
});
const JUSTICE = ref({
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  partisan: false,
  schedule: 'wy_court_retention',
  trackSet: 'wy_court_retention',
  staggerGroup: null,
  termYears: 8,
});
const DIRECTOR = ref({
  templateKey: 'water-sewer-district-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  partisan: false,
  schedule: 'wy_district_director',
  trackSet: 'wy_district_director',
  staggerGroup: null,
});
const SENIOR_TRUSTEE = ref({
  templateKey: 'senior-citizen-service-district-trustees',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  partisan: false,
  schedule: 'wy_district_senior',
  trackSet: 'wy_district_senior',
  staggerGroup: null,
});

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function tracks(office: OfficeRef, contest: ContestRef) {
  return wyRules
    .filingTracks({ office, contest })
    .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]);
}

function contestRows(office: OfficeRef, year: number): string[] {
  return wyRules
    .contests({ office, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

const dates = (out: readonly TrackOut[]) =>
  out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.petitionDue?.value ?? null,
  ]);

describe('Wyoming composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(wyRules.state).toBe('WY');
    expect(wyRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(wyRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(wyRules.holidays(2026)).toEqual(wyHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", () => {
    // The shared suite above runs every fixture; here, each family contributes its own.
    const families = PARTS.map(
      (part) =>
        WY_FIXTURES.filter((fixture) =>
          [...fixture.contests, ...fixture.cases].some((c) =>
            part.trackSets.includes(c.office.trackSet),
          ),
        ).length,
    );
    // Statewide 8, counties 6, municipal 6, schools 6, special districts 4, courts 3, party 4.
    expect(families).toEqual([8, 6, 6, 6, 4, 3, 4]);
    expect(WY_FIXTURES).toHaveLength(37);
    // Compare the source registered for text discovery with every imported source.
    const newest = WY_FIXTURES.map((fixture) => fixture.source.retrievedOn)
      .sort()
      .at(-1);
    expect(CALENDAR_2026.retrievedOn).toBe(newest);
  });

  it("the state's holidays move the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and W.S. 8-4-101 agree, so each case gives the same tracks through the composed
    // module as through its own part alone, as its family test runs it.
    expect(WY_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      let checked = 0;
      for (const fixture of WY_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('WY', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const alone = partRulesForTest(
            'WY',
            part,
            ON_STATE_HOLIDAYS.has(part) ? wyHolidays : undefined,
          );
          expect(
            dates(wyRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(dates(alone.filingTracks({ office, contest: fixtureCase.contest })));
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of WY_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = wyRules
            .filingTracks({
              office: fixtureOffice('WY', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('WY', contest.office, contest.id);
          for (const out of wyRules.contests({ office, year: contest.year })) {
            const kinds = wyRules
              .filingTracks({
                office,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('the partisan filing period', async () => {
    await eachZone(() => {
      // The 2026 calendar: the application for nomination from Thursday 14 May to Friday 29 May
      // (96 and 81 days before 18 August, 22-5-209); the independent petition by Monday 24 August
      // (71 days before 3 November, 22-5-307).
      expect(tracks(COUNTY_CLERK, primary('2026-08-18', 'republican'))).toEqual([
        ['party_primary', '2026-05-14', '2026-05-29'],
      ]);
      expect(tracks(COUNTY_CLERK, general('2026-11-03'))).toEqual([
        ['independent', null, '2026-08-24'],
      ]);
    });
  });

  it('nonpartisan offices have their own period', async () => {
    await eachZone(() => {
      // 22-22-202(a): ninety days before the general (Wednesday 5 August 2026) to seventy-one days
      // before it (Monday 24 August 2026), as the 2026 calendar prints.
      expect(tracks(TRUSTEE, general('2026-11-03'))).toEqual([
        ['nonpartisan', '2026-08-05', '2026-08-24'],
      ]);
    });
  });

  it('precinct committee seats file for the primary', async () => {
    await eachZone(() => {
      // One contest per party at the 18 August 2026 primary, each with one party_primary track in
      // the May window and no independent track (22-4-101(b), 22-5-209).
      expect(contestRows(COMMITTEEMAN, 2026)).toEqual([
        '2026-08-18 primary democratic',
        '2026-08-18 primary republican',
      ]);
      for (const party of ['democratic', 'republican']) {
        expect(tracks(COMMITTEEMAN, primary('2026-08-18', party)), party).toEqual([
          ['party_primary', '2026-05-14', '2026-05-29'],
        ]);
      }
    });
  });

  it('retention follows the code', async () => {
    await eachZone(() => {
      // Wyo. Const. art. 5, § 4(h): the declaration of intent from six months to three months
      // before the general. Six months before 3 November 2026 is Sunday 3 May, moved to Friday
      // 1 May (22-2-110(a)); three months before is Monday 3 August.
      expect(tracks(JUSTICE, { date: '2026-11-03', kind: 'retention', party: null })).toEqual([
        ['incumbent', '2026-05-01', '2026-08-03'],
      ]);
    });
  });

  it('statewide officers in gubernatorial years', async () => {
    await eachZone(() => {
      // Wyo. Const. art. 4, § 11: four-year terms, elected in 2022, 2026 and 2030.
      expect(contestRows(TREASURER, 2024)).toEqual([]);
      expect(contestRows(TREASURER, 2026)).toEqual([
        '2026-08-18 primary democratic',
        '2026-08-18 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestRows(TREASURER, 2028)).toEqual([]);
    });
  });

  it('senate districts follow their groups', async () => {
    await eachZone(() => {
      // W.S. 28-2-117(b): the odd-numbered (A) districts in 2026, the even-numbered (B) in 2024.
      expect(contestRows(senator('A'), 2024)).toEqual([]);
      expect(contestRows(senator('A'), 2026)).toHaveLength(3);
      expect(contestRows(senator('B'), 2024)).toEqual([
        '2024-08-20 primary democratic',
        '2024-08-20 primary republican',
        '2024-11-05 general',
      ]);
      expect(contestRows(senator('B'), 2026)).toEqual([]);
    });
  });

  it('special districts elect on their date', async () => {
    await eachZone(() => {
      // 22-29-112(a) lets each district of the Special District Elections Act choose among three
      // days and gives no default: a director has no contest in any year. (A fire protection
      // district's board has no entry: the county commissioners set its size, 35-9-202(a), so its
      // units take the block's placeholder, which has no election.)
      for (const year of [2025, 2026, 2027]) {
        expect(contestRows(DIRECTOR, year), String(year)).toEqual([]);
      }
      // 18-15-105(b): senior citizen service district trustees at the general election.
      expect(contestRows(SENIOR_TRUSTEE, 2025)).toEqual([]);
      expect(contestRows(SENIOR_TRUSTEE, 2026)).toEqual(['2026-11-03 general']);
      expect(contestRows(SENIOR_TRUSTEE, 2027)).toEqual([]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = wyRules.holidays(2026).holidays;
      // W.S. 8-4-101(a): nine days fall in 2026; Independence Day is a Saturday, which 8-4-101(b)
      // does not move.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toMatch(/^W\.S\. 8-4-101/);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      // Primary filing tracks cite the Secretary of State's election calendar ("ends at 5:00 PM");
      // other filing tracks carry no closing hour where no source states one.
      let checked = 0;
      for (const fixture of WY_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          for (const out of wyRules.filingTracks({
            office: fixtureOffice('WY', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })) {
            if (out.track === 'party_primary') {
              expect(out.closesTime?.value, fixtureCase.id).toBe('17:00');
              expect(out.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 PM');
            } else {
              expect(out.closesTime, fixtureCase.id).toBeNull();
            }
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const kinds: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('WY', part, wyHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of kinds) {
            const template = wyRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'WY');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a party-primary filer, an independent filer and a nonpartisan filer', () => {
    for (const kind of ['party_primary', 'independent'] as const) {
      const plan = wyRules.runPlan('county-clerk', kind, '2026-02-01');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for county-clerk`);
      }
      assertRunPlanTemplate(plan, 'WY');
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'closes_on'],
        ['prepare_declaration', 'closes_on'],
        ['register_committee', null],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
        'W.S. 22-5-206(b)',
      );
    }
    const trustee = wyRules.runPlan('school-board', 'nonpartisan', '2026-03-01');
    if (trustee === null) {
      throw new Error('no run plan for a nonpartisan filer');
    }
    assertRunPlanTemplate(trustee, 'WY');
    expect(trustee.steps[0]?.note?.ruleCitation).toBe('W.S. 22-22-201(a)');
    expect(trustee.steps[3]?.note?.ruleCitation).toBe('W.S. 22-22-202(a)');
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml's Wyoming row (basis computed_from_statute) opens 2028-01-01,
    // and no 2027 to 2029 date has been published. The schools family's 2030 file is a statute
    // case of a sparse declaration, not a calendar fixture.
    for (const fixture of WY_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-01-01');
      expect(text, fixture.source.url).not.toMatch(/202[789]-\d\d-\d\d/);
    }
  });
});

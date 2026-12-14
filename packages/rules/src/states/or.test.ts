// Oregon's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (ORS 187.010), and the Oregon cases through the composed module. Every
// expected date is written by hand from the cited sections and the published calendars the
// fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OR_COUNTIES_STATE_TEST_CASES,
  OR_FIXTURES,
  OR_MUNICIPAL_EARLIER_FIXTURES,
  OR_SCHOOLS_DECLARED_RULES,
} from '../__fixtures__/or/index.ts';
import { COMMISSION } from '../__fixtures__/or/counties/offices.ts';
import { CIRCUIT_JUDGE_4 } from '../__fixtures__/or/courts/offices.ts';
import { CITY_COUNCIL } from '../__fixtures__/or/municipal/offices.ts';
import { PRECINCT_COMMITTEEPERSON } from '../__fixtures__/or/party/offices.ts';
import { COLLEGE_BOARD } from '../__fixtures__/or/schools/offices.ts';
import { FIRE_DIRECTOR, PUD_DIRECTOR } from '../__fixtures__/or/special-districts/offices.ts';
import { STATE_REPRESENTATIVE } from '../__fixtures__/or/statewide/offices.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { orRules } from './or.ts';
import { OR_COUNTY_RUN_PLAN_TYPES, orCountiesPart } from './or/counties.ts';
import { orCourtsPart } from './or/courts.ts';
import { orHolidays } from './or/holidays.ts';
import { orMunicipalPart } from './or/municipal.ts';
import { orPartyPart } from './or/party.ts';
import { orSchoolsPart } from './or/schools.ts';
import { orSpecialDistrictsPart } from './or/special-districts.ts';
import { orStatewidePart } from './or/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  orStatewidePart,
  orCountiesPart,
  orMunicipalPart,
  orSchoolsPart,
  orSpecialDistrictsPart,
  orCourtsPart,
  orPartyPart,
] as const;

/** ORS 260.034, operative January 1, 2026 (2024 Or. Laws ch. 9, § 23(4)). */
const INCUMBENT_STATUTE: Citation = {
  citation: 'ORS 260.034',
  sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors260.html',
  quote:
    'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  validFrom: '2026-01-01',
  validTo: null,
};

const INCUMBENT_YEARS = {
  newRegime: true,
  since: '2026-01-01',
  statute: INCUMBENT_STATUTE,
  fields: ['closesOn'],
  reason:
    'ORS 260.034 (2024 Or. Laws ch. 9, § 17b) became operative on January 1, 2026 (§ 23(4)); the 2026 calendars are its first published year.',
} as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Oregon's own.
const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_partisan.party_primary',
    trackSet: 'or_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.037(1): from the 250th day (a Thursday, September 7 to 13) to the 70th day (a Tuesday, March 6 to 12) before the third Tuesday in May; no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_partisan.independent',
    trackSet: 'or_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'ORS 249.722(1): from the 15th day after the primary (a Wednesday, May 30 to June 5) to the 70th day before the general (a Tuesday, August 24 to 30); no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_partisan.incumbent',
    trackSet: 'or_partisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 260.034: seven days before the 70th day, so the 77th day before the primary (a Tuesday, February 27 to March 5) or the general (a Tuesday, August 17 to 23); no holiday of ORS 187.010 falls on those days.',
    },
    years: INCUMBENT_YEARS,
  },
  {
    id: 'or.or_nonpartisan.nonpartisan',
    trackSet: 'or_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.037(1): from the 250th day (a Thursday, September 7 to 13) to the 70th day (a Tuesday, March 6 to 12) before the third Tuesday in May; no holiday of ORS 187.010 falls on those days.',
    },
  },
  {
    id: 'or.or_nonpartisan.incumbent',
    trackSet: 'or_nonpartisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 260.034: the 77th day before the third Tuesday in May, a Tuesday from February 27 to March 5, after a window opened on a Thursday in September; no holiday of ORS 187.010 falls on those days.',
    },
    years: INCUMBENT_YEARS,
  },
];

const COUNTY_WINDOW_REASON =
  'ORS 249.037(1) closes the window on the 70th day before the primary, the third Tuesday in May (May 15 to 21): a Tuesday from March 6 to 12. No holiday of ORS 187.010 (with its Saturday and Sunday shifts) or of the federal list falls on a Tuesday in that range.';

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_county_partisan.party_primary',
    trackSet: 'or_county_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: COUNTY_WINDOW_REASON },
  },
  {
    id: 'or.or_county_nonpartisan.nonpartisan',
    trackSet: 'or_county_nonpartisan',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: COUNTY_WINDOW_REASON },
  },
  {
    id: 'or.or_county_partisan.independent',
    trackSet: 'or_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.722(1) opens the certificate of nomination on the 15th day after the primary (a Wednesday from May 30 to June 5) and closes it on the 70th day before the general election (a Tuesday from August 24 to 30). No holiday of ORS 187.010 falls on those weekdays in those ranges: Memorial Day and Labor Day are Mondays, and Juneteenth is June 19.',
    },
  },
  {
    id: 'or.or_county_partisan.incumbent',
    trackSet: 'or_county_partisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 puts the incumbent seven days before the other candidates: the 77th day before the primary, a Tuesday from February 27 to March 5, and the 77th day before the general election, a Tuesday from August 17 to 23. No holiday of ORS 187.010 falls on a Tuesday in those ranges.',
    },
    years: INCUMBENT_YEARS,
  },
  {
    id: 'or.or_county_nonpartisan.incumbent',
    trackSet: 'or_county_nonpartisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 puts the nonpartisan incumbent seven days before the other candidates: the 77th day before the primary, a Tuesday from February 27 to March 5. No holiday of ORS 187.010 falls on a Tuesday in that range.',
    },
    years: INCUMBENT_YEARS,
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_muni_nonpartisan.nonpartisan',
    trackSet: 'or_muni_nonpartisan',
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
    trackSet: 'or_muni_nonpartisan',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'HB 4024 (2024) section 17b closes an elected incumbent seven days before the 70th day, a Tuesday from August 17 to 23; the opening is that of the nonpartisan rule; no holiday can take either',
    },
    years: INCUMBENT_YEARS,
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_district_nonpartisan.nonpartisan',
    trackSet: 'or_district_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The regular district election is the third Tuesday in May (May 15 to 21), and the 61st day before it is a Thursday from March 15 to 21. No holiday of ORS 187.010 or of the federal list falls in March',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_court_judicial.nonpartisan',
    trackSet: 'or_court_judicial',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 249.037(1) closes the period on the 70th day before the primary, the third Tuesday in May (15 to 21 May): a Tuesday from 6 to 12 March. ORS 246.021(1) moves a due day only off a Saturday, a Sunday or a holiday, and no holiday of ORS 187.010 falls on such a Tuesday.',
    },
  },
  {
    id: 'or.or_court_judicial.incumbent',
    trackSet: 'or_court_judicial',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 closes the incumbent’s filing on the 77th day before the primary, a Tuesday from 27 February to 5 March. No holiday of ORS 187.010 falls on those days, so ORS 246.021(1) never moves them.',
    },
    years: INCUMBENT_YEARS,
  },
];

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'or.or_party_precinct_committee.party_primary',
    trackSet: 'or_party_precinct_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 249.037(3) closes the window on the 70th day before the primary, the third Tuesday in May (15 to 21 May, ORS 254.056(2)): a Tuesday from 6 to 12 March. ORS 187.010 names no holiday in March, so ORS 246.021(1) never moves it',
    },
  },
  {
    id: 'or.or_party_precinct_committee.write_in',
    trackSet: 'or_party_precinct_committee',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 248.019(1) closes the declaration of write-in candidacy at 8 p.m. on the primary, the third Tuesday in May (15 to 21 May). ORS 187.010 puts Memorial Day on the last Monday in May and moves no holiday onto a Tuesday, so the date never moves',
    },
  },
];

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...OR_SCHOOLS_DECLARED_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
  ...PARTY_RULES,
];

/** The statewide offices nominated at a major party's primary (ORS 254.056(2)) or as independents. */
const STATEWIDE_PARTISAN_TYPES: readonly string[] = [
  'governor',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

const SUITE: StateSuiteInput = {
  state: 'OR',
  rules: orRules,
  fixtures: OR_FIXTURES,
  declaredRules,
  // The Secretary of State's hosts (its site and its records), the Legislature, and the county and
  // city clerks whose published copies of the Secretary of State's manuals the families cite.
  officialHosts: [
    'oregon.gov',
    'sos.state.or.us',
    'oregonlegislature.gov',
    'multco.us',
    'columbiacountyor.gov',
    'clackamas.us',
    'staytonoregon.gov',
  ],
  partisanOfficeTypes: [
    ...new Set([
      ...STATEWIDE_PARTISAN_TYPES,
      ...OR_COUNTY_RUN_PLAN_TYPES.filter((t) => t === 'county-commission'),
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

// The statewide family's fixture office names only the keys its part reads; the rest as a state
// representative's ref carries them (two-year terms, Or. Const. art. IV, § 4).
const representative: OfficeRef = {
  state: 'OR',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
  ...STATE_REPRESENTATIVE,
};
const commission = fixtureOffice('OR', COMMISSION, 'county commission');
const council = fixtureOffice('OR', CITY_COUNCIL, 'city council');
const college = fixtureOffice('OR', COLLEGE_BOARD, 'college board');
const fire = fixtureOffice('OR', FIRE_DIRECTOR, 'fire district');
const pud = fixtureOffice('OR', PUD_DIRECTOR, 'peoples utility district');
const judge = fixtureOffice('OR', CIRCUIT_JUDGE_4, 'circuit judge');
const committeeperson = fixtureOffice('OR', PRECINCT_COMMITTEEPERSON, 'precinct committeeperson');

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = orRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contestRows(office: OfficeRef, year: number) {
  return orRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('OR', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        tracks: orRules.filingTracks({ office, contest: fixtureCase.contest }),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('OR', contest.office, contest.id);
      for (const found of orRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          tracks: orRules.filingTracks({
            office,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

function steps(officeTypeId: string, track: TrackKind | null, on: string) {
  const plan = orRules.runPlan(officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`no run plan for ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, 'OR');
  return plan.steps.map((s) => [s.id, s.anchor]);
}

/** The generic steps and anchors (03b section 4.14), with no committee step. */
const GENERIC = [
  ['check_eligibility', null],
  ['choose_ballot_line', null],
  ['collect_signatures', 'petition_due'],
  ['prepare_declaration', 'closes_on'],
  ['pay_filing_fee', 'closes_on'],
  ['file_paperwork', 'closes_on'],
  ['confirm_on_ballot', null],
];

describe('Oregon composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(orRules.state).toBe('OR');
    expect(orRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(orRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(orRules.holidays(2026)).toEqual(orHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 8, counties 7, municipal 4 (2020 to 2026), schools 3, special districts 4,
      // courts 6, party 3.
      expect(OR_FIXTURES).toHaveLength(35);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date moved over an Oregon holiday.
      expect(OR_COUNTIES_STATE_TEST_CASES).toEqual([]);
      // The 2020 city calendar, whose roll walk reads the 2019 and 2020 lists, runs the never-roll
      // walk here on Oregon's own list (ORS 187.010, served from 2016).
      expect(
        OR_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toContain('2020-11-03');
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // 2021: Christmas on a Saturday is kept on Friday, December 24 (ORS 187.010(2)); Juneteenth
      // is a holiday from 2022.
      const dates2021 = orHolidays(2021).holidays.map((h) => h.date);
      expect(dates2021).toContain('2021-12-24');
      expect(orHolidays(2021).holidays.map((h) => h.name)).not.toContain('Juneteenth');
      expect(orHolidays(2022).holidays.map((h) => h.date)).toContain('2022-06-20');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(40);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const { id, tracks } of everyTrack()) {
        for (const track of tracks) {
          if (track.closesTime === null) {
            continue;
          }
          // ORS 246.021(1) "not later than 5 p.m." or ORS 248.019(1) "no later than 8 p.m.".
          const quote = track.closesTime.citation.quote;
          const hour = quote.includes('8 p.m.') ? '20:00' : '17:00';
          expect(quote, id).toMatch(/[58] p\.m\./);
          expect(track.closesTime.value, id).toBe(hour);
        }
      }
    });
  });

  it('holidays carry citations', () => {
    for (const holiday of orHolidays(2026).holidays) {
      expect(holiday.citation.citation, holiday.name).not.toBe('');
      expect(holiday.citation.quote, holiday.name).not.toBe('');
    }
  });

  it('the 2026 primary window', async () => {
    await eachZone(() => {
      // The 2026 State Candidate Manual: September 11, 2025 to March 10, 2026 (the 250th and 70th
      // days before May 19, ORS 249.037(1)), 5 p.m. (ORS 246.021(1)); elected incumbents by
      // March 3 (ORS 260.034).
      const declaration = only(
        representative,
        primary('2026-05-19', 'republican'),
        'party_primary',
      );
      expect([
        declaration.opensOn?.value,
        declaration.closesOn.value,
        declaration.closesTime?.value,
      ]).toEqual(['2025-09-11', '2026-03-10', '17:00']);
      const incumbent = only(representative, primary('2026-05-19', 'republican'), 'incumbent');
      expect(incumbent.closesOn.value).toBe('2026-03-03');
      // The certificate of nomination: June 3 to August 25, 2026 (ORS 249.722(1)).
      const independent = only(representative, general('2026-11-03'), 'independent');
      expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
        '2026-06-03',
        '2026-08-25',
      ]);
      // A county commissioner files in the same window (the 2026 calendar).
      expect(
        only(commission, primary('2026-05-19', 'democratic'), 'party_primary').closesOn.value,
      ).toBe('2026-03-10');
    });
  });

  it('district elections are in May of odd years', async () => {
    await eachZone(() => {
      // ORS 255.335(1): the third Tuesday in May of each odd-numbered year.
      expect(contestRows(fire, 2025)).toEqual([['2025-05-20', 'general', null, false]]);
      expect(contestRows(fire, 2026)).toEqual([]);
      expect(contestRows(college, 2027)).toEqual([['2027-05-18', 'general', null, false]]);
      expect(contestRows(college, 2026)).toEqual([]);
      // People's utility district directors at the even-year general (ORS 261.410(1)).
      expect(contestRows(pud, 2026)).toEqual([['2026-11-03', 'general', null, false]]);
    });
  });

  it('a district candidate files in the district window', async () => {
    await eachZone(() => {
      // The 2024 manual's 2025 local calendar: February 8 to March 20, 2025 (ORS 255.235(2)(a)).
      const track = only(fire, general('2025-05-20'), 'nonpartisan');
      expect([track.opensOn?.value, track.closesOn.value]).toEqual(['2025-02-08', '2025-03-20']);
      // No primary window reaches a district office.
      expect(orRules.filingTracks({ office: fire, contest: primary('2026-05-19', null) })).toEqual(
        [],
      );
    });
  });

  it('a majority at the primary can elect a judge', async () => {
    await eachZone(() => {
      // ORS 249.088(1)(b): a majority at the nominating election elects; the general follows only
      // when no candidate has one.
      expect(contestRows(judge, 2026)).toEqual([
        ['2026-05-19', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('precinct committee persons have a primary per party', async () => {
    await eachZone(() => {
      expect(contestRows(committeeperson, 2026)).toEqual([
        ['2026-05-19', 'primary', 'democratic', true],
        ['2026-05-19', 'primary', 'republican', true],
      ]);
      expect(contestRows(committeeperson, 2027)).toEqual([]);
    });
  });

  it('pension trustees have no contest', () => {
    // The Public Employees Retirement Board is appointed (ORS 238.630(1)): no pension schedule.
    expect(orRules.schedules.some((id) => id.includes('pension'))).toBe(false);
  });

  it('cities elect at the even-year general', async () => {
    await eachZone(() => {
      expect(contestRows(council, 2026)).toEqual([['2026-11-03', 'general', null, false]]);
      expect(contestRows(council, 2027)).toEqual([]);
    });
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('OR', part, orHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-03-01', '2024-01-15', '2025-02-10', '2026-01-15', '2026-12-07']) {
            for (const kind of tracks) {
              const template = orRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'OR');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(60);
    });
  });

  it('run plan for a party-primary filer', () => {
    // ORS 260.039(6): the statement of organization is due by the candidate's filing deadline.
    expect(steps('state-house', 'party_primary', '2026-01-15')).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('run plan for an independent filer', () => {
    expect(steps('state-house', 'independent', '2026-01-15')).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('run plan for a nonpartisan filer', () => {
    expect(steps('trial-judge', 'nonpartisan', '2026-01-15')).toEqual(GENERIC);
  });

  it('run plan for a district filer', () => {
    expect(steps('fire-district-board', 'nonpartisan', '2025-02-10')).toEqual(GENERIC);
  });

  it('run plan for a precinct committee person', () => {
    expect(steps('party-precinct-committee', 'party_primary', '2026-01-15')).toEqual(GENERIC);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: Oregon's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-09-09');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

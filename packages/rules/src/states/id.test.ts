// Idaho's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (Idaho Code §§ 73-108 to 73-110), and the Idaho cases through the
// composed module. Every expected date is written by hand from the cited sections and the published
// calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ID_COUNTIES_STATE_TEST_CASES,
  ID_FIXTURES,
  ID_MUNICIPAL_EARLIER_FIXTURES,
  ID_SCHOOLS_DECLARED_RULES,
} from '../__fixtures__/id/index.ts';
import { COMMISSION } from '../__fixtures__/id/counties/offices.ts';
import { CITY_COUNCIL } from '../__fixtures__/id/municipal/offices.ts';
import { PRECINCT_COMMITTEEMAN } from '../__fixtures__/id/party/offices.ts';
import { TRUSTEE } from '../__fixtures__/id/schools/offices.ts';
import { SUPREME_COURT_JUSTICE } from '../__fixtures__/id/courts/offices.ts';
import { STATE_REPRESENTATIVE } from '../__fixtures__/id/statewide/offices.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { idRules } from './id.ts';
import { ID_COUNTY_RUN_PLAN_TYPES, idCountiesPart } from './id/counties.ts';
import { idCourtsPart } from './id/courts.ts';
import { idHolidays } from './id/holidays.ts';
import { CH_113_FROM, WRITE_IN_2025, idMunicipalPart } from './id/municipal.ts';
import { idPartyPart } from './id/party.ts';
import { idSchoolsPart } from './id/schools.ts';
import { idSpecialDistrictsPart } from './id/special-districts.ts';
import { idStatewidePart } from './id/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  idStatewidePart,
  idCountiesPart,
  idMunicipalPart,
  idSchoolsPart,
  idSpecialDistrictsPart,
  idCourtsPart,
  idPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Idaho's own.
const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_partisan.party_primary',
    trackSet: 'id_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-704: the tenth Friday before the third Tuesday in May (March 9 to 15) until Ch. 113, L. 2025, the twelfth Friday (February 23 to March 1) since; 73-108 names no holiday on those days.',
    },
  },
  {
    id: 'id.id_partisan.independent',
    trackSet: 'id_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-708(2): the declaration is filed during the 34-704 window, which closes on a Friday from March 9 to 15 (to 2024) or February 23 to March 1 (from 2026); no holiday of 73-108 falls there.',
    },
  },
  {
    id: 'id.id_partisan.write_in',
    trackSet: 'id_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-702A(2) since Ch. 113, L. 2025: the eleventh Friday before the third Tuesday in May, March 2 to 8, for the primary and the general alike; no holiday of 73-108 falls in March.',
    },
    years: {
      newRegime: true,
      since: '2025-07-01',
      statute: {
        citation: 'Idaho Code § 34-702A(2)',
        sourceUrl: 'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH7/SECT34-702A/',
        quote:
          '(2) The declaration of intent for write-in candidates for federal, state, or legislative district offices shall be filed with the secretary of state no later than 5:00 p.m. on the eleventh Friday before the primary election.',
        validFrom: '2025-07-01',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'Ch. 113, L. 2025 set the write-in deadline of 34-702A(2) from July 1, 2025; its first contests are the 2026 primary and general, fixtured from the 2026 calendar.',
    },
  },
];

const COUNTIES_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_county_partisan.party_primary',
    trackSet: 'id_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 34-704 opens the declaration on the twelfth Monday and closes it on the tenth Friday before the primary, the third Tuesday in May (May 15 to 21): a Monday from February 26 to March 4 and a Friday from March 9 to 15. No holiday of Idaho Code 73-108 or of the federal list falls on those weekdays in those ranges (Washington’s Birthday is February 15 to 21).',
    },
  },
  {
    id: 'id.id_county_partisan.independent',
    trackSet: 'id_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Idaho Code 34-708(2) puts the independent declaration and its petition in the period of 34-704: a Monday from February 26 to March 4 and a Friday from March 9 to 15 before the May primary. No holiday of Idaho Code 73-108 or of the federal list falls on those weekdays in those ranges.',
    },
  },
  {
    id: 'id.id_county_partisan.write_in',
    trackSet: 'id_county_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-702A fixes the declaration of intent on a Friday: the eighth (March 23 to 29) and, from 2023 Idaho Sess. Laws ch. 249, the ninth (March 16 to 22) Friday before the primary, and the eighth (September 10 to 16) or ninth (September 3 to 9) Friday before the general. No holiday of Idaho Code 73-108 or of the federal list falls on a Friday in those ranges.',
    },
  },
];

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_muni_nonpartisan.nonpartisan',
    trackSet: 'id_muni_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 50-410(1) (to 30 June 2025) and 34-1404 (from 1 July 2025) fix the window on a Monday in late August and a Friday from August 27 to September 9, days no holiday of the state list can take',
    },
  },
  {
    id: 'id.id_muni_nonpartisan.write_in',
    trackSet: 'id_muni_nonpartisan',
    track: 'write_in',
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

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_district_nonpartisan.nonpartisan',
    trackSet: 'id_district_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Elections are on Tuesdays: May 15 to 21 and November 2 to 8. Before chapter 113 of 2025 petitions closed on the ninth Friday (March 16 to 22, September 2 to 8); since, filing opens on the twelfth Monday (February 26 to March 5, August 16 to 22) and closes on the tenth Friday (March 9 to 15, August 26 to September 1). Presidents Day is a Monday from February 15 to 21 and Labor Day a Monday from September 1 to 7, so no holiday of 73-108 or of the federal list falls on those days',
    },
  },
  {
    id: 'id.id_district_nonpartisan.write_in',
    trackSet: 'id_district_nonpartisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in declaration closes on a Friday: the eighth before chapter 113 of 2025 (March 23 to 29, September 9 to 15), the ninth since (March 16 to 22, September 2 to 8). No holiday of 73-108 or of the federal list is a Friday in those ranges',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_court_judicial.nonpartisan',
    trackSet: 'id_court_judicial',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-704 closes the judicial filing period on a Friday before the May primary (the third Tuesday, 15 to 21 May): before 2025 Idaho Sess. Laws ch. 113 the tenth Friday (9 to 15 March), from it the twelfth Friday (24 February to 2 March). No Idaho holiday of 73-108 falls on those Fridays: Washington’s Birthday is a Monday and no other listed day reaches them. The first day (a Monday) is not a last day under 73-109, so no section moves it.',
    },
  },
  {
    id: 'id.id_court_magistrate.incumbent',
    trackSet: 'id_court_magistrate',
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 1-2220 counts from the November general (the Tuesday from 2 to 8 November): before 2025 Idaho Sess. Laws ch. 113 the last day was 90 days before it (a Wednesday, 4 to 10 August); from it 34-1404(4) opens on the twelfth Monday (16 to 22 August) and closes on the tenth Friday (27 August to 2 September). No Idaho holiday of 73-108 falls on those days: Labor Day is the first Monday of September.',
    },
  },
];

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_party_precinct_committee.party_primary',
    trackSet: 'id_party_precinct_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 34-704(3) opens the window on the twelfth Monday and closes it on the tenth Friday before the primary, the third Tuesday in May (15 to 21 May, 34-601(1)): 78 days before it, a Monday from 26 February to 4 March, and 67 days before it, a Friday from 9 to 15 March. No holiday of Idaho Code 73-108 (the third Monday in February is 15 to 21 February; none falls in March, and none on a Saturday from 10 to 16 March moves to that Friday) and none of the federal list falls on those days, so neither date ever moves',
    },
  },
];

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...COUNTIES_RULES,
  ...MUNICIPAL_RULES,
  ...ID_SCHOOLS_DECLARED_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
  ...PARTY_RULES,
];

/** The statewide offices, all nominated at a party's primary (34-704) or won as independents. */
const STATEWIDE_PARTISAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

const SUITE: StateSuiteInput = {
  state: 'ID',
  rules: idRules,
  fixtures: ID_FIXTURES,
  declaredRules,
  // The Secretary of State's hosts, the Legislature, and the county clerks whose published copies
  // and notices the families cite.
  officialHosts: [
    'sos.idaho.gov',
    'voteidaho.gov',
    'archive.voteidaho.gov',
    'idaho.gov',
    'legislature.idaho.gov',
    'twinfallscounty.org',
    'binghamid.gov',
    'owyheecounty.net',
    'canyoncounty.id.gov',
  ],
  partisanOfficeTypes: [
    ...new Set([...STATEWIDE_PARTISAN_TYPES, ...ID_COUNTY_RUN_PLAN_TYPES, 'state-education-board']),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

// The statewide family's fixture office names only the keys its part reads; the rest as a state
// representative's ref carries them (two-year terms, art. III, § 3).
const representative: OfficeRef = {
  state: 'ID',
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
const justice = fixtureOffice('ID', SUPREME_COURT_JUSTICE, 'supreme court');
const council = fixtureOffice('ID', CITY_COUNCIL, 'city council');
const trustee = fixtureOffice('ID', TRUSTEE, 'school trustee');
const committeeman = fixtureOffice('ID', PRECINCT_COMMITTEEMAN, 'precinct committeeman');
const commission = fixtureOffice('ID', COMMISSION, 'county commission');

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = idRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contestRows(office: OfficeRef, year: number) {
  return idRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party]);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('ID', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: idRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('ID', contest.office, contest.id);
      for (const found of idRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: idRules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('Idaho composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(idRules.state).toBe('ID');
    expect(idRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(idRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(idRules.holidays(2026)).toEqual(idHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 6, municipal 5 (2019 to 2027), schools 5, special districts 3,
      // courts 3, party 3.
      expect(ID_FIXTURES).toHaveLength(31);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date moved over an Idaho holiday.
      expect(ID_COUNTIES_STATE_TEST_CASES).toEqual([]);
      // The 2019 and 2021 city calendars, whose roll walks read the 2018 and 2020 lists, run the
      // never-roll walk here on Idaho's own list (73-108, unchanged since 2002).
      expect(
        ID_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toEqual(['2019-11-05', '2021-11-02']);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // Christmas 2021 was a Saturday: the preceding Friday; New Year's Day 2022 too: Friday
      // 31 December 2021 (73-108).
      expect(idHolidays(2021).holidays.map((h) => h.date)).toEqual([
        '2021-01-01',
        '2021-01-18',
        '2021-02-15',
        '2021-05-31',
        '2021-07-05',
        '2021-09-06',
        '2021-10-11',
        '2021-11-11',
        '2021-11-25',
        '2021-12-24',
        '2021-12-31',
      ]);
      // 2018: Veterans Day on a Sunday is kept on Monday 12 November.
      expect(idHolidays(2018).holidays.map((h) => h.date)).toContain('2018-11-12');
      expect(() => idHolidays(2017)).toThrow(RangeError);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(40);
    });
  });

  it('the 2026 declaration window', async () => {
    await eachZone(() => {
      // The 2026 calendar: a state representative declares from February 23 to 5:00 p.m. on
      // February 27, 2026 (34-704).
      const track = only(representative, primary('2026-05-19', 'republican'), 'party_primary');
      expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
        '2026-02-23',
        '2026-02-27',
        '17:00',
      ]);
    });
  });

  it('judges run nonpartisan at the primary', async () => {
    await eachZone(() => {
      const rows = contestRows(justice, 2026);
      expect(rows[0]).toEqual(['2026-05-19', 'primary', null]);
      const kinds = idRules
        .filingTracks({ office: justice, contest: primary('2026-05-19', null) })
        .map((t) => t.track);
      expect(kinds).toContain('nonpartisan');
      expect(kinds).not.toContain('party_primary');
    });
  });

  it('cities and trustees elect in odd Novembers', async () => {
    await eachZone(() => {
      expect(contestRows(council, 2025)).toEqual([['2025-11-04', 'general', null]]);
      expect(contestRows(trustee, 2025)).toEqual([['2025-11-04', 'general', null]]);
      expect(contestRows(council, 2026)).toEqual([]);
      expect(contestRows(trustee, 2026)).toEqual([]);
    });
  });

  it('commissioners are elected at each general election', async () => {
    await eachZone(() => {
      // 31-703's rotation: one seat every second year and two staggered four-year seats, so the
      // board has contests at every even-year general election.
      for (const year of [2024, 2026, 2028]) {
        expect(
          idRules.contests({ office: commission, year }).some((c) => c.kind === 'general'),
          String(year),
        ).toBe(true);
      }
      expect(idRules.contests({ office: commission, year: 2025 })).toEqual([]);
    });
  });

  it('precinct committees at the primary', async () => {
    await eachZone(() => {
      const rows = contestRows(committeeman, 2026);
      expect(rows.map((r) => r[0])).toEqual(rows.map(() => '2026-05-19'));
      expect(rows.every((r) => r[1] === 'primary')).toBe(true);
      expect(rows.length).toBeGreaterThan(0);
      expect(
        idRules
          .filingTracks({ office: committeeman, contest: primary('2026-05-19', 'democratic') })
          .map((t) => t.track),
      ).toContain('party_primary');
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
        const alone = partRulesForTest('ID', part, idHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-03-01', '2024-01-15', '2025-08-01', '2026-01-15', '2026-12-07']) {
            for (const kind of tracks) {
              const template = idRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'ID');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = idRules.runPlan('state-house', 'party_primary', '2026-02-01');
    if (plan === null) {
      throw new Error('no party run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'ID');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'Idaho Code § 67-6603(a)',
    );
  });

  it('run plan for a school trustee', () => {
    const plan = idRules.runPlan('school-board', 'nonpartisan', '2025-08-01');
    if (plan === null) {
      throw new Error('no nonpartisan run plan for school-board');
    }
    assertRunPlanTemplate(plan, 'ID');
    expect(plan.steps.map((s) => s.id)).toContain('collect_signatures');
    expect(plan.steps.map((s) => s.id)).toContain('file_paperwork');
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: Idaho's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-02-21');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

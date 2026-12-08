// Massachusetts's composed module (D-950, D-951): every family's fixtures through the shared
// checker with the state's own holidays (M.G.L. c. 4, §§ 7 and 9), and the Massachusetts cases
// through the composed module. Every expected date is written by hand from the cited sections and
// the published calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
  MA_COUNTIES_STATUTE_CASES,
  MA_FIXTURES,
  MA_PARTY_FIXTURES,
  MA_PARTY_STATE_TEST_CASES,
  MA_STATEWIDE_FIXTURES,
} from '../__fixtures__/ma/index.ts';
import { NORFOLK_COMMISSIONER, NORFOLK_OFFICES } from '../__fixtures__/ma/counties/offices.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from '../__fixtures__/ma/party/offices.ts';
import {
  checkMatchesCalendar,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { maRules } from './ma.ts';
import { maCountiesPart } from './ma/counties.ts';
import { maCourtsPart } from './ma/courts.ts';
import { maHolidays } from './ma/holidays.ts';
import { MA_MUNI_TOWN_ANNUAL, MA_MUNI_TOWN_NOMINATION, maMunicipalPart } from './ma/municipal.ts';
import { maPartyPart } from './ma/party.ts';
import { maSchoolsPart } from './ma/schools.ts';
import { maSpecialDistrictsPart } from './ma/special-districts.ts';
import { MA_PARTISAN, MA_STATE_ELECTION, maStatewidePart } from './ma/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  maStatewidePart,
  maCountiesPart,
  maMunicipalPart,
  maSchoolsPart,
  maSpecialDistrictsPart,
  maCourtsPart,
  maPartyPart,
] as const;

// The party family's declaration, its reason as the family test writes it; the family test runs it
// on the federal list as Massachusetts observes the shared days, and this test on the state's own.
const PARTY_DECLARATION: RuleDeclaration = {
  id: 'ma.ma_party_ward_town_committee.party_primary',
  trackSet: 'ma_party_ward_town_committee',
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['petitionDue', 'closesOn'],
    reason:
      'The papers are filed by the third Tuesday in November of the year before the primary, a Tuesday from 15 to 21 November, and are due at the registrars eleven days before it, a Friday from 4 to 10 November; no legal holiday falls on those days (Veterans Day is 11 November, Thanksgiving 22 to 28 November), so neither date ever moves.',
  },
};

/** The union of the families' declarations: the counties' two and the party's one. */
const declaredRules: readonly RuleDeclaration[] = [
  ...MA_COUNTIES_DECLARED_RULES,
  PARTY_DECLARATION,
];

/** The statewide office types: nominated at a party's primary, with no published fixture yet. */
const STATEWIDE_PARTISAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
];

const SUITE: StateSuiteInput = {
  state: 'MA',
  rules: maRules,
  // The counties family's 2024 statute cases (D-969) run beside the published fixtures, as the
  // family runs them.
  fixtures: [...MA_FIXTURES, ...MA_COUNTIES_STATUTE_CASES],
  declaredRules,
  // The Secretary of the Commonwealth, the Legislature's General Laws, and the Secretary's ward
  // and town committee calendars as the Office of Campaign and Political Finance and three town
  // clerks publish them.
  officialHosts: [
    'sec.state.ma.us',
    'malegislature.gov',
    'www.eastlongmeadowma.gov',
    'ocpf2.blob.core.windows.net',
    'townofcharlton.net',
    'www.uxbridge-ma.gov',
  ],
  // The county offices nominated at a party's primary (c. 53, s. 2). The statewide family's types
  // wait on the Secretary's published guides for their fixtures; the test below names them.
  partisanOfficeTypes: [...new Set(NORFOLK_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const commissioner = fixtureOffice('MA', NORFOLK_COMMISSIONER, 'county commissioner');
const member = fixtureOffice('MA', WARD_TOWN_COMMITTEE_MEMBER, 'ward town committee');

function stateOffice(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'MA',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: MA_STATE_ELECTION,
    trackSet: MA_PARTISAN,
    staggerGroup: null,
    termYears: officeTypeId === 'state-house' || officeTypeId === 'state-senate' ? 2 : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = stateOffice('state-house');
const townClerk: OfficeRef = {
  state: 'MA',
  templateKey: 'town-clerk',
  officeTypeId: 'township-officer',
  jurisdictionKind: 'township',
  countyGeoid: '25027',
  partisan: null,
  schedule: MA_MUNI_TOWN_ANNUAL,
  trackSet: MA_MUNI_TOWN_NOMINATION,
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: 10000,
  derivedCycle: null,
};

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = maRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** The dates one case of a fixture publishes for its track. */
function published(caseId: string, kind: TrackKind) {
  for (const fixture of MA_FIXTURES) {
    const found = fixture.cases.find((c) => c.id === caseId);
    const track = found?.expect.find((t) => t.track === kind);
    if (track !== undefined) {
      return { petitionDue: track.petitionDue ?? null, closesOn: track.closesOn };
    }
  }
  throw new Error(`no published ${kind} case ${caseId}`);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('MA', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: maRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('MA', contest.office, contest.id);
      for (const found of maRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: maRules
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

describe('Massachusetts composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(maRules.state).toBe('MA');
    expect(maRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(maRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(maRules.holidays(2026)).toEqual(maHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // 4 counties (the 2022 and 2026 guides) and 4 party (2016, 2020 and 2024 presidential
      // primaries, the 2026 town calendar); the statewide, municipal, schools, special-district and
      // courts families have none.
      expect(MA_FIXTURES).toHaveLength(8);
      expect(MA_FIXTURES.slice(0, 4)).toEqual(MA_COUNTIES_FIXTURES);
      expect(MA_FIXTURES.slice(4)).toEqual(MA_PARTY_FIXTURES);
      expect(MA_STATEWIDE_FIXTURES).toEqual([]);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date moved over a Massachusetts holiday
      // the federal list lacks.
      expect(MA_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(MA_PARTY_STATE_TEST_CASES).toEqual([]);
      // The party family's never-roll declaration, rerun on the state's own list: the registrars'
      // Friday (4 to 10 November) and the Secretary's Tuesday (15 to 21 November) meet neither
      // Veterans Day (11 November, or the Monday after) nor Thanksgiving. The 2023 calendar keeps
      // the registrars' day on Friday, 10 November 2023, the day before Veterans Day.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      const in2024 = only(member, primary('2024-03-05', 'democratic'), 'party_primary');
      expect([in2024.petitionDue?.value, in2024.closesOn.value]).toEqual([
        '2023-11-10',
        '2023-11-21',
      ]);
      expect(maRules.holidays(2023).holidays.map((h) => h.date)).toContain('2023-11-11');
    });
  });

  it('the statewide offices wait on their published calendars', async () => {
    await eachZone(() => {
      // With the statewide types named, the checker reports each as having no party-primary and no
      // independent case: the Secretary's guides for them are not fixtured yet.
      const problems = checkPartyAndIndependent({
        ...SUITE,
        partisanOfficeTypes: [...SUITE.partisanOfficeTypes, ...STATEWIDE_PARTISAN_TYPES],
      });
      const named = new Set(problems.map((p) => p.where));
      for (const type of STATEWIDE_PARTISAN_TYPES) {
        expect(
          [...named].some((where) => where.includes(type)),
          type,
        ).toBe(true);
      }
      for (const type of SUITE.partisanOfficeTypes) {
        expect(
          [...named].some((where) => where === type || where.endsWith(`.${type}`)),
          type,
        ).toBe(false);
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(20);
    });
  });

  it('two deadlines for nomination papers', async () => {
    await eachZone(() => {
      // The 2026 guide's deadlines for district and county candidates (State Representative among
      // them): the local registrars by 5 p.m. on April 28, 2026, and the Secretary by May 26, 2026.
      const guide = published('ma-2026-primary-county-commission', 'party_primary');
      expect(guide).toEqual({ petitionDue: '2026-04-28', closesOn: '2026-05-26' });
      const house = only(HOUSE, primary('2026-09-01', 'democratic'), 'party_primary');
      expect({ petitionDue: house.petitionDue?.value, closesOn: house.closesOn.value }).toEqual(
        guide,
      );
      expect(house.petitionDue?.citation.citation).toBe('M.G.L. c. 53, § 7');
      expect(house.closesOn.citation.citation).toBe('M.G.L. c. 53, § 48');
      const county = only(commissioner, primary('2026-09-01', 'republican'), 'party_primary');
      expect({ petitionDue: county.petitionDue?.value, closesOn: county.closesOn.value }).toEqual(
        guide,
      );
    });
  });

  it('unenrolled candidates file later', async () => {
    await eachZone(() => {
      // A district office's unenrolled candidate files on the same two days (the 2026 guide); a
      // statewide office's by the last Tuesday in August (c. 53, s. 10), August 25, 2026, and the
      // registrars 28 days earlier, July 28 (s. 7).
      const guide = published('ma-2026-general-county-commission', 'independent');
      const house = only(HOUSE, general('2026-11-03'), 'independent');
      expect({ petitionDue: house.petitionDue?.value, closesOn: house.closesOn.value }).toEqual(
        guide,
      );
      expect(house.closesOn.citation.citation).toBe('M.G.L. c. 53, § 10');
      const governor = only(stateOffice('governor'), general('2026-11-03'), 'independent');
      expect([governor.petitionDue?.value, governor.closesOn.value]).toEqual([
        '2026-07-28',
        '2026-08-25',
      ]);
    });
  });

  it('party committees at the presidential primary', async () => {
    await eachZone(() => {
      // The 2024 calendar: the presidential primary on March 5, 2024; none in 2026.
      const in2024 = maRules.contests({ office: member, year: 2024 });
      expect(in2024.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2024-03-05', 'primary', null],
      ]);
      expect(maRules.contests({ office: member, year: 2026 })).toEqual([]);
      expect(
        maRules
          .filingTracks({ office: member, contest: primary('2024-03-05', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('town annual elections are left to the town', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2030; year += 1) {
        expect(maRules.contests({ office: townClerk, year })).toEqual([]);
      }
    });
  });

  it('Suffolk holidays are not state holidays', async () => {
    await eachZone(() => {
      const holidays = maRules.holidays(2026).holidays;
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-20',
        '2026-05-25',
        '2026-06-19',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-12-25',
      ]);
      // Evacuation Day (17 March) and Bunker Hill Day (17 June) are Suffolk County's only.
      expect(holidays.map((h) => h.date)).not.toContain('2026-03-17');
      expect(holidays.map((h) => h.date)).not.toContain('2026-06-17');
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('sheriff pay by county', async () => {
    await eachZone(() => {
      // M.G.L. c. 37, s. 17, as the counties family reads it: Dukes County's sheriff, 2026.
      const sheriff: OfficeRef = {
        ...commissioner,
        officeTypeId: 'sheriff',
        templateKey: 'sheriff',
        countyGeoid: '25007',
      };
      expect(maRules.countyPay({ office: sheriff, year: 2026 })?.value).toEqual({
        amountCents: 15_052_700,
        period: 'year',
      });
      expect(maRules.countyPay({ office: commissioner, year: 2026 })).toBeNull();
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
        const alone = partRulesForTest('MA', part, maHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2016-01-15', '2022-03-01', '2024-01-15', '2026-01-15', '2026-12-07']) {
            for (const kind of tracks) {
              const template = maRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'MA');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(30);
    });
  });

  it('run plan for a party nominee', () => {
    const plan = maRules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no party run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'MA');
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
      'M.G.L. c. 55, § 5',
    );
  });

  it('run plan for an unenrolled candidate', () => {
    const plan = maRules.runPlan('state-house', 'independent', '2026-03-01');
    if (plan === null) {
      throw new Error('no independent run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'MA');
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
    expect(plan.notarizationCents).toBeNull();
  });

  it('run plan for a ward or town committee member', () => {
    const plan = maRules.runPlan('party-precinct-committee', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no party run plan for party-precinct-committee');
    }
    assertRunPlanTemplate(plan, 'MA');
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
    expect(plan.steps.some((s) => s.id === 'register_committee')).toBe(false);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: data/wave-dates.yaml has no Massachusetts row, and no fixture holds a 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

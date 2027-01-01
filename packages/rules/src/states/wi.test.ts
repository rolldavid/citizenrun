// Wisconsin's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (Wis. Stat. 995.20, which 990.001(4) names), and the Wisconsin
// cases through the composed module. Every expected date is written by hand from the cited
// sections and the published notices and calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WI_COUNTIES_STATE_TEST_CASES,
  WI_FIXTURES,
  WI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/wi/index.ts';
import { BOARD_ONEIDA, CLERK_ONEIDA } from '../__fixtures__/wi/counties/offices.ts';
import { SUPREME_COURT_JUSTICE } from '../__fixtures__/wi/courts/offices.ts';
import { OFFICES } from '../__fixtures__/wi/municipal/offices.ts';
import {
  COMMITTEEMAN_COMMITTEEWOMAN,
  COUNTY_COMMITTEE_OFFICER,
} from '../__fixtures__/wi/party/offices.ts';
import { SCHOOL_BOARD, STATE_SUPERINTENDENT } from '../__fixtures__/wi/schools/offices.ts';
import { LAKE_COMMISSIONERS } from '../__fixtures__/wi/special-districts/offices.ts';
import { GOVERNOR, STATE_HOUSE } from '../__fixtures__/wi/statewide/offices.ts';
import { TUESDAY } from '../dates.ts';
import { evaluateSignatures } from '../evaluate.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type {
  NotYetRolledField,
  RuleDeclaration,
  StateSuiteInput,
} from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { wiRules } from './wi.ts';
import { WI_COUNTY_PARTISAN, WI_COUNTY_SPRING, wiCountiesPart } from './wi/counties.ts';
import { WI_COURT_SPRING_TRACKS, wiCourtsPart } from './wi/courts.ts';
import { wiHolidays } from './wi/holidays.ts';
import { WI_MUNI_PAPERS, wiMunicipalPart } from './wi/municipal.ts';
import { WI_PARTY_MEETING, wiPartyPart } from './wi/party.ts';
import { WI_SCHOOL_SPRING, wiSchoolsPart } from './wi/schools.ts';
import { wiSpecialDistrictsPart } from './wi/special-districts.ts';
import { WI_PARTISAN, WI_PENSION_BOARD, wiStatewidePart } from './wi/statewide.ts';

const PARTS = [
  wiStatewidePart,
  wiCountiesPart,
  wiMunicipalPart,
  wiSchoolsPart,
  wiSpecialDistrictsPart,
  wiCourtsPart,
  wiPartyPart,
] as const;

/** The spring papers close on the first Tuesday in January, or the next day if a holiday. */
function springPapersNotYetRolled(
  id: string,
  trackSet: string,
  fields: readonly ('closesOn' | 'petitionDue')[],
  searchedYears: readonly number[],
  reason: string,
): RuleDeclaration {
  return {
    id,
    trackSet,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: fields.map((field): NotYetRolledField => ({ field, weekday: TUESDAY })),
      direction: 'next_business_day',
      searchedYears,
      // 1 January 2030 is a Tuesday and New Year's Day (Wis. Stat. 995.20): 8.10(2)(a) moves the
      // last day to Wednesday 2 January.
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason,
    },
  };
}

/** The union of the families' declarations, in the family order, each as its family test has it. */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_partisan.party_primary',
    trackSet: WI_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'wi-2024-primary-stateHouse-papers',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'wi.wi_partisan.independent',
    trackSet: WI_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'wi-2024-general-stateHouse-independent',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  springPapersNotYetRolled(
    'wi.wi_county_spring.nonpartisan',
    WI_COUNTY_SPRING,
    ['closesOn', 'petitionDue'],
    [2022, 2023, 2024, 2026],
    'Wis. Stat. 8.10(2)(a) closes the spring papers on the first Tuesday in January, or the next day if that Tuesday is a holiday: only New Year’s Day can fall on it. It did in 2013 and 2019, whose county notices could not be retrieved (each address tried answered 404 or 403); the published 2022, 2023, 2024 and 2026 notices fall on January 4, 3, 2 and 6. 2030 is the next year January 1 is a Tuesday.',
  ),
  {
    id: 'wi.wi_county_partisan.party_primary',
    trackSet: WI_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'wi-2024-primary-county-clerk-oneida',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'wi.wi_county_partisan.independent',
    trackSet: WI_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'wi-2024-general-county-clerk-oneida',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  springPapersNotYetRolled(
    'wi.wi_muni_papers.nonpartisan',
    WI_MUNI_PAPERS,
    ['closesOn', 'petitionDue'],
    [2021, 2022, 2024, 2025, 2026, 2027],
    "The papers are due on the first Tuesday in January, or the next day if that Tuesday is a holiday (8.10(2)(a)); only New Year's Day can fall on it, and 1 January 2030 is the next such Tuesday. The 2021, 2022, 2024, 2025, 2026 and 2027 deadlines (5, 4, 2, 7, 6 and 5 January) show no move. The 2019 deadline did move, to Wednesday 2 January, but no 2019 calendar is a fixture.",
  ),
  springPapersNotYetRolled(
    'wi.wi_school_spring.nonpartisan',
    WI_SCHOOL_SPRING,
    ['closesOn', 'petitionDue'],
    [2024, 2025, 2026, 2027],
    'The last day is the first Tuesday in January (1 to 7 January), which only New Year’s Day can meet; it last did in 2019 and next does in 2030, and the 2024 to 2027 notices show the Tuesday unmoved.',
  ),
  springPapersNotYetRolled(
    'wi.wi_court_spring.nonpartisan',
    WI_COURT_SPRING_TRACKS,
    ['closesOn'],
    [2024, 2025, 2026],
    "8.10(2)(a) moves the filing deadline to the next day when the first Tuesday in January is a holiday; New Year's Day is the only holiday it can be, and no calendar of 2024, 2025 or 2026 falls on it",
  ),
];

const SUITE: StateSuiteInput = {
  state: 'WI',
  rules: wiRules,
  fixtures: WI_FIXTURES,
  declaredRules,
  // The Legislature's documents site, the Elections Commission and the county, municipal and
  // school district clerks whose published notices and copies of the Commission's calendars the
  // families' fixtures cite.
  officialHosts: [
    'docs.legis.wisconsin.gov',
    'elections.wi.gov',
    'ruskcounty.org',
    'manitowoccountywi.gov',
    'www.oneidacountywi.gov',
    'tn.siren.wi.gov',
    'fredericsd.org',
    'townofnevawi.gov',
    'nicolet.k12.wi.us',
    'cedarburg.k12.wi.us',
    'clarkcountywi.gov',
    'sccwi.gov',
  ],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
    'us-house',
    'sheriff',
    'district-attorney',
    'county-clerk',
    'county-treasurer',
    'county-row-other',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** A statewide fixture office with the OfficeRef keys its fixtures leave unstated. */
function statewide(office: Parameters<typeof fixtureOffice>[1]): OfficeRef {
  return {
    state: 'WI',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    jurisdictionKind: 'state',
    ...office,
  };
}

const assembly = statewide(STATE_HOUSE);
const governor = statewide(GOVERNOR);
const pension: OfficeRef = {
  ...statewide({
    templateKey: 'etf-board-annuitant-member',
    officeTypeId: 'pension-board',
    schedule: WI_PENSION_BOARD,
    trackSet: 'wi_pension_board',
  }),
  partisan: null,
};
const countyBoard = fixtureOffice('WI', BOARD_ONEIDA, 'county board');
const countyClerk = fixtureOffice('WI', CLERK_ONEIDA, 'county clerk');
const alderpersons = fixtureOffice('WI', OFFICES.alderpersons, 'alderpersons');
const townBoard = fixtureOffice('WI', OFFICES.town, 'town board');
const schoolBoard = fixtureOffice('WI', SCHOOL_BOARD, 'school board');
const superintendent = fixtureOffice('WI', STATE_SUPERINTENDENT, 'state superintendent');
const justice = fixtureOffice('WI', SUPREME_COURT_JUSTICE, 'supreme court justice');
const lake = fixtureOffice('WI', LAKE_COMMISSIONERS, 'lake district commissioners');
const committeeman = fixtureOffice('WI', COMMITTEEMAN_COMMITTEEWOMAN, 'committeeman');
const countyOfficer = fixtureOffice('WI', COUNTY_COMMITTEE_OFFICER, 'county committee officer');

const SPRING_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-08-11', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function contestRows(office: OfficeRef, year: number) {
  return wiRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = wiRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('WI', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        tracks: wiRules.filingTracks({ office, contest: fixtureCase.contest }),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('WI', contest.office, contest.id);
      for (const found of wiRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          tracks: wiRules.filingTracks({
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
  const plan = wiRules.runPlan(officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`no run plan for ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, 'WI');
  return plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds]);
}

const GENERIC_STEPS = [
  ['check_eligibility', 'always', null, []],
  ['choose_ballot_line', 'partisan', null, []],
  ['collect_signatures', 'signatures', 'petition_due', ['petition']],
  ['prepare_declaration', 'always', 'closes_on', ['declaration']],
  ['pay_filing_fee', 'fee', 'closes_on', []],
  ['file_paperwork', 'always', 'closes_on', []],
  ['confirm_on_ballot', 'always', null, []],
];

/** The generic steps with the registration statement (Wis. Stat. 11.0202) after the declaration. */
const WITH_REGISTRATION = [
  ...GENERIC_STEPS.slice(0, 4),
  ['register_committee', 'always', null, ['finance_registration']],
  ...GENERIC_STEPS.slice(4),
];

describe('Wisconsin composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(wiRules.state).toBe('WI');
    expect(wiRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(wiRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(wiRules.holidays(2026)).toEqual(wiHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 3, counties 6, municipal 4, schools 4, special districts 0, courts 3, party 0.
      expect(WI_FIXTURES).toHaveLength(20);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a fixture case to this test: the one published date that moved (June 1,
      // 2024, a Saturday) moved over a weekend, which the federal list moves the same way.
      expect([...WI_COUNTIES_STATE_TEST_CASES, ...WI_SPECIAL_DISTRICTS_STATE_TEST_CASES]).toEqual(
        [],
      );
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The statewide family's cases, worked by hand from Wis. Stat. 8.15(1) and 990.001(4):
      // June 1, 2030 is a Saturday, so the Assembly papers close Monday June 3, 2030; June 1, 2036
      // is a Sunday, so they close Monday June 2, 2036.
      const general2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };
      const general2036: ContestRef = { date: '2036-11-04', kind: 'general', party: null };
      expect(only(assembly, general2030, 'independent').closesOn.value).toBe('2030-06-03');
      expect(only(assembly, general2036, 'independent').closesOn.value).toBe('2036-06-02');
      // The state's own list: the partisan primary and general election days of even years are
      // legal holidays (995.20), which the federal list lacks.
      const days2026 = wiHolidays(2026).holidays.map((h) => h.date);
      expect(days2026).toContain('2026-08-11');
      expect(days2026).toContain('2026-11-03');
      expect(() => wiHolidays(2011)).toThrow(RangeError);
    });
  });

  it('a 2024 Assembly party filing closes on the Monday after June 1', async () => {
    await eachZone(() => {
      // The 2024 Manitowoc County notice: circulation from April 15, filing "5:00 p.m. on Monday,
      // June 3, 2024".
      const party = only(
        assembly,
        { date: '2024-08-13', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([party.petitionOpens?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
        '2024-04-15',
        '2024-06-03',
        '17:00',
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(60);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      let hours = 0;
      for (const { id, tracks } of everyTrack()) {
        for (const track of tracks) {
          if (track.closesTime === null) {
            continue;
          }
          // "5 p.m." in 8.10, 8.15 and 8.20, or "5:00 p.m." in the notices and calendars.
          expect(track.closesTime.citation.quote, id).toMatch(/5(:00)? ?p\.m\./i);
          expect(track.closesTime.value, id).toBe('17:00');
          hours += 1;
        }
      }
      expect(hours).toBeGreaterThan(0);
    });
  });

  it('holidays carry citations', () => {
    for (const year of [2012, 2016, 2026, 2036]) {
      for (const holiday of wiHolidays(year).holidays) {
        expect(holiday.citation.citation, holiday.name).not.toBe('');
        expect(holiday.citation.quote, holiday.name).not.toBe('');
      }
    }
  });

  it('nomination papers circulate from December 1', async () => {
    await eachZone(() => {
      // The Commission's calendar as the Town of Siren publishes it: "6-Jan Deadline (5:00 p.m.)
      // for candidates to file nomination papers ... for the 2026 Spring Election".
      const track = only(alderpersons, SPRING_2026, 'nonpartisan');
      expect([
        track.petitionOpens?.value,
        track.closesOn.value,
        track.petitionDue?.value,
        track.closesTime?.value,
      ]).toEqual(['2025-12-01', '2026-01-06', '2026-01-06', '17:00']);
      expect(track.closesTime?.citation.citation).toBe('Wis. Stat. 8.10(2)(a)');
    });
  });

  it('signatures are a range', async () => {
    await eachZone(() => {
      // 8.10(3)(j), (k) requires an aldermanic district for this range.
      expect(only(alderpersons, SPRING_2026, 'nonpartisan').signatures).toBeNull();
      const district = { ...alderpersons, districtKey: 'ward:5501234:district-1' };
      const signatures = only(district, SPRING_2026, 'nonpartisan').signatures;
      expect(signatures?.value).toEqual({ kind: 'range', min: 20, max: 40 });
      if (signatures !== null) {
        expect(evaluateSignatures(signatures.value, { office: district })).toBe(20);
      }
      // 8.15(6)(d): an Assembly candidate, not less than 200 nor more than 400.
      expect(only(assembly, PRIMARY_2026, 'party_primary').signatures?.value).toEqual({
        kind: 'range',
        min: 200,
        max: 400,
      });
    });
  });

  it("the deadline on New Year's Day", async () => {
    await eachZone(() => {
      // 1 January 2030 is a Tuesday and New Year's Day (995.20), so the spring papers of every
      // spring track set close on Wednesday 2 January 2030 (8.10(2)(a)); the spring election is
      // Tuesday 2 April 2030.
      const spring2030: ContestRef = { date: '2030-04-02', kind: 'general', party: null };
      for (const office of [alderpersons, countyBoard, schoolBoard, justice]) {
        expect(only(office, spring2030, 'nonpartisan').closesOn.value, office.templateKey).toBe(
          '2030-01-02',
        );
      }
      // The 2026 deadline, on an ordinary Tuesday, is unmoved.
      expect(only(countyBoard, SPRING_2026, 'nonpartisan').closesOn.value).toBe('2026-01-06');
    });
  });

  it('the spring primary is not a contest', async () => {
    await eachZone(() => {
      expect(contestRows(alderpersons, 2026)).toEqual([['2026-04-07', 'general', null, false]]);
      expect(contestRows(countyBoard, 2026)).toEqual([['2026-04-07', 'general', null, false]]);
      expect(contestRows(justice, 2026)).toEqual([['2026-04-07', 'general', null, false]]);
      expect(contestRows(superintendent, 2025)).toEqual([['2025-04-01', 'general', null, false]]);
    });
  });

  it('a town follows its verified spring notice route without emitting a premature Jan 5 cutoff when unknown', async () => {
    await eachZone(() => {
      // Towns elect in odd years (60.30(1)(a)) and nominate by caucus (Jan 2–21, 8.05(1)(a))
      // or nomination papers due 5 p.m. on the first Tuesday in January (8.05(3)(a), 8.10(2)(a)).
      expect(contestRows(townBoard, 2026)).toEqual([]);
      expect(contestRows(townBoard, 2027)).toEqual([['2027-04-06', 'general', null, false]]);
      const spring2027 = { date: '2027-04-06', kind: 'general' as const, party: null };
      // Route unknown: no hard Jan 5 closing track.
      expect(wiRules.filingTracks({ office: townBoard, contest: spring2027 })).toEqual([]);
      // Papers-confirmed town (Bristol, census:115165): keeps Jan 5, 17:00.
      const papersTracks = wiRules.filingTracks({
        office: { ...townBoard, jurisdictionKey: 'census:115165' },
        contest: spring2027,
      });
      expect(papersTracks.map((t) => [t.track, t.closesOn.value, t.closesTime?.value])).toEqual([
        ['nonpartisan', '2027-01-05', '17:00'],
      ]);
      // Caucus-confirmed town (Richmond, census:115270): shows Jan 2-21 caucus window, not Jan 5.
      const caucusTracks = wiRules.filingTracks({
        office: { ...townBoard, jurisdictionKey: 'census:115270' },
        contest: spring2027,
      });
      expect(
        caucusTracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.closesTime]),
      ).toEqual([['nonpartisan', '2027-01-02', '2027-01-21', null]]);
    });
  });

  it('the partisan cycle', async () => {
    await eachZone(() => {
      // The 2026 notices: each party's primary on 11 August and the general on 3 November.
      const cycle2026 = [
        ['2026-08-11', 'primary', 'constitution', false],
        ['2026-08-11', 'primary', 'democratic', false],
        ['2026-08-11', 'primary', 'libertarian', false],
        ['2026-08-11', 'primary', 'republican', false],
        ['2026-08-11', 'primary', 'wisconsin_green', false],
        ['2026-11-03', 'general', null, false],
      ];
      expect(contestRows(assembly, 2026)).toEqual(cycle2026);
      expect(contestRows(governor, 2026)).toEqual(cycle2026);
      expect(contestRows(governor, 2024)).toEqual([]);
      expect(contestRows(governor, 2028)).toEqual([]);
      // County clerks from 2008, every four years (59.20(2)(a)).
      expect(contestRows(countyClerk, 2026)).toEqual([]);
    });
  });

  it('the state canvass', async () => {
    await eachZone(() => {
      // 7.70(3)(a): the 3rd Wednesday after a partisan primary; December 1 after a general; 21
      // days after a presidential-year general under (3)(cm).
      const canvass = (office: OfficeRef, contest: ContestRef) =>
        wiRules.certificationDate({ office, contest })?.value;
      expect(canvass(assembly, PRIMARY_2026)).toBe('2026-08-26');
      expect(canvass(governor, GENERAL_2026)).toBe('2026-12-01');
      expect(canvass(assembly, { date: '2024-11-05', kind: 'general', party: null })).toBe(
        '2024-11-26',
      );
    });
  });

  it('party seats chosen at a meeting have no contest and no track', () => {
    for (const office of [committeeman, countyOfficer]) {
      expect(office.schedule).toBe(WI_PARTY_MEETING);
      expect(office.trackSet).toBe(WI_PARTY_MEETING);
      for (const year of [2024, 2026, 2027, 2028]) {
        expect(wiRules.contests({ office, year })).toEqual([]);
      }
      expect(wiRules.filingTracks({ office, contest: PRIMARY_2026 })).toEqual([]);
    }
  });

  it('pension trustees have no contest', () => {
    expect(wiRules.contests({ office: pension, year: 2026 })).toEqual([]);
    expect(wiRules.filingTracks({ office: pension, contest: GENERAL_2026 })).toEqual([]);
  });

  it('lake district commissioners have no contest', () => {
    expect(wiRules.contests({ office: lake, year: 2026 })).toEqual([]);
    expect(wiRules.filingTracks({ office: lake, contest: GENERAL_2026 })).toEqual([]);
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
        const alone = partRulesForTest('WI', part, wiHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2023-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = wiRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'WI');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
      // Party offices have no run plan: nothing is filed with an election officer (8.17(5)(bm)).
      expect(wiRules.runPlan('party-committee', null, '2026-05-01')).toBeNull();
    });
  });

  it('run plan for a spring nonpartisan filer', () => {
    expect(steps('city-council', 'nonpartisan', '2025-12-15')).toEqual(
      WITH_REGISTRATION.map((row) =>
        row[0] === 'register_committee' ? [row[0], row[1], 'closes_on', row[3]] : row,
      ),
    );
  });

  it('run plan for a partisan primary filer', () => {
    expect(steps('state-house', 'party_primary', '2026-05-01')).toEqual(WITH_REGISTRATION);
  });

  it('run plan for an independent filer', () => {
    expect(steps('state-house', 'independent', '2026-05-01')).toEqual(WITH_REGISTRATION);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 calendar of Wisconsin's is fixtured, so no 2028 date is a fixture.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture.cases), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
      expect(JSON.stringify(fixture.contests), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

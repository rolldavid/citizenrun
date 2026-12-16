// Delaware's municipal family part, run alone. The federal holiday list starts in 2021 and the
// fixtures reproduce the 2016 and 2020 calendars, so the part runs on a test calendar of Delaware's
// legal holidays as 1 Del. C. § 501 lists them; the register package's state test runs the fixtures
// again on the statewide family's list. Every expected date is worked by hand from 15 Del. C.
// §§ 102, 3002, 3101, 3402 and Wilmington City Charter § 2-101, or read from the Department of
// Elections' published calendars the fixtures reproduce, never from the module's output.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DE_MUNICIPAL_DECLARED_RULES,
  DE_MUNICIPAL_FIXTURES,
  DE_MUNICIPAL_STATE_TEST_CASES,
} from '../../__fixtures__/de/municipal/index.ts';
import type { StateHolidays } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  addDays,
  daysBefore,
  easterSunday,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, ContestRef, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DE_MUNI_CHARTER,
  DE_MUNI_CHARTER_TRACKS,
  DE_MUNI_RUN_PLAN_OFFICE_TYPES,
  DE_MUNI_WILMINGTON,
  DE_MUNI_WILMINGTON_TRACKS,
  deMunicipalPart,
} from './municipal.ts';

const HOLIDAYS_CITATION: Citation = {
  citation: '1 Del. C. § 501',
  sourceUrl: 'https://delcode.delaware.gov/title1/c005/index.html',
  quote:
    'If any of the legal holidays fall on Sunday, the Monday following shall be a legal holiday. If any of the legal holidays other than Saturday fall on Saturday, the Friday preceding shall be a legal holiday.',
  validFrom: '2016-01-01',
  validTo: null,
};

/** 1 Del. C. § 501(b): a Sunday holiday on the Monday after, a Saturday one on the Friday before. */
function observed(date: IsoDate): IsoDate {
  const weekday = weekdayOf(date);
  if (weekday === SUNDAY) {
    return addDays(date, 1);
  }
  if (weekday === SATURDAY) {
    return daysBefore(date, 1);
  }
  return date;
}

/** The legal holidays of 1 Del. C. § 501 in `year`, Saturdays left to the weekend rule. */
const delawareTestHolidays: StateHolidays = (year) => {
  const day = (month: number, d: number): IsoDate =>
    `${String(year)}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  const fixed = [day(1, 1), day(6, 19), day(7, 4), day(11, 11), day(12, 25)].map(observed);
  const dates = [
    ...fixed,
    nthWeekdayOfMonth(year, 1, MONDAY, 3),
    daysBefore(easterSunday(year), 2),
    nthWeekdayOfMonth(year, 5, MONDAY, -1),
    nthWeekdayOfMonth(year, 9, MONDAY, 1),
    thanksgiving,
    addDays(thanksgiving, 1),
    ...(year % 2 === 0 ? [novemberElectionDay(year)] : []),
  ];
  const holidays: Holiday[] = dates
    .sort()
    .map((date) => ({ date, name: 'Legal holiday', citation: HOLIDAYS_CITATION }));
  return { state: 'DE', year, holidays };
};

const rules = partRulesForTest('DE', deMunicipalPart, delawareTestHolidays);

const suite: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_MUNICIPAL_FIXTURES,
  declaredRules: DE_MUNICIPAL_DECLARED_RULES,
  officialHosts: [
    'elections.delaware.gov',
    'delcode.delaware.gov',
    'legis.delaware.gov',
    'www.wilmingtoncitycouncil.com',
  ],
  partisanOfficeTypes: DE_MUNI_RUN_PLAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

function office(
  officeTypeId: string,
  schedule: string = DE_MUNI_WILMINGTON,
  trackSet: string = DE_MUNI_WILMINGTON_TRACKS,
): OfficeRef {
  return {
    state: 'DE',
    templateKey: `test-${officeTypeId}`,
    officeTypeId,
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: schedule === DE_MUNI_WILMINGTON ? true : null,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const MAYOR = office('mayor');
const CHARTER_COUNCIL = office('city-council', DE_MUNI_CHARTER, DE_MUNI_CHARTER_TRACKS);

const primary = (date: string): ContestRef => ({ date, kind: 'primary', party: 'democratic' });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('DE municipal part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('the family has no 2026 contest', () => {
    // Wilmington elects in the leap years (Charter § 2-101) and every other municipality on its
    // charter's date with no computed contest (D-330), so the 2026 calendar holds none of this
    // family's dates; the state test meets the 2026 cycle with the other families' fixtures.
    expect(checkCyclesPresent(suite).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2026',
    ]);
  });

  it('ids carry the family prefix', () => {
    for (const id of [...deMunicipalPart.schedules, ...deMunicipalPart.trackSets]) {
      expect(id).toMatch(/^de_muni_[a-z0-9_]+$/);
    }
    expect(deMunicipalPart.family).toBe('municipal');
    expect(deMunicipalPart.schedules).toEqual(['de_muni_wilmington', 'de_muni_charter']);
    expect(deMunicipalPart.trackSets).toEqual(['de_muni_wilmington', 'de_muni_charter']);
  });

  it('no case needs the state test', () => {
    expect(DE_MUNICIPAL_STATE_TEST_CASES).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of DE_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = fixtureOffice('DE', fixtureCase.office, fixtureCase.id);
        const kinds = tracksOf(o, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('Wilmington on the state calendar in every fourth year', () => {
    // Charter § 2-101: 1968 and every fourth year; § 3101(3): the second Tuesday after the first
    // Monday in September. 2028: the first Monday is September 4, the Tuesdays after it are the
    // 5th and the 12th; the general election is November 7.
    expect(contestsOf(MAYOR, 2026)).toEqual([]);
    expect(contestsOf(MAYOR, 2027)).toEqual([]);
    expect(contestsOf(MAYOR, 2028)).toEqual([
      '2028-09-12 primary democratic',
      '2028-09-12 primary republican',
      '2028-11-07 general',
    ]);
    expect(rules.contests({ office: MAYOR, year: 2028 }).map((c) => c.electsOutright)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('the July filing deadline', () => {
    // § 3101(1): noon on the second Tuesday in July; July 1, 2028 is a Saturday, so July 11.
    // § 3101(2): the first Friday after it, July 14.
    const filing = byKind(tracksOf(MAYOR, primary('2028-09-12')), 'party_primary');
    expect(filing.closesOn.value).toBe('2028-07-11');
    expect(filing.closesTime?.value).toBe('12:00');
    expect(filing.withdrawalDeadline?.value).toBe('2028-07-14');
    expect(filing.fee).toBeNull();
    expect(filing.closesOn.citation.citation).toBe('15 Del. C. § 3101(1)');
  });

  it('the unaffiliated deadline moves off a weekend or a holiday', () => {
    // § 3002(b): September 1. 2028: a Friday, not moved, and no hour (§ 3002(b) says the close of
    // the business day). 2036: Monday, September 1 is Labor Day, so § 102 gives Tuesday, September
    // 2 at 4:30 p.m.
    const kept = byKind(tracksOf(MAYOR, general('2028-11-07')), 'independent');
    expect(kept.closesOn.value).toBe('2028-09-01');
    expect(kept.closesTime).toBeNull();
    expect(kept.petitionOpens?.value).toBe('2028-01-01');
    expect(kept.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    const moved = byKind(tracksOf(MAYOR, general('2036-11-04')), 'independent');
    expect(moved.closesOn.value).toBe('2036-09-02');
    expect(moved.closesTime?.value).toBe('16:30');
    expect(moved.closesOn.citation.citation).toBe('15 Del. C. § 102');
  });

  it('the write-in declaration follows its version', () => {
    // § 3402(c): September 30 before 82 Del. Laws c. 170 (approved July 30, 2019), September 20
    // after; Sunday, September 20, 2020 moves to Monday, September 21.
    const before = byKind(tracksOf(MAYOR, general('2016-11-08')), 'write_in');
    expect(before.closesOn.value).toBe('2016-09-30');
    const sunday = byKind(tracksOf(MAYOR, general('2020-11-03')), 'write_in');
    expect(sunday.closesOn.value).toBe('2020-09-21');
    expect(sunday.closesTime?.value).toBe('16:30');
    // § 3402(i): withdrawal no later than 15 days before the election.
    expect(sunday.withdrawalDeadline?.value).toBe('2020-10-19');
  });

  it('a charter municipality has no computed contest', () => {
    // 15 Del. C. § 7550(h): the date and the offices are each charter's (D-330).
    expect(contestsOf(CHARTER_COUNCIL, 2025)).toEqual([]);
    expect(contestsOf(CHARTER_COUNCIL, 2026)).toEqual([]);
    expect(tracksOf(CHARTER_COUNCIL, general('2026-04-21'))).toEqual([]);
  });

  it('no Wilmington track outside its years', () => {
    expect(tracksOf(MAYOR, general('2026-11-03'))).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of DE_MUNI_RUN_PLAN_OFFICE_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = deMunicipalPart.runPlan(officeTypeId, track, '2028-01-02');
        expect(plan, `${officeTypeId} ${track}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'DE');
          expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
        }
      }
    }
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('mayor', 'party_primary', '2028-01-02');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      '15 Del. C. § 8003(a)',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('city-council', 'independent', '2028-01-02');
    expect(plan?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
  });

  it('no run plan for another family’s office type', () => {
    expect(rules.runPlan('school-board', 'nonpartisan', '2028-01-02')).toBeNull();
    expect(rules.runPlan('mayor', 'party_primary', '2015-06-01')).toBeNull();
  });

  it('no certification day is computed', () => {
    expect(rules.certificationDate({ office: MAYOR, contest: general('2028-11-07') })).toBeNull();
  });

  it('weekday helpers agree with the calendars', () => {
    // A guard on the hand-worked days above.
    expect(weekdayOf('2028-07-14')).toBe(FRIDAY);
    expect(weekdayOf('2036-09-01')).toBe(MONDAY);
  });
});

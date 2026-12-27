// Oregon's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from ORS 254.056, 255.235, 255.335,
// 260.034, 261.410 and 261.420.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OR_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/or/special-districts/index.ts';
import {
  FIRE_DIRECTOR,
  LIBRARY_BOARD_MEMBER,
  PUD_DIRECTOR,
  WATER_COMMISSIONER,
} from '../../__fixtures__/or/special-districts/offices.ts';
import { SATURDAY, THURSDAY, weekdayOf } from '../../dates.ts';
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
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  OR_DISTRICT_GENERAL_EVEN,
  OR_DISTRICT_MAY_ODD,
  OR_DISTRICT_NONPARTISAN,
  OR_DISTRICT_PUD,
  OR_DISTRICT_SWCD,
  orSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('OR', orSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'or.or_district_nonpartisan.nonpartisan',
    trackSet: OR_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The regular district election is the third Tuesday in May (May 15 to 21), and the 61st day before it is a Thursday from March 15 to 21. No holiday of ORS 187.010 or of the federal list falls in March',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OR',
  rules,
  fixtures: OR_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: [
    'oregonlegislature.gov',
    'sos.oregon.gov',
    'clackamas.us',
    'columbiacountyor.gov',
    'staytonoregon.gov',
  ],
  // No section read makes a district board election partisan; none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FIRE: OfficeRef = fixtureOffice('OR', FIRE_DIRECTOR, 'hand');
const WATER: OfficeRef = fixtureOffice('OR', WATER_COMMISSIONER, 'hand');
const LIBRARY: OfficeRef = fixtureOffice('OR', LIBRARY_BOARD_MEMBER, 'hand');
const PUD: OfficeRef = fixtureOffice('OR', PUD_DIRECTOR, 'hand');

function election(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function datesOf(office: OfficeRef, years: readonly number[]): readonly string[] {
  return years.flatMap((year) => rules.contests({ office, year }).map((c) => c.date));
}

describe('OR special-district rules', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the published 2024 and 2026 calendars are present', checkCyclesPresent],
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
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...orSpecialDistrictsPart.schedules, ...orSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      OR_DISTRICT_MAY_ODD,
      OR_DISTRICT_GENERAL_EVEN,
      OR_DISTRICT_NONPARTISAN,
      OR_DISTRICT_PUD,
      OR_DISTRICT_SWCD,
    ]);
    for (const id of ids) {
      expect(id.startsWith('or_district_'), id).toBe(true);
    }
    expect(orSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of OR_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('OR', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(
          fixtureCase.contest.date < '2026-01-01' ? ['nonpartisan'] : ['nonpartisan', 'incumbent'],
        );
      }
    }
  });

  it('district elections are in May of odd years', () => {
    // 2025: May 1 is a Thursday, so the third Tuesday is the 20th; 2029: May 1 is a Tuesday, so the
    // 15th; 2031: May 1 is a Thursday, so the 20th. None in an even year.
    expect(datesOf(FIRE, [2025, 2026])).toEqual(['2025-05-20']);
    expect(datesOf(WATER, [2028, 2029, 2030, 2031])).toEqual(['2029-05-15', '2031-05-20']);
    expect(datesOf(LIBRARY, [2027])).toEqual(['2027-05-18']);
    const [contest] = rules.contests({ office: FIRE, year: 2025 });
    expect(contest).toMatchObject({ kind: 'general', party: null, electsOutright: false });
    expect(contest?.dateCitation.citation).toBe('ORS 255.335(1)');
  });

  it("people's utility district directors are elected at the general election of even years", () => {
    // The Tuesday after the first Monday in November: 6 November 2028 is a Monday, 7 November.
    expect(datesOf(PUD, [2027, 2028, 2029, 2030])).toEqual(['2028-11-07', '2030-11-05']);
  });

  it('soil and water conservation district directors are elected in November of even years with no county-clerk May track', () => {
    const swcd: OfficeRef = {
      ...PUD,
      templateKey: 'soil-and-water-conservation-district-board',
      officeTypeId: 'soil-water-conservation-board',
      schedule: OR_DISTRICT_GENERAL_EVEN,
      trackSet: OR_DISTRICT_SWCD,
    };
    expect(datesOf(swcd, [2026, 2027, 2028, 2029])).toEqual(['2026-11-03', '2028-11-07']);
    const [contest] = rules.contests({ office: swcd, year: 2028 });
    expect(contest).toMatchObject({
      date: '2028-11-07',
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    expect(contest?.dateCitation.citation).toBe('ORS 568.520(1)');
    expect(rules.filingTracks({ office: swcd, contest: election('2028-11-07') })).toEqual([]);
    expect(rules.filingTracks({ office: swcd, contest: election('2027-05-18') })).toEqual([]);
  });

  it('a district candidate files in the district window', () => {
    // 2025-05-20: the 61st day before is Thursday 20 March, the fixture's date; the 40th day before
    // that is Saturday 8 February. No incumbent deadline before the elections of 2026.
    const [track, ...others] = rules.filingTracks({
      office: WATER,
      contest: election('2025-05-20'),
    });
    expect(others).toEqual([]);
    expect(track?.track).toBe('nonpartisan');
    expect(track?.closesOn.value).toBe('2025-03-20');
    expect(weekdayOf('2025-03-20')).toBe(THURSDAY);
    expect(track?.opensOn?.value).toBe('2025-02-08');
    expect(weekdayOf('2025-02-08')).toBe(SATURDAY);
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.withdrawalDeadline?.value).toBe('2025-03-20');
    expect(track?.closesOn.citation.citation).toBe('ORS 255.235(2)(a)');
  });

  it('an elected incumbent files seven days before the others from 2026', () => {
    // 2027-05-18: others close Thursday 18 March, an incumbent Thursday 11 March; both open
    // Saturday 6 February, and the withdrawal deadline is the 255.235 deadline.
    const tracks = rules.filingTracks({ office: LIBRARY, contest: election('2027-05-18') });
    const byKind = new Map(tracks.map((t) => [t.track, t]));
    expect(byKind.get('nonpartisan')?.closesOn.value).toBe('2027-03-18');
    expect(byKind.get('nonpartisan')?.petitionDue?.value).toBe('2027-03-18');
    expect(byKind.get('incumbent')?.closesOn.value).toBe('2027-03-11');
    expect(byKind.get('incumbent')?.petitionDue?.value).toBe('2027-03-11');
    expect(byKind.get('incumbent')?.closesOn.citation.citation).toBe('ORS 260.034');
    expect(byKind.get('incumbent')?.opensOn?.value).toBe('2027-02-06');
    expect(byKind.get('incumbent')?.withdrawalDeadline?.value).toBe('2027-03-18');
    // 2029-05-15: others close Thursday 15 March, an incumbent Thursday 8 March.
    const later = rules.filingTracks({ office: FIRE, contest: election('2029-05-15') });
    expect(later.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2029-03-15'],
      ['incumbent', '2029-03-08'],
    ]);
  });

  it('no track for another contest', () => {
    expect(rules.filingTracks({ office: FIRE, contest: election('2026-05-19') })).toEqual([]);
    expect(
      rules.filingTracks({
        office: FIRE,
        contest: { date: '2027-05-18', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it("people's utility district directors have no filing track", () => {
    // ORS 261.410 leaves the nominating petitions to the district and names no deadline.
    expect(rules.filingTracks({ office: PUD, contest: election('2026-11-03') })).toEqual([]);
    expect(rules.runPlan('public-power-board', 'nonpartisan', '2026-01-05')).toBeNull();
  });

  it('no certification date is computed', () => {
    expect(
      rules.certificationDate({ office: FIRE, contest: election('2027-05-18') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    const cases: readonly [string, readonly ('nonpartisan' | 'incumbent' | null)[]][] = [
      ['2025-01-06', [null, 'nonpartisan']],
      ['2027-01-04', [null, 'nonpartisan', 'incumbent']],
    ];
    for (const [on, tracks] of cases) {
      for (const officeTypeId of orSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of tracks) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'OR');
            }).not.toThrow();
            expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
              ['check_eligibility', null],
              ['choose_ballot_line', null],
              ['collect_signatures', 'petition_due'],
              ['prepare_declaration', 'closes_on'],
              ['pay_filing_fee', 'closes_on'],
              ['file_paperwork', 'closes_on'],
              ['confirm_on_ballot', null],
            ]);
            const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
            expect(declaration?.note?.ruleCitation).toBe(
              track === 'incumbent' ? 'ORS 260.034' : 'ORS 255.235(2)(a)',
            );
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    // A district filer (fire district, 2025) and no incumbent plan before 2026.
    const district = rules.runPlan('fire-district-board', 'nonpartisan', '2025-01-06');
    expect(district?.state).toBe('OR');
    expect(rules.runPlan('fire-district-board', 'incumbent', '2025-01-06')).toBeNull();
    expect(rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2025-01-06')).toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2021-01-01')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's computed first 2028 window for Oregon, and any 2028 date.
    expect(JSON.stringify(OR_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-09-09|2028-/);
  });
});

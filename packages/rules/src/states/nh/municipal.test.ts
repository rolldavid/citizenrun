import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_MUNICIPAL_FIXTURES } from '../../__fixtures__/nh/municipal/index.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NH_MUNI_CITY_RUN_PLAN_TYPES,
  NH_MUNI_CONCORD,
  NH_MUNI_CONCORD_FILING,
  NH_MUNI_CONCORD_MAYOR,
  NH_MUNI_MANCHESTER,
  NH_MUNI_MANCHESTER_FILING,
  NH_MUNI_RUN_PLAN_FROM,
  NH_MUNI_TOWN,
  NH_MUNI_TOWN_BALLOT,
  NH_MUNI_TOWN_CLERK_CHECK,
  NH_MUNI_TOWN_RUN_PLAN_TYPES,
  NH_MUNI_UNOFFICIAL,
  fiftiethDayBefore,
  nhMunicipalPart,
  secondSaturdayAfter,
  secondTuesdayOfMarch,
  townFilingPeriod,
} from './municipal.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('NH', nhMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_muni_town_ballot.nonpartisan',
    trackSet: NH_MUNI_TOWN_BALLOT,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The second Tuesday of March falls on 8 to 14 March, so the seventh Wednesday before it falls on 19 to 26 January and the Friday of the following week on 28 January to 4 February; no legal holiday of the State (RSA 288:1) or the nation falls on a Wednesday or a Friday in those spans',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['salemnh.gov', 'manchesternh.gov'],
  // Town and city officers are elected without party nomination in every office the fixtures
  // state (RSA 669:13; the Manchester ballot is non-partisan).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NH',
    templateKey: 'salem-town-council',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    countyGeoid: '33015',
    partisan: false,
    schedule: NH_MUNI_TOWN,
    trackSet: NH_MUNI_TOWN_BALLOT,
    staggerGroup: null,
    termYears: 3,
    payAnnualCents: null,
    population: 31673,
    derivedCycle: null,
    ...overrides,
  };
}

const SALEM_COUNCIL = office({});
const CLERK_CHECK_SELECTMEN = office({
  templateKey: 'town-selectmen-floor',
  trackSet: NH_MUNI_TOWN_CLERK_CHECK,
  partisan: null,
  countyGeoid: '33013',
  population: 8397,
});
const FLOOR_SELECTMEN = office({
  templateKey: 'town-selectmen-floor',
  trackSet: NH_MUNI_UNOFFICIAL,
  partisan: null,
  countyGeoid: '33013',
  population: 8397,
});
const MANCHESTER_ALDERMAN = office({
  templateKey: 'manchester-aldermen-ward',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  countyGeoid: '33011',
  schedule: NH_MUNI_MANCHESTER,
  trackSet: NH_MUNI_MANCHESTER_FILING,
  termYears: 2,
  population: 116386,
});
const CONCORD_WARD = office({
  templateKey: 'concord-councilors-ward',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  countyGeoid: '33013',
  schedule: NH_MUNI_CONCORD,
  trackSet: NH_MUNI_CONCORD_FILING,
  termYears: 2,
  population: 44674,
});
const CONCORD_MAYOR = office({
  templateKey: 'concord-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  countyGeoid: '33013',
  schedule: NH_MUNI_CONCORD_MAYOR,
  trackSet: NH_MUNI_CONCORD_FILING,
  termYears: 2,
  population: 44674,
});
const OFFICES = [
  SALEM_COUNCIL,
  CLERK_CHECK_SELECTMEN,
  MANCHESTER_ALDERMAN,
  CONCORD_WARD,
  CONCORD_MAYOR,
];

function dates(target: OfficeRef, from: number, to: number): string[] {
  const out: string[] = [];
  for (let year = from; year <= to; year += 1) {
    for (const c of rules.contests({ office: target, year })) {
      out.push(`${c.date} ${c.kind} ${String(c.party)}`);
    }
  }
  return out;
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('New Hampshire municipal family', () => {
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
      const years = NH_MUNICIPAL_FIXTURES.flatMap((f) => f.contests.map((c) => c.year));
      expect([...new Set(years)].sort()).toEqual([2023, 2024, 2025, 2026, 2027]);
    });
  });

  it('ids carry the family prefix', () => {
    expect(nhMunicipalPart.family).toBe('municipal');
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...nhMunicipalPart.schedules, ...nhMunicipalPart.trackSets]) {
      expect(id.startsWith('nh_muni_'), id).toBe(true);
    }
  });

  it('the March town election', () => {
    // The second Tuesday in March (RSA 669:1, I), as Salem's notices publish it.
    for (const target of [SALEM_COUNCIL, FLOOR_SELECTMEN]) {
      expect(dates(target, 2024, 2026)).toEqual([
        '2024-03-12 general null',
        '2025-03-11 general null',
        '2026-03-10 general null',
      ]);
    }
    expect(secondTuesdayOfMarch(2027)).toBe('2027-03-09');
  });

  it('towns file declarations in their period', () => {
    const tracks = rules.filingTracks({ office: SALEM_COUNCIL, contest: general('2026-03-10') });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = tracks;
    // RSA 669:19: the seventh Wednesday (21 January) to the Friday of the following week
    // (30 January), before 5 o'clock (RSA 652:20); no withdrawal after the last day (RSA 669:22).
    expect(track?.opensOn?.value).toBe('2026-01-21');
    expect(track?.closesOn.value).toBe('2026-01-30');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.withdrawalDeadline?.value).toBe('2026-01-30');
    expect(track?.whereToFile?.value).toBe('the town clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('a town on the unofficial ballot files nothing, while unverified towns show RSA 669:19 dates with ask-the-clerk guidance', () => {
    expect(
      nhMunicipalPart.filingTracks(
        { office: FLOOR_SELECTMEN, contest: general('2026-03-10') },
        (year) => ({ state: 'NH', year, holidays: [] }),
      ),
    ).toEqual([]);
    const checkTracks = rules.filingTracks({
      office: CLERK_CHECK_SELECTMEN,
      contest: general('2027-03-09'),
    });
    expect(checkTracks).toHaveLength(1);
    expect(checkTracks[0]?.opensOn?.value).toBe('2027-01-20');
    expect(checkTracks[0]?.closesOn.value).toBe('2027-01-29');
    expect(checkTracks[0]?.closesTime?.value).toBe('17:00');
    expect(checkTracks[0]?.whereToFile?.value).toContain('ask the town clerk');
    expect(checkTracks[0]?.whereToFile?.citation.citation).toBe('RSA 669:11');
  });

  it('the filing period counts back from a Tuesday', () => {
    expect(townFilingPeriod('2024-03-12')).toEqual({ opens: '2024-01-24', closes: '2024-02-02' });
    expect(townFilingPeriod('2025-03-11')).toEqual({ opens: '2025-01-22', closes: '2025-01-31' });
    expect(() => townFilingPeriod('2026-03-11')).toThrow(RangeError);
  });

  it("Manchester's municipal elections in odd years", () => {
    // The third Tuesday of September and the Tuesday after the first Monday of November.
    expect(dates(MANCHESTER_ALDERMAN, 2028, 2031)).toEqual([
      '2029-09-18 primary null',
      '2029-11-06 general null',
      '2031-09-16 primary null',
      '2031-11-04 general null',
    ]);
    // The charter's filing period is not read: no track.
    expect(
      rules.filingTracks({ office: MANCHESTER_ALDERMAN, contest: general('2027-11-02') }),
    ).toEqual([]);
  });

  it("Concord's municipal election, its Mayor's run-off and its filing", () => {
    expect(dates(CONCORD_WARD, 2024, 2027)).toEqual([
      '2025-11-04 general null',
      '2027-11-02 general null',
    ]);
    // Charter § 13: the run-off on the second Saturday following the regular election.
    expect(dates(CONCORD_MAYOR, 2027, 2027)).toEqual([
      '2027-11-02 general null',
      '2027-11-13 general_runoff null',
    ]);
    expect(secondSaturdayAfter('2025-11-04')).toBe('2025-11-15');
    const [track] = rules.filingTracks({ office: CONCORD_WARD, contest: general('2027-11-02') });
    // Charter § 6: by five o'clock on the fiftieth day before the election, 13 September 2027 (the
    // City Clerk's notice gives the same last day); a $5 fee or a petition of 50 voters.
    expect(track?.closesOn.value).toBe('2027-09-13');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.opensOn).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 500 });
    expect(track?.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 50 },
    ]);
    expect(fiftiethDayBefore('2025-11-04')).toBe('2025-09-15');
    expect(
      rules.filingTracks({
        office: CONCORD_MAYOR,
        contest: { date: '2027-11-13', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const target of OFFICES) {
      for (const year of [2024, 2025, 2026, 2027]) {
        for (const contest of rules.contests({ office: target, year })) {
          const kinds = rules.filingTracks({ office: target, contest }).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds.length).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const target of OFFICES) {
      for (const year of [2024, 2025, 2026, 2027]) {
        for (const contest of rules.contests({ office: target, year })) {
          for (const track of rules.filingTracks({ office: target, contest })) {
            if (track.closesTime !== null) {
              expect(track.closesTime.citation.quote).toMatch(/5 o'clock|five o'clock/);
            }
          }
          expect(rules.certificationDate({ office: target, contest })).toBeNull();
        }
      }
    }
  });

  it('unknown ids are refused', () => {
    expect(() =>
      nhMunicipalPart.contests(
        { office: office({ schedule: 'nh_muni_other' }), year: 2026 },
        (year) => ({ state: 'NH', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      nhMunicipalPart.filingTracks(
        { office: office({ trackSet: 'nh_muni_other' }), contest: general('2026-03-10') },
        (year) => ({ state: 'NH', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan'];
    for (const type of [...NH_MUNI_TOWN_RUN_PLAN_TYPES, ...NH_MUNI_CITY_RUN_PLAN_TYPES]) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-05');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NH');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
        }
      }
    }
    expect(NH_MUNI_RUN_PLAN_FROM).toBe('2020-01-01');
    expect(rules.runPlan('township-board', null, '2019-12-31')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-05')).toBeNull();
  });

  it('run plan for a town-office filer', () => {
    const plan = rules.runPlan('township-board', 'nonpartisan', '2026-01-05');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: 'RSA 669:6',
      choose_ballot_line: 'RSA 669:11, 669:19, 669:54',
      collect_signatures: null,
      prepare_declaration: 'RSA 669:19',
      pay_filing_fee: null,
      file_paperwork: 'RSA 669:19',
      confirm_on_ballot: 'RSA 669:13',
    });
    expect(plan?.steps.map((s) => s.anchor)).toEqual([
      null,
      null,
      'petition_due',
      'closes_on',
      'closes_on',
      'closes_on',
      null,
    ]);
    const city = rules.runPlan('mayor', 'nonpartisan', '2026-01-05');
    expect(city?.steps.every((s) => s.note === null)).toBe(true);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's New Hampshire row (basis computed_from_statute) opens 2028-01-26.
    const text = JSON.stringify(NH_MUNICIPAL_FIXTURES);
    expect(text).not.toContain('2028-01-26');
    expect(text.match(/202[89]-\d\d-\d\d/g)).toBeNull();
  });
});

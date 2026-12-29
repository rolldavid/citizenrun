import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { VT_MUNICIPAL_FIXTURES } from '../../__fixtures__/vt/municipal/index.ts';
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
  VT_MUNI_AUSTRALIAN,
  VT_MUNI_BARRE_TOWN_MAY,
  VT_MUNI_BURLINGTON_DISTRICT,
  VT_MUNI_BURLINGTON_MAYOR,
  VT_MUNI_BURLINGTON_MAYOR_FILING,
  VT_MUNI_BURLINGTON_WARD,
  VT_MUNI_CITY_LOCAL,
  VT_MUNI_FLOOR,
  VT_MUNI_LOCAL,
  VT_MUNI_RUN_PLAN_FROM,
  VT_MUNI_RUN_PLAN_TYPES,
  VT_MUNI_RUTLAND,
  VT_MUNI_RUTLAND_EVEN,
  VT_MUNI_RUTLAND_ODD,
  VT_MUNI_TOWN_MEETING,
  VT_MUNI_VILLAGE,
  sixthMondayBefore,
  vtMunicipalPart,
} from './municipal.ts';
import { VT_VILLAGE_CHARTERS } from './village-charters.ts';

// The family test runs on the federal list; the state's holidays are the statewide family's.
const rules = partRulesForTest('VT', vtMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'vt.vt_muni_australian.nonpartisan',
    trackSet: VT_MUNI_AUSTRALIAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The sixth Monday before the first Tuesday of March (1 to 7 March) falls from 24 to 31 January, when no legal holiday of the State or the nation falls, and 17 V.S.A. § 2681 moves it for none',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['vermont.gov', 'brattleboro.gov'],
  // Town and city officers are elected without party nomination unless a town votes otherwise
  // (17 V.S.A. § 2681a(c)); the template leaves `partisan` not known.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'VT',
    templateKey: 'town-selectboard-australian-1',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    countyGeoid: '50025',
    partisan: null,
    schedule: VT_MUNI_TOWN_MEETING,
    trackSet: VT_MUNI_AUSTRALIAN,
    staggerGroup: null,
    termYears: 3,
    payAnnualCents: null,
    population: 11975,
    derivedCycle: null,
    ...overrides,
  };
}

const AUSTRALIAN_SELECTBOARD = office({});
const FLOOR_MODERATOR = office({
  templateKey: 'town-moderator-floor-1',
  officeTypeId: 'township-officer',
  trackSet: VT_MUNI_FLOOR,
  termYears: 1,
});
const BURLINGTON_MAYOR = office({
  templateKey: 'burlington-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  countyGeoid: '50007',
  schedule: VT_MUNI_BURLINGTON_MAYOR,
  trackSet: VT_MUNI_BURLINGTON_MAYOR_FILING,
  termYears: null,
});
const BURLINGTON_DISTRICT = office({
  templateKey: 'burlington-council-district',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: VT_MUNI_BURLINGTON_DISTRICT,
  termYears: 2,
});
const BURLINGTON_WARD = office({
  templateKey: 'burlington-council-ward',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: VT_MUNI_BURLINGTON_WARD,
  termYears: 2,
});
const RUTLAND_MAYOR = office({
  templateKey: 'rutland-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  countyGeoid: '50021',
  schedule: VT_MUNI_RUTLAND_ODD,
  trackSet: VT_MUNI_RUTLAND,
  termYears: 2,
});
const RUTLAND_ALDERMEN = office({
  templateKey: 'rutland-board-of-aldermen',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  countyGeoid: '50021',
  schedule: VT_MUNI_RUTLAND_EVEN,
  trackSet: VT_MUNI_RUTLAND,
  termYears: 2,
});
const VILLAGE_TRUSTEES = office({
  templateKey: 'village-trustees',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: VT_MUNI_VILLAGE,
  trackSet: VT_MUNI_LOCAL,
  termYears: null,
});
const CITY_COUNCIL = office({
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: VT_MUNI_CITY_LOCAL,
  trackSet: VT_MUNI_LOCAL,
  termYears: null,
});
const OFFICES = [
  AUSTRALIAN_SELECTBOARD,
  FLOOR_MODERATOR,
  BURLINGTON_MAYOR,
  BURLINGTON_DISTRICT,
  BURLINGTON_WARD,
  RUTLAND_MAYOR,
  RUTLAND_ALDERMEN,
  VILLAGE_TRUSTEES,
  CITY_COUNCIL,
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

describe('Vermont municipal family', () => {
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
      const years = VT_MUNICIPAL_FIXTURES.flatMap((f) => f.contests.map((c) => c.year));
      expect([...new Set(years)].sort()).toEqual([2024, 2025, 2026]);
    });
  });

  it('ids carry the family prefix', () => {
    expect(vtMunicipalPart.family).toBe('municipal');
    // That each id is named by an entry of the fragment is the expansion test's case.
    for (const id of [...vtMunicipalPart.schedules, ...vtMunicipalPart.trackSets]) {
      expect(id.startsWith('vt_muni_'), id).toBe(true);
    }
  });

  it('town meeting is on the statutory day', () => {
    // The first Tuesday of March (17 V.S.A. § 2640(a)), as the fixtures publish it.
    for (const target of [AUSTRALIAN_SELECTBOARD, FLOOR_MODERATOR]) {
      expect(dates(target, 2024, 2026)).toEqual([
        '2024-03-05 general null',
        '2025-03-04 general null',
        '2026-03-03 general null',
      ]);
    }
  });

  it('Barre Town votes on the second Tuesday in May under its charter (11 May 2027)', () => {
    const barreSelectboard = office({
      templateKey: 'barre-town-selectboard',
      officeTypeId: 'township-board',
      schedule: VT_MUNI_BARRE_TOWN_MAY,
      trackSet: VT_MUNI_AUSTRALIAN,
      termYears: 3,
    });
    expect(dates(barreSelectboard, 2026, 2028)).toEqual([
      '2026-05-12 general null',
      '2027-05-11 general null',
      '2028-05-09 general null',
    ]);
  });

  it('a floor-nomination town files nothing', () => {
    expect(rules.filingTracks({ office: FLOOR_MODERATOR, contest: general('2026-03-03') })).toEqual(
      [],
    );
  });

  it('an Australian-ballot town files a petition', () => {
    const tracks = rules.filingTracks({
      office: AUSTRALIAN_SELECTBOARD,
      contest: general('2026-03-03'),
    });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = tracks;
    // The 2026 calendar: petitions due January 26 by 5:00 p.m.; withdrawal by 5:00 p.m. on
    // January 28 ("Wednesday after the filing deadline").
    expect(track?.closesOn.value).toBe('2026-01-26');
    expect(track?.petitionDue?.value).toBe('2026-01-26');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.withdrawalDeadline?.value).toBe('2026-01-28');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 30 });
    expect(track?.signatures?.citation.quote).toContain('whichever is less');
    expect(track?.whereToFile?.value).toBe('the municipal clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it("Burlington's offices follow their charter years", () => {
    // Charter § 3(a): March 2003 and every third year; § 3(b)(1): districts from 2015 every second
    // year; § 3(b)(2)(B): wards from 2018 every second year.
    expect(dates(BURLINGTON_MAYOR, 2024, 2030)).toEqual([
      '2024-03-05 general null',
      '2027-03-02 general null',
      '2030-03-05 general null',
    ]);
    expect(dates(BURLINGTON_DISTRICT, 2024, 2028)).toEqual([
      '2025-03-04 general null',
      '2027-03-02 general null',
    ]);
    expect(dates(BURLINGTON_WARD, 2024, 2028)).toEqual([
      '2024-03-05 general null',
      '2026-03-03 general null',
      '2028-03-07 general null',
    ]);
    const [mayor] = rules.filingTracks({
      office: BURLINGTON_MAYOR,
      contest: general('2027-03-02'),
    });
    // 150 voters, within chapter 55's limits: the sixth Monday before 2 March 2027 is 25 January.
    expect(mayor?.signatures?.value).toEqual({ kind: 'fixed', count: 150 });
    expect(mayor?.signatures?.citation.citation).toContain('§ 3(a)');
    expect(
      rules
        .runPlan('mayor', 'nonpartisan', '2027-01-05')
        ?.steps.find((s) => s.id === 'collect_signatures'),
    ).toMatchObject({ when: 'signatures', anchor: 'petition_due', note: null });
    expect(mayor?.closesOn.value).toBe('2027-01-25');
  });

  it("Rutland's offices follow their charter years", () => {
    // Charter § 2.1(a): the Mayor, Treasurer, Assessor and six aldermen in odd years; § 2.1(b): five
    // aldermen in even years.
    expect(dates(RUTLAND_MAYOR, 2024, 2027)).toEqual([
      '2025-03-04 general null',
      '2027-03-02 general null',
    ]);
    expect(dates(RUTLAND_ALDERMEN, 2024, 2027)).toEqual([
      '2024-03-05 general null',
      '2026-03-03 general null',
    ]);
    const [papers] = rules.filingTracks({
      office: RUTLAND_MAYOR,
      contest: general('2025-03-04'),
    });
    // Charter § 2.10: 35 voters by 5:00 p.m. on the sixth Monday before, 27 January 2025.
    expect(papers?.signatures?.value).toEqual({ kind: 'fixed', count: 35 });
    expect(papers?.signatures?.citation.citation).toContain('§ 2.10');
    expect(
      rules
        .runPlan('mayor', 'nonpartisan', '2025-01-05')
        ?.steps.find((s) => s.id === 'collect_signatures'),
    ).toMatchObject({ when: 'signatures', anchor: 'petition_due', note: null });
    expect(papers?.closesOn.value).toBe('2025-01-27');
    expect(papers?.whereToFile?.value).toBe('the City Clerk');
    expect(papers?.withdrawalDeadline).toBeNull();
  });

  it('a village or a city that sets its own day has no contest', () => {
    for (const target of [VILLAGE_TRUSTEES, CITY_COUNCIL]) {
      expect(dates(target, 2024, 2030)).toEqual([]);
      expect(rules.filingTracks({ office: target, contest: general('2026-03-03') })).toEqual([]);
    }
  });

  it('a village whose charter fixes the day votes on it every year', () => {
    const at = (jurisdictionKey: string, templateKey: string, year = 2027) =>
      rules
        .contests({ office: { ...VILLAGE_TRUSTEES, jurisdictionKey, templateKey }, year })
        .map(({ date }) => date);
    const DAYS: Readonly<Record<string, readonly [string, string]>> = {
      'census:176562': ['2027-05-18', 'village-trustees'], // Bellows Falls
      'census:176552': ['2027-05-05', 'village-clerk'], // Cambridge
      'census:135933': ['2027-05-04', 'village-presiding-officer'], // Hyde Park
      'census:176565': ['2027-03-23', 'village-clerk'], // Ludlow
      'census:211881': ['2027-07-12', 'village-trustees'], // Manchester
      'census:191734': ['2027-04-12', 'village-trustees'], // Morrisville
      'census:135934': ['2027-05-25', 'village-trustees'], // Newbury
      'census:176563': ['2027-05-05', 'village-trustees'], // Newfane
      'census:176541': ['2027-03-16', 'village-trustees'], // North Bennington
      'census:176558': ['2027-03-16', 'village-trustees'], // Orleans
      'census:176559': ['2027-05-11', 'village-trustees'], // Poultney
      'census:212985': ['2027-03-02', 'village-trustees'], // Swanton
      'census:176555': ['2027-03-16', 'village-trustees'], // Wells River
      'census:176564': ['2027-04-06', 'village-clerk'], // Westminster
      'census:205556': ['2027-03-16', 'village-trustees'], // Woodstock
    };
    expect(Object.keys(VT_VILLAGE_CHARTERS).sort()).toEqual(Object.keys(DAYS).sort());
    for (const [key, [day, templateKey]] of Object.entries(DAYS)) {
      expect(at(key, templateKey)).toEqual([day]);
      expect(at(key, templateKey, 2028)).toHaveLength(1);
    }
    // What the charter fills another way, or not proved every year, has no day.
    expect(at('census:176562', 'village-collector-of-taxes')).toEqual([]);
    expect(at('census:212985', 'village-treasurer')).toEqual([]);
    expect(at('census:135933', 'village-clerk')).toEqual([]);
    expect(at('census:176564', 'village-trustees')).toEqual([]);
    // Alburgh may choose another day; Enosburg Falls sets its own.
    expect(at('census:176551', 'village-trustees')).toEqual([]);
    expect(at('census:135932', 'village-trustees')).toEqual([]);
  });

  it('a charter quotes the month and the weekday it is read for', () => {
    const months = ['', '', '', 'March', 'April', 'May', '', 'July'];
    const nths = ['', 'first', 'second', 'third', 'fourth'];
    const weekdays = ['', 'Monday', 'Tuesday', 'Wednesday'];
    for (const charter of Object.values(VT_VILLAGE_CHARTERS)) {
      const { quote, month, weekday, nth } = charter ?? {};
      expect(quote).toMatch(
        new RegExp(
          `${nths[nth ?? 0] ?? ''} ${weekdays[weekday ?? 0] ?? ''} (in|of) ${months[month ?? 0] ?? ''}`,
        ),
      );
    }
  });

  it('the sixth Monday counts back from a Tuesday', () => {
    expect(sixthMondayBefore('2024-03-05')).toBe('2024-01-29');
    expect(sixthMondayBefore('2025-03-04')).toBe('2025-01-27');
    expect(() => sixthMondayBefore('2026-03-04')).toThrow(RangeError);
  });

  it('one track of each kind', () => {
    for (const fixture of VT_MUNICIPAL_FIXTURES) {
      for (const c of fixture.contests) {
        for (const target of OFFICES) {
          const kinds = rules
            .filingTracks({ office: target, contest: c.expect[0] ?? general('2026-03-03') })
            .map((t) => t.track);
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
              expect(track.closesTime.citation.quote).toContain('5:00 p.m.');
            }
          }
          expect(rules.certificationDate({ office: target, contest })).toBeNull();
        }
      }
    }
  });

  it('unknown ids are refused', () => {
    expect(() =>
      vtMunicipalPart.contests(
        { office: office({ schedule: 'vt_muni_other' }), year: 2026 },
        (year) => ({ state: 'VT', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      vtMunicipalPart.filingTracks(
        { office: office({ trackSet: 'vt_muni_other' }), contest: general('2026-03-03') },
        (year) => ({ state: 'VT', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan'];
    for (const type of VT_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-05');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'VT');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          expect(plan.steps.map((s) => s.anchor)).toEqual([
            null,
            null,
            'petition_due',
            'closes_on',
            'closes_on',
            'closes_on',
            null,
          ]);
        }
      }
    }
    expect(VT_MUNI_RUN_PLAN_FROM).toBe('2021-01-01');
    expect(rules.runPlan('township-board', null, '2020-12-31')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-05')).toBeNull();
  });

  it('run plan for an Australian-ballot town filer', () => {
    const plan = rules.runPlan('township-board', 'nonpartisan', '2026-01-05');
    const notes = Object.fromEntries(
      (plan?.steps ?? []).map((s) => [s.id, s.note?.ruleCitation ?? null]),
    );
    expect(notes).toEqual({
      check_eligibility: '17 V.S.A. § 2646',
      choose_ballot_line: '17 V.S.A. § 2680(a)',
      collect_signatures: null,
      prepare_declaration: '17 V.S.A. § 2681(a)(2)',
      pay_filing_fee: null,
      file_paperwork: '17 V.S.A. § 2681(a)(1)(A)',
      confirm_on_ballot: '17 V.S.A. § 2682(c)',
    });
    const filing = plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote;
    expect(filing).toContain('5:00 p.m. on the sixth Monday preceding the day of the election');
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Vermont row (basis computed_from_statute) opens 2028-04-24.
    const text = JSON.stringify(VT_MUNICIPAL_FIXTURES);
    expect(text).not.toContain('2028-04-24');
    expect(text.match(/202[789]-\d\d-\d\d/g)).toBeNull();
  });
});

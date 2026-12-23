import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AR_MUNICIPAL_FIXTURES } from '../../__fixtures__/ar/municipal/index.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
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
import { fixtureDerivedCycle, withDerivedCycle } from '../../testing/derived-cycle.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AR_MUNI_BIENNIAL,
  AR_MUNI_MAYOR_COUNCIL,
  AR_MUNI_QUADRENNIAL,
  arMunicipalPart,
  filingDeadline,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test.
const rules = partRulesForTest('AR', arMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_muni_mayor_council.independent',
    trackSet: AR_MUNI_MAYOR_COUNCIL,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The filing week ends ninety days before the general election (14-42-206(b)(1)), always a Tuesday from November 2 to 8, so it ends on a Wednesday from August 4 to 10 and opens on the Wednesday a week earlier, from July 28 to August 3; no legal holiday of the state or the nation falls in either range',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AR',
  rules,
  fixtures: AR_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov'],
  // Municipal offices are filled at nonpartisan elections unless the council asks for party
  // primaries (14-42-206(a)(1)), a local choice left to notices (D-330).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'AR',
    templateKey: 'ar-muni-first-class-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '05119',
    partisan: false,
    schedule: AR_MUNI_BIENNIAL,
    trackSet: AR_MUNI_MAYOR_COUNCIL,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const MAYOR = office({
  templateKey: 'ar-muni-first-class-mayor',
  officeTypeId: 'mayor',
  schedule: AR_MUNI_QUADRENNIAL,
  termYears: 4,
});
const TOWN_COUNCIL = office({ templateKey: 'ar-muni-town-council' });
const SECOND_CLASS_COUNCIL = office({ templateKey: 'ar-muni-second-class-council' });

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const RUNOFF_2026: ContestRef = { date: '2026-12-01', kind: 'general_runoff', party: null };

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return tracksOf(target, contest).find((t) => t.track === kind);
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('Arkansas municipal family', () => {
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
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ar.municipal.test.ts (this package reads no file).
    expect(arMunicipalPart.family).toBe('municipal');
    expect([...arMunicipalPart.schedules, ...arMunicipalPart.trackSets]).toEqual([
      'ar_muni_biennial',
      'ar_muni_quadrennial',
      'ar_muni_mayor_council',
    ]);
    for (const id of [...arMunicipalPart.schedules, ...arMunicipalPart.trackSets]) {
      expect(id.startsWith('ar_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = AR_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBe(9);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(COUNCIL, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
  });

  it('the runoff takes no papers', () => {
    expect(tracksOf(COUNCIL, RUNOFF_2026)).toEqual([]);
    expect(tracksOf(MAYOR, RUNOFF_2026)).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    expect(arMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'city-officer']);
    for (const type of arMunicipalPart.runPlanOfficeTypes) {
      const t = arMunicipalPart.runPlan(type, 'independent', '2026-07-29');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'AR');
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      const file = t.steps.find((s) => s.id === 'file_paperwork');
      expect(file?.note?.ruleCitation).toBe('Ark. Code 14-42-206(b)(1)');
      for (const kind of ['party_primary', 'nonpartisan', 'write_in'] as const) {
        expect(arMunicipalPart.runPlan(type, kind, '2026-07-29'), `${type} ${kind}`).toBeNull();
      }
      expect(arMunicipalPart.runPlan(type, null, '2026-07-29')).toBeNull();
      expect(arMunicipalPart.runPlan(type, 'independent', '2021-12-31')).toBeNull();
    }
    expect(arMunicipalPart.runPlan('county-clerk', 'independent', '2026-07-29')).toBeNull();
  });

  it('councils are elected at every general election, with a runoff four weeks later', () => {
    expect(contestsOf(COUNCIL, 2028)).toEqual([
      ['2028-11-07', 'general', null],
      ['2028-12-05', 'general_runoff', null],
    ]);
    expect(contestsOf(TOWN_COUNCIL, 2030)).toEqual([
      ['2030-11-05', 'general', null],
      ['2030-12-03', 'general_runoff', null],
    ]);
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(COUNCIL, year)).toEqual([]);
    }
    // No cited text is held for the cycles before 2022.
    expect(contestsOf(COUNCIL, 2020)).toEqual([]);
    expect(rules.contests({ office: COUNCIL, year: 2028 }).every((c) => !c.electsOutright)).toBe(
      true,
    );
  });

  it('four-year offices are elected only on their derived cycle', () => {
    // No source anchors a city's four-year election years (D-923).
    for (const year of [2026, 2028, 2030]) {
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    const onCycle = withDerivedCycle(MAYOR, fixtureDerivedCycle(2024, 4));
    expect(contestsOf(onCycle, 2028)).toEqual([
      ['2028-11-07', 'general', null],
      ['2028-12-05', 'general_runoff', null],
    ]);
    expect(contestsOf(onCycle, 2026)).toEqual([]);
    expect(contestsOf(onCycle, 2030)).toEqual([]);
    // A cycle that falls in odd years meets no general election.
    expect(contestsOf(withDerivedCycle(MAYOR, fixtureDerivedCycle(2025, 4)), 2029)).toEqual([]);
    // A two-year council keeps its cited years whatever its derived cycle.
    expect(contestsOf(withDerivedCycle(COUNCIL, fixtureDerivedCycle(2024, 4)), 2026)).toEqual([
      ['2026-11-03', 'general', null],
      ['2026-12-01', 'general_runoff', null],
    ]);
  });

  it('the petition week ends at noon ninety days before the general election', () => {
    const t = trackOf(COUNCIL, GENERAL_2026, 'independent');
    expect([
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.petitionDue?.value,
      t?.closesTime?.value,
      t?.petitionOpens?.value,
    ]).toEqual(['2026-07-29', '2026-08-05', '2026-08-05', '12:00', '2026-05-07']);
    expect(t?.closesOn.citation.citation).toBe('Ark. Code 14-42-206(b)(1)');
    expect(t?.closesTime?.citation.quote).toContain('by noon');
    expect(t?.whereToFile?.value).toBe('the county clerk');
    expect(t?.fee?.value).toEqual({ kind: 'none' });
    expect(filingDeadline(2028)).toBe('2028-08-09');
    // The 2022 handbook states no circulation period.
    const t2022 = trackOf(COUNCIL, { ...GENERAL_2026, date: '2022-11-08' }, 'independent');
    expect([t2022?.closesOn.value, t2022?.petitionOpens]).toEqual(['2022-08-10', null]);
  });

  it('no closing hour without a source', () => {
    for (const c of AR_MUNICIPAL_FIXTURES.flatMap((f) => f.cases)) {
      for (const t of tracksOf(office({ ...c.office }), c.contest)) {
        if (t.closesTime !== null) {
          expect(t.closesTime.citation.quote, c.id).toContain('noon');
        }
      }
    }
  });

  it("a petition's signatures follow the class of the city", () => {
    const at = (target: OfficeRef) => trackOf(target, GENERAL_2026, 'independent')?.signatures;
    expect(at(COUNCIL)?.value).toEqual({ kind: 'fixed', count: 30 });
    expect(at(MAYOR)?.value).toEqual({ kind: 'fixed', count: 30 });
    expect(at({ ...MAYOR, templateKey: 'ar-muni-first-class-large-mayor' })?.value).toEqual({
      kind: 'fixed',
      count: 30,
    });
    expect(at(SECOND_CLASS_COUNCIL)?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(at(TOWN_COUNCIL)?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(at(TOWN_COUNCIL)?.citation.quote).toContain('incorporated towns');
    expect(at({ ...COUNCIL, templateKey: 'some-other-key' })).toBeNull();
  });

  it('an unknown schedule or track set is refused by the part', () => {
    const holidays = (year: number) => ({ state: 'AR', year, holidays: [] });
    expect(() =>
      arMunicipalPart.contests(
        { office: office({ schedule: 'ar_muni_other' }), year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      arMunicipalPart.filingTracks(
        { office: office({ trackSet: 'ar_muni_other' }), contest: GENERAL_2026 },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('certification has no date read in a government print', () => {
    expect(rules.certificationDate({ office: COUNCIL, contest: GENERAL_2026 })).toBeNull();
  });

  it('no computed 2028 or later date in a fixture', () => {
    const text = JSON.stringify(AR_MUNICIPAL_FIXTURES);
    expect(text.match(/20(2[89]|[3-9]\d)-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});

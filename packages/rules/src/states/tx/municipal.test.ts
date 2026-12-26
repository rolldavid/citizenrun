import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_MUNICIPAL_FIXTURES } from '../../__fixtures__/tx/municipal/index.ts';
import { MUNICIPAL_OFFICES } from '../../__fixtures__/tx/municipal/offices.ts';
import { composeStateRules } from '../../compose.ts';
import {
  checkCitesStatute,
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
import { txBaseRules } from './base.ts';
import {
  TX_MUNI_CHARTER_NOVEMBER,
  TX_MUNI_CITY_YEARS,
  TX_MUNI_LOCAL_DATE,
  TX_MUNI_RUN_PLAN_FROM,
  txMunicipalPart,
} from './municipal.ts';

// Texas's base keeps its holidays (README "Rules parts" item 5), so the family test runs on them.
const holidays = (year: number) => txBaseRules.holidays(year);
const rules = partRulesForTest('TX', txMunicipalPart, holidays);
/** The base and this part composed, as the register package composes the state's module. */
const withBase = composeStateRules({
  state: 'TX',
  holidays,
  parts: [txMunicipalPart],
  base: txBaseRules,
});

// The part declares no track set (every city office files on the base's `tx_local`), so its
// fixtures hold contests only and no (track set, track) pair is exercised.
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'TX',
  rules,
  fixtures: TX_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sos.texas.gov', 'houstontx.gov', 'sa.gov', 'tcss.legis.texas.gov'],
  // City offices are nonpartisan (Election Code § 143.002): no partisan type in the family.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'TX',
    templateKey: 'houston-council-district',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '48201',
    partisan: false,
    schedule: TX_MUNI_CHARTER_NOVEMBER,
    trackSet: 'tx_local',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const HOUSTON = office({});
const SAN_ANTONIO = office({ templateKey: 'san-antonio-council-district', countyGeoid: '48029' });
const PLACEHOLDER = office({
  templateKey: 'city-governing-body',
  countyGeoid: '48027',
  schedule: TX_MUNI_LOCAL_DATE,
  termYears: null,
});

function contestsOf(rulesUnderTest: typeof rules, target: OfficeRef, year: number) {
  return rulesUnderTest.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

const NOVEMBER_2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
const NOVEMBER_2029: ContestRef = { date: '2029-11-06', kind: 'general', party: null };

describe('Texas municipal family', () => {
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
    it('declares one rule per exercised track set and track', () => {
      const pairs = TX_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
        c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
      );
      expect(pairs).toEqual([]);
      expect(declaredRules).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/tx.municipal.test.ts.
    expect(txMunicipalPart.family).toBe('municipal');
    expect([...txMunicipalPart.schedules, ...txMunicipalPart.trackSets]).toEqual([
      'tx_muni_local_date',
      'tx_muni_charter_november',
    ]);
    for (const id of [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets]) {
      expect(id.startsWith('tx_muni_'), id).toBe(true);
    }
    // No id of the base is declared again, so the state's module composes.
    for (const id of [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets]) {
      expect([...txBaseRules.schedules, ...txBaseRules.trackSets]).not.toContain(id);
    }
    expect(withBase.schedules).toEqual([...txBaseRules.schedules, ...txMunicipalPart.schedules]);
  });

  it('one track of each kind', () => {
    // The tracks come from the base's `tx_local`, read through the composed module.
    const contests = TX_MUNICIPAL_FIXTURES.flatMap((f) => f.contests);
    expect(contests.length).toBeGreaterThan(0);
    for (const c of contests) {
      const target = fixtureOffice('TX', c.office, c.id);
      for (const contest of c.expect) {
        const kinds = withBase.filingTracks({ office: target, contest }).map((t) => t.track);
        expect(kinds, c.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(txMunicipalPart.runPlanOfficeTypes).toEqual(['city-officer']);
    for (const type of txMunicipalPart.runPlanOfficeTypes) {
      const t = txMunicipalPart.runPlan(type, 'nonpartisan', '2027-06-01');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'TX');
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['register_committee', null],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(t.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
        'Tex. Elec. Code § 143.005(a)',
      );
      expect(t.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
        'Tex. Elec. Code § 143.005(c)',
      );
      for (const kind of ['party_primary', 'independent', 'write_in', null] as const) {
        expect(txMunicipalPart.runPlan(type, kind, '2027-06-01'), String(kind)).toBeNull();
      }
      expect(txMunicipalPart.runPlan(type, 'nonpartisan', '2023-08-31')).toBeNull();
      expect(t.validFrom).toBe(TX_MUNI_RUN_PLAN_FROM);
    }
    // The composed module answers a city officer from this part, and mayors and councils from the
    // base, unchanged.
    const officer = withBase.runPlan('city-officer', 'nonpartisan', '2027-06-01');
    expect(officer?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'Tex. Elec. Code § 143.005(c)',
    );
    for (const type of ['mayor', 'city-council']) {
      expect(withBase.runPlan(type, 'nonpartisan', '2027-06-01')).toEqual(
        txBaseRules.runPlan(type, 'nonpartisan', '2027-06-01'),
      );
    }
    expect(txMunicipalPart.runPlan('county-clerk', 'nonpartisan', '2027-06-01')).toBeNull();
  });

  it('a governing body whose city sets its day has no contest', () => {
    // Local Gov't Code §§ 22.003, 23.023(a), 24.023(b) and 26.042 (P6 item 9: no fixture).
    for (const year of [2024, 2025, 2026, 2027, 2028, 2029]) {
      expect(contestsOf(rules, PLACEHOLDER, year)).toEqual([]);
    }
    expect(rules.certificationDate({ office: PLACEHOLDER, contest: NOVEMBER_2027 })).toBeNull();
  });

  it("Houston's offices are elected every fourth November from 2023", () => {
    expect(
      [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2031].map((y) => contestsOf(rules, HOUSTON, y)),
    ).toEqual([
      [['2023-11-07', 'general', null]],
      [],
      [],
      [],
      [['2027-11-02', 'general', null]],
      [],
      [],
      [['2031-11-04', 'general', null]],
    ]);
    // The cycle is cited from 2023, the first year whose results the fixtures reproduce.
    expect(contestsOf(rules, HOUSTON, 2019)).toEqual([]);
    expect(rules.contests({ office: HOUSTON, year: 2027 })[0]?.dateCitation.sourceUrl).toBe(
      'https://www.houstontx.gov/council/',
    );
    expect(rules.contests({ office: HOUSTON, year: 2027 })[0]?.electsOutright).toBe(false);
  });

  it("San Antonio's next general is the one its clerk names, and none after it is known", () => {
    expect(
      [2025, 2026, 2027, 2028, 2029, 2031, 2033].map((y) => contestsOf(rules, SAN_ANTONIO, y)),
    ).toEqual([[], [], [], [], [['2029-11-06', 'general', null]], [], []]);
  });

  it("Dallas's mayor and council districts vote on the odd-year November date beginning November 2, 2027", () => {
    const dallasCouncil = office({
      templateKey: 'dallas-council',
      countyGeoid: '48113',
      termYears: 2,
    });
    const dallasMayor = office({
      templateKey: 'dallas-mayor',
      officeTypeId: 'mayor',
      countyGeoid: '48113',
      termYears: 4,
    });
    expect([2026, 2027, 2028, 2029, 2031].map((y) => contestsOf(rules, dallasCouncil, y))).toEqual([
      [],
      [['2027-11-02', 'general', null]],
      [],
      [['2029-11-06', 'general', null]],
      [['2031-11-04', 'general', null]],
    ]);
    expect([2026, 2027, 2028, 2029, 2031].map((y) => contestsOf(rules, dallasMayor, y))).toEqual([
      [],
      [['2027-11-02', 'general', null]],
      [],
      [],
      [['2031-11-04', 'general', null]],
    ]);
    const [track] = withBase.filingTracks({ office: dallasCouncil, contest: NOVEMBER_2027 });
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime?.value,
    ]).toEqual(['nonpartisan', '2027-07-17', '2027-08-16', '17:00']);
  });

  it('a key no table names is elected only in its derived cycle (D-923, D-942)', () => {
    const other = office({ templateKey: 'fort-worth-council-district' });
    expect(contestsOf(rules, other, 2027)).toEqual([]);
    const derivedCitation = {
      citation: 'result-derived',
      sourceUrl: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
      quote: 'derived',
      validFrom: '2021-01-01',
      validTo: null,
    };
    const derived = office({
      templateKey: 'fort-worth-council-district',
      derivedCycle: { first: 2025, every: 2, citation: derivedCitation },
    });
    expect([2025, 2026, 2027].map((y) => contestsOf(rules, derived, y))).toEqual([
      [['2025-11-04', 'general', null]],
      [],
      [['2027-11-02', 'general', null]],
    ]);
    expect(rules.contests({ office: derived, year: 2027 })[0]?.dateCitation).toBe(derivedCitation);
    expect(TX_MUNI_CITY_YEARS.map((c) => c.prefix)).toEqual([
      'houston-',
      'san-antonio-',
      'dallas-council',
      'dallas-mayor',
    ]);
  });

  it('filing follows the base rule for city offices', () => {
    // The Secretary of State's 2027 dates (first day Saturday 17 July, last day Monday 16 August
    // 2027 at 5:00 p.m.) and the City Clerk's 2029 dates (filings "begin Saturday, July 21, 2029
    // and end Monday, August 20, 2029"), through the composed module.
    const houston = fixtureOffice('TX', MUNICIPAL_OFFICES.houstonMayor, 'houston');
    const [h] = withBase.filingTracks({ office: houston, contest: NOVEMBER_2027 });
    expect([h?.track, h?.opensOn?.value, h?.closesOn.value, h?.closesTime?.value]).toEqual([
      'nonpartisan',
      '2027-07-17',
      '2027-08-16',
      '17:00',
    ]);
    const sa = fixtureOffice('TX', MUNICIPAL_OFFICES.sanAntonioMayor, 'san-antonio');
    const [s] = withBase.filingTracks({ office: sa, contest: NOVEMBER_2029 });
    expect([s?.opensOn?.value, s?.closesOn.value]).toEqual(['2029-07-21', '2029-08-20']);
    expect(s?.whereToFile?.value).toBe('the city secretary');
  });

  it('no closing hour without a source', () => {
    for (const c of TX_MUNICIPAL_FIXTURES.flatMap((f) => f.contests)) {
      const target = fixtureOffice('TX', c.office, c.id);
      for (const contest of c.expect) {
        for (const t of withBase.filingTracks({ office: target, contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('certification is the last day of the local canvass', () => {
    // § 67.003(b): the 11th day after 2 November 2027 is Saturday 13 November; § 1.006(a) moves it
    // to Monday 15 November. The 11th day after 7 November 2023 is Saturday 18 November, moved to
    // Monday 20 November. The 11th day after 6 November 2029 is Saturday 17 November, moved to
    // Monday 19 November.
    expect(rules.certificationDate({ office: HOUSTON, contest: NOVEMBER_2027 })?.value).toBe(
      '2027-11-15',
    );
    expect(
      rules.certificationDate({
        office: HOUSTON,
        contest: { date: '2023-11-07', kind: 'general', party: null },
      })?.value,
    ).toBe('2023-11-20');
    expect(rules.certificationDate({ office: SAN_ANTONIO, contest: NOVEMBER_2029 })?.value).toBe(
      '2029-11-19',
    );
    expect(
      rules.certificationDate({ office: HOUSTON, contest: NOVEMBER_2027 })?.citation.citation,
    ).toBe('Tex. Elec. Code § 67.003(b)');
    // An even year's general day: the 14th day after 3 November 2026 is Tuesday 17 November.
    const even = rules.certificationDate({
      office: HOUSTON,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect([even?.value, even?.citation.citation]).toEqual([
      '2026-11-17',
      'Tex. Elec. Code § 67.003(c)',
    ]);
    expect(
      rules.certificationDate({
        office: HOUSTON,
        contest: { date: '2027-12-11', kind: 'general_runoff', party: null },
      }),
    ).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // Every fixture date is a date its document prints: 11/7/2023 (Houston's results), November 2,
    // 2027 (the Secretary of State) and November 6, 2029 (San Antonio's City Clerk).
    const dates = JSON.stringify(TX_MUNICIPAL_FIXTURES).match(/20\d\d-\d\d-\d\d/g) ?? [];
    expect([...new Set(dates)].filter((d) => !d.startsWith('2026-12-09')).sort()).toEqual([
      '2023-11-07',
      '2027-11-02',
      '2029-11-06',
    ]);
  });
});

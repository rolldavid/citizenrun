import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  VT_COUNTIES_FIXTURES,
  VT_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/vt/counties/index.ts';
import {
  COUNTY_OFFICES,
  HIGH_BAILIFF,
  SHERIFF,
  STATES_ATTORNEY,
  inCounty,
} from '../../__fixtures__/vt/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/vt/counties/offices.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  VT_COUNTY_FOUR_YEAR,
  VT_COUNTY_PARTISAN,
  VT_COUNTY_RUN_PLAN_TYPES,
  VT_COUNTY_TWO_YEAR,
  vtCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('VT', vtCountiesPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'vt.vt_county_partisan.party_primary',
    trackSet: VT_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The petitions open on the fourth Monday in April (April 22 to 28) and close on the fourth Thursday after the first Monday in May (May 25 to 31); no federal legal public holiday and no Vermont legal holiday falls on a Monday in late April or on a Thursday in late May.',
    },
  },
  {
    id: 'vt.vt_county_partisan.independent',
    trackSet: VT_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The statements open on the fourth Monday in April (April 22 to 28) and close on the Thursday before the second Tuesday in August (August 3 to 9); no federal legal public holiday and no Vermont legal holiday (Bennington Battle Day is August 16) falls on those days.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['outside.vermont.gov', 'sos.vermont.gov', 'legislature.vermont.gov'],
  partisanOfficeTypes: COUNTY_OFFICES.map((office) => office.officeTypeId),
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('VT', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function electedYears(fixture: FixtureOffice): number[] {
  return [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

const PRIMARY_2026: ContestRef = { date: '2026-08-11', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Vermont counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('no case needs the state test', () => {
    expect(VT_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's vt.counties test checks that the fragment names each id.
    expect(vtCountiesPart.family).toBe('counties');
    expect(vtCountiesPart.schedules).toEqual([VT_COUNTY_FOUR_YEAR, VT_COUNTY_TWO_YEAR]);
    expect(vtCountiesPart.trackSets).toEqual([VT_COUNTY_PARTISAN]);
    for (const id of [...vtCountiesPart.schedules, ...vtCountiesPart.trackSets]) {
      expect(id.startsWith('vt_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of VT_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(kinds, fixtureCase.id).toHaveLength(1);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(vtCountiesPart.runPlanOfficeTypes).toEqual(VT_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of VT_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-05-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'VT');
        }).not.toThrow();
      }
      for (const track of [null, 'nonpartisan', 'write_in', 'incumbent'] as const) {
        expect(rules.runPlan(officeTypeId, track, '2026-05-01')).toBeNull();
      }
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-05-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('sheriff', 'party_primary', '2026-05-01');
    const independent = rules.runPlan('district-attorney', 'independent', '2026-05-01');
    for (const template of [party, independent]) {
      expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    }
    expect(party?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '17 V.S.A. § 2361(c)',
    );
    expect(party?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '17 V.S.A. § 2357(b)',
    );
    expect(independent?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '17 V.S.A. § 2401(a)',
    );
  });

  it('the primary petition deadline', () => {
    // The 2026 forms: no sooner than Monday, April 27, 2026; by 5:00 p.m. on Thursday, May 28.
    const primary = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect([
      primary.opensOn?.value,
      primary.closesOn.value,
      primary.closesTime?.value,
      primary.petitionDue?.value,
    ]).toEqual(['2026-04-27', '2026-05-28', '17:00', '2026-05-28']);
    expect(primary.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
    expect(primary.whereToFile?.value).toBe('the county clerk');
    expect(primary.closesOn.citation.citation).toBe('17 V.S.A. §§ 2356(a), 2103(13)');
    // The independent statement of the same cycle: the Thursday before the primary.
    const independent = trackOf(SHERIFF, GENERAL_2026, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2026-04-27',
      '2026-08-06',
    ]);
    expect(independent.whereToFile?.value).toBe('the Secretary of State');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
  });

  it('no closing hour without a source', () => {
    for (const fixture of VT_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
          }
        }
      }
    }
  });

  it('county officers follow their term', () => {
    // Vt. Const. ch. II, § 50: four-year terms, elected in 2022 and 2026; § 43: the high bailiff
    // biennially.
    expect(electedYears(SHERIFF)).toEqual([2022, 2026, 2030]);
    expect(electedYears(STATES_ATTORNEY)).toEqual([2022, 2026, 2030]);
    expect(electedYears(HIGH_BAILIFF)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    const contests = rules.contests({ office: office(SHERIFF, 'c'), year: 2026 });
    expect(refs(contests)).toEqual([
      { date: '2026-08-11', kind: 'primary', party: 'democratic' },
      { date: '2026-08-11', kind: 'primary', party: 'progressive' },
      { date: '2026-08-11', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('17 V.S.A. § 2351');
    expect(contests.at(-1)?.dateCitation.citation).toBe('17 V.S.A. § 2103(15)');
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(SHERIFF, 'other'), schedule: 'vt_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('write-in candidates file nothing for a county office', () => {
    for (const contest of [PRIMARY_2026, GENERAL_2026]) {
      const kinds = rules
        .filingTracks({ office: office(HIGH_BAILIFF, 'w'), contest })
        .map((track) => track.track);
      expect(kinds).not.toContain('write_in');
    }
  });

  it('county pay follows 32 V.S.A. §§ 1182 and 1183', () => {
    const pay = (fixture: FixtureOffice, county: string, year: number) =>
      rules.countyPay({ office: office(inCounty(fixture, county), 'pay'), year })?.value
        .amountCents ?? null;
    expect(pay(SHERIFF, '50007', 2026)).toBe(12_053_900);
    expect(pay(SHERIFF, '50001', 2026)).toBe(11_390_200);
    expect(pay(SHERIFF, '50001', 2027)).toBe(12_287_300);
    expect(pay(STATES_ATTORNEY, '50007', 2026)).toBe(16_107_600);
    expect(pay(STATES_ATTORNEY, '50009', 2026)).toBe(11_555_700);
    expect(pay(STATES_ATTORNEY, '50013', 2028)).toBe(12_364_400);
    expect(pay(STATES_ATTORNEY, '50027', 2026)).toBe(15_407_100);
    // No salary for the high bailiff (fees, 24 V.S.A. § 332), none before the amounts read.
    expect(pay(HIGH_BAILIFF, '50007', 2026)).toBeNull();
    expect(pay(SHERIFF, '50007', 2025)).toBeNull();
    expect(pay(SHERIFF, '33001', 2026)).toBeNull();
    const sheriff = rules.countyPay({ office: office(SHERIFF, 'cite'), year: 2026 });
    expect(sheriff?.value.period).toBe('year');
    expect(sheriff?.citation.citation).toBe('32 V.S.A. § 1182(a)');
  });

  it('matches only the probate office in each of the fourteen counties', () => {
    const probate = {
      ...office(SHERIFF, 'judges'),
      officeTypeId: 'trial-judge',
      templateKey: 'probate-judge',
    };
    const pay = (office: OfficeRef, asOf = '2026-12-20') =>
      rules.countyPay({ office, year: Number(asOf.slice(0, 4)), asOf });
    const counties = Array.from({ length: 14 }, (_, i) => ({
      ...probate,
      countyGeoid: String(50001 + 2 * i),
    }));
    expect(counties.map((row) => pay(row)?.value.amountCents)).toEqual([
      8383600, 10598000, 7434800, 17686600, 2077000, 8383600, 2077000, 5852600, 6959800, 6801700,
      15027200, 11546900, 9332600, 12654500,
    ]);
    expect(pay(probate, '2027-01-10')?.value.amountCents).toBe(18_040_300);
    expect(pay(probate, '2027-07-11')?.value.amountCents).toBe(18_924_300);
    expect(pay({ ...probate, templateKey: 'assistant-judges' })).toBeNull();
    expect(pay({ ...probate, officeTypeId: 'sheriff' })).toBeNull();
    expect(pay({ ...probate, jurisdictionKind: 'city' })).toBeNull();
    expect(pay({ ...probate, state: 'NH' })).toBeNull();
    for (const countyGeoid of [null, '50000', '50004', '50029', '33001'])
      expect(pay({ ...probate, countyGeoid })).toBeNull();
    for (const asOf of ['2026-07-11', '2026-11-31', '2027-02-29'])
      expect(pay(probate, asOf)).toBeNull();
    expect(pay(probate, '2028-01-01')?.value.amountCents).toBe(18_924_300);
    expect(rules.countyPay({ office: probate, year: 2027, asOf: '2026-12-31' })).toBeNull();
  });

  it('matches the January State’s Attorney column without losing the part-time counties', () => {
    const pay = (county: string) =>
      rules.countyPay({
        office: office(inCounty(STATES_ATTORNEY, county), 'rates'),
        year: 2027,
        asOf: '2027-01-10',
      });
    expect(pay('50007')?.value.amountCents).toBe(16_429_800);
    expect(pay('50009')?.value.amountCents).toBe(11_786_800);
    expect(pay('50013')?.value.amountCents).toBe(11_786_800);
    expect(pay('50023')?.value.amountCents).toBe(15_715_200);
    expect(pay('50023')?.citation.quote).toContain('Washington $154,071 $157,152 $164,852');
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({ office: office(SHERIFF, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2027 or 2028 date in any fixture: the published calendars stop at 2026 (D-380).
    for (const fixture of VT_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

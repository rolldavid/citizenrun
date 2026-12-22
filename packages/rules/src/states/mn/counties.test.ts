import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_COUNTIES_FIXTURES } from '../../__fixtures__/mn/counties/index.ts';
import { COUNTY_COMMISSIONER, COUNTY_SHERIFF } from '../../__fixtures__/mn/counties/offices.ts';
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
  MN_COUNTY_COMMISSION,
  MN_COUNTY_NONPARTISAN,
  MN_COUNTY_OFFICERS,
  MN_COUNTY_RUN_PLAN_TYPES,
  mnCountiesPart,
} from './counties.ts';

const rules = partRulesForTest('MN', mnCountiesPart);

// The filing period is 84 to 70 days before the state primary, the second Tuesday in August
// (Minn. Stat. 204B.09, subd. 1(a); 204D.03, subd. 1): the primary falls on August 8 to 14, so the
// period opens on a Tuesday from May 16 to 22 and closes on a Tuesday from May 30 to June 5. The
// write-in request closes on the 7th day before the general election (a Tuesday from October 26
// to November 1) through 2024 and on the 19th day (a Thursday from October 14 to 20) from 2025,
// and opens with the filing period (subd. 3(a)). No holiday of Minn. Stat. 645.44, subd. 5, or of
// the federal list falls on those weekdays in those ranges (Memorial Day is a Monday; Juneteenth,
// Independence Day and Veterans Day lie outside them; Indigenous Peoples Day is a Monday).
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_county_nonpartisan.nonpartisan',
    trackSet: MN_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The period opens 84 and closes 70 days before the second Tuesday in August: Tuesdays from May 16 to June 5, on which no state or federal holiday falls.',
    },
  },
  {
    id: 'mn.mn_county_nonpartisan.write_in',
    trackSet: MN_COUNTY_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The request opens 84 days before the primary (a Tuesday from May 16 to 22) and closes on the 7th day (a Tuesday from October 26 to November 1) or the 19th day (a Thursday from October 14 to 20) before the general election: no holiday falls on them.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mn.gov', 'revisor.mn.gov'],
  // Every county office is nonpartisan (Minn. Stat. 200.02, subd. 28).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: typeof COUNTY_SHERIFF, id: string): OfficeRef {
  return fixtureOffice('MN', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function primaryOf(year: number): ContestRef {
  const primary = rules
    .contests({ office: office(COUNTY_SHERIFF, 'primary'), year })
    .find((c) => c.kind === 'primary');
  if (primary === undefined) {
    throw new Error(`no ${String(year)} primary`);
  }
  return { date: primary.date, kind: primary.kind, party: primary.party };
}

function track(contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(COUNTY_SHERIFF, 'tracks'), contest })
    .find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

describe('Minnesota counties family rules', () => {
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

  it('ids carry the family prefix', () => {
    expect(mnCountiesPart.family).toBe('counties');
    expect(mnCountiesPart.schedules).toEqual([MN_COUNTY_OFFICERS, MN_COUNTY_COMMISSION]);
    expect(mnCountiesPart.trackSets).toEqual([MN_COUNTY_NONPARTISAN]);
    for (const id of mnCountiesPart.schedules) {
      expect(id.startsWith('mn_county_'), id).toBe(true);
    }
    for (const id of mnCountiesPart.trackSets) {
      expect(id.startsWith('mn_county_'), id).toBe(true);
    }
    // That the fragment names each of them is checked by the family's expansion test.
  });

  it('one track of each kind', () => {
    for (const fixture of MN_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('MN', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(
      rules
        .filingTracks({ office: office(COUNTY_SHERIFF, 'p'), contest: primaryOf(2026) })
        .map((t) => t.track),
    ).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(mnCountiesPart.runPlanOfficeTypes).toEqual(MN_COUNTY_RUN_PLAN_TYPES);
    const steps = [
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ];
    for (const type of MN_COUNTY_RUN_PLAN_TYPES) {
      for (const kind of ['nonpartisan', 'write_in'] as const) {
        for (const on of ['2022-05-17', '2024-05-21', '2026-01-15']) {
          const template = rules.runPlan(type, kind, on);
          if (template === null) {
            throw new Error(`no ${kind} run plan for ${type} on ${on}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'MN');
          }).not.toThrow();
          expect(template.steps.map((s) => s.id)).toEqual(steps);
          expect(template.steps.map((s) => s.anchor)).toEqual([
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
    // The written request's own text in each version: the 7th day through 2024, the 19th from 2025.
    expect(rules.runPlan('sheriff', 'write_in', '2024-05-21')?.steps[3]?.note?.quote).toContain(
      'the seventh day before the general election',
    );
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')?.steps[3]?.note?.quote).toContain(
      'the 19th day before the general election',
    );
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2021-12-31')).toBeNull();
    expect(rules.runPlan('mayor', 'nonpartisan', '2026-01-15')).toBeNull();
  });

  it('the 2026 primary filing period', () => {
    const affidavit = track(primaryOf(2026), 'nonpartisan');
    expect(affidavit.opensOn?.value).toBe('2026-05-19');
    expect(affidavit.closesOn.value).toBe('2026-06-02');
    expect(affidavit.closesTime?.value).toBe('17:00');
    expect(affidavit.withdrawalDeadline?.value).toBe('2026-06-04');
    expect(affidavit.whereToFile?.citation.citation).toBe('Minn. Stat. 204B.09, subd. 1(d)');
    expect(affidavit.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(affidavit.signatures?.value).toEqual({ kind: 'none' });
    expect(affidavit.signatures?.citation.citation).toBe('Minn. Stat. 204B.03');
  });

  it('the windows count back from the election', () => {
    // Worked by hand: 9 August 2022 less 84 and 70 days is 17 and 31 May; 13 August 2024 gives
    // 21 May and 4 June; 11 August 2026 gives 19 May and 2 June.
    const cases = [
      [2022, '2022-08-09', '2022-05-17', '2022-05-31'],
      [2024, '2024-08-13', '2024-05-21', '2024-06-04'],
      [2026, '2026-08-11', '2026-05-19', '2026-06-02'],
    ] as const;
    for (const [year, primary, opens, closes] of cases) {
      const contest: ContestRef = { date: primary, kind: 'primary', party: null };
      if (year !== 2024) {
        expect(primaryOf(year)).toEqual(contest);
      }
      const affidavit = track(contest, 'nonpartisan');
      expect([affidavit.opensOn?.value, affidavit.closesOn.value]).toEqual([opens, closes]);
    }
  });

  it('write-in requests are a track', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const writeIn = track(general, 'write_in');
    // 3 November 2026 less 19 days; 5 November 2024 less 7 days.
    expect(writeIn.closesOn.value).toBe('2026-10-15');
    expect(writeIn.opensOn?.value).toBe('2026-05-19');
    expect(writeIn.closesOn.citation.citation).toBe('Minn. Stat. 204B.09, subd. 3(a)');
    const earlier = track({ date: '2024-11-05', kind: 'general', party: null }, 'write_in');
    expect(earlier.closesOn.value).toBe('2024-10-29');
    expect(earlier.closesOn.citation.sourceUrl).toBe(
      'https://www.revisor.mn.gov/statutes/2024/cite/204B.09',
    );
  });

  it('the petition in lieu of the fee is an alternative', () => {
    const affidavit = track(primaryOf(2026), 'nonpartisan');
    expect(affidavit.alternatives).toHaveLength(1);
    expect(affidavit.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(affidavit.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 500 });
    expect(affidavit.alternatives[0]?.signatures.citation.citation).toBe(
      'Minn. Stat. 204B.11, subd. 2(c)',
    );
  });

  it('county officers are elected every fourth year from 1918', () => {
    const sheriff = office(COUNTY_SHERIFF, 'years');
    const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
      (year) => rules.contests({ office: sheriff, year }).length > 0,
    );
    expect(years).toEqual([2022, 2026, 2030]);
    expect(refs(rules.contests({ office: sheriff, year: 2030 }))).toEqual([
      { date: '2030-08-13', kind: 'primary', party: null },
      { date: '2030-11-05', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: sheriff, year: 2030 })[1]?.dateCitation.citation).toBe(
      'Minn. Stat. 382.01',
    );
    expect(() => rules.contests({ office: sheriff, year: 2021 })).toThrow(RangeError);
  });

  it("the county board's districts have no years of the state's", () => {
    const board = office(COUNTY_COMMISSIONER, 'board');
    for (const year of [2022, 2024, 2026, 2028]) {
      expect(rules.contests({ office: board, year })).toEqual([]);
    }
  });

  it('the county canvass certifies the general election', () => {
    const sheriff = office(COUNTY_SHERIFF, 'canvass');
    const [primary, general] = rules.contests({ office: sheriff, year: 2026 });
    if (primary === undefined || general === undefined) {
      throw new Error('no 2026 contests');
    }
    expect(rules.certificationDate({ office: sheriff, contest: primary })).toBeNull();
    // The eighth day after 3 November 2026; the tenth after 8 November 2022.
    expect(rules.certificationDate({ office: sheriff, contest: general })?.value).toBe(
      '2026-11-11',
    );
    expect(
      rules.certificationDate({
        office: sheriff,
        contest: { date: '2022-11-08', kind: 'general', party: null },
      })?.value,
    ).toBe('2022-11-18');
  });

  it('no computed date in a fixture', () => {
    const text = JSON.stringify(MN_COUNTIES_FIXTURES);
    expect(text).not.toMatch(/2027-07-(1[3-9]|2[0-7])/);
    expect(text).not.toMatch(/2028-/);
  });
});

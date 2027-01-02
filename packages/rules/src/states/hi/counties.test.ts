import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  HI_COUNTIES_FIXTURES,
  HI_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/hi/counties/index.ts';
import {
  COUNTY_OFFICES,
  HAWAII_COUNCIL,
  HONOLULU_PROSECUTOR,
  KAUAI_COUNCIL,
  MAUI_COUNCIL_EAST_MAUI,
  MAUI_MAYOR,
} from '../../__fixtures__/hi/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/hi/counties/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  HI_COUNTY_HAWAII,
  HI_COUNTY_HONOLULU,
  HI_COUNTY_KAUAI,
  HI_COUNTY_MAUI,
  HI_COUNTY_NONPARTISAN,
  HI_COUNTY_RUN_PLAN_TYPES,
  hiCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('HI', hiCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(HI_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = HI_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'hi.hi_county_nonpartisan.nonpartisan',
    trackSet: HI_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    // HRS § 12-2.5 makes the papers available from the first working day of February. February 1,
    // 2026 was a Sunday, and the 2026 manual publishes the opening as Monday, February 2.
    rolled: {
      caseId: 'hi-2026-primary-hawaii-county-council',
      field: 'opensOn',
      unrolled: '2026-02-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'HI',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['elections.hawaii.gov', 'data.capitol.hawaii.gov'],
  // Every county office is nonpartisan (HRS § 12-6 nomination papers, county charters), so the
  // party-primary and independent filer cases of PIPE-rules-fixtures rule 2 do not apply.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('HI', fixture, id);
}

function primaryOf(year: number): ContestRef {
  const found = rules
    .contests({ office: office(HAWAII_COUNCIL, 'primary'), year })
    .find((contest) => contest.kind === 'primary');
  if (found === undefined) {
    throw new Error(`no primary in ${String(year)}`);
  }
  return { date: found.date, kind: found.kind, party: found.party };
}

function trackOf(fixture: FixtureOffice, contest: ContestRef) {
  const tracks = rules.filingTracks({ office: office(fixture, 'tracks'), contest });
  expect(tracks.map((track) => track.track)).toEqual(['nonpartisan']);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error(`no track for ${contest.date}`);
  }
  return track;
}

function allCases() {
  return HI_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Hawaii counties family rules', () => {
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
    expect(HI_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(hiCountiesPart.family).toBe('counties');
    expect(hiCountiesPart.schedules).toEqual([
      HI_COUNTY_HAWAII,
      HI_COUNTY_MAUI,
      HI_COUNTY_KAUAI,
      HI_COUNTY_HONOLULU,
    ]);
    expect(hiCountiesPart.trackSets).toEqual([HI_COUNTY_NONPARTISAN]);
    // The pipeline's hi.counties test checks that the fragment names each id.
    for (const id of [...hiCountiesPart.schedules, ...hiCountiesPart.trackSets]) {
      expect(id.startsWith('hi_county_'), id).toBe(true);
    }
    expect(hiCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      expect(kinds, fixtureCase.id).not.toContain('write_in');
    }
  });

  it('a county primary can elect', () => {
    // County of Hawaii: a majority at the first special election elects (Charter § 13-27, as the
    // Office of Elections' manual prints it).
    const hawaii = rules.contests({ office: office(HAWAII_COUNCIL, 'hawaii'), year: 2026 });
    expect(hawaii.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-08-08', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(hawaii[0]?.dateCitation.citation).toContain('Hawaii County Charter art. XIII, § 13-27');
    expect(hawaii[0]?.dateCitation.quote).toContain('receives a majority of the votes cast');
    expect(hawaii[1]?.dateCitation.citation).toBe('Haw. Const. art. II, § 8');
    // The City and County of Honolulu's prosecuting attorney: a majority at the first special
    // election elects (Revised Charter § 13-116(2)(c)).
    const honolulu = rules.contests({ office: office(HONOLULU_PROSECUTOR, 'hnl'), year: 2024 });
    expect(honolulu.map((c) => [c.date, c.kind, c.electsOutright])).toEqual([
      ['2024-08-10', 'primary', true],
      ['2024-11-05', 'general', false],
    ]);
    expect(honolulu[0]?.dateCitation.citation).toBe(
      'Revised Charter of the City and County of Honolulu § 13-116(2)(c)',
    );
    // Maui and Kauai: the primary narrows the field and elects no majority winner.
    for (const fixture of [MAUI_MAYOR, MAUI_COUNCIL_EAST_MAUI, KAUAI_COUNCIL]) {
      const contests = rules.contests({ office: office(fixture, 'narrow'), year: 2026 });
      expect(
        contests.map((c) => [c.kind, c.electsOutright]),
        fixture.templateKey,
      ).toEqual([
        ['primary', false],
        ['general', false],
      ]);
      expect(contests[0]?.dateCitation.citation).toBe('HRS § 12-2');
    }
  });

  it('every even year has the primary and the general; odd years none', () => {
    const years = (fixture: FixtureOffice) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2029, 2030].filter(
        (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
      );
    for (const fixture of COUNTY_OFFICES) {
      expect(years(fixture), fixture.templateKey).toEqual([2022, 2024, 2026, 2030]);
    }
    // The second Saturday of August (HRS § 12-2): 10 August 2030.
    expect(rules.contests({ office: office(KAUAI_COUNCIL, 'y'), year: 2030 })[0]?.date).toBe(
      '2030-08-10',
    );
    expect(() => rules.contests({ office: office(HAWAII_COUNCIL, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(HAWAII_COUNCIL, 'other'), schedule: 'hi_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the nomination deadline hour', () => {
    const track = trackOf(MAUI_MAYOR, primaryOf(2026));
    expect(track.closesOn.value).toBe('2026-06-02');
    expect(track.closesTime?.value).toBe('16:30');
    expect(track.closesTime?.citation.citation).toBe('HRS § 12-6(a)');
    expect(track.closesTime?.citation.quote).toContain(
      'not later than 4:30 p.m. on the first Tuesday in June',
    );
    expect(track.whereToFile?.value).toBe('the county clerk');
    expect(track.withdrawalDeadline?.value).toBe('2026-06-03');
    expect(track.withdrawalDeadline?.citation.citation).toBe('HRS § 11-117(a)');
  });

  it('papers open on the first working day of the month HRS § 12-2.5 names', () => {
    // March in 2022 (L 2021, c 14, § 4); February after the reenactment of 9 November 2022.
    const march = trackOf(HAWAII_COUNCIL, primaryOf(2022)).opensOn;
    expect(march?.value).toBe('2022-03-01');
    expect(march?.citation.quote).toContain('first working day of March');
    expect(march?.citation.validTo).toBe('2022-11-08');
    const february = trackOf(HAWAII_COUNCIL, primaryOf(2026)).opensOn;
    expect(february?.value).toBe('2026-02-02');
    expect(february?.citation.quote).toContain('first working day of February');
    // February 1, 2030 is a Friday.
    expect(trackOf(HAWAII_COUNCIL, primaryOf(2030)).opensOn?.value).toBe('2030-02-01');
  });

  it('fees, signatures and the text in force from 2028', () => {
    const mayor = trackOf(MAUI_MAYOR, primaryOf(2026));
    expect(mayor.fee?.value).toEqual({ kind: 'fixed', cents: 50_000 });
    expect(mayor.fee?.citation.citation).toBe('HRS § 12-6(c)(3)');
    const council = trackOf(KAUAI_COUNCIL, primaryOf(2026));
    expect(council.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
    expect(council.signatures?.value).toEqual({ kind: 'fixed', count: 15 });
    expect(council.signatures?.citation.citation).toBe('HRS § 12-5(b)');
    expect(council.alternatives).toHaveLength(1);
    expect(council.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(council.alternatives[0]?.signatures.value).toEqual({
      kind: 'percent_of_registered',
      percent: 0.5,
    });
    expect(council.alternatives[0]?.signatures.citation.citation).toBe('HRS § 12-6(f)');
    expect(council.petitionDue).toBeNull();
    // L 2025, c 194 rewrites § 12-6(a) from 1 January 2028; the first Tuesday of June 2030 is the 4th.
    const later = trackOf(KAUAI_COUNCIL, primaryOf(2030));
    expect(later.closesOn.value).toBe('2030-06-04');
    expect(later.closesOn.citation.validFrom).toBe('2028-01-01');
    expect(later.closesOn.citation.quote).toContain('no later than 4:30 p.m.');
  });

  it('the general has no filing of its own', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: office(HAWAII_COUNCIL, 'g'), contest: general })).toEqual(
      [],
    );
    expect(
      rules.certificationDate({ office: office(HAWAII_COUNCIL, 'c'), contest: general })?.value,
    ).toBe('2026-11-24');
    expect(
      rules.certificationDate({ office: office(HAWAII_COUNCIL, 'c'), contest: primaryOf(2026) }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(hiCountiesPart.runPlanOfficeTypes).toEqual(HI_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of HI_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2026-01-15', '2026-08-01', '2030-03-01']) {
        const template = rules.runPlan(officeTypeId, 'nonpartisan', on);
        if (template === null) {
          throw new Error(`no nonpartisan run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'HI');
        }).not.toThrow();
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a nonpartisan county filer', () => {
    const plan = rules.runPlan('county-commission', 'nonpartisan', '2026-02-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'closes_on'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['register_committee', 'always', null],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const note = (id: string) => plan?.steps.find((s) => s.id === id)?.note;
    expect(note('collect_signatures')?.ruleCitation).toBe('HRS § 12-6(a)');
    expect(note('prepare_declaration')?.ruleCitation).toBe('HRS § 12-5(b)');
    expect(note('register_committee')?.ruleCitation).toBe('HRS § 11-321(d)');
    expect(note('choose_ballot_line')?.quote).toContain('nonpartisan special contests');
    expect(plan?.validFrom).toBe('2022-01-01');
    expect(rules.runPlan('county-commission', 'nonpartisan', '2030-03-01')?.validFrom).toBe(
      '2028-01-01',
    );
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of HI_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

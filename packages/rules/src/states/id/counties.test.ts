import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ID_COUNTIES_FIXTURES,
  ID_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/id/counties/index.ts';
import {
  ASSESSOR,
  CLERK,
  COMMISSION,
  CORONER,
  PROSECUTOR,
  SHERIFF,
  TREASURER,
} from '../../__fixtures__/id/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/id/counties/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ID_COUNTY_COMMISSION,
  ID_COUNTY_OFFICER,
  ID_COUNTY_PARTISAN,
  ID_COUNTY_RUN_PLAN_TYPES,
  idCountiesPart,
  idahoCommissionerTermEndYear,
  idahoCommissionerTermYears,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ID', idCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ID_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ID_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'id.id_county_partisan.party_primary',
    trackSet: ID_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Idaho Code 34-704 opens the declaration on the twelfth Monday and closes it on the tenth Friday before the primary, the third Tuesday in May (May 15 to 21): a Monday from February 26 to March 4 and a Friday from March 9 to 15. No holiday of Idaho Code 73-108 or of the federal list falls on those weekdays in those ranges (Washington’s Birthday is February 15 to 21).',
    },
  },
  {
    id: 'id.id_county_partisan.independent',
    trackSet: ID_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Idaho Code 34-708(2) puts the independent declaration and its petition in the period of 34-704: a Monday from February 26 to March 4 and a Friday from March 9 to 15 before the May primary. No holiday of Idaho Code 73-108 or of the federal list falls on those weekdays in those ranges.',
    },
  },
  {
    id: 'id.id_county_partisan.write_in',
    trackSet: ID_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-702A fixes the declaration of intent on a Friday: the eighth (March 23 to 29) and, from 2023 Idaho Sess. Laws ch. 249, the ninth (March 16 to 22) Friday before the primary, and the eighth (September 10 to 16) or ninth (September 3 to 9) Friday before the general. No holiday of Idaho Code 73-108 or of the federal list falls on a Friday in those ranges.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'ID',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.idaho.gov', 'voteidaho.gov', 'legislature.idaho.gov'],
  partisanOfficeTypes: [...ID_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ID', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-05-21', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

function allCases() {
  return ID_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

function yearsOf(fixture: FixtureOffice, years: readonly number[]): number[] {
  return years.filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

describe('Idaho counties family rules', () => {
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
    expect(ID_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(idCountiesPart.family).toBe('counties');
    expect(idCountiesPart.schedules).toEqual([ID_COUNTY_COMMISSION, ID_COUNTY_OFFICER]);
    expect(idCountiesPart.trackSets).toEqual([ID_COUNTY_PARTISAN]);
    // The pipeline's id.counties test checks that the fragment names each id.
    for (const id of [...idCountiesPart.schedules, ...idCountiesPart.trackSets]) {
      expect(id.startsWith('id_county_'), id).toBe(true);
    }
    expect(idCountiesPart.countyPay).toBeUndefined();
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
    }
  });

  it('the 2026 declaration window', () => {
    // 34-704(3): from 8 a.m. on the twelfth Monday to 5 p.m. on the tenth Friday before the
    // primary, with the county clerk.
    const party = trackOf(TREASURER, PRIMARY_2026, 'party_primary');
    expect(party.opensOn?.value).toBe('2026-03-02');
    expect(party.closesOn.value).toBe('2026-03-13');
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.closesOn.citation.citation).toBe('Idaho Code § 34-704(3)');
    expect(party.closesOn.citation.quote).toContain('5:00 p.m. on the tenth Friday');
    expect(party.whereToFile?.value).toBe('the county clerk');
    expect(party.whereToFile?.citation.citation).toBe('Idaho Code § 34-620(3)');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 4000 });
    expect(party.fee?.citation.citation).toBe('Idaho Code § 34-620(4)');
    expect(party.signatures?.value).toEqual({ kind: 'none' });
    // 34-717(3) since 2025 Idaho Sess. Laws ch. 113: the ninth Friday before the primary.
    expect(party.withdrawalDeadline?.value).toBe('2026-03-20');
    expect(party.withdrawalDeadline?.citation.citation).toBe('Idaho Code § 34-717(3)');
  });

  it('the declaration window before 2025 Idaho Sess. Laws ch. 113', () => {
    const party = trackOf(SHERIFF, PRIMARY_2024, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2024-03-04', '2024-03-15']);
    expect(party.closesOn.citation.citation).toBe(
      'Idaho Code § 34-704(1) (before 2025 Idaho Sess. Laws ch. 113)',
    );
    expect(party.closesOn.citation.validTo).toBe('2025-06-30');
    // The eighth Friday before the primary (34-717(1) as it stood).
    expect(party.withdrawalDeadline?.value).toBe('2024-03-29');
  });

  it('the petition in lieu of the fee is an alternative', () => {
    const party = trackOf(COMMISSION, PRIMARY_2026, 'party_primary');
    expect(party.alternatives).toHaveLength(1);
    expect(party.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(party.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 5 });
    expect(party.alternatives[0]?.signatures.citation.citation).toBe('Idaho Code § 34-626(e)');
    expect(party.fee?.citation.citation).toBe('Idaho Code § 34-617(4)');
  });

  it('independents file in the declaration period with five signatures', () => {
    const independent = trackOf(PROSECUTOR, GENERAL_2024, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2024-03-04',
      '2024-03-15',
    ]);
    expect(independent.petitionDue?.value).toBe('2024-03-15');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 5 });
    expect(independent.signatures?.citation.citation).toBe('Idaho Code § 34-708(2)(d)');
    expect(independent.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(independent.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 5 });
    expect(independent.closesOn.citation.citation).toBe('Idaho Code § 34-708(2)');
    // 34-717(1) before ch. 113 set the general election's day as September 7, which the 2024
    // calendar publishes as September 6: not modelled.
    expect(independent.withdrawalDeadline).toBeNull();
    const after = trackOf(CORONER, GENERAL_2026, 'independent');
    expect(after.withdrawalDeadline?.value).toBe('2026-09-04');
  });

  it('write-in candidates declare their intent by a Friday', () => {
    // Before ch. 249 the eighth Friday before the election; then the ninth.
    const primary2022: ContestRef = { date: '2022-05-17', kind: 'primary', party: 'republican' };
    expect(trackOf(CLERK, primary2022, 'write_in').closesOn.value).toBe('2022-03-25');
    expect(trackOf(SHERIFF, GENERAL_2024, 'write_in').closesOn.value).toBe('2024-09-06');
    expect(trackOf(SHERIFF, GENERAL_2024, 'write_in').closesTime).toBeNull();
    // From ch. 113 every write-in for county office declares by 5 p.m. on the ninth Friday before
    // the primary, the general election's too.
    const primary = trackOf(ASSESSOR, PRIMARY_2026, 'write_in');
    const general = trackOf(ASSESSOR, GENERAL_2026, 'write_in');
    expect([primary.closesOn.value, primary.closesTime?.value]).toEqual(['2026-03-20', '17:00']);
    expect(general.closesOn.value).toBe('2026-03-20');
    expect(general.closesOn.citation.citation).toBe('Idaho Code § 34-702A(3)');
    expect(primary.fee?.value).toEqual({ kind: 'none' });
    expect(primary.signatures?.value).toEqual({ kind: 'none' });
    expect(primary.withdrawalDeadline?.value).toBe('2026-03-20');
    expect(general.withdrawalDeadline?.value).toBe('2026-09-04');
    expect(tracksOf(ASSESSOR, PRIMARY_2026).map((t) => t.track)).toEqual([
      'party_primary',
      'write_in',
    ]);
    expect(tracksOf(ASSESSOR, GENERAL_2026).map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
  });

  it('commissioners are elected at each general election; the officers every four years', () => {
    const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2030, 2032];
    // 31-703: two of the three seats at each biennial election.
    expect(yearsOf(COMMISSION, years)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    // 34-619 to 34-622: from 1974 and 1986; 34-618 and 34-623: from 1972 and 1984.
    for (const fixture of [CLERK, TREASURER, ASSESSOR, CORONER]) {
      expect(yearsOf(fixture, years), fixture.templateKey).toEqual([2022, 2026, 2030]);
    }
    for (const fixture of [SHERIFF, PROSECUTOR]) {
      expect(yearsOf(fixture, years), fixture.templateKey).toEqual([2024, 2028, 2032]);
    }
    const contests = rules.contests({ office: office(SHERIFF, 'dates'), year: 2028 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2028-05-16', 'primary', 'democratic'],
      ['2028-05-16', 'primary', 'libertarian'],
      ['2028-05-16', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Idaho Code § 34-601(1)');
    expect(contests.at(-1)?.dateCitation.citation).toBe('Idaho Code § 34-618(1)');
    const commission = rules.contests({ office: office(COMMISSION, 'cite'), year: 2026 });
    expect(commission.at(-1)?.dateCitation.citation).toBe('Idaho Code § 34-617(1)');
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
    const unknown = { ...office(SHERIFF, 'other'), templateKey: 'county-surveyor' };
    expect(rules.contests({ office: unknown, year: 2024 })).toEqual([]);
    expect(rules.filingTracks({ office: unknown, contest: PRIMARY_2024 })).toEqual([]);
  });

  it('the county canvass', () => {
    const clerk = office(CLERK, 'cert');
    const cert = (contest: ContestRef) =>
      rules.certificationDate({ office: clerk, contest })?.value ?? null;
    // 2022 and 2024: seven days after the primary and ten after the general (May 24, Nov. 18;
    // May 28, Nov. 15); 2026: nine days after the primary (May 28).
    expect(cert({ date: '2022-05-17', kind: 'primary', party: 'republican' })).toBe('2022-05-24');
    expect(cert({ date: '2022-11-08', kind: 'general', party: null })).toBe('2022-11-18');
    expect(cert(PRIMARY_2024)).toBe('2024-05-28');
    expect(cert(GENERAL_2024)).toBe('2024-11-15');
    expect(cert(PRIMARY_2026)).toBe('2026-05-28');
    expect(
      rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.citation.citation,
    ).toBe('Idaho Code § 34-1205');
    expect(cert(GENERAL_2026)).toBe('2026-11-12');
  });

  it('run plans pass the shared check', () => {
    expect(idCountiesPart.runPlanOfficeTypes).toEqual(ID_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of ID_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2024-01-15', '2026-01-15', '2026-08-01']) {
        for (const track of ['party_primary', 'independent'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'ID');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and run plan for an independent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    if (party === null) {
      throw new Error('no party-primary run plan');
    }
    assertRunPlanTemplate(party, 'ID');
    expect(party.validFrom).toBe('2025-07-01');
    expect(party.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(party.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Idaho Code § 34-704(1)',
    );
    expect(party.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Idaho Code § 34-704(3)',
    );
    const earlier = rules.runPlan('sheriff', 'party_primary', '2024-01-15');
    if (earlier === null) {
      throw new Error('no 2024 party-primary run plan');
    }
    assertRunPlanTemplate(earlier, 'ID');
    expect(earlier.validFrom).toBe('2022-01-01');
    const independent = rules.runPlan('county-commission', 'independent', '2026-02-01');
    if (independent === null) {
      throw new Error('no independent run plan');
    }
    assertRunPlanTemplate(independent, 'ID');
    expect(independent.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(independent.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain(
      'accompanied by a petition',
    );
    expect(independent.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Idaho Code § 34-708(2)',
    );
  });

  it('every county office type has both filers', () => {
    const types = (track: TrackKind) =>
      allCases()
        .filter((c) => c.expect.some((e) => e.track === track))
        .map((c) => c.office.officeTypeId);
    for (const officeTypeId of ID_COUNTY_RUN_PLAN_TYPES) {
      expect(types('party_primary')).toContain(officeTypeId);
      expect(types('independent')).toContain(officeTypeId);
    }
  });

  it('county commissioner districts rotate two- and four-year terms under Idaho Code 31-703', () => {
    expect(idahoCommissionerTermYears(1, 2024)).toBe(2);
    expect(idahoCommissionerTermEndYear(1, 2024)).toBe(2027);
    expect(idahoCommissionerTermYears(3, 2024)).toBe(4);
    expect(idahoCommissionerTermEndYear(3, 2024)).toBe(2029);
    expect(idahoCommissionerTermYears(2, 2024)).toBeNull();

    expect(idahoCommissionerTermYears(1, 2026)).toBe(4);
    expect(idahoCommissionerTermEndYear(1, 2026)).toBe(2031);
    expect(idahoCommissionerTermYears(2, 2026)).toBe(2);
    expect(idahoCommissionerTermEndYear(2, 2026)).toBe(2029);
    expect(idahoCommissionerTermYears(3, 2026)).toBeNull();

    expect(idahoCommissionerTermYears(2, 2028)).toBe(4);
    expect(idahoCommissionerTermYears(3, 2028)).toBe(2);
    expect(idahoCommissionerTermYears(1, 2028)).toBeNull();

    expect(idahoCommissionerTermYears(3, 2030)).toBe(4);
    expect(idahoCommissionerTermYears(1, 2030)).toBe(2);
    expect(idahoCommissionerTermYears(2, 2030)).toBeNull();

    const years = [2022, 2024, 2026, 2028, 2030, 2032];
    const forDistrict = (n: 1 | 2 | 3) =>
      years.filter(
        (year) =>
          rules.contests({
            office: {
              ...office(COMMISSION, `dist-${String(n)}`),
              districtKey: `parent_fallback:census:162014:district-${String(n)}`,
            },
            year,
          }).length > 0,
      );
    expect(forDistrict(1)).toEqual([2024, 2026, 2030, 2032]);
    expect(forDistrict(2)).toEqual([2022, 2026, 2028, 2032]);
    expect(forDistrict(3)).toEqual([2022, 2024, 2028, 2030]);
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's Idaho row is computed_from_statute: 2028-02-21.
    for (const fixture of ID_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2028-02-21');
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

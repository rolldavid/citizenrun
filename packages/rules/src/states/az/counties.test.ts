import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AZ_COUNTIES_DECLARED_RULES } from '../../__fixtures__/az/counties/declarations.ts';
import {
  AZ_COUNTIES_FIXTURES,
  AZ_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/az/counties/index.ts';
import {
  MARICOPA_CLERK,
  MARICOPA_QUADRENNIAL,
  MARICOPA_SHERIFF,
} from '../../__fixtures__/az/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/az/counties/offices.ts';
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
import type { ContestRef, OfficeRef, StateRules, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AZ_COUNTY_CLERK,
  AZ_COUNTY_PARTISAN,
  AZ_COUNTY_QUADRENNIAL,
  AZ_COUNTY_RUN_PLAN_TYPES,
  azCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); Arizona's own holidays
// are the statewide family's, and no fixture case is left to the state test.
const rules: StateRules = partRulesForTest('AZ', azCountiesPart);

const suite: StateSuiteInput = {
  state: 'AZ',
  rules,
  fixtures: AZ_COUNTIES_FIXTURES,
  declaredRules: AZ_COUNTIES_DECLARED_RULES,
  officialHosts: ['greenlee.az.gov', 'www.yavapaivotes.gov', 'www.azleg.gov'],
  partisanOfficeTypes: [
    ...new Set([...MARICOPA_QUADRENNIAL, MARICOPA_CLERK].map((office) => office.officeTypeId)),
  ],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, changes: Partial<OfficeRef> = {}): OfficeRef {
  return { ...fixtureOffice('AZ', fixture, id), ...changes };
}

function trackOf(subject: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: subject, contest }).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const TEST_CYCLE_CITATION = {
  citation: 'Test cycle',
  sourceUrl: 'https://example.test/az/clerk',
  quote: 'A derived cycle standing in for one a stage computes.',
  validFrom: '2022-01-01',
  validTo: null,
} as const;

const SHERIFF = office(MARICOPA_SHERIFF, 'sheriff');
const PRIMARY_2024: ContestRef = { date: '2024-07-30', kind: 'primary', party: 'republican' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-07-21', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Arizona counties family rules', () => {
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
    expect(AZ_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's az.counties test checks that the fragment names each id.
    expect(azCountiesPart.family).toBe('counties');
    expect(azCountiesPart.schedules).toEqual([AZ_COUNTY_QUADRENNIAL, AZ_COUNTY_CLERK]);
    expect(azCountiesPart.trackSets).toEqual([AZ_COUNTY_PARTISAN]);
    for (const id of [...azCountiesPart.schedules, ...azCountiesPart.trackSets]) {
      expect(id.startsWith('az_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AZ_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(azCountiesPart.runPlanOfficeTypes).toEqual(AZ_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of AZ_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'AZ');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-06-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-06-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-02-05')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-06-01');
    expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = template?.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(signatures?.ruleCitation).toBe('A.R.S. § 16-314(A)');
    expect(signatures?.quote).toContain(
      'a nomination petition in addition to the nomination paper',
    );
    const committee = template?.steps.find((s) => s.id === 'register_committee');
    expect(committee?.formKinds).toEqual(['finance_registration']);
    expect(committee?.note?.ruleCitation).toBe('A.R.S. § 16-906(A)');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-06-01');
    expect(template?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'A.R.S. § 16-341(A)',
    );
    expect(template?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'A.R.S. § 16-341(C)',
    );
  });

  it('the window is 150 to 120 days before the primary', () => {
    // The 2024 primary was July 30 (Laws 2024, ch. 1, § 20). Counting back: June 30 is 30 days,
    // May 30 is 61, April 30 is 91, March 31 is 121, so April 1 is the 120th day (a Monday) and
    // March 2 the 150th (a Saturday); the first filing day is Monday, March 4.
    const party = trackOf(SHERIFF, PRIMARY_2024, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2024-03-04', '2024-04-01']);
    expect(party.closesOn.citation.citation).toBe('A.R.S. § 16-311(A)');
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.closesTime?.citation.quote).toContain('not later than 5:00 p.m.');
    expect(party.petitionDue?.value).toBe('2024-04-01');
    expect(party.whereToFile?.value).toBe('the county elections officer');
    const independent = trackOf(SHERIFF, GENERAL_2024, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2024-03-04',
      '2024-04-01',
    ]);
    expect(independent.closesOn.citation.citation).toBe('A.R.S. § 16-341(C)');
  });

  it('the 2026 window opens on the next business day', () => {
    // 150 days before July 21, 2026 is Saturday, February 21; the window opens Monday the 23rd and
    // closes on the 120th day, Monday, March 23 (Greenlee County's 2026 calendar).
    const party = trackOf(office(MARICOPA_CLERK, 'clerk'), PRIMARY_2026, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2026-02-23', '2026-03-23']);
  });

  it('signatures follow the county population', () => {
    expect(trackOf(SHERIFF, PRIMARY_2024, 'party_primary').signatures?.value).toEqual({
      kind: 'percent_of_registered',
      percent: 0.25,
    });
    const small = office(MARICOPA_SHERIFF, 'small', { countyGeoid: '04011', population: 9410 });
    expect(trackOf(small, PRIMARY_2024, 'party_primary').signatures?.value).toEqual({
      kind: 'percent_of_registered',
      percent: 1,
    });
    expect(trackOf(SHERIFF, GENERAL_2024, 'independent').signatures?.value).toEqual({
      kind: 'percent_of_registered',
      percent: 3,
    });
  });

  it('the write-in nomination paper', () => {
    // 2024: the fortieth day before November 5 is Thursday, September 26 (16-312(B) before Laws
    // 2025, ch. 18). 2026: the sixtieth day before November 3 is Friday, September 4.
    const w2024 = trackOf(SHERIFF, GENERAL_2024, 'write_in');
    expect(w2024.closesOn.value).toBe('2024-09-26');
    expect(w2024.closesOn.citation.sourceUrl).toContain('legtext/57leg/1R/laws/0018');
    const w2026 = trackOf(office(MARICOPA_CLERK, 'clerk'), GENERAL_2026, 'write_in');
    expect([w2026.opensOn?.value, w2026.closesOn.value, w2026.closesTime?.value]).toEqual([
      '2026-06-08',
      '2026-09-04',
      '17:00',
    ]);
    expect(w2026.closesOn.citation.citation).toBe('A.R.S. § 16-312(B)');
    expect(w2026.closesOn.citation.quote).toContain('sixtieth day');
  });

  it('a last day on a holiday moves to the next business day', () => {
    // A primary on July 16, 2030 would put the write-in sixtieth day on Friday, May 17: no move.
    // The certification of the general election of November 6, 2040 falls on the third Thursday
    // after it, November 22, Thanksgiving Day, and moves to Friday the 23rd (1-303).
    const general2040: ContestRef = { date: '2040-11-06', kind: 'general', party: null };
    const due = rules.certificationDate({ office: SHERIFF, contest: general2040 });
    expect(due?.value).toBe('2040-11-23');
    expect(due?.citation.citation).toBe('A.R.S. § 1-303');
  });

  it('county offices are elected with the President', () => {
    expect(rules.contests({ office: SHERIFF, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: SHERIFF, year: 2027 })).toEqual([]);
    const contests = rules.contests({ office: SHERIFF, year: 2028 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2028-07-18', 'primary', 'democratic'],
      ['2028-07-18', 'primary', 'green'],
      ['2028-07-18', 'primary', 'libertarian'],
      ['2028-07-18', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('A.R.S. § 16-201');
    expect(contests.at(-1)?.dateCitation.citation).toBe('A.R.S. § 16-211');
  });

  it('one-time primary dates are versions', () => {
    const contests = rules.contests({ office: SHERIFF, year: 2024 });
    expect(contests[0]?.date).toBe('2024-07-30');
    expect(contests[0]?.dateCitation.citation).toBe('Laws 2024, ch. 1, § 20');
    expect(contests.at(-1)?.date).toBe('2024-11-05');
    expect(() => rules.contests({ office: SHERIFF, year: 2022 })).toThrow(RangeError);
  });

  it('the clerk has no years until a derived cycle gives them', () => {
    const clerk = office(MARICOPA_CLERK, 'clerk');
    expect(rules.contests({ office: clerk, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: clerk, year: 2028 })).toEqual([]);
    const derived = office(MARICOPA_CLERK, 'derived', {
      derivedCycle: { first: 2022, every: 4, citation: TEST_CYCLE_CITATION },
    });
    expect(rules.contests({ office: derived, year: 2028 })).toEqual([]);
    expect(rules.contests({ office: derived, year: 2030 }).map((c) => c.kind)).toEqual([
      'primary',
      'primary',
      'primary',
      'primary',
      'general',
    ]);
  });

  it('the canvass is due on the days 16-642 gives', () => {
    // July 30, 2024: the second Monday after is August 12. November 5, 2024: the third Thursday
    // after is November 21.
    expect(rules.certificationDate({ office: SHERIFF, contest: PRIMARY_2024 })?.value).toBe(
      '2024-08-12',
    );
    const general = rules.certificationDate({ office: SHERIFF, contest: GENERAL_2024 });
    expect(general?.value).toBe('2024-11-21');
    expect(general?.citation.citation).toBe('A.R.S. § 16-642(A)(1)(b)');
    const before: ContestRef = { date: '2022-11-08', kind: 'general', party: null };
    expect(rules.certificationDate({ office: SHERIFF, contest: before })).toBeNull();
  });

  it('county pay follows 11-419 and 12-281', () => {
    const pay = (subject: OfficeRef, year = 2026) =>
      rules.countyPay({ office: subject, year })?.value.amountCents ?? null;
    // Maricopa County: five hundred thousand persons or more.
    expect(pay(SHERIFF)).toBe(12_082_400);
    expect(pay(office(MARICOPA_QUADRENNIAL[0] ?? MARICOPA_SHERIFF, 'sup'))).toBe(9_660_000);
    expect(pay(office(MARICOPA_CLERK, 'clerk'))).toBe(9_660_000);
    expect(pay(office(MARICOPA_CLERK, 'clerk'), 2023)).toBe(9_660_000);
    // Greenlee County: fewer.
    const greenlee = { countyGeoid: '04011', population: 9410 };
    expect(pay(office(MARICOPA_SHERIFF, 'gs', greenlee))).toBe(12_082_400);
    expect(
      pay(
        office(MARICOPA_SHERIFF, 'ga', {
          ...greenlee,
          templateKey: 'county-assessor',
          officeTypeId: 'county-assessor',
        }),
      ),
    ).toBe(8_380_000);
    expect(pay(office(MARICOPA_CLERK, 'gc', greenlee))).toBe(8_380_000);
    // D-902: the statute's amount at populations of 10,000 and 1,000,000.
    for (const population of [10_000, 1_000_000]) {
      expect(pay(office(MARICOPA_SHERIFF, 'p', { population }))).not.toBeNull();
    }
    // Decennial classification still puts Pinal below the line despite its current listing.
    const pinal = { countyGeoid: '04021', population: 513_862 };
    expect(pay(office(MARICOPA_SHERIFF, 'pinal', pinal))).toBe(12_082_400);
    expect(pay(office(MARICOPA_CLERK, 'pinal', pinal))).toBe(8_380_000);
    expect(pay(office(MARICOPA_CLERK, 'pinal', pinal), 2022)).toBeNull();
    expect(pay(office(MARICOPA_CLERK, 'pinal', pinal), 2030)).toBeNull();
    const superintendent = office(MARICOPA_SHERIFF, 'schools', {
      ...pinal,
      officeTypeId: 'school-superintendent',
      templateKey: 'county-school-superintendent',
    });
    expect(pay(superintendent)).toBe(8_380_000);
    expect(pay({ ...superintendent, countyGeoid: '04019', population: null })).toBe(9_660_000);
    for (const countyGeoid of [null, '04099', '06021']) {
      expect(pay({ ...superintendent, countyGeoid })).toBeNull();
    }
    expect(pay({ ...superintendent, jurisdictionKind: 'school_district' })).toBeNull();
    expect(pay({ ...superintendent, templateKey: 'district-superintendent' })).toBeNull();
    expect(pay({ ...superintendent, state: 'CA' })).toBeNull();
    expect(pay(superintendent, 2024)).toBeNull();
    expect(pay(superintendent, 2030)).toBeNull();
    expect(rules.countyPay({ office: superintendent, year: 2025 })?.citation.citation).toBe(
      'A.R.S. § 11-419(B)',
    );
    expect(pay(SHERIFF, 2024)).toBeNull();
    expect(rules.countyPay({ office: SHERIFF, year: 2026 })?.citation.citation).toBe(
      'A.R.S. § 11-419(A)',
    );
  });

  it('no closing hour without a source', () => {
    for (const contest of [PRIMARY_2026, GENERAL_2026]) {
      for (const track of rules.filingTracks({ office: SHERIFF, contest })) {
        expect(track.closesTime?.citation.quote, track.track).toContain('5:00 p.m.');
      }
    }
  });

  it('a runoff takes no filing', () => {
    const runoff: ContestRef = { date: '2026-08-04', kind: 'primary_runoff', party: 'republican' };
    expect(rules.filingTracks({ office: SHERIFF, contest: runoff })).toEqual([]);
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of AZ_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});

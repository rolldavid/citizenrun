import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MT_COUNTIES_FIXTURES,
  MT_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/mt/counties/index.ts';
import {
  ASSESSOR,
  CLERK_AND_RECORDER,
  COMMISSION,
  COUNTY_OFFICES,
  PUBLIC_ADMINISTRATOR,
  SHERIFF,
} from '../../__fixtures__/mt/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/mt/counties/offices.ts';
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
  MT_COUNTY_CHARTER,
  MT_COUNTY_COMMISSION,
  MT_COUNTY_CYCLE,
  MT_COUNTY_OFFICER_TERM,
  MT_COUNTY_PARTISAN,
  MT_COUNTY_RUN_PLAN_TYPES,
  mtCountiesPart,
  mtCountyOfficerNextCycle,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('MT', mtCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(MT_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = MT_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const WRITE_IN_STATUTE = {
  citation: 'MCA 13-10-211(1)',
  sourceUrl:
    'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html',
  quote:
    'the declaration must be filed no later than 5 p.m. on the 90th day before the election and must contain:',
  validFrom: '2025-01-01',
  validTo: null,
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_county_partisan.party_primary',
    trackSet: MT_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'MCA 13-10-201(7) counts whole days from the primary, the first Tuesday after the first Monday in June (June 2 to 8): 145 and 85 days before it until HB 207 (a Thursday, January 8 to 14, and a Monday, March 9 to 15), 105 and 90 days after it (a Tuesday, February 17 to 23, and a Wednesday, March 4 to 10). No federal holiday and no Montana holiday of MCA 1-1-216 falls on those weekdays in those ranges.',
    },
  },
  {
    id: 'mt.mt_county_partisan.independent',
    trackSet: MT_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-sheriff',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_county_partisan.write_in',
    trackSet: MT_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'MCA 13-10-211(1) since HB 207: the 90th day before the election, a Wednesday: March 4 to 10 before the June primary and August 4 to 10 before the November general. No federal holiday and no Montana holiday of MCA 1-1-216 falls there.',
    },
    years: {
      newRegime: true,
      since: '2025-01-01',
      statute: WRITE_IN_STATUTE,
      fields: ['closesOn'],
      reason:
        'HB 207 (Ch. 643, L. 2025) set the 90-day write-in deadline; its first county contests are the 2026 primary and general, both fixtured from the 2026 calendar.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MT',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['beaverheadcountymt.gov', 'mca.legmt.gov'],
  partisanOfficeTypes: [...MT_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('MT', fixture, id);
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

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-06-04', kind: 'primary', party: 'democratic' };

function allCases() {
  return MT_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Montana counties family rules', () => {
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
    expect(MT_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(mtCountiesPart.family).toBe('counties');
    expect(mtCountiesPart.schedules).toEqual([
      MT_COUNTY_COMMISSION,
      MT_COUNTY_CYCLE,
      MT_COUNTY_CHARTER,
    ]);
    expect(mtCountiesPart.trackSets).toEqual([MT_COUNTY_PARTISAN, MT_COUNTY_CHARTER]);
    // The pipeline's mt.counties test checks that the fragment names each id.
    for (const id of [...mtCountiesPart.schedules, ...mtCountiesPart.trackSets]) {
      expect(id.startsWith('mt_county_'), id).toBe(true);
    }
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
    // The 2026 primary contest of a county office: the declaration for nomination from 105 days
    // to 5 p.m. 90 days before the primary (13-10-201(7) as HB 207 left it).
    const party = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect(party.opensOn?.value).toBe('2026-02-17');
    expect(party.closesOn.value).toBe('2026-03-04');
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.withdrawalDeadline?.value).toBe('2026-03-04');
    expect(party.whereToFile?.value).toBe('the county election administrator');
    expect(party.closesOn.citation.citation).toBe('MCA 13-10-201(7)');
    expect(party.closesOn.citation.quote).toContain('no sooner than 105 days before the election');
    expect(party.signatures?.value).toEqual({ kind: 'none' });
    expect(party.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 0.5 });
    expect(party.fee?.citation.citation).toBe('MCA 13-10-202(2)');
    expect(party.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(party.alternatives[0]?.signatures.value).toEqual({
      kind: 'percent_of_votes',
      percent: 5,
      base: 'last_same_office',
    });
    // The independent filer: the declaration of intent and petition by the day before the
    // primary, the petitions to the county a week earlier, moved past Memorial Day (1-1-307).
    const independent = trackOf(SHERIFF, GENERAL_2026, 'independent');
    expect(independent.closesOn.value).toBe('2026-06-01');
    expect(independent.petitionDue?.value).toBe('2026-05-26');
    expect(independent.closesTime).toBeNull();
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 4,
      base: 'last_same_office',
    });
    expect(independent.signatures?.citation.citation).toBe('MCA 13-10-502(2)(b)');
    expect(independent.closesOn.citation.citation).toBe('MCA 13-10-503(2)');
  });

  it('the declaration window before HB 207', () => {
    const party = trackOf(CLERK_AND_RECORDER, PRIMARY_2024, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2024-01-11', '2024-03-11']);
    expect(party.closesOn.citation.citation).toBe('MCA 13-10-201(7) (2023)');
    expect(party.closesOn.citation.quote).toContain('no sooner than 145 days');
    expect(party.closesOn.citation.validTo).toBe('2024-12-31');
    // No write-in track before HB 207: the earlier deadline is not modelled.
    expect(tracksOf(CLERK_AND_RECORDER, PRIMARY_2024).map((t) => t.track)).toEqual([
      'party_primary',
    ]);
    // The 2021 text of 13-10-202 was not read: the 2022 fee is not known yet.
    const primary2022: ContestRef = { date: '2022-06-07', kind: 'primary', party: 'republican' };
    expect(trackOf(CLERK_AND_RECORDER, primary2022, 'party_primary').fee).toBeNull();
  });

  it('write-in candidates file by the 90th day before the election', () => {
    expect(tracksOf(ASSESSOR, PRIMARY_2026).map((t) => t.track)).toEqual([
      'party_primary',
      'write_in',
    ]);
    expect(tracksOf(ASSESSOR, GENERAL_2026).map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
    const general = trackOf(ASSESSOR, GENERAL_2026, 'write_in');
    expect([general.closesOn.value, general.closesTime?.value]).toEqual(['2026-08-05', '17:00']);
    expect(general.closesOn.citation.citation).toBe('MCA 13-10-211(1)');
    expect(general.signatures?.value).toEqual({ kind: 'none' });
  });

  it('an officer paid in fees has no fee rule', () => {
    // 7-4-2501(1): the public administrator may be paid in fees, which 13-10-202(5) prices apart.
    expect(trackOf(PUBLIC_ADMINISTRATOR, PRIMARY_2026, 'party_primary').fee).toBeNull();
  });

  it('the commission is elected at each general election; the officers only on a cycle', () => {
    const years = (fixture: OfficeRef) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2030].filter(
        (year) => rules.contests({ office: fixture, year }).length > 0,
      );
    expect(years(office(COMMISSION, 'years'))).toEqual([2022, 2024, 2026, 2028, 2030]);
    const general = rules
      .contests({ office: office(COMMISSION, 'cite'), year: 2026 })
      .find((c) => c.kind === 'general');
    expect(general?.dateCitation.citation).toBe('MCA 7-4-2104(1)');
    // No cited source gives the officers' years: no contest without a derived cycle (D-923).
    expect(years(office(SHERIFF, 'none'))).toEqual([]);
    const derived: OfficeRef = {
      ...office(SHERIFF, 'derived'),
      derivedCycle: {
        first: 2022,
        every: 4,
        citation: {
          citation: 'certified 2022 general result',
          sourceUrl: 'https://beaverheadcountymt.gov/',
          quote: 'SHERIFF',
          validFrom: '2022-11-08',
          validTo: null,
        },
      },
    };
    expect(years(derived)).toEqual([2022, 2026, 2030]);
    const contests = rules.contests({ office: derived, year: 2030 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2030-06-04', 'primary', 'democratic'],
      ['2030-06-04', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('MCA 13-1-107(1)');
    expect(contests.at(-1)?.dateCitation.citation).toBe('MCA 13-1-104(2)(b)');
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(SHERIFF, 'other'), schedule: 'mt_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('derives sheriff and county attorney next vote from official November 2026 pages and MCA 7-4-2205', () => {
    const officialUrl = 'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=01&map=CTY';
    // Regular November 2026 sheriff contest + 4-year term (MCA 7-4-2205(1)) -> November 2030.
    const regular = mtCountyOfficerNextCycle({
      electionDate: '2026-11-03',
      contestTitle: 'County Sheriff',
      sourceUrl: officialUrl,
    });
    expect(regular).not.toBeNull();
    expect(regular?.first).toBe(2026);
    expect(regular?.every).toBe(4);
    expect(regular?.citation.citation).toContain(MT_COUNTY_OFFICER_TERM.citation);
    expect(regular?.citation.sourceUrl).toBe(officialUrl);

    const sheriff2026: OfficeRef = { ...office(SHERIFF, 'nov2026'), derivedCycle: regular };
    expect(rules.contests({ office: sheriff2026, year: 2028 })).toEqual([]);
    expect(
      rules.contests({ office: sheriff2026, year: 2030 }).find((c) => c.kind === 'general')?.date,
    ).toBe('2030-11-05');

    // Unexpired-term contest on November 2026 ballot -> next regular vote is November 2028.
    const unexpired = mtCountyOfficerNextCycle({
      electionDate: '2026-11-03',
      contestTitle: 'County Attorney - Unexpired Term',
      sourceUrl: officialUrl,
    });
    expect(unexpired?.first).toBe(2028);
    expect(unexpired?.every).toBe(4);

    const attorneyUnexpired: OfficeRef = {
      ...office(SHERIFF, 'unexpired2026'),
      officeTypeId: 'district-attorney',
      derivedCycle: {
        first: 2026,
        every: 4,
        citation: {
          citation: 'Official 2026 general results',
          sourceUrl: officialUrl,
          quote: 'County Attorney (Unexpired Term)',
          validFrom: '2026-11-03',
          validTo: null,
        },
      },
    };
    expect(
      rules.contests({ office: attorneyUnexpired, year: 2028 }).find((c) => c.kind === 'general')
        ?.date,
    ).toBe('2028-11-07');
    expect(rules.contests({ office: attorneyUnexpired, year: 2030 })).toEqual([]);
    expect(
      rules.contests({ office: attorneyUnexpired, year: 2032 }).find((c) => c.kind === 'general')
        ?.date,
    ).toBe('2032-11-02');

    // Private publications are never accepted as a cycle source.
    expect(
      mtCountyOfficerNextCycle({
        electionDate: '2026-11-03',
        contestTitle: 'County Sheriff',
        sourceUrl:
          'https://boltsmag.org/whats-on-the-ballot/when-are-elections-for-prosecutor-and-sheriff/',
      }),
    ).toBeNull();
  });

  it('the county canvass is due fourteen days after the election', () => {
    const clerk = office(CLERK_AND_RECORDER, 'cert');
    // 2026: "By June 16 ... Within 14 days after each election" (2026 calendar).
    const certified = rules.certificationDate({ office: clerk, contest: PRIMARY_2026 });
    expect(certified?.value).toBe('2026-06-16');
    expect(certified?.citation.citation).toBe('MCA 13-15-401(1)');
    // 2022 and 2024: "By June 21" and "By June 18" (their calendars).
    const primary2022: ContestRef = { date: '2022-06-07', kind: 'primary', party: 'republican' };
    expect(rules.certificationDate({ office: clerk, contest: primary2022 })?.value).toBe(
      '2022-06-21',
    );
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2024 })?.value).toBe(
      '2024-06-18',
    );
  });

  it('run plans pass the shared check', () => {
    expect(mtCountiesPart.runPlanOfficeTypes).toEqual(MT_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of MT_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2024-01-15', '2026-01-15', '2026-08-01']) {
        for (const track of ['party_primary', 'independent'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'MT');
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
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    expect(party?.validFrom).toBe('2025-01-01');
    expect(party?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(party?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'MCA 13-10-201(5)',
    );
    expect(party?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'MCA 13-37-201(2)(a)',
    );
    expect(party?.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
      '105 days',
    );
    const earlier = rules.runPlan('county-commission', 'party_primary', '2024-01-15');
    expect(earlier?.validFrom).toBe('2022-01-01');
    expect(earlier?.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
      '145 days',
    );
    const independent = rules.runPlan('county-commission', 'independent', '2026-02-01');
    expect(independent?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain(
      'at least 1 week before the deadline for filing',
    );
    expect(independent?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'MCA 13-10-501(1)',
    );
  });

  it('every county office type has both filers in each year', () => {
    for (const year of ['2022', '2024', '2026']) {
      const types = (track: TrackKind) =>
        allCases()
          .filter((c) => c.contest.date.startsWith(year) && c.expect.some((e) => e.track === track))
          .map((c) => c.office.officeTypeId);
      for (const fixture of COUNTY_OFFICES) {
        expect(types('party_primary'), year).toContain(fixture.officeTypeId);
        expect(types('independent'), year).toContain(fixture.officeTypeId);
      }
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Montana row is computed_from_statute: 2027-12-09.
    for (const fixture of MT_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2027-12-09');
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

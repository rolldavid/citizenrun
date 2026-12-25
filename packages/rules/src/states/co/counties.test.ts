import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CO_COUNTIES_DECLARED_RULES } from '../../__fixtures__/co/counties/declarations.ts';
import {
  CO_COUNTIES_FIXTURES,
  CO_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/co/counties/index.ts';
import { GILPIN_CLERK, GILPIN_OFFICES } from '../../__fixtures__/co/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/co/counties/offices.ts';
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
  CO_COUNTY_CATEGORY,
  CO_COUNTY_DENVER,
  CO_COUNTY_PARTISAN,
  CO_COUNTY_RUN_PLAN_TYPES,
  coCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-951); no case of this family needs Colorado's own
// holidays.
const rules = partRulesForTest('CO', coCountiesPart);

const suite: StateSuiteInput = {
  state: 'CO',
  rules,
  fixtures: CO_COUNTIES_FIXTURES,
  declaredRules: CO_COUNTIES_DECLARED_RULES,
  officialHosts: [
    'coloradosos.gov',
    'leg.colorado.gov',
    'larimer.org',
    'bouldercounty.gov',
    'elbertcounty-co.gov',
  ],
  partisanOfficeTypes: [...new Set(GILPIN_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, templateKey?: string): OfficeRef {
  const ref = fixtureOffice('CO', fixture, id);
  return templateKey === undefined ? ref : { ...ref, templateKey };
}

function trackOf(contest: ContestRef, kind: TrackKind, on: StateRules = rules) {
  const found = on
    .filingTracks({ office: office(GILPIN_CLERK, 'tracks'), contest })
    .find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-30', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function payOf(templateKey: string, officeTypeId: string, countyGeoid: string, year: number) {
  const ref: OfficeRef = {
    ...office(GILPIN_CLERK, 'pay'),
    templateKey,
    officeTypeId,
    countyGeoid,
  };
  return rules.countyPay({ office: ref, year });
}

describe('Colorado counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(CO_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('every declared rule holds three years', () => {
    // The write-in affidavit's 2022 county-office dates come from the Elbert County packet.
    expect(checkThreeYearsAndRoll(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's co.counties test checks that the fragment names each id.
    expect(coCountiesPart.family).toBe('counties');
    expect(coCountiesPart.schedules).toEqual([CO_COUNTY_PARTISAN, CO_COUNTY_DENVER]);
    expect(coCountiesPart.trackSets).toEqual([CO_COUNTY_PARTISAN, CO_COUNTY_DENVER]);
    for (const id of [...coCountiesPart.schedules, ...coCountiesPart.trackSets]) {
      expect(id.startsWith('co_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of CO_COUNTIES_FIXTURES) {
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
    expect(coCountiesPart.runPlanOfficeTypes).toEqual(CO_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of CO_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'CO');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-06-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-06-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2024-08-06')).toBeNull();
  });

  it('run plan for a major-party filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-06-01');
    expect(template?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    // The section that offers the assembly and petition routes to the one primary ballot.
    const signatures = template?.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(signatures?.ruleCitation).toBe('C.R.S. 1-4-102');
    expect(signatures?.quote).toContain(
      'either by certificate of designation by assembly or by petition',
    );
  });

  it('run plan for an unaffiliated filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-06-01');
    expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'C.R.S. 1-4-802(1)(f)(I)',
    );
  });

  it('the major-party petition route', () => {
    // One party_primary track whose petition dates equal the 2026 calendar's, and no second one.
    const tracks = rules.filingTracks({
      office: office(GILPIN_CLERK, 'route'),
      contest: PRIMARY_2026,
    });
    expect(tracks.map((t) => t.track)).toEqual(['party_primary', 'write_in']);
    const party = trackOf(PRIMARY_2026, 'party_primary');
    expect([
      party.opensOn?.value,
      party.petitionOpens?.value,
      party.petitionDue?.value,
      party.closesOn.value,
      party.closesTime,
    ]).toEqual(['2026-01-02', '2026-01-02', '2026-03-18', '2026-03-18', null]);
    expect(party.closesOn.citation.citation).toBe('C.R.S. 1-4-801(5)(a)');
    expect(party.closesOn.citation.quote).toContain('whichever is later');
  });

  it('the petition window follows each version of 1-4-801(5)(a)', () => {
    // Until August 6, 2024: the third Tuesday in January to the third Tuesday in March.
    const party2024 = trackOf(
      { date: '2024-06-25', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2024.opensOn?.value, party2024.closesOn.value]).toEqual([
      '2024-01-16',
      '2024-03-19',
    ]);
    expect(party2024.closesOn.citation.sourceUrl).toContain('crs2023-title-01');
    // 2030: January 1 a Tuesday, so the first business day is the 2nd; its 75th day after (Monday
    // March 18) is earlier than the third Tuesday (March 19).
    const party2030 = trackOf(
      { date: '2030-06-25', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2030.opensOn?.value, party2030.closesOn.value]).toEqual([
      '2030-01-02',
      '2030-03-19',
    ]);
    // 2038: the 75th day after Monday January 4 is Saturday March 20, later than March 16, and the
    // filing moves to Monday March 22 (1-1-106(4)).
    const party2038 = trackOf(
      { date: '2038-06-29', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2038.opensOn?.value, party2038.closesOn.value]).toEqual([
      '2038-01-04',
      '2038-03-22',
    ]);
    expect(party2038.closesOn.citation.citation).toBe('C.R.S. 1-1-106(4)');
  });

  it('unaffiliated candidates file their own way', () => {
    const unaffiliated = trackOf(GENERAL_2026, 'independent');
    expect([
      unaffiliated.opensOn?.value,
      unaffiliated.closesOn.value,
      unaffiliated.closesTime?.value,
    ]).toEqual(['2026-05-14', '2026-07-09', '17:00']);
    // Before S.B. 24-210 (June 6, 2024) the petition was due at 3 p.m.
    const before = trackOf({ date: '2022-11-08', kind: 'general', party: null }, 'independent');
    expect([before.closesOn.value, before.closesTime?.value]).toEqual(['2022-07-14', '15:00']);
    expect(before.closesTime?.citation.sourceUrl).toContain('crs2023-title-01');
    const write = trackOf(GENERAL_2026, 'write_in');
    expect([write.opensOn, write.closesOn.value, write.closesTime]).toEqual([
      null,
      '2026-07-16',
      null,
    ]);
    expect(trackOf(PRIMARY_2026, 'write_in').closesOn.value).toBe('2026-04-24');
  });

  it('contests are the even-year major-party primaries and general', () => {
    const clerk = office(GILPIN_CLERK, 'contests');
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    const contests = rules.contests({ office: clerk, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-30', 'primary', 'democratic'],
      ['2026-06-30', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('C.R.S. 1-4-101(1)');
    expect(contests.at(-1)?.dateCitation.citation).toBe('C.R.S. 1-4-201');
    expect(rules.contests({ office: clerk, year: 2024 }).map((c) => c.date)).toEqual([
      '2024-06-25',
      '2024-06-25',
      '2024-11-05',
    ]);
    expect(() => rules.contests({ office: clerk, year: 2020 })).toThrow(RangeError);
    const other = { ...clerk, schedule: 'co_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the canvass is due 22 days after the election', () => {
    const clerk = office(GILPIN_CLERK, 'cert');
    // The 2026 calendar: "Last day to complete the canvass ... (No later than the 22nd day after
    // the election)" on July 22 and November 25.
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.value).toBe(
      '2026-07-22',
    );
    const general = rules.certificationDate({ office: clerk, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-25');
    expect(general?.citation.citation).toBe('C.R.S. 1-10-102(1)');
  });

  it("Denver's Clerk and Recorder follows the city's April election", () => {
    // The Denver Elections Division's 2027 packet: "Tuesday, April 6, 2027 Municipal General
    // Election", "Tuesday, June 1, 2027 Municipal Run-off Election", circulation from "Wednesday,
    // December 16, 2026" and petitions due "Thursday, January 21, 2027".
    const clerk = {
      ...office(GILPIN_CLERK, 'denver'),
      officeTypeId: 'county-clerk',
      schedule: CO_COUNTY_DENVER,
      trackSet: CO_COUNTY_DENVER,
      partisan: false,
    };
    expect(rules.contests({ office: clerk, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: clerk, year: 2025 })).toEqual([]);
    const contests = rules.contests({ office: clerk, year: 2027 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2027-04-06', 'general', null, false],
      ['2027-06-01', 'general_runoff', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toContain('8.2.2');
    expect(contests[1]?.dateCitation.citation).toBe('Denver Charter § 8.2.21');
    const general: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    const tracks = rules.filingTracks({ office: clerk, contest: general });
    expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-12-16', '2027-01-21'],
      // D.R.M.C. 15-10: at least fifteen days before.
      ['write_in', null, '2027-03-22'],
    ]);
    expect(tracks[0]?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
    const runoff: ContestRef = { date: '2027-06-01', kind: 'general_runoff', party: null };
    expect(rules.filingTracks({ office: clerk, contest: runoff })).toEqual([]);
    expect(rules.certificationDate({ office: clerk, contest: general })).toBeNull();
    // 2029: the first Tuesday in April is the 3rd.
    expect(rules.contests({ office: clerk, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-04-03',
      '2029-06-05',
    ]);
  });

  it('county pay by category', () => {
    // Table 1 of Legislative Council Staff's September 14, 2026 memorandum, terms beginning in 2026
    // and 2027: Gilpin County (III-B) and Kiowa County (VI-D) sheriffs.
    const gilpin = payOf('sheriff', 'sheriff', '08047', 2026);
    expect(gilpin?.value).toEqual({ amountCents: 12_750_600, period: 'year' });
    expect(gilpin?.citation.quote).toBe(
      'III-B $98,146 $127,506 $98,146 Alamosa, Gilpin, and Logan',
    );
    expect(gilpin?.citation.sourceUrl).toContain('r26-872');
    expect(payOf('sheriff', 'sheriff', '08061', 2027)?.value.amountCents).toBe(6_501_100);
    // Table 7, terms beginning in 2024 and 2025.
    expect(payOf('sheriff', 'sheriff', '08047', 2025)?.value.amountCents).toBe(12_133_600);
    // Commissioners and the clerk share a column; the surveyor and a category V coroner have theirs.
    expect(payOf('county-commission', 'county-commission', '08047', 2026)?.value.amountCents).toBe(
      9_814_600,
    );
    expect(
      payOf('county-clerk-and-recorder', 'county-clerk', '08001', 2026)?.value.amountCents,
    ).toBe(15_866_900);
    expect(payOf('county-surveyor', 'county-row-other', '08047', 2026)?.value.amountCents).toBe(
      553_600,
    );
    expect(payOf('county-coroner', 'county-row-other', '08025', 2026)?.value.amountCents).toBe(
      1_660_900,
    );
    // A category II to IV coroner may be full or part time: not known.
    expect(payOf('county-coroner', 'county-row-other', '08047', 2026)).toBeNull();
    // Home rule Weld and Pitkin set their own pay; so do the cities and counties.
    expect(payOf('sheriff', 'sheriff', '08123', 2026)).toBeNull();
    expect(payOf('sheriff', 'sheriff', '08097', 2026)).toBeNull();
    expect(payOf('sheriff', 'sheriff', '08031', 2026)).toBeNull();
    // A district attorney is not a county officer of 30-2-102; no table for 2023 or 2028 is read.
    expect(payOf('district-attorney-1', 'district-attorney', '08047', 2026)).toBeNull();
    expect(payOf('sheriff', 'sheriff', '08047', 2028)?.value.amountCents).toBe(127_506_00);
    expect(payOf('sheriff', 'sheriff', '08047', 2029)).toBeNull();
    // A term beginning in 2024 in a county S.B. 24-138 moved that August is not known.
    expect(payOf('sheriff', 'sheriff', '08039', 2024)).toBeNull();
    expect(payOf('sheriff', 'sheriff', '08039', 2025)?.value.amountCents).toBe(13_144_700);
    // Every statutory county but the two home rule ones has a category: 60 of 62.
    expect(Object.keys(CO_COUNTY_CATEGORY)).toHaveLength(60);
  });

  it.each([
    ['08065', 'Lake', 'IV-A', 90330, 121046, 3999, null],
    ['08017', 'Cheyenne', 'V-C', 67360, 75511, 1692, 15225],
    ['08033', 'Dolores', 'V-D', 61236, 68646, 1538, 13841],
  ] as const)(
    'uses SB 26-092 from the change date for %s',
    (geoid, county, category, base, sheriff, surveyor, coroner) => {
      expect(payOf('sheriff', 'sheriff', geoid, 2026)).toBeNull();
      const result = payOf('sheriff', 'sheriff', geoid, 2027);
      expect(result?.citation.validFrom).toBe('2026-08-12');
      expect(result?.citation.quote.startsWith(category + ' ')).toBe(true);
      expect(result?.citation.quote).toContain(county);
      expect(result?.value.amountCents).toBe(sheriff * 100);
      expect(payOf('county-assessor', 'county-assessor', geoid, 2027)?.value.amountCents).toBe(
        base * 100,
      );
      expect(payOf('county-surveyor', 'county-row-other', geoid, 2027)?.value.amountCents).toBe(
        surveyor * 100,
      );
      expect(
        payOf('county-coroner', 'county-row-other', geoid, 2027)?.value.amountCents ?? null,
      ).toBe(coroner === null ? null : coroner * 100);
      expect(payOf('sheriff', 'sheriff', geoid, 2025)?.citation.sourceUrl).toContain('R25-975');
    },
  );

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Colorado row is computed from statute (2028-01-03).
    for (const fixture of CO_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});

describe('Colorado partisan filing offices', () => {
  const general: ContestRef = { kind: 'general', party: null, date: '2028-11-07' };
  const primary: ContestRef = { kind: 'primary', party: 'republican', date: '2028-06-27' };
  function offices(type: string, contest: ContestRef) {
    return rules
      .filingTracks({ office: { ...office(GILPIN_CLERK, 'county'), officeTypeId: type }, contest })
      .map((t) => [t.track, t.whereToFile?.value, t.whereToFile?.citation.citation]);
  }
  it.each([
    ['district-attorney', 'Colorado Secretary of State'],
    ['county-commission', 'County clerk and recorder'],
  ] as const)('separates petition and write-in evidence for %s', (type, name) => {
    expect(offices(type, primary)).toEqual([
      ['party_primary', name, 'C.R.S. 1-4-907'],
      ['write_in', name, 'C.R.S. 1-4-1101(1)'],
    ]);
    expect(offices(type, general)).toEqual([
      ['independent', name, 'C.R.S. 1-4-907'],
      ['write_in', name, 'C.R.S. 1-4-1101(1)'],
    ]);
  });
  it('applies to 2026 cycles and withholds unidentified rows', () => {
    expect(trackOf(GENERAL_2026, 'independent').whereToFile?.value).toBe(
      'County clerk and recorder',
    );
    expect(offices('county-row-other', general)).toEqual([
      ['independent', undefined, undefined],
      ['write_in', undefined, undefined],
    ]);
  });
});

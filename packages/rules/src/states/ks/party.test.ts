import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KS_PARTY_FIXTURES, KS_PARTY_STATE_TEST_CASES } from '../../__fixtures__/ks/party/index.ts';
import { DOUGLAS_COMMITTEE, SALINE_COMMITTEE } from '../../__fixtures__/ks/party/offices.ts';
import { weekdayOf } from '../../dates.ts';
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
import { ksHolidays } from './holidays.ts';
import {
  DEADLINE,
  ELIGIBILITY,
  FIRST_SERVED_YEAR,
  KS_PARTY_COUNTY_CHAIR,
  KS_PARTY_NO_FILING,
  KS_PARTY_PRECINCT,
  KS_PARTY_PRECINCT_TRACKS,
  NOTARIZED,
  NO_FEE,
  PARTY_OFFICE_TYPE,
  PRECINCT_COMMITTEE_KEY,
  PRIMARY_DAY,
  PRIMARY_DAY_2020,
  WHERE,
  WITHDRAWAL,
  WRITE_IN_VOTES,
  ksPartyPart,
  primaryDay,
} from './party.ts';

/**
 * The part with Kansas's own legal holidays (K.S.A. 35-107), as the state module will run it: the
 * federal list starts in 2021, after the 2020 fixture. No holiday of either list falls from June 1
 * to June 3, where the deadline can move.
 */
const rules = partRulesForTest('KS', ksPartyPart, ksHolidays);

/** Saline County's committees, as the 2026 fixture runs them. */
const saline: OfficeRef = fixtureOffice('KS', SALINE_COMMITTEE, 'saline committee');
/** Douglas County's committees, as the 2024 fixture runs them. */
const douglas: OfficeRef = fixtureOffice('KS', DOUGLAS_COMMITTEE, 'douglas committee');

const declaration: RuleDeclaration = {
  id: 'ks.ks_party_precinct.party_primary',
  trackSet: KS_PARTY_PRECINCT_TRACKS,
  track: 'party_primary',
  // Douglas County's 2024 sheet: "Filing Deadline: Deadline: Noon, June 3"; June 1, 2024 was a
  // Saturday, and 25-205(a) moves the deadline to the next day that is not a Saturday, Sunday or
  // holiday.
  rolled: {
    caseId: 'ks-2024-primary-douglasCommittee',
    field: 'closesOn',
    unrolled: '2024-06-01',
    direction: 'next_business_day',
  },
};

const SUITE: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures: KS_PARTY_FIXTURES,
  declaredRules: [declaration],
  officialHosts: ['www.labettecounty.com', 'www.dgcoks.gov', 'www.salinecountyks.gov'],
  // A precinct committee member is chosen at the party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

function primary(year: number): ContestRef {
  return { date: primaryDay(year), kind: 'primary', party: null };
}

/** Every contest the fixtures hold, as the rules give it, with each office the part answers. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return KS_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('KS', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Kansas party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(KS_PARTY_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ks/party.yaml names each id.
    expect(ksPartyPart.family).toBe('party');
    expect(ksPartyPart.schedules).toEqual([KS_PARTY_PRECINCT, KS_PARTY_COUNTY_CHAIR]);
    expect(ksPartyPart.trackSets).toEqual([KS_PARTY_PRECINCT_TRACKS, KS_PARTY_NO_FILING]);
    for (const id of [...ksPartyPart.schedules, ...ksPartyPart.trackSets]) {
      expect(id).toMatch(/^ks_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(ksPartyPart.schedules);
    expect(rules.trackSets).toEqual(ksPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(3);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(ksPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-05-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'KS');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(
        plan.steps.filter((s) => s.note !== null).map((s) => [s.id, s.note?.ruleCitation]),
      ).toEqual([
        ['check_eligibility', ELIGIBILITY.citation],
        ['prepare_declaration', NOTARIZED.citation],
        ['file_paperwork', WHERE.citation],
      ]);
      expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
        'a notary public in the case of precinct committeemen and committeewomen',
      );
    }
    // Every other track and null take the generic template; so do other types and earlier dates.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-05-01')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-05-01')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2023-06-30')).toBeNull();
  });

  it('precinct committee seats are on the August primary', async () => {
    // The 2026 fixture: Saline County's committees on the primary of 4 August 2026, one contest
    // whose party is the office's (PIPE-expand step 8), elected outright (25-3801(a)).
    await eachZone(() => {
      expect(rules.contests({ office: saline, year: 2026 })).toEqual([
        {
          date: '2026-08-04',
          kind: 'primary',
          party: null,
          dateCitation: PRIMARY_DAY,
          electsOutright: true,
        },
      ]);
      const [track, ...rest] = rules.filingTracks({ office: saline, contest: primary(2026) });
      expect(rest).toEqual([]);
      expect(track).toEqual({
        track: 'party_primary',
        opensOn: {
          kind: 'not_set_by_law',
          value: null,
          citation: DEADLINE,
          readOn: '2026-12-24',
          sectionsRead: [DEADLINE.citation],
        },
        closesOn: { value: '2026-06-01', citation: DEADLINE },
        closesTime: { value: '12:00', citation: DEADLINE },
        petitionOpens: null,
        petitionDue: null,
        fee: { value: { kind: 'none' }, citation: NO_FEE },
        signatures: { value: { kind: 'none' }, citation: DEADLINE },
        alternatives: [],
        whereToFile: { value: 'the office of the county election officer', citation: WHERE },
        withdrawalDeadline: { value: '2026-06-01', citation: WITHDRAWAL },
      });
    });
    expect(DEADLINE.quote).toContain('not later than 12 noon, June 1');
    expect(NO_FEE.quote).toContain('precinct committeeman or precinct committeewoman');
  });

  it('the seats are elected at every even year primary, never in an odd year', async () => {
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        expect(
          rules.contests({ office: saline, year }).map((c) => c.date),
          String(year),
        ).toEqual(year % 2 === 0 ? [primaryDay(year)] : []);
      }
    });
    // Worked by hand from 25-203: the first Tuesdays of August 2028 and 2030.
    expect([primaryDay(2028), primaryDay(2030)]).toEqual(['2028-08-01', '2030-08-06']);
  });

  it('the text of 25-203 in force on each primary', () => {
    // L. 2023, ch. 79 amended 25-203 from July 1, 2023 (D-330): 2020 and 2022 cite the 2020 text.
    const citation = (year: number) => rules.contests({ office: saline, year })[0]?.dateCitation;
    expect(citation(2020)).toEqual(PRIMARY_DAY_2020);
    expect(citation(2022)).toEqual(PRIMARY_DAY_2020);
    expect(citation(2024)).toEqual(PRIMARY_DAY);
    expect(PRIMARY_DAY_2020.validTo).toBe('2023-06-30');
    expect(PRIMARY_DAY.validFrom).toBe('2023-07-01');
  });

  it('a weekend June 1 moves as the statute says', async () => {
    // The 2024 fixture: June 1, 2024 a Saturday, published as Monday, June 3 (Douglas County). By
    // hand from 25-205(a): June 1, 2030 is a Saturday and moves to Monday, June 3; June 1, 2025 is a
    // Sunday, but no party seat is elected in an odd year.
    expect(DEADLINE.quote).toContain('if such date falls on Saturday, Sunday or a holiday');
    await eachZone(() => {
      const closes = (office: OfficeRef, year: number) =>
        rules.filingTracks({ office, contest: primary(year) })[0]?.closesOn.value;
      expect(weekdayOf('2024-06-01')).toBe(6);
      expect(closes(douglas, 2024)).toBe('2024-06-03');
      expect(closes(saline, 2026)).toBe('2026-06-01');
      expect(weekdayOf('2030-06-01')).toBe(6);
      expect(closes(saline, 2030)).toBe('2030-06-03');
      expect(closes(saline, 2028)).toBe('2028-06-01');
    });
  });

  it('a write-in candidate files nothing, so no write-in track is returned', () => {
    // 25-213(d): five write-in votes elect where no declaration was filed; 25-305(h) and
    // 25-3002(b)(7) require an affidavit of no party office.
    expect(WRITE_IN_VOTES.quote).toContain('at least five write-in votes');
    for (const year of [2020, 2024, 2026]) {
      const kinds = rules
        .filingTracks({ office: saline, contest: primary(year) })
        .map((t) => t.track);
      expect(kinds).not.toContain('write_in');
      expect(kinds).not.toContain('independent');
    }
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: saline, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: saline, contest: general })).toBeNull();
    expect(rules.certificationDate({ office: saline, contest: primary(2026) })).toBeNull();
    expect(saline.templateKey).toBe(PRECINCT_COMMITTEE_KEY);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = ksHolidays;
    expect(() =>
      ksPartyPart.contests({ office: { ...saline, schedule: 'ks_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('KS party: unknown schedule ks_primary'));
    expect(() =>
      ksPartyPart.filingTracks(
        { office: { ...saline, trackSet: 'ks_partisan' }, contest: primary(2026) },
        holidays,
      ),
    ).toThrow(new RangeError('KS party: unknown track set ks_partisan'));
    expect(() => rules.contests({ office: saline, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: saline, year: 2101 })).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml has no KS row; no 2027 or 2028 date is published yet (D-380).
    for (const fixture of KS_PARTY_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

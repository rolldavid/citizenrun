import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MD_PARTY_FIXTURES, MD_PARTY_STATE_TEST_CASES } from '../../__fixtures__/md/party/index.ts';
import {
  CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
  CENTRAL_COMMITTEE_MEMBER,
} from '../../__fixtures__/md/party/offices.ts';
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
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CENTRAL_COMMITTEE_FEE,
  CERTIFICATE_DEADLINE,
  CERTIFICATE_DEADLINE_2022,
  CHAPTER_311_EFFECTIVE,
  ELECTED_AT_PRIMARY,
  FIRST_SERVED_YEAR,
  FOURTH_TUESDAY_IN_JUNE,
  LOCAL_BOARD,
  MD_PARTY_CENTRAL_COMMITTEE,
  NO_CAMPAIGN_ACCOUNT,
  PARTY_AFFILIATION,
  PARTY_OFFICE_TYPE,
  PRIMARY_2022,
  mdPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MD', mdPartyPart);

/**
 * The federal list starts in 2021, so the 2018 case is the state test's (README "Rules parts" item
 * 4), which runs it with Maryland's holidays. A test calendar stands in for them here on that case
 * only: no holiday before 2021 (none falls on Tuesday 27 February 2018; Washington's Birthday was 19
 * February), the federal list from 2021.
 */
const federalFrom2021: StateHolidays = (year) => ({
  state: 'MD',
  year,
  holidays: year >= 2021 ? federalHolidays(year) : [],
});
const withEarlyYears = partRulesForTest('MD', mdPartyPart, federalFrom2021);

const STATE_ONLY: ReadonlySet<string> = new Set(MD_PARTY_STATE_TEST_CASES);
const familyFixtures: readonly RulesFixture[] = MD_PARTY_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const member: OfficeRef = fixtureOffice('MD', CENTRAL_COMMITTEE_MEMBER, 'central committee member');
const carroll: OfficeRef = fixtureOffice(
  'MD',
  CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
  'carroll republican central committee',
);

const declaration: RuleDeclaration = {
  id: 'md.md_party_central_committee.party_primary',
  trackSet: MD_PARTY_CENTRAL_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The certificate is due on the last Tuesday in February, from 22 to 29 February; no legal holiday falls on a Tuesday in those days (Presidents Day is the third Monday), and the 2022 order date, Friday 15 April 2022, is a business day.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures: familyFixtures,
  declaredRules: [declaration],
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov'],
  // A central committee member is chosen at the party's primary only: no independent filer exists.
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

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return MD_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('MD', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Maryland party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(MD_PARTY_STATE_TEST_CASES).toEqual(['md-2018-primary-centralCommitteeMember']);
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
      // On the federal list alone the rule has two case years (2022, 2026); the third is the
      // state test's 2018 case.
      expect(checkThreeYearsAndRoll(SUITE).map((p) => p.detail)).toEqual([
        'cases in 2 contest years (2022, 2026); at least three are needed',
      ]);
      // Every case, the 2018 one included, on the test calendar: the three years and the never-roll
      // walk from 2018 to 2060 hold.
      const whole: StateSuiteInput = {
        ...SUITE,
        rules: withEarlyYears,
        fixtures: MD_PARTY_FIXTURES,
      };
      for (const check of [checkMatchesCalendar, checkValidFrom, checkThreeYearsAndRoll]) {
        expect(check(whole)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/md/party.yaml names each id.
    expect(mdPartyPart.family).toBe('party');
    expect(mdPartyPart.schedules).toEqual([MD_PARTY_CENTRAL_COMMITTEE]);
    expect(mdPartyPart.trackSets).toEqual([MD_PARTY_CENTRAL_COMMITTEE]);
    for (const id of [...mdPartyPart.schedules, ...mdPartyPart.trackSets]) {
      expect(id).toMatch(/^md_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(mdPartyPart.schedules);
    expect(rules.trackSets).toEqual(mdPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // 2018, 2022 and 2026 for both offices; none in 2024.
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // No petition or independent route for a party office, and write-ins are the general's only.
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(mdPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-01-07');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MD');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // No campaign account is required of a central committee candidate: no register_committee.
      expect(NO_CAMPAIGN_ACCOUNT.quote).toBe('Central Committee County No No $10.00');
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
        'file_paperwork',
      ]);
      expect(plan.steps[0]?.note).toEqual({
        quote: PARTY_AFFILIATION.quote,
        sourceUrl: PARTY_AFFILIATION.sourceUrl,
        ruleCitation: 'Md. Code, Election Law § 5-203(a)(2)',
      });
      expect(plan.steps[5]?.note?.ruleCitation).toBe('Md. Code, Election Law § 5-302(c)(1)');
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-01-07')).toBeNull();
    }
    expect(rules.runPlan('party-precinct-committee', 'party_primary', '2026-01-07')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2017-12-31')).toBeNull();
  });

  it('central committee seats have a party primary', async () => {
    // The 2026 gubernatorial primary of the State Board's calendar, 23 June 2026; the office's own
    // party is set by the expand stage (PIPE-expand step 8), so the rules give none.
    await eachZone(() => {
      for (const office of [member, carroll]) {
        const [contest, ...rest] = rules.contests({ office, year: 2026 });
        expect(rest).toEqual([]);
        expect(contest).toMatchObject({
          date: '2026-06-23',
          kind: 'primary',
          party: null,
          electsOutright: true,
        });
        expect(contest?.dateCitation).toBe(FOURTH_TUESDAY_IN_JUNE);
        const tracks = rules.filingTracks({
          office,
          contest: { date: '2026-06-23', kind: 'primary', party: 'republican' },
        });
        expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
      }
    });
    expect(ELECTED_AT_PRIMARY.quote).toContain(
      'shall elect the members of the county central committee',
    );
  });

  it('the 2026 certificate deadline closes at the stated hour', () => {
    const contest: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'democratic' };
    const [track] = rules.filingTracks({ office: member, contest });
    expect(track?.closesOn).toEqual({ value: '2026-02-24', citation: CERTIFICATE_DEADLINE });
    expect(track?.closesTime).toEqual({ value: '21:00', citation: CERTIFICATE_DEADLINE });
    expect(CERTIFICATE_DEADLINE.quote).toContain(
      'not later than 9 p.m. on the last Tuesday in February',
    );
    expect(track?.fee).toEqual({
      value: { kind: 'fixed', cents: 1000 },
      citation: CENTRAL_COMMITTEE_FEE,
    });
    expect(CENTRAL_COMMITTEE_FEE.quote).toBe('member of a party central committee $10');
    expect(track?.whereToFile).toEqual({
      value: 'The local board of elections of the county',
      citation: LOCAL_BOARD,
    });
    expect(track?.withdrawalDeadline?.value).toBe('2026-03-06');
    expect(track?.withdrawalDeadline?.citation.citation).toBe(
      'Md. Code, Election Law §§ 5-502(a), 1-301(b)',
    );
    // No opening day, petition or signature rule was written for the party office.
    expect([track?.opensOn, track?.petitionOpens, track?.petitionDue, track?.signatures]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('one-time dates come from their versions', async () => {
    await eachZone(() => {
      // 2022: the Court of Appeals' dates, as the State Board's 2022 calendar states them.
      const [c2022] = rules.contests({ office: member, year: 2022 });
      expect(c2022?.date).toBe('2022-07-19');
      expect(c2022?.dateCitation).toBe(PRIMARY_2022);
      expect(PRIMARY_2022.citation).toContain('Order of the Court of Appeals of Maryland');
      const [t2022] = rules.filingTracks({
        office: member,
        contest: { date: '2022-07-19', kind: 'primary', party: null },
      });
      expect(t2022?.closesOn).toEqual({ value: '2022-04-15', citation: CERTIFICATE_DEADLINE_2022 });
      // The statute's 2022 dates (28 June, 22 February) give no contest and no track.
      expect(
        rules.filingTracks({
          office: member,
          contest: { date: '2022-06-28', kind: 'primary', party: null },
        }),
      ).toEqual([]);
      // 2026: the general rule's date, equal to the 2026 fixture.
      const [c2026] = rules.contests({ office: member, year: 2026 });
      expect(c2026?.date).toBe('2026-06-23');
    });
  });

  it('the primary moved from the last to the fourth Tuesday in June on 1 October 2025', () => {
    // Worked by hand. 2018: the last Tuesday in June is 26 June. 2026: the Tuesdays of June are 2, 9,
    // 16, 23 and 30, so the fourth is 23 June (the last would be 30 June). 2030: 4, 11, 18, 25, so 25
    // June. 2034: 6, 13, 20, 27, so 27 June. 2038: 1, 8, 15, 22, 29, so 22 June (not 29 June). The
    // certificate is due on the last Tuesday in February: 27 February 2018, 24 February 2026, 26
    // February 2030, 28 February 2034, 23 February 2038 (28 February 2038 is a Sunday).
    expect(CHAPTER_311_EFFECTIVE.quote).toBe('That this Act shall take effect October 1, 2025.');
    expect(FOURTH_TUESDAY_IN_JUNE.validFrom).toBe('2025-10-01');
    const want: Record<number, readonly [string, string]> = {
      2018: ['2018-06-26', '2018-02-27'],
      2026: ['2026-06-23', '2026-02-24'],
      2030: ['2030-06-25', '2030-02-26'],
      2034: ['2034-06-27', '2034-02-28'],
      2038: ['2038-06-22', '2038-02-23'],
    };
    for (const [year, [primary, deadline]] of Object.entries(want)) {
      const [contest] = rules.contests({ office: carroll, year: Number(year) });
      expect(contest?.date, year).toBe(primary);
      const [track] = rules.filingTracks({
        office: carroll,
        contest: { date: primary, kind: 'primary', party: 'republican' },
      });
      expect(track?.closesOn.value, year).toBe(deadline);
    }
  });

  it('central committees are elected only in the gubernatorial years', () => {
    for (let year = FIRST_SERVED_YEAR; year <= 2034; year += 1) {
      const dates = rules.contests({ office: member, year }).map((c) => c.date);
      expect(dates.length, String(year)).toBe((year - 2018) % 4 === 0 ? 1 : 0);
    }
  });

  it('a contest other than the gubernatorial primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const presidential: ContestRef = { date: '2024-05-14', kind: 'primary', party: 'democratic' };
    const primary: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'democratic' };
    for (const office of [member, carroll]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.filingTracks({ office, contest: presidential })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
      expect(rules.certificationDate({ office, contest: primary })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MD', year, holidays: [] });
    expect(() =>
      mdPartyPart.contests({ office: { ...member, schedule: 'md_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('MD party: unknown schedule md_primary'));
    expect(() =>
      mdPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'md_partisan' },
          contest: { date: '2026-06-23', kind: 'primary', party: null },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MD party: unknown track set md_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: carroll, year: 2101 })).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // Maryland has no computed wave-dates row; no 2028 date of any kind is a fixture (D-380).
    const text = JSON.stringify(MD_PARTY_FIXTURES);
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
  });
});

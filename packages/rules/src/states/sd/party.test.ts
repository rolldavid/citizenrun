import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SD_PARTY_FIXTURES } from '../../__fixtures__/sd/party/index.ts';
import {
  CONVENTION_DELEGATE,
  PRECINCT_COMMITTEE_MEMBER,
} from '../../__fixtures__/sd/party/offices.ts';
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
  CIRCULATION_OPENS,
  COUNTY_CANVASS,
  FIRST_SERVED_YEAR,
  NO_WRITE_IN,
  PARTY_OFFICE_TYPE,
  PARTY_REGISTRATION,
  PETITION_DEADLINE,
  PETITION_DEADLINE_BEFORE_2026_LAW,
  SD_PARTY_CONVENTION_DELEGATE,
  SD_PARTY_PRECINCT_COMMITTEE,
  SD_PARTY_PRIMARY,
  sdPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('SD', sdPartyPart);

const committee: OfficeRef = fixtureOffice('SD', PRECINCT_COMMITTEE_MEMBER, 'precinct committee');
const delegate: OfficeRef = fixtureOffice('SD', CONVENTION_DELEGATE, 'convention delegate');

const statementDeclaration: RuleDeclaration = {
  id: 'sd.sd_party_precinct_committee.party_primary',
  trackSet: SD_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'SDCL 12-5-4 closes the statement on the last Tuesday in March, always one of 25 to 31 March; no legal holiday of SDCL 1-5-1 and none of the federal list falls on a day from 25 to 31 March, so the close is always a business day',
  },
};

const petitionDeclaration: RuleDeclaration = {
  id: 'sd.sd_party_convention_delegate.party_primary',
  trackSet: SD_PARTY_CONVENTION_DELEGATE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn', 'petitionDue'],
    reason:
      'SDCL 12-6-4 closes the petition on the last Tuesday of March (25 to 31 March) for contests before 1 July 2026 and on the third Tuesday of March (15 to 21 March) after; no legal holiday of SDCL 1-5-1 and none of the federal list falls in March, so the close is always a business day',
  },
};

const SUITE: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures: SD_PARTY_FIXTURES,
  declaredRules: [statementDeclaration, petitionDeclaration],
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'www.scstatehouse.gov'],
  // A party office is chosen at the party's primary only: no independent filer exists (SDCL 12-6-1,
  // 12-6-4).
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
  return SD_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('SD', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('South Dakota party part', () => {
  it('fixtures reproduce the published calendars', async () => {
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
    // The pipeline's family test checks that data/templates/sd/party.yaml names each id.
    expect(sdPartyPart.family).toBe('party');
    expect(sdPartyPart.schedules).toEqual([SD_PARTY_PRIMARY]);
    expect(sdPartyPart.trackSets).toEqual([
      SD_PARTY_PRECINCT_COMMITTEE,
      SD_PARTY_CONVENTION_DELEGATE,
    ]);
    for (const id of [...sdPartyPart.schedules, ...sdPartyPart.trackSets]) {
      expect(id).toMatch(/^sd_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(sdPartyPart.schedules);
    expect(rules.trackSets).toEqual(sdPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('no write-in track', () => {
    // SDCL 12-20-21.2: a written-in name is not counted, so no contest offers a write-in track.
    expect(NO_WRITE_IN.quote).toContain('the write-in vote may not be counted');
    for (const { office, contest } of fixtureContests()) {
      const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
      expect(kinds).not.toContain('write_in');
    }
  });

  it('run plans pass the shared check', () => {
    expect(sdPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-01-05');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'SD');
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      // One office type holds both seats, so only the party-registration rule is noted.
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
      ]);
      expect(plan.steps[0]?.note?.quote).toBe(PARTY_REGISTRATION.quote);
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-05')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('party offices are elected at every primary, in even years', async () => {
    // SDCL 12-2-1: the first Tuesday after the first Monday in June of every even-numbered year.
    // 12-5-4: the statement by the last Tuesday in March. 12-6-4: the petition by the last Tuesday
    // of March before SL 2026, ch 35 and by the third Tuesday of March from 1 July 2026. Worked by
    // hand: 1 June 2028 is a Thursday, so the first Monday is 5 June and the primary 6 June; 1 March
    // 2028 is a Wednesday, so the Tuesdays are 7, 14, 21 and 28 March. 1 June 2030 is a Saturday:
    // Monday 3 June, primary 4 June; 1 March 2030 is a Friday: Tuesdays 5, 12, 19 and 26 March.
    const expected: Record<number, readonly [string, string, string]> = {
      2022: ['2022-06-07', '2022-03-29', '2022-03-29'],
      2024: ['2024-06-04', '2024-03-26', '2024-03-26'],
      2026: ['2026-06-02', '2026-03-31', '2026-03-31'],
      2028: ['2028-06-06', '2028-03-28', '2028-03-21'],
      2030: ['2030-06-04', '2030-03-26', '2030-03-19'],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const dates = expected[year];
        for (const office of [committee, delegate]) {
          const contests = rules.contests({ office, year });
          if (dates === undefined) {
            expect(contests).toEqual([]);
            continue;
          }
          expect(
            contests.map(({ date, kind, party, electsOutright }) => [
              date,
              kind,
              party,
              electsOutright,
            ]),
          ).toEqual([[dates[0], 'primary', 'republican', true]]);
        }
        if (dates === undefined) {
          continue;
        }
        const contest: ContestRef = { date: dates[0], kind: 'primary', party: 'republican' };
        const [statement] = rules.filingTracks({ office: committee, contest });
        expect(statement?.closesOn.value).toBe(dates[1]);
        expect(statement?.closesOn.citation.citation).toBe('SDCL 12-5-4');
        const [petition] = rules.filingTracks({ office: delegate, contest });
        expect(petition?.closesOn.value).toBe(dates[2]);
        expect(petition?.closesOn.citation).toBe(
          year <= 2026 ? PETITION_DEADLINE_BEFORE_2026_LAW : PETITION_DEADLINE,
        );
      }
    });
  });

  it('the precinct committee statement is the whole filing, with the county auditor', () => {
    const contest: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: committee, contest });
    expect(track?.whereToFile?.value).toBe('the county auditor');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.citation.quote).toBe(
      'The statement, when properly filed, operates as a nominating petition for that office.',
    );
    expect([track?.opensOn, track?.closesTime, track?.fee?.value, track?.petitionDue]).toEqual([
      null,
      null,
      { kind: 'none' },
      null,
    ]);
    // The county canvass closes six calendar days after the primary (SDCL 12-20-36).
    expect(rules.certificationDate({ office: committee, contest })).toEqual({
      value: '2026-06-08',
      citation: COUNTY_CANVASS,
    });
  });

  it("a delegate's petition circulates from 1 January and closes at five p.m.", () => {
    const contest: ContestRef = { date: '2028-06-06', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: delegate, contest });
    expect(track?.opensOn).toEqual({ value: '2028-01-01', citation: PETITION_DEADLINE });
    expect(track?.petitionOpens).toEqual({ value: '2028-01-01', citation: CIRCULATION_OPENS });
    const [precinct] = rules.filingTracks({ office: committee, contest });
    expect(precinct?.opensOn).toBeNull();
    expect(precinct?.petitionOpens).toBeNull();
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.petitionDue?.value).toBe('2028-03-21');
    expect(track?.withdrawalDeadline?.value).toBe('2028-03-23');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('SDCL 12-6-8.1');
    expect(track?.whereToFile?.value).toBe('the county auditor');
    expect(track?.whereToFile?.citation.citation).toBe('SDCL 12-6-4');
    // The lesser of one percent of the party's vote for governor and fifty (12-6-7): not a rule
    // the interface states, so not given.
    expect(track?.signatures).toBeNull();
    const [before] = rules.filingTracks({
      office: delegate,
      contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
    });
    expect(before?.closesTime?.citation.quote).toContain(
      'by the last Tuesday of March at five p.m. local time',
    );
    expect(before?.whereToFile?.citation.validTo).toBe('2026-06-30');
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const office of [committee, delegate]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'SD', year, holidays: [] });
    expect(() =>
      sdPartyPart.contests(
        { office: { ...committee, schedule: 'sd_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('SD party: unknown schedule sd_primary_general'));
    expect(() =>
      sdPartyPart.filingTracks(
        {
          office: { ...committee, trackSet: 'sd_partisan' },
          contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('SD party: unknown track set sd_partisan'));
    expect(() => rules.contests({ office: committee, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committee, year: 2101 })).toThrow(RangeError);
  });
});

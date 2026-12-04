import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SD_PARTY_FIXTURES } from '../../__fixtures__/sd/party/index.ts';
import { PRECINCT_COMMITTEEMAN } from '../../__fixtures__/sd/party/offices.ts';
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
  COUNTY_CANVASS,
  FIRST_SERVED_YEAR,
  NO_WRITE_IN,
  PARTY_OPTION,
  PRECINCT_COMMITTEE_TYPE,
  SD_PARTY_PRECINCT_COMMITTEE,
  SD_PARTY_PRIMARY,
  STATEMENT_DEADLINE,
  sdPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('SD', sdPartyPart);

const committeeman: OfficeRef = fixtureOffice('SD', PRECINCT_COMMITTEEMAN, 'precinct committeeman');
const committeewoman: OfficeRef = { ...committeeman, templateKey: 'precinct-committeewoman' };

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

const SUITE: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures: SD_PARTY_FIXTURES,
  declaredRules: [statementDeclaration],
  officialHosts: ['sdsos.gov', 'sdlegislature.gov'],
  // A precinct committee seat is chosen at the party's primary only: no independent filer exists
  // (SDCL 12-5-2, 12-5-9).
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
    expect(sdPartyPart.trackSets).toEqual([SD_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...sdPartyPart.schedules, ...sdPartyPart.trackSets]) {
      expect(id).toMatch(/^sd_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(sdPartyPart.schedules);
    expect(rules.trackSets).toEqual(sdPartyPart.trackSets);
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

  it('no write-in track', () => {
    // SDCL 12-20-21.2: a written-in name is not counted, so no contest offers a write-in track.
    expect(NO_WRITE_IN.quote).toContain('the write-in vote may not be counted');
    for (const { office, contest } of fixtureContests()) {
      for (const seat of [office, { ...office, templateKey: 'precinct-committeewoman' }]) {
        const kinds = rules.filingTracks({ office: seat, contest }).map((t) => t.track);
        expect(kinds).not.toContain('write_in');
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(sdPartyPart.runPlanOfficeTypes).toEqual([PRECINCT_COMMITTEE_TYPE]);
    const plan = rules.runPlan(PRECINCT_COMMITTEE_TYPE, 'party_primary', '2026-01-05');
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
      const ballotLine = plan.steps.find((s) => s.id === 'choose_ballot_line');
      expect(ballotLine?.note?.ruleCitation).toBe('SDCL 12-5-2');
      const filing = plan.steps.find((s) => s.id === 'file_paperwork');
      expect(filing?.note?.quote).toBe(STATEMENT_DEADLINE.quote);
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PRECINCT_COMMITTEE_TYPE, track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-05')).toBeNull();
    expect(rules.runPlan(PRECINCT_COMMITTEE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct committee seats are elected at every primary, in even years', async () => {
    // SDCL 12-2-1: the first Tuesday after the first Monday in June of every even-numbered year;
    // 12-5-4: the statement by the last Tuesday in March. Worked by hand: 1 June 2028 is a
    // Thursday, so the first Monday is 5 June and the primary 6 June; 31 March 2028 is a Friday, so
    // the last Tuesday is 28 March. 1 June 2030 is a Saturday: Monday 3 June, primary 4 June; 31
    // March 2030 is a Sunday: Tuesday 26 March.
    const expected: Record<number, readonly [string, string]> = {
      2022: ['2022-06-07', '2022-03-29'],
      2024: ['2024-06-04', '2024-03-26'],
      2026: ['2026-06-02', '2026-03-31'],
      2028: ['2028-06-06', '2028-03-28'],
      2030: ['2030-06-04', '2030-03-26'],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        for (const seat of [committeeman, committeewoman]) {
          const contests = rules.contests({ office: seat, year });
          const dates = expected[year];
          if (dates === undefined) {
            expect(contests).toEqual([]);
            continue;
          }
          const [primary, close] = dates;
          expect(
            contests.map(({ date, kind, party, electsOutright }) => [
              date,
              kind,
              party,
              electsOutright,
            ]),
          ).toEqual([[primary, 'primary', 'republican', true]]);
          const [track] = rules.filingTracks({
            office: seat,
            contest: { date: primary, kind: 'primary', party: 'republican' },
          });
          expect(track?.closesOn.value).toBe(close);
          expect(track?.closesOn.citation.citation).toBe('SDCL 12-5-4');
        }
      }
    });
  });

  it('the statement is the whole filing, with the county auditor', () => {
    const contest: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: committeeman, contest });
    expect(track?.whereToFile?.value).toBe('the county auditor');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.citation.quote).toBe(
      'The statement, when properly filed, operates as a nominating petition for that office.',
    );
    expect([track?.opensOn, track?.closesTime, track?.fee, track?.petitionDue]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    // The county canvass closes six calendar days after the primary (SDCL 12-20-36).
    expect(rules.certificationDate({ office: committeeman, contest })).toEqual({
      value: '2026-06-08',
      citation: COUNTY_CANVASS,
    });
    expect(PARTY_OPTION.quote).toContain("in the party's constitution or bylaws");
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: committeeman, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: committeeman, contest: general })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'SD', year, holidays: [] });
    expect(() =>
      sdPartyPart.contests(
        { office: { ...committeeman, schedule: 'sd_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('SD party: unknown schedule sd_primary_general'));
    expect(() =>
      sdPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'sd_partisan' },
          contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('SD party: unknown track set sd_partisan'));
    expect(() => rules.contests({ office: committeeman, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeman, year: 2101 })).toThrow(RangeError);
  });
});

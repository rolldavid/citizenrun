// Rhode Island's party family part, run alone on Rhode Island's legal holidays (the statewide
// family's list). Every expected date is worked by hand from R.I. Gen. Laws §§ 17-1-7, 17-12-4,
// 17-12-6, 17-12-8, 17-14-1, 17-14-4, 17-14-11, 17-14-13, 17-14-15 and 17-15-1 (with P.L. 2026,
// ch. 13) and the holidays of § 25-1-1, or read from the Department of State's published calendars
// the fixtures reproduce, never from the module's output.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  RI_PARTY_DECLARED_RULES,
  RI_PARTY_FIXTURES,
  RI_PARTY_STATE_TEST_CASES,
} from '../../__fixtures__/ri/party/index.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from '../../__fixtures__/ri/party/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { riHolidays } from './holidays.ts';
import {
  DECLARATION_HOUR,
  DECLARATION_PERIOD,
  ENDORSED_SLATE,
  FIRST_SERVED_YEAR,
  PAPERS_DUE,
  PAPERS_PREPARED,
  PARTY_OFFICE_TYPE,
  RI_PARTY_COMMITTEE,
  RI_PARTY_COMMITTEE_TRACKS,
  UNENDORSED_SIGNATURES,
  WHERE_TO_FILE,
  WITHDRAWAL,
  riPartyPart,
} from './party.ts';

const rules = partRulesForTest('RI', riPartyPart, riHolidays);

const member: OfficeRef = fixtureOffice('RI', WARD_TOWN_COMMITTEE_MEMBER, 'ward committee');

const SUITE: StateSuiteInput = {
  state: 'RI',
  rules,
  fixtures: RI_PARTY_FIXTURES,
  declaredRules: RI_PARTY_DECLARED_RULES,
  // The state portal (the Department of State's press releases), the City of Providence (its copies
  // of the Department's calendar guides), the Department's and the Board's own hosts, and the
  // General Assembly's statutes.
  officialHosts: [
    'www.ri.gov',
    'providenceri.gov',
    'vote.sos.ri.gov',
    'elections.ri.gov',
    'webserver.rilegislature.gov',
    'rilegislature.gov',
  ],
  // A committee member is chosen at the party's primary only (§§ 17-12-6, 17-15-7(b)): no
  // independent filer.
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

const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return RI_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('RI', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Rhode Island party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(RI_PARTY_STATE_TEST_CASES).toEqual([]);
    expect(RI_PARTY_DECLARED_RULES.map((d) => d.id)).toEqual([
      'ri.ri_party_committee.party_primary',
    ]);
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
    // The pipeline's family test checks that data/templates/ri/party.yaml names each id.
    expect(riPartyPart.family).toBe('party');
    expect(riPartyPart.schedules).toEqual([RI_PARTY_COMMITTEE]);
    expect(riPartyPart.trackSets).toEqual([RI_PARTY_COMMITTEE_TRACKS]);
    for (const id of [...riPartyPart.schedules, ...riPartyPart.trackSets]) {
      expect(id).toMatch(/^ri_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(riPartyPart.schedules);
    expect(rules.trackSets).toEqual(riPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(2);
      for (const { office, contest } of contests) {
        // The pipeline gives each contest its party jurisdiction's party; the tracks are the same.
        for (const party of [null, 'democratic', 'republican']) {
          const kinds = rules
            .filingTracks({ office, contest: { ...contest, party } })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary']);
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(riPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-12-16');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'RI');
      expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'petition_due', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // The committee's endorsed slate is no track: collect_signatures quotes the section that
      // spares it the papers (P6 item 5); file_paperwork quotes the papers' due day it anchors on.
      expect(
        plan.steps.filter((s) => s.note !== null).map((s) => [s.id, s.note?.ruleCitation]),
      ).toEqual([
        ['collect_signatures', 'R.I. Gen. Laws § 17-14-4.1'],
        ['file_paperwork', 'R.I. Gen. Laws § 17-14-11(a)'],
      ]);
      expect(plan.steps[2]?.note?.quote).toBe(ENDORSED_SLATE.quote);
      expect(plan.steps[5]?.note?.quote).toBe(PAPERS_DUE.quote);
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-12-16')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-12-16')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('committees are elected at the primary of every even year', async () => {
    // § 17-15-1: the eighth Tuesday before the general election (§ 17-4-4's Tuesday after the first
    // Monday in November), the Wednesday when that Tuesday is the day after Labor Day (from 20 April
    // 2026). Worked by hand: 8 November 2022 less 56 days is 13 September; 5 November 2024 gives
    // 10 September; 3 November 2026 gives Tuesday 8 September, the day after Labor Day (7 September),
    // so Wednesday 9 September; 7 November 2028 gives 12 September (Labor Day is 4 September);
    // 5 November 2030 gives 10 September (Labor Day 2 September); 2 November 2032 gives Tuesday
    // 7 September, the day after Labor Day (6 September), so Wednesday 8 September. None in an odd
    // year.
    const years: Record<number, string> = {
      2022: '2022-09-13',
      2024: '2024-09-10',
      2026: '2026-09-09',
      2028: '2028-09-12',
      2030: '2030-09-10',
      2032: '2032-09-08',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2033; year += 1) {
        const date = years[year];
        expect(
          rules
            .contests({ office: member, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation.citation]),
          String(year),
        ).toEqual(
          date === undefined ? [] : [[date, 'primary', null, true, 'R.I. Gen. Laws § 17-15-1']],
        );
      }
    });
  });

  it('ward committees file for the primary', () => {
    // The 2026 fixture: declarations 22 to 24 June by 4 p.m. with the local board; papers prepared
    // 30 June (two business days after the state committee's endorsement day, 26 June); papers due
    // Friday 10 July, sixty days before Tuesday 8 September; withdrawals at the local board by Monday
    // 13 July. An unendorsed candidate's papers carry fifty signatures; no independent track.
    for (const party of ['democratic', 'republican']) {
      const contest: ContestRef = { date: '2026-09-09', kind: 'primary', party };
      const tracks = rules.filingTracks({ office: member, contest });
      expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
      const [track] = tracks;
      expect(track?.opensOn).toEqual({ value: '2026-06-22', citation: DECLARATION_PERIOD });
      expect(track?.closesOn).toEqual({ value: '2026-06-24', citation: DECLARATION_PERIOD });
      expect(track?.closesTime).toEqual({ value: '16:00', citation: DECLARATION_HOUR });
      expect(track?.petitionOpens).toEqual({ value: '2026-06-30', citation: PAPERS_PREPARED });
      expect(track?.petitionDue).toEqual({ value: '2026-07-10', citation: PAPERS_DUE });
      expect(track?.withdrawalDeadline).toEqual({ value: '2026-07-13', citation: WITHDRAWAL });
      expect(track?.signatures).toEqual({
        value: { kind: 'fixed', count: 50 },
        citation: UNENDORSED_SIGNATURES,
      });
      expect(track?.whereToFile).toEqual({ value: LOCAL_BOARD, citation: WHERE_TO_FILE });
      expect([track?.fee?.value, track?.alternatives]).toEqual([{ kind: 'none' }, []]);
    }
  });

  it('the 2028 deadlines', () => {
    // Worked by hand, a rule test and not a fixture: 30 June 2028 is a Friday, so the last Wednesday
    // in June is 28 June and the period runs 26 to 28 June; the state committee endorses by Friday
    // 30 June, and two business days after it, past Independence Day (Tuesday 4 July), is Wednesday
    // 5 July; sixty days before Tuesday 12 September is Friday 14 July, and the next business day is
    // Monday 17 July.
    const contest: ContestRef = { date: '2028-09-12', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: member, contest });
    expect([
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.petitionOpens?.value,
      track?.petitionDue?.value,
      track?.withdrawalDeadline?.value,
    ]).toEqual(['2028-06-26', '2028-06-28', '2028-07-05', '2028-07-14', '2028-07-17']);
  });

  it('papers prepared before 2025 are not dated', () => {
    // § 17-14-4(a) as read is the text P.L. 2024, ch. 122 left, effective 1 January 2025: the 2022
    // and 2024 contests carry no first day for the papers.
    for (const date of ['2022-09-13', '2024-09-10']) {
      const [track] = rules.filingTracks({
        office: member,
        contest: { date, kind: 'primary', party: 'democratic' },
      });
      expect(track?.petitionOpens, date).toBeNull();
    }
  });

  it('a contest other than the committee primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const primary: ContestRef = { date: '2026-09-09', kind: 'primary', party: 'democratic' };
    expect(rules.filingTracks({ office: member, contest: general })).toEqual([]);
    // The eighth Tuesday of 2026 is not the primary: it moved to the Wednesday.
    expect(
      rules.filingTracks({
        office: member,
        contest: { date: '2026-09-08', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: member,
        contest: { date: '2025-09-09', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
    expect(rules.certificationDate({ office: member, contest: general })).toBeNull();
    expect(rules.certificationDate({ office: member, contest: primary })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'RI', year, holidays: [] });
    expect(() =>
      riPartyPart.contests(
        { office: { ...member, schedule: 'ri_statewide' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('RI party: unknown schedule ri_statewide'));
    expect(() =>
      riPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ri_partisan' },
          contest: { date: '2026-09-09', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('RI party: unknown track set ri_partisan'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // The RI row of data/wave-dates.yaml (2028-06-26) is computed from § 17-14-1 (D-380).
    const text = JSON.stringify(RI_PARTY_FIXTURES);
    expect(text).not.toContain('2028-06-26');
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    expect(text).not.toMatch(/"2027-\d\d-\d\d"/);
  });
});

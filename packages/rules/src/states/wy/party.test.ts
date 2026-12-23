// Wyoming's party family part, run alone on the federal holiday list (D-950; README "Rules parts"
// item 4). Every expected date is worked by hand from the cited sections and the published
// calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WY_PARTY_FIXTURES, WY_PARTY_STATE_TEST_CASES } from '../../__fixtures__/wy/party/index.ts';
import {
  PRECINCT_COMMITTEEMAN,
  PRECINCT_COMMITTEEWOMAN,
} from '../../__fixtures__/wy/party/offices.ts';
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
  CERTIFIED_RESULTS,
  DEEMED_ELECTED,
  FIRST_SERVED_YEAR,
  NO_FEE,
  PARTY_OFFICE_TYPE,
  PRIMARY_DAY,
  REGISTERED_RESIDENT,
  WHERE_TO_FILE,
  WINDOW,
  WY_PARTY_PRECINCT_COMMITTEE,
  WY_PARTY_PRIMARY,
  wyPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('WY', wyPartyPart);

const man: OfficeRef = fixtureOffice('WY', PRECINCT_COMMITTEEMAN, 'precinct committeeman');
const woman: OfficeRef = fixtureOffice('WY', PRECINCT_COMMITTEEWOMAN, 'precinct committeewoman');

/**
 * The primary is the first Tuesday after the third Monday in August (August 16 to 22), so the
 * application opens 96 days before it on a Thursday, May 12 to 18, and closes 81 days before it on
 * a Friday, May 27 to June 2. Neither the federal list nor W.S. 8-4-101 names a holiday on any of
 * those days (Memorial Day is the last Monday in May), so W.S. 22-2-110(a) never moves them.
 */
const declarationRule: RuleDeclaration = {
  id: 'wy.wy_party_precinct_committee.party_primary',
  trackSet: WY_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn'],
    reason:
      'The application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); no holiday falls on those days.',
  },
};

const STATE_ONLY: ReadonlySet<string> = new Set(WY_PARTY_STATE_TEST_CASES);

const SUITE: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures: WY_PARTY_FIXTURES.map((fixture) => ({
    ...fixture,
    cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
  })),
  declaredRules: [declarationRule],
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // A precinct seat is filled at its party's primary by the party's registered members only
  // (W.S. 22-4-101(b), 22-5-204(b)): no independent filer exists.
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
  return WY_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('WY', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Wyoming party part', () => {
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
    // The pipeline's family test checks that data/templates/wy/party.yaml names each id.
    expect(wyPartyPart.family).toBe('party');
    expect(wyPartyPart.schedules).toEqual([WY_PARTY_PRIMARY]);
    expect(wyPartyPart.trackSets).toEqual([WY_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...wyPartyPart.schedules, ...wyPartyPart.trackSets]) {
      expect(id).toMatch(/^wy_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(wyPartyPart.schedules);
    expect(rules.trackSets).toEqual(wyPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // Three years, two offices, two parties.
      expect(contests).toHaveLength(12);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(wyPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-05-14');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'WY');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
        'check_eligibility',
        'file_paperwork',
      ]);
      expect(plan.steps[0]?.note?.quote).toBe(REGISTERED_RESIDENT.quote);
      expect(plan.steps[5]?.note?.ruleCitation).toBe(WHERE_TO_FILE.citation);
    }
    // The part answers no other track, so the generic template applies; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-05-14')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-05-14')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct committee seats file for the primary', async () => {
    // W.S. 22-2-104(b): the first Tuesday after the third Monday in August of each general election
    // year; 22-5-209: 96 and 81 days before it. Worked by hand: 1 August 2028 is a Tuesday, so the
    // third Monday is 21 August and the primary 22 August; 96 days before is Thursday 18 May and 81
    // days before is Friday 2 June. 1 August 2030 is a Thursday: Monday 19 August, primary 20
    // August; 16 May and 31 May.
    const expected: Record<number, readonly [string, string, string, readonly string[]]> = {
      2022: ['2022-08-16', '2022-05-12', '2022-05-27', ['democratic', 'republican']],
      2024: ['2024-08-20', '2024-05-16', '2024-05-31', ['democratic', 'republican']],
      2026: ['2026-08-18', '2026-05-14', '2026-05-29', ['democratic', 'republican']],
      2028: [
        '2028-08-22',
        '2028-05-18',
        '2028-06-02',
        ['constitution', 'democratic', 'republican'],
      ],
      2030: [
        '2030-08-20',
        '2030-05-16',
        '2030-05-31',
        ['constitution', 'democratic', 'republican'],
      ],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const dates = expected[year];
        for (const office of [man, woman]) {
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
          ).toEqual(dates[3].map((party) => [dates[0], 'primary', party, true]));
          expect(contests[0]?.dateCitation).toBe(PRIMARY_DAY);
          for (const { date, kind, party } of contests) {
            const tracks = rules.filingTracks({ office, contest: { date, kind, party } });
            // One party_primary track for the party's contest, and no independent track.
            expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
            const [application] = tracks;
            expect([application?.opensOn?.value, application?.closesOn.value]).toEqual([
              dates[1],
              dates[2],
            ]);
            expect(application?.closesOn.citation).toBe(WINDOW);
            // A precinct seat files with the county clerk, with no fee.
            expect(application?.whereToFile).toEqual({
              value: 'the county clerk',
              citation: WHERE_TO_FILE,
            });
            expect(application?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
          }
        }
      }
    });
  });

  it('the most votes on the party ballot elect', () => {
    // W.S. 22-5-218: the candidates with the most votes on each party ballot are deemed elected.
    expect(DEEMED_ELECTED.quote).toContain('shall be deemed elected');
    for (const contest of rules.contests({ office: man, year: 2026 })) {
      expect(contest.electsOutright).toBe(true);
    }
  });

  it('no closing hour without a source', () => {
    // Primary filing closes at 5:00 PM per the Secretary of State's election calendar.
    for (const { office, contest } of fixtureContests()) {
      for (const track of rules.filingTracks({ office, contest })) {
        expect(track.closesTime?.value).toBe('17:00');
        expect(track.closesTime?.citation.quote).toContain('5:00 PM');
      }
    }
  });

  it('certified results reach the county chairman within 45 days', () => {
    // W.S. 22-4-101(d); the calendars date it Fri Sep 30, 2022, Fri Oct 4, 2024 and Fri Oct 2,
    // 2026. By hand for 2028: 22 August plus 45 days is Friday 6 October.
    for (const [date, certified] of [
      ['2022-08-16', '2022-09-30'],
      ['2024-08-20', '2024-10-04'],
      ['2026-08-18', '2026-10-02'],
      ['2028-08-22', '2028-10-06'],
    ] as const) {
      const contest: ContestRef = { date, kind: 'primary', party: 'republican' };
      expect(rules.certificationDate({ office: woman, contest })).toEqual({
        value: certified,
        citation: CERTIFIED_RESULTS,
      });
    }
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const office of [man, woman]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'WY', year, holidays: [] });
    expect(() =>
      wyPartyPart.contests({ office: { ...man, schedule: 'wy_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('WY party: unknown schedule wy_primary'));
    expect(() =>
      wyPartyPart.filingTracks(
        {
          office: { ...man, trackSet: 'wy_partisan' },
          contest: { date: '2026-08-18', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('WY party: unknown track set wy_partisan'));
    expect(() => rules.contests({ office: man, year: FIRST_SERVED_YEAR - 1 })).toThrow(RangeError);
    expect(() => rules.contests({ office: man, year: 2101 })).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Wyoming row is computed_from_statute; no fixture holds a 2027 or 2028
    // date (D-380).
    for (const fixture of WY_PARTY_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

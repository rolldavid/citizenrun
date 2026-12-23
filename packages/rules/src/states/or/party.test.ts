import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OR_PARTY_FIXTURES } from '../../__fixtures__/or/party/index.ts';
import { PRECINCT_COMMITTEEPERSON } from '../../__fixtures__/or/party/offices.ts';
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
  CERTIFICATE,
  CERTIFICATE_FROM,
  FILING_HOUR,
  FIRST_SERVED_YEAR,
  NO_FEE,
  OR_PARTY_PRECINCT_COMMITTEE,
  OR_PARTY_PRIMARY,
  PARTY_OFFICE_TYPE,
  PRIMARY_DATE,
  QUALIFICATIONS,
  WHERE_TO_FILE,
  WINDOW,
  WITHDRAWAL,
  WRITE_IN_DEADLINE,
  orPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('OR', orPartyPart);

const committeeperson: OfficeRef = fixtureOffice(
  'OR',
  PRECINCT_COMMITTEEPERSON,
  'precinct committeeperson',
);

const PARTIES = ['democratic', 'republican'] as const;

const declarationRule: RuleDeclaration = {
  id: 'or.or_party_precinct_committee.party_primary',
  trackSet: OR_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    // The first day to file is not a day a document is due, so ORS 246.021(1) never moves it; it is
    // a Thursday from 7 to 14 September of the year before (250 days before the primary).
    fields: ['closesOn'],
    reason:
      'ORS 249.037(3) closes the window on the 70th day before the primary, the third Tuesday in May (15 to 21 May, ORS 254.056(2)): a Tuesday from 6 to 12 March. ORS 187.010 names no holiday in March and moves a Saturday holiday only to the Friday and a Sunday holiday only to the Monday, and the federal list has none in March, so the day due is always a business day and ORS 246.021(1) never moves it',
  },
};

const writeInRule: RuleDeclaration = {
  id: 'or.or_party_precinct_committee.write_in',
  trackSet: OR_PARTY_PRECINCT_COMMITTEE,
  track: 'write_in',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'ORS 248.019(1) closes the declaration of write-in candidacy at 8 p.m. on the date of the election, the primary on the third Tuesday in May (15 to 21 May, ORS 254.056(2)). ORS 187.010 puts Memorial Day on the last Monday in May (25 to 31 May) and Juneteenth on 19 June, and moves no holiday onto a Tuesday, so no holiday of the state or the federal list falls on the primary and the date never moves',
  },
};

const SUITE: StateSuiteInput = {
  state: 'OR',
  rules,
  fixtures: OR_PARTY_FIXTURES,
  declaredRules: [declarationRule, writeInRule],
  // The Secretary of State's hosts (its site and its records), a county clerk's host, and the Legislature.
  officialHosts: [
    'sos.oregon.gov',
    'sos.state.or.us',
    'columbiacountyor.gov',
    'oregonlegislature.gov',
  ],
  // A precinct committeeperson is elected by the party's own members at its primary: no
  // independent filer exists (ORS 248.015(1) and (2)).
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

/** Every contest of the served even years 2022 to 2026, as the rules give it. */
function servedContests(): { office: OfficeRef; contest: ContestRef }[] {
  return [2022, 2024, 2026].flatMap((year) =>
    rules.contests({ office: committeeperson, year }).map((out) => ({
      office: committeeperson,
      contest: { date: out.date, kind: out.kind, party: out.party },
    })),
  );
}

describe('Oregon party part', () => {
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
    // The pipeline's family test checks that data/templates/or/party.yaml names each id.
    expect(orPartyPart.family).toBe('party');
    expect(orPartyPart.schedules).toEqual([OR_PARTY_PRIMARY]);
    expect(orPartyPart.trackSets).toEqual([OR_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...orPartyPart.schedules, ...orPartyPart.trackSets]) {
      expect(id).toMatch(/^or_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(orPartyPart.schedules);
    expect(rules.trackSets).toEqual(orPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = servedContests();
      // Three years, two parties.
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary', 'write_in']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(orPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-01-05');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'OR');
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
      ]);
      expect(plan.steps[0]?.note?.quote).toBe(QUALIFICATIONS.quote);
    }
    // The part answers no other track, so the generic template applies; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-05')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct committee persons have a primary per party', async () => {
    // ORS 254.056(2): the third Tuesday in May of even years. 249.037(3): from the 250th to the 70th
    // day before it; 249.170(1): withdrawal by the 67th day. Worked by hand: 1 May 2028 is a Monday,
    // so the Tuesdays are 2, 9 and 16 May and the primary 16 May; 70 days before is 7 March, 67 days
    // 10 March, and 250 days before (2028 is a leap year) 9 September 2027. 1 May 2030 is a
    // Wednesday: Tuesdays 7, 14, 21 May, primary 21 May; 12 March, 15 March, 13 September 2029.
    const expected: Record<number, readonly [string, string, string, string]> = {
      2022: ['2022-05-17', '2021-09-09', '2022-03-08', '2022-03-11'],
      2024: ['2024-05-21', '2023-09-14', '2024-03-12', '2024-03-15'],
      2026: ['2026-05-19', '2025-09-11', '2026-03-10', '2026-03-13'],
      2028: ['2028-05-16', '2027-09-09', '2028-03-07', '2028-03-10'],
      2030: ['2030-05-21', '2029-09-13', '2030-03-12', '2030-03-15'],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const dates = expected[year];
        const contests = rules.contests({ office: committeeperson, year });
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
        ).toEqual(PARTIES.map((party) => [dates[0], 'primary', party, true]));
        expect(contests[0]?.dateCitation).toBe(PRIMARY_DATE);
        for (const { date, kind, party } of contests) {
          const [declaration, writeIn] = rules.filingTracks({
            office: committeeperson,
            contest: { date, kind, party },
          });
          expect(declaration?.track).toBe('party_primary');
          expect([
            declaration?.opensOn?.value,
            declaration?.closesOn.value,
            declaration?.withdrawalDeadline?.value,
          ]).toEqual([dates[1], dates[2], dates[3]]);
          expect(declaration?.closesOn.citation).toBe(WINDOW);
          expect(declaration?.withdrawalDeadline?.citation).toBe(WITHDRAWAL);
          // 246.021(1) states the hour: 5 p.m. of the day the document is due.
          expect(declaration?.closesTime).toEqual({ value: '17:00', citation: FILING_HOUR });
          // A precinct committeeperson files with the county elections official, with no fee.
          expect(declaration?.whereToFile).toEqual({
            value: 'the county elections official',
            citation: WHERE_TO_FILE,
          });
          expect(declaration?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
          expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
          // 248.019(1): the declaration of write-in candidacy by 8 p.m. on the date of the election.
          expect(writeIn?.track).toBe('write_in');
          expect(writeIn?.opensOn).toBeNull();
          expect(writeIn?.closesOn).toEqual({ value: dates[0], citation: WRITE_IN_DEADLINE });
          expect(writeIn?.closesTime?.value).toBe('20:00');
          expect(writeIn?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
        }
      }
    });
  });

  it('a filing day that is a holiday moves to the next business day', () => {
    // 246.021(1): "if the day due is a Saturday, Sunday or holiday, on the next business day". No
    // calendar of the state makes the 70th or the 67th day a holiday; a calendar that does shows the
    // part applies the move to both.
    const contest: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'democratic' };
    const holidays = (year: number) => ({
      state: 'OR',
      year,
      holidays: [
        { date: '2026-03-10', name: 'test holiday', citation: FILING_HOUR },
        { date: '2026-03-13', name: 'test holiday', citation: FILING_HOUR },
      ],
    });
    const [declaration] = orPartyPart.filingTracks({ office: committeeperson, contest }, holidays);
    expect(declaration?.closesOn.value).toBe('2026-03-11');
    // Friday 13 March moves over the weekend to Monday 16 March.
    expect(declaration?.withdrawalDeadline?.value).toBe('2026-03-16');
  });

  it('certification is the certificate of election, by the 27th day', () => {
    // The 2026 calendar: "June 15, 2026 Last day to mail acceptance of office forms or certificates
    // of election to precinct committeepersons. 248.023 27 Primary".
    const contest: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
    expect(rules.certificationDate({ office: committeeperson, contest })).toEqual({
      value: '2026-06-15',
      citation: CERTIFICATE,
    });
    expect(CERTIFICATE.validFrom).toBe(CERTIFICATE_FROM);
    // The text in force for the 2022 primary was not read: no date.
    expect(
      rules.certificationDate({
        office: committeeperson,
        contest: { date: '2022-05-17', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: committeeperson, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: committeeperson, contest: general })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'OR', year, holidays: [] });
    expect(() =>
      orPartyPart.contests(
        { office: { ...committeeperson, schedule: 'or_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('OR party: unknown schedule or_primary'));
    expect(() =>
      orPartyPart.filingTracks(
        {
          office: { ...committeeperson, trackSet: 'or_partisan' },
          contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('OR party: unknown track set or_partisan'));
    expect(() => rules.contests({ office: committeeperson, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeperson, year: 2101 })).toThrow(RangeError);
  });
});

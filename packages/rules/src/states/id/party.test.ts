import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ID_PARTY_FIXTURES } from '../../__fixtures__/id/party/index.ts';
import { PRECINCT_COMMITTEEMAN } from '../../__fixtures__/id/party/offices.ts';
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
  H_278_FROM,
  ID_PARTY_COUNTY_CHAIR,
  ID_PARTY_NO_FILING,
  ID_PARTY_PRECINCT_COMMITTEE,
  ID_PARTY_PRIMARY,
  NO_FEE,
  PARTY_OFFICE_TYPE,
  PRIMARY_DATE,
  QUALIFICATIONS,
  WHERE_TO_FILE,
  WINDOW,
  WITHDRAWAL,
  WRITE_IN_COUNTS,
  WRITE_IN_DEADLINE,
  idPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('ID', idPartyPart);

const committeeman: OfficeRef = fixtureOffice('ID', PRECINCT_COMMITTEEMAN, 'precinct committeeman');

const PARTIES = ['constitution', 'democratic', 'libertarian', 'republican'] as const;

const declarationRule: RuleDeclaration = {
  id: 'id.id_party_precinct_committee.party_primary',
  trackSet: ID_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn'],
    reason:
      'Idaho Code 34-704(3) opens the window on the twelfth Monday and closes it on the tenth Friday before the primary, the third Tuesday in May (15 to 21 May, 34-601(1)): 78 days before it, a Monday from 26 February to 4 March, and 67 days before it, a Friday from 9 to 15 March. No holiday of Idaho Code 73-108 (the third Monday in February is 15 to 21 February; none falls in March, and none on a Saturday from 10 to 16 March moves to that Friday) and none of the federal list falls on those days, so neither date ever moves',
  },
};

const SUITE: StateSuiteInput = {
  state: 'ID',
  rules,
  fixtures: ID_PARTY_FIXTURES,
  declaredRules: [declarationRule],
  // The Secretary of State's calendar host, a county clerk's hosts, and the Legislature.
  officialHosts: ['archive.voteidaho.gov', 'binghamid.gov', 'legislature.idaho.gov'],
  // A precinct committeeman is elected at the party's primary only: no independent filer exists
  // (Idaho Code 34-624(1)).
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
    rules.contests({ office: committeeman, year }).map((out) => ({
      office: committeeman,
      contest: { date: out.date, kind: out.kind, party: out.party },
    })),
  );
}

describe('Idaho party part', () => {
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
    // The pipeline's family test checks that data/templates/id/party.yaml names each id.
    expect(idPartyPart.family).toBe('party');
    expect(idPartyPart.schedules).toEqual([ID_PARTY_PRIMARY, ID_PARTY_COUNTY_CHAIR]);
    expect(idPartyPart.trackSets).toEqual([ID_PARTY_PRECINCT_COMMITTEE, ID_PARTY_NO_FILING]);
    for (const id of [...idPartyPart.schedules, ...idPartyPart.trackSets]) {
      expect(id).toMatch(/^id_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(idPartyPart.schedules);
    expect(rules.trackSets).toEqual(idPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = servedContests();
      // Three years, four parties.
      expect(contests).toHaveLength(12);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // The write-in track is given under the text H 278 gave 34-702A(3) only.
        expect(kinds).toEqual(
          contest.date >= H_278_FROM ? ['party_primary', 'write_in'] : ['party_primary'],
        );
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(idPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-03-02');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'ID');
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
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-03-02')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-03-02')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct committees at the primary', async () => {
    // Idaho Code 34-601(1): the third Tuesday in May of even years. 34-704(3): from the twelfth Monday
    // (78 days) to 5 p.m. on the tenth Friday (67 days) before it. Worked by hand: 1 May 2028 is a
    // Monday, so the first Tuesday is 2 May and the third 16 May; the twelfth Monday before is
    // 28 February and the tenth Friday 10 March. 1 May 2030 is a Wednesday: Tuesdays 7, 14, 21 May,
    // primary 21 May; 4 March and 15 March.
    const expected: Record<number, readonly [string, string, string]> = {
      2022: ['2022-05-17', '2022-02-28', '2022-03-11'],
      2024: ['2024-05-21', '2024-03-04', '2024-03-15'],
      2026: ['2026-05-19', '2026-03-02', '2026-03-13'],
      2028: ['2028-05-16', '2028-02-28', '2028-03-10'],
      2030: ['2030-05-21', '2030-03-04', '2030-03-15'],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const dates = expected[year];
        const contests = rules.contests({ office: committeeman, year });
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
          const [declaration] = rules.filingTracks({
            office: committeeman,
            contest: { date, kind, party },
          });
          expect(declaration?.track).toBe('party_primary');
          expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
            dates[1],
            dates[2],
          ]);
          expect(declaration?.closesOn.citation).toBe(WINDOW);
          expect(declaration?.closesTime).toEqual({ value: '17:00', citation: WINDOW });
          // A precinct committeeman files with the county clerk, with no fee.
          expect(declaration?.whereToFile).toEqual({
            value: 'the county clerk',
            citation: WHERE_TO_FILE,
          });
          expect(declaration?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
          expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
        }
      }
    });
  });

  it('a write-in counts only with a declaration of intent filed by the ninth Friday', () => {
    expect(WRITE_IN_COUNTS.quote).toContain('No write-in vote for any office in a primary');
    // 2028: the ninth Friday before 16 May is 17 March, 60 days before.
    const contest: ContestRef = { date: '2028-05-16', kind: 'primary', party: 'libertarian' };
    const tracks = rules.filingTracks({ office: committeeman, contest });
    const writeIn = tracks.find((t) => t.track === 'write_in');
    expect(writeIn?.closesOn).toEqual({ value: '2028-03-17', citation: WRITE_IN_DEADLINE });
    expect(writeIn?.closesTime?.value).toBe('17:00');
    expect(writeIn?.whereToFile?.value).toBe('the county clerk');
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.withdrawalDeadline).toEqual({ value: '2028-03-17', citation: WITHDRAWAL });
    // The withdrawal deadline of 34-717(3) falls on the same Friday.
    const declaration = tracks.find((t) => t.track === 'party_primary');
    expect(declaration?.withdrawalDeadline).toEqual({ value: '2028-03-17', citation: WITHDRAWAL });
    expect(WRITE_IN_DEADLINE.validFrom).toBe(H_278_FROM);
    // Before H 278 the part gives neither: those texts were not read.
    const before = rules.filingTracks({
      office: committeeman,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
    });
    expect(before.map((t) => t.track)).toEqual(['party_primary']);
    expect(before[0]?.withdrawalDeadline).toBeNull();
  });

  it('certification is the county canvass, within nine days', () => {
    const contest: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'democratic' };
    // The 2026 calendar: "MAY 28 County Canvass".
    expect(rules.certificationDate({ office: committeeman, contest })).toEqual({
      value: '2026-05-28',
      citation: COUNTY_CANVASS,
    });
    expect(
      rules.certificationDate({
        office: committeeman,
        contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: committeeman, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: committeeman, contest: general })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'ID', year, holidays: [] });
    expect(() =>
      idPartyPart.contests(
        { office: { ...committeeman, schedule: 'id_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ID party: unknown schedule id_primary'));
    expect(() =>
      idPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'id_partisan' },
          contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('ID party: unknown track set id_partisan'));
    expect(() => rules.contests({ office: committeeman, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: committeeman, year: 2101 })).toThrow(RangeError);
  });
});

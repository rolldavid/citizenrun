import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_PARTY_FIXTURES } from '../../__fixtures__/mt/party/index.ts';
import {
  PRECINCT_COMMITTEE_FEMALE,
  PRECINCT_COMMITTEE_MALE,
} from '../../__fixtures__/mt/party/offices.ts';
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
  HB_207_FROM,
  MT_PARTY_PRECINCT_COMMITTEE,
  MT_PARTY_PRIMARY,
  NO_FEE,
  PARTY_OFFICE_TYPE,
  PRIMARY_DATE,
  RESIDENT_VOTER,
  WHERE_TO_FILE,
  WINDOW,
  WINDOW_BEFORE_HB_207,
  WRITE_IN_COUNTS,
  WRITE_IN_DEADLINE,
  mtPartyPart,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MT', mtPartyPart);

const male: OfficeRef = fixtureOffice('MT', PRECINCT_COMMITTEE_MALE, 'precinct committee (male)');
const female: OfficeRef = fixtureOffice(
  'MT',
  PRECINCT_COMMITTEE_FEMALE,
  'precinct committee (female)',
);

const declarationRule: RuleDeclaration = {
  id: 'mt.mt_party_precinct_committee.party_primary',
  trackSet: MT_PARTY_PRECINCT_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn'],
    reason:
      'MCA 13-10-201(7) counts whole days back from the primary, the first Tuesday after the first Monday in June (2 to 8 June). Before HB 207: 145 and 85 days, always a Thursday from 8 to 14 January and a Monday from 9 to 15 March. From HB 207: 105 and 90 days, always a Tuesday from 17 to 23 February and a Wednesday from 4 to 10 March. No legal holiday of MCA 1-1-216 and none of the federal list falls on those weekdays in those ranges (the January and February holidays are Mondays or 1 January and its observed day), so no date ever moves under MCA 1-1-307',
  },
};

const SUITE: StateSuiteInput = {
  state: 'MT',
  rules,
  fixtures: MT_PARTY_FIXTURES,
  declaredRules: [declarationRule],
  // The Secretary of State's calendars as county election offices post them, and the Legislature.
  officialHosts: [
    'lincolncountymt.us',
    'jeffersoncounty-mt.gov',
    'beaverheadcountymt.gov',
    'mca.legmt.gov',
    'archive.legmt.gov',
  ],
  // A precinct committee seat is filled at the party's primary only: no independent filer exists
  // (MCA 13-38-201(3)).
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
  return MT_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('MT', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Montana party part', () => {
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
    // The pipeline's family test checks that data/templates/mt/party.yaml names each id.
    expect(mtPartyPart.family).toBe('party');
    expect(mtPartyPart.schedules).toEqual([MT_PARTY_PRIMARY]);
    expect(mtPartyPart.trackSets).toEqual([MT_PARTY_PRECINCT_COMMITTEE]);
    for (const id of [...mtPartyPart.schedules, ...mtPartyPart.trackSets]) {
      expect(id).toMatch(/^mt_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(mtPartyPart.schedules);
    expect(rules.trackSets).toEqual(mtPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // Three years, two seats, two parties.
      expect(contests).toHaveLength(12);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // The write-in track is given under HB 207's text only.
        expect(kinds).toEqual(
          contest.date >= HB_207_FROM ? ['party_primary', 'write_in'] : ['party_primary'],
        );
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(mtPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-02-17');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MT');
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
      expect(plan.steps[0]?.note?.quote).toBe(RESIDENT_VOTER.quote);
    }
    // Before review only the ordinary nomination template is available.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-02-17')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-02-17')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('keeps precinct write-in declarations distinct from nomination papers and party appointments', () => {
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'write_in', '2026-12-20');
    if (!plan) throw Error('Missing Montana precinct write-in plan');
    assertRunPlanTemplate(plan, 'MT');
    const steps = new Map(plan.steps.map((item) => [item.id, item]));
    expect(steps.get('choose_ballot_line')?.note?.quote).toContain(
      'If a political party chooses to elect',
    );
    expect(steps.get('prepare_declaration')).toMatchObject({
      when: 'always',
      anchor: 'closes_on',
      formKinds: ['declaration'],
      note: { ruleCitation: 'MCA 13-38-201(4)(c)', quote: WRITE_IN_COUNTS.quote },
    });
    expect(steps.get('file_paperwork')?.note).toMatchObject({
      ruleCitation: expect.stringContaining('MCA 13-10-211(5)'),
      quote: expect.stringContaining('by electronic mail'),
    });
    expect(steps.get('file_paperwork')?.note?.quote).not.toContain('secretary of state');
    expect(steps.get('collect_signatures')?.when).toBe('signatures');
    expect(steps.has('register_committee')).toBe(false);
    for (const office of [male, female]) {
      const tracks = rules.filingTracks({
        office,
        contest: { date: '2028-06-06', kind: 'primary', party: 'democratic' },
      });
      expect(tracks.find((t) => t.track === 'write_in')).toMatchObject({
        opensOn: null,
        closesOn: { value: '2028-03-08' },
        fee: { value: { kind: 'none' } },
        whereToFile: {
          value: 'the county election administrator',
          citation: { citation: 'MCA 13-10-201(2)(b) via 13-10-211(1)' },
        },
      });
      expect(tracks.find((t) => t.track === 'party_primary')?.whereToFile?.citation).toBe(
        WHERE_TO_FILE,
      );
    }
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'write_in', '2026-12-19')).toBeNull();
    expect(rules.runPlan('party-committee', 'write_in', '2028-01-01')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'independent', '2028-01-01')).toBeNull();
  });

  it('directs ordinary candidates to confirm the primary, request a current form and have it acknowledged', () => {
    const ordinary = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2028-01-01');
    if (!ordinary) throw Error('Missing Montana primary plan');
    assertRunPlanTemplate(ordinary, 'MT');
    const steps = new Map(ordinary.steps.map((item) => [item.id, item]));
    expect(steps.get('choose_ballot_line')?.note?.quote).toContain(
      'administer the election itself',
    );
    expect(steps.get('prepare_declaration')).toMatchObject({
      formKinds: ['declaration'],
      anchor: 'closes_on',
      note: {
        sourceUrl: WHERE_TO_FILE.sourceUrl,
        ruleCitation: expect.stringContaining('13-10-201(6)(c)'),
        quote: expect.stringContaining('individuals requesting them'),
      },
    });
    expect(steps.get('file_paperwork')?.note).toMatchObject({
      sourceUrl: WHERE_TO_FILE.sourceUrl,
      ruleCitation: expect.stringContaining('13-10-201(3)'),
      quote: expect.stringContaining('acknowledged by an officer'),
    });
    expect(steps.get('file_paperwork')?.note?.quote).not.toContain('secretary of state');
    expect(
      rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-12-19')?.steps[3]?.note,
    ).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'write_in', '2028-01-01')?.steps[3]?.note?.quote).toBe(
      WRITE_IN_COUNTS.quote,
    );
  });

  it('precinct committees file for the primary', async () => {
    // MCA 13-1-107(1): the first Tuesday after the first Monday in June before an even-year general
    // election. 13-10-201(7): 145 and 85 days before it until HB 207, 105 and 90 days after. Worked by
    // hand: 1 June 2028 is a Thursday, so the first Monday is 5 June and the primary 6 June; 105 days
    // before is 22 February and 90 days before is 8 March. 1 June 2030 is a Saturday: Monday 3 June,
    // primary 4 June; 19 February and 6 March.
    const expected: Record<number, readonly [string, string, string]> = {
      2022: ['2022-06-07', '2022-01-13', '2022-03-14'],
      2024: ['2024-06-04', '2024-01-11', '2024-03-11'],
      2026: ['2026-06-02', '2026-02-17', '2026-03-04'],
      2028: ['2028-06-06', '2028-02-22', '2028-03-08'],
      2030: ['2030-06-04', '2030-02-19', '2030-03-06'],
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const dates = expected[year];
        for (const office of [male, female]) {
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
          ).toEqual([
            [dates[0], 'primary', 'democratic', true],
            [dates[0], 'primary', 'republican', true],
          ]);
          expect(contests[0]?.dateCitation).toBe(PRIMARY_DATE);
          for (const { date, kind, party } of contests) {
            const [declaration] = rules.filingTracks({ office, contest: { date, kind, party } });
            expect(declaration?.track).toBe('party_primary');
            expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
              dates[1],
              dates[2],
            ]);
            expect(declaration?.closesOn.citation).toBe(
              year <= 2024 ? WINDOW_BEFORE_HB_207 : WINDOW,
            );
            // A precinct office files with the county election administrator, with no fee.
            expect(declaration?.whereToFile).toEqual({
              value: 'the county election administrator',
              citation: WHERE_TO_FILE,
            });
            expect(declaration?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
            expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
            expect(declaration?.withdrawalDeadline?.value).toBe(dates[2]);
          }
        }
      }
    });
  });

  it('the skip rule keeps the contest and its filing deadline', () => {
    // MCA 13-38-201(4)(a) and (b): an uncontested seat may go unheld on the ballot and its filer is
    // declared elected; the contest and the deadline stay.
    for (const office of [male, female]) {
      expect(rules.contests({ office, year: 2026 })).toHaveLength(2);
    }
  });

  it('a write-in counts only with a declaration of intent filed 90 days before the primary', () => {
    expect(WRITE_IN_COUNTS.quote).toContain('only if the individual whose name is written in');
    const contest: ContestRef = { date: '2028-06-06', kind: 'primary', party: 'republican' };
    const writeIn = rules
      .filingTracks({ office: male, contest })
      .find((t) => t.track === 'write_in');
    expect(writeIn?.closesOn).toEqual({ value: '2028-03-08', citation: WRITE_IN_DEADLINE });
    expect(writeIn?.closesTime?.value).toBe('17:00');
    expect(writeIn?.whereToFile?.value).toBe('the county election administrator');
    expect(WRITE_IN_DEADLINE.validFrom).toBe(HB_207_FROM);
  });

  it('certification is the county canvass, within 14 days', () => {
    const contest: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'democratic' };
    expect(rules.certificationDate({ office: female, contest })).toEqual({
      value: '2026-06-16',
      citation: COUNTY_CANVASS,
    });
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const office of [male, female]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MT', year, holidays: [] });
    expect(() =>
      mtPartyPart.contests({ office: { ...male, schedule: 'mt_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('MT party: unknown schedule mt_primary'));
    expect(() =>
      mtPartyPart.filingTracks(
        {
          office: { ...male, trackSet: 'mt_partisan' },
          contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MT party: unknown track set mt_partisan'));
    expect(() => rules.contests({ office: male, year: FIRST_SERVED_YEAR - 1 })).toThrow(RangeError);
    expect(() => rules.contests({ office: male, year: 2101 })).toThrow(RangeError);
  });
});

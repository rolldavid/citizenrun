import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MI_PARTY_FIXTURES, MI_PARTY_STATE_TEST_CASES } from '../../__fixtures__/mi/party/index.ts';
import { PRECINCT_DELEGATE } from '../../__fixtures__/mi/party/offices.ts';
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
  AFFIDAVIT,
  DELEGATES_NOTIFIED,
  FIRST_SERVED_YEAR,
  MI_PARTY_PRECINCT_DELEGATE,
  PARTY_OFFICE_TYPE,
  PRIMARY_DAY,
  QUALIFICATIONS,
  WITHDRAWAL,
  WRITE_IN,
  miPartyPart,
  miPartyPrimary,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MI', miPartyPart);

const delegate: OfficeRef = fixtureOffice('MI', PRECINCT_DELEGATE, 'precinct delegate');

const affidavitDeclaration: RuleDeclaration = {
  id: 'mi.mi_party_precinct_delegate.party_primary',
  trackSet: MI_PARTY_PRECINCT_DELEGATE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The affidavit is due on the thirteenth Tuesday (91 days) before a primary on August 2 to 8, a Tuesday from May 3 to 9; no Michigan or federal legal holiday falls on those days, so no rollover rule moves it.',
  },
};

const writeInDeclaration: RuleDeclaration = {
  id: 'mi.mi_party_precinct_delegate.write_in',
  trackSet: MI_PARTY_PRECINCT_DELEGATE,
  track: 'write_in',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The declaration is due on the Friday immediately before a primary on August 2 to 8, a Friday from July 29 to August 4; no Michigan or federal legal holiday falls on those days, so no rollover rule moves it.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'MI',
  rules,
  fixtures: MI_PARTY_FIXTURES,
  declaredRules: [affidavitDeclaration, writeInDeclaration],
  officialHosts: ['cheboygancounty.net', 'montcalmcountymi.gov', 'waynecountymi.gov'],
  // A precinct delegate is chosen on the party's primary ballot only: no independent filer exists.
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
  return MI_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('MI', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Michigan party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(MI_PARTY_STATE_TEST_CASES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/mi/party.yaml names each id.
    expect(miPartyPart.family).toBe('party');
    expect(miPartyPart.schedules).toEqual([MI_PARTY_PRECINCT_DELEGATE]);
    expect(miPartyPart.trackSets).toEqual([MI_PARTY_PRECINCT_DELEGATE]);
    for (const id of [...miPartyPart.schedules, ...miPartyPart.trackSets]) {
      expect(id).toMatch(/^mi_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(miPartyPart.schedules);
    expect(rules.trackSets).toEqual(miPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // Three primaries, each with a contest per party.
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary', 'write_in']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(miPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-02-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MI');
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
        'prepare_declaration',
      ]);
      expect(plan.steps[0]?.note).toEqual({
        quote: QUALIFICATIONS.quote,
        sourceUrl: QUALIFICATIONS.sourceUrl,
        ruleCitation: 'MCL 168.624(2)',
      });
      expect(plan.steps[3]?.note?.quote).toContain('affidavit of identity');
    }
    const writeIn = rules.runPlan(PARTY_OFFICE_TYPE, 'write_in', '2026-02-01');
    const declaration = writeIn?.steps.find((s) => s.id === 'prepare_declaration');
    expect(declaration?.note?.ruleCitation).toBe('MCL 168.737a(3)');
    expect(declaration?.note?.quote).toContain('Friday immediately before the election');
    expect(declaration?.note?.quote).toContain('before the close of the polls on election day');
    expect(declaration?.note?.quote).not.toContain('second Friday');
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'write_in', '2021-12-31')).toBeNull();
    for (const track of [
      ...TRACKS.filter((t) => t !== 'party_primary' && t !== 'write_in'),
      null,
    ]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-02-01')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('precinct delegates file for the August primary', async () => {
    // The brief's case: one party_primary track per party, the dates of the 2026 fixture, with the
    // closing hour the calendar and MCL 168.624(2) state.
    await eachZone(() => {
      for (const party of ['democratic', 'republican'] as const) {
        const contest: ContestRef = { date: '2026-08-04', kind: 'primary', party };
        const tracks = rules.filingTracks({ office: delegate, contest });
        expect(tracks.filter((t) => t.track === 'party_primary')).toHaveLength(1);
        const [affidavit, writeIn] = tracks;
        expect(affidavit?.closesOn).toEqual({ value: '2026-05-05', citation: AFFIDAVIT });
        expect(affidavit?.closesTime).toEqual({ value: '16:00', citation: AFFIDAVIT });
        expect(affidavit?.withdrawalDeadline).toEqual({
          value: '2026-05-08',
          citation: WITHDRAWAL,
        });
        expect(affidavit?.whereToFile?.value).toBe(
          'the county clerk of the county in which the candidate resides',
        );
        expect(affidavit?.fee?.value).toEqual({ kind: 'none' });
        expect(affidavit?.signatures?.value).toEqual({ kind: 'none' });
        expect(affidavit?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
        expect(writeIn?.track).toBe('write_in');
        expect(writeIn?.closesOn).toEqual({ value: '2026-07-31', citation: WRITE_IN });
        expect(writeIn?.closesTime?.value).toBe('16:00');
      }
    });
    expect(AFFIDAVIT.quote).toContain('up to 4 p.m. on the thirteenth Tuesday before');
    expect(WRITE_IN.quote).toContain('on or before 4 p.m. on the Friday immediately before');
  });

  it('precinct delegates are elected at the primary of every even year', async () => {
    // MCL 168.534: the Tuesday after the first Monday in August. Worked by hand: 7 August 2028 is
    // the first Monday, so the primary is 8 August 2028; 5 August 2030 is the first Monday, so the
    // primary is 6 August 2030. Odd years elect no delegates (MCL 168.623a(5)).
    const primaries: Record<number, string> = {
      2022: '2022-08-02',
      2024: '2024-08-06',
      2026: '2026-08-04',
      2028: '2028-08-08',
      2030: '2030-08-06',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const date = primaries[year];
        expect(
          rules
            .contests({ office: delegate, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation]),
          String(year),
        ).toEqual(
          date === undefined
            ? []
            : [
                [date, 'primary', 'democratic', true, PRIMARY_DAY],
                [date, 'primary', 'republican', true, PRIMARY_DAY],
              ],
        );
        if (date !== undefined) {
          expect(miPartyPrimary(year)).toBe(date);
        }
      }
    });
  });

  it('the 2028 deadlines follow the statute', () => {
    // Worked by hand: 91 days before 8 August 2028 is Tuesday 9 May 2028, the withdrawal Friday
    // 12 May; the Friday before the primary is 4 August 2028. Never a fixture (D-380).
    const contest: ContestRef = { date: '2028-08-08', kind: 'primary', party: 'republican' };
    expect(
      rules
        .filingTracks({ office: delegate, contest })
        .map((t) => [t.track, t.closesOn.value, t.closesTime?.value, t.withdrawalDeadline?.value]),
    ).toEqual([
      ['party_primary', '2028-05-09', '16:00', '2028-05-12'],
      ['write_in', '2028-08-04', '16:00', undefined],
    ]);
  });

  it('a Central county keeps local dates', async () => {
    // Menominee County (26109) is on Central time, Wayne County (26163) on Eastern: the 2026 dates
    // and hour are the same local calendar values in both (00 section 4.3).
    await eachZone(() => {
      const contest: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'democratic' };
      const eastern = rules.filingTracks({ office: delegate, contest });
      const central = rules.filingTracks({
        office: { ...delegate, countyGeoid: '26109' },
        contest,
      });
      expect(central).toEqual(eastern);
    });
  });

  it('the county clerk notifies the delegates elected within 7 days', () => {
    // MCL 168.608(3); the calendars: "By August 9" (2022), "Tuesday, August 13, 2024" and
    // "Tuesday, August 11, 2026" for the clerks' notice to the delegates elected.
    for (const [date, notice] of [
      ['2022-08-02', '2022-08-09'],
      ['2024-08-06', '2024-08-13'],
      ['2026-08-04', '2026-08-11'],
    ] as const) {
      expect(
        rules.certificationDate({
          office: delegate,
          contest: { date, kind: 'primary', party: 'democratic' },
        }),
      ).toEqual({ value: notice, citation: DELEGATES_NOTIFIED });
    }
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: delegate, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: delegate, contest: general })).toBeNull();
    const oddYear: ContestRef = { date: '2025-08-05', kind: 'primary', party: 'democratic' };
    expect(rules.filingTracks({ office: delegate, contest: oddYear })).toEqual([]);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MI', year, holidays: [] });
    expect(() =>
      miPartyPart.contests(
        { office: { ...delegate, schedule: 'mi_partisan' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('MI party: unknown schedule mi_partisan'));
    expect(() =>
      miPartyPart.filingTracks(
        {
          office: { ...delegate, trackSet: 'mi_partisan' },
          contest: { date: '2026-08-04', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MI party: unknown track set mi_partisan'));
    expect(() => rules.contests({ office: delegate, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: delegate, year: 2101 })).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // Research note 08's computed 2027 date and any 2028 date are never fixtures (D-380).
    const text = JSON.stringify(MI_PARTY_FIXTURES);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
  });
});

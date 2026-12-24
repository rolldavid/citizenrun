import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  VT_COURTS_FIXTURES,
  VT_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/vt/courts/index.ts';
import {
  ASSISTANT_JUDGE,
  COUNTY_JUDGES,
  JUSTICE_OF_THE_PEACE,
  PROBATE_JUDGE,
} from '../../__fixtures__/vt/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/vt/courts/offices.ts';
import { composeStateRules } from '../../compose.ts';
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
import type { NeverRolls, RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, StateRules, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  VT_COURT_FOUR_YEAR,
  VT_COURT_JP,
  VT_COURT_PARTISAN,
  VT_COURT_RUN_PLAN_TYPES,
  vtCourtsPart,
} from './courts.ts';
import { vtHolidays } from './holidays.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('VT', vtCourtsPart);

const never = (reason: string): NeverRolls => ({
  never: true,
  fields: ['opensOn', 'closesOn', 'petitionDue'],
  reason,
});

const COUNTY_AWAITED =
  "The Secretary of State's 2030 elections calendar and 2030 petition forms, the next cycle of the four-year county judges";
const COUNTY_SPARSE_REASON =
  'The assistant judges and probate judges are elected only in the four-year cycle of 2022 and 2026 within the years the holiday lists reach (2019 on), so the 2030 statute case is the third year.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'vt.vt_court_partisan.party_primary',
    trackSet: VT_COURT_PARTISAN,
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: COUNTY_AWAITED,
      roll: never(
        'The petitions open on the fourth Monday in April (April 22 to 28) and close on the fourth Thursday after the first Monday in May (May 25 to 31); no federal legal public holiday and no Vermont legal holiday falls on a Monday in late April or on a Thursday in late May.',
      ),
      reason: COUNTY_SPARSE_REASON,
    },
  },
  {
    id: 'vt.vt_court_partisan.independent',
    trackSet: VT_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: COUNTY_AWAITED,
      roll: never(
        'The statements open on the fourth Monday in April (April 22 to 28) and close on the Thursday before the second Tuesday in August (August 3 to 9); no federal legal public holiday and no Vermont legal holiday (Bennington Battle Day is August 16) falls on those days.',
      ),
      reason: COUNTY_SPARSE_REASON,
    },
  },
  {
    id: 'vt.vt_court_jp.independent',
    trackSet: VT_COURT_JP,
    track: 'independent',
    rolled: never(
      'The statements open on the fourth Monday in April (April 22 to 28) and close on the third Monday in July (July 15 to 21); no federal legal public holiday and no Vermont legal holiday (Independence Day is July 4) falls on those days.',
    ),
    years: {
      newRegime: true,
      since: '2025-06-25',
      statute: {
        citation: '17 V.S.A. § 2402(d)(1)(B)',
        sourceUrl: 'https://legislature.vermont.gov/statutes/section/17/049/02402',
        quote:
          'in the case of nomination for justice of the peace, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the third Monday in July before each primary election',
        validFrom: '2025-06-25',
        validTo: null,
      },
      fields: ['closesOn', 'petitionDue'],
      reason:
        '2025, No. 70, § 26, in force on passage on 25 June 2025, moved the last day from the third day after the primary to the third Monday in July; the 2026 calendar is the only one published under it.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_COURTS_FIXTURES,
  declaredRules,
  officialHosts: ['outside.vermont.gov', 'sos.vermont.gov', 'legislature.vermont.gov'],
  partisanOfficeTypes: ['trial-judge'],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('VT', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function tracksOf(on: StateRules, fixture: FixtureOffice, contest: ContestRef) {
  return on.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(rules, fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function electedYears(fixture: FixtureOffice): number[] {
  return [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

const PRIMARY_2026: ContestRef = { date: '2026-08-11', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Vermont courts family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    // One declaration per (track set, track) pair the fixtures exercise.
    const exercised = new Set(
      VT_COURTS_FIXTURES.flatMap((fixture) =>
        fixture.cases.flatMap((c) => c.expect.map((t) => `${c.office.trackSet} ${t.track}`)),
      ),
    );
    expect([...exercised].sort()).toEqual(
      declaredRules.map((rule) => `${rule.trackSet} ${rule.track}`).sort(),
    );
  });

  it('no case needs the state test', () => {
    expect(VT_COURTS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's vt.courts test checks that the fragment names each id.
    expect(vtCourtsPart.family).toBe('courts');
    expect(vtCourtsPart.schedules).toEqual([VT_COURT_FOUR_YEAR, VT_COURT_JP]);
    expect(vtCourtsPart.trackSets).toEqual([VT_COURT_PARTISAN, VT_COURT_JP]);
    for (const id of [...vtCourtsPart.schedules, ...vtCourtsPart.trackSets]) {
      expect(id.startsWith('vt_court_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of VT_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(vtCourtsPart.runPlanOfficeTypes).toEqual(VT_COURT_RUN_PLAN_TYPES);
    for (const officeTypeId of VT_COURT_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', null] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-05-01');
        if (template === null) {
          throw new Error(`no ${String(track)} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'VT');
        }).not.toThrow();
      }
      for (const track of ['nonpartisan', 'write_in', 'incumbent'] as const) {
        expect(rules.runPlan(officeTypeId, track, '2026-05-01')).toBeNull();
      }
    }
    expect(rules.runPlan('state-appellate-judge', 'party_primary', '2026-05-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plans for a primary filer, an independent and a caucus nominee', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('trial-judge', 'party_primary', '2026-05-01');
    const independent = rules.runPlan('trial-judge', 'independent', '2026-05-01');
    const caucus = rules.runPlan('trial-judge', null, '2026-05-01');
    for (const template of [party, independent, caucus]) {
      expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    }
    const noteOf = (template: typeof party, id: string): string | null | undefined =>
      template?.steps.find((s) => s.id === id)?.note?.ruleCitation ?? null;
    expect(noteOf(party, 'choose_ballot_line')).toBe('17 V.S.A. § 2351');
    expect(noteOf(party, 'file_paperwork')).toBe('17 V.S.A. § 2357(b)');
    // One office type for both filing offices: the independent note names the Secretary of State
    // and, for a justice of the peace, the town clerk.
    expect(noteOf(independent, 'file_paperwork')).toBe('17 V.S.A. § 2401(a)');
    expect(independent?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'shall be filed with the town clerk',
    );
    // A justice of the peace's party nomination is the caucus's: the note quotes § 2413(a)(1).
    expect(noteOf(caucus, 'choose_ballot_line')).toBe('17 V.S.A. § 2413(a)(1)');
    expect(caucus?.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
      'choose_ballot_line',
    ]);
  });

  it('county judges file as county officers', () => {
    // The 2026 forms: no sooner than Monday, April 27, 2026; by 5:00 p.m. on Thursday, May 28.
    const primary = trackOf(PROBATE_JUDGE, PRIMARY_2026, 'party_primary');
    expect([
      primary.opensOn?.value,
      primary.closesOn.value,
      primary.closesTime?.value,
      primary.petitionDue?.value,
    ]).toEqual(['2026-04-27', '2026-05-28', '17:00', '2026-05-28']);
    expect(primary.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
    expect(primary.whereToFile?.value).toBe('the county clerk');
    const independent = trackOf(ASSISTANT_JUDGE, GENERAL_2026, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2026-04-27',
      '2026-08-06',
    ]);
    expect(independent.whereToFile?.value).toBe('the Secretary of State');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
  });

  it('justices of the peace have no party primary track', () => {
    // No primary for them (17 V.S.A. § 2351): the general election only, with the independent's
    // statement filed with the town clerk; the party's nominees come from the caucus (§ 2413).
    const contests = rules.contests({ office: office(JUSTICE_OF_THE_PEACE, 'c'), year: 2026 });
    expect(refs(contests)).toEqual([{ date: '2026-11-03', kind: 'general', party: null }]);
    expect(contests[0]?.dateCitation.citation).toBe('Vt. Const. ch. II, § 43');
    const tracks = tracksOf(rules, JUSTICE_OF_THE_PEACE, GENERAL_2026);
    expect(tracks.map((t) => t.track)).toEqual(['independent']);
    const [jp] = tracks;
    expect([
      jp?.opensOn?.value,
      jp?.closesOn.value,
      jp?.closesTime?.value,
      jp?.whereToFile?.value,
    ]).toEqual(['2026-04-27', '2026-07-20', '17:00', 'the town clerk']);
    expect(jp?.closesOn.citation.citation).toBe('17 V.S.A. §§ 2402(d)(1)(B), 2103(13)');
    expect(jp?.signatures?.value).toEqual({ kind: 'fixed', count: 30 });
    expect(jp?.signatures?.citation.quote).toContain('whichever is less');
    expect(tracksOf(rules, JUSTICE_OF_THE_PEACE, PRIMARY_2026)).toEqual([]);
  });

  it('the justices of the peace deadline before 2025, No. 70', () => {
    // Before 25 June 2025 the statement was due on the third day after the primary: Friday
    // 12 August 2022 and Friday 16 August 2024, the days the 2022 and 2024 calendars print.
    const due = (date: string, on: StateRules = rules) =>
      tracksOf(on, JUSTICE_OF_THE_PEACE, { date, kind: 'general', party: null })[0]?.closesOn;
    expect(due('2022-11-08')?.value).toBe('2022-08-12');
    expect(due('2024-11-05')?.value).toBe('2024-08-16');
    expect(due('2024-11-05')?.citation.validTo).toBe('2025-06-24');
    // 16 August is Bennington Battle Day (1 V.S.A. § 371(a)): § 2103(13) moves the day to Monday
    // 19 August on the state's own list, although the 2024 calendar printed the Friday.
    const state = composeStateRules({ state: 'VT', holidays: vtHolidays, parts: [vtCourtsPart] });
    expect(due('2024-11-05', state)?.value).toBe('2024-08-19');
    expect(due('2026-11-03', state)?.value).toBe('2026-07-20');
  });

  it('county judges follow their term', () => {
    // Vt. Const. ch. II, §§ 50 and 51: four-year terms, elected in 2022 and 2026; § 43 and 4 V.S.A.
    // § 491: the justices of the peace every two years.
    expect(electedYears(ASSISTANT_JUDGE)).toEqual([2022, 2026, 2030]);
    expect(electedYears(PROBATE_JUDGE)).toEqual([2022, 2026, 2030]);
    expect(electedYears(JUSTICE_OF_THE_PEACE)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    const contests = rules.contests({ office: office(PROBATE_JUDGE, 'c'), year: 2026 });
    expect(refs(contests)).toEqual([
      { date: '2026-08-11', kind: 'primary', party: 'democratic' },
      { date: '2026-08-11', kind: 'primary', party: 'progressive' },
      { date: '2026-08-11', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(() => rules.contests({ office: office(PROBATE_JUDGE, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(PROBATE_JUDGE, 'other'), schedule: 'vt_court_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('write-in candidates file nothing for a judicial office', () => {
    for (const fixture of [...COUNTY_JUDGES, JUSTICE_OF_THE_PEACE]) {
      for (const contest of [PRIMARY_2026, GENERAL_2026]) {
        const kinds = tracksOf(rules, fixture, contest).map((track) => track.track);
        expect(kinds).not.toContain('write_in');
      }
    }
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({ office: office(PROBATE_JUDGE, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of VT_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
          }
        }
      }
    }
  });

  it('no computed date in a fixture', () => {
    // No 2027 or 2028 date in any fixture: the published calendars stop at 2026 (D-380); the 2030
    // cases are the statute cases of D-969, each marked.
    for (const fixture of VT_COURTS_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
      for (const fixtureCase of fixture.cases) {
        if (fixtureCase.contest.date.startsWith('2030-')) {
          expect(JSON.stringify(fixtureCase)).toContain('"statute_case":true');
        }
      }
    }
  });
});

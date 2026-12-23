import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { evaluateFee, evaluateSignatures } from '../../evaluate.ts';
import {
  FL_COURTS_FIXTURES,
  FL_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/fl/courts/index.ts';
import {
  DUVAL_COUNTY_JUDGE,
  ELEVENTH_CIRCUIT_JUDGE,
  FIRST_DISTRICT_JUDGE,
  LEON_COUNTY_JUDGE,
  SECOND_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/fl/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/fl/courts/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FL_COURT_CIRCUIT,
  FL_COURT_COUNTY,
  FL_COURT_RETENTION,
  FL_COURT_RUN_PLAN_TYPES,
  FL_COURT_TRIAL,
  flCourtsPart,
  primaryOf,
} from './courts.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('FL', flCourtsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(FL_COURTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = FL_COURTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const PERIOD_ARITHMETIC =
  'The primary is the Tuesday 11 weeks before the general election (s. 100.061), so August 16 to 22. Qualifying opens at noon of the 120th day before it (s. 105.031(1)), a Monday from April 18 to 24, and closes at noon of the 116th day, a Friday from April 22 to 28; the petition is due before noon of the 28th day before qualifying opens (s. 105.035(4)), a Monday from March 21 to 27. No federal holiday falls in those ranges. The 2022, 2024 and 2026 calendars print every date unmoved.';

const declaredRules: readonly RuleDeclaration[] = [FL_COURT_CIRCUIT, FL_COURT_COUNTY].flatMap(
  (trackSet): RuleDeclaration[] => [
    {
      id: `fl.${trackSet}.nonpartisan`,
      trackSet,
      track: 'nonpartisan',
      rolled: {
        never: true,
        fields: ['opensOn', 'closesOn', 'petitionDue'],
        reason: PERIOD_ARITHMETIC,
      },
    },
    {
      id: `fl.${trackSet}.write_in`,
      trackSet,
      track: 'write_in',
      rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PERIOD_ARITHMETIC },
    },
  ],
);

const suite: StateSuiteInput = {
  state: 'FL',
  rules,
  fixtures,
  declaredRules,
  // The Division of Elections' host and the Florida Senate's statute host.
  officialHosts: ['dos.fl.gov', 'www.flsenate.gov'],
  // Every judicial office is nonpartisan (s. 105.011(2)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id = 'office'): OfficeRef {
  return fixtureOffice('FL', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: office(fixture), contest });
}

function only(tracks: readonly TrackOut[]): TrackOut {
  const [track] = tracks;
  if (tracks.length !== 1 || track === undefined) {
    throw new Error(`expected one track, got ${String(tracks.length)}`);
  }
  return track;
}

const PRIMARY_2026: ContestRef = { date: '2026-08-18', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

function allCases() {
  return FL_COURTS_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Florida courts family rules', () => {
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
    expect(FL_COURTS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(flCourtsPart.family).toBe('courts');
    expect(flCourtsPart.schedules).toEqual([FL_COURT_RETENTION, FL_COURT_TRIAL]);
    expect(flCourtsPart.trackSets).toEqual([FL_COURT_RETENTION, FL_COURT_CIRCUIT, FL_COURT_COUNTY]);
    // The pipeline's fl.courts test checks that the fragment names each id.
    for (const id of [...flCourtsPart.schedules, ...flCourtsPart.trackSets]) {
      expect(id.startsWith('fl_court_'), id).toBe(true);
    }
    expect(flCourtsPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
    for (const year of [2022, 2024, 2026, 2028, 2030]) {
      for (const fixture of [SECOND_CIRCUIT_JUDGE, LEON_COUNTY_JUDGE]) {
        for (const contest of rules.contests({ office: office(fixture), year })) {
          const kinds = tracksOf(fixture, contest).map((t) => t.track);
          expect(kinds).toHaveLength(1);
        }
      }
    }
  });

  it('a majority can decide a nonpartisan office at the primary', () => {
    // s. 105.051(1)(b): a majority at the primary elects; otherwise the two leaders are on the
    // general election ballot. The judicial primary is the Tuesday 11 weeks before the general.
    for (const fixture of [SECOND_CIRCUIT_JUDGE, LEON_COUNTY_JUDGE, DUVAL_COUNTY_JUDGE]) {
      const [primary, general, ...rest] = rules.contests({ office: office(fixture), year: 2026 });
      expect(rest).toEqual([]);
      expect([primary?.date, primary?.kind, primary?.party, primary?.electsOutright]).toEqual([
        '2026-08-18',
        'primary',
        null,
        true,
      ]);
      expect(primary?.dateCitation.citation).toBe('s. 100.061, F.S.');
      expect([general?.date, general?.kind, general?.party, general?.electsOutright]).toEqual([
        '2026-11-03',
        'general',
        null,
        false,
      ]);
    }
    expect(primaryOf(2028)).toBe('2028-08-22');
    expect(rules.contests({ office: office(SECOND_CIRCUIT_JUDGE), year: 2027 })).toEqual([]);
    expect(() => rules.contests({ office: office(SECOND_CIRCUIT_JUDGE), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('justices and appellate judges stand for retention at the general election', () => {
    for (const fixture of [SUPREME_COURT_JUSTICE, FIRST_DISTRICT_JUDGE]) {
      const years = [2022, 2023, 2024, 2025, 2026, 2028].map((year) =>
        rules.contests({ office: office(fixture), year }).map((c) => [c.date, c.kind, c.party]),
      );
      expect(years).toEqual([
        [['2022-11-08', 'retention', null]],
        [],
        [['2024-11-05', 'retention', null]],
        [],
        [['2026-11-03', 'retention', null]],
        [['2028-11-07', 'retention', null]],
      ]);
      const [retention] = rules.contests({ office: office(fixture), year: 2026 });
      expect(retention?.dateCitation.citation).toBe('s. 105.051(2), F.S.');
    }
  });

  it('retention contests take no filing', () => {
    expect(tracksOf(FIRST_DISTRICT_JUDGE, RETENTION_2026)).toEqual([]);
    expect(tracksOf(SUPREME_COURT_JUSTICE, RETENTION_2026)).toEqual([]);
    expect(tracksOf(FIRST_DISTRICT_JUDGE, GENERAL_2026)).toEqual([]);
  });

  it('qualifying closes at noon', () => {
    for (const fixtureCase of FL_COURTS_FIXTURES.flatMap((f) => f.cases)) {
      const tracks = rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      });
      // Every case's quote prints the judicial qualifying period, which s. 105.031(1) closes at noon.
      for (const track of tracks) {
        expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
        expect(track.closesTime?.citation.quote).toContain('no later than noon of the 116th day');
      }
    }
  });

  it('the judicial period is the same in apportionment years', () => {
    // s. 99.061(9) moves only the federal period; the 2022 calendar prints the judicial period in
    // April, 120 to 116 days before the primary, as in 2024 and 2026.
    const period = (date: string) => {
      const track = only(tracksOf(SECOND_CIRCUIT_JUDGE, { date, kind: 'primary', party: null }));
      return [track.opensOn?.value, track.closesOn.value, track.petitionDue?.value];
    };
    expect(period('2022-08-23')).toEqual(['2022-04-25', '2022-04-29', '2022-03-28']);
    expect(period('2024-08-20')).toEqual(['2024-04-22', '2024-04-26', '2024-03-25']);
    expect(period('2026-08-18')).toEqual(['2026-04-20', '2026-04-24', '2026-03-23']);
  });

  it('the fee is the cited share of pay', () => {
    const track = only(tracksOf(LEON_COUNTY_JUDGE, PRIMARY_2026));
    expect(track.track).toBe('nonpartisan');
    if (track.fee === null) {
      throw new Error('no fee');
    }
    // s. 105.031(3): the filing fee of 3 percent and the election assessment of 1 percent.
    expect(track.fee.value).toEqual({ kind: 'percent_of_annual_pay', percent: 4 });
    expect(track.fee.citation.citation).toBe('s. 105.031(3), F.S.');
    expect(track.fee.citation.quote).toContain('3 percent of the annual salary');
    expect(track.fee.citation.quote).toContain('1 percent of the annual salary');
    const paid = { ...office(LEON_COUNTY_JUDGE), payAnnualCents: 10_000_000 };
    expect(evaluateFee(track.fee.value, paid)).toBe(400_000);
    const writeIn = only(tracksOf(LEON_COUNTY_JUDGE, GENERAL_2026));
    expect(writeIn.fee?.value).toEqual({ kind: 'none' });
    expect(evaluateFee({ kind: 'none' }, paid)).toBe(0);
  });

  it('the petition is an alternative', () => {
    for (const fixture of [SECOND_CIRCUIT_JUDGE, LEON_COUNTY_JUDGE]) {
      const track = only(tracksOf(fixture, PRIMARY_2026));
      expect(track.alternatives).toHaveLength(1);
      const [alternative] = track.alternatives;
      expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
      expect(alternative?.signatures.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
      expect(alternative?.signatures.citation.citation).toBe('s. 105.035(3), F.S.');
      if (alternative === undefined) {
        throw new Error('no alternative');
      }
      expect(evaluateSignatures(alternative.signatures.value, { office: office(fixture) })).toBe(
        null,
      );
      expect(track.signatures?.value).toEqual({ kind: 'none' });
    }
    // A circuit petition goes to each county's supervisor (s. 105.035(4)(a)); a county court
    // petition to the county's (s. 105.035(4)(b)).
    expect(only(tracksOf(SECOND_CIRCUIT_JUDGE, PRIMARY_2026)).petitionDue?.citation.citation).toBe(
      's. 105.035(4)(a), F.S.',
    );
    expect(only(tracksOf(LEON_COUNTY_JUDGE, PRIMARY_2026)).petitionDue?.citation.citation).toBe(
      's. 105.035(4)(b), F.S.',
    );
  });

  it('write-in candidates qualify in the same period', () => {
    for (const fixture of [SECOND_CIRCUIT_JUDGE, LEON_COUNTY_JUDGE, DUVAL_COUNTY_JUDGE]) {
      const primary = only(tracksOf(fixture, PRIMARY_2026));
      const writeIn = only(tracksOf(fixture, GENERAL_2026));
      expect(writeIn.track).toBe('write_in');
      expect([writeIn.opensOn?.value, writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual([
        primary.opensOn?.value,
        primary.closesOn.value,
        '12:00',
      ]);
      expect(writeIn.closesOn.citation.citation).toBe('s. 105.031(1), F.S.');
      expect(writeIn.petitionDue).toBeNull();
      expect(writeIn.alternatives).toEqual([]);
    }
  });

  it('candidates qualify with their officer', () => {
    expect(only(tracksOf(SECOND_CIRCUIT_JUDGE, PRIMARY_2026)).whereToFile?.value).toBe(
      'The Division of Elections of the Department of State',
    );
    expect(only(tracksOf(LEON_COUNTY_JUDGE, PRIMARY_2026)).whereToFile?.value).toBe(
      "The county's supervisor of elections",
    );
    expect(only(tracksOf(DUVAL_COUNTY_JUDGE, GENERAL_2026)).whereToFile?.value).toBe(
      "The county's supervisor of elections",
    );
  });

  it('the Elections Canvassing Commission certifies state and multicounty offices', () => {
    const cert = (fixture: FixtureOffice, contest: ContestRef) =>
      rules.certificationDate({ office: office(fixture), contest })?.value ?? null;
    // s. 102.111(2): the 9th day after a primary and the 14th after a general election. The 2026
    // calendar: "August 27, 2026 (Thu) Elections Canvassing Commission meets to certify".
    expect(cert(SECOND_CIRCUIT_JUDGE, PRIMARY_2026)).toBe('2026-08-27');
    expect(cert(SECOND_CIRCUIT_JUDGE, GENERAL_2026)).toBe('2026-11-17');
    expect(cert(SUPREME_COURT_JUSTICE, RETENTION_2026)).toBe('2026-11-17');
    expect(cert(FIRST_DISTRICT_JUDGE, RETENTION_2026)).toBe('2026-11-17');
    // A circuit of one county and a county court: the county canvassing board, with no day read.
    expect(cert(ELEVENTH_CIRCUIT_JUDGE, PRIMARY_2026)).toBeNull();
    expect(cert(LEON_COUNTY_JUDGE, PRIMARY_2026)).toBeNull();
    expect(cert(DUVAL_COUNTY_JUDGE, GENERAL_2026)).toBeNull();
  });

  it('the part refuses an id it does not export', () => {
    const federal = (year: number) => rules.holidays(year);
    const other = { ...office(SECOND_CIRCUIT_JUDGE), trackSet: 'fl_county_partisan' };
    expect(() =>
      flCourtsPart.filingTracks({ office: other, contest: PRIMARY_2026 }, federal),
    ).toThrow(RangeError);
    const unknown = { ...office(SECOND_CIRCUIT_JUDGE), schedule: 'fl_court_unknown' };
    expect(() => flCourtsPart.contests({ office: unknown, year: 2026 }, federal)).toThrow(
      RangeError,
    );
  });

  it('run plans pass the shared check', () => {
    expect(flCourtsPart.runPlanOfficeTypes).toEqual(FL_COURT_RUN_PLAN_TYPES);
    for (const officeTypeId of FL_COURT_RUN_PLAN_TYPES) {
      for (const track of ['nonpartisan', 'write_in'] as const) {
        for (const on of ['2026-01-15', '2026-08-01']) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'FL');
          }).not.toThrow();
          expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
        }
      }
      expect(rules.runPlan(officeTypeId, null, '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', '2026-01-15')).toBeNull();
    }
    // A retention question takes no filing, so an appellate judge has no plan.
    expect(rules.runPlan('state-appellate-judge', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-02-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['register_committee', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note;
    expect(noteOf('check_eligibility')?.ruleCitation).toBe('Art. V, s. 8, Fla. Const.');
    expect(noteOf('collect_signatures')?.ruleCitation).toBe('s. 105.035(3), F.S.');
    expect(noteOf('prepare_declaration')?.ruleCitation).toBe('s. 105.031(4)(b), F.S.');
    expect(noteOf('register_committee')?.ruleCitation).toBe('s. 105.031(5)(a)4., F.S.');
    expect(noteOf('pay_filing_fee')?.ruleCitation).toBe('s. 105.031(3), F.S.');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('s. 105.031(1), F.S.');
    const writeIn = rules.runPlan('trial-judge', 'write_in', '2026-02-01');
    expect(writeIn?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 105.041(4), F.S.',
    );
    expect(writeIn?.steps.find((s) => s.id === 'collect_signatures')?.note).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's FL row (2028-04-24, computed_from_statute) is never a fixture, nor is
    // any 2027 or 2028 date.
    for (const fixture of FL_COURTS_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2028-04-24');
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
    // The module computes it, which is what the wave date says.
    expect(
      only(tracksOf(SECOND_CIRCUIT_JUDGE, { date: '2028-08-22', kind: 'primary', party: null }))
        .opensOn?.value,
    ).toBe('2028-04-24');
  });
});

import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KS_COURTS_FIXTURES,
  KS_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/ks/courts/index.ts';
import {
  COURT_OF_APPEALS,
  JOHNSON_JUDGE,
  OTTAWA_MAGISTRATE,
  SEDGWICK_JUDGE,
  SUPREME_COURT,
  WALLACE_MAGISTRATE,
} from '../../__fixtures__/ks/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ks/courts/offices.ts';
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
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KS_COURT_APPELLATE_DECLARATION,
  KS_COURT_DISTRICT_DECLARATION,
  KS_COURT_PARTISAN,
  KS_COURT_RETENTION,
  KS_COURT_RUN_PLAN_TYPES,
  ksCourtsPart,
} from './courts.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('KS', ksCourtsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(KS_COURTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = KS_COURTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_court_partisan.party_primary',
    trackSet: KS_COURT_PARTISAN,
    track: 'party_primary',
    // The Secretary of State's release of 30 May 2024: "file by 12:00 p.m. on Monday, June 3";
    // June 1, 2024 was a Saturday, and 25-205(a) moves the deadline to the next day that is not a
    // Saturday, Sunday or holiday.
    rolled: {
      caseId: 'ks-2024-district-judge-district-18-primary',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_court_partisan.independent',
    trackSet: KS_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Noon on the Monday before the first Tuesday of August (25-305(b)): always a Monday from July 31 to August 6, where no holiday of the federal or Kansas list falls.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.ks.gov', 'sedgwickcounty.org', 'salinecountyks.gov'],
  // District judges and district magistrate judges of the 14 districts that elect them; the
  // appellate courts stand only for retention.
  partisanOfficeTypes: ['trial-judge'],
  partyPrimaryExempt: false,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('KS', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(ref: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: ref, contest }).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${ref.templateKey} on ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

const ALL_TRACKS: (TrackKind | null)[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
  null,
];

describe('Kansas courts family rules', () => {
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
    expect(KS_COURTS_STATE_TEST_CASES).toEqual([]);
    expect(KS_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '79b9e3ec41dec22811701b599fd73ce9a5c3ef7f5e263b5acdd8a4c7a160804a',
      '0283fa3e153126713c992077000eda8452f303cce286f11db2160e09c2b4caeb',
      '631ec7d1cad41ec9f842aa64ee98c81dd406e4deae83b0e623d81607e1948ebf',
      'e3564c7a4788b5b1be5bee3e743f4580ff2663a9d513f79b68530311fa6d7df3',
      '19938cd6a2f044ae1aa0f8baa2e97e18b4ebcbb9b5b4b50ee53a5e857f04ea35',
      'deb8cefaf1488959b9172cd7c2e171da0981eba00c11b6b874934852583c56f8',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(ksCourtsPart.family).toBe('courts');
    expect(ksCourtsPart.schedules).toEqual([KS_COURT_PARTISAN, KS_COURT_RETENTION]);
    expect(ksCourtsPart.trackSets).toEqual([KS_COURT_PARTISAN, KS_COURT_RETENTION]);
    // The pipeline's ks.courts test checks that the fragment names each id and no other.
    for (const id of [...ksCourtsPart.schedules, ...ksCourtsPart.trackSets]) {
      expect(id.startsWith('ks_court_'), id).toBe(true);
      expect(
        fixtures.some((f) => [...f.contests, ...f.cases].some((c) => c.office.schedule === id)),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    for (const fixture of [SEDGWICK_JUDGE, WALLACE_MAGISTRATE, JOHNSON_JUDGE, SUPREME_COURT]) {
      const ref = office(fixture, 'kinds');
      for (const contest of rules.contests({ office: ref, year: 2026 })) {
        const kinds = rules.filingTracks({ office: ref, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(ksCourtsPart.runPlanOfficeTypes).toEqual(KS_COURT_RUN_PLAN_TYPES);
    const given: [string, TrackKind | null][] = [
      ['trial-judge', 'party_primary'],
      ['trial-judge', 'independent'],
      ['trial-judge', null],
      ['state-appellate-judge', null],
    ];
    for (const [officeTypeId, track] of given) {
      const template = rules.runPlan(officeTypeId, track, '2026-01-15');
      if (template === null) {
        throw new Error(`no ${String(track)} run plan for ${officeTypeId}`);
      }
      expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
      expect(() => {
        assertRunPlanTemplate(template, 'KS');
      }).not.toThrow();
    }
    for (const officeTypeId of KS_COURT_RUN_PLAN_TYPES) {
      for (const track of ALL_TRACKS) {
        if (given.some(([type, kind]) => type === officeTypeId && kind === track)) {
          continue;
        }
        expect(
          rules.runPlan(officeTypeId, track, '2026-01-15'),
          `${officeTypeId} ${String(track)}`,
        ).toBeNull();
      }
    }
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('trial-judge', 'party_primary', '2026-01-15');
    expect(template?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template?.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      null,
      null,
      'K.S.A. 25-205(e)(2)',
      'K.S.A. 25-205(a)',
      null,
      'K.S.A. 25-208',
      null,
    ]);
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('trial-judge', 'independent', '2026-01-15');
    expect(template?.steps.map((s) => [s.id, s.anchor, s.note?.ruleCitation ?? null])).toEqual([
      ['check_eligibility', null, null],
      ['choose_ballot_line', null, null],
      ['collect_signatures', 'petition_due', 'K.S.A. 25-303(d)'],
      ['prepare_declaration', 'closes_on', null],
      ['pay_filing_fee', 'closes_on', null],
      ['file_paperwork', 'closes_on', 'K.S.A. 25-208'],
      ['confirm_on_ballot', null, null],
    ]);
  });

  it('run plan for a judge standing for retention', () => {
    const district = rules.runPlan('trial-judge', null, '2026-01-15');
    const declaration = district?.steps.find((s) => s.id === 'prepare_declaration')?.note;
    expect(declaration?.ruleCitation).toBe('K.S.A. 20-2908');
    expect(declaration?.quote).toBe(KS_COURT_DISTRICT_DECLARATION.quote);
    expect(declaration?.quote).toContain(
      'No later than 12:00 noon on the Monday preceding the first Tuesday of August',
    );
    const appellate = rules.runPlan('state-appellate-judge', null, '2026-01-15');
    const note = appellate?.steps.find((s) => s.id === 'prepare_declaration')?.note;
    expect(note?.ruleCitation).toBe('K.S.A. 20-3006(a)');
    expect(note?.quote).toBe(KS_COURT_APPELLATE_DECLARATION.quote);
    expect(appellate?.steps.map((s) => s.id)).toEqual(district?.steps.map((s) => s.id));
  });

  it('the June 1 noon deadline', () => {
    const track = trackOf(office(SEDGWICK_JUDGE, 'june-1'), PRIMARY_2026, 'party_primary');
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2026-06-01', '12:00']);
    expect(track.closesTime?.citation.quote).toContain('not later than 12 noon, June 1');
    expect(track.whereToFile?.value).toBe('the office of the secretary of state');
    expect(track.withdrawalDeadline?.value).toBe('2026-06-01');
    // 25-206(a): 1% of a year's salary, or a petition of 2% of the party's registration in the
    // district (25-205(e)(2)).
    expect(track.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(track.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'percent_of_registered', percent: 2 },
    ]);
  });

  it('a weekend June 1 moves as the statute says', () => {
    // June 1, 2024 was a Saturday: the release of 30 May 2024 gives noon, Monday, June 3.
    const ref = office(SEDGWICK_JUDGE, 'weekend');
    const track = trackOf(
      ref,
      { date: '2024-08-06', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(track.closesOn.value).toBe('2024-06-03');
    // June 1, 2025 is a Sunday but no primary falls in 2025; June 1, 2030 is a Saturday.
    expect(
      trackOf(ref, { date: '2030-08-06', kind: 'primary', party: 'republican' }, 'party_primary')
        .closesOn.value,
    ).toBe('2030-06-03');
  });

  it('a district magistrate judge files at $100', () => {
    const track = trackOf(office(WALLACE_MAGISTRATE, 'fee'), PRIMARY_2026, 'party_primary');
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track.fee?.citation.citation).toBe('K.S.A. 25-206(b)');
    expect(track.closesOn.value).toBe('2026-06-01');
  });

  it('district judges are elected or retained by district', () => {
    const elected = office(SEDGWICK_JUDGE, 'elected');
    expect(refs(rules.contests({ office: elected, year: 2026 }))).toEqual([
      { date: '2026-08-04', kind: 'primary', party: 'democratic' },
      { date: '2026-08-04', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(
      rules.filingTracks({ office: elected, contest: PRIMARY_2026 }).map((t) => t.track),
    ).toEqual(['party_primary', 'write_in']);
    expect(
      rules.filingTracks({ office: elected, contest: GENERAL_2026 }).map((t) => t.track),
    ).toEqual(['independent', 'write_in']);
    const retained = office(JOHNSON_JUDGE, 'retained');
    expect(refs(rules.contests({ office: retained, year: 2026 }))).toEqual([RETENTION_2026]);
    expect(rules.filingTracks({ office: retained, contest: RETENTION_2026 })).toEqual([]);
    for (const fixture of [OTTAWA_MAGISTRATE, SUPREME_COURT, COURT_OF_APPEALS]) {
      const ref = office(fixture, 'retained');
      expect(refs(rules.contests({ office: ref, year: 2026 })), fixture.templateKey).toEqual([
        RETENTION_2026,
      ]);
      expect(rules.filingTracks({ office: ref, contest: RETENTION_2026 })).toEqual([]);
    }
    // Every even year is a general election day for the courts; no court contest in an odd year.
    for (const fixture of [SEDGWICK_JUDGE, JOHNSON_JUDGE]) {
      expect(rules.contests({ office: office(fixture, 'odd'), year: 2027 })).toEqual([]);
    }
    expect(refs(rules.contests({ office: retained, year: 2028 }))).toEqual([
      { date: '2028-11-07', kind: 'retention', party: null },
    ]);
  });

  it('write-in affidavits are due on the fourth Monday before the election', () => {
    const ref = office(SEDGWICK_JUDGE, 'write-in');
    const general = trackOf(ref, GENERAL_2026, 'write_in');
    expect([general.closesOn.value, general.closesTime?.value]).toEqual(['2026-10-12', '12:00']);
    expect(trackOf(ref, PRIMARY_2026, 'write_in').closesOn.value).toBe('2026-07-13');
    expect(general.whereToFile?.value).toBe('the appropriate county election office');
  });

  it('no closing hour without a source', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value).toBe('12:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/12 noon|12:00 noon/);
          }
        }
      }
    }
  });

  it('the state board of canvassers certifies the judges', () => {
    const judge = office(SEDGWICK_JUDGE, 'certify');
    expect(rules.certificationDate({ office: judge, contest: GENERAL_2026 })?.value).toBe(
      '2026-12-01',
    );
    expect(rules.certificationDate({ office: judge, contest: PRIMARY_2026 })?.value).toBe(
      '2026-09-01',
    );
    // September 1, 2024 was a Sunday, and Monday, September 2 was Labor Day: Tuesday, September 3.
    expect(
      rules.certificationDate({
        office: judge,
        contest: { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      })?.value,
    ).toBe('2024-09-03');
    // December 1, 2030 is a Sunday: Monday, December 2.
    expect(
      rules.certificationDate({
        office: office(SUPREME_COURT, 'certify'),
        contest: { date: '2030-11-05', kind: 'retention', party: null },
      })?.value,
    ).toBe('2030-12-02');
    expect(
      rules.certificationDate({
        office: office(OTTAWA_MAGISTRATE, 'certify'),
        contest: RETENTION_2026,
      })?.citation.citation,
    ).toBe('K.S.A. 25-3206(b)');
    // An elected district magistrate judge is canvassed by the county: no computable day.
    expect(
      rules.certificationDate({
        office: office(WALLACE_MAGISTRATE, 'certify'),
        contest: GENERAL_2026,
      }),
    ).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml has no KS row; no 2027 or 2028 date is published yet.
    for (const fixture of KS_COURTS_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2027-|2028-/);
    }
  });

  it('answers only its served years', () => {
    expect(() => rules.contests({ office: office(SEDGWICK_JUDGE, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
    const other = {
      ...office(SEDGWICK_JUDGE, 'other'),
      schedule: 'ks_other',
      trackSet: 'ks_other',
    };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
    expect(rules.filingTracks({ office: other, contest: PRIMARY_2026 })).toEqual([]);
  });
});

import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AR_COURTS_FIXTURES,
  AR_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/ar/courts/index.ts';
import {
  CHIEF_JUSTICE,
  CIRCUIT_JUDGE_SIXTH,
  COURT_OF_APPEALS_DISTRICT_2,
  DISTRICT_JUDGE_19,
  JUSTICE_POSITION_3,
} from '../../__fixtures__/ar/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ar/courts/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { AR_COURT_JUDICIAL, AR_COURT_RUN_PLAN_TYPES, arCourtsPart } from './courts.ts';

// The family test runs on the federal list (D-951); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('AR', arCourtsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(AR_COURTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = AR_COURTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The 2026 fee period ended by statute at 3:00 p.m. on the party filing period's eighth day after
// Monday November 3, 2025: Tuesday November 11, Veterans Day; the handbook moves it to Wednesday
// November 12 (7-1-108).
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_court_judicial.nonpartisan',
    trackSet: AR_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ar-2026-nonpartisan-circuit-judge-sixth',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AR',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'],
  // Every judge is elected on the nonpartisan ballot (Ark. Code §§ 7-6-102, 7-10-103).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('AR', fixture, id);
}

function refs(of: FixtureOffice, year: number): ContestRef[] {
  return rules
    .contests({ office: office(of, 'contests'), year })
    .map(({ date, kind, party }) => ({ date, kind, party }));
}

function nonpartisan(of: FixtureOffice, date: string): TrackOut {
  const tracks = rules.filingTracks({
    office: office(of, 'tracks'),
    contest: { date, kind: 'primary', party: null },
  });
  const [track] = tracks;
  if (track === undefined || tracks.length !== 1 || track.track !== 'nonpartisan') {
    throw new Error(`expected one nonpartisan track for ${of.templateKey} on ${date}`);
  }
  return track;
}

const GENERIC_STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'petition_due'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

describe('Arkansas courts family rules', () => {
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
    expect(AR_COURTS_STATE_TEST_CASES).toEqual([]);
    expect(AR_COURTS_FIXTURES.map((f) => [f.source.url.split('/').pop(), f.source.sha256])).toEqual(
      [
        [
          '2022_Running_for_Public_Office_11-16-21.pdf',
          'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
        ],
        [
          '2024_Running_for_Public_Office_for_UALR_8-23-23.pdf',
          '1a439f56c5e7648ab78169e364a1cdb8a52a5eb9031e86ec1a9eb516ebbdc2a3',
        ],
        [
          '2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf',
          'e6f036f74a53686ca948c1455495e89191b5c6ba4072cb7c370cbce52b143d4a',
        ],
      ],
    );
  });

  it('ids carry the family prefix', () => {
    expect(arCourtsPart.family).toBe('courts');
    expect(arCourtsPart.schedules).toEqual([AR_COURT_JUDICIAL]);
    expect(arCourtsPart.trackSets).toEqual([AR_COURT_JUDICIAL]);
    // Each id is named by an entry of data/templates/ar/courts.yaml: the fragment's own test
    // (pipeline/stages/pilots/ar.courts.test.ts) checks it, since this package reads no file.
    for (const id of [...arCourtsPart.schedules, ...arCourtsPart.trackSets]) {
      expect(id.startsWith('ar_court_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let checked = 0;
    for (const fixture of AR_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const ref = office(item.office, item.id);
        for (const contest of rules.contests({ office: ref, year: item.year })) {
          const kinds = rules.filingTracks({ office: ref, contest }).map((t) => t.track);
          expect(new Set(kinds).size, item.id).toBe(kinds.length);
          checked += 1;
        }
      }
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        checked += 1;
      }
    }
    expect(checked).toBe(21);
  });

  it('run plans pass the shared check', () => {
    expect(arCourtsPart.runPlanOfficeTypes).toEqual(AR_COURT_RUN_PLAN_TYPES);
    expect([...AR_COURT_RUN_PLAN_TYPES]).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of AR_COURT_RUN_PLAN_TYPES) {
      const template = rules.runPlan(officeTypeId, 'nonpartisan', '2026-01-15');
      if (template === null) {
        throw new Error(`no nonpartisan run plan for ${officeTypeId}`);
      }
      expect(() => {
        assertRunPlanTemplate(template, 'AR');
      }).not.toThrow();
    }
    const others: readonly (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'write_in',
      'incumbent',
      null,
    ];
    for (const track of others) {
      expect(rules.runPlan('trial-judge', track, '2026-01-15')).toBeNull();
    }
    expect(rules.runPlan('district-attorney', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a judicial filer', () => {
    const template = rules.runPlan('trial-judge', 'nonpartisan', '2026-01-15');
    if (template === null) {
      throw new Error('no nonpartisan run plan for a circuit judge');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    expect(template.steps.map((s) => s.formKinds)).toEqual([
      [],
      [],
      ['petition'],
      ['declaration'],
      [],
      [],
      [],
    ]);
    // The petition is the alternative to the fee: the step quotes the rule that gives the choice.
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-10-103(c)(1)(A)(i)',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-10-103(b)(2)(B)',
    );
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'AR');
    const appellate = rules.runPlan('state-appellate-judge', 'nonpartisan', '2026-01-15');
    expect(appellate).toEqual(template);
  });

  it('judges are elected at the primary', () => {
    const contests = rules.contests({ office: office(CIRCUIT_JUDGE_SIXTH, 'judges'), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-03-03', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(contests.map((c) => c.dateCitation.citation)).toEqual([
      'Ark. Code § 7-10-102(b)(1)',
      'Ark. Code § 7-10-102(c)(2)',
    ]);
    // 2022, a governor's year before Act 405: the preferential primary four weeks before the third
    // Tuesday in June (May 24); 2024: the first Tuesday after the first Monday in March.
    expect(refs(JUSTICE_POSITION_3, 2022).map((c) => c.date)).toEqual(['2022-05-24', '2022-11-08']);
    expect(refs(CHIEF_JUSTICE, 2024).map((c) => c.date)).toEqual(['2024-03-05', '2024-11-05']);
    // Every year from 2026 (Act 405 of 2025): 2028 worked by hand, not a fixture.
    expect(refs(COURT_OF_APPEALS_DISTRICT_2, 2028)).toEqual([
      { date: '2028-03-07', kind: 'primary', party: null },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(refs(DISTRICT_JUDGE_19, 2027)).toEqual([]);
  });

  it('the 2028 filing follows Act 405', () => {
    // The party filing period opens at noon on Monday November 1, 2027 and ends on its eighth day,
    // Tuesday November 9; the petition is due 46 days before November 1 (Thursday September 16,
    // 2027) and may be circulated from 60 days before that (Sunday July 18, 2027).
    const track = nonpartisan(CIRCUIT_JUDGE_SIXTH, '2028-03-07');
    expect([
      track.opensOn?.value,
      track.closesOn.value,
      track.closesTime?.value,
      track.petitionOpens?.value,
      track.petitionDue?.value,
    ]).toEqual(['2027-11-01', '2027-11-09', '15:00', '2027-07-18', '2027-09-16']);
    expect(track.closesOn.citation.citation).toBe(
      'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
    );
    // The fee follows a salary not yet set.
    expect(track.fee).toBeNull();
  });

  it('the filing fee is the published share of each office salary', () => {
    const fee = (of: FixtureOffice, date: string) => {
      const value = nonpartisan(of, date).fee?.value;
      return value?.kind === 'fixed' ? value.cents : null;
    };
    expect(fee(CHIEF_JUSTICE, '2026-03-03')).toBe(1_399_000);
    expect(fee(JUSTICE_POSITION_3, '2026-03-03')).toBe(1_296_000);
    expect(fee(COURT_OF_APPEALS_DISTRICT_2, '2026-03-03')).toBe(1_048_000);
    expect(fee(CIRCUIT_JUDGE_SIXTH, '2026-03-03')).toBe(818_000);
    expect(fee(DISTRICT_JUDGE_19, '2026-03-03')).toBe(537_000);
    expect(fee(CHIEF_JUSTICE, '2024-03-05')).toBe(1_320_000);
    expect(fee(DISTRICT_JUDGE_19, '2024-03-05')).toBe(507_000);
    expect(fee(CIRCUIT_JUDGE_SIXTH, '2022-05-24')).toBe(700_000);
    expect(nonpartisan(CIRCUIT_JUDGE_SIXTH, '2026-03-03').fee?.citation.quote).toBe(
      'Circuit Judge $204,493.65 $8,180',
    );
  });

  it('a runoff takes no filing', () => {
    for (const date of ['2022-11-08', '2024-11-05', '2026-11-03']) {
      expect(
        rules.filingTracks({
          office: office(CIRCUIT_JUDGE_SIXTH, 'runoff'),
          contest: { date, kind: 'general', party: null },
        }),
      ).toEqual([]);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of AR_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          // The cited rule states the hour: "beginning at 3:00 p.m. ... ending at 3:00 p.m.".
          expect(track.closesTime?.value).toBe('15:00');
          expect(track.closesTime?.citation.quote).toContain('3:00 p.m. on the last day');
          expect(track.signatures?.value).toEqual({ kind: 'none' });
          expect(track.whereToFile?.value).toBe('The Secretary of State');
        }
      }
    }
  });

  it('no judge stands for retention and no certification day is computed', () => {
    for (const year of [2022, 2024, 2026, 2028]) {
      expect(refs(CIRCUIT_JUDGE_SIXTH, year).map((c) => c.kind)).toEqual(['primary', 'general']);
    }
    expect(
      rules.certificationDate({
        office: office(CIRCUIT_JUDGE_SIXTH, 'certification'),
        contest: { date: '2026-03-03', kind: 'primary', party: null },
      }),
    ).toBeNull();
  });

  it('answers only its own ids and served years', () => {
    const other: FixtureOffice = { ...CIRCUIT_JUDGE_SIXTH, schedule: 'ar_court_other' };
    // The composed module answers an id no part exports with nothing; the part alone refuses it.
    expect(rules.contests({ office: office(other, 'other'), year: 2026 })).toEqual([]);
    const holidays = (year: number) => ({ state: 'AR', year, holidays: [] });
    expect(() =>
      arCourtsPart.contests({ office: office(other, 'other'), year: 2026 }, holidays),
    ).toThrow();
    expect(() =>
      rules.contests({ office: office(CIRCUIT_JUDGE_SIXTH, 'early'), year: 2020 }),
    ).toThrow();
  });
});

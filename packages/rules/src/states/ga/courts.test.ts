import { describe, expect, it } from 'vitest';
import { GA_COURTS_FIXTURES } from '../../__fixtures__/ga/courts/index.ts';
import { STATE_COURT_FULTON, SUPREME } from '../../__fixtures__/ga/courts/offices.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  GA_COURT_NONPARTISAN,
  GA_COURT_PROBATE_NONPARTISAN,
  GA_COURT_UNSCHEDULED,
  gaCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list as the state's holidays (D-951). */
const rules = partRulesForTest('GA', gaCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_court_nonpartisan.nonpartisan',
    trackSet: GA_COURT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Qualifying opens on the Monday of the eleventh week before the general primary and closes on the Friday of that week, "notwithstanding the fact that any such days may be legal holidays" (21-2-132(c)); the primary is the Tuesday of the twenty-fourth week before the November general (November 2 to 8), so the week runs from a Monday between March 1 and 7 to a Friday between March 5 and 11, where no state or federal holiday falls.',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'GA',
    rules,
    fixtures: GA_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['decaturcountyga.gov', 'legis.ga.gov'],
    // Every judge the part dates stands on the nonpartisan ballot (Ga. Const. Art. VI, Sec. VII).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const supreme: OfficeRef = fixtureOffice('GA', SUPREME, 'supreme court');
const stateCourt: OfficeRef = fixtureOffice('GA', STATE_COURT_FULTON, 'state court');
/** Bibb County's state court, an office of the consolidated government Macon-Bibb County (a city). */
const consolidatedStateCourt: OfficeRef = fixtureOffice(
  'GA',
  {
    ...STATE_COURT_FULTON,
    templateKey: 'state-court-judge-bibb',
    jurisdictionKind: 'city',
    countyGeoid: '13021',
  },
  'consolidated state court',
);
const districtAttorney: OfficeRef = {
  state: 'GA',
  templateKey: 'district-attorney-atlanta',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: GA_COURT_UNSCHEDULED,
  trackSet: GA_COURT_UNSCHEDULED,
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

describe('Georgia courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const [track] = rules.filingTracks({ office: supreme, contest: general('2026-05-19') });
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime?.value,
    ]).toEqual(['nonpartisan', '2026-03-02', '2026-03-06', '12:00']);
    expect(GA_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'e111cf8a154c53a261abe50cbf2ab7d7578a649a87971be678f5a52b96436d3d',
      '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
      'c5b550110fa655f83e72df61898735914668a5b6ac285ec4caf93af1606aaac3',
    ]);
    // The 2022, 2024 and 2026 calendars, one per contest year, from Decatur County's host.
    expect(GA_COURTS_FIXTURES.map((f) => f.contests[0]?.year)).toEqual([2022, 2024, 2026]);
    for (const fixture of GA_COURTS_FIXTURES) {
      expect(new URL(fixture.source.url).host).toBe('www.decaturcountyga.gov');
    }
  });

  it('ids carry the family prefix', () => {
    expect(gaCourtsPart.family).toBe('courts');
    expect(gaCourtsPart.schedules).toEqual([
      'ga_court_nonpartisan',
      'ga_court_probate_nonpartisan',
      'ga_court_unscheduled',
    ]);
    expect(gaCourtsPart.trackSets).toEqual(['ga_court_nonpartisan', 'ga_court_unscheduled']);
    for (const id of [...gaCourtsPart.schedules, ...gaCourtsPart.trackSets]) {
      expect(id).toMatch(/^ga_court_[a-z0-9_]+$/);
      // pipeline/stages/pilots/ga.courts.test.ts checks that an entry of the fragment names each.
    }
  });

  it('one track of each kind', () => {
    for (const fixture of GA_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const ref = fixtureOffice('GA', contest.office, contest.id);
        for (const out of rules.contests({ office: ref, year: contest.year })) {
          const kinds = rules
            .filingTracks({
              office: ref,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(out.kind === 'general' ? ['nonpartisan'] : []);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(gaCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', null];
    for (const officeTypeId of gaCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2022-03-01', '2024-03-01', '2026-03-01']) {
        for (const track of tracks) {
          const plan = rules.runPlan(officeTypeId, track, on);
          expect(plan, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (plan !== null) {
            expect(() => {
              assertRunPlanTemplate(plan, 'GA');
            }).not.toThrow();
            expect(plan.steps.map((s) => s.id)).toEqual([
              'check_eligibility',
              'choose_ballot_line',
              'collect_signatures',
              'prepare_declaration',
              'pay_filing_fee',
              'file_paperwork',
              'confirm_on_ballot',
            ]);
          }
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-03-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', '2026-03-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('district-attorney', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('a nonpartisan judge is elected on the general primary date, with a runoff four weeks later', () => {
    for (const [year, election, runoff] of [
      [2022, '2022-05-24', '2022-06-21'],
      [2024, '2024-05-21', '2024-06-18'],
      [2026, '2026-05-19', '2026-06-16'],
    ] as const) {
      for (const ref of [supreme, stateCourt]) {
        const out = rules.contests({ office: ref, year });
        expect(out.map(({ date, kind, party }) => [date, kind, party])).toEqual([
          [election, 'general', null],
          [runoff, 'general_runoff', null],
        ]);
        expect(out[1]?.dateCitation.citation).toBe('O.C.G.A. §§ 21-2-285.1, 21-2-501(a)');
      }
    }
    // No contest in an odd year or before the oldest calendar read.
    expect(rules.contests({ office: supreme, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: supreme, year: 2020 })).toEqual([]);
    // 2028: the Tuesday of the twenty-fourth week before 7 November 2028 is 23 May.
    expect(rules.contests({ office: supreme, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-05-23',
      '2028-06-20',
    ]);
  });

  it('probate judges move to the nonpartisan primary ballot from 2027 under 2026 HR 251', () => {
    const probate: OfficeRef = {
      state: 'GA',
      templateKey: 'probate-judge',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'county',
      countyGeoid: '13121',
      partisan: false,
      schedule: GA_COURT_PROBATE_NONPARTISAN,
      trackSet: GA_COURT_NONPARTISAN,
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office: probate, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: probate, year: 2027 })).toEqual([]);
    const out = rules.contests({ office: probate, year: 2028 });
    expect(out.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2028-05-23', 'general', null],
      ['2028-06-20', 'general_runoff', null],
    ]);
    expect(out[0]?.dateCitation.citation).toContain('2026 HR 251');
    const [track] = rules.filingTracks({ office: probate, contest: general('2028-05-23') });
    expect(track?.track).toBe('nonpartisan');
  });

  it('a runoff takes no filing', () => {
    for (const year of [2022, 2024, 2026, 2028]) {
      for (const out of rules.contests({ office: stateCourt, year })) {
        if (out.kind === 'general_runoff') {
          expect(rules.filingTracks({ office: stateCourt, contest: out })).toEqual([]);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of GA_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const ref = fixtureOffice('GA', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office: ref, contest: fixtureCase.contest })) {
          expect(track.closesTime?.value).toBe('12:00');
          expect(track.closesTime?.citation.quote).toMatch(
            /no later than 12:00 Noon on the Friday/,
          );
        }
      }
    }
  });

  it('the qualifying fee is a share of the salary', () => {
    const [state] = rules.filingTracks({ office: supreme, contest: general('2026-05-19') });
    expect(state?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(state?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(2)');
    // The appellate courts are voted on statewide: one-fourth of 1 percent.
    expect(state?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 0.25 }],
    ]);
    const [county] = rules.filingTracks({ office: stateCourt, contest: general('2026-05-19') });
    expect(county?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(county?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(1)(A)');
    expect(county?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 1 }],
    ]);
    expect(county?.alternatives[0]?.signatures.citation.citation).toBe(
      'O.C.G.A. § 21-2-132(g), (h)(1)',
    );
  });

  it('judges qualify with the filing officer the section names', () => {
    const [state] = rules.filingTracks({ office: supreme, contest: general('2024-05-21') });
    expect([state?.whereToFile?.value, state?.whereToFile?.citation.citation]).toEqual([
      'Secretary of State',
      'O.C.G.A. § 21-2-132(c)(1)',
    ]);
    const [county] = rules.filingTracks({ office: stateCourt, contest: general('2024-05-21') });
    expect([county?.whereToFile?.value, county?.whereToFile?.citation.citation]).toEqual([
      'Election superintendent of the county',
      'O.C.G.A. § 21-2-132(c)(2)',
    ]);
    // 2024: Monday 4 March to Friday 8 March, eleven weeks before Tuesday 21 May.
    expect([county?.opensOn?.value, county?.closesOn.value]).toEqual(['2024-03-04', '2024-03-08']);
    // A consolidated government's state court is still a county office: the superintendent, the
    // county fee and the petition of 1 percent.
    const [consolidated] = rules.filingTracks({
      office: consolidatedStateCourt,
      contest: general('2024-05-21'),
    });
    expect([
      consolidated?.whereToFile?.value,
      consolidated?.fee?.citation.citation,
      consolidated?.alternatives[0]?.signatures.value,
    ]).toEqual([
      'Election superintendent of the county',
      'O.C.G.A. § 21-2-131(a)(1)(A)',
      { kind: 'percent_of_registered', percent: 1 },
    ]);
  });

  it('a district attorney has no dated contest and no track', () => {
    for (const year of [2024, 2026, 2028]) {
      expect(rules.contests({ office: districtAttorney, year })).toEqual([]);
    }
    expect(
      rules.filingTracks({ office: districtAttorney, contest: general('2028-11-07') }),
    ).toEqual([]);
  });

  it('another schedule or track set is refused, and no certification date is given', () => {
    expect(() =>
      gaCourtsPart.contests(
        { office: { ...districtAttorney, schedule: 'ga_other' }, year: 2026 },
        federalHolidayCalendar('GA'),
      ),
    ).toThrow(RangeError);
    expect(() =>
      gaCourtsPart.filingTracks(
        { office: { ...districtAttorney, trackSet: 'ga_other' }, contest: general('2026-05-19') },
        federalHolidayCalendar('GA'),
      ),
    ).toThrow(RangeError);
    expect(
      rules.certificationDate({ office: supreme, contest: general('2026-05-19') }),
    ).not.toBeNull();
  });
});

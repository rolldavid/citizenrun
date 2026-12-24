import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MD_MUNICIPAL_FIXTURES } from '../../__fixtures__/md/municipal/index.ts';
import { MUNICIPAL_OFFICES } from '../../__fixtures__/md/municipal/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MD_MUNI_BALTIMORE,
  MD_MUNI_BALTIMORE_FILING,
  MD_MUNI_CHARTER_DATE,
  MD_MUNI_CHARTER_FILING,
  MD_MUNI_CH_770_FROM,
  MD_MUNI_RUN_PLAN_TYPES,
  mdMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950).
// `federalHolidays` lists the holidays of 5 U.S.C. 6103 from 2021; the fixtures reach back to the
// 2016 and 2020 elections, so those earlier years are given no holiday here: none of their published
// deadlines (Wednesday 3 February and Monday 1 August 2016; Friday 24 January, Monday 3 February,
// Monday 3 August and Monday 19 October 2020) moved. The state test runs the same cases on the
// state's own holidays.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'MD',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('MD', mdMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'md.md_muni_baltimore_filing.party_primary',
    trackSet: MD_MUNI_BALTIMORE_FILING,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The certificate is due on the 95th day before a Tuesday primary, always a Friday (from 17 to 23 January for the fourth Tuesday in April; 9 February 2024 for the second Tuesday in May), and before 1 June 2019 on the Wednesday 83 days before it; no Maryland or federal holiday falls on a weekday in those weeks.',
    },
  },
  {
    id: 'md.md_muni_baltimore_filing.independent',
    trackSet: MD_MUNI_BALTIMORE_FILING,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The certificate and the petition are due on the first Monday in August (1 to 7 August); no Maryland or federal holiday falls in August.',
    },
  },
  {
    id: 'md.md_muni_baltimore_filing.write_in',
    trackSet: MD_MUNI_BALTIMORE_FILING,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in certificate is due on the 7th day before early voting begins on the second Thursday before the general election, a Thursday from 14 to 20 October (Monday 19 October in 2020); no Maryland or federal holiday falls on those days.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures: MD_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov', 'codes.baltimorecity.gov'],
  // Baltimore City's offices are nominated at the principal parties' primaries; the other
  // municipalities' offices file no papers under the Election Law Article.
  partisanOfficeTypes: ['mayor', 'city-officer', 'city-council'],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MD',
    derivedCycle: null,
    ...MUNICIPAL_OFFICES.mayor,
    ...overrides,
  };
}

const MAYOR = office({});
const COUNCIL = office(MUNICIPAL_OFFICES.councilMember);
const PRESIDENT = office(MUNICIPAL_OFFICES.councilPresident);
const COMPTROLLER = office(MUNICIPAL_OFFICES.comptroller);
const BALTIMORE = [MAYOR, COMPTROLLER, PRESIDENT, COUNCIL];
const CHARTER_MAYOR = office({
  templateKey: 'frederick-mayor',
  countyGeoid: '24021',
  schedule: MD_MUNI_CHARTER_DATE,
  trackSet: MD_MUNI_CHARTER_FILING,
  population: 89537,
});
const PLACEHOLDER_BODY = office({
  templateKey: 'municipal-legislative-body',
  officeTypeId: 'city-council',
  countyGeoid: '24021',
  partisan: null,
  termYears: null,
  schedule: MD_MUNI_CHARTER_DATE,
  trackSet: MD_MUNI_CHARTER_FILING,
  population: 6535,
});

describe('Maryland municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    it('holds the 2016, 2020 and 2024 calendars', () => {
      expect(MD_MUNICIPAL_FIXTURES.map((f) => f.contests[0]?.year)).toEqual([2016, 2020, 2024]);
    });
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    expect(mdMunicipalPart.family).toBe('municipal');
    for (const id of [...mdMunicipalPart.schedules, ...mdMunicipalPart.trackSets]) {
      expect(id.startsWith('md_muni_'), id).toBe(true);
    }
    // That each id is named by an entry of the fragment is the expansion test's case.
  });

  it('one track of each kind', () => {
    for (const fixture of MD_MUNICIPAL_FIXTURES) {
      for (const contest of fixture.contests) {
        const target = office(contest.office);
        for (const out of rules.contests({ office: target, year: contest.year })) {
          const kinds = rules
            .filingTracks({ office: target, contest: out })
            .map((track) => track.track);
          expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
          expect(kinds.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('municipal elections are left to charters', () => {
    // Every municipality but Baltimore City elects on the days its own charter sets (D-330).
    for (const target of [CHARTER_MAYOR, PLACEHOLDER_BODY]) {
      for (let year = 2022; year <= 2032; year += 1) {
        expect(rules.contests({ office: target, year })).toEqual([]);
      }
      const asked: readonly ContestRef[] = [
        { date: '2025-11-04', kind: 'general', party: null },
        { date: '2028-04-25', kind: 'primary', party: 'democratic' },
      ];
      for (const contest of asked) {
        expect(rules.filingTracks({ office: target, contest })).toEqual([]);
      }
    }
  });

  it("Baltimore City's offices are elected every fourth year from 2016", () => {
    for (const target of BALTIMORE) {
      for (const year of [2012, 2015, 2017, 2018, 2022, 2026, 2027]) {
        expect(rules.contests({ office: target, year }), String(year)).toEqual([]);
      }
      expect(rules.contests({ office: target, year: 2028 }).map((c) => c.date)).toHaveLength(3);
    }
  });

  it('one-time dates come from their versions', () => {
    const primary = (year: number) =>
      rules.contests({ office: MAYOR, year }).find((c) => c.kind === 'primary');
    // 2020: the Governor's proclamation, as the State Board's 2020 calendar publishes it.
    expect(primary(2020)?.date).toBe('2020-06-02');
    expect(primary(2020)?.dateCitation.citation).toContain('Proclamation');
    // 2024: the second Tuesday in May, 2023 Md. Laws ch. 152.
    expect(primary(2024)?.date).toBe('2024-05-14');
    expect(primary(2024)?.dateCitation.citation).toBe('2023 Md. Laws ch. 152, § 2');
    // From 2028 the general rule, the fourth Tuesday in April (a rule case, never a fixture).
    expect(primary(2028)?.date).toBe('2028-04-25');
    expect(primary(2028)?.dateCitation.citation).toBe('Md. Code, Election Law § 8-201(b)');
    // The 2020 certificate deadline counts from the 28 April primary of the law then in force.
    const tracks = rules.filingTracks({
      office: MAYOR,
      contest: { date: '2020-06-02', kind: 'primary', party: 'republican' },
    });
    expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['party_primary', '2020-01-24'],
    ]);
  });

  it('independents file by petition', () => {
    const [independent] = rules
      .filingTracks({
        office: COUNCIL,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      })
      .filter((t) => t.track === 'independent');
    expect(independent?.petitionDue?.value).toBe('2024-08-05');
    expect(independent?.petitionDue?.citation.citation).toBe(
      'Md. Code, Election Law § 5-703(f)(1)',
    );
    expect(independent?.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
    expect(independent?.signatures?.citation.quote).toContain('the lesser of 10,000');
    expect(independent?.fee?.value).toEqual({ kind: 'fixed', cents: 5_000 });
    expect(independent?.whereToFile?.value).toBe('the Baltimore City Board of Elections');
    const [writeIn] = rules
      .filingTracks({
        office: COUNCIL,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      })
      .filter((t) => t.track === 'write_in');
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.whereToFile?.value).toBe('the Baltimore City Board of Elections');
  });

  it('filing fees follow the office', () => {
    const primary: ContestRef = { date: '2024-05-14', kind: 'primary', party: 'democratic' };
    const fee = (target: OfficeRef) =>
      rules.filingTracks({ office: target, contest: primary })[0]?.fee?.value ?? null;
    expect(fee(MAYOR)).toEqual({ kind: 'fixed', cents: 15_000 });
    expect(rules.filingTracks({ office: MAYOR, contest: primary })[0]?.whereToFile?.value).toBe(
      'the Baltimore City Board of Elections',
    );
    expect(fee(COMPTROLLER)).toEqual({ kind: 'fixed', cents: 15_000 });
    expect(fee(PRESIDENT)).toEqual({ kind: 'fixed', cents: 15_000 });
    expect(fee(COUNCIL)).toEqual({ kind: 'fixed', cents: 5_000 });
    // Before the current text is cited (2016), no fee.
    expect(
      rules.filingTracks({
        office: MAYOR,
        contest: { date: '2016-04-26', kind: 'primary', party: 'democratic' },
      })[0]?.fee,
    ).toBeNull();
  });

  it('a contest that is not a regular one has no track', () => {
    expect(
      rules.filingTracks({
        office: MAYOR,
        contest: { date: '2024-04-23', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: MAYOR,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('unknown ids are refused', () => {
    const holidays: StateHolidays = (year) => ({ state: 'MD', year, holidays: [] });
    expect(() =>
      mdMunicipalPart.contests(
        { office: office({ schedule: 'md_muni_other' }), year: 2024 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      mdMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'md_muni_other' }),
          contest: { date: '2024-11-05', kind: 'general', party: null },
        },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(mdMunicipalPart.schedules).toEqual([MD_MUNI_BALTIMORE, MD_MUNI_CHARTER_DATE]);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [
      null,
      'party_primary',
      'independent',
      'write_in',
      'nonpartisan',
    ];
    for (const type of MD_MUNI_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-12-07');
        expect(plan, `${type} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'MD');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          expect(plan.steps.map((s) => s.anchor)).toEqual([
            null,
            null,
            'petition_due',
            'closes_on',
            'closes_on',
            'closes_on',
            null,
          ]);
        }
      }
    }
    expect(rules.runPlan('mayor', null, '2019-05-31')).toBeNull();
    expect(rules.runPlan('mayor', null, MD_MUNI_CH_770_FROM)).not.toBeNull();
    expect(rules.runPlan('county-commission', null, '2026-12-07')).toBeNull();
  });

  it('no certification date is computed', () => {
    expect(
      rules.certificationDate({
        office: MAYOR,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});

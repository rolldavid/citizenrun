import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { federalHolidays, toDayNumber } from '../../dates.ts';
import type { Citation, ElectionKind, IsoDate } from '../../types.ts';
import iaJson from '../__fixtures__/ia-2026.json' with { type: 'json' };
import ksJson from '../__fixtures__/ks-2026.json' with { type: 'json' };
import maJson from '../__fixtures__/ma-2026.json' with { type: 'json' };
import mdJson from '../__fixtures__/md-2026.json' with { type: 'json' };
import meJson from '../__fixtures__/me-2026.json' with { type: 'json' };
import miJson from '../__fixtures__/mi-2026.json' with { type: 'json' };
import mnJson from '../__fixtures__/mn-2026.json' with { type: 'json' };
import moJson from '../__fixtures__/mo-2026.json' with { type: 'json' };
import mtJson from '../__fixtures__/mt-2026.json' with { type: 'json' };
import neJson from '../__fixtures__/ne-2026.json' with { type: 'json' };
import nhJson from '../__fixtures__/nh-2026.json' with { type: 'json' };
import nvJson from '../__fixtures__/nv-2026.json' with { type: 'json' };
import {
  checkFinanceFixture,
  FINANCE_RULE_ID,
  financeReportsFor,
  financeRulesFor,
} from '../index.ts';
import type {
  FinanceCalendarFixture,
  FinanceElection,
  FinanceReportRule,
  Level,
} from '../types.ts';

type Module = {
  readonly state: string;
  readonly fixture: FinanceCalendarFixture;
  /** The official hosts a statute or calendar of the state is read on. */
  readonly hosts: readonly string[];
};

const MODULES: readonly Module[] = [
  { state: 'IA', fixture: iaJson as FinanceCalendarFixture, hosts: ['iowa.gov'] },
  {
    state: 'KS',
    fixture: ksJson as FinanceCalendarFixture,
    hosts: ['ksrevisor.gov', 'kansas.gov'],
  },
  { state: 'ME', fixture: meJson as FinanceCalendarFixture, hosts: ['maine.gov'] },
  { state: 'MD', fixture: mdJson as FinanceCalendarFixture, hosts: ['maryland.gov', 'fec.gov'] },
  { state: 'MA', fixture: maJson as FinanceCalendarFixture, hosts: ['malegislature.gov'] },
  { state: 'MI', fixture: miJson as FinanceCalendarFixture, hosts: ['mi.gov'] },
  { state: 'MN', fixture: mnJson as FinanceCalendarFixture, hosts: ['mn.gov'] },
  { state: 'MO', fixture: moJson as FinanceCalendarFixture, hosts: ['mo.gov'] },
  { state: 'MT', fixture: mtJson as FinanceCalendarFixture, hosts: ['legmt.gov'] },
  { state: 'NE', fixture: neJson as FinanceCalendarFixture, hosts: ['nebraskalegislature.gov'] },
  { state: 'NV', fixture: nvJson as FinanceCalendarFixture, hosts: ['state.nv.us'] },
  { state: 'NH', fixture: nhJson as FinanceCalendarFixture, hosts: ['nh.gov'] },
];

/** Statute or calendar not readable, or a due date no rule form states: the module stays null. */
const NULL_STATES = ['KY', 'MS', 'NJ'] as const;

const KINDS: readonly ElectionKind[] = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
];

// The office types of data/office-types.yaml below the federal level, with their levels (the rules
// package reads no file).
const OFFICE_TYPES: ReadonlyMap<string, string> = new Map([
  ['governor', 'state'],
  ['statewide-executive-other', 'state'],
  ['attorney-general', 'state'],
  ['secretary-of-state', 'state'],
  ['state-treasurer', 'state'],
  ['state-senate', 'state'],
  ['state-house', 'state'],
  ['utility-commission', 'state'],
  ['oil-gas-land-commission', 'state'],
  ['insurance-commissioner', 'state'],
  ['labor-commissioner', 'state'],
  ['state-education-board', 'state'],
  ['university-regent', 'state'],
  ['state-appellate-judge', 'state'],
  ['county-commission', 'county'],
  ['county-executive', 'county'],
  ['sheriff', 'county'],
  ['district-attorney', 'county'],
  ['county-clerk', 'county'],
  ['county-treasurer', 'county'],
  ['county-assessor', 'county'],
  ['board-of-review', 'county'],
  ['trial-judge', 'county'],
  ['justice-of-the-peace', 'county'],
  ['county-row-other', 'county'],
  ['school-superintendent', 'county'],
  ['mayor', 'local'],
  ['city-council', 'local'],
  ['township-board', 'local'],
  ['township-officer', 'local'],
  ['city-officer', 'local'],
  ['school-board', 'local'],
  ['community-college-board', 'local'],
  ['water-district-board', 'special'],
  ['soil-water-conservation-board', 'special'],
  ['hospital-district-board', 'special'],
  ['transit-board', 'special'],
  ['public-power-board', 'special'],
  ['fire-district-board', 'special'],
  ['special-district-other', 'special'],
  ['coop-board', 'special'],
  ['pension-board', 'special'],
  ['party-precinct-committee', 'special'],
  ['party-committee', 'special'],
]);

function isIsoDate(d: string): boolean {
  try {
    toDayNumber(d);
    return true;
  } catch {
    return false;
  }
}

function rulesOf(state: string): readonly FinanceReportRule[] {
  const rules = financeRulesFor(state);
  if (rules === null) {
    throw new Error(`${state} has no finance rules`);
  }
  return rules;
}

function hostOf(url: string): string {
  return parseSafeUrl(url, SOURCE_URL_MAX)?.domain ?? '';
}

function onHost(url: string, hosts: readonly string[]): boolean {
  const host = hostOf(url);
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function expectGrounded(citation: Citation, hosts: readonly string[]): void {
  expect(citation.citation.trim().length).toBeGreaterThan(4);
  expect(citation.sourceUrl.startsWith('https://')).toBe(true);
  expect(onHost(citation.sourceUrl, hosts)).toBe(true);
  expect(citation.quote.trim().length).toBeGreaterThan(30);
  expect(isIsoDate(citation.validFrom)).toBe(true);
  expect(citation.validFrom <= '2026-08-18').toBe(true);
  expect(citation.validTo).toBeNull();
}

/** The rules of `rules` that reach an office of `level` and `officeTypeId`. */
function covering(
  rules: readonly FinanceReportRule[],
  level: Level,
  officeTypeId: string,
): FinanceReportRule[] {
  return rules.filter(
    (r) =>
      r.appliesTo.levels.includes(level) &&
      (r.appliesTo.officeTypeIds === null || r.appliesTo.officeTypeIds.includes(officeTypeId)),
  );
}

/** Due date, rule and period end of each report the rules reaching the office give. */
function due(
  state: string,
  level: Level,
  officeTypeId: string,
  elections: readonly FinanceElection[],
  years: readonly number[],
): [IsoDate, string, IsoDate | null][] {
  return financeReportsFor(covering(rulesOf(state), level, officeTypeId), elections, years).map(
    (r) => [r.dueOn, r.ruleId, r.periodEnd],
  );
}

const general2026: FinanceElection = { date: '2026-11-03', kind: 'general' };
const primary = (date: IsoDate): FinanceElection => ({ date, kind: 'primary' });

describe('group B finance modules', () => {
  it('leaves Kentucky, Mississippi and New Jersey null, so their reports read "not known yet"', () => {
    for (const state of NULL_STATES) {
      expect(financeRulesFor(state)).toBeNull();
      expect(financeReportsFor(financeRulesFor(state), [general2026], [2026, 2027])).toEqual([]);
    }
  });

  it.each(MODULES.map((m) => m.state))(
    '%s: every rule is well formed, names real office types and never a federal office',
    (state) => {
      const rules = rulesOf(state);
      expect(rules.length).toBeGreaterThan(0);
      const ids = rules.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const rule of rules) {
        expect(rule.id).toMatch(FINANCE_RULE_ID);
        expect(rule.id.startsWith(`${state.toLowerCase()}_`)).toBe(true);
        expect(rule.name.trim().length).toBeGreaterThan(0);
        expect(rule.appliesTo.levels.length).toBeGreaterThan(0);
        expect(rule.appliesTo.levels).not.toContain('federal');
        expect(rule.filedWith).not.toBe('fec');
        expect(rule.agencyName?.trim().length ?? 0).toBeGreaterThan(0);
        for (const typeId of rule.appliesTo.officeTypeIds ?? []) {
          const level = OFFICE_TYPES.get(typeId);
          expect(level, typeId).toBeDefined();
          expect(rule.appliesTo.levels as readonly string[]).toContain(level);
        }
        if (rule.anchor === 'election') {
          expect(rule.electionKinds.length).toBeGreaterThan(0);
          for (const kind of rule.electionKinds) {
            expect(KINDS).toContain(kind);
          }
          expect(rule.dueOffsetDays).not.toBeNull();
        } else {
          expect(rule.calendar.month).toBeGreaterThanOrEqual(1);
          expect(rule.calendar.month).toBeLessThanOrEqual(12);
          const month = String(rule.calendar.month).padStart(2, '0');
          const day = String(rule.calendar.day).padStart(2, '0');
          expect(isIsoDate(`2026-${month}-${day}`)).toBe(true);
        }
      }
    },
  );

  it.each(MODULES.map((m) => [m.state, m] as const))(
    '%s: every rule has a grounded citation with a non-empty quote',
    (state, module) => {
      for (const rule of rulesOf(state)) {
        expectGrounded(rule.citation, module.hosts);
        if (rule.waivedBy !== undefined) {
          expectGrounded(rule.waivedBy.citation, module.hosts);
          expect(rule.waivedBy.citation.quote).toContain('waived');
        }
      }
    },
  );

  it.each(MODULES.map((m) => [m.state, m] as const))(
    '%s: the fixture records its sources, and every published date is computed or a conflict',
    (state, module) => {
      const { fixture } = module;
      expect(fixture.jurisdiction).toBe(state);
      expect(fixture.cycle).toBe(2026);
      expect(fixture.sources.length).toBeGreaterThan(0);
      for (const source of fixture.sources) {
        expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(isIsoDate(source.retrievedOn)).toBe(true);
        expect(source.url.startsWith('https://')).toBe(true);
        expect(onHost(source.url, module.hosts)).toBe(true);
      }
      const ids = new Set(fixture.sources.map((s) => s.id));
      const ruleIds = new Set(rulesOf(state).map((r) => r.id));
      for (const row of fixture.reports) {
        expect(ids.has(row.source)).toBe(true);
        expect(ruleIds.has(row.rule)).toBe(true);
        expect(isIsoDate(row.dueOn)).toBe(true);
        if (row.election !== null) {
          expect(KINDS).toContain(row.election.kind);
        }
      }
      for (const entry of fixture.notModeled) {
        expect(isIsoDate(entry.dueOn)).toBe(true);
        expect(entry.reason.length).toBeGreaterThan(20);
      }
      for (const conflict of fixture.conflicts) {
        expect(ruleIds.has(conflict.rule)).toBe(true);
      }
      expect(checkFinanceFixture(rulesOf(state), fixture)).toEqual([]);
      if (fixture.calendar === 'refused') {
        expect(fixture.reports).toEqual([]);
      } else {
        expect(fixture.reports.length).toBeGreaterThanOrEqual(4);
      }
    },
  );

  it('reads the calendars of Iowa, Kansas, Maryland and Minnesota, and lists the others as refused', () => {
    const read = MODULES.filter((m) => m.fixture.calendar === 'read').map((m) => m.state);
    expect(read).toEqual(['IA', 'KS', 'MD', 'MN']);
  });

  it('gives no rule to a level the statute does not cover', () => {
    for (const state of ['KS', 'MD', 'MN', 'NE', 'NH']) {
      expect(covering(rulesOf(state), 'local', 'mayor')).toEqual([]);
      expect(covering(rulesOf(state), 'local', 'school-board')).toEqual([]);
    }
    for (const state of ['NE']) {
      expect(covering(rulesOf(state), 'county', 'sheriff')).toEqual([]);
    }
    // Minnesota's local candidates report under chapter 211A; its county-level rules reach the
    // district court only.
    expect(covering(rulesOf('MN'), 'county', 'sheriff')).toEqual([]);
    expect(covering(rulesOf('MN'), 'county', 'trial-judge').length).toBeGreaterThan(0);
    // Massachusetts city councillors keep a depository only in the larger cities.
    expect(covering(rulesOf('MA'), 'local', 'city-council')).toEqual([]);
  });
});

describe('Iowa', () => {
  it('gives a statewide candidate the election-year reports and the supplementary reports', () => {
    expect(
      due('IA', 'state', 'governor', [primary('2026-06-02'), general2026], [2026, 2027]),
    ).toEqual([
      ['2026-01-19', 'ia_january_report', '2025-12-31'],
      ['2026-05-19', 'ia_may_report', '2026-05-14'],
      ['2026-05-29', 'ia_supplementary_report', '2026-05-26'],
      ['2026-07-19', 'ia_july_report', '2026-07-14'],
      ['2026-10-19', 'ia_october_report', '2026-10-14'],
      ['2026-10-30', 'ia_supplementary_report', '2026-10-27'],
      ['2027-01-19', 'ia_january_report', '2026-12-31'],
    ]);
  });

  it('gives a city candidate the reports five days before each election', () => {
    expect(
      due(
        'IA',
        'local',
        'city-council',
        [
          { date: '2027-10-06', kind: 'primary' },
          { date: '2027-11-02', kind: 'general' },
          { date: '2027-11-30', kind: 'general_runoff' },
        ],
        [2027, 2028],
      ),
    ).toEqual([
      ['2027-01-19', 'ia_january_report', '2026-12-31'],
      ['2027-10-01', 'ia_city_pre_election', '2027-09-26'],
      ['2027-10-28', 'ia_city_pre_election', '2027-10-23'],
      ['2027-11-25', 'ia_city_pre_election', '2027-11-20'],
      ['2028-01-19', 'ia_january_report', '2027-12-31'],
    ]);
  });
});

describe('Kansas', () => {
  it('files state reports with the Secretary of State and county reports with the county election officer', () => {
    const elections = [primary('2026-08-04'), general2026];
    expect(due('KS', 'state', 'state-house', elections, [2026, 2027])).toEqual([
      ['2026-01-10', 'ks_january', '2025-12-31'],
      ['2026-07-27', 'ks_pre_primary', '2026-07-23'],
      ['2026-10-26', 'ks_pre_general', '2026-10-22'],
      ['2027-01-10', 'ks_january', '2026-12-31'],
    ]);
    const county = financeReportsFor(
      covering(rulesOf('KS'), 'county', 'sheriff'),
      elections,
      [2026],
    );
    expect(county.map((r) => [r.dueOn, r.filedWith, r.agencyName])).toEqual([
      ['2026-01-10', 'local_filing_officer', 'County election officer'],
      ['2026-07-27', 'local_filing_officer', 'County election officer'],
      ['2026-10-26', 'local_filing_officer', 'County election officer'],
    ]);
  });
});

describe('Maine', () => {
  it('gives a candidate for Governor the 42-day and 11-day pre-election and 42-day post-election reports', () => {
    expect(due('ME', 'state', 'governor', [primary('2026-06-09'), general2026], [2026])).toEqual([
      ['2026-04-28', 'me_governor_42_day_pre_election', '2026-04-21'],
      ['2026-05-29', 'me_governor_11_day_pre_election', '2026-05-26'],
      ['2026-07-21', 'me_governor_42_day_post_election', '2026-07-14'],
      ['2026-09-22', 'me_governor_42_day_pre_election', '2026-09-15'],
      ['2026-10-23', 'me_governor_11_day_pre_election', '2026-10-20'],
      ['2026-12-15', 'me_governor_42_day_post_election', '2026-12-08'],
    ]);
  });

  it('gives a legislator the semiannual reports of the year with no election, and a municipal candidate no 42-day pre-election report', () => {
    expect(due('ME', 'state', 'state-house', [], [2027, 2028])).toEqual([
      ['2027-07-15', 'me_legislative_july_semiannual', '2027-06-30'],
      ['2028-01-15', 'me_legislative_january_semiannual', '2027-12-31'],
    ]);
    const municipal = due(
      'ME',
      'local',
      'city-council',
      [{ date: '2027-11-02', kind: 'general' }],
      [],
    );
    expect(municipal).toEqual([
      ['2027-10-22', 'me_municipal_11_day_pre_election', '2027-10-19'],
      ['2027-12-14', 'me_municipal_42_day_post_election', '2027-12-07'],
    ]);
    expect(
      financeReportsFor(covering(rulesOf('ME'), 'local', 'city-council'), [general2026], [])[0]
        ?.filedWith,
    ).toBe('local_filing_officer');
  });
});

describe('Maryland', () => {
  it('computes the four reports the State Board dates from the elections', () => {
    expect(due('MD', 'state', 'governor', [primary('2026-06-23'), general2026], [2026])).toEqual([
      ['2026-05-19', 'md_pre_primary_1', null],
      ['2026-06-12', 'md_pre_primary_2', null],
      ['2026-10-23', 'md_pre_general_2', null],
      ['2026-11-17', 'md_post_general', null],
    ]);
  });
});

describe('Massachusetts', () => {
  it('gives a legislator the quarterly reports and the reports eight days before the elections', () => {
    expect(
      due('MA', 'state', 'state-senate', [primary('2026-09-01'), general2026], [2026, 2027]),
    ).toEqual([
      ['2026-01-20', 'ma_year_end', '2025-12-31'],
      ['2026-04-20', 'ma_legislative_april', '2026-03-31'],
      ['2026-07-20', 'ma_legislative_july', '2026-06-30'],
      ['2026-08-24', 'ma_legislative_pre_primary', '2026-08-14'],
      ['2026-10-26', 'ma_legislative_pre_election', '2026-10-16'],
      ['2027-01-20', 'ma_year_end', '2026-12-31'],
      ['2027-04-20', 'ma_legislative_april', '2027-03-31'],
      ['2027-07-20', 'ma_legislative_july', '2027-06-30'],
      ['2027-10-20', 'ma_legislative_october', '2027-09-30'],
    ]);
  });

  it('gives a statewide candidate a depository report on the fifth of each month, as of the month before', () => {
    const reports = due('MA', 'state', 'governor', [], [2028]);
    expect(reports.filter(([, rule]) => rule.startsWith('ma_depository_report_'))).toHaveLength(12);
    expect(reports).toContainEqual(['2028-03-05', 'ma_depository_report_march', '2028-02-29']);
    expect(reports).toContainEqual(['2028-01-20', 'ma_year_end', '2027-12-31']);
  });
});

describe('Michigan', () => {
  it('gives the pre- and post-election statements and waives the annual statement after a November post-election one', () => {
    const elections = [primary('2026-08-04'), general2026];
    expect(due('MI', 'state', 'state-house', elections, [2027])).toEqual([
      ['2026-07-24', 'mi_pre_election', '2026-07-19'],
      ['2026-09-03', 'mi_post_election', '2026-08-24'],
      ['2026-10-23', 'mi_pre_election', '2026-10-18'],
      ['2026-12-03', 'mi_post_election', '2026-11-23'],
      ['2027-07-25', 'mi_july_no_election_year', '2027-07-20'],
      ['2027-10-25', 'mi_october_no_election_year', '2027-10-20'],
    ]);
    expect(due('MI', 'state', 'state-house', [], [2027])[0]).toEqual([
      '2027-01-31',
      'mi_annual',
      '2026-12-31',
    ]);
  });

  it('files a judge with the Secretary of State and without an annual statement, and a township officer with the county clerk', () => {
    const judge = financeReportsFor(
      covering(rulesOf('MI'), 'county', 'trial-judge'),
      [general2026],
      [2027],
    );
    expect(judge.map((r) => [r.ruleId, r.agencyName])).toEqual([
      ['mi_pre_election', 'Michigan Secretary of State'],
      ['mi_post_election', 'Michigan Secretary of State'],
      ['mi_july_no_election_year', 'Michigan Secretary of State'],
      ['mi_october_no_election_year', 'Michigan Secretary of State'],
    ]);
    const township = financeReportsFor(
      covering(rulesOf('MI'), 'local', 'township-officer'),
      [],
      [2027],
    );
    expect(township.map((r) => [r.dueOn, r.ruleId, r.agencyName])).toEqual([
      ['2027-01-31', 'mi_annual_county', 'County clerk'],
    ]);
  });
});

describe('Minnesota', () => {
  it('moves a report due on a weekend to the next business day', () => {
    expect(
      due('MN', 'state', 'state-house', [primary('2026-08-11'), general2026], [2026, 2027]),
    ).toEqual([
      ['2026-02-02', 'mn_year_end', '2025-12-31'],
      ['2026-07-27', 'mn_pre_primary_legislative', '2026-07-20'],
      ['2026-10-26', 'mn_pre_general_legislative', '2026-10-19'],
      ['2027-02-01', 'mn_year_end', '2026-12-31'],
    ]);
  });

  it('gives a constitutional office the 42-day pre-general report and leaves out the April and June reports', () => {
    const reports = due('MN', 'state', 'governor', [general2026], [2026]);
    expect(reports).toContainEqual(['2026-09-22', 'mn_pre_general_42_day', '2026-09-15']);
    expect(reports.map(([d]) => d)).not.toContain('2026-04-14');
    expect(reports.map(([d]) => d)).not.toContain('2026-06-15');
    expect(due('MN', 'state', 'state-house', [general2026], [])).not.toContainEqual([
      '2026-09-22',
      'mn_pre_general_42_day',
      '2026-09-15',
    ]);
  });
});

describe('Missouri', () => {
  it('gives the 8-day and 30-day reports and the quarterlies, with no January quarterly after a November election', () => {
    expect(due('MO', 'county', 'sheriff', [primary('2026-08-04')], [2027])).toEqual([
      ['2026-07-27', 'mo_8_day_before_election', '2026-07-23'],
      ['2026-09-03', 'mo_30_day_after_election', '2026-08-29'],
      ['2027-04-15', 'mo_april_quarterly', '2027-03-31'],
      ['2027-07-15', 'mo_july_quarterly', '2027-06-30'],
      ['2027-10-15', 'mo_october_quarterly', '2027-09-30'],
    ]);
    expect(due('MO', 'state', 'state-house', [], [2028])[0]).toEqual([
      '2028-01-15',
      'mo_january_quarterly',
      '2027-12-31',
    ]);
  });
});

describe('Montana', () => {
  it('gives an election-year candidate the reports of the 20th of eight months, each covering to five days before', () => {
    expect(due('MT', 'state', 'state-house', [], [2026]).map(([d, , p]) => [d, p])).toEqual([
      ['2026-01-05', '2025-12-31'],
      ['2026-03-20', '2026-03-15'],
      ['2026-04-20', '2026-04-15'],
      ['2026-05-20', '2026-05-15'],
      ['2026-06-20', '2026-06-15'],
      ['2026-08-20', '2026-08-15'],
      ['2026-09-20', '2026-09-15'],
      ['2026-10-20', '2026-10-15'],
      ['2026-11-20', '2026-11-15'],
    ]);
  });

  it('gives a municipal candidate the odd-year reports and every candidate the special-election reports', () => {
    expect(due('MT', 'local', 'mayor', [], [2027]).map(([d]) => d)).toEqual([
      '2027-06-20',
      '2027-07-20',
      '2027-08-20',
      '2027-09-20',
      '2027-10-20',
      '2027-11-20',
    ]);
    expect(due('MT', 'local', 'mayor', [{ date: '2027-05-04', kind: 'special' }], [])).toEqual([
      ['2027-03-05', 'mt_special_60_day_pre_election', '2027-02-28'],
      ['2027-03-30', 'mt_special_35_day_pre_election', '2027-03-25'],
      ['2027-04-22', 'mt_special_12_day_pre_election', '2027-04-17'],
      ['2027-05-24', 'mt_special_20_day_post_election', '2027-05-19'],
    ]);
  });
});

describe('Nebraska', () => {
  it('gives the two preelection statements and the postelection statement of each election', () => {
    expect(due('NE', 'state', 'state-senate', [primary('2026-05-12'), general2026], [])).toEqual([
      ['2026-04-12', 'ne_first_preelection', '2026-04-07'],
      ['2026-05-02', 'ne_second_preelection', '2026-04-27'],
      ['2026-06-21', 'ne_postelection_primary', '2026-06-16'],
      ['2026-10-04', 'ne_first_preelection', '2026-09-29'],
      ['2026-10-24', 'ne_second_preelection', '2026-10-19'],
      ['2027-01-12', 'ne_postelection_general', null],
    ]);
  });
});

describe('Nevada', () => {
  it('gives the election-year quarterly reports and moves a weekend or holiday due date to the next business day', () => {
    expect(due('NV', 'county', 'sheriff', [], [2026, 2027])).toEqual([
      ['2026-01-15', 'nv_january_election_year', '2025-12-31'],
      ['2026-04-15', 'nv_april_election_year', '2026-03-31'],
      ['2026-07-15', 'nv_july_election_year', '2026-06-30'],
      ['2026-10-15', 'nv_october_election_year', '2026-09-30'],
      ['2027-01-15', 'nv_january_after_election_year', '2026-12-31'],
    ]);
    // January 15, 2028 is a Saturday; Monday the 17th is Martin Luther King, Jr. Day.
    expect(due('NV', 'state', 'governor', [], [2028])[0]?.[0]).toBe('2028-01-17');
    const withHolidays = financeReportsFor(rulesOf('NV'), [], [2028], {
      holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    });
    expect(withHolidays[0]?.dueOn).toBe('2028-01-18');
  });
});

describe('New Hampshire', () => {
  it('gives the Wednesday statements before and after each election', () => {
    expect(due('NH', 'state', 'state-house', [primary('2026-09-08'), general2026], [])).toEqual([
      ['2026-09-02', 'nh_wednesday_before_primary', '2026-08-30'],
      ['2026-09-16', 'nh_second_wednesday_after_primary', '2026-09-13'],
      ['2026-10-28', 'nh_wednesday_before_general', '2026-10-25'],
      ['2026-11-25', 'nh_fourth_wednesday_after_general', null],
    ]);
  });

  it('applies the schedule as amended in 2026 only to elections on or after its effective date', () => {
    expect(due('NH', 'state', 'state-house', [primary('2026-08-11')], [])).toEqual([]);
  });
});

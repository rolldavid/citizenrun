import { describe, expect, it } from 'vitest';
import { federalHolidays, toDayNumber } from '../../dates.ts';
import type { Citation } from '../../types.ts';
import ndJson from '../__fixtures__/nd-2026.json' with { type: 'json' };
import nmJson from '../__fixtures__/nm-2026.json' with { type: 'json' };
import nyJson from '../__fixtures__/ny-2026.json' with { type: 'json' };
import ohJson from '../__fixtures__/oh-2026.json' with { type: 'json' };
import okJson from '../__fixtures__/ok-2026.json' with { type: 'json' };
import paJson from '../__fixtures__/pa-2026.json' with { type: 'json' };
import riJson from '../__fixtures__/ri-2026.json' with { type: 'json' };
import scJson from '../__fixtures__/sc-2026.json' with { type: 'json' };
import sdJson from '../__fixtures__/sd-2026.json' with { type: 'json' };
import tnJson from '../__fixtures__/tn-2026.json' with { type: 'json' };
import utJson from '../__fixtures__/ut-2026.json' with { type: 'json' };
import vtJson from '../__fixtures__/vt-2026.json' with { type: 'json' };
import wiJson from '../__fixtures__/wi-2026.json' with { type: 'json' };
import wvJson from '../__fixtures__/wv-2026.json' with { type: 'json' };
import wyJson from '../__fixtures__/wy-2026.json' with { type: 'json' };
import {
  checkFinanceFixture,
  FINANCE_RULE_ID,
  financeReportsFor,
  financeRulesFor,
} from '../index.ts';
import type { FinanceCalendarFixture, FinanceReportRule, Level } from '../types.ts';

type ReadState = {
  /** The official code site (or, for Oklahoma's Ethics Rules, the Commission's own site). */
  readonly statuteHosts: readonly string[];
  readonly levels: readonly Level[];
  readonly fixture: FinanceCalendarFixture | null; // null: no dated calendar exists
  readonly calendarHosts: readonly string[];
};

const READ: Readonly<Record<string, ReadState>> = {
  NM: {
    statuteHosts: ['nmonesource.com'],
    levels: ['state', 'county'],
    fixture: nmJson as FinanceCalendarFixture,
    calendarHosts: ['www.sos.nm.gov'],
  },
  ND: {
    statuteHosts: ['ndlegis.gov'],
    levels: ['state', 'county'],
    fixture: ndJson as FinanceCalendarFixture,
    calendarHosts: ['www.sos.nd.gov'],
  },
  OH: {
    statuteHosts: ['codes.ohio.gov'],
    levels: ['state', 'county', 'local'],
    fixture: ohJson as FinanceCalendarFixture,
    calendarHosts: [],
  },
  OK: {
    statuteHosts: ['oklahoma.gov'],
    levels: ['state'],
    fixture: okJson as FinanceCalendarFixture,
    calendarHosts: ['oklahoma.gov'],
  },
  OR: { statuteHosts: [], levels: [], fixture: null, calendarHosts: [] },
  PA: {
    statuteHosts: ['www.palegis.us'],
    levels: ['state', 'county', 'local'],
    fixture: paJson as FinanceCalendarFixture,
    calendarHosts: ['www.pa.gov'],
  },
  RI: {
    statuteHosts: ['webserver.rilegislature.gov'],
    levels: ['state', 'local'],
    fixture: riJson as FinanceCalendarFixture,
    calendarHosts: [],
  },
  SC: {
    statuteHosts: ['www.scstatehouse.gov'],
    levels: ['state', 'county', 'local'],
    fixture: scJson as FinanceCalendarFixture,
    calendarHosts: ['ethics.sc.gov'],
  },
  SD: {
    statuteHosts: ['sdlegislature.gov'],
    levels: ['state'],
    fixture: sdJson as FinanceCalendarFixture,
    calendarHosts: ['sdsos.gov'],
  },
  UT: {
    statuteHosts: ['le.utah.gov'],
    levels: ['state'],
    fixture: utJson as FinanceCalendarFixture,
    calendarHosts: ['disclosures.utah.gov'],
  },
  VT: {
    statuteHosts: ['legislature.vermont.gov'],
    levels: ['state'],
    fixture: vtJson as FinanceCalendarFixture,
    calendarHosts: ['outside.vermont.gov'],
  },
  WV: {
    statuteHosts: ['code.wvlegislature.gov'],
    levels: ['state', 'county', 'local'],
    fixture: wvJson as FinanceCalendarFixture,
    calendarHosts: ['sos.wv.gov'],
  },
  WI: {
    statuteHosts: ['docs.legis.wisconsin.gov'],
    levels: ['state', 'county', 'local'],
    fixture: wiJson as FinanceCalendarFixture,
    calendarHosts: ['ethics.wi.gov'],
  },
  WY: {
    statuteHosts: ['wyoleg.gov'],
    levels: ['state', 'county', 'local'],
    fixture: wyJson as FinanceCalendarFixture,
    calendarHosts: ['sos.wyo.gov'],
  },
};

/** The modules left `null`, each with why (recorded for OI-local-fetches). */
const NULL_STATES: Readonly<Record<string, { reason: string; fixture: FinanceCalendarFixture }>> = {
  NY: {
    reason: 'Election Law § 14-108 leaves the dates to a regulation not read; the Board refused',
    fixture: nyJson as FinanceCalendarFixture,
  },
  TN: {
    reason: 'the statute is on LexisNexis, not read; the Registry refused',
    fixture: tnJson as FinanceCalendarFixture,
  },
};

const REFUSED_CALENDARS = ['NY', 'OH', 'RI', 'TN'];

function rulesOf(state: string): readonly FinanceReportRule[] {
  const rules = financeRulesFor(state);
  if (rules === null) {
    throw new Error(`${state} has no finance module`);
  }
  return rules;
}

function isIsoDate(d: string): boolean {
  try {
    toDayNumber(d);
    return true;
  } catch {
    return false;
  }
}

function host(url: string): string {
  return new URL(url).hostname;
}

function expectGrounded(citation: Citation, hosts: readonly string[]): void {
  expect(citation.citation.trim().length).toBeGreaterThan(5);
  expect(citation.sourceUrl.startsWith('https://')).toBe(true);
  expect(hosts).toContain(host(citation.sourceUrl));
  expect(citation.quote.trim().length).toBeGreaterThan(15);
  expect(isIsoDate(citation.validFrom)).toBe(true);
  if (citation.validTo !== null) {
    expect(isIsoDate(citation.validTo)).toBe(true);
    expect(citation.validTo >= citation.validFrom).toBe(true);
  }
}

/** The earliest election date or due date the fixture compares. */
function earliestCompared(fixture: FinanceCalendarFixture): string | null {
  const dates = fixture.reports.map((r) => r.election?.date ?? r.dueOn).sort();
  return dates[0] ?? null;
}

describe('group C finance modules', () => {
  it('covers sixteen jurisdictions, two of them null with a recorded reason', () => {
    expect([...Object.keys(READ), ...Object.keys(NULL_STATES)].sort()).toEqual(
      [
        'NM',
        'NY',
        'ND',
        'OH',
        'OK',
        'OR',
        'PA',
        'RI',
        'SC',
        'SD',
        'TN',
        'UT',
        'VT',
        'WV',
        'WI',
        'WY',
      ].sort(),
    );
    for (const [state, { reason, fixture }] of Object.entries(NULL_STATES)) {
      expect(financeRulesFor(state)).toBeNull();
      expect(reason.length).toBeGreaterThan(0);
      expect(fixture.calendar).toBe('refused');
      expect(fixture.reports).toEqual([]);
      expect(
        financeReportsFor(
          financeRulesFor(state),
          [{ date: '2026-11-03', kind: 'general' }],
          [2026],
        ),
      ).toEqual([]);
    }
  });

  it('Oregon sets no dated report: its module is read and empty', () => {
    expect(financeRulesFor('OR')).toEqual([]);
    expect(
      financeReportsFor(rulesOf('OR'), [{ date: '2026-05-19', kind: 'primary' }], [2026]),
    ).toEqual([]);
  });

  for (const [state, expected] of Object.entries(READ)) {
    describe(state, () => {
      const rules = rulesOf(state);

      it('every rule has a well-formed unique id, a name and a grounded citation', () => {
        const ids = rules.map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const rule of rules) {
          expect(rule.id).toMatch(FINANCE_RULE_ID);
          expect(rule.id.startsWith(`${state.toLowerCase()}_`)).toBe(true);
          expect(rule.name.trim().length).toBeGreaterThan(0);
          expectGrounded(rule.citation, expected.statuteHosts);
          if (rule.waivedBy !== undefined) {
            expectGrounded(rule.waivedBy.citation, expected.statuteHosts);
            for (const id of rule.waivedBy.ruleIds) {
              expect(ids).toContain(id);
            }
          }
          if (rule.filedWith === 'state_agency') {
            expect(rule.agencyName).not.toBeNull();
          }
          expect(rule.filedWith).not.toBe('fec');
          if (rule.anchor === 'calendar') {
            expect(rule.electionKinds).toEqual([]);
            expect(rule.calendar.month).toBeGreaterThanOrEqual(1);
            expect(rule.calendar.month).toBeLessThanOrEqual(12);
          } else {
            expect(rule.electionKinds.length).toBeGreaterThan(0);
          }
        }
      });

      it('has rules for exactly the levels its statute covers', () => {
        const levels = new Set(rules.flatMap((r) => r.appliesTo.levels));
        expect([...levels].sort()).toEqual([...expected.levels].sort());
      });

      const fixture = expected.fixture;
      if (fixture === null) {
        return;
      }

      it('records each page it was read from', () => {
        expect(fixture.jurisdiction).toBe(state);
        expect(fixture.cycle).toBe(2026);
        expect(fixture.calendar).toBe(REFUSED_CALENDARS.includes(state) ? 'refused' : 'read');
        for (const source of fixture.sources) {
          expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
          expect(isIsoDate(source.retrievedOn)).toBe(true);
          expect(source.url.startsWith('https://')).toBe(true);
          expect([...expected.statuteHosts, ...expected.calendarHosts]).toContain(host(source.url));
        }
        const sourceIds = new Set(fixture.sources.map((s) => s.id));
        const ruleIds = new Set(rules.map((r) => r.id));
        for (const row of fixture.reports) {
          expect(sourceIds.has(row.source)).toBe(true);
          expect(ruleIds.has(row.rule)).toBe(true);
          expect(isIsoDate(row.dueOn)).toBe(true);
        }
        for (const conflict of fixture.conflicts) {
          expect(ruleIds.has(conflict.rule)).toBe(true);
        }
        if (fixture.calendar === 'refused') {
          expect(fixture.reports).toEqual([]);
        } else {
          expect(fixture.reports.length).toBeGreaterThan(0);
        }
      });

      it('every published date of the cycle is computed by the rules, or listed as a conflict', () => {
        expect(checkFinanceFixture(rules, fixture)).toEqual([]);
      });

      it('the rules are in force for every date the fixture compares', () => {
        const earliest = earliestCompared(fixture);
        if (earliest === null) {
          return;
        }
        const compared = new Set(fixture.reports.map((r) => r.rule));
        for (const rule of rules.filter((r) => compared.has(r.id))) {
          expect(rule.citation.validFrom <= earliest).toBe(true);
        }
      });
    });
  }
});

describe('rules the fixtures do not reach', () => {
  it('South Carolina combines a quarterly report with a pre-election report due within thirty days', () => {
    const state = rulesOf('SC').filter((r) => r.id.endsWith('_state'));
    const reports = financeReportsFor(state, [{ date: '2026-11-03', kind: 'general' }], [2026]);
    expect(reports.map((r) => [r.ruleId, r.dueOn])).toEqual([
      ['sc_quarter_4_state', '2026-01-10'],
      ['sc_quarter_1_state', '2026-04-10'],
      ['sc_quarter_2_state', '2026-07-10'],
      ['sc_pre_election_state', '2026-10-19'],
    ]);
    // No runoff takes a report of its own.
    expect(financeReportsFor(state, [{ date: '2026-06-23', kind: 'primary_runoff' }], [])).toEqual(
      [],
    );
  });

  it('South Carolina legislators file with their chamber’s ethics committee', () => {
    const house = rulesOf('SC').filter((r) => r.appliesTo.officeTypeIds?.includes('state-house'));
    expect(new Set(house.map((r) => r.agencyName))).toEqual(
      new Set(['South Carolina House of Representatives Ethics Committee']),
    );
  });

  it('Ohio moves its annual and semiannual statements back to the last business day', () => {
    const statewide = rulesOf('OH').filter((r) => r.id.endsWith('_statewide'));
    const reports = financeReportsFor(statewide, [], [2027]);
    expect(reports.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['Annual statement', '2027-01-29', '2026-12-31'],
      ['Semiannual statement', '2027-07-30', '2027-06-30'],
    ]);
  });

  it('Ohio dates a primary’s statements from the election', () => {
    const local = rulesOf('OH').filter((r) => r.id.endsWith('_local'));
    const reports = financeReportsFor(local, [{ date: '2026-05-05', kind: 'primary' }], []);
    expect(reports.map((r) => [r.name, r.dueOn, r.periodEnd, r.filedWith])).toEqual([
      ['Pre-election statement', '2026-04-23', '2026-04-15', 'local_filing_officer'],
      ['Postelection statement', '2026-06-12', '2026-06-05', 'local_filing_officer'],
    ]);
  });

  it('Rhode Island files 28 and 7 days before an election and 28 days after it', () => {
    const reports = financeReportsFor(rulesOf('RI'), [{ date: '2026-09-08', kind: 'primary' }], []);
    expect(reports.map((r) => r.dueOn)).toEqual(['2026-08-11', '2026-09-01', '2026-10-06']);
  });

  it('Oklahoma files no July or October quarterly in an election year', () => {
    const names = (year: number) =>
      financeReportsFor(rulesOf('OK'), [], [year]).map((r) => [r.ruleId, r.dueOn]);
    expect(names(2026)).toEqual([
      ['ok_quarter_4', '2026-01-31'],
      ['ok_quarter_1', '2026-04-30'],
    ]);
    expect(names(2027)).toEqual([
      ['ok_post_general', '2027-01-31'],
      ['ok_quarter_1', '2027-04-30'],
      ['ok_quarter_2', '2027-07-31'],
      ['ok_quarter_3', '2027-10-31'],
    ]);
  });

  it('Wisconsin drops a special election’s post-election report when a continuing report falls by its 45th day', () => {
    const state = rulesOf('WI').filter((r) => r.id.endsWith('_state'));
    const post = (date: string) =>
      financeReportsFor(state, [{ date, kind: 'special' }], [2026]).filter(
        (r) => r.ruleId === 'wi_post_special_state',
      );
    // July 15 falls within 45 days of June 9.
    expect(post('2026-06-09')).toEqual([]);
    // Nothing falls from March 4 to April 17.
    expect(post('2026-03-03').map((r) => [r.dueOn, r.periodEnd])).toEqual([
      ['2026-04-17', '2026-03-25'],
    ]);
  });

  it('Wisconsin local candidates file with the commission from December 1, 2027', () => {
    const local = rulesOf('WI').filter((r) => r.appliesTo.levels.includes('local'));
    // With the federal holidays, January 15, 2028 (a Saturday) moves past Martin Luther King Jr. Day.
    const holidays = (year: number) => ({ state: 'WI', year, holidays: federalHolidays(year) });
    const filed = (year: number) =>
      financeReportsFor(local, [], [year], { holidays }).map((r) => [r.dueOn, r.filedWith]);
    expect(filed(2027)).toEqual([
      ['2027-01-15', 'local_filing_officer'],
      ['2027-07-15', 'local_filing_officer'],
    ]);
    expect(filed(2028)).toEqual([
      ['2028-01-18', 'state_agency'],
      ['2028-07-17', 'state_agency'],
      ['2028-10-02', 'state_agency'],
    ]);
  });

  it('West Virginia files county offices with the county clerk and circuit judges with the Secretary of State', () => {
    const wv = rulesOf('WV');
    const forType = (level: Level, type: string) =>
      new Set(
        wv
          .filter(
            (r) =>
              r.appliesTo.levels.includes(level) &&
              (r.appliesTo.officeTypeIds === null || r.appliesTo.officeTypeIds.includes(type)),
          )
          .map((r) => r.filedWith),
      );
    expect(forType('county', 'sheriff')).toEqual(new Set(['local_filing_officer']));
    expect(forType('county', 'trial-judge')).toEqual(new Set(['state_agency']));
    expect(forType('state', 'state-house')).toEqual(new Set(['state_agency']));
  });

  it('Pennsylvania asks the sixth-Tuesday report of statewide candidates only', () => {
    const sixth = rulesOf('PA').filter((r) => r.name.startsWith('6th Tuesday'));
    expect(sixth.map((r) => r.appliesTo.officeTypeIds)).toEqual([
      [
        'governor',
        'statewide-executive-other',
        'attorney-general',
        'state-treasurer',
        'state-appellate-judge',
      ],
    ]);
    const legislative = rulesOf('PA').filter((r) => r.id.endsWith('_legislative'));
    const reports = financeReportsFor(legislative, [{ date: '2026-11-03', kind: 'general' }], []);
    expect(reports.map((r) => [r.name, r.dueOn])).toEqual([
      ['2nd Friday Pre-Election Report', '2026-10-23'],
      ['30 Day Post-Election Report', '2026-12-03'],
    ]);
  });

  it('Utah, Vermont and New Mexico date no report before the text they cite applies', () => {
    expect(financeReportsFor(rulesOf('VT'), [], [2026]).map((r) => r.dueOn)).not.toContain(
      '2026-03-15',
    );
    expect(financeReportsFor(rulesOf('NM'), [{ date: '2026-06-02', kind: 'primary' }], [])).toEqual(
      [],
    );
    expect(financeReportsFor(rulesOf('UT'), [], [2025])).toEqual([]);
  });
});

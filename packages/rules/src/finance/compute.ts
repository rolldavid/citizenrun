// Report due dates from finance rules (PIPE-finance-reports). Pure: no clock, no I/O.
import { addDays, roll, toDayNumber } from '../dates.ts';
import type { HolidayCalendar } from '../dates.ts';
import type { IsoDate } from '../types.ts';
import type {
  CalendarFinanceRule,
  ElectionFinanceRule,
  FinanceCalendarFixture,
  FinanceComputeOptions,
  FinanceElection,
  FinanceReportDue,
  FinanceReportRule,
} from './types.ts';

export const FINANCE_RULE_ID = /^[a-z][a-z0-9_]{2,40}$/;

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function weekendsOnly(year: number): HolidayCalendar {
  return { state: '', year, holidays: [] };
}

/** In force for `on`: the citation's validity, both ends inclusive (D-330). */
function inForce(rule: FinanceReportRule, on: IsoDate): boolean {
  const { validFrom, validTo } = rule.citation;
  return validFrom <= on && (validTo === null || on <= validTo);
}

/** The last day of the calendar quarter before the one `d` falls in. */
function previousQuarterEnd(d: IsoDate): IsoDate {
  const month = Number(d.slice(5, 7));
  const quarterStartMonth = 3 * Math.floor((month - 1) / 3) + 1;
  return addDays(`${pad(yearOf(d), 4)}-${pad(quarterStartMonth, 2)}-01`, -1);
}

function yearMatches(year: number, years: 'every' | 'even' | 'odd'): boolean {
  return years === 'every' || (years === 'even') === (year % 2 === 0);
}

function rolled(
  unrolled: IsoDate,
  rule: FinanceReportRule,
  holidays: (year: number) => HolidayCalendar,
): IsoDate {
  return roll(unrolled, rule.weekend, holidays(yearOf(unrolled)));
}

function due(
  rule: FinanceReportRule,
  election: FinanceElection | null,
  dueOn: IsoDate,
  periodEnd: IsoDate | null,
): FinanceReportDue {
  return {
    ruleId: rule.id,
    name: rule.name,
    appliesTo: rule.appliesTo,
    election,
    dueOn,
    periodStart: null,
    periodEnd,
    filedWith: rule.filedWith,
    agencyName: rule.agencyName,
    citation: rule.citation,
  };
}

function electionReports(
  rule: ElectionFinanceRule,
  elections: readonly FinanceElection[],
  holidays: (year: number) => HolidayCalendar,
): FinanceReportDue[] {
  const offset = rule.dueOffsetDays;
  if (offset === null) {
    return [];
  }
  return elections
    .filter(
      (election) => rule.electionKinds.includes(election.kind) && inForce(rule, election.date),
    )
    .map((election) => {
      const periodEnd =
        rule.periodEndOffsetDays === null ? null : addDays(election.date, rule.periodEndOffsetDays);
      return due(
        rule,
        { date: election.date, kind: election.kind },
        rolled(addDays(election.date, offset), rule, holidays),
        periodEnd,
      );
    });
}

function calendarReports(
  rule: CalendarFinanceRule,
  years: readonly number[],
  holidays: (year: number) => HolidayCalendar,
): FinanceReportDue[] {
  const { month, day } = rule.calendar;
  return [...new Set(years)]
    .filter((year) => yearMatches(year, rule.calendar.years))
    .map((year) => `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`)
    .filter((unrolled) => {
      toDayNumber(unrolled);
      return inForce(rule, unrolled);
    })
    .map((unrolled) => {
      const periodEnd =
        rule.periodEndOffsetDays === null
          ? previousQuarterEnd(unrolled)
          : addDays(unrolled, rule.periodEndOffsetDays);
      return due(rule, null, rolled(unrolled, rule, holidays), periodEnd);
    });
}

function waived(
  report: FinanceReportDue,
  rule: FinanceReportRule,
  all: readonly FinanceReportDue[],
): boolean {
  const waiver = rule.waivedBy;
  if (waiver === undefined || report.periodEnd === null) {
    return false;
  }
  const from = addDays(report.periodEnd, waiver.fromDayAfterPeriodEnd);
  const to = addDays(report.periodEnd, waiver.toDayAfterPeriodEnd);
  return all.some(
    (other) =>
      other !== report &&
      waiver.ruleIds.includes(other.ruleId) &&
      from <= other.dueOn &&
      other.dueOn <= to,
  );
}

function compareDue(a: FinanceReportDue, b: FinanceReportDue): number {
  const keys = (r: FinanceReportDue) => [
    r.dueOn,
    r.name,
    r.ruleId,
    r.election?.date ?? '',
    r.election?.kind ?? '',
  ];
  const ka = keys(a);
  const kb = keys(b);
  for (let i = 0; i < ka.length; i += 1) {
    const x = ka[i] ?? '';
    const y = kb[i] ?? '';
    if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Every report due under `rules`: for an election rule, one per election of a listed kind (its
 * offset from the election date, then the weekend rule); for a calendar rule, one per year of
 * `years` the rule's parity matches. A `null` module (its statute not read) gives nothing. A
 * report a waiver names is dropped when the waiving report falls in its window. Ordered by due
 * date, then name.
 */
export function financeReportsFor(
  rules: readonly FinanceReportRule[] | null,
  elections: readonly FinanceElection[],
  years: readonly number[],
  options: FinanceComputeOptions = {},
): FinanceReportDue[] {
  if (rules === null) {
    return [];
  }
  const holidays = options.holidays ?? weekendsOnly;
  const computed: { report: FinanceReportDue; rule: FinanceReportRule }[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    const reports =
      rule.anchor === 'election'
        ? electionReports(rule, elections, holidays)
        : calendarReports(rule, years, holidays);
    for (const report of reports) {
      const key = [rule.id, report.election?.date, report.election?.kind, report.dueOn].join('|');
      if (!seen.has(key)) {
        seen.add(key);
        computed.push({ report, rule });
      }
    }
  }
  const all = computed.map((entry) => entry.report);
  return computed
    .filter(({ report, rule }) => !waived(report, rule, all))
    .map((entry) => entry.report)
    .sort(compareDue);
}

export type FinanceFixtureMismatch = {
  readonly label: string;
  readonly rule: string;
  readonly published: { readonly dueOn: IsoDate; readonly periodEnd: IsoDate | null };
  readonly computed: { readonly dueOn: IsoDate; readonly periodEnd: IsoDate | null } | null;
};

/**
 * Each published report of the fixture against the rules' computation of it (R2): the rows whose
 * due date or period end differs and that the fixture does not list as a conflict. An election
 * row is computed from its election alone, a calendar row from the year of its due date.
 */
export function checkFinanceFixture(
  rules: readonly FinanceReportRule[] | null,
  fixture: FinanceCalendarFixture,
  options: FinanceComputeOptions = {},
): FinanceFixtureMismatch[] {
  const mismatches: FinanceFixtureMismatch[] = [];
  for (const row of fixture.reports) {
    const reports =
      row.election === null
        ? financeReportsFor(rules, [], [yearOf(row.dueOn)], options)
        : financeReportsFor(rules, [row.election], [], options);
    const found =
      reports.find(
        (r) =>
          r.ruleId === row.rule &&
          (row.election === null ? r.election === null : r.election?.date === row.election.date),
      ) ?? null;
    const computed = found === null ? null : { dueOn: found.dueOn, periodEnd: found.periodEnd };
    const agrees =
      computed !== null && computed.dueOn === row.dueOn && computed.periodEnd === row.periodEnd;
    const declared = fixture.conflicts.some(
      (c) => c.rule === row.rule && c.label === row.label && c.published === row.dueOn,
    );
    if (!agrees && !declared) {
      mismatches.push({
        label: row.label,
        rule: row.rule,
        published: { dueOn: row.dueOn, periodEnd: row.periodEnd },
        computed,
      });
    }
  }
  return mismatches;
}

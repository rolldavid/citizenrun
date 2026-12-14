// Campaign-finance report rules (PIPE-finance-reports): what a candidate files after filing for
// office, and when. Every rule carries the statute it implements (D-330); R2 keeps the agency's
// published calendar beside it as the second source.
import type { HolidayCalendar } from '../dates.ts';
import type { Citation, ElectionKind, IsoDate } from '../types.ts';

export type Level = 'federal' | 'state' | 'county' | 'local';
export type FiledWith = 'fec' | 'state_agency' | 'local_filing_officer';
export type WeekendRule = 'next_business_day' | 'previous_business_day' | 'none';

/** The offices a rule covers: every office of the levels, or only the listed office types. */
export type FinanceAppliesTo = {
  readonly levels: readonly Level[];
  readonly officeTypeIds: readonly string[] | null; // null: every office of the levels
};

/** A fixed day of the year; `years` picks the years of the due date the report falls in. */
export type FinanceCalendarDay = {
  readonly month: number; // 1..12
  readonly day: number; // 1..31
  readonly years: 'every' | 'even' | 'odd';
};

/**
 * A report the statute waives when another report falls due close to it: dropped when a report
 * of one of `ruleIds`, computed from the same input, is due from `fromDayAfterPeriodEnd` to
 * `toDayAfterPeriodEnd` days (both inclusive) after this report's period end.
 */
export type FinanceWaiver = {
  readonly ruleIds: readonly string[];
  readonly fromDayAfterPeriodEnd: number;
  readonly toDayAfterPeriodEnd: number;
  readonly citation: Citation;
};

type FinanceRuleBase = {
  readonly id: string; // ^[a-z][a-z0-9_]{2,40}$
  readonly name: string; // the report's name as the agency writes it
  readonly appliesTo: FinanceAppliesTo;
  readonly weekend: WeekendRule;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
  /** The statute; `validFrom` and `validTo` bound the election date (or the due date of a calendar report). */
  readonly citation: Citation;
  readonly waivedBy?: FinanceWaiver;
};

/**
 * A report dated from an election the candidate takes part in. `dueOffsetDays` counts from the
 * election date (negative before); null names an obligation with no due date of its own (the
 * 48-hour notices), which gives no report row.
 */
export type ElectionFinanceRule = FinanceRuleBase & {
  readonly anchor: 'election';
  readonly electionKinds: readonly ElectionKind[];
  readonly dueOffsetDays: number | null;
  readonly periodEndOffsetDays: number | null; // from the election date; null: not stated
  readonly calendar: null;
};

/**
 * A report due on a fixed day of the year. `periodEndOffsetDays` counts from the due date before
 * the weekend rule; null means the period ends with the calendar quarter before the due date.
 */
export type CalendarFinanceRule = FinanceRuleBase & {
  readonly anchor: 'calendar';
  readonly electionKinds: readonly [];
  readonly dueOffsetDays: null;
  readonly periodEndOffsetDays: number | null;
  readonly calendar: FinanceCalendarDay;
};

export type FinanceReportRule = ElectionFinanceRule | CalendarFinanceRule;

/** An election a report can be dated from. */
export type FinanceElection = {
  readonly date: IsoDate;
  readonly kind: ElectionKind;
};

/** One report due, computed from a rule (and, for an election rule, one election). */
export type FinanceReportDue = {
  readonly ruleId: string;
  readonly name: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly election: FinanceElection | null; // null: a calendar report
  readonly dueOn: IsoDate;
  readonly periodStart: IsoDate | null; // a period starts the day after the last report filed: not known from the rule
  readonly periodEnd: IsoDate | null;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
  readonly citation: Citation;
};

export type FinanceComputeOptions = {
  /** The holidays a business-day weekend rule skips; weekends only when absent. */
  readonly holidays?: (year: number) => HolidayCalendar;
};

/**
 * An agency's published calendar for one cycle, saved as `__fixtures__/<st>-<cycle>.json`
 * (PIPE-finance-reports). The page is not committed: each source keeps its URL, the date it was
 * read and the SHA-256 of the body as read.
 */
export type FinanceCalendarFixture = {
  readonly jurisdiction: string; // 'US' or a postal code
  readonly cycle: number;
  readonly calendar: 'read' | 'refused';
  readonly sources: readonly {
    readonly id: string;
    readonly title: string;
    readonly url: string;
    readonly retrievedOn: IsoDate;
    readonly sha256: string;
  }[];
  readonly reports: readonly FinanceFixtureReport[];
  /** Published dates of an event the rules do not model, recorded and never compared. */
  readonly notModeled: readonly {
    readonly label: string;
    readonly date: IsoDate;
    readonly dueOn: IsoDate;
    readonly periodEnd: IsoDate | null;
    readonly reason: string;
  }[];
  /** A published date the rule does not give (R2): kept, and the row's `calendar_agrees` is false. */
  readonly conflicts: readonly FinanceFixtureConflict[];
};

export type FinanceFixtureReport = {
  readonly source: string; // a `sources` id
  readonly label: string; // the calendar's own words for the row
  readonly state: string | null;
  readonly rule: string;
  readonly election: FinanceElection | null;
  readonly dueOn: IsoDate;
  readonly periodEnd: IsoDate | null;
  /** Published dates the rules do not compute (a mailing deadline, a 48-hour window): recorded only. */
  readonly recorded: Readonly<Record<string, IsoDate | readonly IsoDate[]>>;
};

export type FinanceFixtureConflict = {
  readonly rule: string;
  readonly label: string;
  readonly computed: IsoDate | null; // null: the rule gives no report for the row
  readonly published: IsoDate;
};

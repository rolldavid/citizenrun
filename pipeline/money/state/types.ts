// The state funding adapter contract and the per-state profile the run reads (PIPE-money-state).
// Types only: the run itself tests no state code (INV-76); every per-state difference is data of
// the state's own adapter entry.
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import type { NoReportReason } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../../lib/data-files.ts';
import type { RunContext, StageResult, StateCode } from '../../lib/runner.ts';
import type { CategoryResult, ContributorHash, ContributorText } from '../categories/classify.ts';
import type { StateGiftFigures, StateGiftFiguresOptions } from './rows-individuals.ts';

/** One contribution row as the adapter yields it. */
export type StateContributionRow = {
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  /** The state's own code, as filed. */
  readonly contributorClass: string;
  /** Only when the class is not an individual's; never a person's name. */
  readonly organisationName: string | null;
  /** The contributor classifier's code (PIPE-money-categories); null when it gives none. */
  readonly industryKey: string | null;
  /** Individual and self sums only: distinct contributors in the sum, capped at SMALL_GROUP_MIN; null on organisation rows. */
  readonly contributorsCapped: number | null;
};

/**
 * The contributor classifier as an adapter calls it inside its reading function (D-946): a
 * synchronous lookup per receipt, and the keyed hash of a contributor's name and ZIP code. The run
 * opens one pass per state and hands it to the adapter it creates.
 */
export type StateClassifier = {
  classify(
    text: ContributorText,
    contributor: ContributorHash | null,
    cents?: number,
  ): CategoryResult;
  hash(name: string, zip: string | null): ContributorHash;
};

/** Individuals' cents by how the classifier decided their category. */
export type CategoryCents = {
  readonly rule: number;
  readonly model: number;
  readonly none: number;
};

/** A filer as the adapter lists it; `electionYear` is null when the source gives none. */
export type StateFiler = {
  readonly filerId: string;
  readonly officeText: string | null;
  readonly district: string | null;
  readonly candidateName: string;
  readonly electionYear: number | null;
  /** The jurisdiction the filer's office belongs to, as filed; absent or null when not filed. */
  readonly jurisdictionText?: string | null;
  /** Optional source register person identifier when the filing source provides one. */
  readonly registerId?: string | null;
  /** Optional filer role when the register separates candidate records from committees. */
  readonly filerKind?: 'candidate' | 'committee';
  /** Optional filer status as filed by the agency (e.g. `ACTIVE`, `TERMINATED`). */
  readonly filerStatus?: string | null;
  /**
   * Candidate full name propagated from a unique matching candidate record when a committee record
   * names no office or district of its own; preserves `candidateName` as the committee's name.
   */
  readonly linkedCandidateName?: string | null;
};

/** A spending row; `date` (YYYY-MM-DD) is null when the source gives none. */
export type StateSpendingRow = {
  readonly filerId: string;
  readonly sponsor: string;
  readonly position: 'support' | 'oppose';
  readonly amountCents: number;
  readonly reportId: string;
  readonly date: string | null;
};

export type StateWindowRule = 'latest_campaign' | 'two_year_dated' | 'election_cycle_by_chamber';

export type Chamber = 'house' | 'senate';

/**
 * The seat group a window reads: a chamber of the legislature, the state's statewide offices, or
 * the local offices a scope covers.
 */
export type SeatGroup = 'house' | 'senate' | 'statewide' | 'local';

export type StateWindow = {
  readonly rule: StateWindowRule;
  /** The election year that ends the window (F7). */
  readonly cycle: number;
  /** YYYY-MM-DD, inclusive. */
  readonly from: string;
  /** YYYY-MM-DD, inclusive. */
  readonly to: string;
  /** Set for election_cycle_by_chamber only; null for a statewide window. */
  readonly chamber: Chamber | null;
  /**
   * Set for election_cycle_by_chamber only, whose windows are made per cycle and seat group;
   * under the other rules a window holds every seat group of its cycle and has none.
   */
  readonly seatGroup?: SeatGroup;
  /** The filers whose rows the run wants: ascending, distinct, never empty. */
  readonly filerIds: readonly string[];
};

/**
 * `<st>-<agency>`, or for a local scope's entry `<st>-<agency>` or `<st>-<agency>-<local>`: the
 * state's code in lower case, then the agency's short name. One adapter per scope.
 */
export type StateAdapterId = string;
/** The form of every registry entry's id; its first two letters are its state in lower case. */
export const STATE_ADAPTER_ID_PATTERN = /^[a-z]{2}-[a-z0-9]+(-[a-z0-9]+)*$/;

/** One report's own summary of what it received (the second source, D-944). */
export type StateSummaryRow = {
  readonly filerId: string;
  readonly reportId: string;
  /** YYYY-MM-DD, the report's covered period. */
  readonly periodFrom: string;
  readonly periodTo: string;
  /** The summary's total of contributions received in the period, as filed. */
  readonly contributionsCents: number;
  /** The summary's own line for contributions not itemised, when it states one. */
  readonly unitemisedCents: number | null;
};

/**
 * One itemised expenditure of a campaign filer (PIPE-money-state step 4b). `purposeText` is read
 * only by the run's purpose lookup and dropped; `payeeName` and `payeeEntityCode` go to the payee
 * test, and a name is kept only for an organisation; `payeeZip` is used only for the in-memory
 * count of distinct individuals.
 */
export type StateExpenditureRow = {
  readonly filerId: string;
  readonly reportId: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  readonly amountCents: number;
  /** The state's own expenditure code, as filed. */
  readonly purposeCode: string | null;
  readonly purposeText: string | null;
  readonly payeeName: string | null;
  /** The state's own payee entity code, as filed. */
  readonly payeeEntityCode: string | null;
  readonly payeeZip: string | null;
};

/** One report's own figure for its expenditures (the spending lines' second source, D-944). */
export type StateExpenditureTotal = {
  readonly filerId: string;
  readonly reportId: string;
  /** YYYY-MM-DD, the end of the report's covered period. */
  readonly periodTo: string;
  readonly totalCents: number;
};

/**
 * One filed campaign finance report's four summary figures (opening cash, raised, spent, closing
 * cash) with its covered period, report date, amendment pointers, and explicit disclosure of
 * whether loans and carry-forward balances stand inside `raisedCents` (DN-230, DN-232).
 */
export type StateFiledReport = {
  readonly filerId: string;
  readonly reportId: string;
  /** Earlier report id superseded by this amended report, when known. */
  readonly amendsReportId?: string | null;
  /** Later report id that supersedes this report, when the source marks it directly. */
  readonly amendedByReportId?: string | null;
  /** True when the filing itself is marked as an amendment. */
  readonly isAmendment?: boolean;
  readonly reportName?: string | null;
  /** YYYY-MM-DD, inclusive start of the report's covered period. */
  readonly periodFrom: string;
  /** YYYY-MM-DD, inclusive end of the report's covered period. */
  readonly periodTo: string;
  /** YYYY-MM-DD, date filed (or period end when the register publishes no filing date). */
  readonly reportDate: string;
  /** Opening cash balance in cents; null when the state form publishes no beginning balance. */
  readonly openingCashCents: number | null;
  /** Total raised / receipts for the report period in cents. */
  readonly raisedCents: number;
  /** Total spent / expenditures for the report period in cents. */
  readonly spentCents: number;
  /** Closing cash balance as of `periodTo` in cents; null when the form publishes no cash balance. */
  readonly closingCashCents: number | null;
  /** Optional ending debts/liabilities as of `periodTo` in cents. */
  readonly debtsCents?: number | null;
  /** True if loans received are included inside `raisedCents`, false if excluded, null if unknown. */
  readonly loansIncludedInRaised: boolean | null;
  /** True if money carried forward is included inside `raisedCents`, false if separate, null if unknown. */
  readonly carryForwardIncludedInRaised: boolean | null;
  readonly sourceUrl?: string | null;
  /** True for balances-only short forms (e.g. Tennessee short form with opening/closing only). */
  readonly isShortForm?: boolean;
};

/** A filed report held (quarantined) instead of published to candidate/office pages. */
export type HeldFiledReport = {
  readonly report: StateFiledReport;
  readonly reason:
    'imbalanced_four_figures' | 'invalid_period' | 'invalid_amounts' | 'negative_spent';
  readonly expectedClosingCents: number | null;
  readonly actualClosingCents: number | null;
  readonly diffCents: number | null;
};

/**
 * Aggregated balanced cycle figures for a person across a window's quarters/periods:
 * raised and spent are summed across quarters; opening cash comes from the earliest period and
 * closing cash from the latest period (cash is NEVER summed across quarters).
 */
export type PersonCycleFigures = {
  readonly openingCashCents: number | null;
  readonly raisedCents: number | null;
  readonly spentCents: number | null;
  readonly closingCashCents: number | null;
  readonly debtsCents: number | null;
  readonly coveredFrom: string | null;
  readonly periodTo: string | null;
  readonly reportDate: string | null;
  readonly loansIncludedInRaised: boolean | null;
  readonly carryForwardIncludedInRaised: boolean | null;
  readonly reportIds: readonly string[];
  readonly heldCount: number;
};

/** Which state register produced a per-person no-report mark. */
export type StateNoReportMarkKind =
  | 'ky_kref_exemption'
  | 'mt_copp_under_500'
  | 'wa_pdc_mini_reporting'
  | 'nc_sbe_threshold_cert'
  | 'fl_dos_waiver'
  | 'nj_elec_under_limit';

/**
 * Candidate-specific official mark printed by a state register explaining why no campaign finance
 * report exists for that person, with source URL and date (DN-231). Takes precedence over generic
 * statutory-law sentences because it applies to the specific individual.
 */
export type StateNoReportRegisterMark = {
  readonly state: StateCode;
  readonly kind: StateNoReportMarkKind;
  readonly filerId: string | null;
  readonly candidateName: string;
  readonly officeText: string | null;
  readonly district: string | null;
  readonly cycle: number;
  readonly reason: NoReportReason;
  readonly thresholdCents: number | null;
  readonly sourceUrl: string;
  /** YYYY-MM-DD date recorded or observed in the official register. */
  readonly markDate: string;
  /** Printed status label from the register (e.g. "Exempt", "Will spend less than $500", "Mini Reporting", "Certificate of Threshold", "W"). */
  readonly printedMark: string;
  readonly precedence: 'person_register';
  /** Optional total raised/spent cents reported on the same register row (used to hold contradictory KY exemptions > $5,000). */
  readonly reportedAmountCents?: number | null;
};

/** A per-person register mark held (quarantined) instead of emitted as `no_report`. */
export type HeldNoReportMark = {
  readonly mark: StateNoReportRegisterMark;
  readonly reason: 'ky_exempt_over_threshold' | 'invalid_mark_date' | 'invalid_source_url';
  readonly detail: string;
};

export interface StateMoneyAdapter {
  readonly id: StateAdapterId;
  readonly state: StateCode;
  filers(ctx: RunContext): AsyncIterable<StateFiler>;
  /** Optional hint of every window this run will request, so single-archive adapters can batch them into one stream. */
  planWindows?(windows: readonly StateWindow[]): void;
  contributions(ctx: RunContext, window: StateWindow): AsyncIterable<StateContributionRow>;
  spending?(ctx: RunContext, window: StateWindow): AsyncIterable<StateSpendingRow>;
  /** The report summaries of the window's filers, each report's latest amendment only (D-944). */
  summaries?(ctx: RunContext, window: StateWindow): AsyncIterable<StateSummaryRow>;
  /** The itemised expenditures of the window's filers (PIPE-money-state step 4b). */
  expenditures?(ctx: RunContext, window: StateWindow): AsyncIterable<StateExpenditureRow>;
  /** The reports' own expenditure totals of the window's filers, each report's latest amendment last. */
  expenditureTotals?(ctx: RunContext, window: StateWindow): AsyncIterable<StateExpenditureTotal>;
  /** Filed reports with opening cash, raised, spent, and closing cash for DN-230 / DN-232. */
  filedReports?(ctx: RunContext, window: StateWindow): AsyncIterable<StateFiledReport>;
  /** Per-person no-report register marks (exemption, threshold affidavit, mini reporting, waiver) for DN-231. */
  noReportMarks?(ctx: RunContext): AsyncIterable<StateNoReportRegisterMark>;
  /** Optional per-window gift figures and small-donor totals across linked filers. */
  giftFiguresFor?(filerIds: readonly string[], opts?: StateGiftFiguresOptions): StateGiftFigures;
}

/**
 * `unclassified`: every row of a source that files no contributor class. Such rows count in the
 * total only and are never named; a person cycle holding any stores no shares (D-414 rule 1).
 */
export type ContributorCategory =
  'organisation' | 'party_caucus' | 'individual' | 'self' | 'unclassified';

export type JoinTier =
  | 'chamber_district_family'
  | 'chamber_full_name'
  | 'full_name'
  | 'name_office_district_unique'
  | 'office_full_name'
  | 'jurisdiction_office_full_name';

export type DuplicateRule =
  'none' | 'info_only_flag' | 'superseded_original' | 'exact_repeat_other_report';

export type AdapterReport = {
  /** Per dataset id: edition, download date, source URL. */
  readonly datasets: StageResult['datasets'];
  readonly rowsRead: number;
  readonly requests: number;
  readonly duplicatesRemoved: number;
  readonly rowsDropped: readonly { readonly reason: string; readonly count: number }[];
  /** The individual rows yielded so far, their cents by the classifier's method (category_split). */
  readonly categoryCents: CategoryCents;
};

/** The per-state facts the run reads, as data and pure functions. */
export type StateAdapterProfile = {
  /** Every contributorClass the source files; any other code fails the run. */
  readonly classes: Readonly<Record<string, ContributorCategory>>;
  /** The join tiers, tried in this order. */
  readonly tiers: readonly JoinTier[];
  /** The chamber an office text names; null for any other office. */
  chamberOf(officeText: string | null): Chamber | null;
  /** election_cycle_by_chamber only. */
  readonly termYears: Readonly<Record<Chamber, number>> | null;
  /**
   * The office_type_id a filer's office text names, among STATE_SCOPE_STATEWIDE_TYPES; null for
   * any other office. An adapter without it lists no statewide filer.
   */
  statewideOfficeOf?(officeText: string | null): string | null;
  /**
   * Optional specific office key (for example `lieutenant-governor` vs `auditor`, `controller` vs
   * `treasurer`, `land-commissioner` vs `railroad-commissioner`) that disambiguates statewide
   * offices sharing one broad `office_type_id` in `office_full_name` matching.
   */
  statewideOfficeKeyOf?(officeText: string | null): string | null;
  /** election_cycle_by_chamber only: the statewide offices' term, in years. */
  readonly statewideTermYears?: number | null;
  /**
   * The local office a filer's office and jurisdiction texts name: its office_type_id, the
   * jurisdiction's name as the run resolves it, and the district or position the office text
   * names (null when it names none); null for any other office. An adapter without it lists no
   * local filer.
   */
  localOfficeOf?(
    officeText: string | null,
    jurisdictionText: string | null,
  ): {
    readonly officeTypeId: string;
    readonly jurisdictionName: string;
    readonly district: string | null;
  } | null;
  /** True when the source covers statewide filers only, so legislators are never proposed or matched. */
  readonly statewideOnly?: boolean;
  /** Applied inside the adapter before a row is yielded. */
  readonly duplicateRule: DuplicateRule;
  /** Null: the row links to the scope's state_site_url (D-583). */
  reportUrl(reportId: string, filerId: string): string | null;
  /** L-name-parse's format for candidateName. */
  readonly nameFormat: 'first_last' | 'last_first';
  /** Upper-case tokens of the state's name and its usual abbreviations, for the draft key. */
  readonly stateNameTokens: readonly string[];
  /** The data/sources.yaml ids the adapter reads. */
  readonly datasets: readonly string[];
  /** The state's own expenditure codes and their purposes, by code only; any other code has none. */
  readonly purposeClasses?: Readonly<Record<string, SpendingPurpose>>;
  /** The state's own payee entity codes; absent, payees are unclassified and individual totals are null. */
  readonly payeeEntityClasses?: Readonly<Record<string, 'organisation' | 'individual'>>;
};

export type StateAdapterEntry = {
  readonly id: StateMoneyAdapter['id'];
  readonly state: StateCode;
  /**
   * The entry's money scope: its state's code, or `<ST>-<LOCAL>` for a city's or county's own
   * system. Absent on a state adapter's entry, whose scope is its state.
   */
  readonly scope?: string;
  readonly profile: StateAdapterProfile;
  /** One fresh adapter per run, classifying through the run's classifier pass. */
  create(classifier: StateClassifier): StateMoneyAdapter & { report(): AdapterReport };
};

type LoadedStateScope = Exclude<FundingFiles['scopes'][number], { scope: 'federal' }>;

/**
 * A state or local entry of `data/funding/scopes.yaml` (DATA-funding-scopes). The loader gives
 * `statewide` on every entry (false when the file leaves it out); an entry built without it covers
 * the legislature only, and one with `local` the local offices of the jurisdictions it lists too.
 */
export type StateScopeEntry = Omit<LoadedStateScope, 'statewide'> & {
  readonly statewide?: boolean;
};

/** An entry of `data/funding/links.yaml` (DATA-funding-links). */
export type LinksFileEntry = FundingFiles['links'][number];

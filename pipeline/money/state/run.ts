// The state funding run (PIPE-money-state): stage `s07-money-state`, one state or local scope per
// run, written under the scope's own folder; a local scope `<ST>-<LOCAL>` reads its state's inputs.
// It refuses a state without a registered adapter, a scopes.yaml entry or a reviewed donor table
// before it reads the bucket or makes a request (PC12B-32), then joins, windows, reads the
// adapter through one pass of the contributor classifier (D-946), reads the reports' own summaries
// where the adapter has them (D-944), builds the six state tables with each person cycle's totals
// check, the person windows' category breakdowns and the scope's category split, the link and
// agreement queues and a run report, and writes them through the runner. Where the adapter reads
// expenditures it also writes the linked filers' spending lines and organisation payees by purpose
// (step 4b). Logs carry counts, state codes, stage ids, filer ids and person keys only.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityTopicLinkSchema,
  BFinanceFilerLinkSchema,
  BLabelChangeSchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
} from '@citizenrun/shared/kinds';
import type { BMoneyCategoryBreakdown } from '@citizenrun/shared/kinds';
import { hostAllowed } from '@citizenrun/shared/record';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot as defaultRepoRoot } from '../../lib/paths.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
  runStage,
} from '../../lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../../lib/runner.ts';
import { openClassifier } from '../categories/classify.ts';
import {
  committeeCentsOf,
  schemeIndex,
  stateBreakdownRows,
  stateCategorySplit,
  stateCells,
} from '../categories/state.ts';
import type { CycleMethodCents } from '../categories/state.ts';
import { writeStageRows } from '../inputs.ts';
import type { BEntityTopicLink } from '../topics.ts';
import {
  STATE_ADAPTERS,
  STATE_FILED_REPORT_READERS,
  STATE_NO_REPORT_MARK_READERS,
  STATE_PUBLISHED_GIFT_READERS,
  adapterScope,
  stateAdapterFor,
} from './adapters.ts';
import type { PrOceParseResult } from '../../sources/states/pr-oce.ts';
import { nmStatewideOfficeOf } from '../../sources/finance/nm-summary.ts';
import { loadNicknamePairs, loadScopePersons, loadStateDonorTable } from './inputs.ts';
import type { StateDonorTable, StatePerson } from './inputs.ts';
import {
  USED_LINK_COUNTS,
  ambiguousJurisdictionFilers,
  proposeLinks,
  recoverChangedPersonLinks,
  usedLinks,
} from './join.ts';
import type { StateLinkQueueItem, UsedLink } from './join.ts';
import { MONEY_STATE_SCOPE_PATTERN, isLocalScope, scopeOrder, stateOfScope } from './local.ts';
import {
  DonorTableConflict,
  aggregateCycleFiledReports,
  buildStateReceipts,
  classify,
  donorCategoryIndex,
  donorIndex,
  inStateWindow,
  latestDatedRow,
  latestSummaries,
  personSpentFromExpenditureTotals,
  personTotals,
  secondSourceSum,
  stateDonorEntities,
  withReviewedCategories,
} from './rows.ts';
import type { ClassifiedRow } from './rows.ts';
import type { PersonTotals, SecondSource } from './rows.ts';
import {
  ProfileInvalidError,
  assertStatewideProfile,
  buildStatePersonCycles,
  resolvePersonNoReport,
  scopeItemisationRule,
  seatGroupOf,
  stateFinanceLinks,
  stateScopeRow,
  validateNoReportMark,
  windowsFor,
} from './scope.ts';
import {
  StateSpendingAgreementQueueSchema,
  StateSpendingReportSchema,
  buildStateSpendingLines,
  loadStatePurposeMap,
} from './spending.ts';
import type { PurposeMapLookup, WindowExpenditures } from './spending.ts';
import { StateTopicMatchReportSchema, matchReport } from './topics-match.ts';
import {
  StateTopicQueuesSchema,
  loadStateTopicFiles,
  stateTopicStep,
  topicPages,
} from './topics.ts';
import type { StateTopicFiles, StateTopicQueueFile } from './topics.ts';
import { loadLocalFundingThresholds, resolveLocalNoReport } from '../thresholds.ts';
import type { StateNoReport, StateSecondSource } from './scope.ts';
import type {
  CategoryCents,
  LinksFileEntry,
  PersonCycleFigures,
  StateAdapterEntry,
  StateContributionRow,
  StateFiledReport,
  StateFiler,
  StateNoReportRegisterMark,
  StateScopeEntry,
  StateSpendingRow,
  StateSummaryRow,
  StateWindow,
} from './types.ts';

export type MoneyStateDeps = {
  readonly repoRoot: string;
  readonly adapters: readonly StateAdapterEntry[];
  /**
   * The donor category files (D-946); the repository's data folder when absent, since the run's
   * fixture repositories carry none.
   */
  readonly categoryFiles?: () => Promise<CategoryFiles>;
  /** Rule P's topic files (PIPE-money-topics step 2b); the repository's by default. */
  readonly topicFiles?: (repoRoot: string) => StateTopicFiles;
  /**
   * The reviewed spending purpose map's lookup; loads `data/funding/spending-purposes.yaml` by
   * default when present in `repoRoot`.
   */
  readonly purposeMap?: () => PurposeMapLookup;
  /** When true, fail the run if more than 5% of reviewed state links go unused. */
  readonly failOnUnusedLinks?: boolean;
};

/** Maximum share (percent) of reviewed state links allowed to go unused before flagging. */
export const UNUSED_REVIEWED_LINKS_MAX_PERCENT = 5;
/** Check name emitted when reviewed state links are audited for unused entries. */
export const REVIEWED_LINKS_UNUSED_CHECK = 'reviewed_links_unused';

export type MoneyStateResult = {
  readonly outcome: 'written' | 'refused' | 'failed';
  readonly reason: 'no_adapter' | 'no_scope_entry' | 'no_reviewed_table' | null;
  readonly result: StageResult | null;
};

const STAGE_ID = 's07-money-state';

/** The checks whose failure keeps the state's last good output (PIPE-runner rule 2). */
const BLOCKING_CHECKS = [
  'input:s02-known',
  'adapter_error',
  'profile_invalid',
  'donor_table_conflict',
  'unknown_contributor_class',
  'adapter_contract',
  'source_url_host',
  'row_schema',
  'personal_data',
] as const;

/** How many failing keys or codes a check's detail names at most. */
const DETAIL_KEYS = 20;

const FILES = {
  entities: 'donor_entities',
  names: 'donor_entity_names',
  links: 'finance_filer_links',
  receipts: 'money_receipts',
  personCycles: 'money_person_cycles',
  scopes: 'money_scopes',
  breakdowns: 'money_category_breakdowns',
  topicLinks: 'entity_topic_links',
  labelChanges: 'label_changes',
  spendingLines: 'money_spending_lines',
  spendingPayees: 'money_spending_payees',
} as const;

const QUEUE_FILE = 'queue-state-links.json';
/** The state's totals-check conflicts (D-944). */
export const AGREEMENT_QUEUE_FILE = 'queue-state-agreement.json';
/** The state's spending-lines conflicts (D-944). */
export const SPENDING_AGREEMENT_QUEUE_FILE = 'queue-state-spending-agreement.json';
const REPORT_FILE = 'report-state.json';
/** Every issue's topic queue for the state (PIPE-money-topics step 2b). */
export const STATE_TOPIC_QUEUE_FILE = 'queue-state-topics.json';
/** The state's topic match report (PIPE-money-topics step 8b). */
export const STATE_TOPIC_MATCH_FILE = 'report-topic-match.json';

function resolveDeps(deps: Partial<MoneyStateDeps> | undefined): MoneyStateDeps {
  const repoRoot = deps?.repoRoot ?? defaultRepoRoot();
  return {
    repoRoot,
    adapters: deps?.adapters ?? STATE_ADAPTERS,
    categoryFiles: deps?.categoryFiles ?? (() => loadCategoryFiles()),
    topicFiles: deps?.topicFiles ?? loadStateTopicFiles,
    purposeMap: deps?.purposeMap ?? (() => loadStatePurposeMap(repoRoot)),
    ...(deps?.failOnUnusedLinks === undefined ? {} : { failOnUnusedLinks: deps.failOnUnusedLinks }),
  };
}

// ---------------------------------------------------------------------------------------------
// The precondition

type Ready = {
  readonly repoRoot: string;
  readonly entry: StateAdapterEntry;
  readonly scopeEntry: StateScopeEntry;
  readonly table: StateDonorTable & { readonly reviewedOn: string };
  readonly links: readonly LinksFileEntry[];
  readonly topicFiles: () => StateTopicFiles;
};
type Refusal = { readonly reason: NonNullable<MoneyStateResult['reason']> };

function stateScopeEntry(repoRoot: string, state: string): StateScopeEntry | null {
  const entry = loadFundingFiles(repoRoot).scopes.find((scope) => scope.scope === state);
  return entry === undefined || entry.scope === 'federal' ? null : entry;
}

/** Default NC SBE CFDocLkup report kinds queried by the filed-report reader. */
export const NC_DEFAULT_REPORT_KINDS = [
  'QTR1',
  'QTR2',
  'QTR3',
  'QTR4',
  'MYSA',
  'YESA',
  'Certificate of Threshold',
] as const;

const STANDALONE_TABLE_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

type StandaloneReaderScope =
  | 'FL'
  | 'IL'
  | 'ME'
  | 'MT'
  | 'NE'
  | 'NM'
  | 'PR'
  | 'SD'
  | 'TN'
  | 'CA-OAK'
  | 'CO-AUR'
  | 'MN-MSP'
  | 'NM-ABQ'
  | 'OK-LOCAL';

const STANDALONE_READER_STATES: readonly StandaloneReaderScope[] = [
  'FL',
  'IL',
  'ME',
  'MT',
  'NE',
  'NM',
  'PR',
  'SD',
  'TN',
  'CA-OAK',
  'CO-AUR',
  'MN-MSP',
  'NM-ABQ',
  'OK-LOCAL',
];

function isStandaloneReaderState(state: string): state is StandaloneReaderScope {
  return (
    stateAdapterFor(state, STATE_ADAPTERS) === null &&
    (Object.hasOwn(STATE_FILED_REPORT_READERS, state) ||
      Object.hasOwn(STATE_NO_REPORT_MARK_READERS, state) ||
      Object.hasOwn(STATE_PUBLISHED_GIFT_READERS, state))
  );
}

/**
 * Invokes the registered standalone filed-report summary reader in `STATE_FILED_REPORT_READERS`
 * for `state` across `cycles`, returning balanced filed reports plus any threshold no-report marks
 * discovered alongside them (e.g. NC Certificate of Threshold, NJ A-1/A-2 declarations).
 */
export async function readRegisteredFiledReports(
  ctx: RunContext,
  state: string,
  cycles: readonly number[],
  opts: {
    readonly ncReportKinds?: readonly string[];
    readonly waC4Rows?: readonly Record<string, unknown>[];
    readonly waFilerIds?: readonly string[];
    readonly njOfficeCodes?: readonly string[];
    readonly njFetchPdfsForEntityIds?: ReadonlySet<string>;
    readonly sinceDate?: string;
  } = {},
): Promise<{
  readonly reports: StateFiledReport[];
  readonly thresholdMarks: StateNoReportRegisterMark[];
}> {
  const uniqueCycles = [...new Set(cycles)].sort((a, b) => a - b);
  const reports: StateFiledReport[] = [];
  const thresholdMarks: StateNoReportRegisterMark[] = [];
  if (state === 'NC') {
    const reportKinds = opts.ncReportKinds ?? NC_DEFAULT_REPORT_KINDS;
    for (const reportYear of uniqueCycles) {
      const result = await STATE_FILED_REPORT_READERS.NC.read(ctx, { reportYear, reportKinds });
      reports.push(...result.reports);
      thresholdMarks.push(...result.thresholdMarks);
    }
  } else if (state === 'TN') {
    for (const electionYear of uniqueCycles) {
      const result = await STATE_FILED_REPORT_READERS.TN.read(ctx, { electionYear });
      reports.push(...result.reports);
    }
  } else if (state === 'CO') {
    for (const electionYear of uniqueCycles) {
      const result = await STATE_FILED_REPORT_READERS.CO.read(ctx, { electionYear });
      reports.push(...result.reports);
    }
  } else if (state === 'WA' && opts.waC4Rows !== undefined) {
    const parsed = STATE_FILED_REPORT_READERS.WA.parseC4(opts.waC4Rows, {
      ...(opts.waFilerIds === undefined ? {} : { filerIds: opts.waFilerIds }),
      today: ctx.today,
    });
    reports.push(...parsed.raw);
  } else if (state === 'NJ' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS.NJ.read(ctx, {
      years: uniqueCycles,
      ...(opts.njOfficeCodes === undefined ? {} : { officeCodes: opts.njOfficeCodes }),
      ...(opts.njFetchPdfsForEntityIds === undefined
        ? {}
        : { fetchPdfsForEntityIds: opts.njFetchPdfsForEntityIds }),
    });
    reports.push(...result.reports);
    thresholdMarks.push(...result.underLimitMarks);
  } else if (state === 'IL' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS.IL.read(ctx, {
      electionYears: uniqueCycles,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  } else if (state === 'ME' && uniqueCycles.length > 0) {
    for (const cycle of uniqueCycles) {
      const result = await STATE_FILED_REPORT_READERS.ME.read(ctx, { cycle });
      reports.push(...result.reports);
    }
  } else if (state === 'ND' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS.ND.read(ctx);
    reports.push(...result.reports);
  } else if (state === 'NE' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS.NE.read(ctx, {
      electionYears: uniqueCycles,
    });
    reports.push(...result.reports);
  } else if (state === 'NM' && uniqueCycles.length > 0) {
    const years = [...new Set(uniqueCycles.flatMap((cycle) => [cycle - 2, cycle]))].sort(
      (a, b) => a - b,
    );
    const result = await STATE_FILED_REPORT_READERS.NM.read(ctx, {
      electionYears: years,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  } else if (state === 'PA' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS.PA.read(ctx, { years: uniqueCycles });
    for (const summary of result.summaries) {
      if (summary.status === 'verified_computed') {
        reports.push(summary.report);
      }
    }
  } else if (state === 'SD' && uniqueCycles.length > 0) {
    for (const cycle of uniqueCycles) {
      const result = await STATE_FILED_REPORT_READERS.SD.read(ctx, { cycle });
      reports.push(...result.reports);
    }
  } else if (state === 'CA-SF' && uniqueCycles.length > 0) {
    const minCycle = uniqueCycles[0] ?? Number(ctx.today.slice(0, 4));
    const sinceDate = opts.sinceDate ?? `${String(minCycle - 1)}-01-01`;
    const result = await STATE_FILED_REPORT_READERS['CA-SF'].read(ctx, { sinceDate });
    if (result !== null) {
      for (const summary of result.latestByFiler) {
        reports.push(summary.report);
      }
    }
  } else if (state === 'CA-OAK' && uniqueCycles.length > 0) {
    const minCycle = uniqueCycles[0] ?? Number(ctx.today.slice(0, 4));
    const sinceDate = opts.sinceDate ?? `${String(minCycle - 1)}-01-01`;
    const result = await STATE_FILED_REPORT_READERS['CA-OAK'].read(ctx, { sinceDate });
    if (result !== null) {
      for (const summary of result.latestByFiler) {
        reports.push(summary.report);
      }
    }
  } else if (state === 'CO-AUR' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS['CO-AUR'].read(ctx, {
      electionYears: uniqueCycles,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  } else if (state === 'MN-MSP' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS['MN-MSP'].read(ctx, {
      electionYears: uniqueCycles,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  } else if (state === 'NM-ABQ' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS['NM-ABQ'].read(ctx, {
      electionYears: uniqueCycles,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  } else if (state === 'NY-NYC' && uniqueCycles.length > 0) {
    for (let i = 0; i < uniqueCycles.length; i += 1) {
      const cycle = uniqueCycles[i];
      if (cycle === undefined) continue;
      const result = await STATE_FILED_REPORT_READERS['NY-NYC'].read(ctx, {
        electionCycle: String(cycle),
        includeSpecial: i === 0,
      });
      if (result !== null) {
        reports.push(...result.reports);
      }
    }
  } else if (state === 'OK-LOCAL' && uniqueCycles.length > 0) {
    const result = await STATE_FILED_REPORT_READERS['OK-LOCAL'].read(ctx, {
      electionYears: uniqueCycles,
    });
    if (result !== null) {
      reports.push(...result.reports);
    }
  }
  return { reports, thresholdMarks };
}

/**
 * Invokes the registered standalone no-report mark reader in `STATE_NO_REPORT_MARK_READERS` for
 * `state` across `cycles`.
 */
export async function readRegisteredNoReportMarks(
  ctx: RunContext,
  state: string,
  cycles: readonly number[],
  opts: { readonly njOfficeCodes?: readonly string[] } = {},
): Promise<StateNoReportRegisterMark[]> {
  const uniqueCycles = [...new Set(cycles)].sort((a, b) => a - b);
  const marks: StateNoReportRegisterMark[] = [];
  if (state === 'FL') {
    for (const electionYear of uniqueCycles) {
      const result = await STATE_NO_REPORT_MARK_READERS.FL.fetch(ctx, { electionYear });
      marks.push(...result.marks);
    }
  } else if (state === 'MT') {
    for (const electionYear of uniqueCycles) {
      const result = await STATE_NO_REPORT_MARK_READERS.MT.fetch(ctx, { electionYear });
      marks.push(...result.marks);
    }
  } else if (state === 'KY') {
    for (const electionYear of uniqueCycles) {
      const result = await STATE_NO_REPORT_MARK_READERS.KY.fetch(ctx, { electionYear });
      marks.push(...result.marks);
    }
  } else if (state === 'NJ' && uniqueCycles.length > 0) {
    const result = await STATE_NO_REPORT_MARK_READERS.NJ.read(ctx, {
      years: uniqueCycles,
      fetchPdfsForEntityIds: new Set(),
      ...(opts.njOfficeCodes === undefined ? {} : { officeCodes: opts.njOfficeCodes }),
    });
    marks.push(...result.underLimitMarks);
  }
  return marks;
}

/**
 * Invokes the registered standalone published-gifts reader in `STATE_PUBLISHED_GIFT_READERS`
 * (e.g. PR OCE), strictly preserving `metricKind: 'published_gifts'` and zero donor PII.
 */
export async function readRegisteredPublishedGifts(
  ctx: RunContext,
  state: string,
  cycles: readonly number[],
): Promise<PrOceParseResult | null> {
  const uniqueCycles = [...new Set(cycles)].sort((a, b) => a - b);
  if (state === 'PR' && uniqueCycles.length > 0) {
    const minCycle = uniqueCycles[0] ?? Number(ctx.today.slice(0, 4));
    const maxCycle = uniqueCycles[uniqueCycles.length - 1] ?? minCycle;
    return STATE_PUBLISHED_GIFT_READERS.PR.read(ctx, {
      dateFrom: `${String(minCycle - 1)}-01-01`,
      dateTo: `${String(maxCycle)}-12-31`,
    });
  }
  return null;
}

function legislatureChamberOf(officeText: string | null): 'house' | 'senate' | null {
  if (officeText === null) return null;
  if (/\bsenate|senator|legislature|unicameral\b/iu.test(officeText)) return 'senate';
  if (/\bhouse|representative\b/iu.test(officeText)) return 'house';
  return null;
}

const STANDALONE_META: Readonly<
  Record<
    StandaloneReaderScope,
    {
      readonly id: string;
      readonly dataset: string;
      readonly stateNameTokens: readonly string[];
      readonly nameFormat: 'first_last' | 'last_first';
      readonly hasLegislatureChamber: boolean;
    }
  >
> = Object.freeze({
  FL: {
    id: 'fl-dos',
    dataset: 'fl-dos-cf-waivers',
    stateNameTokens: ['FLORIDA', 'FL'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
  IL: {
    id: 'il-sbe',
    dataset: 'il-sbe-finance',
    stateNameTokens: ['ILLINOIS', 'IL'],
    nameFormat: 'last_first',
    hasLegislatureChamber: true,
  },
  ME: {
    id: 'me-ethics',
    dataset: 'me-ethics-cf',
    stateNameTokens: ['MAINE', 'ME'],
    nameFormat: 'first_last',
    hasLegislatureChamber: true,
  },
  MT: {
    id: 'mt-copp',
    dataset: 'mt-copp-cf-thresholds',
    stateNameTokens: ['MONTANA', 'MT'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
  NE: {
    id: 'ne-nadc',
    dataset: 'ne-nadc-cf',
    stateNameTokens: ['NEBRASKA', 'NE'],
    nameFormat: 'first_last',
    hasLegislatureChamber: true,
  },
  NM: {
    id: 'nm-sos',
    dataset: 'nm-sos-cf',
    stateNameTokens: ['NEW MEXICO', 'NM'],
    nameFormat: 'last_first',
    hasLegislatureChamber: true,
  },
  PR: {
    id: 'pr-oce',
    dataset: 'pr-oce',
    stateNameTokens: ['PUERTO RICO', 'PR'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
  SD: {
    id: 'sd-sos',
    dataset: 'sd-sos-cf',
    stateNameTokens: ['SOUTH DAKOTA', 'SD'],
    nameFormat: 'first_last',
    hasLegislatureChamber: true,
  },
  TN: {
    id: 'tn-tncamp',
    dataset: 'tn-ref-cf',
    stateNameTokens: ['TENNESSEE', 'TN'],
    nameFormat: 'first_last',
    hasLegislatureChamber: true,
  },
  'CA-OAK': {
    id: 'ca-oakland',
    dataset: 'ca-oakland-f460',
    stateNameTokens: ['CALIFORNIA', 'CA', 'OAKLAND'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
  'CO-AUR': {
    id: 'co-aur',
    dataset: 'co-aur-cf',
    stateNameTokens: ['COLORADO', 'CO', 'AURORA'],
    nameFormat: 'last_first',
    hasLegislatureChamber: false,
  },
  'MN-MSP': {
    id: 'mn-msp',
    dataset: 'mn-msp-cf',
    stateNameTokens: ['MINNESOTA', 'MN', 'MINNEAPOLIS'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
  'NM-ABQ': {
    id: 'nm-abq',
    dataset: 'nm-abq-cf',
    stateNameTokens: ['NEW MEXICO', 'NM', 'ALBUQUERQUE'],
    nameFormat: 'last_first',
    hasLegislatureChamber: false,
  },
  'OK-LOCAL': {
    id: 'ok-local',
    dataset: 'ok-local-cf',
    stateNameTokens: ['OKLAHOMA', 'OK'],
    nameFormat: 'first_last',
    hasLegislatureChamber: false,
  },
});

function makeStandaloneReaderEntry(scope: StandaloneReaderScope): StateAdapterEntry {
  const isLocal = isLocalScope(scope);
  const state = isLocal ? stateOfScope(scope) : scope;
  const meta = STANDALONE_META[scope];
  const { id, dataset, stateNameTokens, nameFormat, hasLegislatureChamber } = meta;
  return {
    id,
    state,
    ...(isLocal ? { scope } : {}),
    profile: {
      classes: { '': 'unclassified' },
      tiers: isLocal
        ? ['jurisdiction_office_full_name', 'full_name']
        : ['chamber_district_family', 'chamber_full_name', 'full_name'],
      chamberOf: hasLegislatureChamber ? legislatureChamberOf : () => null,
      ...(scope === 'NM' ? { statewideOfficeOf: nmStatewideOfficeOf } : {}),
      termYears: null,
      duplicateRule: 'none',
      reportUrl: () => null,
      nameFormat,
      stateNameTokens,
      datasets: [dataset],
    },
    create() {
      let tnCache: Promise<{
        readonly candidates: readonly {
          readonly candidateId: string;
          readonly candidateName: string;
          readonly officeText: string | null;
          readonly district: string | null;
          readonly electionYear: number;
        }[];
        readonly reports: readonly StateFiledReport[];
      }> | null = null;
      const loadTn = (ctx: RunContext, electionYear: number) => {
        tnCache ??= STATE_FILED_REPORT_READERS.TN.read(ctx, { electionYear }).then((res) => ({
          candidates: res.candidates,
          reports: res.reports,
        }));
        return tnCache;
      };
      let ilCache: ReturnType<typeof STATE_FILED_REPORT_READERS.IL.read> | null = null;
      const loadIl = (ctx: RunContext, electionYears: readonly number[]) => {
        ilCache ??= STATE_FILED_REPORT_READERS.IL.read(ctx, { electionYears });
        return ilCache;
      };
      let meCache: ReturnType<typeof STATE_FILED_REPORT_READERS.ME.read> | null = null;
      const loadMe = (ctx: RunContext) => {
        meCache ??= STATE_FILED_REPORT_READERS.ME.read(ctx);
        return meCache;
      };
      let sdCache: ReturnType<typeof STATE_FILED_REPORT_READERS.SD.read> | null = null;
      const loadSd = (ctx: RunContext) => {
        sdCache ??= STATE_FILED_REPORT_READERS.SD.read(ctx);
        return sdCache;
      };
      let neCache: ReturnType<typeof STATE_FILED_REPORT_READERS.NE.read> | null = null;
      const loadNe = (ctx: RunContext, electionYears: readonly number[]) => {
        neCache ??= STATE_FILED_REPORT_READERS.NE.read(ctx, { electionYears });
        return neCache;
      };
      let nmCache: ReturnType<typeof STATE_FILED_REPORT_READERS.NM.read> | null = null;
      const loadNm = (ctx: RunContext, electionYears: readonly number[]) => {
        nmCache ??= STATE_FILED_REPORT_READERS.NM.read(ctx, { electionYears });
        return nmCache;
      };
      let oakCache: ReturnType<(typeof STATE_FILED_REPORT_READERS)['CA-OAK']['read']> | null = null;
      const loadOak = (ctx: RunContext, sinceDate: string) => {
        oakCache ??= STATE_FILED_REPORT_READERS['CA-OAK'].read(ctx, { sinceDate });
        return oakCache;
      };
      let abqCache: ReturnType<(typeof STATE_FILED_REPORT_READERS)['NM-ABQ']['read']> | null = null;
      const loadAbq = (ctx: RunContext, electionYears: readonly number[]) => {
        abqCache ??= STATE_FILED_REPORT_READERS['NM-ABQ'].read(ctx, { electionYears });
        return abqCache;
      };
      let aurCache: ReturnType<(typeof STATE_FILED_REPORT_READERS)['CO-AUR']['read']> | null = null;
      const loadAur = (ctx: RunContext, electionYears: readonly number[]) => {
        aurCache ??= STATE_FILED_REPORT_READERS['CO-AUR'].read(ctx, { electionYears });
        return aurCache;
      };
      let mspCache: ReturnType<(typeof STATE_FILED_REPORT_READERS)['MN-MSP']['read']> | null = null;
      const loadMsp = (ctx: RunContext, electionYears: readonly number[]) => {
        mspCache ??= STATE_FILED_REPORT_READERS['MN-MSP'].read(ctx, { electionYears });
        return mspCache;
      };
      let okCache: ReturnType<(typeof STATE_FILED_REPORT_READERS)['OK-LOCAL']['read']> | null =
        null;
      const loadOk = (ctx: RunContext, electionYears: readonly number[]) => {
        okCache ??= STATE_FILED_REPORT_READERS['OK-LOCAL'].read(ctx, { electionYears });
        return okCache;
      };
      let prCache: Promise<PrOceParseResult | null> | null = null;
      const loadPr = (ctx: RunContext, cycle: number) => {
        prCache ??= readRegisteredPublishedGifts(ctx, 'PR', [cycle]);
        return prCache;
      };
      return {
        id,
        state,
        async *filers(ctx) {
          const electionYear = Number(ctx.today.slice(0, 4));
          if (scope === 'TN') {
            const { candidates } = await loadTn(ctx, electionYear);
            for (const cand of candidates) {
              yield {
                filerId: cand.candidateId,
                candidateName: cand.candidateName,
                officeText: cand.officeText,
                district: cand.district,
                electionYear: cand.electionYear,
                jurisdictionText: null,
              };
            }
          } else if (scope === 'IL') {
            const bulk = await loadIl(ctx, [electionYear - 1, electionYear, electionYear + 1]);
            if (bulk === null) return;
            const seenCommittees = new Set<string>();
            for (const cand of bulk.candidates) {
              for (const committeeId of cand.committeeIds) {
                if (seenCommittees.has(committeeId)) continue;
                seenCommittees.add(committeeId);
                yield {
                  filerId: committeeId,
                  candidateName: cand.candidateName,
                  officeText: cand.office || null,
                  district: cand.district || null,
                  electionYear: cand.electionYear,
                  jurisdictionText: null,
                };
              }
            }
          } else if (scope === 'ME') {
            const { summaries } = await loadMe(ctx);
            for (const row of summaries) {
              yield {
                filerId: row.filerId,
                candidateName: row.filerName,
                officeText: row.officeText.split('|')[0] || null,
                district: row.district,
                electionYear: row.electionYear,
                jurisdictionText: row.jurisdictionText,
              };
            }
          } else if (scope === 'SD') {
            const { summaries } = await loadSd(ctx);
            for (const row of summaries) {
              yield {
                filerId: row.filerId,
                candidateName: row.filerName,
                officeText: row.officeText.split('|')[0] || null,
                district: row.district,
                electionYear: row.electionYear,
                jurisdictionText: row.jurisdictionText,
              };
            }
          } else if (scope === 'NE') {
            const { summaries } = await loadNe(ctx, [electionYear - 1, electionYear]);
            for (const row of summaries) {
              yield {
                filerId: row.filerId,
                candidateName: row.filerName,
                officeText: row.officeText.split('|')[0] || null,
                district: row.district,
                electionYear: row.electionYear,
                jurisdictionText: row.jurisdictionText,
              };
            }
          } else if (scope === 'NM') {
            const evenYear = electionYear % 2 === 0 ? electionYear : electionYear + 1;
            const res = await loadNm(ctx, [evenYear - 2, evenYear]);
            if (res === null) return;
            for (const row of res.summaries) {
              yield {
                filerId: row.filerId,
                candidateName: row.filerName,
                officeText: row.officeText.split('|')[0] || null,
                district: row.district,
                electionYear: row.electionYear,
                jurisdictionText: null,
              };
            }
          } else if (scope === 'CA-OAK') {
            const res = await loadOak(ctx, `${String(electionYear - 1)}-01-01`);
            if (res === null) return;
            for (const summary of res.latestByFiler) {
              yield {
                filerId: summary.filerId,
                candidateName: summary.candidateName ?? summary.filerName,
                officeText: summary.officeTypeId,
                district: summary.district,
                electionYear: summary.calendarYear,
                jurisdictionText: summary.jurisdictionName ?? 'Oakland city',
              };
            }
          } else if (scope === 'NM-ABQ') {
            const res = await loadAbq(ctx, [electionYear - 1, electionYear]);
            if (res === null) return;
            for (const f of res.filers) {
              yield {
                filerId: f.memberId,
                candidateName: f.filerName,
                officeText: f.office,
                district: f.district,
                electionYear: f.electionYear,
                jurisdictionText: f.jurisdiction,
              };
            }
          } else if (scope === 'CO-AUR') {
            const res = await loadAur(ctx, [electionYear - 1, electionYear]);
            if (res === null) return;
            for (const f of res.filers) {
              yield {
                filerId: f.memberId,
                candidateName: f.filerName,
                officeText: f.office,
                district: f.district,
                electionYear: f.electionYear,
                jurisdictionText: f.jurisdiction,
              };
            }
          } else if (scope === 'MN-MSP') {
            const res = await loadMsp(ctx, [electionYear - 1, electionYear]);
            if (res === null) return;
            for (const cand of res.candidates) {
              yield {
                filerId: `mn-msp:${String(cand.filerId)}`,
                candidateName: cand.fullName,
                officeText: cand.officeSought,
                district: cand.district,
                electionYear: cand.electionYear,
                jurisdictionText: 'Minneapolis city',
              };
            }
          } else if (scope === 'OK-LOCAL') {
            const res = await loadOk(ctx, [electionYear - 1, electionYear]);
            if (res === null) return;
            for (const s of res.summaries) {
              yield {
                filerId: s.filerId,
                candidateName: s.filerName,
                officeText: s.officeSought,
                district: s.district,
                electionYear: s.electionYear,
                jurisdictionText: s.jurisdiction,
              };
            }
          } else if (scope === 'PR') {
            const res = await loadPr(ctx, electionYear);
            if (res === null) return;
            for (const committee of res.committees) {
              yield {
                filerId: `pr-oce:${committee.committeeName.toLowerCase()}`,
                candidateName: committee.committeeName,
                officeText: null,
                district: null,
                electionYear,
                jurisdictionText: null,
              };
            }
          }
        },
        async *contributions() {},
        ...(scope === 'TN'
          ? {
              async *filedReports(ctx: RunContext, window: StateWindow) {
                const { reports } = await loadTn(ctx, window.cycle);
                const wanted = new Set(window.filerIds);
                for (const report of reports) {
                  if (wanted.has(report.filerId)) yield report;
                }
              },
            }
          : scope === 'IL'
            ? {
                async *filedReports(ctx: RunContext, window: StateWindow) {
                  const bulk = await loadIl(ctx, [
                    window.cycle - 1,
                    window.cycle,
                    window.cycle + 1,
                  ]);
                  if (bulk === null) return;
                  const wanted = new Set(window.filerIds);
                  for (const report of bulk.reports) {
                    if (wanted.has(report.filerId)) yield report;
                  }
                },
              }
            : scope === 'ME'
              ? {
                  async *filedReports(ctx: RunContext, window: StateWindow) {
                    const { reports } = await loadMe(ctx);
                    const wanted = new Set(window.filerIds);
                    for (const report of reports) {
                      if (wanted.has(report.filerId)) yield report;
                    }
                  },
                }
              : scope === 'SD'
                ? {
                    async *filedReports(ctx: RunContext, window: StateWindow) {
                      const { reports } = await loadSd(ctx);
                      const wanted = new Set(window.filerIds);
                      for (const report of reports) {
                        if (wanted.has(report.filerId)) yield report;
                      }
                    },
                  }
                : scope === 'NE'
                  ? {
                      async *filedReports(ctx: RunContext, window: StateWindow) {
                        const { reports } = await loadNe(ctx, [window.cycle - 1, window.cycle]);
                        const wanted = new Set(window.filerIds);
                        for (const report of reports) {
                          if (wanted.has(report.filerId)) yield report;
                        }
                      },
                    }
                  : scope === 'NM'
                    ? {
                        async *filedReports(ctx: RunContext, window: StateWindow) {
                          const res = await loadNm(ctx, [window.cycle - 2, window.cycle]);
                          if (res === null) return;
                          const wanted = new Set(window.filerIds);
                          for (const report of res.reports) {
                            if (wanted.has(report.filerId)) yield report;
                          }
                        },
                      }
                    : scope === 'CA-OAK'
                      ? {
                          async *filedReports(ctx: RunContext, window: StateWindow) {
                            const res = await loadOak(ctx, `${String(window.cycle - 1)}-01-01`);
                            if (res === null) return;
                            const wanted = new Set(window.filerIds);
                            for (const summary of res.latestByFiler) {
                              if (wanted.has(summary.filerId)) yield summary.report;
                            }
                          },
                        }
                      : scope === 'NM-ABQ'
                        ? {
                            async *filedReports(ctx: RunContext, window: StateWindow) {
                              const res = await loadAbq(ctx, [window.cycle - 1, window.cycle]);
                              if (res === null) return;
                              const wanted = new Set(window.filerIds);
                              for (const report of res.reports) {
                                if (wanted.has(report.filerId)) yield report;
                              }
                            },
                          }
                        : scope === 'CO-AUR'
                          ? {
                              async *filedReports(ctx: RunContext, window: StateWindow) {
                                const res = await loadAur(ctx, [window.cycle - 1, window.cycle]);
                                if (res === null) return;
                                const wanted = new Set(window.filerIds);
                                for (const report of res.reports) {
                                  if (wanted.has(report.filerId)) yield report;
                                }
                              },
                            }
                          : scope === 'MN-MSP'
                            ? {
                                async *filedReports(ctx: RunContext, window: StateWindow) {
                                  const res = await loadMsp(ctx, [window.cycle - 1, window.cycle]);
                                  if (res === null) return;
                                  const wanted = new Set(window.filerIds);
                                  for (const report of res.reports) {
                                    if (wanted.has(report.filerId)) yield report;
                                  }
                                },
                              }
                            : scope === 'OK-LOCAL'
                              ? {
                                  async *filedReports(ctx: RunContext, window: StateWindow) {
                                    const res = await loadOk(ctx, [window.cycle - 1, window.cycle]);
                                    if (res === null) return;
                                    const wanted = new Set(window.filerIds);
                                    for (const report of res.reports) {
                                      if (wanted.has(report.filerId)) yield report;
                                    }
                                  },
                                }
                              : scope === 'FL' || scope === 'MT'
                                ? {
                                    async *noReportMarks(ctx: RunContext) {
                                      const cycle = Number(ctx.today.slice(0, 4));
                                      const marks = await readRegisteredNoReportMarks(ctx, scope, [
                                        cycle,
                                      ]);
                                      yield* marks;
                                    },
                                  }
                                : {}),
        report() {
          return {
            datasets: {},
            rowsRead: 0,
            requests: 0,
            duplicatesRemoved: 0,
            rowsDropped: [],
            categoryCents: { rule: 0, model: 0, none: 0 },
          };
        },
      };
    },
  };
}

/** PC12B-32: an adapter, a scopes.yaml entry and a reviewed donor table; reads local files only. */
function precondition(state: string, deps: MoneyStateDeps): Ready | Refusal {
  const funding = loadFundingFiles(deps.repoRoot);
  const scopeEntry = funding.scopes.find((scope) => scope.scope === state);
  const entry = stateAdapterFor(state, deps.adapters);
  if (entry === null) {
    if (deps.adapters === STATE_ADAPTERS && isStandaloneReaderState(state)) {
      if (scopeEntry === undefined || scopeEntry.scope === 'federal') {
        return { reason: 'no_scope_entry' };
      }
      const existingTable = loadStateDonorTable(deps.repoRoot, state);
      const table =
        existingTable !== null && existingTable.reviewedOn !== null
          ? { ...existingTable, reviewedOn: existingTable.reviewedOn }
          : { state, reviewedOn: 'standalone', sha256: STANDALONE_TABLE_SHA256, donors: [] };
      return {
        repoRoot: deps.repoRoot,
        entry: makeStandaloneReaderEntry(state),
        scopeEntry,
        table,
        links: funding.links.filter((link) => link.scope === state),
        topicFiles: () => (deps.topicFiles ?? loadStateTopicFiles)(deps.repoRoot),
      };
    }
    return { reason: 'no_adapter' };
  }
  if (scopeEntry === undefined || scopeEntry.scope === 'federal') {
    return { reason: 'no_scope_entry' };
  }
  const table = loadStateDonorTable(deps.repoRoot, state);
  if (table === null || table.reviewedOn === null) {
    return { reason: 'no_reviewed_table' };
  }
  return {
    repoRoot: deps.repoRoot,
    entry,
    scopeEntry,
    table: { ...table, reviewedOn: table.reviewedOn },
    links: funding.links.filter((link) => link.scope === state),
    topicFiles: () => (deps.topicFiles ?? loadStateTopicFiles)(deps.repoRoot),
  };
}

/**
 * The registered scopes with a scopes.yaml entry and a reviewed donor table (plus standalone
 * filed-report / no-report-mark reader states with a scopes.yaml entry): the state scopes
 * ascending, then the local scopes ascending.
 */
export function reviewedStates(deps: MoneyStateDeps): string[] {
  const reviewed = deps.adapters
    .map((entry) => adapterScope(entry))
    .filter(
      (state) =>
        stateScopeEntry(deps.repoRoot, state) !== null &&
        (loadStateDonorTable(deps.repoRoot, state)?.reviewedOn ?? null) !== null,
    );
  const standalone =
    deps.adapters === STATE_ADAPTERS
      ? STANDALONE_READER_STATES.filter((state) => stateScopeEntry(deps.repoRoot, state) !== null)
      : [];
  return [...new Set([...reviewed, ...standalone])].sort(scopeOrder);
}

/** A state the stage was asked to run although its precondition refuses it. */
export class MoneyStateRefusedError extends Error {
  override readonly name = 'MoneyStateRefusedError';

  readonly reason: Refusal['reason'];

  constructor(reason: Refusal['reason']) {
    super(`money_state refused: ${reason}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The JSON files

const QueueItemSchema = z.strictObject({
  kind: z.enum([
    'state_link_proposed',
    'state_given_name_disagrees',
    'state_office_unconfirmed',
    'state_ambiguous',
    'state_no_filer',
    'state_reviewed_filer_absent',
  ]),
  personKey: z.string().min(1).max(600),
  cycle: z.int().min(1976).max(2100).nullable(),
  filerId: z.string().min(1).max(64).nullable(),
  evidence: z.strictObject({
    officeText: z.string().max(300).nullable(),
    district: z.string().max(100).nullable(),
    tier: z
      .enum([
        'chamber_district_family',
        'chamber_full_name',
        'full_name',
        'name_office_district_unique',
        'office_full_name',
        'jurisdiction_office_full_name',
      ])
      .nullable(),
    givenNameRule: z.enum(['exact', 'nickname', 'none', 'not_required']).nullable(),
    agreeingTokenCount: z.int().min(0),
  }),
});

/** `queue-state-links.json`: the state's link queue, sorted by person key, filer id and cycle. */
export const StateLinkQueueFileSchema = z.array(QueueItemSchema).max(100_000);
export type StateLinkQueueFile = z.infer<typeof StateLinkQueueFileSchema>;

const Count = z.int().min(0);
const Counts = z.record(z.string(), Count);

const AgreementItemSchema = z.strictObject({
  personKey: z.string().min(1).max(600),
  cycle: z.int().min(1976).max(2100),
  totalReceiptsCents: z.int(),
  secondSourceCents: z.int(),
  /** The summary reports summed into the second source, ascending. */
  reportIds: z.array(z.string().min(1).max(200)).min(1).max(5_000),
});

/**
 * `queue-state-agreement.json`: each person cycle whose itemised receipts and the agency's own
 * summaries conflict, sorted by person key then cycle; both figures as filed and no name (D-944).
 */
export const StateAgreementQueueFileSchema = z.array(AgreementItemSchema).max(100_000);
export type StateAgreementQueueFile = z.infer<typeof StateAgreementQueueFileSchema>;

/** `report-state.json`: counts only; no name, spelling or individual amount. */
export const StateRunReportSchema = z.strictObject({
  // The run's scope: a state code, or a local scope `<ST>-<LOCAL>`.
  state: z.string().regex(MONEY_STATE_SCOPE_PATTERN),
  adapter: z.string().min(1).max(40),
  run_id: z.string().min(1).max(64),
  table_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  persons: Counts,
  proposals: Counts,
  queue: Counts,
  links_used: Counts,
  link_cycle_invalid: Count,
  link_cycle_missing: Count,
  link_person_absent: Count,
  link_recovered_without_office: Count,
  rows_read: Count,
  rows_by_category: Counts,
  rows_dropped: Counts,
  duplicates_removed: Count,
  unnamed_org: z.strictObject({ rows: Count, cents: z.int() }),
  below_floor: Count,
  negative_total: Count,
  receipts: Counts,
  person_cycles: Counts,
  races_pending: Count,
  requests: Count,
  // Rows written per giver kind and withheld kind, and windows left out; never a contributor count.
  category_breakdowns: Counts,
  category_unknown_codes: Count,
  // The totals check (D-944): person cycles by agreement, and the summary rows read, kept (one per
  // report) and dropped because their filer is not one of the window's.
  totals_agreement: Counts,
  summary_rows: Counts,
  // The spending lines (step 4b): rows read and kept, lines by basis, filers by agreement.
  spending_lines: StateSpendingReportSchema,
  // Filed four-figure reports (DN-230, DN-232): read, balanced, held (imbalanced), superseded.
  filed_reports: z
    .strictObject({ read: Count, balanced: Count, held: Count, superseded: Count })
    .optional(),
  // Per-person no-report register marks (DN-231): read, accepted, held (e.g. KY > $5,000).
  no_report_marks: z.strictObject({ read: Count, accepted: Count, held: Count }).optional(),
  // Published-gifts aggregate summaries (e.g. PR OCE Circular 2019-04; never total_raised or cash).
  published_gifts: z
    .strictObject({
      metric_kind: z.literal('published_gifts'),
      committees: Count,
      total_gifts: Count,
      duplicates_dropped: Count,
    })
    .optional(),
});
export type StateRunReport = z.infer<typeof StateRunReportSchema>;

// ---------------------------------------------------------------------------------------------
// Checks

type Check = StageResult['checks'][number];

function failed(name: string, detail: string): Check {
  return { name, passed: false, detail };
}

function passed(name: string, detail = ''): Check {
  return { name, passed: true, detail };
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

type RowFile = { readonly file: string; readonly rows: readonly Record<string, unknown>[] };

/** Every string inside a row value, with the top-level field it sits under. */
function* stringsOf(value: unknown): Iterable<string> {
  if (typeof value === 'string') {
    yield value;
  } else if (Array.isArray(value)) {
    for (const item of value) yield* stringsOf(item);
  } else if (typeof value === 'object' && value !== null) {
    for (const inner of Object.values(value)) yield* stringsOf(inner);
  }
}

/** `looksPersonal` over every string of every row: the file, the row's key and the field; never the value. */
function personalDataHits(files: readonly RowFile[]): string[] {
  const hits: string[] = [];
  for (const { file, rows } of files) {
    for (const row of rows) {
      for (const [field, value] of Object.entries(row)) {
        for (const text of stringsOf(value)) {
          if (looksPersonal(text)) {
            hits.push(`${file}:${String(row['source_key'])}:${field}`);
            break;
          }
        }
      }
    }
  }
  return hits;
}

function rowSchemaFailures(files: readonly (RowFile & { readonly schema: z.ZodType })[]): string[] {
  const keys: string[] = [];
  for (const { file, rows, schema } of files) {
    for (const row of rows) {
      if (!schema.safeParse(row).success) {
        keys.push(`${file}:${String(row['source_key'])}`);
      }
    }
  }
  return keys;
}

function countBy<T>(items: readonly T[], key: (item: T) => string, keys: readonly string[] = []) {
  const out: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const item of items) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

/** The state's last complete topic rows and queues, read before this run writes; none when absent. */
async function previousTopicOutput(
  ctx: RunContext,
  state: string,
): Promise<{ links: BEntityTopicLink[]; queues: StateTopicQueueFile[] }> {
  const listed = new Set(
    (await readStageMeta(ctx.bucket, STAGE_ID, state))?.files.map((file) => file.name) ?? [],
  );
  const links: BEntityTopicLink[] = [];
  let queues: StateTopicQueueFile[] = [];
  try {
    if (listed.has(FILES.topicLinks)) {
      for await (const row of readStageRows(
        ctx.bucket,
        STAGE_ID,
        state,
        FILES.topicLinks,
        BEntityTopicLinkSchema,
      )) {
        links.push(row);
      }
    }
    if (listed.has(STATE_TOPIC_QUEUE_FILE)) {
      queues =
        (await ctx.bucket.getJson(
          bucketKeys.stageOut(STAGE_ID, state, STATE_TOPIC_QUEUE_FILE),
          StateTopicQueuesSchema,
        )) ?? [];
    }
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return { links: [], queues: [] };
    }
    throw error;
  }
  return { links, queues };
}

// ---------------------------------------------------------------------------------------------
// The stage

const NO_TOTALS: PersonTotals = {
  totalCents: null,
  organisationCents: null,
  partyCaucusCents: null,
  individualCents: null,
  unclassifiedCents: null,
  firstDate: null,
  lastDate: null,
  rows: 0,
};

function stopped(checks: readonly Check[]): StageResult {
  return { files: [], checks: [...checks], datasets: {} };
}

function addCents(a: CategoryCents, b: CategoryCents, sign = 1): CategoryCents {
  return {
    rule: a.rule + sign * b.rule,
    model: a.model + sign * b.model,
    none: a.none + sign * b.none,
  };
}

const NO_CENTS: CategoryCents = { rule: 0, model: 0, none: 0 };

function personNamespaceOf(personKey: string): string {
  const colon = personKey.indexOf(':');
  return colon > 0 ? personKey.slice(0, colon) : 'other';
}

/** Builds and writes one state's scope; a failed blocking check writes nothing. */
async function buildState(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
  ready: Ready,
  categoryFiles: () => Promise<CategoryFiles>,
  purposeMap: PurposeMapLookup,
  failOnUnusedLinks = false,
): Promise<StageResult> {
  const { entry, scopeEntry, table } = ready;
  const { profile } = entry;
  const now = ctx.now.toISOString();
  const rule = scopeEntry.window_rule;
  const checks: Check[] = [
    passed('donor_table', `sha256=${table.sha256}; reviewed_on=${table.reviewedOn}`),
  ];

  // Step 2: inputs, from the outputs of the scope's state.
  const statewide = scopeEntry.statewide === true;
  const linkedPersonKeys = new Set(
    ready.links.filter((link) => link.decision === 'link').map((link) => link.person),
  );
  const {
    persons,
    missing,
    localMissing = [],
    jurisdictions = [],
  } = await loadScopePersons(ctx, state, scopeEntry, ready.repoRoot, { linkedPersonKeys });
  if (missing.includes('s02-known')) {
    return stopped([...checks, failed('input:s02-known', 'no complete output')]);
  }
  for (const stage of ['s04-expand', 's08-filings'] as const) {
    checks.push(
      missing.includes(stage)
        ? failed(`input:${stage}`, 'no complete output; officeholders only')
        : passed(`input:${stage}`),
    );
  }
  if (statewide) {
    // The statewide holders; without them the statewide offices' filed candidates only.
    checks.push(
      missing.includes('s09-people')
        ? failed('input:s09-people', 'no complete output; no statewide holders')
        : passed('input:s09-people'),
    );
  }
  if (scopeEntry.local !== undefined) {
    // The local offices' outputs; without one, the offices and holders the others give.
    checks.push(
      localMissing.length > 0
        ? failed('input:local', `no complete output: ${localMissing.join(',')}`)
        : passed('input:local'),
    );
  }
  const nicknames = await loadNicknamePairs(ctx);
  checks.push(
    nicknames.found
      ? passed('nickname_pairs')
      : failed('nickname_pairs', 'no published full bundle; fewer given names agree'),
  );
  let donors: ReadonlyMap<string, string>;
  try {
    donors = donorIndex(table);
  } catch (error) {
    if (error instanceof DonorTableConflict) {
      return stopped([...checks, failed('donor_table_conflict', error.message)]);
    }
    throw error;
  }

  // Step 3: the adapter, through one pass of the contributor classifier (D-946), the join, the used
  // links and the windows.
  const donorFiles = await categoryFiles();
  const scheme = schemeIndex(donorFiles);
  const classifier = await openClassifier(ctx, { id: `state-${state}` }, { files: donorFiles });
  const adapter = entry.create(classifier);
  const adapterFailed = (error: unknown): StageResult =>
    stopped([
      ...checks,
      failed('adapter_error', `${errorClass(error)}; datasets ${profile.datasets.join(',')}`),
    ]);
  let filers: StateFiler[];
  try {
    filers = await collect(adapter.filers(ctx));
  } catch (error) {
    return adapterFailed(error);
  }
  const { proposals, noFiler } = proposeLinks({
    persons,
    filers,
    profile,
    rule,
    pairs: nicknames.pairs,
    today: ctx.today,
    jurisdictions,
  });
  if (profile.localOfficeOf !== undefined) {
    // Filers whose filed jurisdiction name two jurisdictions share: none is placed, and so none
    // is linked through the jurisdiction tier.
    ctx.log.info('money_state.jurisdictions', {
      state,
      ambiguousFilers: ambiguousJurisdictionFilers({ filers, profile, jurisdictions }),
    });
  }
  const filerById = new Map(filers.map((filer) => [filer.filerId, filer]));
  const used = usedLinks({
    state,
    rule,
    proposals,
    noFiler,
    entries: ready.links,
    filers: filerById,
    today: ctx.today,
    autoLink: scopeEntry.auto_link === true,
  });
  const personByKey = new Map<string, StatePerson>(persons.map((p) => [p.personKey, p]));
  const noLinkPairs = new Set(
    ready.links
      .filter((link) => link.decision === 'no_link' && link.state_filer_id !== null)
      .map((link) => JSON.stringify([link.person, link.state_filer_id])),
  );
  // A reviewed link whose person key changed (e.g., slug/roster migration) rebinds only when a
  // single current person matches the filer's full name and office, or—when the filer states no
  // known office—a matching place/jurisdiction or register ID; departed people stay absent.
  const resolvedLinks = recoverChangedPersonLinks({
    links: used.links,
    persons,
    filers: filerById,
    profile,
    pairs: nicknames.pairs,
    jurisdictions,
    noLinkPairs,
  });
  const links: UsedLink[] = resolvedLinks.links;
  const linkPersonAbsent = resolvedLinks.absent;
  const linkRecoveredWithoutOffice = resolvedLinks.recoveredWithoutOffice;

  // Audit every reviewed link entry for this scope: log each unused link and check the 5% ratio.
  const reviewedEntries = ready.links.filter(
    (link) => link.decision === 'link' && link.state_filer_id !== null,
  );
  const noLinkTriples = new Set(
    ready.links
      .filter((link) => link.decision === 'no_link' && link.state_filer_id !== null)
      .map((link) => JSON.stringify([link.person, link.state_filer_id, link.cycle])),
  );
  const usedStateRuleTriples = new Set<string>([
    ...links
      .filter((link) => link.method === 'state_rule')
      .map((link) => JSON.stringify([link.personKey, link.filerId, link.cycle])),
    ...resolvedLinks.recoveredTriples,
  ]);
  const unusedByReason = {
    filerAbsent: 0,
    noLinkRemoved: 0,
    cycleInvalid: 0,
    personAbsent: 0,
  };
  for (const reviewed of reviewedEntries) {
    const filerId = reviewed.state_filer_id ?? '';
    const triple = JSON.stringify([reviewed.person, filerId, reviewed.cycle]);
    if (usedStateRuleTriples.has(triple)) {
      continue;
    }
    let reason: 'filer_absent' | 'no_link_removed' | 'cycle_invalid' | 'person_absent';
    if (!filerById.has(filerId)) {
      reason = 'filer_absent';
      unusedByReason.filerAbsent += 1;
    } else if (noLinkTriples.has(triple)) {
      reason = 'no_link_removed';
      unusedByReason.noLinkRemoved += 1;
    } else if (rule === 'two_year_dated' && reviewed.cycle % 2 !== 0) {
      reason = 'cycle_invalid';
      unusedByReason.cycleInvalid += 1;
    } else {
      reason = 'person_absent';
      unusedByReason.personAbsent += 1;
    }
    ctx.log.warn('money_state.reviewed_link_unused', {
      state,
      filerId,
      cycle: reviewed.cycle,
      reason,
      personNamespace: personNamespaceOf(reviewed.person),
    });
  }
  const reviewedTotal = reviewedEntries.length;
  const unusedTotal =
    unusedByReason.filerAbsent +
    unusedByReason.noLinkRemoved +
    unusedByReason.cycleInvalid +
    unusedByReason.personAbsent;
  const usedReviewed = reviewedTotal - unusedTotal;
  const unusedRatio = reviewedTotal === 0 ? 0 : unusedTotal / reviewedTotal;
  const summaryPayload = {
    state,
    reviewed: reviewedTotal,
    used: usedReviewed,
    unused: unusedTotal,
    unusedRatio: Number(unusedRatio.toFixed(4)),
    recoveredWithoutOffice: linkRecoveredWithoutOffice,
    ...unusedByReason,
  };
  if (unusedTotal > 0) {
    ctx.log.warn('money_state.reviewed_links', summaryPayload);
  } else {
    ctx.log.info('money_state.reviewed_links', summaryPayload);
  }
  const unusedWithinLimit =
    reviewedTotal === 0 || unusedTotal * 100 <= reviewedTotal * UNUSED_REVIEWED_LINKS_MAX_PERCENT;
  const unusedDetail =
    `unused=${String(unusedTotal)}/${String(reviewedTotal)} ` +
    `(${(unusedRatio * 100).toFixed(1)}%); ` +
    `filer_absent=${String(unusedByReason.filerAbsent)} ` +
    `person_absent=${String(unusedByReason.personAbsent)} ` +
    `cycle_invalid=${String(unusedByReason.cycleInvalid)} ` +
    `no_link_removed=${String(unusedByReason.noLinkRemoved)}`;
  checks.push(
    unusedWithinLimit
      ? passed(REVIEWED_LINKS_UNUSED_CHECK, unusedDetail)
      : failed(REVIEWED_LINKS_UNUSED_CHECK, unusedDetail),
  );
  if (failOnUnusedLinks && !unusedWithinLimit) {
    return stopped(checks);
  }
  let windows: StateWindow[];
  try {
    assertStatewideProfile(rule, profile, filers);
    windows = windowsFor({
      rule,
      links,
      chamberOf: (personKey) => {
        const person = personByKey.get(personKey);
        return person === undefined ? 'house' : person.chamber;
      },
      seatGroupOf: (personKey) => {
        const person = personByKey.get(personKey);
        return person === undefined ? 'house' : seatGroupOf(person);
      },
      termYears: profile.termYears,
      statewideTermYears: profile.statewideTermYears ?? null,
    });
  } catch (error) {
    if (error instanceof ProfileInvalidError) {
      return stopped([...checks, failed('profile_invalid', error.message)]);
    }
    throw error;
  }
  const contributions: StateContributionRow[] = [];
  const spendingRows: StateSpendingRow[] = [];
  // The reports' own summaries (D-944): every row read of the window's filers, in the order read.
  const summaryRows: StateSummaryRow[] = [];
  const summaryCounts = { read: 0, kept: 0, outside_filers: 0 };
  // The expenditures and their reports' totals per window (step 4b); null without `expenditures`.
  let expenditureReads: WindowExpenditures[] | null = null;
  // The individuals' cents by method each window's read added, summed per cycle (category_split).
  const individualCents = new Map<number, CategoryCents>();
  try {
    adapter.planWindows?.(windows);
    for (const window of windows) {
      const before = adapter.report().categoryCents;
      contributions.push(...(await collect(adapter.contributions(ctx, window))));
      const added = addCents(adapter.report().categoryCents, before, -1);
      individualCents.set(
        window.cycle,
        addCents(individualCents.get(window.cycle) ?? NO_CENTS, added),
      );
    }
    if (adapter.summaries !== undefined) {
      for (const window of windows) {
        const filerIds = new Set(window.filerIds);
        for await (const row of adapter.summaries(ctx, window)) {
          summaryCounts.read += 1;
          if (!filerIds.has(row.filerId)) {
            summaryCounts.outside_filers += 1;
            continue;
          }
          summaryRows.push(row);
        }
      }
    }
  } catch (error) {
    return adapterFailed(error);
  }
  // Independent-expenditure reads fail on their own: a failed spending read keeps the receipts,
  // writes no state_ie row for the state and fails the non-blocking `ie_error` check.
  let spendingRead = false;
  if (adapter.spending !== undefined) {
    const ieRows: StateSpendingRow[] = [];
    try {
      for (const window of windows) {
        ieRows.push(...(await collect(adapter.spending(ctx, window))));
      }
      spendingRows.push(...ieRows);
      spendingRead = true;
    } catch (error) {
      ctx.log.warn('money_state.spending_failed', { state, errorClass: errorClass(error) });
      checks.push(
        failed(
          'ie_error',
          `${errorClass(error)}; no state_ie row written; datasets ${profile.datasets.join(',')}`,
        ),
      );
    }
  }
  // Step 4b's reads fail on their own: a failed expenditure read keeps the receipts, writes no
  // spending line for the state and fails the non-blocking `expenditure_error` check.
  if (adapter.expenditures !== undefined) {
    const reads: WindowExpenditures[] = [];
    try {
      for (const window of windows) {
        reads.push({
          window,
          rows: await collect(adapter.expenditures(ctx, window)),
          totals:
            adapter.expenditureTotals === undefined
              ? []
              : await collect(adapter.expenditureTotals(ctx, window)),
        });
      }
      expenditureReads = reads;
    } catch (error) {
      ctx.log.warn('money_state.expenditures_failed', { state, errorClass: errorClass(error) });
      checks.push(
        failed(
          'expenditure_error',
          `${errorClass(error)}; no spending line written; datasets ${profile.datasets.join(',')}`,
        ),
      );
    }
  }
  // Filed four-figure reports and per-person no-report marks fail on their own without blocking
  // contributions or spending lines. Uses adapter methods when implemented, otherwise invokes the
  // registered standalone readers in STATE_FILED_REPORT_READERS / STATE_NO_REPORT_MARK_READERS.
  const filedReportRows: StateFiledReport[] = [];
  const rawNoReportMarks: StateNoReportRegisterMark[] = [];
  const windowCycles = [...new Set(windows.map((window) => window.cycle))].sort((a, b) => a - b);
  const markCycles = windowCycles.length > 0 ? windowCycles : [Number(ctx.today.slice(0, 4))];
  let noReportMarksReadViaFiled = false;
  if (adapter.filedReports !== undefined) {
    try {
      for (const window of windows) {
        filedReportRows.push(...(await collect(adapter.filedReports(ctx, window))));
      }
    } catch (error) {
      ctx.log.warn('money_state.filed_reports_failed', { state, errorClass: errorClass(error) });
    }
  } else if (Object.hasOwn(STATE_FILED_REPORT_READERS, state) && windowCycles.length > 0) {
    try {
      const read = await readRegisteredFiledReports(ctx, state, windowCycles);
      filedReportRows.push(...read.reports);
      rawNoReportMarks.push(...read.thresholdMarks);
      if (state === 'NC' || state === 'NJ') {
        noReportMarksReadViaFiled = true;
      }
    } catch (error) {
      ctx.log.warn('money_state.filed_reports_failed', { state, errorClass: errorClass(error) });
    }
  }
  if (adapter.noReportMarks !== undefined) {
    try {
      rawNoReportMarks.push(...(await collect(adapter.noReportMarks(ctx))));
    } catch (error) {
      ctx.log.warn('money_state.no_report_marks_failed', { state, errorClass: errorClass(error) });
    }
  } else if (Object.hasOwn(STATE_NO_REPORT_MARK_READERS, state) && !noReportMarksReadViaFiled) {
    try {
      rawNoReportMarks.push(...(await readRegisteredNoReportMarks(ctx, state, markCycles)));
    } catch (error) {
      ctx.log.warn('money_state.no_report_marks_failed', { state, errorClass: errorClass(error) });
    }
  }
  let publishedGiftsStats: {
    readonly metric_kind: 'published_gifts';
    readonly committees: number;
    readonly total_gifts: number;
    readonly duplicates_dropped: number;
  } | null = null;
  if (Object.hasOwn(STATE_PUBLISHED_GIFT_READERS, state)) {
    try {
      const read = await readRegisteredPublishedGifts(ctx, state, markCycles);
      if (read !== null) {
        publishedGiftsStats = {
          metric_kind: 'published_gifts',
          committees: read.committees.length,
          total_gifts: read.committees.reduce((sum, c) => sum + c.publishedGiftCount, 0),
          duplicates_dropped: read.duplicateRowsDropped,
        };
      }
    } catch (error) {
      ctx.log.warn('money_state.published_gifts_failed', {
        state,
        errorClass: errorClass(error),
      });
    }
  }
  const summaries = latestSummaries(summaryRows);
  summaryCounts.kept = summaries.size;
  const adapterReport = adapter.report();
  await classifier.finish();

  // Step 4: build.
  const classified = classify(contributions, profile);
  if (classified.unknownClasses.length > 0) {
    return stopped([
      ...checks,
      failed(
        'unknown_contributor_class',
        classified.unknownClasses.slice(0, DETAIL_KEYS).join(','),
      ),
    ]);
  }
  if (classified.contractBreaches > 0) {
    return stopped([
      ...checks,
      failed('adapter_contract', `rows=${String(classified.contractBreaches)}`),
    ]);
  }
  const built = buildStateReceipts({
    state,
    scopeEntry,
    profile,
    links,
    windows,
    rows: classified.rows,
    spending: spendingRows,
    donors,
    today: ctx.today,
    now,
  });
  const byChamber = rule === 'election_cycle_by_chamber';
  const totalsMemo = new Map<string, PersonTotals>();
  let negativeTotal = 0;
  /** The person's linked filers of the cycle and the window that reads them. */
  const personWindow = (
    personKey: string,
    cycle: number,
  ): { filerIds: string[]; window: StateWindow | undefined } => {
    const filerIds = links
      .filter((link) => link.personKey === personKey && link.cycle === cycle)
      .map((link) => link.filerId);
    const person = personByKey.get(personKey);
    const group = byChamber && person !== undefined ? seatGroupOf(person) : undefined;
    const window = windows.find(
      (w) =>
        w.cycle === cycle && w.seatGroup === group && filerIds.some((f) => w.filerIds.includes(f)),
    );
    return { filerIds, window };
  };
  const totalsOf = (personKey: string, cycle: number): PersonTotals => {
    const memoKey = JSON.stringify([personKey, cycle]);
    const known = totalsMemo.get(memoKey);
    if (known !== undefined) {
      return known;
    }
    const { filerIds, window } = personWindow(personKey, cycle);
    const totals =
      window === undefined ? NO_TOTALS : personTotals(filerIds, window, classified.rows);
    if (totals.totalCents === null && totals.rows > 0) {
      negativeTotal += 1;
    }
    totalsMemo.set(memoKey, totals);
    return totals;
  };
  // The totals check (D-944): the summaries of the person's linked filers in the window.
  const secondMemo = new Map<string, SecondSource | null>();
  const secondOf = (personKey: string, cycle: number): SecondSource | null => {
    const memoKey = JSON.stringify([personKey, cycle]);
    if (secondMemo.has(memoKey)) {
      return secondMemo.get(memoKey) ?? null;
    }
    const { filerIds, window } = personWindow(personKey, cycle);
    const second = window === undefined ? null : secondSourceSum(filerIds, window, summaries);
    secondMemo.set(memoKey, second);
    return second;
  };
  const secondSourceOf = (personKey: string, cycle: number): StateSecondSource | null => {
    const second = secondOf(personKey, cycle);
    return second === null
      ? null
      : {
          cents: second.cents,
          url:
            profile.reportUrl(second.latest.reportId, second.latest.filerId) ??
            scopeEntry.state_site_url,
        };
  };
  const itemisation = scopeItemisationRule(scopeEntry);
  const unitemisedCentsOf = (personKey: string, cycle: number): number | null =>
    secondOf(personKey, cycle)?.unitemisedCents ?? null;
  const giftFiguresOf =
    adapter.giftFiguresFor === undefined
      ? undefined
      : (personKey: string, cycle: number) => {
          const { filerIds } = personWindow(personKey, cycle);
          return (
            adapter.giftFiguresFor?.(filerIds, {
              unitemisedCents: unitemisedCentsOf(personKey, cycle),
              itemisationThresholdCents: itemisation.itemisation_threshold_cents,
            }) ?? null
          );
        };
  // Filed reports aggregation (DN-230, DN-232): opening, raised, spent, closing cash + period.
  const filedReportStats = { read: filedReportRows.length, balanced: 0, held: 0, superseded: 0 };
  const cycleFiguresMemo = new Map<string, PersonCycleFigures | null>();
  const cycleFiguresOf =
    filedReportRows.length === 0
      ? undefined
      : (personKey: string, cycle: number): PersonCycleFigures | null => {
          const memoKey = JSON.stringify([personKey, cycle]);
          if (cycleFiguresMemo.has(memoKey)) {
            return cycleFiguresMemo.get(memoKey) ?? null;
          }
          const { filerIds, window } = personWindow(personKey, cycle);
          if (window === undefined) {
            cycleFiguresMemo.set(memoKey, null);
            return null;
          }
          const aggregated = aggregateCycleFiledReports(filerIds, window, filedReportRows);
          filedReportStats.held += aggregated.held.length;
          filedReportStats.superseded += aggregated.superseded;
          if (aggregated.figures !== null) {
            filedReportStats.balanced += aggregated.figures.reportIds.length;
          }
          cycleFiguresMemo.set(memoKey, aggregated.figures);
          return aggregated.figures;
        };
  // Fallback total_spent_cents from expenditureTotals when filedReports did not provide one.
  const totalSpentCentsOf =
    expenditureReads === null && filedReportRows.length === 0
      ? undefined
      : (personKey: string, cycle: number): number | null => {
          if (expenditureReads === null) return null;
          const { filerIds, window } = personWindow(personKey, cycle);
          if (window === undefined) return null;
          const read = expenditureReads.find((entry) => entry.window === window);
          return read === undefined
            ? null
            : personSpentFromExpenditureTotals(filerIds, window, read.totals);
        };
  // Per-person no-report register marks (DN-231): validated and matched to unlinked persons by
  // normalized name + cycle. Marks that fail validation (e.g. KY exempt > $5,000) are held.
  const noReportStats = { read: rawNoReportMarks.length, accepted: 0, held: 0 };
  const validMarksByNameCycle = new Map<string, StateNoReportRegisterMark[]>();
  const heldMarksByNameCycle = new Map<string, StateNoReportRegisterMark[]>();
  for (const mark of rawNoReportMarks) {
    const keyName = nameKey(mark.candidateName, null);
    const verdict = validateNoReportMark(mark);
    if (!verdict.ok) {
      noReportStats.held += 1;
      if (keyName !== null) {
        const k = `${keyName}|${String(mark.cycle)}`;
        const list = heldMarksByNameCycle.get(k) ?? [];
        list.push(mark);
        heldMarksByNameCycle.set(k, list);
      }
      continue;
    }
    noReportStats.accepted += 1;
    if (keyName !== null) {
      const k = `${keyName}|${String(mark.cycle)}`;
      const list = validMarksByNameCycle.get(k) ?? [];
      list.push(verdict.mark);
      validMarksByNameCycle.set(k, list);
    }
  }
  const partyClassFiled = Object.values(profile.classes).includes('party_caucus');
  const jurisdictionByKey = new Map(jurisdictions.map((jur) => [jur.source_key, jur]));
  const localThresholds = loadLocalFundingThresholds().filter(
    (item) => item.state === stateOfScope(state),
  );
  const localNoReportFor = (personKey: string): StateNoReport | null => {
    if (filerById.size === 0 || localThresholds.length === 0) return null;
    const person = personByKey.get(personKey);
    if (person?.jurisdictionKey === undefined || person.jurisdictionKey === null) {
      return null;
    }
    const jur = jurisdictionByKey.get(person.jurisdictionKey);
    if (jur?.kind === undefined) {
      return null;
    }
    return resolveLocalNoReport(
      {
        state: stateOfScope(state),
        officeKind: jur.kind,
        population: jur.population ?? null,
        lookedUpInRegister: true,
      },
      localThresholds,
    );
  };
  const hasRegisterMarks = rawNoReportMarks.length > 0;
  const hasLocalThresholds = filerById.size > 0 && localThresholds.length > 0;
  const noReportOf =
    !hasRegisterMarks && !hasLocalThresholds
      ? undefined
      : (personKey: string, cycle: number): StateNoReport | null => {
          const person = personByKey.get(personKey);
          if (person === undefined) return null;
          if (hasRegisterMarks) {
            const keyName =
              nameKey(person.firstName, person.lastName) ?? nameKey(person.name, null);
            if (keyName !== null) {
              const k = `${keyName}|${String(cycle)}`;
              if ((heldMarksByNameCycle.get(k)?.length ?? 0) > 0) {
                return null;
              }
              const matches = validMarksByNameCycle.get(k) ?? [];
              if (matches.length === 1) {
                return resolvePersonNoReport({ registerMark: matches[0] }).noReport;
              }
            }
          }
          const statutoryFallback = hasLocalThresholds ? localNoReportFor(personKey) : null;
          return resolvePersonNoReport({ registerMark: null, statutoryFallback }).noReport;
        };
  const { personCycles, racesPending } = buildStatePersonCycles({
    state,
    rule,
    persons,
    links,
    termYears: profile.termYears,
    statewideTermYears: profile.statewideTermYears ?? null,
    totalsOf,
    partyClassFiled,
    secondSourceOf,
    unitemisedCentsOf,
    ...(giftFiguresOf === undefined ? {} : { giftFiguresOf }),
    ...(cycleFiguresOf === undefined ? {} : { cycleFiguresOf }),
    ...(totalSpentCentsOf === undefined ? {} : { totalSpentCentsOf }),
    ...(noReportOf === undefined ? {} : { noReportOf }),
    itemisationThresholdCents: itemisation.itemisation_threshold_cents,
    now,
  });
  const agreementQueue: StateAgreementQueueFile = personCycles
    .filter((row) => row.totals_agreement === 'conflict')
    .map((row) => ({
      personKey: row.person_key,
      cycle: row.cycle,
      totalReceiptsCents: row.total_receipts_cents ?? 0,
      secondSourceCents: row.second_source_cents ?? 0,
      reportIds: [...(secondOf(row.person_key, row.cycle)?.reportIds ?? [])],
    }))
    .sort(
      (a, b) =>
        (a.personKey < b.personKey ? -1 : a.personKey > b.personKey ? 1 : 0) || a.cycle - b.cycle,
    );
  const financeLinks = stateFinanceLinks(state, links, now);
  const { entities, names } = stateDonorEntities(table, state);
  // PIPE-money-topics steps 2b and 8b: rule P over the reviewed donors, and the match report.
  const topicFiles = ready.topicFiles();
  const previousTopics = await previousTopicOutput(ctx, state);
  const rubric = { blocks: topicFiles.blocks, issueIds: topicFiles.issueIds };
  const topics = await stateTopicStep(
    state,
    table.donors,
    rubric,
    topicFiles.decisions,
    topicFiles.identityTerms,
    topicPages(ctx),
    { now, previousLinks: previousTopics.links, previousQueues: previousTopics.queues },
  );
  const topicMatch = matchReport(state, topics.donors, rubric, topics.queues, topics.links, now);
  const periods = new Map<
    number,
    { summaryThrough: string | null; spendingThrough: string | null }
  >();
  for (const window of windows) {
    const period = periods.get(window.cycle) ?? { summaryThrough: null, spendingThrough: null };
    for (const row of classified.rows) {
      if (
        inStateWindow(window, row.filerId, row.date) &&
        (period.summaryThrough === null || row.date > period.summaryThrough)
      ) {
        period.summaryThrough = row.date;
      }
    }
    for (const row of spendingRows) {
      if (
        row.date !== null &&
        inStateWindow(window, row.filerId, row.date) &&
        (period.spendingThrough === null || row.date > period.spendingThrough)
      ) {
        period.spendingThrough = row.date;
      }
    }
    if (spendingRead && period.spendingThrough === null) {
      period.spendingThrough = window.to < ctx.today ? window.to : ctx.today;
    }
    periods.set(window.cycle, period);
  }
  const scopeRow = stateScopeRow({ state, entry: scopeEntry, personCycles, periods, now });

  // The category breakdowns of each covered person window and the scope's split (D-946).
  const categorised = withReviewedCategories(classified.rows, donorCategoryIndex(table));
  const rowsOfWindow = (filerIds: readonly string[], window: StateWindow): ClassifiedRow[] => {
    const filers = new Set(filerIds);
    return categorised.filter(
      (row) => filers.has(row.filerId) && inStateWindow(window, row.filerId, row.date),
    );
  };
  const receiptOf = (rows: readonly ClassifiedRow[]): string => {
    const latest = latestDatedRow(rows);
    return latest === null
      ? scopeEntry.state_site_url
      : (profile.reportUrl(latest.reportId, latest.filerId) ?? scopeEntry.state_site_url);
  };
  const breakdowns: BMoneyCategoryBreakdown[] = [];
  const breakdownCounts: Record<string, number> = {
    individuals: 0,
    committees: 0,
    withheld_few_contributors: 0,
    withheld_no_count: 0,
    below_zero: 0,
  };
  let unknownCodes = 0;
  // A local scope's breakdowns are not written yet (a loader before CAMPAIGN_FIGURES_REVISION refuses
  // them): its covered person windows are counted as withheld.
  const breakdownScope = !isLocalScope(state);
  if (!breakdownScope) {
    breakdownCounts['withheld_local_scope'] = personCycles.filter(
      (row) => row.coverage === 'covered',
    ).length;
  }
  for (const personCycle of breakdownScope ? personCycles : []) {
    if (personCycle.coverage !== 'covered') continue;
    const { filerIds, window } = personWindow(personCycle.person_key, personCycle.cycle);
    if (window === undefined) continue;
    const rows = rowsOfWindow(filerIds, window);
    const cells = stateCells(rows, scheme);
    unknownCodes += cells.unknownCodes;
    if (cells.individuals?.kind === 'negative' || cells.committees === 'negative') {
      breakdownCounts['below_zero'] = (breakdownCounts['below_zero'] ?? 0) + 1;
    }
    const written = stateBreakdownRows({
      scope: state,
      cycle: personCycle.cycle,
      personKey: personCycle.person_key,
      cells,
      schemeVersion: donorFiles.scheme.scheme_version,
      sourceUrl: {
        individuals: receiptOf(rows.filter((row) => row.category === 'individual')),
        committees: receiptOf(
          rows.filter((row) => row.category === 'organisation' || row.category === 'party_caucus'),
        ),
      },
      checkedAt: now,
    });
    for (const row of written) {
      const key = row.withheld === null ? row.givers : `withheld_${row.withheld}`;
      breakdownCounts[key] = (breakdownCounts[key] ?? 0) + 1;
    }
    breakdowns.push(...written);
  }
  breakdowns.sort((a, b) =>
    a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
  );
  const perCycle = new Map<number, CycleMethodCents>();
  for (const window of windows) {
    const known = perCycle.get(window.cycle);
    const committees = committeeCentsOf(rowsOfWindow(window.filerIds, window), scheme);
    perCycle.set(window.cycle, {
      cycle: window.cycle,
      individuals: individualCents.get(window.cycle) ?? NO_CENTS,
      committees: {
        review: (known?.committees.review ?? 0) + committees.review,
        none: (known?.committees.none ?? 0) + committees.none,
      },
    });
  }
  // Step 4b: the linked filers' spending lines by purpose.
  const spending = buildStateSpendingLines({
    scope: state,
    profile,
    stateSiteUrl: scopeEntry.state_site_url,
    reads: expenditureReads,
    purposeMap,
    now,
  });
  const split = stateCategorySplit([...perCycle.values()]).filter((entry) =>
    (scopeRow?.cycles ?? []).includes(entry.cycle),
  );
  const scopes =
    scopeRow === null ? [] : [{ ...scopeRow, category_split: split.length > 0 ? split : null }];

  // Step 5: checks.
  const offHost = [
    ...[...built.receipts, ...breakdowns, ...spending.lines, ...spending.payees]
      .filter((row) => !hostAllowed(row.source_url, scopeEntry.official_hosts))
      .map((row) => row.source_key),
    ...[...personCycles, ...spending.lines]
      .filter(
        (row) =>
          row.second_source_url !== null &&
          !hostAllowed(row.second_source_url, scopeEntry.official_hosts),
      )
      .map((row) => row.source_key),
  ];
  checks.push(
    offHost.length === 0
      ? passed('source_url_host')
      : failed('source_url_host', offHost.slice(0, DETAIL_KEYS).join(' ')),
  );
  const rowFiles = [
    { file: FILES.entities, rows: entities, schema: BDonorEntitySchema },
    { file: FILES.names, rows: names, schema: BDonorEntityNameSchema },
    { file: FILES.links, rows: financeLinks, schema: BFinanceFilerLinkSchema },
    { file: FILES.receipts, rows: built.receipts, schema: BMoneyReceiptSchema },
    { file: FILES.personCycles, rows: personCycles, schema: BMoneyPersonCycleSchema },
    { file: FILES.scopes, rows: scopes, schema: BMoneyScopeSchema },
    { file: FILES.breakdowns, rows: breakdowns, schema: BMoneyCategoryBreakdownSchema },
    { file: FILES.topicLinks, rows: topics.links, schema: BEntityTopicLinkSchema },
    { file: FILES.labelChanges, rows: topics.changes, schema: BLabelChangeSchema },
    { file: FILES.spendingLines, rows: spending.lines, schema: BMoneySpendingLineSchema },
    { file: FILES.spendingPayees, rows: spending.payees, schema: BMoneySpendingPayeeSchema },
  ] as const;
  const schemaFailures = rowSchemaFailures(rowFiles);
  checks.push(
    schemaFailures.length === 0
      ? passed('row_schema')
      : failed('row_schema', schemaFailures.slice(0, DETAIL_KEYS).join(' ')),
  );
  const personal = personalDataHits(rowFiles);
  checks.push(
    personal.length === 0
      ? passed('personal_data')
      : failed('personal_data', personal.slice(0, DETAIL_KEYS).join(' ')),
  );
  checks.push(
    personCycles.length === 0
      ? failed('state_scope_empty', 'no person cycle')
      : passed('state_scope_empty'),
  );
  const blocking: readonly string[] = [
    ...BLOCKING_CHECKS,
    ...(failOnUnusedLinks ? [REVIEWED_LINKS_UNUSED_CHECK] : []),
  ];
  if (checks.some((check) => !check.passed && blocking.some((name) => name === check.name))) {
    return stopped(checks);
  }

  // Step 7: the report and the queue.
  const queue: StateLinkQueueItem[] = used.queue;
  const report: StateRunReport = {
    state,
    adapter: entry.id,
    run_id: ctx.runId,
    table_sha256: table.sha256,
    persons: countBy(persons, (p) => p.role, ['officeholder', 'candidate', 'both']),
    proposals: countBy(proposals, (p) => p.outcome, [
      'proposed',
      'given_name_disagrees',
      'office_unconfirmed',
      'ambiguous',
      'unique_name_match',
    ]),
    queue: countBy(
      queue,
      (item) => item.kind,
      USED_LINK_COUNTS.filter((k) => k.startsWith('state_')),
    ),
    links_used: countBy(links, (link) => link.method, ['state_rule', 'name_match', 'auto_link']),
    link_cycle_invalid: used.counts['link_cycle_invalid'] ?? 0,
    link_cycle_missing: used.counts['link_cycle_missing'] ?? 0,
    link_person_absent: linkPersonAbsent,
    link_recovered_without_office: linkRecoveredWithoutOffice,
    rows_read: adapterReport.rowsRead,
    rows_by_category: countBy(classified.rows, (row) => row.category, [
      'organisation',
      'party_caucus',
      'individual',
      'self',
      'unclassified',
    ]),
    rows_dropped: Object.fromEntries(
      [...adapterReport.rowsDropped]
        .sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0))
        .map((row) => [row.reason, row.count]),
    ),
    duplicates_removed: adapterReport.duplicatesRemoved,
    unnamed_org: { rows: built.unnamedOrgRows, cents: built.unnamedOrgCents },
    below_floor: built.belowFloor,
    negative_total: negativeTotal,
    receipts: countBy(built.receipts, (row) => row.channel, ['state_direct', 'state_ie']),
    person_cycles: countBy(personCycles, (row) => row.coverage, [
      'covered',
      'no_report',
      'race_pending',
    ]),
    races_pending: racesPending.length,
    requests: adapterReport.requests,
    category_breakdowns: breakdownCounts,
    category_unknown_codes: unknownCodes,
    totals_agreement: countBy(personCycles, (row) => row.totals_agreement ?? 'none', [
      'agrees',
      'conflict',
      'no_second_source',
    ]),
    summary_rows: { ...summaryCounts },
    spending_lines: spending.report,
    ...(filedReportStats.read > 0 ? { filed_reports: filedReportStats } : {}),
    ...(noReportStats.read > 0 ? { no_report_marks: noReportStats } : {}),
    ...(publishedGiftsStats !== null ? { published_gifts: publishedGiftsStats } : {}),
  };

  // Step 6: write, rows sorted by source_key, keys in schema order (the schema's parse).
  const files: { name: string; rows: number; sha256: string }[] = [
    await writeStageRows(opts.out, FILES.entities, BDonorEntitySchema, entities),
    await writeStageRows(opts.out, FILES.names, BDonorEntityNameSchema, names),
    await writeStageRows(opts.out, FILES.links, BFinanceFilerLinkSchema, financeLinks),
    await writeStageRows(opts.out, FILES.receipts, BMoneyReceiptSchema, built.receipts),
    await writeStageRows(opts.out, FILES.personCycles, BMoneyPersonCycleSchema, personCycles),
    await writeStageRows(opts.out, FILES.scopes, BMoneyScopeSchema, scopes),
    await writeStageRows(opts.out, FILES.breakdowns, BMoneyCategoryBreakdownSchema, breakdowns),
    await writeStageRows(opts.out, FILES.topicLinks, BEntityTopicLinkSchema, topics.links),
    await writeStageRows(opts.out, FILES.labelChanges, BLabelChangeSchema, topics.changes),
    await writeStageRows(opts.out, FILES.spendingLines, BMoneySpendingLineSchema, spending.lines),
    await writeStageRows(
      opts.out,
      FILES.spendingPayees,
      BMoneySpendingPayeeSchema,
      spending.payees,
    ),
  ];
  const { out } = opts;
  if (out.writeJson === undefined) {
    throw new Error('the stage writer has no JSON writer');
  }
  files.push(
    await out.writeJson(QUEUE_FILE, queue, StateLinkQueueFileSchema),
    await out.writeJson(AGREEMENT_QUEUE_FILE, agreementQueue, StateAgreementQueueFileSchema),
    await out.writeJson(REPORT_FILE, report, StateRunReportSchema),
    await out.writeJson(STATE_TOPIC_QUEUE_FILE, topics.queues, StateTopicQueuesSchema),
    await out.writeJson(STATE_TOPIC_MATCH_FILE, topicMatch, StateTopicMatchReportSchema),
    await out.writeJson(
      SPENDING_AGREEMENT_QUEUE_FILE,
      spending.queue,
      StateSpendingAgreementQueueSchema,
    ),
  );
  const peopleLinked = new Set(links.map((link) => link.personKey)).size;
  const peopleWithTotals = new Set(
    personCycles
      .filter(
        (row) =>
          row.total_receipts_cents !== null ||
          row.total_spent_cents !== null ||
          row.cash_on_hand_cents !== null,
      )
      .map((row) => row.person_key),
  ).size;
  ctx.log.info('money_state.state_totals', {
    state,
    peopleLinked,
    peopleWithTotals,
    filedReportsRead: filedReportStats.read,
    filedReportsBalanced: filedReportStats.balanced,
    noReportMarksRead: noReportStats.read,
    noReportMarksAccepted: noReportStats.accepted,
  });
  ctx.log.info('money_state.totals_check', {
    state,
    agrees: report.totals_agreement['agrees'] ?? 0,
    conflict: report.totals_agreement['conflict'] ?? 0,
    noSecondSource: report.totals_agreement['no_second_source'] ?? 0,
    summaryRows: summaryCounts.kept,
  });
  ctx.log.info('money_state.spending', {
    state,
    read: spending.report.read,
    rows: spending.report.rows.kept,
    lines: spending.lines.length,
    payees: spending.payees.length,
    filedCode: spending.report.lines_by_basis.filed_code,
    purposeMap: spending.report.lines_by_basis.purpose_map,
    none: spending.report.lines_by_basis.none,
    agrees: spending.report.filers_by_agreement.agrees,
    conflict: spending.report.filers_by_agreement.conflict,
    noSecondSource: spending.report.filers_by_agreement.no_second_source,
  });
  ctx.log.info('money_state.topics', {
    state,
    hits: topics.report.hits,
    droppedByExclusion: topics.report.droppedByExclusion,
    skippedPersonal: topics.report.skippedPersonal,
    withdrawnWithoutBasis: topics.report.withdrawnWithoutBasis,
    grounded: topics.report.groundings.grounded,
    ungrounded: topics.report.groundings.ungrounded,
    copyMissing: topics.report.groundings.copy_missing + topics.report.groundings.copy_hash_differs,
    links: topics.links.length,
    matched: topicMatch.matched,
  });
  return { files, checks, datasets: { ...adapterReport.datasets } };
}

function makeStage(
  depsOf: () => MoneyStateDeps,
  onResult: (result: StageResult) => void = () => undefined,
): StageModule {
  const initial = depsOf();
  return {
    id: STAGE_ID,
    milestone: 16,
    blockingChecks: initial.failOnUnusedLinks
      ? [...BLOCKING_CHECKS, REVIEWED_LINKS_UNUSED_CHECK]
      : BLOCKING_CHECKS,
    states: () => Promise.resolve(reviewedStates(depsOf())),
    async run(ctx, state, opts) {
      const ready = precondition(state, depsOf());
      if ('reason' in ready) {
        throw new MoneyStateRefusedError(ready.reason);
      }
      const deps = depsOf();
      const result = await buildState(
        ctx,
        state,
        opts,
        ready,
        deps.categoryFiles ?? (() => loadCategoryFiles()),
        (deps.purposeMap ?? (() => loadStatePurposeMap(deps.repoRoot)))(),
        deps.failOnUnusedLinks === true,
      );
      onResult(result);
      return result;
    },
  };
}

/** Stage `s07-money-state` over the registered adapters and the repository's data files. */
export const moneyStateStage: StageModule = makeStage(() => resolveDeps(undefined));

/**
 * One state's run: refused (one `money_state.refused` line, nothing read, fetched or written), or
 * run through the runner's semantics, `written` when its output was committed.
 */
export async function runMoneyState(
  ctx: RunContext,
  state: string,
  deps?: Partial<MoneyStateDeps>,
): Promise<MoneyStateResult> {
  const resolved = resolveDeps(deps);
  const ready = precondition(state, resolved);
  if ('reason' in ready) {
    ctx.log.warn('money_state.refused', { state, reason: ready.reason });
    return { outcome: 'refused', reason: ready.reason, result: null };
  }
  let result: StageResult | null = null;
  const stage = makeStage(
    () => resolved,
    (value) => {
      result = value;
    },
  );
  const run = await runStage(stage, ctx, [state], { dryRun: ctx.bucket.dryRun });
  const status = run.summaries[0]?.status;
  return { outcome: status === 'done' ? 'written' : 'failed', reason: null, result };
}

/**
 * `money-state --state <ST|all>`: one state exits 0 when written and 1 when refused or failed;
 * `all` runs every reviewed state in ascending order, one state's failure never stopping another,
 * exits 0 with `money_state.none_reviewed` when none is reviewed and 1 when any state failed.
 */
export async function moneyStateCommand(
  ctx: RunContext,
  args: { state: string },
  deps?: Partial<MoneyStateDeps>,
): Promise<number> {
  const resolved = resolveDeps(deps);
  if (args.state !== 'all') {
    const outcome = await runMoneyState(ctx, args.state, resolved);
    return outcome.outcome === 'written' ? 0 : 1;
  }
  const states = reviewedStates(resolved);
  if (states.length === 0) {
    ctx.log.info('money_state.none_reviewed', {});
    return 0;
  }
  let anyFailed = false;
  for (const state of states) {
    try {
      const outcome = await runMoneyState(ctx, state, resolved);
      anyFailed ||= outcome.outcome !== 'written';
    } catch (error) {
      anyFailed = true;
      ctx.log.error('money_state.failed', { state, errorClass: errorClass(error) });
    }
  }
  return anyFailed ? 1 : 0;
}

// Deterministic national filing-authority & candidate-route reconciliation report.
//
// Compares every jurisdiction in scope — all 50 states + DC, federal (`US`), and all 5 U.S.
// territories (`AS`, `GU`, `MP`, `PR`, `VI`) — against registered filing adapters, eligible
// snapshot-only inputs, election-authority crawl registry entries, and source-register schedules.
// Never silently hides uncovered jurisdictions, missing election-authority entries, or unscheduled
// hourly filing sources: every gap receives an explicit route class, disposition, and next action.
import type { CrawlRegistryEntry } from '../crawl/registry-schema.ts';
import type { SnapshotSource, SourceEntry } from '../lib/data-files.ts';
import { PIPELINE_STATES, PIPELINE_TERRITORIES } from '../lib/states.ts';
import type { FilingAdapter } from './types.ts';

export type CandidateRouteClass =
  | 'direct_adapter'
  | 'notice_or_local_only'
  | 'snapshot_only'
  | 'registry_candidate_pages_only'
  | 'registry_site_without_list_pages'
  | 'no_route';

export type JurisdictionReconciliationRow = {
  readonly code: string;
  readonly name: string;
  readonly scope: 'state_or_dc' | 'federal' | 'territory';
  readonly routeClass: CandidateRouteClass;
  readonly adapterIds: readonly string[];
  readonly directAdapterIds: readonly string[];
  readonly noticeAdapterIds: readonly string[];
  readonly localOnlyAdapterIds: readonly string[];
  readonly snapshotOnlyIds: readonly string[];
  readonly blockedSnapshotIds: readonly string[];
  readonly electionAuthorityCount: number;
  readonly candidateListPageCount: number;
  readonly calendarPageCount: number;
  readonly noticePageCount: number;
  readonly hasElectionAuthorityEntry: boolean;
  readonly unscheduledHourlySourceIds: readonly string[];
  readonly disposition: string;
  readonly nextAction: string;
};

export type UnscheduledHourlySourceGap = {
  readonly id: string;
  readonly state: string | null;
  readonly publisher: string;
  readonly scheduleKind: 'none' | 'by_hand';
  readonly reason: string;
  readonly disposition: string;
};

export type FilingCoverageReconciliationReport = {
  readonly statesAndDc: readonly JurisdictionReconciliationRow[];
  readonly federal: JurisdictionReconciliationRow;
  readonly territories: readonly JurisdictionReconciliationRow[];
  readonly missingElectionAuthorityStates: readonly string[];
  readonly uncoveredDirectAdapterJurisdictions: readonly string[];
  readonly noticeOrLocalOnlyJurisdictions: readonly string[];
  readonly snapshotOnlyJurisdictions: readonly string[];
  readonly registryCandidatePagesOnlyJurisdictions: readonly string[];
  readonly registrySiteWithoutListPagesJurisdictions: readonly string[];
  readonly unscheduledHourlySources: readonly UnscheduledHourlySourceGap[];
  readonly totals: {
    readonly statesAndDc: number;
    readonly territories: number;
    readonly electionAuthorityCoveredStates: number;
    readonly directAdapterStates: number;
    readonly noticeOrLocalOnlyStates: number;
    readonly snapshotOnlyStates: number;
    readonly registryCandidatePagesOnlyStates: number;
    readonly registrySiteWithoutListPagesStates: number;
    readonly noRouteStates: number;
  };
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isNoticeAdapter(adapter: FilingAdapter): boolean {
  return adapter.id.endsWith('-notices');
}

function sourceStateCode(entry: SourceEntry): string | null {
  if (entry.state !== undefined) {
    return entry.state;
  }
  const match = /^([a-z]{2})-/.exec(entry.id);
  return match?.[1] !== undefined ? match[1].toUpperCase() : null;
}

function buildDispositionAndAction(input: {
  readonly code: string;
  readonly scope: 'state_or_dc' | 'federal' | 'territory';
  readonly routeClass: CandidateRouteClass;
  readonly hasElectionAuthorityEntry: boolean;
  readonly unscheduledHourlySourceIds: readonly string[];
  readonly snapshotOnlyIds: readonly string[];
  readonly candidateListPageCount: number;
}): { readonly disposition: string; readonly nextAction: string } {
  const unscheduledNote =
    input.unscheduledHourlySourceIds.length > 0
      ? ` Unscheduled hourly source gap: ${input.unscheduledHourlySourceIds.join(', ')}.`
      : '';

  if (input.scope === 'territory') {
    if (input.routeClass === 'no_route') {
      return {
        disposition: `Territory ${input.code} has no direct candidate filing adapter, snapshot-only input, or election-authority crawl entry.`,
        nextAction: `Keep ${input.code} tracked explicitly under territorial electoral coverage; onboard official election authority terms and candidate directory under its own access policy.`,
      };
    }
    return {
      disposition: `Territory ${input.code} has partial route (${input.routeClass}).${unscheduledNote}`,
      nextAction: `Verify end-to-end territory candidate discovery and filing observation coverage for ${input.code}.`,
    };
  }

  if (input.scope === 'federal') {
    return {
      disposition: `Federal candidate path covered by direct adapters.${unscheduledNote}`,
      nextAction:
        'Keep Form 2 and committee filing observations joined against state ballot-qualification lists without conflating fundraising leads with ballot status.',
    };
  }

  if (!input.hasElectionAuthorityEntry) {
    return {
      disposition: `${input.code} is missing an election-authority crawl registry entry (route class: ${input.routeClass}).${unscheduledNote}`,
      nextAction: `Register ${input.code}'s official election authority in data/crawl-registries/election-authorities.yaml and verify discovery crawl coverage alongside any existing filing adapter.`,
    };
  }

  switch (input.routeClass) {
    case 'direct_adapter':
      return {
        disposition: `${input.code} has at least one direct statewide or local filing adapter and election-authority registry coverage.${unscheduledNote}`,
        nextAction:
          'Reconcile every contest, municipal clerk, primary, petition, retention, recall, and write-in route independently rather than treating one adapter as statewide complete.',
      };
    case 'notice_or_local_only':
      return {
        disposition: `${input.code} currently relies on notice-based or local-only adapters under static rules.${unscheduledNote}`,
        nextAction:
          'Match every notice to issuer, dated list, and outcome; supply permitted alternatives or manual review tasks for restricted publishers.',
      };
    case 'snapshot_only': {
      const maNote =
        input.code === 'MA'
          ? ' Preserve Massachusetts private-contact restrictions at every parse/review step.'
          : '';
      return {
        disposition: `${input.code} has zero direct filing adapters and relies on ${String(input.snapshotOnlyIds.length)} snapshot-only input(s) (${input.snapshotOnlyIds.join(', ')}).${unscheduledNote}`,
        nextAction: `Trace archived lists into a permitted parser or assigned review with observed-row and changed-row proof; a stored file alone does not establish candidate coverage.${maNote}`,
      };
    }
    case 'registry_candidate_pages_only':
      return {
        disposition: `${input.code} has zero direct filing adapters and zero snapshot-only inputs, with ${String(input.candidateListPageCount)} tagged candidate-list page(s) in election-authorities.yaml.${unscheduledNote}`,
        nextAction:
          'Bind watched page change events to the exact office and contest revision, attach a reader or review receipt, and prevent local pages from being overcredited as statewide coverage.',
      };
    case 'registry_site_without_list_pages':
      return {
        disposition: `${input.code} has zero direct filing adapters, zero snapshot-only inputs, and no explicitly tagged candidate-list pages in election-authorities.yaml.${unscheduledNote}`,
        nextAction:
          input.code === 'IN'
            ? 'Resolve the explicit in-sos schedule gap (respecting publisher terms), audit planned jurisdiction readers, and attach state/local candidate certifiers with jurisdiction keys and review routes.'
            : 'Audit planned jurisdiction readers first; attach the state candidate directory and local certifiers with jurisdiction keys, due dates, and a parser or review route.',
      };
    case 'no_route':
      return {
        disposition: `${input.code} has no filing adapter, no snapshot-only source, and no election-authority registry entry.${unscheduledNote}`,
        nextAction:
          'Register official election authorities, verify access terms, and establish a direct filing reader or assigned review route.',
      };
  }
}

export type ReconcileFilingCoverageInput = {
  readonly adapters: readonly FilingAdapter[];
  readonly snapshots: readonly SnapshotSource[];
  readonly electionAuthorities: readonly CrawlRegistryEntry[];
  readonly sources?: readonly SourceEntry[];
  readonly localOnly?: ReadonlySet<string>;
};

/**
 * Pure: builds a deterministic reconciliation inventory comparing all 51 state/DC jurisdictions,
 * federal (`US`), and all 5 U.S. territories (`AS`, `GU`, `MP`, `PR`, `VI`) against registered
 * filing adapters, snapshot-only inputs, election-authority crawl entries, and source schedules.
 */
export function reconcileFilingAuthorityCoverage(
  input: ReconcileFilingCoverageInput,
): FilingCoverageReconciliationReport {
  const adapterIds = new Set(input.adapters.map((adapter) => adapter.id));
  const localOnly = input.localOnly ?? new Set<string>();

  const adaptersByCode = new Map<string, FilingAdapter[]>();
  for (const adapter of input.adapters) {
    const list = adaptersByCode.get(adapter.state) ?? [];
    list.push(adapter);
    adaptersByCode.set(adapter.state, list);
  }

  const snapshotsByCode = new Map<string, SnapshotSource[]>();
  for (const snap of input.snapshots) {
    if (adapterIds.has(snap.source)) {
      continue;
    }
    const list = snapshotsByCode.get(snap.state) ?? [];
    list.push(snap);
    snapshotsByCode.set(snap.state, list);
  }

  const authoritiesByCode = new Map<string, CrawlRegistryEntry[]>();
  for (const entry of input.electionAuthorities) {
    const list = authoritiesByCode.get(entry.state) ?? [];
    list.push(entry);
    authoritiesByCode.set(entry.state, list);
  }

  const unscheduledHourlySources: UnscheduledHourlySourceGap[] = [];
  const unscheduledByCode = new Map<string, string[]>();
  for (const source of input.sources ?? []) {
    if (source.cadence !== 'hourly_in_filing_window') {
      continue;
    }
    if (source.schedule === undefined || 'cron' in source.schedule) {
      continue;
    }
    const state = sourceStateCode(source);
    const scheduleKind: 'none' | 'by_hand' = 'none' in source.schedule ? 'none' : 'by_hand';
    const reason = 'none' in source.schedule ? source.schedule.none : source.schedule.by_hand;
    const disposition =
      scheduleKind === 'none'
        ? `Uncovered hourly filing list (${source.id}): requires permitted publisher route or assigned manual owner.`
        : `Manual hourly filing path (${source.id}): retain manual owner, last comparable receipt, and next due date without violating host terms.`;
    unscheduledHourlySources.push({
      id: source.id,
      state,
      publisher: source.publisher,
      scheduleKind,
      reason,
      disposition,
    });
    if (state !== null) {
      const list = unscheduledByCode.get(state) ?? [];
      list.push(source.id);
      unscheduledByCode.set(state, list);
    }
  }
  unscheduledHourlySources.sort((a, b) => byteOrder(a.id, b.id));

  const buildRow = (
    code: string,
    name: string,
    scope: 'state_or_dc' | 'federal' | 'territory',
  ): JurisdictionReconciliationRow => {
    const adapters = [...(adaptersByCode.get(code) ?? [])].sort((a, b) => byteOrder(a.id, b.id));
    const noticeAdapterIds = adapters.filter(isNoticeAdapter).map((a) => a.id);
    const localOnlyAdapterIds = adapters
      .filter((a) => !isNoticeAdapter(a) && localOnly.has(a.id))
      .map((a) => a.id);
    const directAdapterIds = adapters
      .filter((a) => !isNoticeAdapter(a) && !localOnly.has(a.id))
      .map((a) => a.id);

    const snaps = [...(snapshotsByCode.get(code) ?? [])].sort((a, b) =>
      byteOrder(a.source, b.source),
    );
    const snapshotOnlyIds = snaps.filter((s) => s.blocked !== true).map((s) => s.source);
    const blockedSnapshotIds = snaps.filter((s) => s.blocked === true).map((s) => s.source);

    const authorities = authoritiesByCode.get(code) ?? [];
    let candidateListPageCount = 0;
    let calendarPageCount = 0;
    let noticePageCount = 0;
    for (const auth of authorities) {
      for (const page of auth.pages) {
        if (page.page_kind === 'candidate_list_page') candidateListPageCount += 1;
        else if (page.page_kind === 'calendar') calendarPageCount += 1;
        else if (page.page_kind === 'notice') noticePageCount += 1;
      }
    }

    let routeClass: CandidateRouteClass;
    if (directAdapterIds.length > 0) {
      routeClass = 'direct_adapter';
    } else if (adapters.length > 0) {
      routeClass = 'notice_or_local_only';
    } else if (snapshotOnlyIds.length > 0) {
      routeClass = 'snapshot_only';
    } else if (candidateListPageCount > 0) {
      routeClass = 'registry_candidate_pages_only';
    } else if (authorities.length > 0) {
      routeClass = 'registry_site_without_list_pages';
    } else {
      routeClass = 'no_route';
    }

    const unscheduledIds = [...(unscheduledByCode.get(code) ?? [])].sort(byteOrder);
    const { disposition, nextAction } = buildDispositionAndAction({
      code,
      scope,
      routeClass,
      hasElectionAuthorityEntry: authorities.length > 0,
      unscheduledHourlySourceIds: unscheduledIds,
      snapshotOnlyIds,
      candidateListPageCount,
    });

    return {
      code,
      name,
      scope,
      routeClass,
      adapterIds: adapters.map((a) => a.id),
      directAdapterIds,
      noticeAdapterIds,
      localOnlyAdapterIds,
      snapshotOnlyIds,
      blockedSnapshotIds,
      electionAuthorityCount: authorities.length,
      candidateListPageCount,
      calendarPageCount,
      noticePageCount,
      hasElectionAuthorityEntry: authorities.length > 0,
      unscheduledHourlySourceIds: unscheduledIds,
      disposition,
      nextAction,
    };
  };

  const statesAndDc = [...PIPELINE_STATES]
    .sort((a, b) => byteOrder(a.code, b.code))
    .map((state) => buildRow(state.code, state.name, 'state_or_dc'));

  const federal = buildRow('US', 'United States (Federal)', 'federal');

  const territories = [...PIPELINE_TERRITORIES]
    .sort((a, b) => byteOrder(a.code, b.code))
    .map((territory) => buildRow(territory.code, territory.name, 'territory'));

  const missingElectionAuthorityStates = statesAndDc
    .filter((row) => !row.hasElectionAuthorityEntry)
    .map((row) => row.code);

  const uncoveredDirectAdapterJurisdictions = statesAndDc
    .filter((row) => row.adapterIds.length === 0)
    .map((row) => row.code);

  const noticeOrLocalOnlyJurisdictions = statesAndDc
    .filter((row) => row.routeClass === 'notice_or_local_only')
    .map((row) => row.code);

  const snapshotOnlyJurisdictions = statesAndDc
    .filter((row) => row.routeClass === 'snapshot_only')
    .map((row) => row.code);

  const registryCandidatePagesOnlyJurisdictions = statesAndDc
    .filter((row) => row.routeClass === 'registry_candidate_pages_only')
    .map((row) => row.code);

  const registrySiteWithoutListPagesJurisdictions = statesAndDc
    .filter((row) => row.routeClass === 'registry_site_without_list_pages')
    .map((row) => row.code);

  const countByClass = (cls: CandidateRouteClass) =>
    statesAndDc.filter((row) => row.routeClass === cls).length;

  return {
    statesAndDc,
    federal,
    territories,
    missingElectionAuthorityStates,
    uncoveredDirectAdapterJurisdictions,
    noticeOrLocalOnlyJurisdictions,
    snapshotOnlyJurisdictions,
    registryCandidatePagesOnlyJurisdictions,
    registrySiteWithoutListPagesJurisdictions,
    unscheduledHourlySources,
    totals: {
      statesAndDc: statesAndDc.length,
      territories: territories.length,
      electionAuthorityCoveredStates: statesAndDc.length - missingElectionAuthorityStates.length,
      directAdapterStates: countByClass('direct_adapter'),
      noticeOrLocalOnlyStates: countByClass('notice_or_local_only'),
      snapshotOnlyStates: countByClass('snapshot_only'),
      registryCandidatePagesOnlyStates: countByClass('registry_candidate_pages_only'),
      registrySiteWithoutListPagesStates: countByClass('registry_site_without_list_pages'),
      noRouteStates: countByClass('no_route'),
    },
  };
}

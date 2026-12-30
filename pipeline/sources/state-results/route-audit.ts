// Deterministic results route reconciliation comparing expected jurisdictions (PIPELINE_STATES)
// against stage 2 active states and STATE_RESULTS_SOURCES, explicitly recording robots-only and
// terms-restricted manual dependencies while honoring every host restriction.
import { PIPELINE_STATES } from '../../lib/states.ts';
import type { StateResultsSource } from './types.ts';

export type ResultsRouteDisposition =
  | 'automated_export'
  | 'robots_only_manual'
  | 'terms_only_manual'
  | 'missing_stage2'
  | 'missing_route';

export type JurisdictionResultsRouteAudit = {
  readonly state: string;
  readonly inStage2: boolean;
  readonly disposition: ResultsRouteDisposition;
  readonly exportSourceIds: readonly string[];
  readonly robotsSourceIds: readonly string[];
  readonly termsSourceIds: readonly string[];
  readonly manualDependency: boolean;
  readonly allowedAutomatedFetch: boolean;
  readonly restrictionsPreserved: boolean;
  readonly note: string;
};

export type TerritoryResultsRouteAudit = {
  readonly code: string;
  readonly exportSourceIds: readonly string[];
  readonly robotsSourceIds: readonly string[];
  readonly termsSourceIds: readonly string[];
  readonly endToEndVerified: false;
  readonly note: string;
};

export type ResultsRouteAuditSummary = {
  readonly expectedCount: number;
  readonly jurisdictions: readonly JurisdictionResultsRouteAudit[];
  readonly robotsOnlyStates: readonly string[];
  readonly termsOnlyStates: readonly string[];
  readonly missingStage2States: readonly string[];
  readonly missingRouteStates: readonly string[];
  readonly automatedExportStates: readonly string[];
  /** Extra territory registrations kept outside the 50-state + DC core denominator. */
  readonly territoryRegistrations: readonly TerritoryResultsRouteAudit[];
};

type MinimalSource = Pick<StateResultsSource, 'id' | 'status'>;

/**
 * Reconciles expected jurisdictions (`PIPELINE_STATES` by default) against the active stage 2
 * state set and registered `STATE_RESULTS_SOURCES`. Robots-only and terms-only jurisdictions are
 * explicitly recorded as manual dependencies with automated fetches disabled so host restrictions
 * are always honored.
 */
export function reconcileResultsRoutes(input: {
  readonly expectedStates?: readonly string[];
  readonly stage2States: readonly string[];
  readonly sourcesByState: Readonly<Partial<Record<string, readonly MinimalSource[]>>>;
}): ResultsRouteAuditSummary {
  const expected = [...(input.expectedStates ?? PIPELINE_STATES.map((s) => s.code))].sort();
  const expectedSet = new Set(expected);
  const stage2Set = new Set(input.stage2States);

  const jurisdictions: JurisdictionResultsRouteAudit[] = [];
  const robotsOnlyStates: string[] = [];
  const termsOnlyStates: string[] = [];
  const missingStage2States: string[] = [];
  const missingRouteStates: string[] = [];
  const automatedExportStates: string[] = [];

  for (const state of expected) {
    const sources = input.sourcesByState[state] ?? [];
    const inStage2 = stage2Set.has(state);
    const exportSourceIds = sources.filter((s) => s.status === 'export').map((s) => s.id);
    const robotsSourceIds = sources.filter((s) => s.status === 'robots').map((s) => s.id);
    const termsSourceIds = sources.filter((s) => s.status === 'terms').map((s) => s.id);

    let disposition: ResultsRouteDisposition;
    let manualDependency = false;
    let allowedAutomatedFetch = false;
    let note: string;

    if (sources.length === 0) {
      disposition = 'missing_route';
      missingRouteStates.push(state);
      note = 'No results source registered in STATE_RESULTS_SOURCES.';
    } else if (
      exportSourceIds.length === 0 &&
      robotsSourceIds.length > 0 &&
      termsSourceIds.length === 0
    ) {
      disposition = 'robots_only_manual';
      manualDependency = true;
      allowedAutomatedFetch = false;
      robotsOnlyStates.push(state);
      note =
        'Registered results sources are robots-restricted only; automated fetches stay disabled and results depend on a manual or alternate authorized certifier route.';
    } else if (exportSourceIds.length === 0) {
      disposition = 'terms_only_manual';
      manualDependency = true;
      allowedAutomatedFetch = false;
      termsOnlyStates.push(state);
      note =
        'Registered results sources are restricted by terms/robots; automated fetches stay disabled pending authorized access or manual capture.';
    } else if (!inStage2) {
      disposition = 'missing_stage2';
      allowedAutomatedFetch = false;
      missingStage2States.push(state);
      note =
        'Registered export source exists, but jurisdiction is absent from stage 2 active states.';
    } else {
      disposition = 'automated_export';
      allowedAutomatedFetch = true;
      automatedExportStates.push(state);
      note =
        robotsSourceIds.length > 0 || termsSourceIds.length > 0
          ? 'Automated export route active; restricted sibling sources remain disabled.'
          : 'Automated export route active and present in stage 2.';
    }

    jurisdictions.push({
      state,
      inStage2,
      disposition,
      exportSourceIds,
      robotsSourceIds,
      termsSourceIds,
      manualDependency,
      allowedAutomatedFetch,
      restrictionsPreserved: true,
      note,
    });
  }

  const territoryRegistrations: TerritoryResultsRouteAudit[] = [];
  for (const code of Object.keys(input.sourcesByState).sort()) {
    if (expectedSet.has(code)) continue;
    const sources = input.sourcesByState[code] ?? [];
    if (sources.length === 0) continue;
    territoryRegistrations.push({
      code,
      exportSourceIds: sources.filter((s) => s.status === 'export').map((s) => s.id),
      robotsSourceIds: sources.filter((s) => s.status === 'robots').map((s) => s.id),
      termsSourceIds: sources.filter((s) => s.status === 'terms').map((s) => s.id),
      endToEndVerified: false,
      note: 'Registered outside core 51-code matrix; track territory coverage separately.',
    });
  }

  return {
    expectedCount: expected.length,
    jurisdictions,
    robotsOnlyStates,
    termsOnlyStates,
    missingStage2States,
    missingRouteStates,
    automatedExportStates,
    territoryRegistrations,
  };
}

// The partitions the recovery planner may propose, each mapped to the existing dispatch that
// recovers it, and the routes it never dispatches itself: those stay explicit manual dispatches.
// Every partition here runs in jobs of the staging Environment (a test reads the workflow files).
import { WEEKLY_UTC_DAY, WEEKLY_UTC_HOUR } from '../../stages/s07-results-plan.ts';
import type { Lane } from '../resource-plan/index.ts';
import { byteOrder, iso, ms } from './operation.ts';
import type { PartitionId } from './operation.ts';

/** How expected work of a partition arises: the Monday run's window, or a targeted repair. */
export type DueSource = 'weekly' | 'repair';

export type Partition = {
  readonly id: PartitionId;
  readonly lane: Lane;
  readonly workflow: string;
  readonly job: string;
  /** The pipeline commands the job runs, in order; the last one's record completes the work. */
  readonly steps: readonly string[];
  /** The workflow's `command` input for the dispatch, or null for a workflow without one. */
  readonly dispatchCommand: string | null;
  readonly rules: string;
  /** The longest chain of time limits that ends with the job (`chainMinutes`). */
  readonly minutes: number;
  /** The per-state resource the job holds (its state group), or null. */
  readonly stateResource: string | null;
  /** The global resources a dispatch of it writes. */
  readonly resources: readonly string[];
  /** The bundle kind the dispatch publishes, whose worker load verifies the work. */
  readonly publishes: 'filings' | 'full' | null;
  readonly source: DueSource;
  /** Checked-in paths whose content is the work's input generation. */
  readonly inputs: readonly string[];
  /** The period a repair names when none is given. */
  readonly defaultPeriod: (asOf: string) => string;
  readonly period: RegExp;
  /** The other dispatch inputs a period sets. */
  readonly periodInputs: (period: string) => Readonly<Record<string, string>>;
  /**
   * Whether a successful record's counts show nothing done with no reason: true, false, or null
   * when the counts it needs are absent (never read as zero).
   */
  readonly unexplainedZero: (counts: Readonly<Record<string, number>>) => boolean | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FROM_YEAR = /^from-((?:19|20)\d{2})$/;
const RESULTS_INPUTS = [
  'data/results',
  'data/clarity-elections.yaml',
  'data/medsl-office-map.yaml',
];

/** The Monday run at or before `asOf` (`37 11 * * 1` plans the weekly mode from 11:00 UTC). */
export function weeklyWindowStart(asOf: string): string {
  const at = new Date(ms(asOf));
  const start = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), WEEKLY_UTC_HOUR);
  const back = (at.getUTCDay() - WEEKLY_UTC_DAY + 7) % 7;
  let value = start - back * 86_400_000;
  if (value > ms(asOf)) value -= 7 * 86_400_000;
  return iso(value);
}

/** The Monday windows that start in (asOf - days, asOf], oldest first. */
export function weeklyWindows(asOf: string, days: number): string[] {
  const out: string[] = [];
  const floor = ms(asOf) - days * 86_400_000;
  for (let at = ms(weeklyWindowStart(asOf)); at > floor; at -= 7 * 86_400_000) {
    out.push(iso(at));
  }
  return out.reverse();
}

function rowsWrittenZero(counts: Readonly<Record<string, number>>): boolean | null {
  const rows = counts.rows_written;
  return rows === undefined ? null : rows === 0;
}

export const PARTITIONS: readonly Partition[] = [
  {
    id: 'filings.state',
    lane: 'live',
    workflow: 'pipeline-filings.yml',
    job: 'filings',
    steps: ['filings'],
    dispatchCommand: null,
    rules: 'filings-1',
    minutes: 65,
    stateResource: null,
    resources: ['publish-filings'],
    publishes: 'filings',
    source: 'repair',
    inputs: ['data/filings', 'data/sources.yaml'],
    defaultPeriod: (asOf) => asOf.slice(0, 10),
    period: DAY,
    periodInputs: () => ({}),
    unexplainedZero: (counts) => {
      const run = counts.sources_run;
      const read = counts.rows_read;
      const unchanged = counts.sources_not_modified;
      const local = counts.sources_local_only;
      if (
        run === undefined ||
        read === undefined ||
        unchanged === undefined ||
        local === undefined
      ) {
        return null;
      }
      // Sources that answered "not modified" or that wait for local collection explain no rows.
      return run === 0 || (read === 0 && unchanged === 0 && local === 0);
    },
  },
  {
    id: 'results.history',
    lane: 'history',
    workflow: 'pipeline-results.yml',
    job: 'history',
    steps: ['contests', 'results'],
    dispatchCommand: 'history',
    rules: 'results-history-1',
    minutes: 375,
    stateResource: 'pipeline-results-state',
    resources: [],
    publishes: null,
    source: 'repair',
    inputs: RESULTS_INPUTS,
    defaultPeriod: () => 'from-2018',
    period: FROM_YEAR,
    periodInputs: (period) => ({ from_year: FROM_YEAR.exec(period)?.[1] ?? '' }),
    unexplainedZero: rowsWrittenZero,
  },
  {
    id: 'results.weekly',
    lane: 'current',
    workflow: 'pipeline-results.yml',
    job: 'results',
    steps: ['contests', 'results'],
    dispatchCommand: 'results',
    rules: 'results-weekly-1',
    minutes: 375,
    stateResource: 'pipeline-results-state',
    resources: [],
    publishes: null,
    source: 'weekly',
    inputs: RESULTS_INPUTS,
    defaultPeriod: (asOf) => weeklyWindowStart(asOf).slice(0, 10),
    period: DAY,
    periodInputs: () => ({}),
    unexplainedZero: rowsWrittenZero,
  },
];

export function partitionOf(id: string): Partition | null {
  return PARTITIONS.find((entry) => entry.id === id) ?? null;
}

/**
 * A route the planner names but never dispatches, and why: each needs a coordination the
 * pipeline does not have yet, so it stays an explicit manual dispatch.
 */
export type ManualRoute = {
  readonly id: string;
  readonly workflow: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly reason:
    | 'fec_single_consumer'
    | 'corpus_ledger_single_writer'
    | 'publish_full_same_run'
    | 'crawl_state_group_single_queue';
};

export const MANUAL_ROUTES: readonly ManualRoute[] = [
  {
    id: 'bundle.full',
    workflow: 'pipeline-bundle.yml',
    inputs: { kind: 'full' },
    reason: 'publish_full_same_run',
  },
  {
    id: 'crawl.bodies',
    workflow: 'pipeline-crawl.yml',
    inputs: { command: 'bodies' },
    reason: 'crawl_state_group_single_queue',
  },
  {
    id: 'crawl.crawl',
    workflow: 'pipeline-crawl.yml',
    inputs: { command: 'crawl' },
    reason: 'crawl_state_group_single_queue',
  },
  {
    id: 'local.bodies',
    workflow: 'pipeline-local.yml',
    inputs: {},
    reason: 'corpus_ledger_single_writer',
  },
  {
    id: 'results.money',
    workflow: 'pipeline-results.yml',
    inputs: { command: 'money' },
    reason: 'fec_single_consumer',
  },
];

export function manualRouteOf(id: string): ManualRoute | null {
  return MANUAL_ROUTES.find((entry) => entry.id === id) ?? null;
}

/** The dispatch as one `gh workflow run` line on main, inputs in byte order after the command. */
export function dispatchLine(workflow: string, inputs: Readonly<Record<string, string>>): string {
  const names = Object.keys(inputs).sort(
    (a, b) => Number(b === 'command') - Number(a === 'command') || byteOrder(a, b),
  );
  const fields = names.map((name) => `-f ${name}=${inputs[name] ?? ''}`);
  return ['gh workflow run', workflow, '--ref main', ...fields].join(' ');
}

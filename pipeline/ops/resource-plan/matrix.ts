// The conflict matrix: for every resource, every pair of jobs that use it (a job with itself
// included, for its own matrix and its own runs), what keeps them from writing at once and the
// verdict. Pure over the workflow facts; the overlap of two schedules is measured over one fixed
// reference year.
import { nextCronFire } from '@citizenrun/shared';
import { IN_RUN_EXEMPTIONS, RESOURCES, consumersOf, jobId } from './resources.ts';
import type { Consumer, ResourceSpec } from './resources.ts';
import { RESOURCE_CRONS, chainMinutes } from './workflow-facts.ts';
import type { JobFacts } from './workflow-facts.ts';

/** The reference year of the schedule overlap: 52 weeks from a Monday, at UTC midnight. */
export const REFERENCE_START = new Date('2027-01-04T00:00:00.000Z');
export const REFERENCE_DAYS = 364;
const MINUTE_MS = 60_000;

/**
 * What keeps the two from writing at once:
 * `job_group` and `shared_job_group`: both hold one GitHub group (per state, or by name);
 * `run_group`: runs of one group never overlap and the two never share a run;
 * `needs_order`: in one run, one needs the other;
 * `one_shard` and `planned_serial`: the matrix keeps one writer (resources.ts);
 * `per_list_runs`: runs for different state lists overlap; only the dispatcher keeps them apart;
 * `separate_groups`: different run groups with no schedules that overlap; only the dispatcher;
 * `matrix_parallel`, `same_run_parallel`, `schedule_overlap`: nothing does.
 */
export type Protection =
  | 'job_group'
  | 'shared_job_group'
  | 'run_group'
  | 'needs_order'
  | 'one_shard'
  | 'planned_serial'
  | 'per_list_runs'
  | 'separate_groups'
  | 'matrix_parallel'
  | 'same_run_parallel'
  | 'schedule_overlap';

/** serialized: GitHub keeps one writer; dispatcher: only the admission does; unsafe: nothing does. */
export type Verdict = 'serialized' | 'dispatcher' | 'unsafe';

const VERDICT_OF: Readonly<Record<Protection, Verdict>> = {
  job_group: 'serialized',
  shared_job_group: 'serialized',
  run_group: 'serialized',
  needs_order: 'serialized',
  one_shard: 'serialized',
  planned_serial: 'serialized',
  per_list_runs: 'dispatcher',
  separate_groups: 'dispatcher',
  matrix_parallel: 'unsafe',
  same_run_parallel: 'unsafe',
  schedule_overlap: 'unsafe',
};
const RANK: Readonly<Record<Verdict, number>> = { serialized: 0, dispatcher: 1, unsafe: 2 };

export type Overlap = { readonly first: string; readonly runs: number };

export type PairRow = {
  readonly resource: string;
  readonly a: string;
  readonly b: string;
  readonly protection: Protection;
  readonly verdict: Verdict;
  /** For two scheduled jobs in different run groups: their first overlap and how many runs of `a` overlap. */
  readonly overlap: Overlap | null;
};

export type ConflictMatrix = {
  readonly resources: readonly (ResourceSpec & { readonly writers: readonly string[] })[];
  readonly pairs: readonly PairRow[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The protection with the worst verdict; on a tie, the most specific (anything over run_group). */
function worst(...protections: Protection[]): Protection {
  let found: Protection = 'run_group';
  for (const protection of protections) {
    const rank = RANK[VERDICT_OF[protection]];
    const current = RANK[VERDICT_OF[found]];
    if (rank > current || (rank === current && found === 'run_group')) {
      found = protection;
    }
  }
  return found;
}

/** True when a dispatch of one of the commands sends the run to a group of its own state list. */
function runsPerList(entry: JobFacts): boolean {
  const split = entry.runGroup.splitCommands;
  if (split.length === 0) return false;
  if (entry.dispatch === 'any') return true;
  return entry.dispatch.some((command) => split.includes(command));
}

function needsTransitively(
  facts: ReadonlyMap<string, JobFacts>,
  from: JobFacts,
  to: string,
): boolean {
  const seen = new Set<string>();
  const walk = (id: string): boolean => {
    if (id === to) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const entry = facts.get(`${from.workflow}#${id}`);
    return (entry?.needs ?? []).some(walk);
  };
  return from.needs.some(walk);
}

/** True when the two jobs can be part of one run: a cron or a dispatch command in common. */
function canShareRun(a: JobFacts, b: JobFacts): boolean {
  if (a.workflow !== b.workflow) return false;
  if (a.crons.some((cron) => b.crons.includes(cron))) return true;
  if (a.dispatch === 'any') return b.dispatch === 'any' || b.dispatch.length > 0;
  if (b.dispatch === 'any') return a.dispatch.length > 0;
  return a.dispatch.some((command) => b.dispatch.includes(command));
}

const fireCache = new Map<string, readonly number[]>();

/** The start of every run of the cron in the reference year, in milliseconds. */
function firesOf(cron: string): readonly number[] {
  const cached = fireCache.get(cron);
  if (cached !== undefined) return cached;
  const end = REFERENCE_START.getTime() + REFERENCE_DAYS * 24 * 60 * MINUTE_MS;
  const fires: number[] = [];
  let at = new Date(REFERENCE_START.getTime() - MINUTE_MS);
  for (;;) {
    const next = nextCronFire(cron, at);
    if (next === null || next.getTime() >= end) break;
    fires.push(next.getTime());
    at = next;
  }
  fireCache.set(cron, fires);
  return fires;
}

type Window = { readonly start: number; readonly end: number };

function windowsOf(facts: readonly JobFacts[], entry: JobFacts, resource: string): Window[] {
  const length = chainMinutes(facts, entry.workflow, entry.job) * MINUTE_MS;
  const crons = RESOURCE_CRONS[jobId(entry)]?.[resource] ?? entry.crons;
  return [...new Set(crons)]
    .flatMap((cron) => firesOf(cron))
    .sort((x, y) => x - y)
    .map((start) => ({ start, end: start + length }));
}

/** The first run of `a` that overlaps a run of `b`, and how many runs of `a` do; null for none. */
export function scheduleOverlap(
  facts: readonly JobFacts[],
  resource: string,
  a: JobFacts,
  b: JobFacts,
): Overlap | null {
  const left = windowsOf(facts, a, resource);
  const right = windowsOf(facts, b, resource);
  let first: number | null = null;
  let runs = 0;
  let j = 0;
  for (const window of left) {
    while (j < right.length && (right[j]?.end ?? 0) <= window.start) j += 1;
    // The runs of b have one length, so they end in the order they start: check the next few.
    let k = j;
    let hit = false;
    while (k < right.length && (right[k]?.start ?? Infinity) < window.end) {
      if ((right[k]?.end ?? 0) > window.start) {
        hit = true;
        break;
      }
      k += 1;
    }
    if (hit) {
      runs += 1;
      first ??= window.start;
    }
  }
  return first === null ? null : { first: new Date(first).toISOString(), runs };
}

function selfProtection(resource: ResourceSpec, entry: JobFacts): Protection {
  let inRun: Protection = 'run_group';
  const width = entry.maxParallel;
  const perStateGroup = entry.jobGroup?.perState === true && resource.scope === 'state';
  if (width !== null && width !== 1 && !perStateGroup) {
    inRun = IN_RUN_EXEMPTIONS[jobId(entry)]?.[resource.id] ?? 'matrix_parallel';
  }
  let across: Protection;
  if (entry.jobGroup !== null && (perStateGroup || !entry.jobGroup.perState)) {
    across = entry.jobGroup.perState ? 'job_group' : 'shared_job_group';
  } else if (runsPerList(entry)) {
    across = 'per_list_runs';
  } else {
    across = 'run_group';
  }
  return worst(inRun, across);
}

function pairProtection(
  facts: readonly JobFacts[],
  index: ReadonlyMap<string, JobFacts>,
  resource: ResourceSpec,
  a: JobFacts,
  b: JobFacts,
): { protection: Protection; overlap: Overlap | null } {
  const groupA = a.jobGroup;
  const groupB = b.jobGroup;
  if (groupA !== null && groupB !== null && groupA.name === groupB.name) {
    if (groupA.perState && resource.scope === 'state') {
      return { protection: 'job_group', overlap: null };
    }
    if (!groupA.perState) {
      return { protection: 'shared_job_group', overlap: null };
    }
  }
  if (a.runGroup.name === b.runGroup.name) {
    let inRun: Protection = 'run_group';
    if (canShareRun(a, b)) {
      const ordered = needsTransitively(index, a, b.job) || needsTransitively(index, b, a.job);
      inRun = ordered ? 'needs_order' : 'same_run_parallel';
    }
    const across: Protection = runsPerList(a) || runsPerList(b) ? 'per_list_runs' : 'run_group';
    return { protection: worst(inRun, across), overlap: null };
  }
  const overlap = scheduleOverlap(facts, resource.id, a, b);
  return { protection: overlap === null ? 'separate_groups' : 'schedule_overlap', overlap };
}

/** The matrix of every resource's writers. */
export function conflictMatrix(facts: readonly JobFacts[]): ConflictMatrix {
  const index = new Map(facts.map((entry) => [jobId(entry), entry]));
  const consumers = consumersOf(facts);
  const byResource = new Map<string, Consumer[]>();
  for (const consumer of consumers) {
    const list = byResource.get(consumer.resource) ?? [];
    if (!list.some((entry) => jobId(entry) === jobId(consumer))) list.push(consumer);
    byResource.set(consumer.resource, list);
  }
  const pairs: PairRow[] = [];
  for (const resource of RESOURCES) {
    const list = byResource.get(resource.id) ?? [];
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i; j < list.length; j += 1) {
        const left = list[i];
        const right = list[j];
        if (left === undefined || right === undefined) continue;
        const a = index.get(jobId(left));
        const b = index.get(jobId(right));
        if (a === undefined || b === undefined) continue;
        const found =
          i === j
            ? { protection: selfProtection(resource, a), overlap: null }
            : pairProtection(facts, index, resource, a, b);
        pairs.push({
          resource: resource.id,
          a: jobId(a),
          b: jobId(b),
          protection: found.protection,
          verdict: VERDICT_OF[found.protection],
          overlap: found.overlap,
        });
      }
    }
  }
  const unknown = [...byResource.keys()].filter((id) => !RESOURCES.some((r) => r.id === id));
  if (unknown.length > 0) {
    throw new Error(`resources with no spec: ${unknown.sort(byteOrder).join(', ')}`);
  }
  return {
    resources: RESOURCES.map((resource) => ({
      ...resource,
      writers: (byResource.get(resource.id) ?? []).map(jobId).sort(byteOrder),
    })),
    pairs,
  };
}

/** The resources that GitHub alone keeps to one writer: every pair is serialized. */
export function coordinatedResources(matrix: ConflictMatrix): ReadonlySet<string> {
  return new Set(
    matrix.resources
      .filter((resource) =>
        matrix.pairs
          .filter((pair) => pair.resource === resource.id)
          .every((pair) => pair.verdict === 'serialized'),
      )
      .map((resource) => resource.id),
  );
}

/** The repair that will make an unsafe pair safe, by resource (D-1025 item 3). */
export const REPAIRS: Readonly<Record<string, string>> = {
  'fec-api-key':
    'one pace for the key across runners; until then the dispatcher starts one FEC job at a time (D-1025 item 3)',
  'corpus-law-ledger':
    'a conditional write of the ledger; until then one writer at a time (D-1025 item 3)',
};

function cell(value: string): string {
  return value.replaceAll('|', '\\|');
}

/** The matrix as the Markdown document committed under __golden__ beside this module. */
export function renderMatrix(matrix: ConflictMatrix): string {
  const lines: string[] = [
    '# Shared resources and their writers',
    '',
    'Generated from the pipeline workflows by `matrix.test.ts` (run it with `UPDATE_GOLDEN=1` and',
    'read the change before committing it). Do not edit by hand.',
    '',
    'Verdicts: `serialized`, GitHub keeps one writer (a shared group, needs order or one run group);',
    '`dispatcher`, only the dispatch admission keeps one writer, so a dispatcher that cannot',
    'coordinate falls back to one dispatch at a time; `unsafe`, two writers can run at once today.',
    `Schedule overlaps are counted over the ${String(REFERENCE_DAYS / 7)} weeks from`,
    `${REFERENCE_START.toISOString().slice(0, 10)}, each run lasting its job's chain of time limits.`,
    '',
    '## Resources',
    '',
    '| Resource | Kind | Scope | Shared | Writers |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const resource of matrix.resources) {
    lines.push(
      `| ${resource.id} | ${resource.kind} | ${resource.scope} | ${cell(resource.shared)} | ${
        resource.writers.length === 0 ? 'none' : resource.writers.join('<br>')
      } |`,
    );
  }
  lines.push(
    '',
    '## Pairs',
    '',
    '| Resource | Job | With | Protection | Verdict | First overlap | Overlapping runs |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const pair of matrix.pairs) {
    lines.push(
      `| ${pair.resource} | ${pair.a} | ${pair.a === pair.b ? '(itself)' : pair.b} | ${
        pair.protection
      } | ${pair.verdict} | ${pair.overlap?.first ?? ''} | ${
        pair.overlap === null ? '' : String(pair.overlap.runs)
      } |`,
    );
  }
  const unsafe = [
    ...new Set(matrix.pairs.filter((p) => p.verdict === 'unsafe').map((p) => p.resource)),
  ];
  lines.push('', '## Unsafe resources and their repair', '');
  if (unsafe.length === 0) {
    lines.push('None.');
  } else {
    lines.push('| Resource | Unsafe pairs | Repair |', '| --- | --- | --- |');
    for (const resource of unsafe) {
      const count = matrix.pairs.filter(
        (pair) => pair.resource === resource && pair.verdict === 'unsafe',
      ).length;
      lines.push(
        `| ${resource} | ${String(count)} | ${cell(REPAIRS[resource] ?? 'none recorded')} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

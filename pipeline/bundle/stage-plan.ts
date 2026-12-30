// D-1006: the nightly bundle's stages 3 to 5 (and PIPE-derived) fan out over a job matrix, then one
// job writes and publishes the bundle. The plan groups the states whose templates name a common
// host into one job, so a host's two-second spacing (PIPE-fetch rule 3) is kept by one process even
// when two states' quotes cite the same site; every other state is a job of its own. The bundle job
// publishes only when every state's stage outputs were written by this workflow run.
import { readInBatches } from './batches.ts';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isAcceptedStateCode } from '../lib/args.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';
import { calendarInput } from '../stages/shared/calendar-input.ts';

/** The stages the matrix runs whose outputs the bundle needs; derive's failure only warns (D-945). */
export const BUNDLE_STAGE_IDS = ['s03-templates', 's04-expand', 's05-deadlines'] as const;

const URL_HOST = /https?:\/\/([a-z0-9.-]+)/gi;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Every host a template's text names in an http(s) URL, lower-cased. */
export function hostsOf(text: string): Set<string> {
  const hosts = new Set<string>();
  for (const match of text.matchAll(URL_HOST)) {
    const host = (match[1] ?? '').toLowerCase().replace(/\.$/, '');
    if (host !== '') hosts.add(host);
  }
  return hosts;
}

/**
 * Pure: the states grouped so that no two groups name a common host. Groups are sorted by their
 * first state, and the states of a group in byte order.
 */
export function groupByHost(hostsByState: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const states = [...hostsByState.keys()].sort(byteOrder);
  const parent = new Map(states.map((state) => [state, state]));
  const find = (state: string): string => {
    let root = state;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(state, root);
    return root;
  };
  const owner = new Map<string, string>();
  for (const state of states) {
    for (const host of hostsByState.get(state) ?? []) {
      const first = owner.get(host);
      if (first === undefined) {
        owner.set(host, state);
        continue;
      }
      const [a, b] = [find(first), find(state)].sort(byteOrder);
      if (a !== undefined && b !== undefined && a !== b) parent.set(b, a);
    }
  }
  const groups = new Map<string, string[]>();
  for (const state of states) {
    const root = find(state);
    groups.set(root, [...(groups.get(root) ?? []), state]);
  }
  return [...groups.values()].sort((a, b) => byteOrder(a[0] ?? '', b[0] ?? ''));
}

async function yamlTexts(path: string): Promise<string[]> {
  if (!(await stat(path)).isDirectory()) return [await readFile(path, 'utf8')];
  const out: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) out.push(...(await yamlTexts(child)));
    else if (entry.name.endsWith('.yaml')) out.push(await readFile(child, 'utf8'));
  }
  return out;
}

/** The hosts each template names: a `<st>.yaml` file, or every `.yaml` file of a `<st>/` folder. */
export async function templateHosts(
  files: readonly { state: string; path: string }[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const file of files) {
    const hosts = new Set<string>();
    for (const text of await yamlTexts(file.path))
      for (const host of hostsOf(text)) hosts.add(host);
    out.set(file.state, hosts);
  }
  return out;
}

/**
 * The `<stage>:<ST>` pairs whose `_meta.json` is missing or was written by another run than
 * `runId` (the workflow's run id: a stage job's PIPELINE_RUN_ID is `<run id>-<attempt>`). A stage
 * writes `_meta.json` only when no blocking check failed, so an empty list means every stage of
 * every state passed in this run.
 */
export async function stagesNotRun(
  bucket: DataBucket,
  states: readonly string[],
  runId: string,
  stageIds: readonly StageId[] = BUNDLE_STAGE_IDS,
): Promise<string[]> {
  const results = await readInBatches([...states].sort(byteOrder), async (state) => {
    const metas = await Promise.all(stageIds.map((stage) => readStageMeta(bucket, stage, state)));
    return stageIds
      .filter((stage, i) => {
        const meta = metas[i];
        return (
          !meta ||
          meta.stage !== stage ||
          meta.state !== state ||
          !meta.run_id.startsWith(`${runId}-`)
        );
      })
      .map((stage) => `${stage}:${state}`);
  });
  return results.flat();
}

type CalendarStages = {
  known: StageMeta | null;
  templates: StageMeta | null;
  expand: StageMeta | null;
  deadlines: StageMeta | null;
};

export type ResultsStages = {
  expand: StageMeta | null;
  results: StageMeta | null;
};

export const RESULTS_OFFICES_INPUT_CHECK = 'expand_offices_input';

/** Hash of the expanded offices files stage 7 matches against (`office_refs` and `offices`). */
export function resultsOfficesInput(expand: StageMeta | null): {
  name: string;
  passed: boolean;
  detail: string;
} {
  return {
    name: RESULTS_OFFICES_INPUT_CHECK,
    passed: true,
    detail: ['office_refs', 'offices']
      .map((name) => expand?.files.find((f) => f.name === name)?.sha256 ?? 'absent')
      .join(':'),
  };
}

function overlaps(source: StageMeta | null, consumer: StageMeta | null): boolean {
  return (
    source !== null &&
    consumer !== null &&
    Date.parse(source.finished_at) > Date.parse(consumer.started_at)
  );
}

/** A consumer must follow its dependencies. For older outputs without file hashes, use stage times. */
export function staleCalendar({ known, templates, expand, deadlines }: CalendarStages): string[] {
  const stale: string[] = [];
  if (known !== null) {
    for (const [stage, meta] of [
      ['s04-expand', expand],
      ['s05-deadlines', deadlines],
    ] as const) {
      if (meta === null) continue;
      const expected = calendarInput(known, stage);
      const recorded = meta.checks.find((c) => c.name === expected.name);
      if (recorded === undefined ? overlaps(known, meta) : recorded.detail !== expected.detail) {
        stale.push(`s02-known/${stage}`);
      }
    }
  }
  if (overlaps(templates, expand)) stale.push('s03-templates/s04-expand');
  if (deadlines !== null && (expand === null || overlaps(expand, deadlines)))
    stale.push('s04-expand/s05-deadlines');
  return stale;
}

/**
 * Results must be re-matched when a state's expanded offices output is newer than its results
 * output (or when the recorded office file hashes differ).
 */
export function staleResults({ expand, results }: ResultsStages): string[] {
  if (expand === null || results === null) return [];
  const expected = resultsOfficesInput(expand);
  const recorded = results.checks.find((c) => c.name === expected.name);
  if (recorded === undefined ? overlaps(expand, results) : recorded.detail !== expected.detail) {
    return ['s04-expand/s07-results'];
  }
  return [];
}

/** States whose `s07-results` output is stale relative to their `s04-expand` offices output. */
export async function staleResultsStates(
  bucket: DataBucket,
  states: readonly string[],
): Promise<string[]> {
  const found = await readInBatches([...states].sort(byteOrder), async (state) => {
    const [expand, results] = await Promise.all([
      readStageMeta(bucket, 's04-expand', state),
      readStageMeta(bucket, 's07-results', state),
    ]);
    return staleResults({ expand, results }).length > 0 ? state : null;
  });
  return found.filter((state): state is string => state !== null);
}

/** Read the same prerequisites before planning and again before expensive bundle input reads.
 * A concurrent change can still occur, so the writer also checks its pinned manifests. */
export async function calendarSnapshots(bucket: DataBucket, states: readonly string[]) {
  return (
    await readInBatches(states, async (state) => {
      if ((await readStageMeta(bucket, 's01-base', state)) === null) return null;
      const [known, templates, expand, deadlines, results] = await Promise.all([
        readStageMeta(bucket, 's02-known', state),
        readStageMeta(bucket, 's03-templates', state),
        readStageMeta(bucket, 's04-expand', state),
        readStageMeta(bucket, 's05-deadlines', state),
        readStageMeta(bucket, 's07-results', state),
      ]);
      return { state, known, templates, expand, deadlines, results };
    })
  ).filter((snapshot) => snapshot !== null);
}

/** Inspect metadata only. A scoped full bundle still publishes the other states' calendars. */
export async function calendarPlan(
  bucket: DataBucket,
  files: readonly { state: string; path: string }[],
  wanted: readonly string[] | 'all',
  onUnsupportedState?: (state: string) => void,
) {
  const acceptedFiles = files.filter((file) => {
    if (isAcceptedStateCode(file.state)) return true;
    onUnsupportedState?.(file.state);
    return false;
  });
  const snapshots = await calendarSnapshots(
    bucket,
    acceptedFiles.map((f) => f.state),
  );
  const selected = new Set(wanted === 'all' ? snapshots.map((s) => s.state) : wanted);
  const coverage = { base: 0, known: 0, expanded: 0, deadlines: 0 };
  const stale: string[] = [];
  const staleResultsList: string[] = [];
  for (const { state, known, templates, expand, deadlines, results } of snapshots) {
    coverage.base++;
    if (known !== null) coverage.known++;
    if (expand !== null) coverage.expanded++;
    if (deadlines !== null) coverage.deadlines++;
    if (staleResults({ expand, results }).length > 0) {
      staleResultsList.push(state);
    }
    const reasons = staleCalendar({ known, templates, expand, deadlines });
    if (reasons.length === 0) continue;
    stale.push(`${state} (${reasons.join(', ')})`);
    selected.add(state);
  }
  staleResultsList.sort(byteOrder);
  const groups = groupByHost(
    await templateHosts(acceptedFiles.filter((f) => selected.has(f.state))),
  );
  return {
    groups: groups.map((g) => g.join(',')),
    coverage,
    stale,
    staleResults: staleResultsList,
  };
}

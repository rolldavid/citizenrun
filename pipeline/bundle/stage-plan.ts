// D-1006: the nightly bundle's stages 3 to 5 (and PIPE-derived) fan out over a job matrix, then one
// job writes and publishes the bundle. The plan groups the states whose templates name a common
// host into one job, so a host's two-second spacing (PIPE-fetch rule 3) is kept by one process even
// when two states' quotes cite the same site; every other state is a job of its own. The bundle job
// publishes only when every state's stage outputs were written by this workflow run.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';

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
  const missing: string[] = [];
  for (const state of [...states].sort(byteOrder)) {
    for (const stage of stageIds) {
      const meta = await readStageMeta(bucket, stage, state);
      if (meta === null || !meta.run_id.startsWith(`${runId}-`)) missing.push(`${stage}:${state}`);
    }
  }
  return missing;
}

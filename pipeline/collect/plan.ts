// The weekly collection's plan (PIPE-collect, D-1005; D-1006 item 1). It takes the register's
// sources whose effective mode is `browser`, every row with a `recipe`, and every row with a
// `mirror` whose live mode is `browser-local` or `manual`. It groups them by host and packs the
// groups into at most 20 shards, largest first, so that a host belongs to exactly one shard and
// its spacing holds across the matrix's jobs. A row whose terms forbid automated collection is
// never collected from its own host, nor through Wayback (D-1005, D-987); Corpus Law, a publisher of the
// law under its own terms, may still serve it. A row whose terms are not read yet is not rendered in
// the browser until they are (ruling R2): it is dropped as `terms_unread` and counted.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, BucketKeyError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { effectiveMode } from '../lib/fetch/modes.ts';
import type { HostModes, ModeRules, SourceMode } from '../lib/fetch/modes.ts';
import { CORPUS_LAW_HOST } from '../lib/fetch/recipes/corpus-law.ts';
import type { CollectRecipe } from './types.ts';

/** The matrix's width: at most 20 shards, each one job (`max-parallel: 20`). */
export const MAX_COLLECT_SHARDS = 20;
/** The hosts a Wayback read reaches: the availability index and the captures. */
export const WAYBACK_HOSTS: readonly string[] = Object.freeze(['archive.org', 'web.archive.org']);
/** The collect job itself: a row scheduled only there has no other reader. */
const COLLECT_JOB = Object.freeze({ workflow: 'pipeline-crawl.yml', job: 'collect' });

export type CollectAction =
  | { readonly kind: 'recipe'; readonly recipe: string }
  | { readonly kind: 'render' }
  | { readonly kind: 'mirror'; readonly mirror: 'wayback' | 'corpus_law' };

export type CollectPlanEntry = {
  readonly sourceId: string;
  /** The row's state, else its recipe's; null for a row that names none. */
  readonly state: string | null;
  readonly url: string;
  readonly action: CollectAction;
  /** Every host the entry's requests reach, lower case and sorted; its shard holds them all. */
  readonly hosts: readonly string[];
  /** An automatic reader reads the source through the fetcher, so a render keeps no copy (D-1005). */
  readonly consumer: boolean;
};

/** What a plan is made from. */
export type PlanInputs = {
  readonly rows: readonly SourceEntry[];
  readonly rules: ModeRules;
  readonly hostModes: HostModes;
  readonly recipes: ReadonlyMap<string, CollectRecipe>;
  /** Optional host-level terms decisions (`data/crawl-registries/terms-decisions.yaml`). */
  readonly termsDecisions?: ReadonlyMap<string, 'allow' | 'refuse'>;
};

/** The sources a run takes: the states, or `all`, and one source id or none. */
export type PlanFilter = {
  readonly states: readonly string[] | 'all';
  readonly source: string | null;
};

/** Why a source asked for by id is not collected. */
export type DroppedSource = {
  readonly sourceId: string;
  readonly reason:
    'not_in_register' | 'local_only' | 'terms_forbid' | 'terms_unread' | 'not_planned';
};

/** Why a register row the filter admits is not planned. */
export type DropReason = Exclude<DroppedSource['reason'], 'not_in_register'>;

/** The plan's summary: the entries planned and, by reason, the admitted rows it leaves out. */
export type CollectPlanSummary = {
  readonly planned: number;
  readonly dropped: Readonly<Record<DropReason, number>>;
};

export type CollectPlan = {
  readonly entries: readonly CollectPlanEntry[];
  /** Each shard's source ids, sorted; no shard is empty. */
  readonly shards: readonly (readonly string[])[];
  readonly summary: CollectPlanSummary;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function hostList(hosts: Iterable<string>): string[] {
  return [...new Set([...hosts].map((host) => host.toLowerCase()))].sort(byteOrder);
}

/**
 * True when a job other than the collect job reads the source: a `crawl_host` row is read by the
 * crawl and template grounding, and a row scheduled on a pipeline job by that job.
 */
export function hasConsumer(row: SourceEntry): boolean {
  if (row.kind === 'crawl_host') {
    return true;
  }
  const schedule = row.schedule;
  if (schedule === undefined || !('workflow' in schedule)) {
    return false;
  }
  return !(schedule.workflow === COLLECT_JOB.workflow && schedule.job === COLLECT_JOB.job);
}

/** The mode the row's own URL is collected in now: the register's rules and the hosts' modes. */
export function liveMode(row: SourceEntry, rules: ModeRules, hostModes: HostModes): SourceMode {
  return effectiveMode(row.url, rules, hostModes).mode;
}

function isLocal(mode: SourceMode): boolean {
  return mode === 'browser-local' || mode === 'manual';
}

/** Why a row is not planned, or its entry. */
function decide(row: SourceEntry, inputs: PlanInputs): CollectPlanEntry | DropReason {
  const mode = liveMode(row, inputs.rules, inputs.hostModes);
  const own = hostOf(row.url);
  const termsDecision = own === null ? undefined : inputs.termsDecisions?.get(own);
  const openedByDecision = row.mode_reason === 'terms_forbid' && termsDecision === 'allow';
  const termsForbid = row.mode_reason === 'terms_forbid' && !openedByDecision;
  const hostStruckLocal = own !== null && inputs.hostModes[own]?.mode === 'browser-local';
  const technicalLocal =
    isLocal(mode) &&
    (hostStruckLocal ||
      row.mode !== 'manual' ||
      row.mode_reason !== 'terms_forbid' ||
      !openedByDecision);
  const neverFetched = row.forbidden || row.link_only === true;
  const recipe = row.recipe === undefined ? undefined : inputs.recipes.get(row.recipe);
  const base = {
    sourceId: row.id,
    state: row.state ?? recipe?.state ?? null,
    url: row.url,
    consumer: hasConsumer(row),
  };
  if (technicalLocal) {
    // The live host is the owner's to read (collect-local); a mirror may serve it here.
    if (row.mirror === 'corpus_law') {
      return {
        ...base,
        action: { kind: 'mirror', mirror: 'corpus_law' },
        hosts: [CORPUS_LAW_HOST],
      };
    }
    if (row.mirror === 'wayback' && !termsForbid && !neverFetched) {
      return {
        ...base,
        action: { kind: 'mirror', mirror: 'wayback' },
        hosts: hostList(WAYBACK_HOSTS),
      };
    }
    return termsForbid ? 'terms_forbid' : 'local_only';
  }
  if (termsForbid) {
    return 'terms_forbid';
  }
  if (neverFetched) {
    return 'not_planned';
  }
  if (mode === 'browser' && row.terms_read_on === null) {
    // Ruling R2: a host's terms are read before the browser's first request to it. Until the row
    // records the reading, the weekly collection does not render it (nor run its recipe).
    return 'terms_unread';
  }
  const ownHosts = own === null ? [] : [own];
  if (row.recipe !== undefined) {
    return {
      ...base,
      action: { kind: 'recipe', recipe: row.recipe },
      hosts: hostList([...ownHosts, ...(recipe?.hosts ?? [])]),
    };
  }
  if (mode === 'browser') {
    return { ...base, action: { kind: 'render' }, hosts: hostList(ownHosts) };
  }
  if (openedByDecision && row.mirror === 'wayback') {
    return {
      ...base,
      action: { kind: 'mirror', mirror: 'wayback' },
      hosts: hostList(WAYBACK_HOSTS),
    };
  }
  return 'not_planned';
}

/** The row's entry, or null when the plan does not take it. */
export function planEntryFor(row: SourceEntry, inputs: PlanInputs): CollectPlanEntry | null {
  const decided = decide(row, inputs);
  return typeof decided === 'string' ? null : decided;
}

/** True when the filter takes a source of this id and state (the row's, else its recipe's). */
function admitted(
  source: { readonly sourceId: string; readonly state: string | null },
  filter: PlanFilter,
): boolean {
  if (filter.source !== null && source.sourceId !== filter.source) {
    return false;
  }
  if (filter.states === 'all') {
    return true;
  }
  return source.state !== null && filter.states.includes(source.state);
}

/** The state a row is filtered by: its own, else its recipe's; null when it names none. */
function stateOf(row: SourceEntry, inputs: PlanInputs): string | null {
  const recipe = row.recipe === undefined ? undefined : inputs.recipes.get(row.recipe);
  return row.state ?? recipe?.state ?? null;
}

/** Every admitted row's decision: its entry, or why it is left out. */
function decisions(
  inputs: PlanInputs,
  filter: PlanFilter,
): { entries: CollectPlanEntry[]; summary: CollectPlanSummary } {
  const entries: CollectPlanEntry[] = [];
  const dropped: Record<DropReason, number> = {
    local_only: 0,
    terms_forbid: 0,
    terms_unread: 0,
    not_planned: 0,
  };
  for (const row of inputs.rows) {
    if (!admitted({ sourceId: row.id, state: stateOf(row, inputs) }, filter)) {
      continue;
    }
    const decided = decide(row, inputs);
    if (typeof decided === 'string') {
      dropped[decided] += 1;
    } else {
      entries.push(decided);
    }
  }
  entries.sort((a, b) => byteOrder(a.sourceId, b.sourceId));
  return { entries, summary: { planned: entries.length, dropped } };
}

/** The plan's entries for the filter, in source id order. */
export function planEntries(inputs: PlanInputs, filter: PlanFilter): CollectPlanEntry[] {
  return decisions(inputs, filter).entries;
}

/**
 * Groups the entries by host (two entries that share any host are in one group), then packs the
 * groups into at most `maxShards` shards: the largest group first, each into the shard with the
 * fewest sources so far (the lowest index on a tie). Each shard's ids are sorted.
 */
export function packShards(
  entries: readonly CollectPlanEntry[],
  maxShards: number = MAX_COLLECT_SHARDS,
): string[][] {
  // Union-find over hosts; an entry with no host is a group of its own.
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    for (;;) {
      const next = parent.get(root);
      if (next === undefined || next === root) {
        return root;
      }
      root = next;
    }
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) {
      return;
    }
    // The smaller key is the root, so the grouping does not depend on the entries' order.
    if (byteOrder(ra, rb) < 0) {
      parent.set(rb, ra);
    } else {
      parent.set(ra, rb);
    }
  };
  const keysOf = (entry: CollectPlanEntry): string[] =>
    entry.hosts.length === 0 ? [`source:${entry.sourceId}`] : entry.hosts.map((h) => `host:${h}`);
  for (const entry of entries) {
    const keys = keysOf(entry);
    for (const key of keys) {
      if (!parent.has(key)) {
        parent.set(key, key);
      }
    }
    for (const key of keys.slice(1)) {
      union(keys[0] ?? key, key);
    }
  }
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const root = find(keysOf(entry)[0] ?? `source:${entry.sourceId}`);
    groups.set(root, [...(groups.get(root) ?? []), entry.sourceId]);
  }
  const ordered = [...groups.values()]
    .map((ids) => ids.sort(byteOrder))
    .sort((a, b) => b.length - a.length || byteOrder(a[0] ?? '', b[0] ?? ''));
  const count = Math.max(0, Math.min(maxShards, ordered.length));
  const shards: string[][] = Array.from({ length: count }, () => []);
  for (const ids of ordered) {
    let target = 0;
    for (let index = 1; index < shards.length; index += 1) {
      if ((shards[index]?.length ?? 0) < (shards[target]?.length ?? 0)) {
        target = index;
      }
    }
    shards[target]?.push(...ids);
  }
  return shards.map((ids) => ids.sort(byteOrder));
}

/** The plan for the filter. */
export function planCollect(
  inputs: PlanInputs,
  filter: PlanFilter,
  maxShards: number = MAX_COLLECT_SHARDS,
): CollectPlan {
  const { entries, summary } = decisions(inputs, filter);
  return { entries, shards: packShards(entries, maxShards), summary };
}

/**
 * The entries of the given source ids as the register and the hosts' modes stand now: a source
 * whose mode changed since the plan was made (a host struck out to `browser-local`, say) is
 * dropped with its reason, not collected.
 */
export function entriesForIds(
  ids: readonly string[],
  inputs: PlanInputs,
): { entries: CollectPlanEntry[]; dropped: DroppedSource[] } {
  const rows = new Map(inputs.rows.map((row) => [row.id, row] as const));
  const entries: CollectPlanEntry[] = [];
  const dropped: DroppedSource[] = [];
  for (const sourceId of ids) {
    const row = rows.get(sourceId);
    if (row === undefined) {
      dropped.push({ sourceId, reason: 'not_in_register' });
      continue;
    }
    const decided = decide(row, inputs);
    if (typeof decided === 'string') {
      dropped.push({ sourceId, reason: decided });
    } else {
      entries.push(decided);
    }
  }
  return { entries, dropped };
}

const SourceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);

/** The file `--plan-out` writes: each shard's source ids. */
export const CollectPlanFileSchema = z.strictObject({
  shards: z.array(z.array(SourceIdSchema).min(1)).max(MAX_COLLECT_SHARDS),
});
export type CollectPlanFile = z.infer<typeof CollectPlanFileSchema>;

/** The plan the run's shard jobs read: the plan job's shards, kept under the run's id. */
export const StoredCollectPlanSchema = z.strictObject({
  run_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  made_at: IsoInstantSchema,
  shards: CollectPlanFileSchema.shape.shards,
});
export type StoredCollectPlan = z.infer<typeof StoredCollectPlanSchema>;

/** `pipeline-state/browser/collect-plans/<run id>.json`: the plan job's shards for its run. */
export function collectPlanKey(runId: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(runId)) {
    throw new BucketKeyError('not a valid run id');
  }
  return `pipeline-state/browser/collect-plans/${runId}.json`;
}

export async function writeCollectPlan(bucket: DataBucket, plan: StoredCollectPlan): Promise<void> {
  await bucket.putJson(collectPlanKey(plan.run_id), plan, StoredCollectPlanSchema);
}

/** The run's stored plan, or null when the run has none (or it does not parse). */
export async function readCollectPlan(
  bucket: DataBucket,
  runId: string,
): Promise<StoredCollectPlan | null> {
  try {
    return await bucket.getJson(collectPlanKey(runId), StoredCollectPlanSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

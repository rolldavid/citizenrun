// Duration-balanced test shards (D-1038). Pure functions with node: imports only, so the CI jobs
// that check the shards run them with plain `node` before any install.
import { createHash } from 'node:crypto';

export type Shard = { readonly index: number; readonly count: number };

/** Measured milliseconds per test file identity, `<project>|<repository-relative path>`. */
export type DurationTable = Readonly<Record<string, number>>;

/** The estimate of a file with no measured duration in its project or anywhere. */
export const FALLBACK_MS = 1000;

/** A test file's identity: its Vitest project and its path from the repository root. */
export function testIdentity(project: string, file: string): string {
  return `${project}|${file}`;
}

/** The project part of an identity. */
export function projectOf(identity: string): string {
  const bar = identity.indexOf('|');
  return bar < 0 ? '' : identity.slice(0, bar);
}

/** Parses `<index>/<count>`, both positive integers and index at most count. */
export function parseShard(text: string): Shard {
  const match = /^(\d+)\/(\d+)$/.exec(text.trim());
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (match === null || index < 1 || count < 1 || index > count) {
    throw new Error(`shard "${text}" is not <index>/<count>`);
  }
  return { index, count };
}

/** Orders two texts by code unit, the same on every machine. */
export function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The sorted, distinct identities of a list. */
export function distinctSorted(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort(byText);
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/**
 * The estimate of every identity: its measured duration, else the median measured duration of its
 * project, else the median of the whole table, else FALLBACK_MS. The same inputs always give the
 * same estimates, so every shard of one run computes the same partition.
 */
export function estimates(ids: readonly string[], durations: DurationTable): Map<string, number> {
  const known = Object.entries(durations).filter(
    ([, ms]) => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0,
  );
  const perProject = new Map<string, number[]>();
  for (const [id, ms] of known) {
    const list = perProject.get(projectOf(id)) ?? [];
    list.push(ms);
    perProject.set(projectOf(id), list);
  }
  const overall = median(known.map(([, ms]) => ms)) ?? FALLBACK_MS;
  const result = new Map<string, number>();
  for (const id of ids) {
    const measured = durations[id];
    if (typeof measured === 'number' && Number.isFinite(measured) && measured >= 0) {
      result.set(id, measured);
    } else {
      result.set(id, median(perProject.get(projectOf(id)) ?? []) ?? overall);
    }
  }
  return result;
}

/** The identities with the longest first, so that no worker is left with a long file at the end. */
export function longestFirst(ids: readonly string[], durations: DurationTable): string[] {
  const weight = estimates(ids, durations);
  return distinctSorted(ids).sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0));
}

export type Partition = {
  /** The identities of each shard, sorted; shard i is element i - 1. */
  readonly shards: string[][];
  /** The estimated milliseconds of each shard. */
  readonly estimatesMs: number[];
  /** Identities with no measured duration, sorted. */
  readonly unseen: string[];
};

/**
 * Splits the identities into `count` shards by longest estimate first, each file going to the
 * shard with the least estimated time so far (the lowest index on a tie). Duplicate identities are
 * kept once. Every identity is in exactly one shard; a shard may be empty when there are fewer
 * files than shards.
 */
export function partition(
  ids: readonly string[],
  durations: DurationTable,
  count: number,
): Partition {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`shard count ${String(count)} is not a positive integer`);
  }
  const unique = distinctSorted(ids);
  const weight = estimates(unique, durations);
  const order = [...unique].sort((a, b) => {
    const diff = (weight.get(b) ?? 0) - (weight.get(a) ?? 0);
    return diff !== 0 ? diff : byText(a, b);
  });
  const shards: string[][] = Array.from({ length: count }, () => []);
  const loads: number[] = Array.from({ length: count }, () => 0);
  for (const id of order) {
    let target = 0;
    for (let index = 1; index < count; index += 1) {
      if ((loads[index] ?? 0) < (loads[target] ?? 0)) {
        target = index;
      }
    }
    shards[target]?.push(id);
    loads[target] = (loads[target] ?? 0) + (weight.get(id) ?? 0);
  }
  return {
    shards: shards.map((shard) => shard.sort(byText)),
    estimatesMs: loads.map((load) => Math.round(load)),
    unseen: unique.filter((id) => typeof durations[id] !== 'number'),
  };
}

/** SHA-256 of the sorted, distinct identities, one per line. */
export function digest(ids: readonly string[]): string {
  return createHash('sha256').update(distinctSorted(ids).join('\n')).digest('hex');
}

/**
 * The items in an order that only the seed and the items' own order decide (Fisher-Yates over a
 * mulberry32 stream).
 */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  for (let last = result.length - 1; last > 0; last -= 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const pick = Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * (last + 1));
    const moved = result[last] as T;
    result[last] = result[pick] as T;
    result[pick] = moved;
  }
  return result;
}

// Resolves every projection leaf to the one catalog entry that describes it, and counts the leaves
// left as debt per family.
import { fieldFamily } from '@citizenrun/shared';
import type { FreshnessFamily, FreshnessTable } from '@citizenrun/shared';
import type { CatalogEntry, LeafClass } from './entries.ts';
import type { ProjectionFamily, ProjectionLeaf } from './projection.ts';
import { PROJECTION_FAMILIES } from './projection.ts';

/** A leaf with the entry that describes it. */
export type ClassifiedLeaf = ProjectionLeaf & {
  readonly entry: string;
  readonly leafClass: LeafClass;
  readonly freshness: FreshnessFamily | null;
};

/** What classification found: every leaf once, and what did not resolve. */
export type Classification = {
  readonly leaves: readonly ClassifiedLeaf[];
  /** Leaf keys no entry matches. */
  readonly unmatched: readonly string[];
  /** Leaf keys two entries match equally well, with both entry ids. */
  readonly ambiguous: readonly { readonly key: string; readonly entries: readonly string[] }[];
  /** Ids of entries that match no leaf, other than proposed fields and the debt fallback. */
  readonly unused: readonly string[];
};

/** How well a pattern matches a key: null for no match, higher for more specific. */
export function matchRank(pattern: string, key: string): readonly [number, number] | null {
  if (pattern === '**') {
    return [0, 0];
  }
  const hash = pattern.indexOf('#');
  const keyHash = key.indexOf('#');
  if (hash < 0 || keyHash < 0 || pattern.slice(0, hash) !== key.slice(0, keyHash)) {
    return null;
  }
  const local = pattern.slice(hash + 1);
  const keyLocal = key.slice(keyHash + 1);
  if (local === '**') {
    return [1, 0];
  }
  if (local.endsWith('.**')) {
    const prefix = local.slice(0, -3);
    const next = keyLocal.charAt(prefix.length);
    if (
      keyLocal === prefix ||
      (keyLocal.startsWith(prefix) && (next === '.' || next === '[' || next === '{'))
    ) {
      return [2, prefix.length];
    }
    return null;
  }
  return local === keyLocal ? [3, local.length] : null;
}

function compareRank(a: readonly [number, number], b: readonly [number, number]): number {
  return a[0] === b[0] ? a[1] - b[1] : a[0] - b[0];
}

const FRESHNESS_TABLES: ReadonlySet<string> = new Set<FreshnessTable>([
  'offices',
  'elections',
  'filing_tracks',
  'officeholders',
  'jurisdictions',
  'districts',
  'results',
  'people',
]);

/** An entry's family: its own, or the family of its first full-bundle upstream column; null when neither. */
export function entryFreshness(entry: CatalogEntry): FreshnessFamily | null {
  if (entry.freshness !== null) {
    return entry.freshness;
  }
  for (const upstream of entry.upstream) {
    const match = /^([a-z_]+)\.([a-z_0-9]+)$/.exec(upstream);
    if (match !== null && FRESHNESS_TABLES.has(match[1] ?? '')) {
      return fieldFamily(match[1] as FreshnessTable, match[2] ?? ''); // the set holds only FreshnessTable names
    }
  }
  return null;
}

/** The best entry for one key, or the tie when two entries match equally well. */
function resolve(
  key: string,
  entries: readonly CatalogEntry[],
): { best: CatalogEntry | null; tied: string[] } {
  let best: { entry: CatalogEntry; rank: readonly [number, number] } | null = null;
  let tied: string[] = [];
  for (const entry of entries) {
    let rank: readonly [number, number] | null = null;
    for (const pattern of entry.match) {
      const found = matchRank(pattern, key);
      if (found !== null && (rank === null || compareRank(found, rank) > 0)) {
        rank = found;
      }
    }
    if (rank === null) {
      continue;
    }
    const order = best === null ? 1 : compareRank(rank, best.rank);
    if (order > 0) {
      best = { entry, rank };
      tied = [];
    } else if (order === 0 && best !== null && best.entry.id !== entry.id) {
      tied.push(entry.id);
    }
  }
  return {
    best: best?.entry ?? null,
    tied: best === null ? [] : tied.length === 0 ? [] : [best.entry.id, ...tied],
  };
}

/** Every leaf resolved to its entry. A leaf no entry matches is left out of `leaves` and named in `unmatched`. */
export function classifyLeaves(
  leaves: readonly ProjectionLeaf[],
  entries: readonly CatalogEntry[],
): Classification {
  const byKey = new Map<string, { best: CatalogEntry | null; tied: string[] }>();
  for (const leaf of leaves) {
    if (!byKey.has(leaf.key)) {
      byKey.set(leaf.key, resolve(leaf.key, entries));
    }
  }
  const classified: ClassifiedLeaf[] = [];
  for (const leaf of leaves) {
    const found = byKey.get(leaf.key);
    if (found?.best == null || found.tied.length > 0) {
      continue;
    }
    classified.push({
      ...leaf,
      entry: found.best.id,
      leafClass: found.best.leafClass,
      freshness: entryFreshness(found.best),
    });
  }
  const used = new Set(classified.map((leaf) => leaf.entry));
  const keys = [...byKey.keys()].sort();
  return {
    leaves: classified,
    unmatched: keys.filter((key) => byKey.get(key)?.best == null),
    ambiguous: keys
      .filter((key) => (byKey.get(key)?.tied.length ?? 0) > 0)
      .map((key) => ({ key, entries: byKey.get(key)?.tied ?? [] })),
    unused: entries
      .filter(
        (entry) =>
          entry.leafClass !== 'proposed' &&
          entry.leafClass !== 'unclassified' &&
          !used.has(entry.id),
      )
      .map((entry) => entry.id),
  };
}

/** Per family: the leaves, the leaves classified, and the leaves left unclassified or unmatched. */
export type FamilyDebt = {
  readonly family: ProjectionFamily;
  readonly leaves: number;
  readonly classified: number;
  readonly unclassified: number;
  readonly unclassifiedPaths: readonly string[];
};

/** The debt of every family, in family order, including families with none. */
export function unmappedByFamily(
  leaves: readonly ProjectionLeaf[],
  classification: Classification,
): FamilyDebt[] {
  const debtPaths = new Map<string, LeafClass | null>();
  for (const leaf of classification.leaves) {
    debtPaths.set(leaf.path, leaf.leafClass);
  }
  return PROJECTION_FAMILIES.map((family) => {
    const ofFamily = leaves.filter((leaf) => leaf.family === family);
    const debt = ofFamily
      .filter((leaf) => {
        const leafClass = debtPaths.get(leaf.path);
        return leafClass === undefined || leafClass === null || leafClass === 'unclassified';
      })
      .map((leaf) => leaf.path);
    return {
      family,
      leaves: ofFamily.length,
      classified: ofFamily.length - debt.length,
      unclassified: debt.length,
      unclassifiedPaths: debt,
    };
  });
}

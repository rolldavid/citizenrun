// The pinned manifest of the projection: one line per leaf (its annotated path, its kind and its
// entry), so a schema or catalog change shows as added, removed or changed paths. Holds no value.
import type { Classification } from './classify.ts';
import { CATALOG_REVISION, PROJECTION_ROOTS } from './projection.ts';

/** The manifest as committed. */
export type ProjectionManifest = {
  readonly catalogRevision: number;
  readonly roots: readonly string[];
  /** `<shape> <kind> <entry>`, in leaf order. */
  readonly leaves: readonly string[];
};

/** One leaf line split into its parts. */
export type ManifestLine = {
  readonly path: string;
  readonly shape: string;
  readonly kind: string;
  readonly entry: string;
};

/** The plain path of an annotated shape: without the `?` of an optional key and the `~` of a nullable step. */
export function plainPath(shape: string): string {
  return shape.replace(/[?~]/g, '');
}

/** One manifest line read back; throws on a line that does not have three parts. */
export function parseLine(line: string): ManifestLine {
  const parts = line.split(' ');
  if (parts.length !== 3 || parts.some((part) => part === '')) {
    throw new Error(`manifest line is not "<shape> <kind> <entry>": ${line}`);
  }
  const [shape, kind, entry] = parts as [string, string, string];
  return { path: plainPath(shape), shape, kind, entry };
}

/** The manifest of a classification. */
export function buildManifest(
  classification: Classification,
  roots: readonly string[] = PROJECTION_ROOTS.map((root) => root.name),
  catalogRevision: number = CATALOG_REVISION,
): ProjectionManifest {
  return {
    catalogRevision,
    roots,
    leaves: classification.leaves.map((leaf) => `${leaf.shape} ${leaf.kind} ${leaf.entry}`),
  };
}

/** The manifest as its file holds it: stable key order, two-space indent, a final newline. */
export function manifestText(manifest: ProjectionManifest): string {
  return `${JSON.stringify({ catalogRevision: manifest.catalogRevision, roots: manifest.roots, leaves: manifest.leaves }, null, 2)}\n`;
}

/** What changed between a pinned manifest and the current one, path by path. */
export type ManifestDrift = {
  readonly revisionChanged: boolean;
  readonly rootsChanged: boolean;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** A path in both whose optional or nullable steps, kind or entry differ, with what differs. */
  readonly changed: readonly {
    readonly path: string;
    readonly fields: readonly ('shape' | 'kind' | 'entry')[];
  }[];
};

/** The drift from `pinned` to `current`; empty lists and two false flags when they agree. */
export function reconcileManifest(
  pinned: ProjectionManifest,
  current: ProjectionManifest,
): ManifestDrift {
  const index = (manifest: ProjectionManifest): Map<string, ManifestLine> => {
    const byPath = new Map<string, ManifestLine>();
    for (const line of manifest.leaves) {
      const parsed = parseLine(line);
      if (byPath.has(parsed.path)) {
        throw new Error(`manifest lists ${parsed.path} twice`);
      }
      byPath.set(parsed.path, parsed);
    }
    return byPath;
  };
  const before = index(pinned);
  const after = index(current);
  const changed: { path: string; fields: ('shape' | 'kind' | 'entry')[] }[] = [];
  for (const [path, line] of after) {
    const old = before.get(path);
    if (old === undefined) {
      continue;
    }
    const fields = (['shape', 'kind', 'entry'] as const).filter(
      (field) => old[field] !== line[field],
    );
    if (fields.length > 0) {
      changed.push({ path, fields });
    }
  }
  return {
    revisionChanged: pinned.catalogRevision !== current.catalogRevision,
    rootsChanged: pinned.roots.join(',') !== current.roots.join(','),
    added: [...after.keys()].filter((path) => !before.has(path)),
    removed: [...before.keys()].filter((path) => !after.has(path)),
    changed,
  };
}

/** True when nothing drifted. */
export function isClean(drift: ManifestDrift): boolean {
  return (
    !drift.revisionChanged &&
    !drift.rootsChanged &&
    drift.added.length === 0 &&
    drift.removed.length === 0 &&
    drift.changed.length === 0
  );
}

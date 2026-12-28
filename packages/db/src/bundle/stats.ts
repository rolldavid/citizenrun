import { partsBehindOf } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { z } from 'zod';

// data_bundles.stats (T-data_bundles, D-458). Not strict: a key added later still parses.

export const GateResultSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  detail: z.string().max(2000).nullable(),
});
export type GateResult = z.infer<typeof GateResultSchema>;

export const BundleStatsSchema = z.object({
  schema_version: z.number().int().nullable(),
  geometry_version: z.string().nullable(),
  counts: z.record(
    z.string(),
    z.object({
      rows: z.number().int(),
      inserted: z.number().int(),
      updated: z.number().int(),
      retired: z.number().int(),
    }),
  ),
  gates: z.array(GateResultSchema),
  holds: z.array(z.string()),
  datasets: z.record(z.string(), z.object({ edition: z.string(), downloaded_on: z.string() })),
  two_source_fields: z.number().int().nullable(),
  notices: z
    .object({ deadline_changed: z.number().int(), new_candidacies: z.number().int() })
    .nullable(),
  matched_at: z.string().nullable(),
  match: z
    .object({
      known: z.number().int(),
      matched: z.number().int(),
      created: z.number().int(),
      queued: z.number().int(),
      gone: z.number().int(),
      results_closed: z.number().int(),
      /** Absent from a match before it was counted. */
      skipped: z.number().int().optional(),
    })
    .nullable(),
  /** Whether an admin approved the match, so that its new candidacies count towards no hold (D-1135). */
  match_approved: z.boolean().optional(),
  /**
   * By the name of its hold, a shrunken list the edition was held for: when the list was read and the
   * filings it lacked, as hashes (match.ts). An approval covers these and no other (D-1145).
   */
  lists_lacking: z
    .record(z.string(), z.object({ at: z.string(), filings: z.array(z.string()) }))
    .optional(),
  /** When this edition told of a list that no read has been complete of for days, by its source (match.ts). */
  lists_incomplete: z.record(z.string(), z.string()).optional(),
  /** The states and precinct maps this edition carries from an older one for days, with the days; absent when none. */
  parts_behind: z.record(z.string(), z.number().int()).optional(),
  /** Campaign links skipped because their `filing:` key is not yet in candidacy_filings (D-945); absent without the file. */
  pending_links: z.number().int().optional(),
  /**
   * The rows of a file the load left out, by file and reason, never by value; `counts.<table>.rows`
   * still has them. Only the files of LENIENT_FILES have such rows (D-1125, D-1166); absent without them.
   */
  refused_rows: z.record(z.string(), z.record(z.string(), z.number().int())).optional(),
  /**
   * The items the load left out inside rows it took, by file and reason, never by value: the answers of
   * an office for its seats without a name, and the day of a holder's list; absent when there are none.
   */
  left_out_items: z.record(z.string(), z.record(z.string(), z.number().int())).optional(),
  /** The pages this load joined to another, and those it parted again (T-person_merges); absent for none. */
  joined_people: z.object({ joined: z.number().int(), separated: z.number().int() }).optional(),
  /** The checksum of every file of a full bundle, by name; what the next load compares (D-1135). */
  source_files: z.record(z.string(), z.string()).optional(),
  /** What the load read beside the bundle, as one hash (loaderState, D-1135). */
  source_state: z.string().optional(),
  /** Set on an edition that is loading: it is not to record source_state (readEverythingNext, D-1135). */
  read_everything_next: z.boolean().optional(),
  /** The files left out because the live edition had the same (D-1135); absent when none was. */
  skipped_files: z.array(z.string()).optional(),
});
export type BundleStats = z.infer<typeof BundleStatsSchema>;

/** The stats of a load whose manifest could not be read: every key written, nothing known. */
export function emptyStats(): BundleStats {
  return {
    schema_version: null,
    geometry_version: null,
    counts: {},
    gates: [],
    holds: [],
    datasets: {},
    two_source_fields: null,
    notices: { deadline_changed: 0, new_candidacies: 0 },
    matched_at: null,
    match: null,
  };
}

/** schema_version, geometry_version, datasets (edition and downloaded_on only) and two_source_fields from the manifest; counts {}, gates [], holds [],
 *  notices { deadline_changed: 0, new_candidacies: 0 }, matched_at null, match null. */
export function initialStats(manifest: BundleManifest): BundleStats {
  const datasets: BundleStats['datasets'] = {};
  for (const [name, dataset] of Object.entries(manifest.datasets)) {
    datasets[name] = { edition: dataset.edition, downloaded_on: dataset.downloaded_on };
  }
  const behind = partsBehindOf(manifest.checks);
  return {
    ...emptyStats(),
    ...(Object.keys(behind).length === 0 ? {} : { parts_behind: behind }),
    schema_version: manifest.schema_version,
    geometry_version: manifest.geometry_version,
    datasets,
    two_source_fields: manifest.two_source_fields,
  };
}

/** The first gate of `stats.gates` that failed, or null. */
export function firstFailedGate(stats: BundleStats): GateResult | null {
  return stats.gates.find((gate) => !gate.passed) ?? null;
}

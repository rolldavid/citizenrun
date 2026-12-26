// One key from two sources (PIPE-results-state): a state-export row and a MEDSL row with
// the same source key.
import type { BResult } from '@citizenrun/shared';

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A row is a state-export row when its source_url's host is a results_host of data/sources.yaml. */
export function isStateExportRow(row: BResult, resultsHosts: ReadonlySet<string>): boolean {
  if (row.source_url === null) {
    return false;
  }
  let host: string;
  try {
    host = new URL(row.source_url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return resultsHosts.has(host);
}

/** On one source_key a certified state-export row with votes wins; a vote-less unopposed row fills missing keys without overwriting a ballot tally; a key in one list only keeps its row. Output sorted by source_key in byte order. */
export function mergeResultRows(
  medsl: readonly BResult[],
  state: readonly BResult[],
): readonly BResult[] {
  const merged = new Map<string, BResult>();
  for (const row of medsl) {
    merged.set(row.source_key, row);
  }
  for (const row of state) {
    const existing = merged.get(row.source_key);
    if (
      existing === undefined ||
      (row.certified && (row.total_votes !== null || existing.total_votes === null))
    ) {
      merged.set(row.source_key, row);
    }
  }
  return [...merged.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

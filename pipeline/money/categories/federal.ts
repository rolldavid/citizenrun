// PIPE-money-categories: the federal assembly (D-946). Per recipient committee of a cycle, its
// partials merged into `CategoryCells` for the breakdowns, and the scope's cents by how they were
// classified for `money_scopes.category_split`. Superseded filings come from the committee's own
// electronic filings and from the filings log's coverage periods (PIPE-money-raw rule 4). Reads
// private partials; returns only cells, cents and capped bounds.
import type { CategoryCells } from '@citizenrun/shared/funding';
import { bucketKeys } from '../../lib/bucket.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { FilingLogEntrySchema } from '../types.ts';
import type { FilingLogEntry } from '../types.ts';
import { listPartialCommittees, mergePartials, readPartials } from './partials.ts';
import type { MethodCents } from './partials.ts';

export type FederalCells = {
  readonly cycle: number;
  /** Per recipient committee, its itemised individual receipts by category. Sorted by committee id. */
  readonly committees: ReadonlyMap<string, CategoryCells>;
  /** The scope's cents by method, over every committee (`category_split`, individuals). */
  readonly methodCents: MethodCents;
  readonly counts: {
    readonly committees: number;
    readonly unknownCodeLines: number;
    readonly flooredCells: number;
    readonly supersededByLog: number;
  };
};

/**
 * Per committee, the file numbers the filings log shows superseded: of the filings sharing one
 * coverage period, every one but the highest file number.
 */
export function supersededByLog(log: readonly FilingLogEntry[]): Map<string, Set<number>> {
  const byPeriod = new Map<string, { committeeId: string; numbers: number[] }>();
  for (const entry of log) {
    if (entry.coverageFrom === null || entry.coverageThrough === null) continue;
    const key = `${entry.committeeId}|${entry.coverageFrom}|${entry.coverageThrough}`;
    const found = byPeriod.get(key);
    if (found === undefined) {
      byPeriod.set(key, { committeeId: entry.committeeId, numbers: [entry.fileNumber] });
    } else {
      found.numbers.push(entry.fileNumber);
    }
  }
  const out = new Map<string, Set<number>>();
  for (const { committeeId, numbers } of byPeriod.values()) {
    const newest = Math.max(...numbers);
    for (const n of numbers) {
      if (n === newest) continue;
      let set = out.get(committeeId);
      if (set === undefined) {
        set = new Set();
        out.set(committeeId, set);
      }
      set.add(n);
    }
  }
  return out;
}

/** `pipeline-state/funding/filings.ndjson.gz`, or [] when it does not exist. */
async function readFilingsLog(ctx: RunContext): Promise<FilingLogEntry[]> {
  const found = await ctx.bucket.getStream(bucketKeys.fundingStateKey('filings.ndjson.gz'));
  if (found === null) return [];
  const out: FilingLogEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) out.push(entry);
  return out;
}

/**
 * The cells of every recipient committee of a federal cycle (PIPE-money-categories step 6), for the
 * breakdowns, and the scope's cents by method.
 */
export async function federalCells(
  ctx: RunContext,
  cycle: number,
  opts: { readonly files?: CategoryFiles; readonly filingsLog?: readonly FilingLogEntry[] } = {},
): Promise<FederalCells> {
  const files = opts.files ?? (await loadCategoryFiles());
  const sorts = new Map(files.scheme.categories.map((category) => [category.code, category.sort]));
  const superseded = supersededByLog(opts.filingsLog ?? (await readFilingsLog(ctx)));
  const committees = new Map<string, CategoryCells>();
  const methodCents: MethodCents = { rule: 0, model: 0, none: 0 };
  let unknownCodeLines = 0;
  let flooredCells = 0;
  let supersededCount = 0;
  for (const committeeId of await listPartialCommittees(ctx.bucket, cycle)) {
    const lines = await readPartials(ctx.bucket, cycle, committeeId);
    const fromLog = superseded.get(committeeId) ?? new Set<number>();
    supersededCount += fromLog.size;
    const merged = mergePartials(lines, { sorts, superseded: fromLog });
    if (merged.cells.baseCents === 0 && merged.cells.subjectBound === 0) continue;
    committees.set(committeeId, merged.cells);
    methodCents.rule += merged.methodCents.rule;
    methodCents.model += merged.methodCents.model;
    methodCents.none += merged.methodCents.none;
    unknownCodeLines += merged.unknownCodeLines;
    flooredCells += merged.flooredCells;
  }
  ctx.log.info('categories.federal_cells', {
    cycle,
    committees: committees.size,
    unknownCodeLines,
    flooredCells,
  });
  return {
    cycle,
    committees,
    methodCents,
    counts: {
      committees: committees.size,
      unknownCodeLines,
      flooredCells,
      supersededByLog: supersededCount,
    },
  };
}

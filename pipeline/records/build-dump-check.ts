// `records-dump-check` (PIPE-records-openstates step 1; the weekly states job's test): whether the
// Open States monthly dump the next run would read is new for any pilot state. Read-only: the one
// request is the located dump's range request; nothing is written.
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { recordsStateKey } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { DumpNotFound, locateDump } from '../sources/openstates-dump/locate.ts';
import type { LocatedDump } from '../sources/openstates-dump/locate.ts';
import { DumpCursorSchema } from './rows.ts';

export type DumpCheckOptions = {
  /** `bodies.yaml`'s entries; the repository's when absent. */
  readonly bodies?: readonly RecordsBodyEntry[];
  /** Finds the dump; `locateDump` when absent. */
  readonly locate?: (ctx: RunContext) => Promise<LocatedDump>;
};

/** The distinct states of the Open States bodies, in body `sort` order. */
export function openstatesStates(bodies: readonly RecordsBodyEntry[]): string[] {
  const out: string[] = [];
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (body.source !== 'openstates' || body.state === null) continue;
    if (!out.includes(body.state)) out.push(body.state);
  }
  return out;
}

/**
 * `isNew` when the cursor entry of at least one listed state is missing or differs from the
 * located dump in `dump_month` or `last_modified`. With no dump found this month or last, nothing
 * is new.
 */
export async function runDumpCheck(
  ctx: RunContext,
  opts: DumpCheckOptions = {},
): Promise<{ isNew: boolean; states: string[] }> {
  const states = openstatesStates(opts.bodies ?? loadRecordsFiles(repoRoot()).bodies ?? []);
  let located: LocatedDump;
  try {
    located = await (opts.locate ?? locateDump)(ctx);
  } catch (error) {
    if (!(error instanceof DumpNotFound)) throw error;
    ctx.log.warn('records.dump_not_found', {});
    return { isNew: false, states };
  }
  const cursor = (await ctx.bucket.getJson(
    recordsStateKey('dump-cursor.json'),
    DumpCursorSchema,
  )) ?? {
    states: {},
  };
  const isNew = states.some((state) => {
    const entry = cursor.states[state];
    return (
      entry === undefined ||
      entry.dump_month !== located.month ||
      entry.last_modified !== located.lastModified
    );
  });
  ctx.log.info('records.dump_checked', { isNew, states: states.length });
  return { isNew, states };
}

/** The two lines the command prints, for `$GITHUB_OUTPUT`. */
export function dumpCheckLines(result: { isNew: boolean; states: readonly string[] }): string[] {
  return [`new=${String(result.isNew)}`, `states=${JSON.stringify(result.states)}`];
}

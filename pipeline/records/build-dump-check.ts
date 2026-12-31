// `records-dump-check` (PIPE-records-openstates step 1; the weekly states job's test): whether the
// Open States monthly dump the next run would read is new for any pilot state. Read-only: the one
// request is the located dump's range request; nothing is written.
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile, RecordsBodyEntry } from '../lib/data-files-records.ts';
import { recordsStateKey } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { DumpNotFound, locateDump } from '../sources/openstates-dump/locate.ts';
import type { LocatedDump } from '../sources/openstates-dump/locate.ts';
import { DumpFetchFailed } from '../sources/openstates-dump/range.ts';
import {
  isReaderScope,
  isWindowExpanded,
  needsReaderReplay,
  stateWindowFrom,
} from './dump-reader.ts';
import { DumpCursorSchema } from './rows.ts';

export type DumpCheckOptions = {
  /** A manual retry checks only the listed Open States bodies. */
  readonly scope?: string;
  readonly aliases?: ReadonlyMap<string, RecordsAliasesFile>;
  /** `bodies.yaml`'s entries; the repository's when absent. */
  readonly bodies?: readonly RecordsBodyEntry[];
  /** Finds the dump; `locateDump` when absent. */
  readonly locate?: (ctx: RunContext) => Promise<LocatedDump>;
};

/** The distinct states of the Open States bodies, in body `sort` order. */
export function openstatesStates(bodies: readonly RecordsBodyEntry[], scope?: string): string[] {
  const out: string[] = [];
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (body.source !== 'openstates' || body.state === null) continue;
    if (!out.includes(body.state)) out.push(body.state);
  }
  if (scope === undefined) return out;
  const requested = scope.split(',');
  const selected = out.filter((state) => requested.includes(state));
  if (selected.length !== requested.length)
    throw new RangeError('Unknown or duplicate Open States scope');
  return selected;
}

/**
 * `isNew` when the cursor entry of at least one listed state is missing, differs from the located
 * dump in `dump_month` or `last_modified`, or covers a narrower window than configured, or when an
 * explicit scope needs a reviewed reader or alias correction.
 */
export async function runDumpCheck(
  ctx: RunContext,
  opts: DumpCheckOptions = {},
): Promise<{ isNew: boolean; states: string[] }> {
  const files = opts.bodies ? undefined : loadRecordsFiles(repoRoot());
  const allBodies = opts.bodies ?? files?.bodies ?? [];
  const states = openstatesStates(allBodies, opts.scope);
  let located: LocatedDump;
  try {
    located = await (opts.locate ?? locateDump)(ctx);
  } catch (error) {
    // A requested repair cannot succeed without a source. The weekly poll may find no release,
    // or the host may refuse automated reads (403 / blocked_host / challenge).
    if (opts.scope === undefined && error instanceof DumpNotFound) {
      ctx.log.warn('records.dump_not_found', {});
      return { isNew: false, states };
    }
    if (
      opts.scope === undefined &&
      error instanceof DumpFetchFailed &&
      (error.status === 403 ||
        error.reason === 'blocked_host' ||
        error.reason === 'forbidden_host' ||
        error.reason === 'challenge' ||
        error.reason === 'http_403')
    ) {
      ctx.log.warn('records.dump_host_refused', {
        reason: error.reason,
        status: error.status,
      });
      return { isNew: false, states };
    }
    throw error;
  }
  const cursor = (await ctx.bucket.getJson(
    recordsStateKey('dump-cursor.json'),
    DumpCursorSchema,
  )) ?? {
    states: {},
  };
  const changed = states.some((state) => {
    const entry = cursor.states[state];
    return (
      entry === undefined ||
      entry.dump_month !== located.month ||
      entry.last_modified !== located.lastModified ||
      isWindowExpanded(entry, stateWindowFrom(allBodies, state))
    );
  });
  // Only explicit selections comprised entirely of reviewed readers can
  // reopen the same release. Each shard rechecks its own receipt before I/O.
  let replay = false;
  if (!changed && opts.scope !== undefined && states.every(isReaderScope)) {
    for (const state of states) {
      const entry = cursor.states[state];
      if (
        entry &&
        (await needsReaderReplay(ctx, state, entry, (opts.aliases ?? files?.aliases)?.get(state)))
      ) {
        replay = true;
        break;
      }
    }
  }
  const isNew = changed || replay;
  ctx.log.info('records.dump_checked', { isNew, states: states.length, replay });
  return { isNew, states };
}

/** The two lines the command prints, for `$GITHUB_OUTPUT`. */
export function dumpCheckLines(result: { isNew: boolean; states: readonly string[] }): string[] {
  return [`new=${String(result.isNew)}`, `states=${JSON.stringify(result.states)}`];
}

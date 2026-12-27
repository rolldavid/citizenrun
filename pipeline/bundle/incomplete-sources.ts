// The filing sources written as no complete list (`snapshot: 'none'`) although they were read: while
// that lasts no withdrawal of the source is seen (D-328), so the days are counted and shown, in the
// edition's checks and in the log, as a state's fallback days are.
import { IsoDateSchema, SlugSchema, StateCodeSchema, filingsReadChecks } from '@citizenrun/shared';
import type { FilingsRead, Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { ManifestCheck } from './checks.ts';

export const INCOMPLETE_SOURCES_KEY = 'pipeline-state/filings/incomplete-sources.json';

/** From this day on a source that is still no complete list raises the alarm. */
export const INCOMPLETE_ALARM_DAYS = 3;

const IncompleteSourcesSchema = z.array(
  z.strictObject({ source: SlugSchema, state: StateCodeSchema, first_day: IsoDateSchema }),
);
type IncompleteSources = z.infer<typeof IncompleteSourcesSchema>;

type WrittenSource = {
  readonly source: string;
  readonly state: string;
  readonly snapshot: 'full' | 'none';
};

/** What is known of the read behind a source of the edition. */
type SourceRead = {
  readonly proven: FilingsRead;
  /** The rows of the list the edition was to have and left out. */
  readonly cut: number;
};

/**
 * What the edition says of the read of one source: all it proves for a complete list. One with rows left
 * out proves nothing, and says since when that lasts and how many rows could not be used, so that it is
 * told of like a list that is never read completely. One that is `'none'` for its state fell back says
 * nothing.
 */
function readChecks(
  { source, state, snapshot }: WrittenSource,
  { proven, cut }: SourceRead,
  firstDay: string,
): ManifestCheck[] {
  if (snapshot === 'full') return filingsReadChecks(source, state, proven);
  if (cut === 0) return [];
  const cutSince = `${firstDay}T00:00:00.000Z`;
  const since = proven.incomplete?.since ?? cutSince;
  return filingsReadChecks(source, state, {
    complete: false,
    incomplete: {
      since: since < cutSince ? since : cutSince,
      bad_rows: (proven.incomplete?.bad_rows ?? 0) + cut,
    },
    unstated: [],
  });
}

const MS_PER_DAY = 86_400_000;

/** The days since `first`, that day included. */
export function daysSince(first: string, today: string): number {
  return Math.max(1, Math.round((Date.parse(today) - Date.parse(first)) / MS_PER_DAY) + 1);
}

async function readIncomplete(bucket: DataBucket): Promise<IncompleteSources> {
  try {
    return (await bucket.getJson(INCOMPLETE_SOURCES_KEY, IncompleteSourcesSchema)) ?? [];
  } catch (error) {
    if (error instanceof BucketJsonError) return [];
    throw error;
  }
}

/**
 * The checks of an edition with these filing sources, none of them blocking, and what to store after
 * its pointer: a source keeps its first day until an edition writes it as a complete list again.
 * `reads` has the read of each of `written`, in their order.
 */
export async function incompleteSources(
  ctx: { readonly bucket: DataBucket; readonly log: Logger; readonly today: string },
  written: readonly WrittenSource[],
  reads: readonly SourceRead[],
): Promise<{ readonly checks: ManifestCheck[]; readonly save: () => Promise<void> }> {
  const before = await readIncomplete(ctx.bucket);
  const same = (a: { source: string; state: string }) => (b: { source: string; state: string }) =>
    a.source === b.source && a.state === b.state;
  const now = written
    .filter((entry) => entry.snapshot === 'none')
    .map(({ source, state }) => ({
      source,
      state,
      first_day: before.find(same({ source, state }))?.first_day ?? ctx.today,
    }));
  // What this edition does not carry is as it was.
  const next = [...before.filter((entry) => !written.some(same(entry))), ...now];
  const alarms: string[] = [];
  const lines = now.map(({ source, state, first_day }) => {
    const days = daysSince(first_day, ctx.today);
    const line = `${source} ${state} days=${String(days)}`;
    ctx.log.warn('filings.source_incomplete', { source, state, days });
    if (days >= INCOMPLETE_ALARM_DAYS) {
      alarms.push(line);
      ctx.log.warn('filings.source_incomplete_alarm', { source, state, days });
    }
    return line;
  });
  const check = (name: string, of: readonly string[]): ManifestCheck[] =>
    of.length === 0 ? [] : [{ name, passed: true, detail: of.join('; ').slice(0, 2000) }];
  return {
    checks: [
      ...check('filing_sources_incomplete', lines),
      ...check('filing_sources_incomplete_alarm', alarms),
      ...written.flatMap((entry, at) => {
        const read = reads[at];
        const firstDay = now.find(same(entry))?.first_day ?? ctx.today;
        return read === undefined ? [] : readChecks(entry, read, firstDay);
      }),
    ],
    save: async () => {
      if (before.length === 0 && next.length === 0) return;
      await ctx.bucket.putJson(INCOMPLETE_SOURCES_KEY, next, IncompleteSourcesSchema);
    },
  };
}

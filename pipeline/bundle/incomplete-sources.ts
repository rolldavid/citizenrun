// The filing sources written as no complete list (`snapshot: 'none'`) although they were read: while
// that lasts no withdrawal of the source is seen (D-328), so the days are counted and shown, in the
// edition's checks and in the log, as a state's fallback days are.
import { IsoDateSchema, SlugSchema, StateCodeSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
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

const MS_PER_DAY = 86_400_000;

function daysSince(first: string, today: string): number {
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
 */
export async function incompleteSources(
  ctx: { readonly bucket: DataBucket; readonly log: Logger; readonly today: string },
  written: readonly WrittenSource[],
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
    ],
    save: async () => {
      if (before.length === 0 && next.length === 0) return;
      await ctx.bucket.putJson(INCOMPLETE_SOURCES_KEY, next, IncompleteSourcesSchema);
    },
  };
}

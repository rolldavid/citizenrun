// The minutes passes in the labels queue (PIPE-records-minutes step 4, D-942 O-Q): each new text
// unit gets a `minutes_a` and a `minutes_b` entry together, with its jurisdiction's population and
// its meeting date, which order the passes; a text whose findings exist is not queued again. The resolver gives
// `ai-submit --kind minutes` each entry's body name, meeting date and stored text, nothing else
// (INV-72: no roster, party or earlier vote reaches a request).
import { gunzipSync } from 'node:zlib';
import { MINUTES_KINDS } from './label-queue-entry.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';
import { minutesFixedBlock, minutesUserText } from '@citizenrun/ai';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { MinutesResolver } from '../extract/minutes-submit.ts';
import { enqueueLabels } from './label-queue.ts';
import { readMinutesBodies } from './minutes-index.ts';

/** One text unit to read: its hash and length, its body, meeting date and population. */
export type MinutesUnitJob = {
  readonly textSha256: string;
  readonly textChars: number;
  readonly bodyKey: string;
  readonly bodyName: string;
  readonly meetingDate: string | null;
  readonly population: number | null;
};

/** PIPE-text-extract rule 6: the fixed block and the request's text at 2.5 characters a token. */
function estimate(job: MinutesUnitJob, pass: 'A' | 'B'): number {
  const user = minutesUserText({ bodyName: job.bodyName, meetingDate: job.meetingDate, text: '' });
  return Math.max(
    1,
    Math.ceil((minutesFixedBlock(pass).length + user.length + job.textChars) / 2.5),
  );
}

/** Both passes of each unit, queued together. */
export function minutesQueueEntries(jobs: readonly MinutesUnitJob[], now: Date): LabelQueueEntry[] {
  return jobs.flatMap((job) =>
    MINUTES_KINDS.map((kind): LabelQueueEntry => ({
      kind,
      text_sha256: job.textSha256,
      body: job.bodyKey,
      version_key: null,
      items: null,
      page_url: null,
      last_vote_on: job.meetingDate,
      est_input_tokens: Math.min(60_000, estimate(job, kind === 'minutes_a' ? 'A' : 'B')),
      attempt: 1,
      enqueued_at: now.toISOString(),
      ...(job.population === null ? {} : { population: job.population }),
    })),
  );
}

/** Adds the units' passes to the labels queue; a pass whose findings exist is skipped. */
export async function enqueueMinutes(
  bucket: DataBucket,
  jobs: readonly MinutesUnitJob[],
  now: Date,
): Promise<{ added: number; skippedDone: number }> {
  return enqueueLabels(bucket, minutesQueueEntries(jobs, now));
}

/** A stored text by its hash; null when the cache does not hold it. */
export async function cachedText(bucket: DataBucket, textSha256: string): Promise<string | null> {
  const bytes = await bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

/**
 * The resolver of `ai-submit --kind minutes`: each entry's body name from the states' minutes
 * bodies files, its meeting date from the entry, and its text from the text cache exactly as
 * stored; null when the body or the text is no longer known.
 */
export async function minutesResolver(ctx: RunContext): Promise<MinutesResolver> {
  const names = new Map<string, string>();
  for (const state of PIPELINE_STATES) {
    const file = await readMinutesBodies(ctx.bucket, state.code);
    for (const body of file?.bodies ?? []) names.set(body.key, body.name);
  }
  return async (entry) => {
    const bodyName = entry.body === null ? undefined : names.get(entry.body);
    if (bodyName === undefined) return null;
    const text = await cachedText(ctx.bucket, entry.text_sha256);
    if (text === null || text === '') return null;
    return { bodyName, meetingDate: entry.last_vote_on, text };
  };
}

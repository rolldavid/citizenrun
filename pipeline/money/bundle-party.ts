// A person's party for the equal-treatment report (PIPE-money-reports): the people rows of the
// earlier stages (whose `party` went through normaliseParty, PIPE-data-parties), and for a
// `filing:` person its filing row's party. Only the people the bundle's finance links name are
// kept; nothing else of a person is read. A party that is not known is null (`none` in the report).
import { z } from 'zod';
import { metaFileName } from '../filings/state-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageId } from '../lib/runner.ts';

const PersonPartySchema = z.object({ source_key: z.string(), party: z.string().nullable() });
const FilingPartySchema = z.object({
  filing_key: z.string(),
  raw: z.object({ party: z.string().nullable() }),
});
const STATE_META = /^([A-Z]{2})\/_meta\.json$/;
const FILING_PERSON = 'filing:';

/** The scopes that have a `_meta.json` for the stage, in byte order. */
async function scopesOf(ctx: RunContext, stage: StageId): Promise<string[]> {
  const sample = bucketKeys.stageMeta(stage, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const scopes: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const scope = STATE_META.exec(info.key.slice(prefix.length))?.[1];
    if (scope !== undefined) {
      scopes.push(scope);
    }
  }
  return scopes.sort();
}

/** Every row of one stage file, or [] with a warning when it is missing or does not match. */
async function rowsOrNone<T>(
  ctx: RunContext,
  stage: StageId,
  scope: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  try {
    for await (const row of readStageRows(ctx.bucket, stage, scope, file, schema)) {
      out.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('money.input_missing', { stage, scope, file });
      return [];
    }
    throw error;
  }
  return out;
}

const PEOPLE_STAGES: readonly StageId[] = ['s02-known', 's09-people'];

/**
 * The party of each of `personKeys` that the earlier stages know: a person row's `party` (a later
 * stage's non-null value wins), and a `filing:<filing key>` person's filing row `raw.party`.
 */
export async function loadPartyOf(
  ctx: RunContext,
  personKeys: ReadonlySet<string>,
): Promise<(personKey: string) => string | null> {
  const parties = new Map<string, string>();
  for (const stage of PEOPLE_STAGES) {
    for (const scope of await scopesOf(ctx, stage)) {
      const meta = await readStageMeta(ctx.bucket, stage, scope);
      if (meta?.files.some((file) => file.name === 'people') !== true) {
        continue;
      }
      for (const row of await rowsOrNone(ctx, stage, scope, 'people', PersonPartySchema)) {
        if (row.party !== null && personKeys.has(row.source_key)) {
          parties.set(row.source_key, row.party);
        }
      }
    }
  }
  const filingKeys = new Set(
    [...personKeys]
      .filter((key) => key.startsWith(FILING_PERSON))
      .map((key) => key.slice(FILING_PERSON.length)),
  );
  if (filingKeys.size > 0) {
    for (const scope of await scopesOf(ctx, 's08-filings')) {
      const meta = await readStageMeta(ctx.bucket, 's08-filings', scope);
      // A source's rows file is named by the source id alone; its facts and snapshot files carry a suffix.
      const files = (meta?.files ?? [])
        .map((file) => file.name)
        .filter((name) => !name.endsWith('_facts') && !name.endsWith('_snapshot'))
        .filter((name) => metaFileName(name.replaceAll('_', '-'), 'rows') === name);
      for (const file of files) {
        for (const row of await rowsOrNone(ctx, 's08-filings', scope, file, FilingPartySchema)) {
          if (row.raw.party !== null && filingKeys.has(row.filing_key)) {
            parties.set(`${FILING_PERSON}${row.filing_key}`, row.raw.party);
          }
        }
      }
    }
  }
  return (personKey) => parties.get(personKey) ?? null;
}

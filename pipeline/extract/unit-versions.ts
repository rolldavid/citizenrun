// Pass A's prompt version per text unit, from the kind of the crawl's pages that hold it
// (`extract-v4` on notice pages, `extract-v3` on roster pages, `extract-v1` on every other), and
// the check that sends a notice text, or a roster text whose holders were read, under an earlier
// version through pass A once more (D-1017; 7.2).
import {
  EXTRACT_PROMPT_VERSION,
  EXTRACT_PROMPT_VERSIONS,
  EXTRACT_V4_PROMPT_VERSION,
  extractPromptVersionFor,
} from '@citizenrun/ai';
import type { ExtractPromptVersion } from '@citizenrun/ai';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';

/** The later of two prompt versions. */
function latest(
  a: ExtractPromptVersion | undefined,
  b: ExtractPromptVersion,
): ExtractPromptVersion {
  return a !== undefined && EXTRACT_PROMPT_VERSIONS.indexOf(a) > EXTRACT_PROMPT_VERSIONS.indexOf(b)
    ? a
    : b;
}

/**
 * The prompt version of each unit of a state's crawl `units` file, by unit hash: the latest that
 * any page holding the unit is asked with, so a unit on a notice page is `extract-v4`.
 * Kept per bucket, state and file hash, so a run reads each units file once and a new crawl output
 * is read again.
 */
const unitVersionCache = new WeakMap<
  DataBucket,
  Map<string, ReadonlyMap<string, ExtractPromptVersion>>
>();

async function unitVersions(
  bucket: DataBucket,
  state: string,
): Promise<ReadonlyMap<string, ExtractPromptVersion> | null> {
  const meta = await readStageMeta(bucket, 's06-crawl', state);
  const file = meta?.files.find((f) => f.name === S06_CRAWL_FILES.units);
  if (file === undefined) {
    return null;
  }
  let byFile = unitVersionCache.get(bucket);
  if (byFile === undefined) {
    byFile = new Map();
    unitVersionCache.set(bucket, byFile);
  }
  const cacheKey = `${state}|${file.sha256}`;
  const cached = byFile.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const versions = new Map<string, ExtractPromptVersion>();
  try {
    for await (const unit of readStageRows(
      bucket,
      's06-crawl',
      state,
      S06_CRAWL_FILES.units,
      UnitRowSchema,
    )) {
      versions.set(
        unit.unit_sha256,
        latest(versions.get(unit.unit_sha256), extractPromptVersionFor(unit.page_kind)),
      );
    }
  } catch (error) {
    // The crawl is replacing the file: its kinds are not known this time, and nothing is cached.
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      return null;
    }
    throw error;
  }
  byFile.set(cacheKey, versions);
  return versions;
}

/**
 * Pass A's prompt version for an entry, from the kind of the crawl's current pages that hold its
 * text: `extract-v4` for a notice page, `extract-v3` for a roster page, else `extract-v1`. A text
 * the state's units file does not list, or a units file being replaced, keeps `extract-v1`.
 */
export async function promptVersionForEntry(
  bucket: DataBucket,
  entry: { readonly text_sha256: string; readonly state: string },
): Promise<ExtractPromptVersion> {
  const versions = await unitVersions(bucket, entry.state);
  return versions?.get(entry.text_sha256) ?? EXTRACT_PROMPT_VERSION;
}

/** Maximum attempts for a retryable failure status (`truncated` or `invalid`). */
export const MAX_RETRYABLE_ATTEMPTS = 2;

const RETRYABLE_STATUSES: ReadonlySet<string> = new Set(['truncated', 'invalid']);

/** Minimal fields checked to decide whether a retryable status should be attempted again. */
const RetryableFileSchema = z.object({
  status: z.string(),
  attempt: z.int().min(1).optional(),
});

/** True when a findings file ended with a retryable failure below the attempt cap. */
export function retryableFindingsStale(file: unknown): boolean {
  const parsed = RetryableFileSchema.safeParse(file);
  if (!parsed.success) {
    return false;
  }
  return (
    RETRYABLE_STATUSES.has(parsed.data.status) &&
    (parsed.data.attempt ?? 1) < MAX_RETRYABLE_ATTEMPTS
  );
}

/** What the check reads of a pass A findings file; anything else in it is ignored. */
const PassAFileSchema = z.object({
  text_sha256: z.string(),
  state: z.string(),
  status: z.string(),
  prompt_version: z.string(),
  findings: z.array(z.object({ field: z.string() })),
  attempt: z.int().min(1).optional(),
});

/** The position of a recorded prompt version, or -1 for one this code does not know. */
function versionIndex(version: string): number {
  return (EXTRACT_PROMPT_VERSIONS as readonly string[]).indexOf(version);
}

/**
 * True when a pass A findings file was made under an earlier prompt version than its text is
 * asked with now, and either the text is now asked with `extract-v4` (a notice page, whose model
 * answered: 7.2, the new fields matter there) or the file kept a holder name (a roster page, whose
 * holders' seats and term ends are asked; D-1017). The text is extracted once more; the new file
 * carries the current version, so this happens once. A file this check cannot read, or whose
 * version it does not know, is left as it is.
 */
export async function passAFindingsStale(bucket: DataBucket, file: unknown): Promise<boolean> {
  const parsed = PassAFileSchema.safeParse(file);
  if (!parsed.success) {
    return false;
  }
  const a = parsed.data;
  if (RETRYABLE_STATUSES.has(a.status)) {
    return (a.attempt ?? 1) < MAX_RETRYABLE_ATTEMPTS;
  }
  const recorded = versionIndex(a.prompt_version);
  if (recorded === -1 || (a.status !== 'ok' && a.status !== 'no_value')) {
    return false;
  }
  const now = await promptVersionForEntry(bucket, { text_sha256: a.text_sha256, state: a.state });
  if (recorded >= versionIndex(now)) {
    return false;
  }
  return (
    now === EXTRACT_V4_PROMPT_VERSION ||
    (a.status === 'ok' && a.findings.some((finding) => finding.field === 'holder_name'))
  );
}

/** The name the queue's merge calls the check by. */
export const holderFindingsStale = passAFindingsStale;

// The request for a queue entry: the stored text or the cached PDF, sent unchanged (D-286 rule 1),
// with pass A's extraction prompt or pass B's citation lines (PIPE-second-pass). Pass A's prompt
// version follows the kind of page the text came from: `extract-v2` on notice and roster
// pages, `extract-v1` on every other.
import { gunzipSync } from 'node:zlib';
import {
  EXTRACT_PROMPT_VERSION,
  EXTRACT_V2_PROMPT_VERSION,
  buildExtractionRequest,
  buildSecondPassRequest,
  extractPromptVersionFor,
} from '@citizenrun/ai';
import type { AiRequest, ExtractPromptVersion, ExtractionPage } from '@citizenrun/ai';
import { extractPdfText } from '../crawlers/text-pdf.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import { readFindings } from './findings-file.ts';
import type { QueueEntry } from './queue.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';

/** The stored text or PDF of a queue entry is not in the bucket. */
export class TextMissing extends Error {
  override readonly name = 'TextMissing';
  readonly textSha256: string;

  constructor(textSha256: string) {
    super(`the stored body of ${textSha256} is missing`);
    this.textSha256 = textSha256;
  }
}

/** A pass B entry with no pass A finding to ask about: its pass A file is missing or kept none. */
export class PassANothingKept extends Error {
  override readonly name = 'PassANothingKept';
  readonly textSha256: string;

  constructor(textSha256: string) {
    super(`pass A of ${textSha256} kept nothing to cite`);
    this.textSha256 = textSha256;
  }
}

/** `custom_id`: the hash's first 40 hex characters and the pass letter (D-284). */
export function customIdFor(entry: Pick<QueueEntry, 'text_sha256' | 'pass'>): string {
  return `${entry.text_sha256.slice(0, 40)}${entry.pass}`;
}

/** The page of an entry: its stored text as is, or its cached PDF as a document. */
export async function pageForEntry(bucket: DataBucket, entry: QueueEntry): Promise<ExtractionPage> {
  const base = {
    url: entry.url,
    state: entry.state,
    retrievedOn: entry.enqueued_at.slice(0, 10),
    refs: entry.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
    fields: entry.fields,
  };
  if (entry.content === 'text') {
    const bytes = await bucket.getBytes(bucketKeys.textCache(entry.text_sha256));
    if (bytes === null) {
      throw new TextMissing(entry.text_sha256);
    }
    return {
      ...base,
      content: { kind: 'text', text: gunzipSync(bytes).toString('utf8') },
    };
  }
  const bytes = await bucket.getBytes(bucketKeys.rawCache(entry.text_sha256, 'pdf'));
  if (bytes === null) {
    throw new TextMissing(entry.text_sha256);
  }
  const { pages } = await extractPdfText(bytes);
  return {
    ...base,
    content: { kind: 'pdf', base64: Buffer.from(bytes).toString('base64'), pages },
  };
}

/**
 * The prompt version of each unit of a state's crawl `units` file, by unit hash: `extract-v2` when
 * any page that holds the unit is a notice or roster page. Kept per bucket, state and file hash, so a
 * run reads each units file once and a new crawl output is read again.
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
      if (versions.get(unit.unit_sha256) !== EXTRACT_V2_PROMPT_VERSION) {
        versions.set(unit.unit_sha256, extractPromptVersionFor(unit.page_kind));
      }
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
 * text: `extract-v2` for a notice or roster page, else `extract-v1`. A text the state's units
 * file does not list, or a units file being replaced, keeps `extract-v1`.
 */
export async function promptVersionForEntry(
  bucket: DataBucket,
  entry: Pick<QueueEntry, 'text_sha256' | 'state'>,
): Promise<ExtractPromptVersion> {
  const versions = await unitVersions(bucket, entry.state);
  return versions?.get(entry.text_sha256) ?? EXTRACT_PROMPT_VERSION;
}

/** `<ref>.<field>:` for each act-on pair of the entry that pass A kept, in ref then field order. */
async function secondPassLines(bucket: DataBucket, entry: QueueEntry): Promise<string[]> {
  const passA = await readFindings(bucket, entry.text_sha256, 'A');
  const kept = new Set((passA?.findings ?? []).map((f) => `${f.ref}.${f.field}`));
  const lines: string[] = [];
  for (const ref of entry.refs) {
    for (const field of entry.fields) {
      if (kept.has(`${ref.ref}.${field}`)) {
        lines.push(`${ref.ref}.${field}:`);
      }
    }
  }
  return lines;
}

/** The request and its estimate; PromptTooLargeError propagates to the caller. */
export async function requestForEntry(
  bucket: DataBucket,
  entry: QueueEntry,
): Promise<{ readonly request: AiRequest; readonly estimatedTokens: number }> {
  const page = await pageForEntry(bucket, entry);
  let request: AiRequest;
  if (entry.pass === 'A') {
    request = buildExtractionRequest({
      ...page,
      promptVersion: await promptVersionForEntry(bucket, entry),
    });
  } else {
    const content = page.content;
    const lines = await secondPassLines(bucket, entry);
    // Scanned documents are not citable, so a pass B entry is always a stored text.
    if (content.kind !== 'text' || lines.length === 0) {
      throw new PassANothingKept(entry.text_sha256);
    }
    request = buildSecondPassRequest({ ...page, content }, lines);
  }
  return { request, estimatedTokens: request.estimatedPromptTokens };
}

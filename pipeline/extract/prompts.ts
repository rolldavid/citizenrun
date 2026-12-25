// The request for a queue entry: the stored text or the cached PDF, sent unchanged (D-286 rule 1),
// with pass A's extraction prompt or pass B's citation lines (PIPE-second-pass). Pass A's prompt
// version follows the kind of page the text came from: `extract-v4` on notice pages, `extract-v3`
// on roster pages, `extract-v1` on every other; pass B's is `second-pass-v2`.
import { gunzipSync } from 'node:zlib';
import { buildExtractionRequest, buildSecondPassRequest } from '@citizenrun/ai';
import type { AiRequest, ExtractPromptVersion, ExtractionPage } from '@citizenrun/ai';
import { extractPdfText } from '../crawlers/text-pdf.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readFindings } from './findings-file.ts';
import type { QueueEntry } from './queue.ts';
import { promptVersionForEntry } from './unit-versions.ts';

export { promptVersionForEntry } from './unit-versions.ts';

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

/**
 * The request, its estimate and, for pass A, the prompt version it was built with (null for pass
 * B); PromptTooLargeError propagates to the caller.
 */
export async function requestForEntry(
  bucket: DataBucket,
  entry: QueueEntry,
  opts?: { readonly model?: string; readonly maxTokens?: number },
): Promise<{
  readonly request: AiRequest;
  readonly estimatedTokens: number;
  readonly promptVersion: ExtractPromptVersion | null;
  readonly pageText: string | null;
}> {
  const page = await pageForEntry(bucket, entry);
  const pageText = page.content.kind === 'text' ? page.content.text : null;
  let request: AiRequest;
  let promptVersion: ExtractPromptVersion | null = null;
  if (entry.pass === 'A') {
    promptVersion = await promptVersionForEntry(bucket, entry);
    request = buildExtractionRequest({ ...page, promptVersion }, opts);
  } else {
    const content = page.content;
    const lines = await secondPassLines(bucket, entry);
    // Scanned documents are not citable, so a pass B entry is always a stored text.
    if (content.kind !== 'text' || lines.length === 0) {
      throw new PassANothingKept(entry.text_sha256);
    }
    request = buildSecondPassRequest({ ...page, content }, lines);
  }
  return { request, estimatedTokens: request.estimatedPromptTokens, promptVersion, pageText };
}

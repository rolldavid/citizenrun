// GPO publishes the same version XML one file at a time and as a type/session archive.
// Never infer a version from position, display title, or file order. Archive checks and
// original bytes must survive exactly as on an individual fetch.
import { crc32 } from 'node:zlib';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import { storeRawBody } from '../lib/fetch/cache.ts';
import type { RunContext } from '../lib/runner.ts';
import { toTempFile } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetEntry } from './dataset.ts';
import type { DatasetUse } from './dataset.ts';
import { BILL_TEXT_MAX_BYTES, billTextUrl, billXmlShape, cachedBillText } from './govinfo-text.ts';
import type { BillText } from './govinfo-text.ts';
import { ensureNewestEdition } from './voteview-edition.ts';

export type BillRequest = {
  versionKey: string;
  congress: number;
  type: CongressMeasureType;
  number: number;
  code: string;
  session: 1 | 2;
  versionDate: string | null;
};

export const BILLS_DATASET = 'govinfo-bills';
const MAX_ARCHIVE_BYTES = 200_000_000;
const MAX_ENTRIES = 25_000;
const MAX_SELECTED_BYTES = 1_500_000_000;
const MAX_BATCH_BYTES = 5_000_000;
const CACHE_WRITERS = 4;

export function archiveId(request: BillRequest): string {
  return `${String(request.congress)}-${String(request.session)}-${request.type}`;
}

export function billsArchiveUrl(request: BillRequest): string {
  const { congress, session, type } = request;
  return `https://www.govinfo.gov/bulkdata/BILLS/${String(congress)}/${String(session)}/${type}/BILLS-${archiveId(request)}.zip`;
}

function directUrl(request: BillRequest): string {
  const { congress, session, type, number, code } = request;
  return billTextUrl(congress, session, type, number, code);
}

type Member = { request: BillRequest; entry: Entry };
type Receive = (request: BillRequest, text: BillText) => Promise<void>;

/** Index the central directory before writing any text. Duplicate or unsafe names
 * cannot choose a document. The temp file is just the zip. No entry is extracted to disk. */
async function indexArchive(zip: ZipFile, requests: readonly BillRequest[]): Promise<Member[]> {
  if (zip.entryCount > MAX_ENTRIES) throw new Error('govinfo_archive_too_many_entries');
  const byName = new Map<string, BillRequest>();
  for (const request of requests) {
    const url = directUrl(request);
    const file = url.slice(url.lastIndexOf('/') + 1);
    if (byName.has(file)) throw new Error('govinfo_duplicate_request');
    byName.set(file, request);
  }
  const entries = new Map<string, Entry>();
  let total = 0;
  for await (const entry of zip.eachEntry()) {
    const name = entry.fileName;
    if (!byName.has(name)) continue;
    if (entries.has(name)) throw new Error('govinfo_duplicate_version');
    total += entry.uncompressedSize;
    if (entry.uncompressedSize > BILL_TEXT_MAX_BYTES || total > MAX_SELECTED_BYTES)
      throw new Error('govinfo_archive_oversize');
    entries.set(name, entry);
  }
  const matches: Member[] = [];
  for (const [name, request] of byName) {
    const entry = entries.get(name);
    if (entry !== undefined) matches.push({ entry, request });
  }
  return matches;
}

async function readMember(
  ctx: RunContext,
  zip: ZipFile,
  member: Member,
  receive: Receive,
): Promise<boolean> {
  const { entry, request } = member;
  const body = await zip.openReadStreamPromise(entry);
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const part = Buffer.from(chunk as Uint8Array);
    bytes += part.length;
    if (bytes > entry.uncompressedSize) throw new Error('govinfo_archive_size');
    chunks.push(part);
  }
  const raw = Buffer.concat(chunks);
  if (bytes !== entry.uncompressedSize || crc32(raw) !== entry.crc32)
    throw new Error('govinfo_archive_checksum');
  if (!billXmlShape(raw, request)) return false;
  const stored = await storeRawBody(ctx.bucket, raw, 'application/xml');
  const text = await cachedBillText(ctx, raw, directUrl(request), stored.sha256);
  if (text.text.trim() === '') return false;
  await receive(request, text);
  return true;
}

export async function consumeBillsArchive(
  ctx: RunContext,
  path: string,
  requests: readonly BillRequest[],
  receive: Receive,
  expired: () => boolean = () => false,
): Promise<number> {
  const zip = await yauzl.openPromise(path, {
    lazyEntries: true,
    autoClose: false,
    strictFileNames: true,
  });
  let accepted = 0;
  try {
    const members = await indexArchive(zip, requests);
    // Only bucket I/O is concurrent. Large XML versions run alone. If any write
    // fails, drain the batch before closing the archive and abort the stage.
    let start = 0;
    while (start < members.length && !expired()) {
      let end = start,
        size = 0;
      for (const member of members.slice(start, start + CACHE_WRITERS)) {
        if (end > start && size + member.entry.uncompressedSize > MAX_BATCH_BYTES) break;
        size += member.entry.uncompressedSize;
        end++;
      }
      const results = await Promise.allSettled(
        members.slice(start, end).map(async (m) => readMember(ctx, zip, m, receive)),
      );
      for (const result of results) {
        if (result.status === 'rejected')
          throw result.reason instanceof Error ? result.reason : new Error('govinfo_member_failed');
        if (result.value) accepted++;
      }
      start = end;
    }
  } finally {
    zip.close();
  }
  return accepted;
}

/** Conditional archive download. Only a real 404 is absence. Other fetch
 * failures must never trigger a burst of direct requests against the same host. */
export async function readBillsArchive(
  ctx: RunContext,
  requests: readonly BillRequest[],
  receive: Receive,
  expired: () => boolean,
): Promise<{ edition: DatasetUse; matched: number } | null> {
  const sample = requests[0];
  if (sample === undefined || requests.some((request) => archiveId(request) !== archiveId(sample)))
    throw new Error('govinfo_mixed_archive');
  const file = `BILLS-${archiveId(sample)}.zip`;
  const edition = await ensureNewestEdition(ctx, {
    dataset: BILLS_DATASET,
    file,
    url: billsArchiveUrl(sample),
    maxBytes: MAX_ARCHIVE_BYTES,
  });
  if (edition.kind === 'not_found') return null;
  const source = await ctx.bucket.getStream(edition.key);
  if (source === null) throw new DatasetUnavailableError(BILLS_DATASET, 'not_stored');
  const temp = await toTempFile(source.body, '.zip');
  try {
    const matched = await consumeBillsArchive(ctx, temp.path, requests, receive, expired);
    return {
      edition: {
        ...datasetEntry(ctx, BILLS_DATASET, edition.edition),
        source_url: billsArchiveUrl(sample),
      },
      matched,
    };
  } finally {
    await temp.remove();
  }
}

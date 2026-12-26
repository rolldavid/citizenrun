// New Jersey Legislature whole-code weekday archive route: the Legislature publishes the complete
// Revised Statutes as `STATUTES.TXT` inside `https://pub.njleg.state.nj.us/statutes/STATUTES-TEXT.zip`
// (refreshed weekdays at 2 AM; the first line prints the last P.L. chapter included).
// Reading that single plain-text archive once per grounding run checks all cited
// `lis.njleg.state.nj.us/nxt/gateway.dll/statutes/...` quotes without per-section gateway failures.
import { Readable } from 'node:stream';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';

export const NJ_STATUTES_ZIP_URL = 'https://pub.njleg.state.nj.us/statutes/STATUTES-TEXT.zip';
/** Size cap for the weekday New Jersey whole-code archive (~42 MB compressed). */
export const NJ_STATUTES_ZIP_MAX_BYTES = 80_000_000;

const NJ_GATEWAY_HOST = 'lis.njleg.state.nj.us';
const NJ_GATEWAY_PREFIX = '/nxt/gateway.dll/statutes/';
const NJ_ARCHIVE_HOST = 'pub.njleg.state.nj.us';
const NJ_ARCHIVE_PATH = '/statutes/statutes-text.zip';

export type NjStatutesPage =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'none'; readonly reason: 'fetch_error' | 'unsupported_type' };

export type NjStatutesFetch = {
  readonly result: FetchResult;
  readonly page: NjStatutesPage | null;
  readonly editionLine: string | null;
};

/** True when `rawUrl` points at a New Jersey statute gateway page or the whole-code ZIP archive. */
export function isNjStatuteGatewayUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  return (
    (host === NJ_GATEWAY_HOST && path.startsWith(NJ_GATEWAY_PREFIX)) ||
    (host === NJ_ARCHIVE_HOST && path === NJ_ARCHIVE_PATH)
  );
}

/** Extracts the edition stamp line (e.g. `through P.L.2026 c.90`) from the head of STATUTES.TXT. */
export function extractNjEditionLine(text: string): string | null {
  for (const rawLine of text.slice(0, 1024).split(/\r?\n/u)) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line.length > 0) {
      return line.slice(0, 240);
    }
  }
  return null;
}

async function readStreamBytes(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function decodeStatutesText(raw: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    text = new TextDecoder('latin1').decode(raw);
  }
  return text.replace(/^\uFEFF+/u, '').normalize('NFC');
}

/**
 * Extracts `STATUTES.TXT` (never the `.RTF` copy) from the New Jersey whole-code ZIP archive.
 * Returns null if the archive is unreadable or does not contain `STATUTES.TXT`.
 */
export async function extractNjStatutesZip(
  raw: Uint8Array,
): Promise<{ readonly text: string; readonly editionLine: string | null } | null> {
  if (raw.byteLength < 4 || raw[0] !== 0x50 || raw[1] !== 0x4b) {
    return null;
  }
  const temp = await toTempFile(Readable.from([raw]), '.zip');
  try {
    const entries = await listZip(temp.path);
    const txtEntry = entries.find(
      (entry) => (entry.name.split('/').at(-1) ?? '').toLowerCase() === 'statutes.txt',
    );
    if (txtEntry === undefined) return null;
    const stream = await openZipEntry(temp.path, txtEntry.name);
    const bytes = await readStreamBytes(stream);
    const text = decodeStatutesText(bytes);
    if (text.trim().length === 0) return null;
    return { text, editionLine: extractNjEditionLine(text) };
  } catch {
    return null;
  } finally {
    await temp.remove();
  }
}

/** Fetches and unpacks the New Jersey Legislature whole-code weekday archive once per run. */
export async function fetchNjStatutesText(
  ctx: RunContext,
  state: string | null,
): Promise<NjStatutesFetch> {
  let result: FetchResult;
  try {
    result = await ctx.fetcher.fetch({
      url: NJ_STATUTES_ZIP_URL,
      class: 'dataset',
      method: 'GET',
      maxBytes: NJ_STATUTES_ZIP_MAX_BYTES,
      ...(state === null ? {} : { state }),
    });
  } catch (error) {
    if (!(error instanceof ForbiddenHostError)) {
      throw error;
    }
    return {
      result: { kind: 'disallowed', reason: 'blocked_host' },
      page: null,
      editionLine: null,
    };
  }
  if (result.kind !== 'ok') {
    return { result, page: null, editionLine: null };
  }
  const body = await ctx.bucket.getBytes(result.cacheKey);
  if (body === null) {
    return { result, page: { kind: 'none', reason: 'fetch_error' }, editionLine: null };
  }
  const extracted = await extractNjStatutesZip(body);
  if (extracted === null) {
    return { result, page: { kind: 'none', reason: 'unsupported_type' }, editionLine: null };
  }
  return {
    result,
    page: { kind: 'text', text: extracted.text },
    editionLine: extracted.editionLine,
  };
}

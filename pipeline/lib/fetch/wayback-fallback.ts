// Exact-URL Wayback Machine CDX HTTP-200 resolver and validated archive fallback.
// Uses pure URL builders and injectable HTTP/Fetcher dependencies (no ambient network globals).
import { gunzipSync } from 'node:zlib';
import { detectBlockPage, validatePayload } from './payload-guard.ts';
import type { BlockKind, PayloadKind, ValidatePayloadOptions } from './payload-guard.ts';
import type { Fetcher } from './types.ts';

export const WAYBACK_CDX_ENDPOINT = 'https://web.archive.org/cdx/search/cdx';
export const WAYBACK_WEB_BASE = 'https://web.archive.org/web/';
export const DEFAULT_WAYBACK_MAX_BYTES = 20_000_000;
export const DEFAULT_WAYBACK_MAX_CANDIDATES = 5;

const WAYBACK_TIMESTAMP_RE = /^\d{14}$/u;
const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

export type WaybackCdxOptions = {
  /** Match type for CDX lookup (default: `'exact'`). */
  readonly matchType?: 'exact' | 'prefix' | 'host' | 'domain';
  /** Optional lower capture bound (14-digit Wayback timestamp or ISO date string). */
  readonly from?: string;
  /** Optional upper capture bound (14-digit Wayback timestamp or ISO date string). */
  readonly to?: string;
  /** Maximum CDX rows returned (negative fetches newest N rows, e.g., -10). */
  readonly limit?: number;
  /** Optional CDX collapse filter (e.g., `'digest'` or `'timestamp:8'`). */
  readonly collapse?: string;
  /** Status-code filter sent to CDX (default: `'statuscode:200'`; pass `null` to omit). */
  readonly statusFilter?: string | null;
};

export type CdxCapture = {
  readonly timestamp: string;
  readonly capturedAt: string;
  readonly originalUrl: string;
  readonly statusCode: number;
  readonly mimeType: string | null;
  readonly digest: string | null;
  readonly archiveUrl: string;
};

export type WaybackHttpResponse = {
  readonly status: number;
  readonly bytes: Uint8Array;
  readonly contentType?: string | null;
  readonly contentEncoding?: string | null;
  readonly finalUrl?: string;
};

export type WaybackHttpClient = (url: string) => Promise<WaybackHttpResponse>;

export type ArchivedFallbackDeps = {
  /** Lightweight injectable HTTP client returning raw status and bytes. */
  readonly fetchRaw?: WaybackHttpClient;
  /** Pipeline Fetcher alternative (uses `stream()` to keep requests under crawl policy). */
  readonly fetcher?: Pick<Fetcher, 'stream'>;
  /** Expected payload kind validated through `validatePayload` + `detectBlockPage`. */
  readonly expectedKind: PayloadKind;
  /** Additional payload validation options (CSV columns, HTML page identity, etc.). */
  readonly validation?: ValidatePayloadOptions;
  /** Optional CDX query options. */
  readonly cdx?: WaybackCdxOptions;
  /** Maximum HTTP 200 captures to inspect newest-first before failing (default: 5). */
  readonly maxCandidates?: number;
  /** Maximum decompressed payload size in bytes (default: 20 MB). */
  readonly maxBytes?: number;
};

export type RejectedArchiveAttempt = {
  readonly timestamp: string;
  readonly archiveUrl: string;
  readonly reason: string;
  readonly blockKind?: BlockKind;
};

export type ArchivedFallbackSuccess = {
  readonly ok: true;
  readonly provenance: 'archive';
  readonly capturedAt: string;
  readonly timestamp: string;
  readonly archiveUrl: string;
  readonly originalUrl: string;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly wasGzipped: boolean;
  readonly rejectedAttempts: readonly RejectedArchiveAttempt[];
};

export type ArchivedFallbackFailure = {
  readonly ok: false;
  readonly provenance: 'archive';
  readonly originalUrl: string;
  readonly reason:
    | 'missing_client'
    | 'cdx_unavailable'
    | 'cdx_invalid'
    | 'no_200_capture'
    | 'all_captures_rejected';
  readonly detail: string;
  readonly rejectedAttempts: readonly RejectedArchiveAttempt[];
};

export type ArchivedFallbackResult = ArchivedFallbackSuccess | ArchivedFallbackFailure;

/** Converts a 14-digit Wayback timestamp (`YYYYMMDDhhmmss`) to an ISO-8601 UTC string, or null if invalid. */
export function waybackTimestampToIso(timestamp: string): string | null {
  if (!WAYBACK_TIMESTAMP_RE.test(timestamp)) {
    return null;
  }
  const iso =
    `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}` +
    `T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}.000Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso) {
    return null;
  }
  return iso;
}

function normalizeBoundTimestamp(value: string): string {
  if (/^\d{4,14}$/u.test(value)) {
    return value;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid Wayback timestamp bound: "${value}"`);
  }
  return parsed
    .toISOString()
    .replace(/[^0-9]/gu, '')
    .slice(0, 14);
}

function assertHttpUrl(targetUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new RangeError(`Invalid target URL: "${targetUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new RangeError(`Target URL must use http or https: "${targetUrl}"`);
  }
  return targetUrl;
}

/**
 * Builds an exact-URL Wayback Machine CDX API query URL returning JSON capture metadata filtered
 * to HTTP 200 captures by default.
 */
export function buildWaybackCdxUrl(targetUrl: string, options: WaybackCdxOptions = {}): string {
  const validTarget = assertHttpUrl(targetUrl);
  const params = new URLSearchParams();
  params.set('url', validTarget);
  params.set('matchType', options.matchType ?? 'exact');
  params.set('output', 'json');
  params.set('fl', 'timestamp,original,statuscode,mimetype,digest');

  const statusFilter = options.statusFilter === undefined ? 'statuscode:200' : options.statusFilter;
  if (statusFilter !== null && statusFilter.length > 0) {
    params.set('filter', statusFilter);
  }
  if (options.from !== undefined) {
    params.set('from', normalizeBoundTimestamp(options.from));
  }
  if (options.to !== undefined) {
    params.set('to', normalizeBoundTimestamp(options.to));
  }
  if (options.limit !== undefined) {
    if (!Number.isInteger(options.limit) || options.limit === 0) {
      throw new RangeError(`CDX limit must be a non-zero integer, got ${String(options.limit)}`);
    }
    params.set('limit', String(options.limit));
  }
  if (options.collapse !== undefined && options.collapse.length > 0) {
    params.set('collapse', options.collapse);
  }

  return `${WAYBACK_CDX_ENDPOINT}?${params.toString()}`;
}

/**
 * Builds the raw (`id_`) Wayback capture URL so the archive serves original bytes without injecting
 * Wayback toolbar HTML into HTML, CSV, JSON, or binary documents.
 */
export function buildWaybackRawUrl(timestamp: string, originalUrl: string): string {
  if (waybackTimestampToIso(timestamp) === null) {
    throw new RangeError(`Invalid 14-digit Wayback timestamp: "${timestamp}"`);
  }
  const validOriginal = assertHttpUrl(originalUrl);
  return `${WAYBACK_WEB_BASE}${timestamp}id_/${validOriginal}`;
}

/**
 * Parses a CDX JSON table and returns all valid HTTP 200 captures sorted newest-first, skipping
 * archived 403, 404, 503, redirect, and malformed rows.
 */
export function parseCdxCaptures(json: unknown): readonly CdxCapture[] {
  if (!Array.isArray(json) || json.length < 2) {
    return [];
  }
  const headerRow: unknown = json[0];
  if (
    !Array.isArray(headerRow) ||
    !headerRow.every((cell): cell is string => typeof cell === 'string')
  ) {
    return [];
  }

  const tsIdx = headerRow.indexOf('timestamp');
  const originalIdx = headerRow.indexOf('original');
  const statusIdx = headerRow.indexOf('statuscode');
  const mimeIdx = headerRow.indexOf('mimetype');
  const digestIdx = headerRow.indexOf('digest');

  if (tsIdx === -1 || originalIdx === -1 || statusIdx === -1) {
    return [];
  }

  const captures: CdxCapture[] = [];
  for (let i = 1; i < json.length; i += 1) {
    const row: unknown = json[i];
    if (!Array.isArray(row)) {
      continue;
    }
    const cells: readonly unknown[] = row;
    const timestamp = cells[tsIdx];
    const originalUrl = cells[originalIdx];
    const statusRaw = cells[statusIdx];

    if (
      typeof timestamp !== 'string' ||
      typeof originalUrl !== 'string' ||
      (typeof statusRaw !== 'string' && typeof statusRaw !== 'number')
    ) {
      continue;
    }

    const statusCode = Number.parseInt(String(statusRaw).trim(), 10);
    if (statusCode !== 200) {
      continue;
    }

    const capturedAt = waybackTimestampToIso(timestamp);
    if (capturedAt === null) {
      continue;
    }

    let archiveUrl: string;
    try {
      archiveUrl = buildWaybackRawUrl(timestamp, originalUrl);
    } catch {
      continue;
    }

    const mimeVal = mimeIdx !== -1 ? cells[mimeIdx] : undefined;
    const digestVal = digestIdx !== -1 ? cells[digestIdx] : undefined;

    captures.push({
      timestamp,
      capturedAt,
      originalUrl,
      statusCode: 200,
      mimeType: typeof mimeVal === 'string' && mimeVal.length > 0 ? mimeVal : null,
      digest: typeof digestVal === 'string' && digestVal.length > 0 ? digestVal : null,
      archiveUrl,
    });
  }

  captures.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
  return captures;
}

/**
 * Selects the newest valid HTTP 200 capture from a CDX JSON response, skipping archived 403, 404,
 * 503, and other non-200 captures.
 */
export function parseCdxResponse(json: unknown): CdxCapture | null {
  return parseCdxCaptures(json)[0] ?? null;
}

function isGzipBuffer(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === GZIP_MAGIC_0 && bytes[1] === GZIP_MAGIC_1;
}

async function fetchViaFetcher(
  fetcher: Pick<Fetcher, 'stream'>,
  url: string,
  cls: 'api' | 'dataset',
  maxBytes: number,
): Promise<WaybackHttpResponse | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let capturedStatus = 0;
  let capturedContentType: string | null = null;

  const result = await fetcher.stream(
    { url, class: cls, method: 'GET', transientStream: true },
    async (body, meta) => {
      capturedStatus = meta.status;
      capturedContentType = meta.contentType;
      for await (const rawChunk of body) {
        const chunk =
          rawChunk instanceof Uint8Array
            ? rawChunk
            : Buffer.from(typeof rawChunk === 'string' ? rawChunk : String(rawChunk));
        if (total + chunk.byteLength > maxBytes) {
          return 'abort';
        }
        chunks.push(chunk);
        total += chunk.byteLength;
      }
      return 'done';
    },
  );

  if (result.kind !== 'streamed' || result.aborted) {
    return null;
  }

  return {
    status: capturedStatus,
    bytes: new Uint8Array(Buffer.concat(chunks)),
    contentType: capturedContentType,
    finalUrl: result.finalUrl,
  };
}

function resolveHttpClient(deps: ArchivedFallbackDeps, maxBytes: number): WaybackHttpClient | null {
  if (deps.fetchRaw !== undefined) {
    return deps.fetchRaw;
  }
  if (deps.fetcher !== undefined) {
    const fetcher = deps.fetcher;
    return async (url: string): Promise<WaybackHttpResponse> => {
      const cls = url.startsWith(WAYBACK_CDX_ENDPOINT) ? 'api' : 'dataset';
      const answer = await fetchViaFetcher(fetcher, url, cls, maxBytes);
      if (answer === null) {
        return { status: 0, bytes: new Uint8Array(0) };
      }
      return answer;
    };
  }
  return null;
}

/**
 * Resolves and fetches the newest valid HTTP 200 Wayback capture for an exact URL:
 * - Queries CDX for HTTP 200 captures sorted newest-first.
 * - Fetches raw (`id_`) capture bytes and transparently gunzips gzip-encoded responses.
 * - Rejects archived Cloudflare/Akamai/CloudFront/Radware/Incapsula/security block pages and
 *   structurally invalid payloads via `detectBlockPage` + `validatePayload`, falling back to older
 *   HTTP 200 captures when available.
 * - Returns explicit archive provenance (`provenance: 'archive'`, `capturedAt`, `archiveUrl`,
 *   `originalUrl`, `sha256`, `bytes`).
 */
export async function fetchArchivedFallback(
  targetUrl: string,
  deps: ArchivedFallbackDeps,
): Promise<ArchivedFallbackResult> {
  const maxBytes = deps.maxBytes ?? DEFAULT_WAYBACK_MAX_BYTES;
  const maxCandidates = deps.maxCandidates ?? DEFAULT_WAYBACK_MAX_CANDIDATES;

  const client = resolveHttpClient(deps, maxBytes);
  if (client === null) {
    return {
      ok: false,
      provenance: 'archive',
      originalUrl: targetUrl,
      reason: 'missing_client',
      detail: 'Either fetchRaw or fetcher must be provided',
      rejectedAttempts: [],
    };
  }

  const cdxUrl = buildWaybackCdxUrl(targetUrl, deps.cdx);
  let cdxResponse: WaybackHttpResponse;
  try {
    cdxResponse = await client(cdxUrl);
  } catch (error) {
    return {
      ok: false,
      provenance: 'archive',
      originalUrl: targetUrl,
      reason: 'cdx_unavailable',
      detail: `CDX request failed: ${error instanceof Error ? error.message : String(error)}`,
      rejectedAttempts: [],
    };
  }

  if (cdxResponse.status !== 200) {
    return {
      ok: false,
      provenance: 'archive',
      originalUrl: targetUrl,
      reason: 'cdx_unavailable',
      detail: `CDX query returned HTTP ${String(cdxResponse.status)}`,
      rejectedAttempts: [],
    };
  }

  let cdxJson: unknown;
  try {
    cdxJson = JSON.parse(Buffer.from(cdxResponse.bytes).toString('utf8')) as unknown;
  } catch {
    return {
      ok: false,
      provenance: 'archive',
      originalUrl: targetUrl,
      reason: 'cdx_invalid',
      detail: 'CDX response was not valid JSON',
      rejectedAttempts: [],
    };
  }

  const candidates = parseCdxCaptures(cdxJson);
  if (candidates.length === 0) {
    return {
      ok: false,
      provenance: 'archive',
      originalUrl: targetUrl,
      reason: 'no_200_capture',
      detail: 'No HTTP 200 archive captures found in CDX response',
      rejectedAttempts: [],
    };
  }

  const rejectedAttempts: RejectedArchiveAttempt[] = [];
  const limit = Math.min(candidates.length, Math.max(1, maxCandidates));

  for (let i = 0; i < limit; i += 1) {
    const capture = candidates[i];
    if (capture === undefined) {
      break;
    }

    let rawResponse: WaybackHttpResponse;
    try {
      rawResponse = await client(capture.archiveUrl);
    } catch (error) {
      rejectedAttempts.push({
        timestamp: capture.timestamp,
        archiveUrl: capture.archiveUrl,
        reason: `Fetch error: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }

    if (rawResponse.status !== 200) {
      rejectedAttempts.push({
        timestamp: capture.timestamp,
        archiveUrl: capture.archiveUrl,
        reason: `Archive capture returned HTTP ${String(rawResponse.status)}`,
      });
      continue;
    }

    let payloadBytes = rawResponse.bytes;
    let wasGzipped = false;
    const gzipDeclared = rawResponse.contentEncoding?.toLowerCase().includes('gzip') ?? false;
    if (gzipDeclared || isGzipBuffer(payloadBytes)) {
      try {
        payloadBytes = new Uint8Array(gunzipSync(payloadBytes, { maxOutputLength: maxBytes }));
        wasGzipped = true;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? (error as { readonly code?: unknown }).code
            : undefined;
        rejectedAttempts.push({
          timestamp: capture.timestamp,
          archiveUrl: capture.archiveUrl,
          reason:
            code === 'ERR_BUFFER_TOO_LARGE'
              ? `Gzip payload exceeded maxBytes (${String(maxBytes)})`
              : 'Corrupt gzip-compressed archive payload',
        });
        continue;
      }
    }

    const block = detectBlockPage(
      payloadBytes,
      rawResponse.status,
      rawResponse.finalUrl ?? capture.archiveUrl,
    );
    if (block.blocked) {
      rejectedAttempts.push({
        timestamp: capture.timestamp,
        archiveUrl: capture.archiveUrl,
        reason: `Archived payload is a block page (${block.kind}): ${block.reason}`,
        blockKind: block.kind,
      });
      continue;
    }

    const validation = validatePayload(payloadBytes, deps.expectedKind, {
      ...deps.validation,
      status: rawResponse.status,
      finalUrl: rawResponse.finalUrl ?? capture.archiveUrl,
    });
    if (!validation.valid) {
      rejectedAttempts.push({
        timestamp: capture.timestamp,
        archiveUrl: capture.archiveUrl,
        reason: validation.reason,
        ...(validation.block !== undefined ? { blockKind: validation.block.kind } : {}),
      });
      continue;
    }

    return {
      ok: true,
      provenance: 'archive',
      capturedAt: capture.capturedAt,
      timestamp: capture.timestamp,
      archiveUrl: capture.archiveUrl,
      originalUrl: capture.originalUrl,
      sha256: validation.sha256,
      bytes: payloadBytes,
      byteLength: payloadBytes.byteLength,
      wasGzipped,
      rejectedAttempts,
    };
  }

  return {
    ok: false,
    provenance: 'archive',
    originalUrl: targetUrl,
    reason: 'all_captures_rejected',
    detail: `Rejected ${String(rejectedAttempts.length)} archived HTTP 200 capture(s)`,
    rejectedAttempts,
  };
}

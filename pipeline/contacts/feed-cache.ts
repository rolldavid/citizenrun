// Shared change-detection, last-good retention, reason-only refusal tallying, and official
// postal-address formatting helpers for official contact-point directory readers.
import { createHash } from 'node:crypto';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  canonicalHttpsUrl,
  isFreeMailDomain,
  isPoBoxAddress,
  isSharedSiteHost,
  isStreetAddress,
} from './schema.ts';
import type { FetchClass } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

/** Reason-only refusal counter; never holds contact values, labels, quotes, or person names. */
export type RefusalTally = {
  add: (reason: string) => void;
  total: () => number;
  snapshot: () => Readonly<Record<string, number>>;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Creates a deterministic reason-only refusal counter (zero PII). */
export function createRefusalTally(): RefusalTally {
  const counts = new Map<string, number>();
  return {
    add: (reason) => {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    },
    total: () => {
      let sum = 0;
      for (const value of counts.values()) sum += value;
      return sum;
    },
    snapshot: () => {
      const out: Record<string, number> = {};
      for (const key of [...counts.keys()].sort(byteOrder)) {
        out[key] = counts.get(key) ?? 0;
      }
      return out;
    },
  };
}

/** Deterministic SHA-256 hex digest of UTF-8 text or raw bytes. */
export function sha256Digest(payload: string | Uint8Array): string {
  return createHash('sha256').update(payload).digest('hex');
}

/** Bucket key for a contact feed's last-good snapshot (stores normalized office rows only). */
export function contactFeedSnapshotKey(sourceId: string): string {
  const safeId = sourceId.replace(/[^a-z0-9_-]/gi, '_');
  return `pipeline-state/contacts/feeds/${safeId}.json`;
}

export type ContactFeedSnapshot<TRow> = {
  readonly source_id: string;
  readonly url: string;
  readonly etag: string | null;
  readonly last_modified: string | null;
  readonly sha256: string;
  readonly checked_at: string;
  readonly row_count: number;
  readonly rows: readonly TRow[];
};

export function createContactFeedSnapshotSchema<TRow>(rowSchema: z.ZodType<TRow>) {
  return z.strictObject({
    source_id: z.string().min(1).max(120),
    url: SafeUrlSchema,
    etag: z.string().max(400).nullable(),
    last_modified: z.string().max(200).nullable(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    checked_at: IsoDateSchema,
    row_count: z.number().int().nonnegative(),
    rows: z.array(rowSchema),
  });
}

export type ContactFeedLoadStatus =
  | 'updated'
  | 'not_modified'
  | 'unchanged'
  | 'retained_on_error'
  | 'retained_on_alarm'
  | 'unavailable';

export type ContactFeedLoadResult<TRow> = {
  readonly status: ContactFeedLoadStatus;
  readonly rows: readonly TRow[];
  readonly checkedAt: string;
  readonly sha256: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly alarmReason: string | null;
};

export type FetchCachedContactFeedOptions<TRow> = {
  readonly sourceId: string;
  readonly url: string;
  readonly fetchClass: FetchClass;
  readonly rowSchema: z.ZodType<TRow>;
  readonly parse: (text: string) => readonly TRow[];
  readonly maxBytes?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** Minimum row count below which the row-drop alarm triggers and last-good data is kept. */
  readonly minRows?: number;
  /** Maximum permitted fractional drop from last-good row count (e.g. 0.05 = 5%). */
  readonly maxDropFraction?: number;
};

/**
 * Fetches a single-URL official contact directory with ETag/Last-Modified conditional headers,
 * SHA-256 content-change detection, row-count drop alarms, and last-good snapshot retention.
 */
export async function fetchCachedContactFeed<TRow>(
  ctx: RunContext,
  opts: FetchCachedContactFeedOptions<TRow>,
): Promise<ContactFeedLoadResult<TRow>> {
  const snapshotKey = contactFeedSnapshotKey(opts.sourceId);
  const snapshotSchema = createContactFeedSnapshotSchema(opts.rowSchema);
  const previous = await ctx.bucket.readIndexFile(snapshotKey, snapshotSchema);

  const fetched = await ctx.fetcher.fetch({
    url: opts.url,
    class: opts.fetchClass,
    ...(opts.maxBytes === undefined ? {} : { maxBytes: opts.maxBytes }),
    ...(opts.headers === undefined ? {} : { headers: opts.headers }),
    ...(previous === null
      ? {}
      : { conditional: { etag: previous.etag, lastModified: previous.last_modified } }),
  });

  if (fetched.kind === 'not_modified' && previous !== null) {
    ctx.log.info('contacts.feed.not_modified', {
      source_id: opts.sourceId,
      row_count: previous.row_count,
      checked_at: previous.checked_at,
    });
    return {
      status: 'not_modified',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: previous.etag,
      lastModified: previous.last_modified,
      alarmReason: null,
    };
  }

  if (fetched.kind !== 'ok') {
    const reason =
      fetched.kind === 'error' || fetched.kind === 'disallowed' ? fetched.reason : fetched.kind;
    return retainOnError(ctx, opts.sourceId, previous, reason);
  }

  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null) {
    return retainOnError(ctx, opts.sourceId, previous, 'cache_missing');
  }

  const sha256 = sha256Digest(bytes);
  if (previous !== null && sha256 === previous.sha256) {
    ctx.log.info('contacts.feed.unchanged', {
      source_id: opts.sourceId,
      row_count: previous.row_count,
      checked_at: previous.checked_at,
    });
    return {
      status: 'unchanged',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: fetched.etag ?? previous.etag,
      lastModified: fetched.lastModified ?? previous.last_modified,
      alarmReason: null,
    };
  }

  let rows: readonly TRow[];
  try {
    rows = opts.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return retainOnError(ctx, opts.sourceId, previous, 'parse_error');
  }

  const alarmReason = checkRowCountAlarm(rows.length, previous?.row_count ?? null, {
    ...(opts.minRows === undefined ? {} : { minRows: opts.minRows }),
    ...(opts.maxDropFraction === undefined ? {} : { maxDropFraction: opts.maxDropFraction }),
  });
  if (alarmReason !== null) {
    ctx.log.warn('contacts.feed.row_drop_alarm', {
      source_id: opts.sourceId,
      reason: alarmReason,
      observed_rows: rows.length,
      previous_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_alarm',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason,
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason,
    };
  }

  const nextSnapshot: ContactFeedSnapshot<TRow> = {
    source_id: opts.sourceId,
    url: opts.url,
    etag: fetched.etag,
    last_modified: fetched.lastModified,
    sha256,
    checked_at: ctx.today,
    row_count: rows.length,
    rows: [...rows],
  };
  await ctx.bucket.putJson(snapshotKey, nextSnapshot, snapshotSchema);

  ctx.log.info('contacts.feed.updated', {
    source_id: opts.sourceId,
    row_count: rows.length,
    checked_at: ctx.today,
  });

  return {
    status: 'updated',
    rows,
    checkedAt: ctx.today,
    sha256,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    alarmReason: null,
  };
}

/**
 * Evaluates minimum-row and fractional-drop thresholds for an official directory snapshot.
 * Returns a plain reason code if an alarm triggers, or null when row counts are healthy.
 */
export function checkRowCountAlarm(
  observedRows: number,
  previousRows: number | null,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number },
): string | null {
  if (opts.minRows !== undefined && observedRows < opts.minRows) {
    return 'below_min_rows';
  }
  if (
    opts.maxDropFraction !== undefined &&
    previousRows !== null &&
    previousRows > 0 &&
    observedRows < previousRows * (1 - opts.maxDropFraction)
  ) {
    return 'row_count_drop';
  }
  return null;
}

function retainOnError<TRow>(
  ctx: RunContext,
  sourceId: string,
  previous: ContactFeedSnapshot<TRow> | null,
  reason: string,
): ContactFeedLoadResult<TRow> {
  ctx.log.warn('contacts.feed.retained_last_good', {
    source_id: sourceId,
    reason,
    has_last_good: previous !== null,
    previous_rows: previous?.row_count ?? 0,
  });
  if (previous !== null) {
    return {
      status: 'retained_on_error',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: previous.etag,
      lastModified: previous.last_modified,
      alarmReason: reason,
    };
  }
  return {
    status: 'unavailable',
    rows: [],
    checkedAt: ctx.today,
    sha256: null,
    etag: null,
    lastModified: null,
    alarmReason: reason,
  };
}

/** Public civic building names accepted directly before a street address under schema rev 35. */
const PUBLIC_BUILDING_PREFIX =
  /\b((?:town|city|village|borough|township|county|municipal|civic|memorial)\s+hall|(?:town|city|village|borough|township|county|municipal|government|civic|administration|administrative|public\s+safety|public\s+works)\s+(?:center|building|bldg|complex|annex)|memorial\s+(?:building|bldg)|(?:county\s+)?courthouse(?:\s+annex)?|(?:county\s+)?court\s+house|statehouse|state\s+house|(?:state\s+)?capitol|police\s+(?:station|department)|fire\s+(?:station|hall|house|department)(?:\s+\d{1,2})?|firehouse|(?:public|town|city|county|village|branch)\s+library|(?:community|senior|recreation)\s+center)\b/i;

/** Streets on which only a public civic building stands (e.g., "1 City Hall Plaza"). */
const PUBLIC_STREET_SELF =
  /^\s*\d+\s+(?:(?:city|town|village)\s+hall(?:\s+(?:plz|plaza|sq|square))?|government\s+center)\b/i;

const PO_BOX_NORMALIZE = /\b(?:p\.?\s*o\.?\s*|post\s+office\s+|pob\s+)box\s*#?\s*([a-z0-9-]+)/i;

export type VerifiedPostalAddress = {
  readonly kind: 'po_box' | 'public_street';
  readonly value: string;
  readonly quote: string;
  readonly streetDedupeKey: string | null;
};

/**
 * Formats an official postal address strictly compliant with schema revision 35:
 * - PO Box addresses are always accepted as mailing addresses.
 * - Street addresses are accepted ONLY when the source explicitly provides a public building name
 *   (placed directly before the street separated by a comma) or the street itself is a public civic
 *   street (`1 City Hall Plaza`). Raw residential-looking streets without a public building return
 *   null so callers tally `no_public_building`.
 */
export function buildVerifiedPostalAddress(input: {
  readonly unitName: string;
  readonly buildingName?: string | null;
  readonly poBox?: string | null;
  readonly street?: string | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly zip: string | null;
  /** Set false when the unit has no official website and unverified streets should be held. */
  readonly allowStreet?: boolean;
}): VerifiedPostalAddress | null {
  const city = input.city?.replace(/\s+/g, ' ').trim() ?? '';
  const state = input.state?.trim().toUpperCase() ?? '';
  const zip = normaliseZip5(input.zip);
  if (city === '' || !/^[A-Z]{2}$/.test(state)) return null;
  const tail = `${city}, ${state}${zip === null ? '' : ` ${zip}`}`;

  const rawBox = input.poBox?.replace(/\s+/g, ' ').trim() ?? '';
  const rawStreet = input.street?.replace(/\s+/g, ' ').trim() ?? '';

  // 1. Prefer an explicit PO Box (never risks exposing a residential home street).
  const boxCandidate = rawBox !== '' ? rawBox : isPoBoxAddress(rawStreet) ? rawStreet : null;
  if (boxCandidate !== null) {
    const boxMatch = PO_BOX_NORMALIZE.exec(boxCandidate);
    const bareNumber = /^[a-z0-9-]+$/i.test(boxCandidate) ? boxCandidate : null;
    const boxId = (boxMatch?.[1] ?? bareNumber)?.toUpperCase() ?? null;
    if (boxId !== null && /^(?:[A-Z]|\d{1,6}(?:\s?[A-Z])?)$/.test(boxId)) {
      const boxText = `PO Box ${boxId}`;
      const value = `${boxText}, ${tail}`;
      return {
        kind: 'po_box',
        value,
        quote: `${input.unitName}, ${value}`,
        streetDedupeKey: null,
      };
    }
  }

  // 2. Street address only when permitted AND a public civic building or public street is proven.
  if (input.allowStreet === false || rawStreet === '' || !isStreetAddress(rawStreet)) {
    return null;
  }

  // Extract street and any explicit public building from either `buildingName` or `rawStreet`.
  let building: string | null = null;
  let cleanStreet = rawStreet;

  if (input.buildingName !== undefined && input.buildingName !== null) {
    const bMatch = PUBLIC_BUILDING_PREFIX.exec(input.buildingName);
    if (bMatch?.[1] !== undefined) {
      building = bMatch[1].replace(/\s+/g, ' ').trim();
    }
  }

  if (building === null) {
    // Check if the street line itself starts with a public building separated by comma/newline.
    const parts = rawStreet.split(/\s*[,;\n]\s*/).filter((p) => p !== '');
    if (parts.length >= 2) {
      const first = parts[0] ?? '';
      const rest = parts.slice(1).join(', ');
      const bMatch = PUBLIC_BUILDING_PREFIX.exec(first);
      if (bMatch?.[1] !== undefined && isStreetAddress(rest)) {
        building = bMatch[1].replace(/\s+/g, ' ').trim();
        cleanStreet = rest;
      }
    }
  }

  const isPublicSelf = PUBLIC_STREET_SELF.test(cleanStreet);
  if (building === null && !isPublicSelf) {
    return null;
  }

  const value = `${cleanStreet}, ${tail}`;
  const quote = building === null ? `${input.unitName}, ${value}` : `${building}, ${value}`;
  const streetDedupeKey = `${cleanStreet
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()}|${city.toLowerCase()}|${state}`;

  return {
    kind: 'public_street',
    value,
    quote,
    streetDedupeKey,
  };
}

/** Normalises a 5-digit U.S. ZIP code, padding leading zeroes for New England ZIPs. */
export function normaliseZip5(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const match = /^(\d{1,5})(?:-\d{4})?$/.exec(raw.trim());
  if (match?.[1] === undefined) return null;
  return match[1].padStart(5, '0');
}

/** Known shared district-management and file-share hosts refused as unit website candidates. */
export const SHARED_MANAGEMENT_HOSTS: ReadonlySet<string> = new Set([
  'districtdirectory.org',
  'sklawdistrictdata.org',
  'winsteadspecialdistricts.com',
  'txdistrictinfo.org',
  'abaustin.sharefile.com',
  'sharefile.com',
  'utilitytaxservice.com',
  'bli-tax.com',
  'taxtech.net',
  'bamunitax.com',
  'dropbox.com',
  'box.com',
  'onedrive.live.com',
  'drive.google.com',
  'docs.google.com',
]);

/** True when a hostname belongs to a shared management-company portal or file-share host. */
export function isSharedManagementHost(host: string): boolean {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^www\d?\./, '');
  if (clean === '') return true;
  if (isSharedSiteHost(clean) || isFreeMailDomain(clean)) return true;
  const labels = clean.split('.');
  return labels.some((_, idx) => SHARED_MANAGEMENT_HOSTS.has(labels.slice(idx).join('.')));
}

const PLACEHOLDER_VALUE = /^(?:n|na|n\/a|none|null|unknown|pending|tbd|not\s+applicable|-+|0+)$/i;

/** Returns a trimmed non-placeholder string, or null when empty or a placeholder token. */
export function cleanDirectoryField(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const trimmed = String(raw).replace(/\s+/g, ' ').trim();
  if (trimmed === '' || PLACEHOLDER_VALUE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Validates and canonicalises a candidate official website URL, returning null for placeholders,
 * consumer free-mail/social hosts, shared management portals, or malformed URLs.
 */
export function sanitiseWebsiteCandidate(raw: string | null | undefined): string | null {
  const clean = cleanDirectoryField(raw);
  if (clean === null) return null;
  const withScheme = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  const canonical = canonicalHttpsUrl(withScheme);
  if (canonical === null) return null;
  let host: string;
  try {
    host = new URL(canonical).hostname.toLowerCase().replace(/^www\d?\./, '');
  } catch {
    return null;
  }
  if (isSharedManagementHost(host)) return null;
  return canonical;
}

/** Normalises a county name by stripping "County"/"Parish"/"Borough" suffixes and punctuation. */
export function normaliseCountyKey(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:county|parish|borough|census\s+area|municipality)\b/g, ' ')
    .replace(/\bst\b/g, 'saint')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

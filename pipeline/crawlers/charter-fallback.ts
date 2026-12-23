// Charter and statutory-code retrieval fallback helpers: avoid WAF- or terms-blocked third-party
// legal publishers (Municode, American Legal, eCode360, LexisNexis), prefer direct official .gov
// charter PDFs or official state bulk statute archives, and construct compliant Internet Archive
// Wayback CDX lookups when only archived captures are available.

const BLOCKED_LEGAL_PUBLISHER_HOSTS: ReadonlySet<string> = new Set([
  'library.municode.com',
  'municode.com',
  'codelibrary.amlegal.com',
  'amlegal.com',
  'ecode360.com',
  'advance.lexis.com',
  'lexisnexis.com',
]);

/** Known official state bulk-statute hosts that replace commercial legal publishers. */
const OFFICIAL_BULK_STATUTE_HOSTS: ReadonlySet<string> = new Set([
  'downloads.leginfo.legislature.ca.gov',
  'olls.info',
  'code.wvlegislature.gov',
  'data.capitol.hawaii.gov',
  'iga.in.gov',
  'codes.ohio.gov',
  'revisor.mn.gov',
]);

const CHARTER_HINT_RE =
  /\b(charter|home[-_\s]?rule|municipal[-_\s]?code|plan[-_\s]?of[-_\s]?government|organic[-_\s]?law|code[-_\s]?of[-_\s]?ordinances)\b/i;

function normalizeHost(hostOrUrl: string): string | null {
  const trimmed = hostOrUrl.trim().toLowerCase();
  if (trimmed === '') return null;
  try {
    if (trimmed.includes('://')) {
      return new URL(trimmed).hostname.toLowerCase().replace(/^www\./, '');
    }
    return new URL(`https://${trimmed}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * True when `hostOrUrl` points to a commercial legal-code publisher whose catalog is gated by
 * Cloudflare challenges or terms prohibitions, so automated crawlers must not request it.
 */
export function isBlockedLegalPublisherHost(hostOrUrl: string): boolean {
  const host = normalizeHost(hostOrUrl);
  if (host === null) return false;
  if (BLOCKED_LEGAL_PUBLISHER_HOSTS.has(host)) return true;
  for (const blocked of BLOCKED_LEGAL_PUBLISHER_HOSTS) {
    if (host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** True when `hostOrUrl` is a verified official state bulk-statute archive host. */
export function isOfficialBulkStatuteHost(hostOrUrl: string): boolean {
  const host = normalizeHost(hostOrUrl);
  if (host === null) return false;
  return OFFICIAL_BULK_STATUTE_HOSTS.has(host);
}

export type CharterCandidateKind =
  'official_pdf' | 'official_bulk_statute' | 'official_html' | 'blocked_publisher' | 'other';

export type CharterCandidate = {
  readonly url: string;
  readonly label: string;
  readonly kind: CharterCandidateKind;
  readonly priority: number;
};

const KIND_PRIORITY: Readonly<Record<CharterCandidateKind, number>> = Object.freeze({
  official_pdf: 1,
  official_bulk_statute: 2,
  official_html: 3,
  other: 4,
  blocked_publisher: 99,
});

function sameGovFamily(host: string, officialHost: string | null): boolean {
  if (officialHost !== null) {
    if (host === officialHost || host.endsWith(`.${officialHost}`)) return true;
  }
  return host.endsWith('.gov') || host.endsWith('.us');
}

function isPdfUrl(url: URL): boolean {
  return /\.pdf$/i.test(url.pathname) || /\/pdf\b/i.test(url.pathname);
}

/**
 * Classifies and ranks candidate charter/code links discovered on an official municipality page.
 * Direct official `.gov`/`.us` PDFs and state bulk-statute archives rank first; commercial
 * third-party legal publishers (Municode, American Legal, eCode360, LexisNexis) are quarantined
 * at the bottom as `blocked_publisher` so automated callers never request them.
 */
export function rankCharterCandidates(
  links: readonly { readonly url: string; readonly label?: string }[],
  officialHost?: string,
): CharterCandidate[] {
  const baseHost = officialHost === undefined ? null : normalizeHost(officialHost);
  const seen = new Set<string>();
  const ranked: CharterCandidate[] = [];

  for (const link of links) {
    let parsed: URL;
    try {
      parsed = new URL(link.url);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
    const canonical = parsed.toString();
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const label = (link.label ?? '').trim();
    const mentionsCharter = CHARTER_HINT_RE.test(label) || CHARTER_HINT_RE.test(parsed.pathname);

    let kind: CharterCandidateKind;
    if (isBlockedLegalPublisherHost(host)) {
      kind = 'blocked_publisher';
    } else if (isOfficialBulkStatuteHost(host)) {
      kind = 'official_bulk_statute';
    } else if (sameGovFamily(host, baseHost) && isPdfUrl(parsed) && mentionsCharter) {
      kind = 'official_pdf';
    } else if (sameGovFamily(host, baseHost) && mentionsCharter) {
      kind = 'official_html';
    } else {
      kind = 'other';
    }

    ranked.push({ url: canonical, label, kind, priority: KIND_PRIORITY[kind] });
  }

  return ranked.sort((a, b) => a.priority - b.priority || a.url.localeCompare(b.url));
}

export type WaybackCdxOptions = {
  readonly limit?: number;
  readonly fromYear?: number;
  readonly matchType?: 'exact' | 'prefix';
};

/**
 * Builds a compliant Internet Archive Wayback CDX query URL filtering to HTTP 200 captures,
 * deduplicated by payload digest.
 */
export function waybackCdxUrl(targetUrl: string, opts: WaybackCdxOptions = {}): string {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new RangeError('waybackCdxUrl requires an http or https URL');
  }
  const params = new URLSearchParams({
    url: parsed.toString(),
    output: 'json',
    fl: 'timestamp,original,mimetype,statuscode,digest',
    filter: 'statuscode:200',
    collapse: 'digest',
    limit: String(opts.limit ?? 10),
  });
  if (opts.fromYear !== undefined) {
    params.set('from', `${String(opts.fromYear)}0101`);
  }
  if (opts.matchType === 'prefix') {
    params.set('matchType', 'prefix');
  }
  return `https://web.archive.org/cdx/search/cdx?${params.toString()}`;
}

export type WaybackCapture = {
  readonly timestamp: string;
  readonly originalUrl: string;
  readonly archiveUrl: string;
  readonly mimeType: string;
  readonly digest: string;
};

const WAYBACK_TIMESTAMP_RE = /^\d{14}$/;

/**
 * Parses a Wayback CDX JSON payload (header row + capture rows) into typed capture entries,
 * newest first. Returns null if the payload is not valid CDX JSON (for example, an HTML
 * "Temporarily Offline" response).
 */
export function parseWaybackCdxRows(body: string): WaybackCapture[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (parsed.length === 0) return [];

  const header: unknown = parsed[0];
  if (!Array.isArray(header) || !header.every((col): col is string => typeof col === 'string')) {
    return null;
  }
  const idx = {
    timestamp: header.indexOf('timestamp'),
    original: header.indexOf('original'),
    mimetype: header.indexOf('mimetype'),
    statuscode: header.indexOf('statuscode'),
    digest: header.indexOf('digest'),
  };
  if (idx.timestamp < 0 || idx.original < 0) return null;

  const captures: WaybackCapture[] = [];
  for (const row of parsed.slice(1)) {
    if (!Array.isArray(row)) continue;
    const timestamp = String(row[idx.timestamp] ?? '').trim();
    const originalUrl = String(row[idx.original] ?? '').trim();
    const statuscode = idx.statuscode >= 0 ? String(row[idx.statuscode] ?? '').trim() : '200';
    if (!WAYBACK_TIMESTAMP_RE.test(timestamp) || originalUrl === '' || statuscode !== '200') {
      continue;
    }
    const mimeType = idx.mimetype >= 0 ? String(row[idx.mimetype] ?? '').trim() : '';
    const digest = idx.digest >= 0 ? String(row[idx.digest] ?? '').trim() : '';
    captures.push({
      timestamp,
      originalUrl,
      archiveUrl: `https://web.archive.org/web/${timestamp}id_/${originalUrl}`,
      mimeType,
      digest,
    });
  }

  return captures.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

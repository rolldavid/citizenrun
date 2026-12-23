// Payload integrity firewall: magic-byte and structural validation, challenge/block-page
// detection, page identity verification, and never-clobber storage decisions.
import { createHash } from 'node:crypto';

export const PAYLOAD_KINDS = ['pdf', 'zip', 'xlsx', 'docx', 'ole', 'json', 'csv', 'html'] as const;
export type PayloadKind = (typeof PAYLOAD_KINDS)[number];

export const BLOCK_KINDS = [
  'empty_response',
  'cloudflare',
  'akamai',
  'cloudfront',
  'radware',
  'incapsula',
  'security_block',
] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export type BlockDetectionResult =
  | { readonly blocked: false }
  | {
      readonly blocked: true;
      readonly kind: BlockKind;
      readonly reason: string;
      readonly marker: string;
    };

export type PageIdentityExpectation = {
  /** Substrings or patterns that must appear in the page `<title>`. */
  readonly titleIncludes?: readonly (string | RegExp)[];
  /** Substrings or patterns that must not appear in the page `<title>`. */
  readonly titleExcludes?: readonly (string | RegExp)[];
  /** Required hostname (exact or subdomain) of `<link rel="canonical">`. */
  readonly canonicalHost?: string;
  /** Substrings or patterns that must match `<link rel="canonical" href="...">`. */
  readonly canonicalIncludes?: readonly (string | RegExp)[];
  /** Substrings or patterns that must not match `<link rel="canonical" href="...">`. */
  readonly canonicalExcludes?: readonly (string | RegExp)[];
  /** When true, a `<link rel="canonical">` element must be present. */
  readonly requireCanonical?: boolean;
  /** Tokens or patterns that must appear in the page HTML/text. */
  readonly requiredTokens?: readonly (string | RegExp)[];
  /** Tokens or patterns that must not appear in the page HTML/text. */
  readonly forbiddenTokens?: readonly (string | RegExp)[];
};

export type PageIdentityResult = {
  readonly valid: boolean;
  readonly title: string | null;
  readonly canonicalUrl: string | null;
  readonly failures: readonly string[];
};

export type ValidatePayloadOptions = {
  /** HTTP status code associated with the response, if known. */
  readonly status?: number;
  /** Final URL after redirects, if known. */
  readonly finalUrl?: string;
  /** Allow legacy fixed-format printable ASCII reports with `.doc` extensions when validating `'ole'`. */
  readonly allowAsciiFixedReport?: boolean;
  /** Required CSV header column names when validating `'csv'`. */
  readonly requiredColumns?: readonly string[];
  /** Match CSV required column names case-insensitively (default: false). */
  readonly caseInsensitiveHeaders?: boolean;
  /** Require at least one non-empty data row after the CSV header (default: false). */
  readonly requireDataRows?: boolean;
  /** Required ZIP member paths when validating `'zip'`, `'xlsx'`, or `'docx'`. */
  readonly requireZipEntries?: readonly string[];
  /** Jurisdiction/page identity guard applied when validating `'html'`. */
  readonly identity?: PageIdentityExpectation;
};

export type PayloadValidationResult =
  | {
      readonly valid: true;
      readonly kind: PayloadKind;
      readonly bytes: number;
      readonly sha256: string;
      readonly formatDetail?: string;
      readonly zipEntries?: readonly string[];
    }
  | {
      readonly valid: false;
      readonly kind: PayloadKind;
      readonly reason: string;
      readonly block?: Extract<BlockDetectionResult, { readonly blocked: true }>;
      readonly unsafePaths?: readonly string[];
      readonly missingColumns?: readonly string[];
      readonly identityFailures?: readonly string[];
    };

export type StoredPayloadDecisionInput = {
  readonly incoming:
    | PayloadValidationResult
    | {
        readonly valid: boolean;
        readonly sha256?: string | null;
        readonly reason?: string;
      };
  readonly previousHash: string | null;
  readonly previousValid: boolean;
};

export type StoredPayloadDecision =
  | { readonly action: 'skip_unchanged'; readonly reason: string }
  | { readonly action: 'replace'; readonly reason: string }
  | { readonly action: 'keep_previous'; readonly reason: string };

export type ZipInspectionResult = {
  readonly validStructure: boolean;
  readonly entries: readonly string[];
  readonly unsafePaths: readonly string[];
  readonly error?: string;
};

const SCAN_HEAD_BYTES = 65_536;
const PDF_TAIL_SCAN_BYTES = 1024;
const SMALL_CHALLENGE_MAX_BYTES = 32_768;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const ZIP_LOCAL_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const; // PK\x03\x04
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const HP_PCL_UEL = '\x1b%-12345X';
const HP_PCL_RESET = '\x1bE';

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.byteLength < prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) {
      return false;
    }
  }
  return true;
}

function headText(bytes: Uint8Array, limit = SCAN_HEAD_BYTES): string {
  return Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, limit))).toString('utf8');
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function looksLikeHtmlDocument(text: string): boolean {
  const trimmed = stripBom(text).trimStart().slice(0, 2048).toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<title') ||
    trimmed.startsWith('<body') ||
    /^<!--[\s\S]*?-->\s*(?:<!doctype html|<html)/u.test(trimmed)
  );
}

function looksLikeXmlError(text: string): boolean {
  const trimmed = stripBom(text).trimStart().slice(0, 1024);
  if (!trimmed.startsWith('<?xml') && !trimmed.startsWith('<Error>')) {
    return false;
  }
  return /<Error>|<Code>(?:NoSuchKey|AccessDenied|NotFound)<\/Code>/u.test(trimmed);
}

function looksLikeHpPcl(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, 256))).toString('latin1');
  if (head.startsWith(HP_PCL_UEL) || head.startsWith(HP_PCL_RESET)) {
    return true;
  }
  const scanLimit = Math.min(bytes.byteLength - 2, 64);
  for (let i = 0; i < scanLimit; i += 1) {
    if (bytes[i] !== 0x1b) {
      continue;
    }
    const next = bytes[i + 1];
    // HP PCL parameterized escape sequences: ESC (, ESC &, ESC *
    if (next === 0x28 || next === 0x26 || next === 0x2a) {
      return true;
    }
  }
  return false;
}

function isPrintableAsciiReport(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) {
    return false;
  }
  let hasPrintableNonSpace = false;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const code = bytes[i];
    if (code === undefined) {
      return false;
    }
    const isWhitespaceControl = code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d;
    const isPrintableAscii = code >= 0x20 && code <= 0x7e;
    if (!isWhitespaceControl && !isPrintableAscii) {
      return false;
    }
    if (code >= 0x21 && code <= 0x7e) {
      hasPrintableNonSpace = true;
    }
  }
  return hasPrintableNonSpace;
}

/**
 * Detects anti-bot challenges, vendor block pages, maintenance security blocks, and HTTP 200
 * zero-byte empty failures across live and archived responses.
 */
export function detectBlockPage(
  input: Uint8Array | string,
  status?: number,
  finalUrl?: string,
): BlockDetectionResult {
  const bytes = toBytes(input);

  if (bytes.byteLength === 0 && status !== 204 && status !== 304) {
    return {
      blocked: true,
      kind: 'empty_response',
      reason:
        status === 200
          ? 'HTTP 200 response with zero-byte body (content-length: 0)'
          : 'Zero-byte response body',
      marker: 'content-length:0',
    };
  }

  const lowerUrl = finalUrl?.toLowerCase() ?? '';
  if (lowerUrl.includes('validate.perfdrive.com')) {
    return {
      blocked: true,
      kind: 'radware',
      reason: 'Redirected to Radware Bot Manager validation endpoint',
      marker: 'validate.perfdrive.com',
    };
  }
  if (lowerUrl.includes('/cdn-cgi/challenge-platform')) {
    return {
      blocked: true,
      kind: 'cloudflare',
      reason: 'Redirected to Cloudflare challenge platform',
      marker: '/cdn-cgi/challenge-platform',
    };
  }

  // Binary formats (PDF, ZIP, OLE) are never HTML block pages.
  if (
    hasPrefix(bytes, PDF_MAGIC) ||
    hasPrefix(bytes, ZIP_LOCAL_MAGIC) ||
    hasPrefix(bytes, OLE_MAGIC)
  ) {
    return { blocked: false };
  }

  const head = headText(bytes);
  const lowerHead = head.toLowerCase();

  // Incapsula / Imperva interstitials (often served with HTTP 200)
  for (const marker of ['_Incapsula_Resource', 'Incapsula incident ID'] as const) {
    if (head.includes(marker)) {
      return {
        blocked: true,
        kind: 'incapsula',
        reason: 'Imperva/Incapsula bot challenge interstitial detected',
        marker,
      };
    }
  }

  // Radware Bot Manager / ShieldSquare
  for (const marker of [
    'validate.perfdrive.com',
    'ShieldSquare',
    'Radware Bot Manager',
    'perfdrive.com',
  ] as const) {
    if (lowerHead.includes(marker.toLowerCase())) {
      return {
        blocked: true,
        kind: 'radware',
        reason: 'Radware Bot Manager challenge detected',
        marker,
      };
    }
  }

  // Cloudflare challenge / Turnstile
  for (const marker of [
    'cf-chl',
    'challenge-platform',
    'Attention Required! | Cloudflare',
    'challenges.cloudflare.com/turnstile',
    'cf-turnstile',
  ] as const) {
    if (lowerHead.includes(marker.toLowerCase())) {
      return {
        blocked: true,
        kind: 'cloudflare',
        reason: 'Cloudflare challenge or Turnstile verification page detected',
        marker,
      };
    }
  }

  if (
    /<title[^>]*>\s*just a moment\.\.\.\s*<\/title>/iu.test(head) ||
    (head.includes('Just a moment...') &&
      (status === 403 ||
        status === 429 ||
        status === 503 ||
        bytes.byteLength < SMALL_CHALLENGE_MAX_BYTES ||
        lowerHead.includes('cloudflare') ||
        lowerHead.includes('enable javascript and cookies')))
  ) {
    return {
      blocked: true,
      kind: 'cloudflare',
      reason: 'Cloudflare interstitial title or challenge body detected',
      marker: 'Just a moment...',
    };
  }

  // Akamai Access Denied with Reference #
  if (lowerHead.includes('access denied') && /reference\s*#/iu.test(head)) {
    return {
      blocked: true,
      kind: 'akamai',
      reason: 'Akamai Access Denied block page detected',
      marker: 'Access Denied / Reference #',
    };
  }

  // CloudFront 403 / Request blocked error page
  if (
    (lowerHead.includes('generated by cloudfront') &&
      (status === 403 ||
        lowerHead.includes('403 error') ||
        lowerHead.includes('request blocked') ||
        lowerHead.includes('the request could not be satisfied'))) ||
    (lowerHead.includes('the request could not be satisfied') && lowerHead.includes('cloudfront'))
  ) {
    return {
      blocked: true,
      kind: 'cloudfront',
      reason: 'Amazon CloudFront 403 error block page detected',
      marker: 'Generated by cloudfront',
    };
  }

  // State security-block / suspicious-activity maintenance pages
  if (
    lowerHead.includes('our security service has detected suspicious activity') ||
    (lowerHead.includes('suspicious activity') &&
      lowerHead.includes('access to the website has been blocked'))
  ) {
    return {
      blocked: true,
      kind: 'security_block',
      reason: 'Site security service block page detected',
      marker: 'Our security service has detected suspicious activity',
    };
  }

  return { blocked: false };
}

/**
 * Returns true if an archive member path is unsafe for extraction (absolute path, drive letter,
 * NUL byte, or `..` path traversal segment).
 */
export function isUnsafeArchivePath(entryPath: string): boolean {
  if (entryPath.length === 0 || entryPath.includes('\0')) {
    return true;
  }
  if (entryPath.startsWith('/') || entryPath.startsWith('\\')) {
    return true;
  }
  if (/^[a-zA-Z]:/u.test(entryPath)) {
    return true;
  }
  const segments = entryPath.split(/[/\\]+/u);
  return segments.some((segment) => segment === '..');
}

function findEocdOffset(view: DataView, byteLength: number): number {
  const minOffset = Math.max(0, byteLength - 65_557);
  for (let offset = byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIG) {
      return offset;
    }
  }
  return -1;
}

/**
 * Scans ZIP local file headers and central directory headers to collect member paths and flag
 * unsafe paths before any archive extraction occurs.
 */
export function inspectZipEntryPaths(bytes: Uint8Array): ZipInspectionResult {
  if (!hasPrefix(bytes, ZIP_LOCAL_MAGIC)) {
    return {
      validStructure: false,
      entries: [],
      unsafePaths: [],
      error: 'Missing ZIP local file header signature (PK\\x03\\x04)',
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entrySet = new Set<string>();
  const unsafeSet = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const recordName = (name: string): void => {
    entrySet.add(name);
    if (isUnsafeArchivePath(name)) {
      unsafeSet.add(name);
    }
  };

  // 1. Parse Central Directory entries when EOCD is present.
  const eocdOffset = findEocdOffset(view, bytes.byteLength);
  if (eocdOffset !== -1) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEnd = cdOffset + cdSize;
    if (cdEnd > bytes.byteLength) {
      return {
        validStructure: false,
        entries: [],
        unsafePaths: [],
        error: 'ZIP central directory bounds exceed buffer length',
      };
    }
    let pos = cdOffset;
    while (pos + 46 <= cdEnd) {
      if (view.getUint32(pos, true) !== ZIP_CENTRAL_SIG) {
        return {
          validStructure: false,
          entries: [...entrySet],
          unsafePaths: [...unsafeSet],
          error: 'Corrupt ZIP central directory header signature',
        };
      }
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const nameStart = pos + 46;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > cdEnd) {
        return {
          validStructure: false,
          entries: [...entrySet],
          unsafePaths: [...unsafeSet],
          error: 'ZIP central directory filename exceeds archive bounds',
        };
      }
      recordName(decoder.decode(bytes.subarray(nameStart, nameEnd)));
      pos = nameEnd + extraLen + commentLen;
    }
  }

  // 2. Also scan Local File Headers so mismatched local/central header paths cannot bypass checks.
  for (let pos = 0; pos + 30 <= bytes.byteLength;) {
    if (view.getUint32(pos, true) !== ZIP_LOCAL_SIG) {
      pos += 1;
      continue;
    }
    const flags = view.getUint16(pos + 6, true);
    const compressedSize = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const nameStart = pos + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) {
      if (eocdOffset === -1) {
        return {
          validStructure: false,
          entries: [...entrySet],
          unsafePaths: [...unsafeSet],
          error: 'ZIP local file header filename exceeds archive bounds',
        };
      }
      break;
    }
    recordName(decoder.decode(bytes.subarray(nameStart, nameEnd)));
    const usesDataDescriptor = (flags & 0x0008) !== 0;
    const nextPos = nameEnd + extraLen + (usesDataDescriptor ? 0 : compressedSize);
    pos = nextPos > pos ? nextPos : pos + 4;
  }

  return {
    validStructure: true,
    entries: [...entrySet],
    unsafePaths: [...unsafeSet],
  };
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch ?? '';
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch ?? '';
    }
  }
  fields.push(current.trim());
  return fields;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&nbsp;/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extractTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  if (match?.[1] === undefined) {
    return null;
  }
  const decoded = decodeHtmlEntities(match[1]);
  return decoded.length > 0 ? decoded : null;
}

function extractCanonicalUrl(html: string): string | null {
  const linkTags = html.match(/<link\b[^>]*>/giu);
  if (linkTags === null) {
    return null;
  }
  for (const tag of linkTags) {
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu.exec(tag);
    const relValue = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase();
    const relTokens = relValue.split(/\s+/u);
    if (!relTokens.includes('canonical')) {
      continue;
    }
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu.exec(tag);
    const hrefValue = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
    if (hrefValue.length > 0) {
      return decodeHtmlEntities(hrefValue);
    }
  }
  return null;
}

function matchesToken(haystack: string, needle: string | RegExp): boolean {
  if (typeof needle === 'string') {
    return haystack.toLowerCase().includes(needle.toLowerCase());
  }
  return needle.test(haystack);
}

function formatNeedle(needle: string | RegExp): string {
  return typeof needle === 'string' ? `"${needle}"` : String(needle);
}

/**
 * Verifies that an HTML page matches its expected title, canonical URL, and required/forbidden
 * jurisdiction tokens so mislabeled homepages, single profiles, or lookalike jurisdictions are
 * rejected before ingestion.
 */
export function verifyPageIdentity(
  html: string,
  expected: PageIdentityExpectation,
): PageIdentityResult {
  const title = extractTitle(html);
  const canonicalUrl = extractCanonicalUrl(html);
  const failures: string[] = [];

  if (expected.titleIncludes !== undefined) {
    for (const needle of expected.titleIncludes) {
      if (title === null || !matchesToken(title, needle)) {
        failures.push(
          `Title ${title === null ? '(missing)' : `"${title}"`} missing ${formatNeedle(needle)}`,
        );
      }
    }
  }

  if (expected.titleExcludes !== undefined && title !== null) {
    for (const needle of expected.titleExcludes) {
      if (matchesToken(title, needle)) {
        failures.push(`Title "${title}" matched forbidden pattern ${formatNeedle(needle)}`);
      }
    }
  }

  if (expected.requireCanonical === true && canonicalUrl === null) {
    failures.push('Missing required <link rel="canonical"> tag');
  }

  if (expected.canonicalHost !== undefined) {
    if (canonicalUrl === null) {
      failures.push(`Missing canonical URL (expected host "${expected.canonicalHost}")`);
    } else {
      try {
        const parsedHost = new URL(canonicalUrl).hostname.toLowerCase();
        const expectedHost = expected.canonicalHost.toLowerCase();
        if (parsedHost !== expectedHost && !parsedHost.endsWith(`.${expectedHost}`)) {
          failures.push(`Canonical host "${parsedHost}" does not match expected "${expectedHost}"`);
        }
      } catch {
        failures.push(`Canonical URL "${canonicalUrl}" is not a valid absolute URL`);
      }
    }
  }

  if (expected.canonicalIncludes !== undefined) {
    for (const needle of expected.canonicalIncludes) {
      if (canonicalUrl === null || !matchesToken(canonicalUrl, needle)) {
        failures.push(
          `Canonical URL ${canonicalUrl === null ? '(missing)' : `"${canonicalUrl}"`} missing ${formatNeedle(needle)}`,
        );
      }
    }
  }

  if (expected.canonicalExcludes !== undefined && canonicalUrl !== null) {
    for (const needle of expected.canonicalExcludes) {
      if (matchesToken(canonicalUrl, needle)) {
        failures.push(
          `Canonical URL "${canonicalUrl}" matched forbidden pattern ${formatNeedle(needle)}`,
        );
      }
    }
  }

  if (expected.requiredTokens !== undefined) {
    for (const needle of expected.requiredTokens) {
      if (!matchesToken(html, needle)) {
        failures.push(`Page body missing required token ${formatNeedle(needle)}`);
      }
    }
  }

  if (expected.forbiddenTokens !== undefined) {
    for (const needle of expected.forbiddenTokens) {
      if (matchesToken(html, needle)) {
        failures.push(`Page body matched forbidden token ${formatNeedle(needle)}`);
      }
    }
  }

  return {
    valid: failures.length === 0,
    title,
    canonicalUrl,
    failures,
  };
}

/**
 * Validates raw response bytes against magic bytes, structural invariants, block-page patterns,
 * archive path safety, and optional CSV headers or HTML page identity rules.
 */
export function validatePayload(
  input: Uint8Array | string,
  expectedKind: PayloadKind,
  options: ValidatePayloadOptions = {},
): PayloadValidationResult {
  const bytes = toBytes(input);

  if (bytes.byteLength === 0) {
    const block = detectBlockPage(bytes, options.status, options.finalUrl);
    return {
      valid: false,
      kind: expectedKind,
      reason: 'Payload is empty (0 bytes)',
      ...(block.blocked ? { block } : {}),
    };
  }

  switch (expectedKind) {
    case 'pdf': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: 'pdf',
          reason: `Expected PDF but received block page (${block.kind})`,
          block,
        };
      }
      if (looksLikeHpPcl(bytes)) {
        return {
          valid: false,
          kind: 'pdf',
          reason: 'Expected PDF but payload is raw HP PCL printer data',
        };
      }
      const head = headText(bytes, 2048);
      if (looksLikeHtmlDocument(head)) {
        return {
          valid: false,
          kind: 'pdf',
          reason: 'Expected PDF but received HTML document',
        };
      }
      if (!hasPrefix(bytes, PDF_MAGIC)) {
        return {
          valid: false,
          kind: 'pdf',
          reason: 'Missing %PDF- magic header',
        };
      }
      const tailStart = Math.max(0, bytes.byteLength - PDF_TAIL_SCAN_BYTES);
      const tail = Buffer.from(bytes.subarray(tailStart)).toString('latin1');
      if (!tail.includes('%%EOF')) {
        return {
          valid: false,
          kind: 'pdf',
          reason: 'Missing trailing %%EOF marker in PDF payload',
        };
      }
      return {
        valid: true,
        kind: 'pdf',
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        formatDetail: 'pdf',
      };
    }

    case 'zip':
    case 'xlsx':
    case 'docx': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: expectedKind,
          reason: `Expected ${expectedKind.toUpperCase()} archive but received block page (${block.kind})`,
          block,
        };
      }
      const inspection = inspectZipEntryPaths(bytes);
      if (!inspection.validStructure) {
        return {
          valid: false,
          kind: expectedKind,
          reason: inspection.error ?? 'Invalid ZIP archive structure',
        };
      }
      if (inspection.unsafePaths.length > 0) {
        return {
          valid: false,
          kind: expectedKind,
          reason: `Archive contains unsafe member paths: ${inspection.unsafePaths.join(', ')}`,
          unsafePaths: inspection.unsafePaths,
        };
      }
      if (options.requireZipEntries !== undefined) {
        const present = new Set(inspection.entries);
        const missing = options.requireZipEntries.filter((entry) => !present.has(entry));
        if (missing.length > 0) {
          return {
            valid: false,
            kind: expectedKind,
            reason: `Archive missing required entries: ${missing.join(', ')}`,
          };
        }
      }
      return {
        valid: true,
        kind: expectedKind,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        formatDetail: expectedKind,
        zipEntries: inspection.entries,
      };
    }

    case 'ole': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: 'ole',
          reason: `Expected OLE compound document but received block page (${block.kind})`,
          block,
        };
      }
      if (hasPrefix(bytes, OLE_MAGIC)) {
        return {
          valid: true,
          kind: 'ole',
          bytes: bytes.byteLength,
          sha256: sha256Hex(bytes),
          formatDetail: 'ole2',
        };
      }
      if (options.allowAsciiFixedReport === true) {
        const text = headText(bytes, 4096);
        if (
          !looksLikeHtmlDocument(text) &&
          !looksLikeXmlError(text) &&
          isPrintableAsciiReport(bytes)
        ) {
          return {
            valid: true,
            kind: 'ole',
            bytes: bytes.byteLength,
            sha256: sha256Hex(bytes),
            formatDetail: 'ascii_fixed_report',
          };
        }
      }
      return {
        valid: false,
        kind: 'ole',
        reason: 'Missing OLE2 compound document signature (D0 CF 11 E0 A1 B1 1A E1)',
      };
    }

    case 'json': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: 'json',
          reason: `Expected JSON but received block page (${block.kind})`,
          block,
        };
      }
      const text = stripBom(Buffer.from(bytes).toString('utf8')).trim();
      if (text.length === 0) {
        return {
          valid: false,
          kind: 'json',
          reason: 'JSON payload is empty or whitespace-only',
        };
      }
      try {
        JSON.parse(text);
      } catch {
        return {
          valid: false,
          kind: 'json',
          reason: 'Payload is not valid JSON',
        };
      }
      return {
        valid: true,
        kind: 'json',
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        formatDetail: 'json',
      };
    }

    case 'csv': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: 'csv',
          reason: `Expected CSV but received block page (${block.kind})`,
          block,
        };
      }
      if (
        hasPrefix(bytes, PDF_MAGIC) ||
        hasPrefix(bytes, ZIP_LOCAL_MAGIC) ||
        hasPrefix(bytes, OLE_MAGIC)
      ) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'Expected CSV text but received binary file payload',
        };
      }
      const text = stripBom(Buffer.from(bytes).toString('utf8'));
      if (text.trim().length === 0) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'CSV payload is empty or whitespace-only',
        };
      }
      if (looksLikeHtmlDocument(text)) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'Expected CSV but received HTML document',
        };
      }
      if (looksLikeXmlError(text)) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'Expected CSV but received XML error document',
        };
      }
      const lines = text
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const headerLine = lines[0];
      if (headerLine === undefined) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'CSV payload has no header line',
        };
      }
      if (options.requireDataRows === true && lines.length < 2) {
        return {
          valid: false,
          kind: 'csv',
          reason: 'CSV payload contains only a header row and no data rows',
        };
      }
      if (options.requiredColumns !== undefined && options.requiredColumns.length > 0) {
        const parsedHeaders = parseCsvLine(headerLine);
        const headerSet = new Set(
          options.caseInsensitiveHeaders === true
            ? parsedHeaders.map((col) => col.toLowerCase())
            : parsedHeaders,
        );
        const missingColumns = options.requiredColumns.filter((col) => {
          const key =
            options.caseInsensitiveHeaders === true ? col.trim().toLowerCase() : col.trim();
          return !headerSet.has(key);
        });
        if (missingColumns.length > 0) {
          return {
            valid: false,
            kind: 'csv',
            reason: `CSV header missing required columns: ${missingColumns.join(', ')}`,
            missingColumns,
          };
        }
      }
      return {
        valid: true,
        kind: 'csv',
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        formatDetail: 'csv',
      };
    }

    case 'html': {
      const block = detectBlockPage(bytes, options.status, options.finalUrl);
      if (block.blocked) {
        return {
          valid: false,
          kind: 'html',
          reason: `HTML payload rejected as block page (${block.kind}): ${block.reason}`,
          block,
        };
      }
      if (
        hasPrefix(bytes, PDF_MAGIC) ||
        hasPrefix(bytes, ZIP_LOCAL_MAGIC) ||
        hasPrefix(bytes, OLE_MAGIC)
      ) {
        return {
          valid: false,
          kind: 'html',
          reason: 'Expected HTML but received binary document payload',
        };
      }
      const text = stripBom(Buffer.from(bytes).toString('utf8'));
      if (text.trim().length === 0) {
        return {
          valid: false,
          kind: 'html',
          reason: 'HTML payload is empty or whitespace-only',
        };
      }
      if (
        !/<(?:!doctype\s+html|html|head|body|title|main|div|table|section|article|p)\b/iu.test(text)
      ) {
        return {
          valid: false,
          kind: 'html',
          reason: 'Payload does not contain recognizable HTML markup',
        };
      }
      if (options.identity !== undefined) {
        const identityResult = verifyPageIdentity(text, options.identity);
        if (!identityResult.valid) {
          return {
            valid: false,
            kind: 'html',
            reason: `HTML page identity check failed: ${identityResult.failures.join('; ')}`,
            identityFailures: identityResult.failures,
          };
        }
      }
      return {
        valid: true,
        kind: 'html',
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        formatDetail: 'html',
      };
    }
  }
}

/**
 * Enforces the never-clobber storage policy:
 * - Never replaces a stored payload (especially a valid one) with an invalid/block/empty payload.
 * - Skips writes when a valid incoming payload matches the stored SHA-256 hash.
 * - Replaces stored content only when the incoming payload is valid and differs (or no valid copy exists).
 */
export function shouldReplaceStoredPayload(
  input: StoredPayloadDecisionInput,
): StoredPayloadDecision {
  const { incoming, previousHash, previousValid } = input;

  if (!incoming.valid) {
    const detail = incoming.reason !== undefined ? `: ${incoming.reason}` : '';
    return {
      action: 'keep_previous',
      reason: previousValid
        ? `Refusing to clobber valid stored payload with invalid incoming payload${detail}`
        : `Rejecting invalid incoming payload${detail}`,
    };
  }

  const incomingHash = incoming.sha256 ?? null;
  if (
    previousValid &&
    previousHash !== null &&
    incomingHash !== null &&
    previousHash.toLowerCase() === incomingHash.toLowerCase()
  ) {
    return {
      action: 'skip_unchanged',
      reason: 'Incoming valid payload matches existing SHA-256 hash',
    };
  }

  return {
    action: 'replace',
    reason: previousValid
      ? 'Incoming valid payload has a new SHA-256 hash'
      : 'Incoming valid payload replaces missing or invalid stored payload',
  };
}

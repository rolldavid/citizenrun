// Challenge pages (D-326, D-1005): a host that answers one is blocked, never worked around (D-087).

/** The kinds of challenge a host can answer (PIPE-fetch, `challenge.marker`). */
export const CHALLENGE_MARKER_KINDS = [
  'cloudflare',
  'incapsula',
  'akamai',
  'datadome',
  'perimeterx',
  'client_challenge',
  'reload_loop',
  'forbidden_first',
] as const;
export type ChallengeMarker = (typeof CHALLENGE_MARKER_KINDS)[number];

/**
 * The body markers of a challenge page. A marker is listed only once a host was seen answering
 * it (7.1 rule 5).
 */
export const CHALLENGE_MARKERS = [
  'cf-chl',
  'challenge-platform',
  'Just a moment...',
  'Attention Required! | Cloudflare',
  '_Incapsula_Resource',
  'Incapsula incident ID',
  '<title>Client Challenge</title>',
  '/_fs-ch-',
] as const;

/** The vendor of each body marker. */
const MARKER_KIND: Readonly<Record<(typeof CHALLENGE_MARKERS)[number], ChallengeMarker>> = {
  'cf-chl': 'cloudflare',
  'challenge-platform': 'cloudflare',
  'Just a moment...': 'cloudflare',
  'Attention Required! | Cloudflare': 'cloudflare',
  _Incapsula_Resource: 'incapsula',
  'Incapsula incident ID': 'incapsula',
  '<title>Client Challenge</title>': 'client_challenge',
  '/_fs-ch-': 'client_challenge',
};

/** How much of a body the marker scan reads. */
export const CHALLENGE_SCAN_CHARS = 65_536;

/** A body under this many bytes that sets an Incapsula cookie or resource tag is its interstitial. */
export const INCAPSULA_COOKIE_BODY_BYTES = 4096;

/** A body under this many bytes titled "Client Challenge" or loading `/_fs-ch-` is a refusal at any status. */
export const CLIENT_CHALLENGE_MAX_BYTES = 8000;

const CLIENT_CHALLENGE_TITLE_RE = /<title>\s*Client Challenge\s*<\/title>/iu;

/** Minimum visible words required on an HTTP 200 page with `_Incapsula_Resource` to treat it as real content. */
export const INCAPSULA_MIN_VISIBLE_WORDS = 50;

const CHALLENGE_STATUSES: ReadonlySet<number> = new Set([403, 429, 503]);

const INCAPSULA_COOKIE = /^\s*(visid_incap_|incap_ses_)/;

const NON_VISIBLE_HTML_RE =
  /<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<noscript\b[^>]*>[\s\S]*?<\/noscript>|<!--[\s\S]*?-->|<[^>]+>/giu;

/** Count visible word tokens after removing scripts, styles, comments and HTML markup. */
export function countVisibleWords(html: string): number {
  const visible = html.replace(NON_VISIBLE_HTML_RE, ' ');
  return visible.match(/[A-Za-z0-9]+/gu)?.length ?? 0;
}

function isIncapsulaResourceInterstitial(head: string, bodyBytes: number): boolean {
  return (
    bodyBytes < INCAPSULA_COOKIE_BODY_BYTES || countVisibleWords(head) < INCAPSULA_MIN_VISIBLE_WORDS
  );
}

export type ChallengeInput = {
  readonly status: number;
  /** The body as text; only its first CHALLENGE_SCAN_CHARS characters are read. */
  readonly bodyHead: string;
  /** Full response byte length when known; defaults to the UTF-8 byte length of `bodyHead`. */
  readonly bodyBytes?: number;
  /** The answer's `Set-Cookie` values, read for the cookie names only. */
  readonly setCookies?: readonly string[];
  /** Main-frame navigations to the same URL within one page load (the browser path). */
  readonly sameUrlReloads?: number;
  /** True when this is the first request of the run to the host. */
  readonly firstRequestToHost?: boolean;
};

/**
 * What kind of challenge an answer is, or null when it is none. The Cloudflare and Akamai markers
 * count on a 403, 429 or 503; `Incapsula incident ID` counts at any status; `_Incapsula_Resource`
 * counts at non-200 statuses or on HTTP 200 when the body is under 4,096 bytes or has fewer than
 * 50 visible words (avoiding false positives on real pages carrying Imperva telemetry beacons); an
 * Incapsula cookie on a body under 4,096 bytes counts at any status; one same-URL reload is a
 * reload loop; and a 403 to the first request to a host is `forbidden_first`.
 */
export function classifyChallenge(input: ChallengeInput): ChallengeMarker | null {
  const head = input.bodyHead.slice(0, CHALLENGE_SCAN_CHARS);
  const bodyBytes = input.bodyBytes ?? Buffer.byteLength(head, 'utf8');
  if (
    bodyBytes < CLIENT_CHALLENGE_MAX_BYTES &&
    (CLIENT_CHALLENGE_TITLE_RE.test(head) || head.includes('/_fs-ch-'))
  ) {
    return 'client_challenge';
  }
  if (head.includes('Incapsula incident ID')) {
    return 'incapsula';
  }
  if (head.includes('_Incapsula_Resource')) {
    if (input.status !== 200 || isIncapsulaResourceInterstitial(head, bodyBytes)) {
      return 'incapsula';
    }
  }
  if (CHALLENGE_STATUSES.has(input.status)) {
    const found = CHALLENGE_MARKERS.find((marker) => head.includes(marker));
    if (found !== undefined) {
      return MARKER_KIND[found];
    }
    if (head.includes('Access Denied') && head.includes('Reference #')) {
      return 'akamai';
    }
  }
  if (
    bodyBytes < INCAPSULA_COOKIE_BODY_BYTES &&
    (input.setCookies ?? []).some((cookie) => INCAPSULA_COOKIE.test(cookie))
  ) {
    return 'incapsula';
  }
  if ((input.sameUrlReloads ?? 0) >= 1) {
    return 'reload_loop';
  }
  if (input.status === 403 && input.firstRequestToHost === true) {
    return 'forbidden_first';
  }
  return null;
}

/**
 * The challenge kinds that are a page a vendor serves in the host's place, or a reload loop: the
 * only answers that strike a host (D-1005). `forbidden_first` is a plain 403, never a strike.
 */
export const STRIKE_MARKERS: ReadonlySet<ChallengeMarker> = new Set<ChallengeMarker>([
  'cloudflare',
  'incapsula',
  'akamai',
  'datadome',
  'perimeterx',
  'client_challenge',
  'reload_loop',
]);

/** True when a challenge of this kind strikes its host. */
export function isStrikeMarker(marker: ChallengeMarker | null | undefined): boolean {
  return marker !== null && marker !== undefined && STRIKE_MARKERS.has(marker);
}

/** A short HTML body under HTTP 202 is a check page in the place of the document. */
export const ACCEPTED_CHECK_PAGE_BYTES = 1024;

/** True when an HTTP 202 answer carries only a short HTML page, never the requested document. */
export function isAcceptedCheckPage(status: number, bytes: Uint8Array): boolean {
  if (status !== 202 || bytes.byteLength > ACCEPTED_CHECK_PAGE_BYTES) return false;
  return looksLikeHtml(
    Buffer.from(bytes)
      .toString('utf8')
      .replace(/^\uFEFF/u, '')
      .trimStart(),
  );
}

/**
 * True when an answer is a rate limit: any 429, or a 403 whose `x-ratelimit-remaining` is 0 or that
 * carries `Retry-After`. A rate limit is backed off from; it never strikes or blocks a host.
 */
export function isRateLimitAnswer(
  status: number,
  header: (name: string) => string | null,
): boolean {
  if (status === 429) {
    return true;
  }
  if (status !== 403) {
    return false;
  }
  return header('x-ratelimit-remaining')?.trim() === '0' || header('retry-after') !== null;
}

/**
 * True when the status and body alone make a challenge: a 403, 429 or 503 with a marker in its
 * first 64 KiB, or an Incapsula marker at any status.
 */
export function isChallenge(status: number, bodyText: string): boolean {
  return classifyChallenge({ status, bodyHead: bodyText }) !== null;
}

export type ExpectedPayloadKind = 'pdf' | 'zip' | 'xlsx' | 'json' | 'csv' | 'html' | 'any';

export type SoftBlockVendor =
  'cloudflare' | 'akamai' | 'incapsula' | 'datadome' | 'perimeterx' | 'client_challenge';

export type DisguisedBlockVendor = SoftBlockVendor | 'html_mismatch' | 'magic_mismatch';

export type DisguisedBlockResult = {
  readonly vendor: DisguisedBlockVendor;
  readonly reason: string;
};

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const PDF_MAGIC_WINDOW = 1024;
const HTML_HEAD_RE = /^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<title\b|<meta\b|<script\b)/iu;

function hasPdfMagic(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, PDF_MAGIC_WINDOW);
  return Buffer.from(bytes.subarray(0, limit)).indexOf(PDF_MAGIC) !== -1;
}

function hasZipMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  return (
    b0 === 0x50 && b1 === 0x4b && ((b2 === 0x03 && b3 === 0x04) || (b2 === 0x05 && b3 === 0x06))
  );
}

function looksLikeHtml(trimmedHead: string): boolean {
  return HTML_HEAD_RE.test(trimmedHead);
}

/** Maximum visible word count for generic bot-check / captcha interstitial HTML shells. */
export const BOT_CHECK_MAX_VISIBLE_WORDS = 80;

const BOT_CHECK_VISIBLE_PHRASES: readonly {
  readonly re: RegExp;
  readonly vendor: SoftBlockVendor;
  readonly reason: string;
}[] = [
  {
    re: /\bverify\s+you\s+are\s+(?:a\s+)?human\b/iu,
    vendor: 'client_challenge',
    reason: 'verify_human_interstitial',
  },
  {
    re: /\bchecking\s+your\s+browser\b/iu,
    vendor: 'cloudflare',
    reason: 'checking_browser_interstitial',
  },
  {
    re: /\bplease\s+complete\s+the\s+security\s+check\b/iu,
    vendor: 'client_challenge',
    reason: 'security_check_interstitial',
  },
  {
    re: /\bsecurity\s+check\s+to\s+access\b/iu,
    vendor: 'client_challenge',
    reason: 'security_check_interstitial',
  },
  {
    re: /\bchecking\s+if\s+the\s+site\s+connection\s+is\s+secure\b/iu,
    vendor: 'cloudflare',
    reason: 'cloudflare_connection_check',
  },
  {
    re: /\bhuman\s+verification\b/iu,
    vendor: 'client_challenge',
    reason: 'human_verification_interstitial',
  },
  {
    re: /\bconfirm\s+you\s+are\s+(?:not\s+a\s+(?:robot|bot)|human)\b/iu,
    vendor: 'client_challenge',
    reason: 'verify_human_interstitial',
  },
  { re: /\bjust\s+a\s+moment\b/iu, vendor: 'cloudflare', reason: 'cloudflare_challenge' },
];

const TURNSTILE_SHELL_RE = /(?:challenges\.cloudflare\.com\/turnstile|\bcf-turnstile\b)/iu;
const HCAPTCHA_SHELL_RE = /(?:hcaptcha\.com\/1\/api\.js|\bh-captcha\b)/iu;
const RECAPTCHA_SHELL_RE = /(?:google\.com\/recaptcha\/api\.js|\bg-recaptcha\b)/iu;
const AWS_WAF_SHELL_RE =
  /(?:awswaf\.com|\bawsWafCookieDomainList\b|\bAwsWafIntegration\b|\bgokuProps\b)/iu;
const SUCURI_SHELL_RE =
  /(?:sucuri_cloudproxy_js|Access Denied\s*[-–—]\s*Sucuri Website Firewall|cloudproxy@sucuri\.net)/iu;

function visibleTextOf(html: string): string {
  return html.replace(NON_VISIBLE_HTML_RE, ' ').replace(/\s+/gu, ' ').trim();
}

function detectVendorSoftBlock(
  head: string,
  htmlDocument: boolean,
  bodyBytes: number,
): DisguisedBlockResult | null {
  if (
    bodyBytes < CLIENT_CHALLENGE_MAX_BYTES &&
    (CLIENT_CHALLENGE_TITLE_RE.test(head) || head.includes('/_fs-ch-'))
  ) {
    return { vendor: 'client_challenge', reason: 'client_challenge' };
  }
  if (
    head.includes('Incapsula incident ID') ||
    (head.includes('_Incapsula_Resource') &&
      (!htmlDocument || isIncapsulaResourceInterstitial(head, bodyBytes)))
  ) {
    return { vendor: 'incapsula', reason: 'incapsula_interstitial' };
  }
  if (
    head.includes('cf-chl') ||
    head.includes('challenge-platform') ||
    head.includes('_cf_chl_opt') ||
    head.includes('Attention Required! | Cloudflare') ||
    (htmlDocument &&
      (head.includes('Just a moment...') ||
        head.includes('Enable JavaScript and cookies to continue')))
  ) {
    return { vendor: 'cloudflare', reason: 'cloudflare_challenge' };
  }
  if (
    (head.includes('Access Denied') && head.includes('Reference #')) ||
    head.includes('errors.edgesuite.net')
  ) {
    return { vendor: 'akamai', reason: 'akamai_access_denied' };
  }
  if (
    head.includes('geo.captcha-delivery.com') ||
    head.includes('captcha-delivery.com') ||
    (htmlDocument &&
      (head.includes('datadome.co') ||
        (head.includes('DataDome') &&
          (head.includes('captcha') ||
            head.includes('Please enable JS') ||
            head.includes('blocked')))))
  ) {
    return { vendor: 'datadome', reason: 'datadome_captcha' };
  }
  if (
    head.includes('px-captcha') ||
    head.includes('_pxAppId') ||
    head.includes('perimeterx.net') ||
    (htmlDocument &&
      head.includes('Access to this page has been denied') &&
      (head.includes('PerimeterX') || head.includes('HUMAN')))
  ) {
    return { vendor: 'perimeterx', reason: 'perimeterx_block' };
  }
  if (SUCURI_SHELL_RE.test(head)) {
    return { vendor: 'client_challenge', reason: 'sucuri_challenge' };
  }
  if (htmlDocument && bodyBytes <= CHALLENGE_SCAN_CHARS) {
    const visible = visibleTextOf(head);
    const words = countVisibleWords(head);
    if (words < BOT_CHECK_MAX_VISIBLE_WORDS) {
      if (TURNSTILE_SHELL_RE.test(head)) {
        return { vendor: 'cloudflare', reason: 'cloudflare_turnstile' };
      }
      if (AWS_WAF_SHELL_RE.test(head)) {
        return { vendor: 'client_challenge', reason: 'aws_waf_challenge' };
      }
      if (HCAPTCHA_SHELL_RE.test(head)) {
        return { vendor: 'client_challenge', reason: 'hcaptcha_challenge' };
      }
      if (RECAPTCHA_SHELL_RE.test(head)) {
        return { vendor: 'client_challenge', reason: 'recaptcha_challenge' };
      }
      for (const check of BOT_CHECK_VISIBLE_PHRASES) {
        if (check.re.test(visible)) {
          return { vendor: check.vendor, reason: check.reason };
        }
      }
    }
  }
  return null;
}

/**
 * Inspects response bytes for disguised HTTP 200 bot-challenge pages (Cloudflare, Akamai,
 * Imperva/Incapsula, DataDome, PerimeterX) and magic-byte or HTML mismatches against the expected
 * payload format (`pdf`, `zip`, `xlsx`, `json`, `csv`). Returns null when the payload looks valid.
 */
export function detectDisguisedBlockPage(
  bytes: Uint8Array,
  expectedKind: ExpectedPayloadKind = 'any',
): DisguisedBlockResult | null {
  if (expectedKind === 'pdf' && hasPdfMagic(bytes)) {
    return null;
  }
  if ((expectedKind === 'zip' || expectedKind === 'xlsx') && hasZipMagic(bytes)) {
    return null;
  }

  const head = Buffer.from(bytes.subarray(0, CHALLENGE_SCAN_CHARS)).toString('utf8');
  const trimmed = head.replace(/^\uFEFF/u, '').trimStart();
  const isHtml = looksLikeHtml(trimmed);

  if (expectedKind === 'json') {
    if (!isHtml && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
      if (bytes.byteLength <= CHALLENGE_SCAN_CHARS) {
        try {
          JSON.parse(trimmed);
          return null;
        } catch {
          // Malformed JSON falls through to soft-block detection.
        }
      } else {
        return null;
      }
    }
    const vendor = detectVendorSoftBlock(head, isHtml, bytes.byteLength);
    if (vendor !== null) return vendor;
    if (isHtml) {
      return { vendor: 'html_mismatch', reason: 'html_returned_for_json' };
    }
    return null;
  }

  if (expectedKind === 'csv') {
    const vendor = detectVendorSoftBlock(head, isHtml, bytes.byteLength);
    if (vendor !== null) return vendor;
    if (isHtml) {
      return { vendor: 'html_mismatch', reason: 'html_returned_for_csv' };
    }
    return null;
  }

  if (expectedKind === 'pdf') {
    const vendor = detectVendorSoftBlock(head, isHtml, bytes.byteLength);
    if (vendor !== null) return vendor;
    if (isHtml) {
      return { vendor: 'html_mismatch', reason: 'html_returned_for_pdf' };
    }
    return { vendor: 'magic_mismatch', reason: 'missing_pdf_magic' };
  }

  if (expectedKind === 'zip' || expectedKind === 'xlsx') {
    const vendor = detectVendorSoftBlock(head, isHtml, bytes.byteLength);
    if (vendor !== null) return vendor;
    if (isHtml) {
      return { vendor: 'html_mismatch', reason: `html_returned_for_${expectedKind}` };
    }
    return { vendor: 'magic_mismatch', reason: 'missing_zip_magic' };
  }

  return detectVendorSoftBlock(head, isHtml, bytes.byteLength);
}

/** True when a disguised block result identifies a confirmed anti-bot vendor interstitial. */
export function isSoftBlockVendor(vendor: DisguisedBlockVendor): vendor is SoftBlockVendor {
  return (
    vendor === 'cloudflare' ||
    vendor === 'akamai' ||
    vendor === 'incapsula' ||
    vendor === 'datadome' ||
    vendor === 'perimeterx' ||
    vendor === 'client_challenge'
  );
}

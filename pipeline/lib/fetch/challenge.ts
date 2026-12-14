// Challenge pages (D-326, D-1005): a host that answers one is blocked, never worked around (D-087).

/** The kinds of challenge a host can answer (PIPE-fetch, `challenge.marker`). */
export const CHALLENGE_MARKER_KINDS = [
  'cloudflare',
  'incapsula',
  'akamai',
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
] as const;

/** The vendor of each body marker. */
const MARKER_KIND: Readonly<Record<(typeof CHALLENGE_MARKERS)[number], ChallengeMarker>> = {
  'cf-chl': 'cloudflare',
  'challenge-platform': 'cloudflare',
  'Just a moment...': 'cloudflare',
  'Attention Required! | Cloudflare': 'cloudflare',
  _Incapsula_Resource: 'incapsula',
  'Incapsula incident ID': 'incapsula',
};

/** Markers that make a challenge at any status: Incapsula answers its interstitial with a 200. */
const ANY_STATUS_MARKERS: readonly (typeof CHALLENGE_MARKERS)[number][] = [
  '_Incapsula_Resource',
  'Incapsula incident ID',
];

/** How much of a body the marker scan reads. */
export const CHALLENGE_SCAN_CHARS = 65_536;

/** A body under this many bytes that sets an Incapsula cookie is its interstitial. */
export const INCAPSULA_COOKIE_BODY_BYTES = 4096;

const CHALLENGE_STATUSES: ReadonlySet<number> = new Set([403, 429, 503]);

const INCAPSULA_COOKIE = /^\s*(visid_incap_|incap_ses_)/;

export type ChallengeInput = {
  readonly status: number;
  /** The body as text; only its first CHALLENGE_SCAN_CHARS characters are read. */
  readonly bodyHead: string;
  /** The answer's `Set-Cookie` values, read for the cookie names only. */
  readonly setCookies?: readonly string[];
  /** Main-frame navigations to the same URL within one page load (the browser path). */
  readonly sameUrlReloads?: number;
  /** True when this is the first request of the run to the host. */
  readonly firstRequestToHost?: boolean;
};

/**
 * What kind of challenge an answer is, or null when it is none (7.1 rule 5). The Cloudflare and
 * Akamai markers count on a 403, 429 or 503; Incapsula's body markers at any status; an Incapsula
 * cookie on a body under 4,096 bytes at any status; one same-URL reload is a reload loop; and a 403
 * to the first request to a host is `forbidden_first`. A body that only names a vendor is not a
 * challenge.
 */
export function classifyChallenge(input: ChallengeInput): ChallengeMarker | null {
  const head = input.bodyHead.slice(0, CHALLENGE_SCAN_CHARS);
  const anyStatus = ANY_STATUS_MARKERS.find((marker) => head.includes(marker));
  if (anyStatus !== undefined) {
    return MARKER_KIND[anyStatus];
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
    Buffer.byteLength(head, 'utf8') < INCAPSULA_COOKIE_BODY_BYTES &&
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
  'reload_loop',
]);

/** True when a challenge of this kind strikes its host. */
export function isStrikeMarker(marker: ChallengeMarker | null | undefined): boolean {
  return marker !== null && marker !== undefined && STRIKE_MARKERS.has(marker);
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

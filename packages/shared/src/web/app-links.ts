// The shared values of the app-link files (E-WEB-20, E-WEB-21): the Apple component list, the
// Android fingerprint pattern and its parser, and the App Store id of the Smart App Banner (D-166,
// D-167). Pure: no environment, no I/O.

/** One component of the Apple association file: a path pattern, excluded when `exclude` is set. */
export type AppleLinkComponent = { readonly '/': string; readonly exclude?: true };

const EXCLUDED_PATHS: readonly string[] = [
  '/v1/*',
  '/og/*',
  '/m/*',
  '/admin',
  '/admin/*',
  '/tiles/*',
  '/map/*',
  '/sitemap*',
  '/sitemaps/*',
  '/robots.txt',
  '/privacy',
  '/terms',
  '/content-policy',
  '/child-safety',
  '/delete-account',
  '/dmca',
  '/report-intimate-image',
  '/support',
  '/credits',
  '/unsubscribe',
  '/not-me',
  '/r/*',
];

// The app paths; the record and measure pages follow `/activity` (D-978), in the order of the
// Android link filters.
const APP_PATHS: readonly string[] = [
  '/',
  '/explore',
  '/office/*',
  '/c/*',
  '/u/*',
  '/p/*',
  '/campaigns',
  '/chats',
  '/chats/*',
  // The chats' addresses before D-1175, which the app still opens.
  '/messages',
  '/messages/*',
  '/settings',
  '/settings/*',
  '/activity',
  '/committees/*',
  '/measures/*',
  '/how-we-count',
  '/corrections',
];

/**
 * The components of E-WEB-20, excludes first because the first matching component wins (D-166).
 */
export const APPLE_APP_LINK_COMPONENTS: readonly AppleLinkComponent[] = Object.freeze([
  ...EXCLUDED_PATHS.map((path): AppleLinkComponent => Object.freeze({ '/': path, exclude: true })),
  ...APP_PATHS.map((path): AppleLinkComponent => Object.freeze({ '/': path })),
]);

/** One SHA-256 certificate fingerprint: 32 upper-case hex pairs joined by colons (E-WEB-21). */
export const ANDROID_CERT_FINGERPRINT_PATTERN = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/**
 * The fingerprints of a comma-separated list, each trimmed and upper-cased, in order. Null for an
 * unset or blank value; 'malformed' when any entry, an empty one included, fails the pattern.
 */
export function parseAndroidCertFingerprints(
  raw: string | null | undefined,
): readonly string[] | null | 'malformed' {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return null;
  }
  const entries = raw.split(',').map((entry) => entry.trim().toUpperCase());
  if (!entries.every((entry) => ANDROID_CERT_FINGERPRINT_PATTERN.test(entry))) {
    return 'malformed';
  }
  return Object.freeze(entries);
}

const APP_STORE_ID = /id(\d+)/;

/** The digits of `/id(\d+)/` in an App Store URL, or null for a null URL or one without them (D-167). */
export function appStoreIdFrom(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  return APP_STORE_ID.exec(url)?.[1] ?? null;
}

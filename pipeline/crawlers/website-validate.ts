// The yearly check of each unit's listed web address (D-310): one crawl-class request
// through the fetcher; a valid site is an https page that answers 200 with HTML.
import { SOURCE_URL_MAX, SafeUrlSchema, parseSafeUrl } from '@citizenrun/shared';
import { BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/fetcher.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import {
  extractClientRedirectTargets,
  hasGovernmentWord,
  isSuspiciousDomain,
  isSuspiciousPage,
  isUsPublicTld,
} from './domain-guard.ts';
import { decodeHtml } from './text-decode.ts';
import { isKnownParkedHost, resolveWebsiteHygiene } from './website-hygiene.ts';
import type { WebsiteHygieneLookup } from './website-hygiene.ts';

export const SOURCE_IDS = ['unit-websites'] as const;

export type WebsiteVerdict =
  { kind: 'valid'; website: string } | { kind: 'invalid' } | { kind: 'unchecked'; reason: string };

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** A scheme with no `//`, such as `mailto:`; a host and port such as `example.gov:8080` is not one. */
const OTHER_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
const HTML = /^(text\/html|application\/xhtml\+xml)\b/i;

/**
 * True when the fetch layer can name the host: it keys each host's robots record by the host name
 * and refuses one its key rule does not admit (a comma, an underscore, a trailing dot, an empty
 * label or one that starts or ends with a hyphen), so such a host is never requested.
 */
function fetchableHost(host: string): boolean {
  try {
    bucketKeys.robots(host);
    return true;
  } catch (error) {
    if (error instanceof BucketKeyError) {
      return false;
    }
    throw error;
  }
}

/**
 * The address as a URL to request: `https://` is put in front when it names no scheme. Null when
 * it is not an http or https address with a host the fetch layer can name.
 */
export function websiteRequestUrl(webAddress: string): string | null {
  const trimmed = webAddress.trim();
  if (
    trimmed === '' ||
    /\s/.test(trimmed) ||
    (!SCHEME.test(trimmed) && OTHER_SCHEME.test(trimmed))
  ) {
    return null;
  }
  const withScheme = SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.username !== '' || url.password !== '') {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return null;
    }
    if (isSuspiciousDomain(url.hostname) || isKnownParkedHost(url.hostname)) {
      return null;
    }
    return fetchableHost(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export type ValidateWebsiteOptions = {
  /** Cache bucket holding the fetched body so parked stubs and non-government moves can be refused. */
  readonly bucket?: DataBucket;
  /** Require a government word on the landing page (used for verified moved-address targets). */
  readonly requireGovernmentWord?: boolean;
};

function bareHost(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/\.+$/u, '')
    .replace(/^www\./u, '');
}

export function isSameSiteHost(fromHost: string, toHost: string): boolean {
  const a = bareHost(fromHost);
  const b = bareHost(toHost);
  if (a === b) return true;
  return a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

export type FallbackRequest = {
  readonly url: string;
  readonly kind: 'alt_www' | 'root' | 'http_redirect';
  readonly allowHttpToHttpsRedirect?: true;
};

/**
 * Ordered fallback URLs to probe after a recoverable failure (DNS/connection/TLS error,
 * `not_https`, or 404 on a path):
 * 1. Alternate `www.` / bare-host form over `https://`
 * 2. Root of the host over `https://` (when the primary URL had a non-root path or query)
 * 3. `http://` probe accepted ONLY if it redirects cleanly to `https://` on the same domain
 */
export function fallbackRequestUrls(primaryUrl: string): readonly FallbackRequest[] {
  let parsed: URL;
  try {
    parsed = new URL(primaryUrl);
  } catch {
    return [];
  }
  const host = parsed.hostname.toLowerCase();
  const hasSubpath = parsed.pathname !== '/' || parsed.search !== '';
  const pathAndSearch = `${parsed.pathname}${parsed.search}`;
  const port = parsed.port !== '' ? `:${parsed.port}` : '';
  const out: FallbackRequest[] = [];
  const seen = new Set<string>([`https://${host}${port}${pathAndSearch}`]);

  const add = (
    url: string,
    kind: FallbackRequest['kind'],
    allowHttpToHttpsRedirect?: true,
  ): void => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push({
      url,
      kind,
      ...(allowHttpToHttpsRedirect === undefined ? {} : { allowHttpToHttpsRedirect }),
    });
  };

  // 1. Alternate www. / bare-host form over https://
  const altHost = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
  if (
    altHost.includes('.') &&
    fetchableHost(altHost) &&
    !isSuspiciousDomain(altHost) &&
    !isKnownParkedHost(altHost)
  ) {
    add(`https://${altHost}${port}${pathAndSearch}`, 'alt_www');
  }

  // 2. Root of the host over https:// (when the URL pointed at a subpath or query)
  if (hasSubpath) {
    add(`https://${host}${port}/`, 'root');
    if (
      altHost.includes('.') &&
      fetchableHost(altHost) &&
      !isSuspiciousDomain(altHost) &&
      !isKnownParkedHost(altHost)
    ) {
      add(`https://${altHost}${port}/`, 'root');
    }
  }

  // 3. http:// probe (accepted ONLY if it redirects cleanly to https:// on the same domain)
  add(`http://${host}${port}${pathAndSearch}`, 'http_redirect', true);
  return out;
}

function redirectAllowed(target: string): boolean {
  try {
    const parsed = new URL(target);
    return !isSuspiciousDomain(parsed.hostname) && !isKnownParkedHost(parsed.hostname);
  } catch {
    return false;
  }
}

type AttemptOutcome = { readonly verdict: WebsiteVerdict; readonly recoverable: boolean };

async function validateAttempt(
  fetcher: Fetcher,
  requestUrl: string,
  state: string,
  requestedHost: string,
  options?: ValidateWebsiteOptions,
  httpRedirectOnly = false,
): Promise<AttemptOutcome> {
  const follow = httpRedirectOnly
    ? (target: string): boolean => {
        if (!redirectAllowed(target)) return false;
        try {
          const parsed = new URL(target);
          return parsed.protocol === 'https:' && isSameSiteHost(requestedHost, parsed.hostname);
        } catch {
          return false;
        }
      }
    : redirectAllowed;

  let result;
  try {
    result = await fetcher.fetch({
      url: requestUrl,
      class: 'crawl',
      state,
      followRedirect: follow,
      ...(httpRedirectOnly ? { allowHttpToHttpsRedirect: true as const } : {}),
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      return { verdict: { kind: 'unchecked', reason: 'forbidden_host' }, recoverable: false };
    }
    if (error instanceof BucketKeyError) {
      return { verdict: { kind: 'invalid' }, recoverable: false };
    }
    throw error;
  }
  switch (result.kind) {
    case 'disallowed':
      return result.reason === 'not_https'
        ? { verdict: { kind: 'invalid' }, recoverable: true }
        : { verdict: { kind: 'unchecked', reason: result.reason }, recoverable: false };
    case 'challenge':
      return { verdict: { kind: 'unchecked', reason: 'challenge' }, recoverable: false };
    case 'not_modified':
      return { verdict: { kind: 'invalid' }, recoverable: false };
    case 'error': {
      const recoverable =
        (result.status === null && (result.reason === 'network' || result.reason === 'timeout')) ||
        result.status === 404;
      return { verdict: { kind: 'invalid' }, recoverable };
    }
    case 'ok': {
      if (result.status === 404) {
        return { verdict: { kind: 'invalid' }, recoverable: true };
      }
      if (result.status !== 200 || !HTML.test(result.contentType ?? '')) {
        return { verdict: { kind: 'invalid' }, recoverable: false };
      }
      if (parseSafeUrl(result.finalUrl, SOURCE_URL_MAX) === null) {
        return { verdict: { kind: 'invalid' }, recoverable: false };
      }
      const final = new URL(result.finalUrl);
      if (final.protocol !== 'https:') {
        return { verdict: { kind: 'invalid' }, recoverable: false };
      }
      if (httpRedirectOnly && !isSameSiteHost(requestedHost, final.hostname)) {
        return { verdict: { kind: 'invalid' }, recoverable: false };
      }
      if (isSuspiciousDomain(final.hostname) || isKnownParkedHost(final.hostname)) {
        return { verdict: { kind: 'invalid' }, recoverable: false };
      }
      if (options?.bucket !== undefined) {
        const bytes = await options.bucket.getBytes(result.cacheKey);
        if (bytes !== null) {
          const html = decodeHtml(bytes, result.contentType);
          if (isSuspiciousPage(html)) {
            return { verdict: { kind: 'invalid' }, recoverable: false };
          }
          for (const target of extractClientRedirectTargets(html)) {
            if (target.includes('://') && isKnownParkedHost(target)) {
              return { verdict: { kind: 'invalid' }, recoverable: false };
            }
          }
          const crossDomainMove =
            options.requireGovernmentWord === true ||
            !isSameSiteHost(requestedHost, final.hostname);
          if (crossDomainMove && !isUsPublicTld(final.hostname) && !hasGovernmentWord(html)) {
            return { verdict: { kind: 'invalid' }, recoverable: false };
          }
        }
      }
      const website = `${final.origin}${final.pathname}`;
      return SafeUrlSchema.safeParse(website).success
        ? { verdict: { kind: 'valid', website }, recoverable: false }
        : { verdict: { kind: 'invalid' }, recoverable: false };
    }
  }
}

/**
 * Requests the unit's site. Valid when the answer is 200 with an HTML type and the final URL passes
 * the safe-link check (https only); the website is the final URL's origin plus path. Before
 * declaring an address invalid after a DNS, connection, TLS, `not_https`, or 404 failure (never
 * after a crawl-policy refusal or challenge), probes the alternate `www.`/bare host, then the host
 * root, then `http://` only if it redirects cleanly to `https://` on the same domain.
 */
export async function validateWebsite(
  fetcher: Fetcher,
  webAddress: string,
  state: string,
  options?: ValidateWebsiteOptions,
): Promise<WebsiteVerdict> {
  const url = websiteRequestUrl(webAddress);
  if (url === null) {
    return { kind: 'invalid' };
  }
  const requestedHost = new URL(url).hostname;
  const primary = await validateAttempt(fetcher, url, state, requestedHost, options, false);
  if (
    primary.verdict.kind === 'valid' ||
    primary.verdict.kind === 'unchecked' ||
    !primary.recoverable
  ) {
    return primary.verdict;
  }
  for (const fallback of fallbackRequestUrls(url)) {
    const attempt = await validateAttempt(
      fetcher,
      fallback.url,
      state,
      requestedHost,
      options,
      fallback.allowHttpToHttpsRedirect === true,
    );
    if (attempt.verdict.kind === 'valid' || attempt.verdict.kind === 'unchecked') {
      return attempt.verdict;
    }
  }
  return { kind: 'invalid' };
}

export type WebsiteOutcome = {
  /** The website the unit's row carries. */
  readonly website: string | null;
  /** The coverage counter the unit adds to. */
  readonly counter: 'units_website_valid' | 'website_invalid' | 'website_unchecked';
  /** True when the website is the state's last good output's, kept because there was no verdict. */
  readonly kept: boolean;
};

/**
 * What a verdict writes: a valid site its website, an invalid one null; with no verdict the unit
 * keeps the website of the state's last good output, or null when it had none.
 */
export function websiteOutcome(verdict: WebsiteVerdict, previous: string | null): WebsiteOutcome {
  switch (verdict.kind) {
    case 'valid':
      return { website: verdict.website, counter: 'units_website_valid', kept: false };
    case 'invalid':
      return { website: null, counter: 'website_invalid', kept: false };
    case 'unchecked':
      return { website: previous, counter: 'website_unchecked', kept: previous !== null };
  }
}

export type WebsiteHygieneVerdict = WebsiteVerdict & {
  /** True when a parked or hijacked listed host was cleared and should enter discovery in the same run. */
  readonly needsDiscovery?: boolean;
  /** Applied URL hygiene substitution, if any. */
  readonly hygieneAction?: 'replace_gov' | 'replace_moved' | 'clear_parked';
};

/**
 * Applies verified website-hygiene rules (`.gov` replacements for parked domains, verified moved
 * forwarding targets, and parked/hijacked domain clearing) before running `validateWebsite`.
 * A cleared parked host returns `invalid` with `needsDiscovery: true` without making a request.
 */
export async function validateWebsiteWithHygiene(
  fetcher: Fetcher,
  input: WebsiteHygieneLookup,
  state: string,
  options?: ValidateWebsiteOptions,
): Promise<WebsiteHygieneVerdict> {
  const resolution = resolveWebsiteHygiene({ ...input, state: input.state ?? state });
  if (resolution.action === 'clear_parked') {
    return { kind: 'invalid', needsDiscovery: true, hygieneAction: 'clear_parked' };
  }
  const targetUrl = resolution.url;
  const verdict = await validateWebsite(
    fetcher,
    targetUrl,
    state,
    resolution.action === 'replace_moved' ? { ...options, requireGovernmentWord: true } : options,
  );
  const withDiscovery = verdict.kind === 'invalid' ? { ...verdict, needsDiscovery: true } : verdict;
  if (resolution.action === 'keep') return withDiscovery;
  return { ...withDiscovery, hygieneAction: resolution.action };
}

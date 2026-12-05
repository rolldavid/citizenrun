// Where the daily crawl's discovery may go (PIPE-page-selection; D-331 rule 2, D-945 item 2): a
// site's links are followed only on the site's own host, its registrable domain and the hosts the
// inventory lists for the site, and never to a sign-in, account, identity or password page on any
// host. The same bounds decide which redirects a discovery request follows.
import { registrableDomain } from '../crawlers/discover.ts';

/** Identity providers whose every host is a sign-in host. */
export const IDENTITY_DOMAINS: ReadonlySet<string> = new Set([
  'auth0.com',
  'b2clogin.com',
  'duosecurity.com',
  'id.me',
  'login.gov',
  'microsoftonline.com',
  'okta.com',
  'oktapreview.com',
  'onelogin.com',
  'pingone.com',
]);

/** A host label that names a sign-in, account, identity or password service. */
const SIGN_IN_LABEL =
  /^(?:[a-z0-9]+-)?(?:log-?[io]n|sign-?(?:in|on|up)|sso|o?auth\d?|[a-z]*authentication|my-?accounts?|accounts?|passwords?|password-?reset|pw-?reset|idp|identity|adfs)(?:-[a-z0-9]+)?$/;

/** A path segment (lower case, without an extension) that is a sign-in, account or password page. */
const SIGN_IN_SEGMENT =
  /^(?:log-?[io]n|log-?off|log-?out|sign-?(?:in|on|out|up)|sso|o?auth2?|authenticate|authentication|authorize|my-?account|accounts?|account-?login|user-?login|passwords?|forgot-?password|reset-?password|password-?reset|lost-?password|change-?password|create-?account|wp-login|wp-admin|admin|administrator|saml2?|adfs|idp|openid(?:-connect)?)$/;

const EXTENSION = /\.(?:aspx?|php|html?|jsp|cfm)$/;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

/** True when the host is a sign-in, account, identity or password host. */
export function isSignInHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  const labels = lower.split('.');
  for (let index = 0; index < labels.length - 1; index += 1) {
    if (IDENTITY_DOMAINS.has(labels.slice(index).join('.'))) return true;
  }
  // The last two labels are the registrable name and its suffix; a service sits below them.
  return labels.slice(0, -2).some((label) => SIGN_IN_LABEL.test(label));
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * True when the URL is a sign-in, account, identity or password page: its host is one
 * (`isSignInHost`), or a segment of its path is one (`/login`, `/Account/Login.aspx`, `/MyAccount`,
 * `/forgot-password`, `/wp-admin`). A URL that does not parse counts as one.
 */
export function isSignInUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (isSignInHost(parsed.hostname)) return true;
  return parsed.pathname
    .split('/')
    .map((segment) => decoded(segment).toLowerCase().replace(EXTENSION, ''))
    .some((segment) => SIGN_IN_SEGMENT.test(segment));
}

/** The hosts and domains a site's discovery may request. */
export type SiteBounds = {
  readonly hosts: ReadonlySet<string>;
  readonly domains: ReadonlySet<string>;
};

/**
 * A site's bounds: its own host and registrable domain, and each host the inventory lists for it
 * (its named pages and template pages), each host exactly (not its domain).
 */
export function siteBounds(site: {
  readonly host: string;
  readonly pages: readonly { readonly url: string }[];
  readonly template_pages?: readonly { readonly url: string }[] | undefined;
}): SiteBounds {
  const own = site.host.toLowerCase();
  const hosts = new Set<string>([own]);
  for (const page of [...site.pages, ...(site.template_pages ?? [])]) {
    const host = hostOf(page.url);
    if (host !== null) hosts.add(host);
  }
  return { hosts, domains: new Set([registrableDomain(own)]) };
}

/** The bounds with one more exact host (the host a site's home page answered from). */
export function withHost(bounds: SiteBounds, host: string): SiteBounds {
  const lower = host.toLowerCase();
  if (bounds.hosts.has(lower)) return bounds;
  return { hosts: new Set([...bounds.hosts, lower]), domains: bounds.domains };
}

/** True when the URL is within the site's bounds and is not a sign-in page. */
export function inBounds(url: string, bounds: SiteBounds): boolean {
  const host = hostOf(url);
  if (host === null || isSignInUrl(url)) return false;
  return bounds.hosts.has(host) || bounds.domains.has(registrableDomain(host));
}

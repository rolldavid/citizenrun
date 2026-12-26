import { SHARED_HOSTS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// A person's own site proves nothing about the office they hold (D-1140): anybody can write there
// that they were elected.

/**
 * The hosts only a government has: .gov and .mil, and the names of the .us tree kept for governments
 * and their schools (RFC 1480), as in ci.alder.or.us and leg.state.or.us.
 */
const OFFICIAL_HOST =
  /(?:\.(?:gov|mil)|(?:^|\.)(?:(?:ci|city|co|county|town|twp|township|village|vil|borough|boro|parish)\.[a-z0-9-]+|(?:[a-z0-9-]+\.)?(?:state|dst|cog|k12))\.[a-z]{2}\.us)$/;
/** The first page of a site, which stands for the whole of it. */
const FIRST_PAGE = /^\/(?:(?:index|default|home)(?:\.\w{2,5})?)?\/?$/i;

/** SQL: the addresses of a person's own sites on file, as an array: their website and their campaign's. */
export function ownSitesSql(personId: SQL): SQL {
  // index: people_pkey, campaign_links_person
  return sql`array(select p_own.website from people p_own
                   where p_own.id = ${personId} and p_own.website is not null
                   union
                   select cl.url from campaign_links cl
                   where cl.person_id = ${personId} and cl.kind = 'website' and cl.retired_at is null)`;
}

/**
 * SQL: the sites of the government of an office, as an array: its jurisdiction's website and the
 * page of its body. A contact page is none of them: it can be a page of the person's own.
 */
export const GOVERNMENT_SITES_SQL: SQL = sql`array_remove(array[j.website, o.body_page_url], null)`;

/** The services that give anybody a page under one host, whatever the name before theirs (`sites.google.com`). */
const PAGES_UNDER_ONE_HOST =
  /(?:^|\.)(?:facebook|google|instagram|linkedin|nextdoor|twitter|x|youtube)\.com$/;
/** Where such a service begins the pages of everybody: `sites.google.com/view/`. */
const EVERYBODYS_PATH =
  /^\/(?:(?:a|channel|company|groups|in|pages|people|profile|site|user|view)\/)?$/;

/**
 * Whether an address on file is the front of a host that gives anybody a page, and so nobody's site.
 * A page there with a name of its own is a site, and so is `alder.wordpress.com`.
 */
function isEverybodys(address: string): boolean {
  const site = siteOf(address);
  return (
    site !== null &&
    (SHARED_HOSTS.has(site.host) || PAGES_UNDER_ONE_HOST.test(site.host)) &&
    EVERYBODYS_PATH.test(site.path)
  );
}

/** The host without its www, and the path with a slash at its end; null for no address. */
function siteOf(address: string): { host: string; path: string } | null {
  try {
    const { hostname, pathname } = new URL(address);
    return {
      host: hostname.replace(/^www\./, ''),
      path: FIRST_PAGE.test(pathname) ? '/' : pathname.replace(/\/*$/, '/'),
    };
  } catch {
    return null;
  }
}

/**
 * Whether a page is of one of the sites: any page of the host and of the names below it, or, where
 * the site is a page of somebody else's host, that page and what is under it.
 */
function isOnSite(page: { host: string; path: string }, sites: readonly string[]): boolean {
  return sites.some((each) => {
    const site = siteOf(each);
    if (site === null) {
      return false;
    }
    return site.path === '/'
      ? page.host === site.host || page.host.endsWith(`.${site.host}`)
      : page.host === site.host && page.path.startsWith(site.path);
  });
}

/**
 * Whether a page is of the person's own making. The website on file for a person can be the one
 * their government gives them: a page of a government's own host, or of a site on file for the
 * government of the office, is never the person's own, whoever's website it is said to be. The front
 * of a host that gives anybody a page makes no page there a government's.
 */
export function isOwnPage(
  address: string | null,
  sites: { own: readonly string[]; government: readonly string[] },
): boolean {
  const page = address === null ? null : siteOf(address);
  return (
    page !== null &&
    isOnSite(page, sites.own) &&
    !OFFICIAL_HOST.test(page.host) &&
    !isOnSite(
      page,
      sites.government.filter((address) => !isEverybodys(address)),
    )
  );
}

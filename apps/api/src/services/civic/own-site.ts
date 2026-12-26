import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// A person's own site proves nothing about the office they hold (D-1140): anybody can write there
// that they were elected.

/** The sites a government gives whoever holds an office. */
const OFFICIAL_HOST = /\.(?:gov|mil)$/;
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
export function isOnSite(address: string | null, sites: readonly string[]): boolean {
  const page = address === null ? null : siteOf(address);
  if (page === null) {
    return false;
  }
  return sites.some((each) => {
    const site = siteOf(each);
    if (site === null || OFFICIAL_HOST.test(site.host)) {
      return false;
    }
    return site.path === '/'
      ? page.host === site.host || page.host.endsWith(`.${site.host}`)
      : page.host === site.host && page.path.startsWith(site.path);
  });
}

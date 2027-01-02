// Executive and regulatory records beyond the President's, governors' bill actions, sheriffs and
// mayors: governors' executive orders from the governor's own published list, county executives'
// vetoes from Legistar matter histories, elected public utility commissions' orders and attorneys
// general's opinions and releases. Each feed is a `data/sources.yaml` entry whose hosts are
// government hosts; a feed whose register entry is missing, or whose hosts differ from the entry's,
// is not read.
//
// A record is kept only when every link it stores is https on one of its feed's official hosts,
// and every word it stores (its number, title, action words and date as written) is found in the
// text of the page it was read from (PIPE-grounding's tight key, no fuzzy match). Nothing is
// inferred: an item without a date, a number where its kind needs one, or a title is counted and
// dropped. Governors' orders and county executives' vetoes become B-executive_actions rows
// (`executive_order`, `matter_vetoed`) with the holder on their date by the holder rule; the other
// families are regulatory records of their own shape, tied to the acting office. Logs carry counts
// only; no release's body, contact line or name is read.
import { load } from 'cheerio';
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { tightKey } from '../extract/grounding.ts';
import { appendAll } from '../lib/arrays.ts';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import type { LegistarClientsFile, SourceEntry } from '../lib/data-files.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { decodeText } from '../sources/state-results/read.ts';
import { GOVERNOR_OFFICE_TYPE } from './executive-states.ts';
import {
  buildExecutiveOutput,
  cleanSourceText,
  cutAtSpace,
  findOffices,
  resolveHolder,
} from './executive-holders.ts';
import type { HolderIndex, HolderOffice } from './executive-holders.ts';
import { LOCAL_EXECUTIVE_FROM, MAYOR_OFFICE_TYPE, readLocalVetoes } from './executive-local.ts';
import type { LocalVetoRead } from './executive-local.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';
import { ExecutiveCounterSchema } from './executive-types.ts';

/** The first day of the window (D-1024): an act dated before it is counted and not written. */
export const REGULATORY_FROM = LOCAL_EXECUTIVE_FROM;

/** The office types of the acting offices (data/office-types.yaml). */
export const COUNTY_EXECUTIVE_OFFICE_TYPE = 'county-executive';
export const ATTORNEY_GENERAL_OFFICE_TYPE = 'attorney-general';
export const UTILITY_COMMISSION_OFFICE_TYPE = 'utility-commission';

/** The families a feed reads. The first becomes executive actions; the rest regulatory records. */
export const REGULATORY_FAMILIES = [
  'governor_executive_order',
  'puc_order',
  'ag_opinion',
  'ag_release',
] as const;
export type RegulatoryFamily = (typeof REGULATORY_FAMILIES)[number];

/** The families stored as regulatory records (no T-executive_actions kind holds them). */
export const RECORD_FAMILIES = ['puc_order', 'ag_opinion', 'ag_release'] as const;
export type RecordFamily = (typeof RECORD_FAMILIES)[number];

/** How a feed's page is parsed. */
export type FeedFormat =
  | 'ny_governor_orders'
  | 'ca_governor_orders'
  | 'me_governor_orders'
  | 'al_governor_orders'
  | 'nv_governor_orders'
  | 'sc_governor_orders'
  | 'fl_governor_orders'
  | 'wa_governor_orders'
  | 'va_governor_orders'
  | 'il_governor_orders'
  | 'wi_governor_orders'
  | 'nc_governor_orders'
  | 'de_governor_orders'
  | 'ar_governor_orders'
  | 'hi_governor_orders'
  | 'ut_governor_orders'
  | 'az_governor_orders'
  | 'md_governor_orders'
  | 'mo_governor_orders'
  | 'id_governor_orders'
  | 'wv_governor_orders'
  | 'ak_governor_orders'
  | 'vt_governor_orders'
  | 'nj_governor_orders'
  | 'ct_governor_orders'
  | 'tx_ag_opinions'
  | 'rss'
  | 'sd_puc_orders';

/** One verified feed: a register entry, the office type that acts and how its pages are read. */
export type RegulatoryFeed = {
  /** The `data/sources.yaml` id. */
  readonly id: string;
  readonly family: RegulatoryFamily;
  readonly state: string;
  readonly officeTypeId: string;
  readonly format: FeedFormat;
  /** The official hosts: equal to the register entry's hosts, each a government host. */
  readonly hosts: readonly string[];
  /** The pages of the read, newest first. */
  readonly pages: (window: { readonly from: string; readonly today: string }) => readonly string[];
  /** A paged list: the read stops at the first page with nothing in the window. */
  readonly paged: boolean;
  /** Optional one-hop link extractor for index pages that link individual order pages. */
  readonly followLinks?: (body: string, pageUrl: string) => readonly string[];
  /** For a release feed: the title words that make a release an enforcement release. */
  readonly include?: RegExp;
};

// A release is an enforcement release when its title states a suit, a charge, a settlement, a
// judgment, a conviction, a sentence or an arrest, in the office's own words.
const ENFORCEMENT_TITLE =
  /\b(sues|sued|suing|lawsuit|files suit|settlement|settles|judgment|charges|charged|indict(?:ed|ment)|convict(?:ed|ion)|sentenc(?:ed|ing)|arrest(?:ed|s)?|penalt(?:y|ies)|restitution)\b/iu;

const NY_ORDERS_PAGES = 30;
const CA_ORDERS_PAGES = 10;
const AL_ORDERS_PAGES = 15;
const FL_ORDERS_PAGES = 30;
const NC_ORDERS_PAGES = 20;
const AR_ORDERS_PAGES = 10;
const HI_ORDERS_PAGES = 10;
const UT_ORDERS_PAGES = 10;
const AZ_ORDERS_PAGES = 20;
const MD_ORDERS_PAGES = 20;
const MO_ORDERS_PAGES = 20;
const ID_ORDERS_PAGES = 10;
const AK_ORDERS_PAGES = 10;
const VT_ORDERS_PAGES = 20;

/** Extracts official Illinois executive order detail HTML links from the listing page. */
export function parseIlGovernorOrderLinks(html: string, pageUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), pageUrl);
      } catch {
        return;
      }
      if (resolved.hostname.toLowerCase() !== 'www.illinois.gov') return;
      if (
        !/^\/government\/executive-orders\/executive-order\.executive-order-\d{4}-\d+[a-z]?\.[^/]+\.html$/iu.test(
          resolved.pathname,
        )
      ) {
        return;
      }
      resolved.protocol = 'https:';
      resolved.hash = '';
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

/** Extracts official Nevada executive order detail links from a year index page. */
export function parseNvGovernorOrderLinks(html: string, pageUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), pageUrl);
      } catch {
        return;
      }
      if (resolved.hostname.toLowerCase() !== 'www.gov.nv.gov') return;
      if (
        !/\/executive-actions\/executive-orders\/\d{4}-executive-orders\/eo-/iu.test(
          resolved.pathname,
        )
      ) {
        return;
      }
      resolved.protocol = 'https:';
      resolved.hash = '';
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

/** The feeds this reader knows. Each is registered in `data/sources.yaml` under its id. */
export const REGULATORY_FEEDS: readonly RegulatoryFeed[] = [
  {
    id: 'ny-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'NY',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ny_governor_orders',
    hosts: ['www.governor.ny.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: NY_ORDERS_PAGES },
        (_, page) =>
          `https://www.governor.ny.gov/executiveorders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'ca-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'CA',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ca_governor_orders',
    hosts: ['www.gov.ca.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: CA_ORDERS_PAGES },
        (_, i) =>
          `https://www.gov.ca.gov/wp-json/wp/v2/posts?categories=27&per_page=100&_fields=id,date,title,link,content&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'me-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'ME',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'me_governor_orders',
    hosts: ['legislature.maine.gov'],
    paged: false,
    pages: () => ['https://legislature.maine.gov/lawlib/lldl/execorders/eomaster.html'],
  },
  {
    id: 'al-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'AL',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'al_governor_orders',
    hosts: ['governor.alabama.gov'],
    paged: true,
    pages: () =>
      Array.from({ length: AL_ORDERS_PAGES }, (_, i) =>
        i === 0
          ? 'https://governor.alabama.gov/newsroom/category/executive-orders/'
          : `https://governor.alabama.gov/newsroom/category/executive-orders/page/${String(i + 1)}/`,
      ),
  },
  {
    id: 'nv-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'NV',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'nv_governor_orders',
    hosts: ['www.gov.nv.gov'],
    paged: false,
    pages: ({ from, today }) => {
      const out: string[] = [];
      const minYear = Math.max(2023, Number(from.slice(0, 4)));
      for (let year = Number(today.slice(0, 4)); year >= minYear; year -= 1) {
        out.push(
          `https://www.gov.nv.gov/executive-actions/executive-orders/${String(year)}-executive-orders/`,
        );
      }
      return out;
    },
    followLinks: parseNvGovernorOrderLinks,
  },
  {
    id: 'sc-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'SC',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'sc_governor_orders',
    hosts: ['governor.sc.gov'],
    paged: false,
    pages: () => ['https://governor.sc.gov/executive-branch/executive-orders'],
  },
  {
    id: 'fl-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'FL',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'fl_governor_orders',
    hosts: ['www.flgov.com'],
    paged: true,
    pages: () =>
      Array.from(
        { length: FL_ORDERS_PAGES },
        (_, page) =>
          `https://www.flgov.com/eog/news/executive-orders?field_eo_category_value=1&field_date_value=All&page=${String(page)}`,
      ),
  },
  {
    id: 'wa-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'WA',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'wa_governor_orders',
    hosts: ['governor.wa.gov'],
    paged: false,
    pages: () => [
      'https://governor.wa.gov/office-governor/office/official-actions/executive-orders',
    ],
  },
  {
    id: 'va-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'VA',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'va_governor_orders',
    hosts: ['www.governor.virginia.gov'],
    paged: false,
    pages: () => ['https://www.governor.virginia.gov/executive-actions/'],
  },
  {
    id: 'il-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'IL',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'il_governor_orders',
    hosts: ['www.illinois.gov'],
    paged: false,
    pages: () => ['https://www.illinois.gov/government/executive-orders.html'],
    followLinks: parseIlGovernorOrderLinks,
  },
  {
    id: 'wi-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'WI',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'wi_governor_orders',
    hosts: ['evers.wi.gov'],
    paged: false,
    pages: () => ['https://evers.wi.gov/Pages/Newsroom/Executive-Orders.aspx'],
  },
  {
    id: 'nc-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'NC',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'nc_governor_orders',
    hosts: ['governor.nc.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: NC_ORDERS_PAGES },
        (_, page) =>
          `https://governor.nc.gov/news/executive-orders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'de-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'DE',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'de_governor_orders',
    hosts: ['governor.delaware.gov'],
    paged: false,
    pages: () => ['https://governor.delaware.gov/executive-orders/'],
  },
  {
    id: 'ar-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'AR',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ar_governor_orders',
    hosts: ['governor.arkansas.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: AR_ORDERS_PAGES },
        (_, i) =>
          `https://governor.arkansas.gov/wp-json/wp/v2/executive_orders?per_page=100&_fields=id,date,title,link,content&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'hi-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'HI',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'hi_governor_orders',
    hosts: ['governor.hawaii.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: HI_ORDERS_PAGES },
        (_, i) =>
          `https://governor.hawaii.gov/wp-json/wp/v2/posts?categories=13&per_page=100&_fields=id,date,title,link,guid,content&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'ut-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'UT',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ut_governor_orders',
    hosts: ['governor.utah.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: UT_ORDERS_PAGES },
        (_, i) =>
          `https://governor.utah.gov/wp-json/wp/v2/posts?per_page=100&search=Executive+Order&_fields=id,date,title,link,content&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'az-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'AZ',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'az_governor_orders',
    hosts: ['azgovernor.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: AZ_ORDERS_PAGES },
        (_, page) =>
          `https://azgovernor.gov/executive-orders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'md-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'MD',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'md_governor_orders',
    hosts: ['governor.maryland.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: MD_ORDERS_PAGES },
        (_, page) =>
          `https://governor.maryland.gov/official-actions/executive-orders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'mo-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'MO',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'mo_governor_orders',
    hosts: ['governor.mo.gov', 'www.sos.mo.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: MO_ORDERS_PAGES },
        (_, page) =>
          `https://governor.mo.gov/actions/executive-orders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'id-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'ID',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'id_governor_orders',
    hosts: ['gov.idaho.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: ID_ORDERS_PAGES },
        (_, i) =>
          `https://gov.idaho.gov/wp-json/wp/v2/media?search=eo-&per_page=100&_fields=id,date,title,source_url&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'wv-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'WV',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'wv_governor_orders',
    hosts: ['governor.wv.gov', 'apps.sos.wv.gov'],
    paged: false,
    pages: () => ['https://governor.wv.gov/executive-orders'],
  },
  {
    id: 'ak-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'AK',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ak_governor_orders',
    hosts: ['gov.alaska.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: AK_ORDERS_PAGES },
        (_, i) =>
          `https://gov.alaska.gov/wp-json/wp/v2/admin-orders?per_page=100&_fields=id,date,title,link,excerpt&page=${String(i + 1)}`,
      ),
  },
  {
    id: 'vt-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'VT',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'vt_governor_orders',
    hosts: ['governor.vermont.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: VT_ORDERS_PAGES },
        (_, page) =>
          `https://governor.vermont.gov/document-types/executive-orders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'nj-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'NJ',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'nj_governor_orders',
    hosts: ['www.nj.gov'],
    paged: false,
    pages: () => [
      'https://www.nj.gov/infobank/eo/057sherrill/approved/eo_archive.shtml',
      'https://www.nj.gov/infobank/eo/056murphy/approved/eo_archive.shtml',
    ],
  },
  {
    id: 'ct-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'CT',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ct_governor_orders',
    hosts: ['portal.ct.gov'],
    paged: false,
    pages: () => ['https://portal.ct.gov/governor/governors-actions/executive-orders'],
  },
  {
    id: 'tx-ag-opinions',
    family: 'ag_opinion',
    state: 'TX',
    officeTypeId: ATTORNEY_GENERAL_OFFICE_TYPE,
    format: 'tx_ag_opinions',
    hosts: ['www.texasattorneygeneral.gov'],
    paged: false,
    pages: () => ['https://www.texasattorneygeneral.gov/opinions'],
  },
  {
    id: 'ca-ag-press-releases',
    family: 'ag_release',
    state: 'CA',
    officeTypeId: ATTORNEY_GENERAL_OFFICE_TYPE,
    format: 'rss',
    hosts: ['oag.ca.gov'],
    paged: false,
    pages: () => ['https://oag.ca.gov/news/feed'],
    include: ENFORCEMENT_TITLE,
  },
  {
    id: 'sd-puc-electric-orders',
    family: 'puc_order',
    state: 'SD',
    officeTypeId: UTILITY_COMMISSION_OFFICE_TYPE,
    format: 'sd_puc_orders',
    hosts: ['puc.sd.gov'],
    // One page a year, oldest last; a year with no order in the window does not end the read.
    paged: false,
    pages: ({ from, today }) => {
      const out: string[] = [];
      for (let year = Number(today.slice(0, 4)); year >= Number(from.slice(0, 4)); year -= 1) {
        out.push(`https://puc.sd.gov/orders/electric/${String(year)}/default.aspx`);
      }
      return out;
    },
  },
];

// --- official hosts ---

/** Official state executive domains that do not use `.gov` or `.<st>.us`. */
const VERIFIED_STATE_EXECUTIVE_HOSTS: ReadonlySet<string> = new Set(['www.flgov.com']);

/** A government host: a `.gov` name, a state's `.us` name (`state.tx.us`, `ci.city.st.us`), or a verified state executive domain. */
export function isGovernmentHost(host: string): boolean {
  const name = host.toLowerCase();
  return (
    /^([a-z0-9-]+\.)+gov$/u.test(name) ||
    /^([a-z0-9-]+\.)+[a-z]{2}\.us$/u.test(name) ||
    VERIFIED_STATE_EXECUTIVE_HOSTS.has(name)
  );
}

/**
 * The link as stored: resolved against the page, on one of the feed's official hosts, https. An
 * `http` link on an official host is the same resource the fetcher reads over https;
 * any other scheme, host or a link that does not parse gives null.
 */
export function officialUrl(raw: string, base: string, hosts: readonly string[]): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!hosts.includes(host) || !isGovernmentHost(host)) return null;
  if (url.username !== '' || url.password !== '') return null;
  url.protocol = 'https:';
  url.hash = '';
  return url.toString();
}

/** Why a feed is not read: its register entry is missing or its hosts are not the entry's. */
export type FeedRegistration = 'registered' | 'unregistered' | 'hosts_differ' | 'not_government';

/** Whether a feed stands on its register entry: same hosts, each a government host. */
export function feedRegistration(
  feed: RegulatoryFeed,
  sources: readonly SourceEntry[],
): FeedRegistration {
  const entry = sources.find((source) => source.id === feed.id);
  if (entry === undefined || entry.forbidden || entry.link_only === true) return 'unregistered';
  const registered = [...sourceHosts(entry)].map((h) => h.toLowerCase()).sort();
  const own = [...feed.hosts].sort();
  if (registered.length !== own.length || registered.some((host, i) => host !== own[i])) {
    return 'hosts_differ';
  }
  return own.every(isGovernmentHost) ? 'registered' : 'not_government';
}

// --- grounding ---

const WP_JSON_FORMATS: ReadonlySet<FeedFormat> = new Set([
  'ca_governor_orders',
  'ar_governor_orders',
  'hi_governor_orders',
  'ut_governor_orders',
  'id_governor_orders',
  'ak_governor_orders',
]);

/** The text of a page as a reader sees it: the body's words for HTML, every node's for a feed. */
export function pageText(body: string, format: FeedFormat): string {
  if (format === 'rss') {
    const $ = load(body, { xml: true });
    return cleanSourceText($.root().text());
  }
  if (WP_JSON_FORMATS.has(format)) {
    try {
      const parsed: unknown = JSON.parse(body);
      if (Array.isArray(parsed)) {
        const parts: string[] = [];
        for (const item of parsed as readonly {
          readonly date?: unknown;
          readonly link?: unknown;
          readonly source_url?: unknown;
          readonly guid?: { readonly rendered?: unknown };
          readonly title?: { readonly rendered?: unknown };
          readonly excerpt?: { readonly rendered?: unknown };
          readonly content?: { readonly rendered?: unknown };
        }[]) {
          if (typeof item.date === 'string') parts.push(item.date);
          if (typeof item.link === 'string') parts.push(item.link);
          if (typeof item.source_url === 'string') parts.push(item.source_url);
          if (typeof item.guid?.rendered === 'string') parts.push(item.guid.rendered);
          if (typeof item.title?.rendered === 'string') {
            parts.push(
              cleanSourceText(load(`<div>${item.title.rendered}</div>`)('div').first().text()),
            );
          }
          if (typeof item.excerpt?.rendered === 'string') {
            const $e = load(`<div>${item.excerpt.rendered}</div>`);
            $e('script, style').remove();
            parts.push(cleanSourceText($e('div').first().text()));
          }
          if (typeof item.content?.rendered === 'string') {
            const $c = load(`<div>${item.content.rendered}</div>`);
            $c('script, style').remove();
            parts.push(cleanSourceText($c('div').first().text()));
            $c('a[href]').each((_, a) => {
              const href = $c(a).attr('href');
              if (href !== undefined) parts.push(href);
            });
          }
        }
        return cleanSourceText(parts.join(' '));
      }
    } catch {
      return '';
    }
    return '';
  }
  const $ = load(body);
  $('script, style, noscript, template').remove();
  const visible = cleanSourceText($('body').first().text());
  if (format === 'sc_governor_orders') {
    const pdfNames: string[] = [];
    $('body')
      .first()
      .find('a[href*=".pdf"]')
      .each((_, a) => {
        const href = $(a).attr('href') ?? '';
        try {
          pdfNames.push(decodeURIComponent(href));
        } catch {
          pdfNames.push(href);
        }
      });
    return cleanSourceText(`${visible} ${pdfNames.join(' ')}`);
  }
  return visible;
}

/** True when each value's tight key is in the page text's tight key (PIPE-grounding). */
export function groundedIn(pageKey: string, values: readonly string[]): boolean {
  return values.every((value) => {
    const key = tightKey(value);
    return key !== '' && pageKey.includes(key);
  });
}

// --- dates as written ---

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** `Oct 05, 2026`, `October 5, 2026` or `Sept. 5, 2026` as YYYY-MM-DD; null otherwise. */
export function parseMonthDate(text: string): string | null {
  const match = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/u.exec(text.trim());
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').slice(0, 3).toLowerCase()];
  if (month === undefined) return null;
  return isoDate(Number(match[3]), month, Number(match[2]));
}

/** An RSS `pubDate` (`Mon, 21 Dec 2026 10:00:00 -0800`): the day as written, in its own offset. */
export function parseRssDate(text: string): string | null {
  const match = /^(?:[A-Za-z]{3}, )?(\d{1,2}) ([A-Za-z]{3}) (\d{4})\b/u.exec(text.trim());
  if (match === null) return null;
  const month = MONTHS[(match[2] ?? '').toLowerCase()];
  if (month === undefined) return null;
  return isoDate(Number(match[3]), month, Number(match[1]));
}

/** `01/28/26` on a page of the year 2026's orders; null when the year is not the page's. */
export function parseShortDate(text: string, pageYear: number): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{2})$/u.exec(text.trim());
  if (match === null) return null;
  const year = 2000 + Number(match[3]);
  if (year !== pageYear) return null;
  return isoDate(year, Number(match[1]), Number(match[2]));
}

/** `1/20/2026` or `12/21/2026` as YYYY-MM-DD; null otherwise. */
export function parseUsSlashDate(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text.trim());
  if (match === null) return null;
  return isoDate(Number(match[3]), Number(match[1]), Number(match[2]));
}

/** `2026/01/16` (New Jersey archive format) as YYYY-MM-DD; null otherwise. */
export function parseIsoSlashDate(text: string): string | null {
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/u.exec(text.trim());
  if (match === null) return null;
  return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** `10.1.2026` (Alabama Governor newsroom format) as YYYY-MM-DD; null otherwise. */
export function parseDotDate(text: string): string | null {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/u.exec(text.trim());
  if (match === null) return null;
  return isoDate(Number(match[3]), Number(match[1]), Number(match[2]));
}

const NV_YEAR_ONES: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const NV_YEAR_TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
};

function parseWrittenYear(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (/^\d{4}$/u.test(cleaned)) return Number(cleaned);
  const words = cleaned.replace(/^two\s+thousand(?:\s+and)?\s*/u, '').split(/[\s-]+/u);
  let total = 0;
  for (const w of words) {
    if (w === '' || w === 'and') continue;
    const t = NV_YEAR_TENS[w];
    const o = NV_YEAR_ONES[w];
    if (t !== undefined) total += t;
    else if (o !== undefined) total += o;
    else return null;
  }
  return total >= 1 && total <= 39 ? 2000 + total : null;
}

// --- page parsers ---

/** One act as a page lists it, its links resolved and not yet verified. */
export type ListedAct = {
  /** The number as written (`No. 65.1` gives `65.1`, `KP-0565`); null where the family has none. */
  readonly number: string | null;
  /** The number as the page prints it (`No. 65.1`), for the identifier. */
  readonly identifier: string | null;
  readonly docket: string | null;
  readonly title: string;
  readonly actionText: string;
  /** The date as the page writes it, and as YYYY-MM-DD. */
  readonly dateText: string;
  readonly date: string;
  readonly url: string;
  readonly documentUrl: string | null;
};

/** What a page's parser gave: the acts, and the things it read and could not use, by counter. */
export type ParsedPage = {
  readonly acts: readonly ListedAct[];
  readonly skipped: Readonly<Record<string, number>>;
};

function counter(): {
  bump: (name: string, by?: number) => void;
  done: () => Record<string, number>;
} {
  const counts = new Map<string, number>();
  return {
    bump: (name, by = 1) => {
      if (by > 0) counts.set(name, (counts.get(name) ?? 0) + by);
    },
    done: () => {
      const out: Record<string, number> = {};
      for (const name of [...counts.keys()].sort()) out[name] = counts.get(name) ?? 0;
      return out;
    },
  };
}

// `No. 65.1: ...`; the list also writes `No 62: ...` without the period.
const NY_ORDER_HEADING = /^(No\.? ?(\d+(?:\.\d+)?[A-Za-z]?)): (.+)$/su;

/**
 * The governor of New York's executive orders list: one `article` card a order, its heading `No.
 * <n>: <title>` linking the order's page, the date the site gives it and the order's PDF.
 */
export function parseNyGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('article.node--type-executive-order').each((_, card) => {
    const link = $(card).find('.content-title a').first();
    const heading = cleanSourceText(link.text());
    const match = NY_ORDER_HEADING.exec(heading);
    const dateText = cleanSourceText(
      $(card).find('.content-dates .text-extra-bold').first().text(),
    );
    const date = parseMonthDate(dateText);
    if (match === null) {
      bump('order_heading_unread');
      return;
    }
    if (date === null) {
      bump('order_date_unread');
      return;
    }
    const pdf = $(card).find('.content-document a[href]').first().attr('href') ?? null;
    acts.push({
      number: match[2] ?? '',
      identifier: match[1] ?? '',
      docket: null,
      title: (match[3] ?? '').trim(),
      actionText: heading,
      dateText,
      date,
      url: absolute(link.attr('href') ?? '', pageUrl),
      documentUrl: pdf === null ? null : absolute(pdf, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

/** The Texas Attorney General's most recent opinions: number, date, summary and PDF. */
export function parseTxAgOpinions(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('.sidebar-ag-opinion-content').each((_, card) => {
    const link = $(card).find('.sidebar-ag-opinion-casenum h4 a').first();
    const number = cleanSourceText(link.text());
    const dateText = cleanSourceText($(card).find('.sidebar-ag-opinion-casedate').first().text());
    const summary = cleanSourceText($(card).find('.sidebar-ag-opinion-text').first().text());
    const date = parseMonthDate(dateText);
    if (!/^[A-Z]{1,3}-\d{4}$/u.test(number)) {
      bump('opinion_number_unread');
      return;
    }
    if (date === null) {
      bump('opinion_date_unread');
      return;
    }
    if (summary === '') {
      bump('opinion_untitled');
      return;
    }
    const pdf = $(card).find('a[href$=".pdf"]').first().attr('href') ?? null;
    acts.push({
      number,
      identifier: number,
      docket: null,
      title: summary,
      actionText: number,
      dateText,
      date,
      url: absolute(link.attr('href') ?? '', pageUrl),
      documentUrl: pdf === null ? null : absolute(pdf, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

/**
 * An RSS 2.0 feed of releases: each item's title, link and publication day. The description is
 * never read (a release's description carries contact lines). With `include`, an item whose title
 * does not match is counted `release_not_enforcement` and not listed.
 */
export function parseRssReleases(xml: string, pageUrl: string, include?: RegExp): ParsedPage {
  const $ = load(xml, { xml: true });
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('rss > channel > item').each((_, item) => {
    const title = cleanSourceText($(item).children('title').first().text());
    const link = $(item).children('link').first().text().trim();
    const dateText = cleanSourceText($(item).children('pubDate').first().text());
    const date = parseRssDate(dateText);
    if (title === '' || link === '') {
      bump('release_unread');
      return;
    }
    if (date === null) {
      bump('release_date_unread');
      return;
    }
    if (include !== undefined && !include.test(title)) {
      bump('release_not_enforcement');
      return;
    }
    acts.push({
      number: null,
      identifier: null,
      docket: null,
      title,
      actionText: title,
      // The day as written in the pubDate (`21 Dec 2026`), which the page text holds.
      dateText: dateText
        .replace(/^[A-Za-z]{3}, /u, '')
        .split(' ')
        .slice(0, 3)
        .join(' '),
      date,
      url: absolute(link, pageUrl),
      documentUrl: null,
    });
  });
  return { acts, skipped: done() };
}

const SD_DOCKET = /^([A-Z]{2}\d{2}-\d{3}) - (.+)$/su;
const SD_ORDER = /^(\d{2}\/\d{2}\/\d{2}) - (.+)$/su;

/**
 * One year's page of the South Dakota Public Utilities Commission's electric orders: each docket's
 * link (`EL25-003 - In the Matter of ...`) followed by the links to its orders' PDFs (`01/28/26 -
 * Order Granting ...`), in page order. An order link before any docket, or with no words, is
 * counted and not listed.
 */
export function parseSdPucOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  const pageYear = Number(/\/(\d{4})\/default\.aspx$/iu.exec(new URL(pageUrl).pathname)?.[1]);
  let docket: { id: string; title: string; url: string } | null = null;
  $('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href') ?? '';
    const words = cleanSourceText($(anchor).text());
    const docketMatch = SD_DOCKET.exec(words);
    if (docketMatch !== null && /\.aspx$/iu.test(href)) {
      docket = {
        id: docketMatch[1] ?? '',
        title: (docketMatch[2] ?? '').trim(),
        url: absolute(href, pageUrl),
      };
      return;
    }
    if (!/\.pdf$/iu.test(href)) return;
    const orderMatch = SD_ORDER.exec(words);
    if (orderMatch === null) {
      bump('order_link_unread');
      return;
    }
    const current: { id: string; title: string; url: string } | null = docket;
    if (current === null) {
      bump('order_without_docket');
      return;
    }
    const dateText = orderMatch[1] ?? '';
    const date = Number.isInteger(pageYear) ? parseShortDate(dateText, pageYear) : null;
    if (date === null) {
      bump('order_date_unread');
      return;
    }
    acts.push({
      number: null,
      identifier: current.id,
      docket: current.id,
      title: current.title,
      actionText: (orderMatch[2] ?? '').trim(),
      dateText,
      date,
      url: current.url,
      documentUrl: absolute(href, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

function absolute(raw: string, base: string): string {
  try {
    return new URL(raw.trim(), base).toString();
  } catch {
    return raw;
  }
}

const CA_ORDER_NUM_RE = /\b(N-\d+-\d{2})\b/gu;

/**
 * California Governor WordPress REST posts (`categories=27`): keeps posts announcing executive
 * orders (by title or unambiguous `N-<n>-<yy>` identifier), extracting post date, official post
 * URL, and first official `www.gov.ca.gov` PDF link.
 */
export function parseCaGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly {
    readonly id?: unknown;
    readonly date?: unknown;
    readonly link?: unknown;
    readonly title?: { readonly rendered?: unknown };
    readonly content?: { readonly rendered?: unknown };
  }[]) {
    const idNum = typeof item.id === 'number' ? item.id : Number(item.id);
    const rawDate = typeof item.date === 'string' ? item.date.slice(0, 10) : '';
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(rawDate);
    const date =
      dateMatch !== null
        ? isoDate(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]))
        : null;
    const titleHtml = typeof item.title?.rendered === 'string' ? item.title.rendered : '';
    const contentHtml = typeof item.content?.rendered === 'string' ? item.content.rendered : '';
    const title = cleanSourceText(load(`<div>${titleHtml}</div>`)('div').first().text());
    const link = typeof item.link === 'string' ? item.link.trim() : '';

    if (title === '' || link === '') {
      bump('order_heading_unread');
      continue;
    }
    if (date === null) {
      bump('order_date_unread');
      continue;
    }

    const $content = load(`<div>${contentHtml}</div>`);
    let pdfUrl: string | null = null;
    for (const a of $content('a[href]').toArray()) {
      const href = ($content(a).attr('href') ?? '').trim();
      if (/\.pdf(?:\?|$)/iu.test(href)) {
        pdfUrl = absolute(href, pageUrl);
        break;
      }
    }

    const titleNums = [...new Set([...title.matchAll(CA_ORDER_NUM_RE)].map((m) => m[1] ?? ''))];
    const pdfNums =
      pdfUrl !== null
        ? [...new Set([...pdfUrl.matchAll(CA_ORDER_NUM_RE)].map((m) => m[1] ?? ''))]
        : [];
    const eoCode =
      titleNums.length === 1
        ? (titleNums[0] ?? null)
        : pdfNums.length === 1
          ? (pdfNums[0] ?? null)
          : null;

    if (eoCode === null && !/\bexecutive\s+order\b/iu.test(title)) {
      bump('post_not_order');
      continue;
    }
    if (!Number.isSafeInteger(idNum) || idNum <= 0) {
      bump('order_heading_unread');
      continue;
    }

    acts.push({
      number: eoCode ?? `wp-${String(idNum)}`,
      identifier: eoCode,
      docket: null,
      title,
      actionText: title,
      dateText: rawDate,
      date,
      url: absolute(link, pageUrl),
      documentUrl: pdfUrl,
    });
  }
  return { acts, skipped: done() };
}

/**
 * Maine State Legislature Law & Legislative Digital Library master executive orders table
 * (`#eotable`): each row lists Governor, order number, `M/D/YYYY` date, and order title.
 */
export function parseMeGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('#eotable tr')
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length < 4) return;
      const noText = cleanSourceText(cells.eq(1).text());
      const dateText = cleanSourceText(cells.eq(2).text());
      const title = cleanSourceText(cells.eq(3).text());
      if (!/^\d+[A-Za-z]?$/u.test(noText) || title === '') {
        bump('order_heading_unread');
        return;
      }
      const date = parseUsSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      acts.push({
        number: `${date.slice(0, 4)}-${noText}`,
        identifier: noText,
        docket: null,
        title,
        actionText: title,
        dateText,
        date,
        url: pageUrl,
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

const AL_ORDER_HEADING =
  /^(Executive\s+Order\s+(?:No\.?\s*)?(\d+[A-Za-z]?))(?:\s*[-–—:]\s*(.+))?$/iu;

/**
 * Governor of Alabama executive orders newsroom archive: each `<article>` carries `<time>` in
 * `M.D.YYYY` format, `<h2 class="story-title">` linking the order page, and `<p class="excerpt">`.
 */
export function parseAlGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('article')
    .each((_, card) => {
      const link = $(card).find('h2.story-title a[href], .story-title a[href]').first();
      const heading = cleanSourceText(link.text());
      const match = AL_ORDER_HEADING.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText($(card).find('time').first().text());
      const date = parseDotDate(dateText) ?? parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const excerpts = $(card)
        .find('p.excerpt')
        .toArray()
        .map((p) => cleanSourceText($(p).text()))
        .filter((t) => t !== '' && !/^link$/iu.test(t));
      const title = (match[3] ?? '').trim() || excerpts[0] || heading;
      acts.push({
        number: match[2] ?? '',
        identifier: match[1] ?? heading,
        docket: null,
        title,
        actionText: heading,
        dateText,
        date,
        url: absolute(link.attr('href') ?? '', pageUrl),
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

const NV_ORDER_TITLE_RE = /\b(EXECUTIVE\s+ORDER\s+(\d{4}-\d+[A-Za-z]?))\b/iu;
const NV_WITNESS_DATE_RE =
  /this\s+(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([A-Za-z]{3,9}),?\s+in\s+the\s+year\s+([A-Za-z0-9 -]+?)(?:\.|,|\s+Scroll|$)/iu;

/**
 * Governor of Nevada individual executive order page: extracts order number (`2026-005`), title,
 * and signing date from the order's attestation clause (`this 17th day of September, in the year
 * two thousand twenty-six`).
 */
export function parseNvGovernorOrderPage(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const root = $('main').length > 0 ? $('main').first() : $('body').first();
  const clone = load(`<div>${root.html() ?? ''}</div>`);
  clone('script, style').remove();
  const text = cleanSourceText(clone('div').first().text());

  const numMatch = NV_ORDER_TITLE_RE.exec(text);
  if (numMatch === null) {
    bump('order_heading_unread');
    return { acts: [], skipped: done() };
  }
  const dateMatch = NV_WITNESS_DATE_RE.exec(text);
  let date: string | null = null;
  let dateText = '';
  if (dateMatch !== null) {
    const month = MONTHS[(dateMatch[2] ?? '').slice(0, 3).toLowerCase()];
    const year = parseWrittenYear(dateMatch[3] ?? '');
    if (month !== undefined && year !== null) {
      date = isoDate(year, month, Number(dateMatch[1]));
      dateText = cleanSourceText(dateMatch[0].replace(/(?:\.|,|\s+Scroll)$/iu, '').trim());
    }
  }
  if (date === null || dateText === '') {
    bump('order_date_unread');
    return { acts: [], skipped: done() };
  }

  const h1 = cleanSourceText(root.find('h1').first().text());
  const titleCandidate =
    cleanSourceText(root.find('h2, h3').first().text()) || h1 || numMatch[1] || '';
  const title = titleCandidate !== '' ? titleCandidate : (numMatch[1] ?? '');

  return {
    acts: [
      {
        number: numMatch[2] ?? '',
        identifier: numMatch[1] ?? '',
        docket: null,
        title,
        actionText: numMatch[1] ?? title,
        dateText,
        date,
        url: pageUrl,
        documentUrl: null,
      },
    ],
    skipped: done(),
  };
}

const SC_ORDER_LINK_RE = /^(\d{4}-\d+[A-Za-z]?)\s+Official\s*\(PDF\)$/iu;
const SC_PDF_DATE_RE = /(20\d{2}-\d{2}-\d{2})\s+(?:e?FILED|FINAL)/iu;

/**
 * Governor of South Carolina executive orders list: each paragraph lists `<year>-<num> Official
 * (PDF)`, optional Text Alternative link, and `- <title>`, with the filed date (`YYYY-MM-DD`) in
 * the official `governor.sc.gov` PDF filename.
 */
export function parseScGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  const root = $('.mainContent').length > 0 ? $('.mainContent').first() : $('body').first();

  root.find('p').each((_, p) => {
    const link = $(p).find('a[href*=".pdf"]').first();
    if (link.length === 0) return;
    const linkText = cleanSourceText(link.text());
    const linkMatch = SC_ORDER_LINK_RE.exec(linkText);
    if (linkMatch === null) return;

    const href = (link.attr('href') ?? '').trim();
    const resolved = absolute(href, pageUrl);
    let decoded = resolved;
    try {
      decoded = decodeURIComponent(resolved);
    } catch {
      decoded = resolved;
    }
    const dateMatch = SC_PDF_DATE_RE.exec(decoded);
    const dateText = dateMatch?.[1] ?? '';
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateText);
    const date = dm !== null ? isoDate(Number(dm[1]), Number(dm[2]), Number(dm[3])) : null;
    if (date === null) {
      bump('order_date_unread');
      return;
    }

    const fullP = cleanSourceText($(p).text());
    const dashIdx = fullP.indexOf(' - ');
    const title = dashIdx >= 0 ? fullP.slice(dashIdx + 3).trim() : linkText;
    if (title === '') {
      bump('order_heading_unread');
      return;
    }
    const num = linkMatch[1] ?? '';
    acts.push({
      number: num,
      identifier: num,
      docket: null,
      title,
      actionText: title,
      dateText,
      date,
      url: resolved,
      documentUrl: resolved,
    });
  });
  return { acts, skipped: done() };
}

const FL_ORDER_HEADING_RE = /^#?((?:20)?\d{2}-\d+[A-Za-z]?)\s+(.+)$/su;

/**
 * Executive Office of the Governor of Florida executive orders table: each Drupal view row carries
 * an official PDF link (`#2026-268 ...`) and `<time class="datetime">MM/DD/YYYY</time>`.
 */
export function parseFlGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('table tbody tr')
    .each((_, tr) => {
      const link = $(tr).find('a.document[href], td.views-field-field-file-upload a[href]').first();
      if (link.length === 0) return;
      const heading = cleanSourceText(link.text());
      const match = FL_ORDER_HEADING_RE.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText(
        $(tr).find('td.views-field-field-date time, time.datetime').first().text(),
      );
      const date = parseUsSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const rawNum = match[1] ?? '';
      const resolved = absolute(link.attr('href') ?? '', pageUrl);
      acts.push({
        number: rawNum,
        identifier: rawNum,
        docket: null,
        title: (match[2] ?? '').trim(),
        actionText: heading,
        dateText,
        date,
        url: resolved,
        documentUrl: resolved,
      });
    });
  return { acts, skipped: done() };
}

/**
 * Washington Governor executive orders table: columns Number (`26-09`), Issued Date (`MM/DD/YYYY`),
 * Title (linking the official PDF), Status, and Governor.
 */
export function parseWaGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('table tbody tr, table tr')
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length < 3) return;
      const number = cleanSourceText(cells.eq(0).text());
      const dateText = cleanSourceText(cells.eq(1).text());
      const titleCell = cells.eq(2);
      const link = titleCell.find('a[href]').first();
      const title = cleanSourceText(link.length > 0 ? link.text() : titleCell.text());
      if (!/^\d{2,4}-\d+[A-Za-z]?$/u.test(number) || title === '') {
        bump('order_heading_unread');
        return;
      }
      const date = parseUsSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const href = link.attr('href');
      const resolved = href !== undefined && href.trim() !== '' ? absolute(href, pageUrl) : pageUrl;
      acts.push({
        number,
        identifier: number,
        docket: null,
        title,
        actionText: title,
        dateText,
        date,
        url: resolved,
        documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
      });
    });
  return { acts, skipped: done() };
}

const VA_ORDER_LINK_RE = /^(EO-\d+[A-Za-z]?)\s+(.+)$/su;

/**
 * Governor of Virginia executive actions page: each order entry links an official `/eo/*.pdf`
 * (`EO-27 <title>`) followed by `~ <em>Month D, YYYY</em>`.
 */
export function parseVaGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('a[href*="/eo/"]')
    .each((_, a) => {
      const heading = cleanSourceText($(a).text());
      const match = VA_ORDER_LINK_RE.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const container = $(a).closest('li, p, div');
      const emDate = cleanSourceText(container.find('em').first().text());
      const containerDateMatch =
        emDate !== ''
          ? emDate
          : (/\b([A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4})\b/u.exec(
              cleanSourceText(container.text()),
            )?.[1] ?? '');
      const date = parseMonthDate(containerDateMatch);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const resolved = absolute($(a).attr('href') ?? '', pageUrl);
      const code = match[1] ?? '';
      acts.push({
        number: code,
        identifier: code,
        docket: null,
        title: (match[2] ?? '').trim(),
        actionText: heading,
        dateText: containerDateMatch,
        date,
        url: resolved,
        documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
      });
    });
  return { acts, skipped: done() };
}

const IL_ORDER_HEADING_RE = /\b(Executive\s+Order\s+(\d{4}-\d+[A-Za-z]?))\b/iu;
const IL_DATE_RE = /\b([A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4})\b/u;

/**
 * Governor of Illinois individual executive order HTML page: extracts `Executive Order YYYY-NN`,
 * title, and signing date (`Month DD, YYYY`), plus optional official PDF link.
 */
export function parseIlGovernorOrderPage(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const root = $('main').length > 0 ? $('main').first() : $('body').first();
  const clone = load(`<div>${root.html() ?? ''}</div>`);
  clone('script, style, noscript, template').remove();
  const text = cleanSourceText(clone('div').first().text());

  const numMatch = IL_ORDER_HEADING_RE.exec(text);
  if (numMatch === null) {
    bump('order_heading_unread');
    return { acts: [], skipped: done() };
  }
  const dateMatch = IL_DATE_RE.exec(text);
  const dateText = dateMatch?.[1] !== undefined ? cleanSourceText(dateMatch[1]) : '';
  const date = parseMonthDate(dateText);
  if (date === null) {
    bump('order_date_unread');
    return { acts: [], skipped: done() };
  }

  // Extract title from h2/h3 or the text segment between the order heading and signing date.
  const h2 = cleanSourceText(root.find('h2, h3').first().text());
  let title = h2 !== '' && !IL_ORDER_HEADING_RE.test(h2) ? h2 : '';
  if (title === '' && dateMatch !== null) {
    const between = cleanSourceText(
      text.slice(numMatch.index + numMatch[0].length, dateMatch.index),
    );
    if (between !== '' && between.length <= 400) title = between;
  }
  if (title === '') title = numMatch[1] ?? '';

  let pdfUrl: string | null = null;
  const pdfHref = root.find('a[href$=".pdf"]').first().attr('href');
  if (pdfHref !== undefined && pdfHref.trim() !== '') {
    pdfUrl = absolute(pdfHref, pageUrl);
  }

  return {
    acts: [
      {
        number: numMatch[2] ?? '',
        identifier: numMatch[1] ?? '',
        docket: null,
        title,
        actionText: numMatch[1] ?? title,
        dateText,
        date,
        url: pageUrl,
        documentUrl: pdfUrl,
      },
    ],
    skipped: done(),
  };
}

const WI_ORDER_TITLE_RE = /Executive\s+Order\s*#?(\d+[A-Za-z]?)(?:\s*[:–—-]\s*(.+))?$/iu;

/**
 * Governor of Wisconsin executive orders SharePoint table: extracts each order's number (`#309`),
 * title, official PDF URL, and `M/D/YYYY` signing date.
 */
export function parseWiGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  const seen = new Set<string>();

  $('body')
    .first()
    .find('table tr')
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length < 4) return;
      const cellTexts = cells.toArray().map((td) => cleanSourceText($(td).text()));
      const titleIdx = cellTexts.findIndex((t) => WI_ORDER_TITLE_RE.test(t));
      if (titleIdx < 0) return;

      const rawTitle = cellTexts[titleIdx] ?? '';
      const match = WI_ORDER_TITLE_RE.exec(rawTitle);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }

      // Locate official URL cell and M/D/YYYY date cell near the title cell.
      const urlCandidate =
        cellTexts.find((t) => /^https?:\/\/|^\/Documents\/|^\/Pages\//iu.test(t)) ??
        $(tr).find('a[href*=".pdf"]').first().attr('href') ??
        '';
      const dateText = cellTexts.find((t) => parseUsSlashDate(t) !== null) ?? '';
      const date = parseUsSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }

      const num = match[1] ?? '';
      const dedupeKey = `${num}|${date}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      const resolved = urlCandidate !== '' ? absolute(urlCandidate, pageUrl) : pageUrl;
      acts.push({
        number: num,
        identifier: `#${num}`,
        docket: null,
        title: (match[2] ?? '').trim() || rawTitle,
        actionText: rawTitle,
        dateText,
        date,
        url: resolved,
        documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
      });
    });
  return { acts, skipped: done() };
}

const NC_ORDER_HEADING_RE = /^(Executive\s+Order\s+(?:No\.?\s*)?(\d+[A-Za-z]?))\s*[:–—-]\s*(.+)$/su;

/**
 * Governor of North Carolina executive orders table (`?page=N`): each row links
 * `Executive Order <n>: <title>` and carries a `Month D, YYYY` date column.
 */
export function parseNcGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('table tbody tr, table tr')
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length < 2) return;
      const link = cells.eq(0).find('a[href]').first();
      if (link.length === 0) return;
      const heading = cleanSourceText(link.text());
      const match = NC_ORDER_HEADING_RE.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText(cells.eq(1).text());
      const date = parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      acts.push({
        number: match[2] ?? '',
        identifier: match[1] ?? '',
        docket: null,
        title: (match[3] ?? '').trim(),
        actionText: heading,
        dateText,
        date,
        url: absolute(link.attr('href') ?? '', pageUrl),
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

const DE_ORDER_HEADING_RE = /^(Executive\s+Order\s*#?(\d+[A-Za-z]?))$/iu;

/**
 * Governor of Delaware executive orders listing: each order card links `Executive Order #<n>` to
 * its detail page, prints its title in `.my-1`, its signing date in `<span>Month D, YYYY</span>`,
 * and an optional official PDF link.
 */
export function parseDeGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  const seen = new Set<string>();

  $('body')
    .first()
    .find('a[href*="/executive-orders/executive-order-"]')
    .each((_, a) => {
      const heading = cleanSourceText($(a).text());
      const match = DE_ORDER_HEADING_RE.exec(heading);
      if (match === null) return;

      const resolved = absolute($(a).attr('href') ?? '', pageUrl);
      if (seen.has(resolved)) return;
      seen.add(resolved);

      const card = $(a).parent();
      const title = cleanSourceText(card.find('.my-1').first().text());
      if (title === '') {
        bump('order_heading_unread');
        return;
      }
      let dateText = '';
      let date: string | null = null;
      for (const span of card.find('span').toArray()) {
        const candidate = cleanSourceText($(span).text());
        const parsed = parseMonthDate(candidate);
        if (parsed !== null) {
          dateText = candidate;
          date = parsed;
          break;
        }
      }
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const pdfHref = card.find('a[href$=".pdf"]').first().attr('href') ?? null;
      acts.push({
        number: match[2] ?? '',
        identifier: match[1] ?? heading,
        docket: null,
        title,
        actionText: heading,
        dateText,
        date,
        url: resolved,
        documentUrl: pdfHref === null ? null : absolute(pdfHref, pageUrl),
      });
    });
  return { acts, skipped: done() };
}

type WpJsonPost = {
  readonly id?: unknown;
  readonly date?: unknown;
  readonly link?: unknown;
  readonly source_url?: unknown;
  readonly guid?: { readonly rendered?: unknown };
  readonly title?: { readonly rendered?: unknown };
  readonly excerpt?: { readonly rendered?: unknown };
  readonly content?: { readonly rendered?: unknown };
};

function parseWpIsoDate(raw: unknown): { readonly dateText: string; readonly date: string } | null {
  const rawDate = typeof raw === 'string' ? raw.slice(0, 10) : '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(rawDate);
  if (match === null) return null;
  const parsed = isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  return parsed === null ? null : { dateText: rawDate, date: parsed };
}

function wpRenderedText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const $ = load(`<div>${raw}</div>`);
  $('script, style').remove();
  return cleanSourceText($('div').first().text());
}

function wpFirstPdf(contentHtml: string, pageUrl: string): string | null {
  if (contentHtml === '') return null;
  const $c = load(`<div>${contentHtml}</div>`);
  for (const a of $c('a[href]').toArray()) {
    const href = ($c(a).attr('href') ?? '').trim();
    if (/\.pdf(?:\?|$)/iu.test(href)) {
      return absolute(href, pageUrl);
    }
  }
  return null;
}

const AR_ORDER_CODE_RE = /\b((?:EO|DR)\s*\d{2}-\d+[A-Za-z]?)\b/u;
const HALF_STAFF_TITLE_RE = /\bflags?\s+to\s+half[- ]?staff\b/iu;

/**
 * Arkansas Governor WordPress `executive_orders` custom post type: extracts `EO`/`DR` order code
 * from content or title, publication date, title, official post URL, and optional PDF link.
 */
export function parseArGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly WpJsonPost[]) {
    const idNum = typeof item.id === 'number' ? item.id : Number(item.id);
    const title = wpRenderedText(item.title?.rendered);
    const link = typeof item.link === 'string' ? item.link.trim() : '';
    if (title === '' || link === '' || !Number.isSafeInteger(idNum) || idNum <= 0) {
      bump('order_heading_unread');
      continue;
    }
    const d = parseWpIsoDate(item.date);
    if (d === null) {
      bump('order_date_unread');
      continue;
    }
    const contentHtml = typeof item.content?.rendered === 'string' ? item.content.rendered : '';
    const contentText = wpRenderedText(contentHtml);
    const codeMatch = AR_ORDER_CODE_RE.exec(title) ?? AR_ORDER_CODE_RE.exec(contentText);
    if (codeMatch === null && HALF_STAFF_TITLE_RE.test(title)) {
      bump('post_not_order');
      continue;
    }
    const rawCode = codeMatch?.[1] ?? null;
    const number =
      rawCode !== null ? rawCode.replace(/\s+/gu, '-').toUpperCase() : `wp-${String(idNum)}`;
    acts.push({
      number,
      identifier: rawCode,
      docket: null,
      title,
      actionText: title,
      dateText: d.dateText,
      date: d.date,
      url: absolute(link, pageUrl),
      documentUrl: wpFirstPdf(contentHtml, pageUrl),
    });
  }
  return { acts, skipped: done() };
}

const HI_ORDER_CODE_RE = /\b((?:Executive\s+Order(?:\s+No\.?)?|EO)\s*(\d{2,4}-\d+[A-Za-z]?))\b/iu;

/**
 * Hawaii Governor WordPress REST posts (`categories=13` Executive Orders): extracts order number,
 * title, date, and official `governor.hawaii.gov` link (falling back to `guid.rendered` if a
 * redirect plugin overwrote `link` with an off-host URL).
 */
export function parseHiGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly WpJsonPost[]) {
    const idNum = typeof item.id === 'number' ? item.id : Number(item.id);
    const title = wpRenderedText(item.title?.rendered);
    const rawLink = typeof item.link === 'string' ? item.link.trim() : '';
    const guid = typeof item.guid?.rendered === 'string' ? item.guid.rendered.trim() : '';
    const onHostLink = officialUrl(rawLink, pageUrl, ['governor.hawaii.gov']);
    const url = onHostLink ?? (guid !== '' ? absolute(guid, pageUrl) : absolute(rawLink, pageUrl));
    if (title === '' || url === '' || !Number.isSafeInteger(idNum) || idNum <= 0) {
      bump('order_heading_unread');
      continue;
    }
    const d = parseWpIsoDate(item.date);
    if (d === null) {
      bump('order_date_unread');
      continue;
    }
    const contentHtml = typeof item.content?.rendered === 'string' ? item.content.rendered : '';
    const titleMatch = HI_ORDER_CODE_RE.exec(title);
    const urlMatch = HI_ORDER_CODE_RE.exec(url);
    const number = titleMatch?.[2] ?? urlMatch?.[2] ?? `wp-${String(idNum)}`;
    const identifier = titleMatch?.[1] ?? null;
    const pdfFromContent = wpFirstPdf(contentHtml, pageUrl);
    const documentUrl = /\.pdf(?:\?|$)/iu.test(url) ? url : pdfFromContent;
    acts.push({
      number,
      identifier,
      docket: null,
      title,
      actionText: title,
      dateText: d.dateText,
      date: d.date,
      url,
      documentUrl,
    });
  }
  return { acts, skipped: done() };
}

const UT_ORDER_CODE_RE = /\bExecutive\s+Order\s+(?:No\.?\s*)?(\d{4}-\d+[A-Za-z]?)\b/iu;
const UT_PDF_CODE_RE = /EXECUTIVE[-_]ORDER[-_](\d{4}-\d+[A-Za-z]?)/iu;

/**
 * Utah Governor WordPress REST posts (`search=Executive+Order`): keeps posts that carry an
 * `Executive Order YYYY-NN` code or explicitly announce an executive order in their title.
 */
export function parseUtGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly WpJsonPost[]) {
    const idNum = typeof item.id === 'number' ? item.id : Number(item.id);
    const title = wpRenderedText(item.title?.rendered);
    const link = typeof item.link === 'string' ? item.link.trim() : '';
    if (title === '' || link === '' || !Number.isSafeInteger(idNum) || idNum <= 0) {
      bump('order_heading_unread');
      continue;
    }
    const d = parseWpIsoDate(item.date);
    if (d === null) {
      bump('order_date_unread');
      continue;
    }
    const contentHtml = typeof item.content?.rendered === 'string' ? item.content.rendered : '';
    const contentText = wpRenderedText(contentHtml);
    const pdfUrl = wpFirstPdf(contentHtml, pageUrl);
    const code =
      UT_ORDER_CODE_RE.exec(title)?.[1] ??
      UT_ORDER_CODE_RE.exec(contentText)?.[1] ??
      (pdfUrl !== null ? (UT_PDF_CODE_RE.exec(pdfUrl)?.[1] ?? null) : null);

    if (code === null && !/\bexecutive\s+order\b/iu.test(title)) {
      bump('post_not_order');
      continue;
    }
    acts.push({
      number: code ?? `wp-${String(idNum)}`,
      identifier: code,
      docket: null,
      title,
      actionText: title,
      dateText: d.dateText,
      date: d.date,
      url: absolute(link, pageUrl),
      documentUrl: pdfUrl,
    });
  }
  return { acts, skipped: done() };
}

const AZ_ORDER_CAT_RE = /^Executive\s+Order\s*:?\s*(\d{4}-\d+[A-Za-z]?)$/iu;

/**
 * Arizona Governor executive orders listing (`azgovernor.gov/executive-orders`): each `.item-box-desc`
 * card holds `<h4 class="wrap"><a href>` (title), `<h3 class="category">` (`Executive Order: YYYY-NN`),
 * and `<div class="date">` (`Month D, YYYY`).
 */
export function parseAzGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('.item-box-desc')
    .each((_, card) => {
      const link = $(card).find('h4 a[href]').first();
      const title = cleanSourceText(link.text());
      const category = cleanSourceText($(card).find('h3.category').first().text());
      const catMatch = AZ_ORDER_CAT_RE.exec(category);
      if (catMatch === null || title === '') {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText($(card).find('.date').first().text());
      const date = parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      acts.push({
        number: catMatch[1] ?? '',
        identifier: category,
        docket: null,
        title,
        actionText: category,
        dateText,
        date,
        url: absolute(link.attr('href') ?? '', pageUrl),
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

const MD_PREFIX_CODE_RE = /^(?:EO|Executive\s+Order)\s*#?\s*(01\.01\.\d{4}\.\d+[A-Za-z]?)\b/iu;
const MD_PAREN_CODE_RE = /\(\s*EO#?\s*(01\.01\.\d{4}\.\d+[A-Za-z]?)\s*\)/iu;
const MD_ANY_CODE_RE = /\b(01\.01\.\d{4}\.\d+[A-Za-z]?)\b/gu;

/**
 * Maryland Governor executive orders listing (`governor.maryland.gov/official-actions/executive-orders`):
 * each `article.maryland-listing-item__container` links `/media/<id>` with document title carrying
 * the `01.01.YYYY.NN` code and `.maryland-listing-item__date` (`Month D, YYYY`).
 */
export function parseMdGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('article.maryland-listing-item__container')
    .each((_, card) => {
      const link = $(card).find('a.maryland-listing-item__title[href]').first();
      const rawTitle = cleanSourceText(
        $(card).find('.maryland-link__document-title').first().text() || link.text(),
      );
      if (link.length === 0 || rawTitle === '') {
        bump('order_heading_unread');
        return;
      }
      const prefix = MD_PREFIX_CODE_RE.exec(rawTitle);
      const paren = MD_PAREN_CODE_RE.exec(rawTitle);
      const allCodes = [...rawTitle.matchAll(MD_ANY_CODE_RE)].map((m) => m[1] ?? '');
      const code = prefix?.[1] ?? paren?.[1] ?? allCodes.at(-1) ?? null;
      if (code === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText($(card).find('.maryland-listing-item__date').first().text());
      const date = parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const resolved = absolute(link.attr('href') ?? '', pageUrl);
      acts.push({
        number: code,
        identifier: code,
        docket: null,
        title: rawTitle,
        actionText: rawTitle,
        dateText,
        date,
        url: resolved,
        documentUrl: resolved,
      });
    });
  return { acts, skipped: done() };
}

const MO_ORDER_LINK_RE = /^(Executive\s+Order\s+(\d{2,4}-\d+[A-Za-z]?))$/iu;

/**
 * Missouri Governor executive orders view (`governor.mo.gov/actions/executive-orders`): each
 * `.views-row` carries `<time>MM/DD/YYYY</time>`, a link to `www.sos.mo.gov` (`Executive Order
 * 26-25`), and the order description after an em-dash.
 */
export function parseMoGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('.views-row')
    .each((_, row) => {
      const container = $(row)
        .find('.views-field-field-execord-description .field-content')
        .first();
      if (container.length === 0) return;
      const link = container.find('a[href]').first();
      const linkText = cleanSourceText(link.text());
      const linkMatch = MO_ORDER_LINK_RE.exec(linkText);
      if (linkMatch === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText(container.find('time').first().text());
      const date = parseUsSlashDate(dateText) ?? parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const fullText = cleanSourceText(container.text());
      const linkIdx = fullText.indexOf(linkText);
      const tail =
        linkIdx >= 0
          ? fullText
              .slice(linkIdx + linkText.length)
              .replace(/^[\s\-–—:]+/u, '')
              .trim()
          : '';
      const title = tail !== '' ? tail : linkText;
      acts.push({
        number: linkMatch[2] ?? '',
        identifier: linkMatch[1] ?? linkText,
        docket: null,
        title,
        actionText: linkMatch[1] ?? linkText,
        dateText,
        date,
        url: absolute(link.attr('href') ?? '', pageUrl),
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

const ID_ORDER_CODE_RE = /\beo[-_\s]*(20\d{2}-\d+[A-Za-z]?)\b/iu;

/**
 * Idaho Governor WordPress media endpoint (`gov.idaho.gov/wp-json/wp/v2/media?search=eo-`): each
 * uploaded executive order PDF carries its upload date (`YYYY-MM-DD`), order number (`2026-08`),
 * and official PDF `source_url`.
 */
export function parseIdGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly WpJsonPost[]) {
    const title = wpRenderedText(item.title?.rendered);
    const sourceUrl = typeof item.source_url === 'string' ? item.source_url.trim() : '';
    if (title === '' || sourceUrl === '') {
      bump('order_heading_unread');
      continue;
    }
    const codeMatch = ID_ORDER_CODE_RE.exec(title) ?? ID_ORDER_CODE_RE.exec(sourceUrl);
    if (codeMatch === null) {
      bump('post_not_order');
      continue;
    }
    const d = parseWpIsoDate(item.date);
    if (d === null) {
      bump('order_date_unread');
      continue;
    }
    const code = codeMatch[1] ?? '';
    const resolved = absolute(sourceUrl, pageUrl);
    acts.push({
      number: code,
      identifier: code,
      docket: null,
      title,
      actionText: title,
      dateText: d.dateText,
      date: d.date,
      url: resolved,
      documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
    });
  }
  return { acts, skipped: done() };
}

const WV_ORDER_LINK_RE = /^(Executive\s+Order\s+(\d+-\d+[A-Za-z]?))\s*:?$/iu;
const WV_PAREN_DATE_RE = /\((\d{1,2}\/\d{1,2}\/\d{4})\)\s*$/u;

/**
 * West Virginia Governor executive orders page (`governor.wv.gov/executive-orders`): each
 * paragraph links `Executive Order N-YY` to `apps.sos.wv.gov` followed by the order description
 * and `(M/D/YYYY)` signing date.
 */
export function parseWvGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('p')
    .each((_, p) => {
      const link = $(p).find('a[href]').first();
      if (link.length === 0) return;
      const linkText = cleanSourceText(link.text());
      const linkMatch = WV_ORDER_LINK_RE.exec(linkText);
      if (linkMatch === null) return;

      const fullText = cleanSourceText($(p).text());
      const dateMatch = WV_PAREN_DATE_RE.exec(fullText);
      const dateText = dateMatch?.[1] ?? '';
      const date = parseUsSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const linkIdx = fullText.indexOf(linkText);
      const afterLink =
        linkIdx >= 0
          ? fullText
              .slice(linkIdx + linkText.length, dateMatch?.index ?? fullText.length)
              .replace(/^[\s:–—-]+/u, '')
              .trim()
          : '';
      const title = afterLink !== '' ? afterLink : (linkMatch[1] ?? linkText);
      const resolved = absolute(link.attr('href') ?? '', pageUrl);
      acts.push({
        number: linkMatch[2] ?? '',
        identifier: linkMatch[1] ?? linkText,
        docket: null,
        title,
        actionText: linkMatch[1] ?? linkText,
        dateText,
        date,
        url: resolved,
        documentUrl: resolved,
      });
    });
  return { acts, skipped: done() };
}

const AK_ORDER_TITLE_RE =
  /^(Administrative\s+Order\s+(?:No\.?\s*)?(\d+[A-Za-z]?))(?:\s*[:–—-]\s*(.+))?$/iu;

/**
 * Alaska Governor WordPress `admin-orders` custom post type (`gov.alaska.gov/wp-json/wp/v2/admin-orders`):
 * each entry carries `Administrative Order No. <n>`, signing date, and official order page URL.
 */
export function parseAkGovernorOrders(jsonText: string, pageUrl: string): ParsedPage {
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }
  if (!Array.isArray(parsed)) {
    bump('page_json_invalid');
    return { acts, skipped: done() };
  }

  for (const item of parsed as readonly WpJsonPost[]) {
    const heading = wpRenderedText(item.title?.rendered);
    const link = typeof item.link === 'string' ? item.link.trim() : '';
    const match = AK_ORDER_TITLE_RE.exec(heading);
    if (match === null || link === '') {
      bump('order_heading_unread');
      continue;
    }
    const d = parseWpIsoDate(item.date);
    if (d === null) {
      bump('order_date_unread');
      continue;
    }
    const title = (match[3] ?? '').trim() || heading;
    acts.push({
      number: match[2] ?? '',
      identifier: match[1] ?? heading,
      docket: null,
      title,
      actionText: heading,
      dateText: d.dateText,
      date: d.date,
      url: absolute(link, pageUrl),
      documentUrl: null,
    });
  }
  return { acts, skipped: done() };
}

const VT_ORDER_HEADING_RE =
  /^(Executive\s+Order\s+(?:No\.?\s*)?(\d{2}-\d{2}[A-Za-z]?))(?:\s*[:–—-]\s*(.+))?$/iu;

/**
 * Vermont Governor executive orders listing (`governor.vermont.gov/document-types/executive-orders`):
 * each Drupal view `<article>` links `EXECUTIVE ORDER NO. 06-26` and gives a `Month D, YYYY` date.
 */
export function parseVtGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('article')
    .each((_, article) => {
      const link = $(article).find('h2 a[href]').first();
      if (link.length === 0) return;
      const heading = cleanSourceText(link.text());
      const match = VT_ORDER_HEADING_RE.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText($(article).find('.field--name-field-date').first().text());
      const date = parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      acts.push({
        number: match[2] ?? '',
        identifier: match[1] ?? heading,
        docket: null,
        title: (match[3] ?? '').trim() || heading,
        actionText: heading,
        dateText,
        date,
        url: absolute(link.attr('href') ?? '', pageUrl),
        documentUrl: null,
      });
    });
  return { acts, skipped: done() };
}

/**
 * New Jersey Governor executive order archive tables (`www.nj.gov/infobank/eo/.../eo_archive.shtml`):
 * `#eo` table rows carry order number (linking the official PDF), description, and `MM/DD/YYYY` or
 * `YYYY/MM/DD` date issued. Numbers are year-prefixed (`YYYY-N`) to prevent collisions across
 * administrations.
 */
export function parseNjGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('table#eo tbody tr, table#eo tr')
    .each((_, tr) => {
      const cells = $(tr).children('td');
      if (cells.length < 3) return;
      const numCell = cells.eq(0);
      const link = numCell.find('a[href]').first();
      const noText = cleanSourceText(link.length > 0 ? link.text() : numCell.text());
      const title = cleanSourceText(cells.eq(1).text());
      const dateText = cleanSourceText(cells.eq(2).text());
      if (!/^\d+[A-Za-z]?$/u.test(noText) || title === '') {
        bump('order_heading_unread');
        return;
      }
      const date = parseUsSlashDate(dateText) ?? parseIsoSlashDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const href = link.attr('href');
      const resolved = href !== undefined && href.trim() !== '' ? absolute(href, pageUrl) : pageUrl;
      acts.push({
        number: `${date.slice(0, 4)}-${noText}`,
        identifier: noText,
        docket: null,
        title,
        actionText: title,
        dateText,
        date,
        url: resolved,
        documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
      });
    });
  return { acts, skipped: done() };
}

const CT_ORDER_HEADING_RE =
  /^(Executive\s+Order\s+(?:No\.?\s*)?(\d+(?:-\d+)?[A-Za-z]?))(?:\s*[:–—-]\s*(.+))?$/iu;

/**
 * Connecticut Governor executive orders listing (`portal.ct.gov/governor/governors-actions/executive-orders`):
 * each `.new-cg-c-press-rel__item` article carries an `M/D/YYYY` date, official PDF link
 * (`Executive Order No. 26-3`), and description.
 */
export function parseCtGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('body')
    .first()
    .find('article.new-cg-c-press-rel__item')
    .each((_, card) => {
      const link = $(card).find('.new-cg-c-press-rel__title a[href]').first();
      if (link.length === 0) return;
      const heading = cleanSourceText(link.text());
      const match = CT_ORDER_HEADING_RE.exec(heading);
      if (match === null) {
        bump('order_heading_unread');
        return;
      }
      const dateText = cleanSourceText($(card).find('.new-cg-c-press-rel__date').first().text());
      const date = parseUsSlashDate(dateText) ?? parseMonthDate(dateText);
      if (date === null) {
        bump('order_date_unread');
        return;
      }
      const desc = cleanSourceText($(card).find('.new-cg-c-press-rel__desc').first().text());
      const title = desc || (match[3] ?? '').trim() || heading;
      const resolved = absolute(link.attr('href') ?? '', pageUrl);
      acts.push({
        number: match[2] ?? '',
        identifier: match[1] ?? heading,
        docket: null,
        title,
        actionText: heading,
        dateText,
        date,
        url: resolved,
        documentUrl: /\.pdf(?:\?|$)/iu.test(resolved) ? resolved : null,
      });
    });
  return { acts, skipped: done() };
}

/** The parser of a feed's format. */
export function parseFeedPage(feed: RegulatoryFeed, body: string, pageUrl: string): ParsedPage {
  switch (feed.format) {
    case 'ny_governor_orders':
      return parseNyGovernorOrders(body, pageUrl);
    case 'ca_governor_orders':
      return parseCaGovernorOrders(body, pageUrl);
    case 'me_governor_orders':
      return parseMeGovernorOrders(body, pageUrl);
    case 'al_governor_orders':
      return parseAlGovernorOrders(body, pageUrl);
    case 'nv_governor_orders':
      return parseNvGovernorOrderPage(body, pageUrl);
    case 'sc_governor_orders':
      return parseScGovernorOrders(body, pageUrl);
    case 'fl_governor_orders':
      return parseFlGovernorOrders(body, pageUrl);
    case 'wa_governor_orders':
      return parseWaGovernorOrders(body, pageUrl);
    case 'va_governor_orders':
      return parseVaGovernorOrders(body, pageUrl);
    case 'il_governor_orders':
      return parseIlGovernorOrderPage(body, pageUrl);
    case 'wi_governor_orders':
      return parseWiGovernorOrders(body, pageUrl);
    case 'nc_governor_orders':
      return parseNcGovernorOrders(body, pageUrl);
    case 'de_governor_orders':
      return parseDeGovernorOrders(body, pageUrl);
    case 'ar_governor_orders':
      return parseArGovernorOrders(body, pageUrl);
    case 'hi_governor_orders':
      return parseHiGovernorOrders(body, pageUrl);
    case 'ut_governor_orders':
      return parseUtGovernorOrders(body, pageUrl);
    case 'az_governor_orders':
      return parseAzGovernorOrders(body, pageUrl);
    case 'md_governor_orders':
      return parseMdGovernorOrders(body, pageUrl);
    case 'mo_governor_orders':
      return parseMoGovernorOrders(body, pageUrl);
    case 'id_governor_orders':
      return parseIdGovernorOrders(body, pageUrl);
    case 'wv_governor_orders':
      return parseWvGovernorOrders(body, pageUrl);
    case 'ak_governor_orders':
      return parseAkGovernorOrders(body, pageUrl);
    case 'vt_governor_orders':
      return parseVtGovernorOrders(body, pageUrl);
    case 'nj_governor_orders':
      return parseNjGovernorOrders(body, pageUrl);
    case 'ct_governor_orders':
      return parseCtGovernorOrders(body, pageUrl);
    case 'tx_ag_opinions':
      return parseTxAgOpinions(body, pageUrl);
    case 'rss':
      return parseRssReleases(body, pageUrl, feed.include);
    case 'sd_puc_orders':
      return parseSdPucOrders(body, pageUrl);
  }
}

// --- verification ---

/** An act that passed both checks: every link official and https, every stored word on its page. */
export type VerifiedAct = ListedAct & {
  readonly feedId: string;
  readonly family: RegulatoryFamily;
  readonly state: string;
  readonly documentUrl: string | null;
};

/**
 * The acts of one page that pass the official-host and grounding checks and fall in the window.
 * The page's own final URL must be on an official host, or none of it is kept. A document link off
 * the official hosts is dropped from the act (counted `document_off_host`), never stored.
 */
export function verifyPage(
  feed: RegulatoryFeed,
  page: { readonly finalUrl: string; readonly body: string },
  parsed: ParsedPage,
  window: { readonly from: string; readonly today: string },
): { acts: VerifiedAct[]; dropped: Record<string, number>; inWindow: number } {
  const { bump, done } = counter();
  for (const [name, count] of Object.entries(parsed.skipped)) bump(name, count);
  if (officialUrl(page.finalUrl, page.finalUrl, feed.hosts) === null) {
    bump('page_off_host', parsed.acts.length === 0 ? 1 : parsed.acts.length);
    return { acts: [], dropped: done(), inWindow: 0 };
  }
  const pageKey = tightKey(pageText(page.body, feed.format));
  const acts: VerifiedAct[] = [];
  let inWindow = 0;
  for (const act of parsed.acts) {
    if (act.date < window.from) {
      bump('before_window');
      continue;
    }
    if (act.date > window.today) {
      bump('dated_after_today');
      continue;
    }
    inWindow += 1;
    const url = officialUrl(act.url, page.finalUrl, feed.hosts);
    if (url === null) {
      bump('link_off_host');
      continue;
    }
    let documentUrl: string | null = null;
    if (act.documentUrl !== null) {
      documentUrl = officialUrl(act.documentUrl, page.finalUrl, feed.hosts);
      if (documentUrl === null) bump('document_off_host');
    }
    const words = [act.title, act.actionText, act.dateText];
    if (act.identifier !== null) words.push(act.identifier);
    if (act.docket !== null) words.push(act.docket);
    if (!groundedIn(pageKey, words)) {
      bump('not_grounded');
      continue;
    }
    acts.push({
      ...act,
      url,
      documentUrl,
      feedId: feed.id,
      family: feed.family,
      state: feed.state,
    });
  }
  return { acts, dropped: done(), inWindow };
}

// --- reading ---

/** Why a feed's read stopped: it was read, or the host or its count refused. */
export type FeedStop = 'done' | 'not_registered' | 'host_refused' | 'page_failed';

export type FeedRead = {
  readonly feed: RegulatoryFeed;
  readonly acts: readonly VerifiedAct[];
  readonly dropped: Readonly<Record<string, number>>;
  readonly pages: number;
  readonly stop: FeedStop;
};

const PAGE_MAX_BYTES = 5 * 1024 * 1024;

async function bodyOf(ctx: RunContext, result: FetchResult): Promise<string | null> {
  if (result.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  return bytes === null ? null : decodeText(bytes);
}

/**
 * Reads one feed's pages through the fetcher (robots.txt read and recorded, the host's lock, pace
 * and day's count shared by every process, D-796), newest first. A paged list stops after a page
 * that has no act in the window; a 404 page (a year not yet published) is counted and passed; the
 * read stops when the host
 * refuses or answers a challenge (every act read so far stands, the rest waits for the next run).
 */
export async function readFeed(
  ctx: RunContext,
  feed: RegulatoryFeed,
  opts: {
    readonly sources: readonly SourceEntry[];
    readonly from?: string;
  },
): Promise<FeedRead> {
  const { bump, done } = counter();
  const registration = feedRegistration(feed, opts.sources);
  if (registration !== 'registered') {
    bump(`feed_${registration}`);
    return { feed, acts: [], dropped: done(), pages: 0, stop: 'not_registered' };
  }
  const window = { from: opts.from ?? REGULATORY_FROM, today: ctx.today };
  const acts: VerifiedAct[] = [];
  let pages = 0;
  let stop: FeedStop = 'done';
  for (const url of feed.pages(window)) {
    const result = await ctx.fetcher.fetch({
      url,
      class: 'dataset',
      maxBytes: PAGE_MAX_BYTES,
      state: feed.state,
    });
    pages += 1;
    if (result.kind === 'error' && result.status === 404) {
      bump('page_not_found');
      continue;
    }
    if (result.kind === 'disallowed' || result.kind === 'challenge') {
      bump('host_refused');
      stop = 'host_refused';
      break;
    }
    const body = await bodyOf(ctx, result);
    if (body === null || result.kind !== 'ok') {
      bump('page_failed');
      stop = 'page_failed';
      break;
    }
    const page = { finalUrl: result.finalUrl, body };
    if (feed.followLinks !== undefined) {
      if (officialUrl(result.finalUrl, result.finalUrl, feed.hosts) === null) {
        bump('page_off_host');
        continue;
      }
      const childUrls = feed.followLinks(body, result.finalUrl);
      let indexInWindow = 0;
      for (const childUrl of childUrls) {
        const officialChild = officialUrl(childUrl, result.finalUrl, feed.hosts);
        if (officialChild === null) {
          bump('link_off_host');
          continue;
        }
        const childRes = await ctx.fetcher.fetch({
          url: officialChild,
          class: 'dataset',
          maxBytes: PAGE_MAX_BYTES,
          state: feed.state,
        });
        pages += 1;
        if (childRes.kind === 'error' && childRes.status === 404) {
          bump('page_not_found');
          continue;
        }
        if (childRes.kind === 'disallowed' || childRes.kind === 'challenge') {
          bump('host_refused');
          stop = 'host_refused';
          break;
        }
        const childBody = await bodyOf(ctx, childRes);
        if (childBody === null || childRes.kind !== 'ok') {
          bump('page_failed');
          stop = 'page_failed';
          break;
        }
        const parsed = parseFeedPage(feed, childBody, childRes.finalUrl);
        const verified = verifyPage(
          feed,
          { finalUrl: childRes.finalUrl, body: childBody },
          parsed,
          window,
        );
        for (const [name, count] of Object.entries(verified.dropped)) bump(name, count);
        appendAll(acts, verified.acts);
        indexInWindow += verified.inWindow;
      }
      if (stop !== 'done') break;
      if (feed.paged && indexInWindow === 0) break;
      continue;
    }
    const parsed = parseFeedPage(feed, body, result.finalUrl);
    const verified = verifyPage(feed, page, parsed, window);
    for (const [name, count] of Object.entries(verified.dropped)) bump(name, count);
    appendAll(acts, verified.acts);
    if (feed.paged && verified.inWindow === 0) break;
  }
  return { feed, acts, dropped: done(), pages, stop };
}

/** Reads every feed of the scope (`feeds` defaults to REGULATORY_FEEDS) against the register. */
export async function readRegulatoryFeeds(
  ctx: RunContext,
  input: {
    readonly scope: string;
    readonly feeds?: readonly RegulatoryFeed[];
    readonly sources?: readonly SourceEntry[];
    readonly from?: string;
  },
): Promise<FeedRead[]> {
  const sources = input.sources ?? (await loadSources());
  const reads: FeedRead[] = [];
  for (const feed of input.feeds ?? REGULATORY_FEEDS) {
    if (feed.state !== input.scope) continue;
    const from = input.from;
    reads.push(await readFeed(ctx, feed, from === undefined ? { sources } : { sources, from }));
  }
  return reads;
}

// --- output ---

const RegulatoryKeySchema = z
  .string()
  .max(300)
  .regex(/^reg:[A-Z]{2}:(puc_order|ag_opinion|ag_release):\S+$/u);

const SourceText = (max: number) => z.string().min(1).max(max);
const HttpsUrl = z
  .string()
  .max(2000)
  .regex(/^https:\/\/[^\s]+$/u);

/** One regulatory record: a commission's order or an attorney general's opinion or release. */
export const RegulatoryRecordSchema = z
  .strictObject({
    key: RegulatoryKeySchema,
    family: z.enum(RECORD_FAMILIES),
    state: StateCodeSchema,
    /** The acting office's key; for a commission, each of its seats' offices, in byte order. */
    office_keys: z.array(z.string().min(1).max(120)).min(1).max(20),
    /** The holder on the date by the holder rule for an office of one holder; null otherwise. */
    person_key: z.string().min(1).max(300).nullable(),
    holder_basis: z.literal('term_dates').nullable(),
    number: SourceText(40).nullable(),
    docket: SourceText(40).nullable(),
    title: SourceText(2000),
    action_date: IsoDateSchema,
    action_text: SourceText(500),
    source_url: HttpsUrl,
    document_url: HttpsUrl.nullable(),
    feed_id: z.string().min(1).max(100),
    checked_at: z.iso.datetime(),
  })
  .refine((row) => (row.person_key === null) === (row.holder_basis === null), {
    message: 'a holder has its basis',
  });
export type RegulatoryRecord = z.infer<typeof RegulatoryRecordSchema>;

const Count = z.int().min(0);

/** The run report of one scope: counts only, never a name or a record's words. */
export const RegulatoryReportSchema = z.strictObject({
  scope: StateCodeSchema,
  feeds: z.record(
    z.string(),
    z.strictObject({
      stop: z.enum(['done', 'not_registered', 'host_refused', 'page_failed']),
      pages: Count,
      kept: Count,
    }),
  ),
  by_family: z.record(z.enum(REGULATORY_FAMILIES), Count),
  dropped: z.record(ExecutiveCounterSchema, Count),
});
export type RegulatoryReport = z.infer<typeof RegulatoryReportSchema>;

export type RegulatoryOutput = {
  /** Governors' executive orders as B-executive_actions rows, with the queues and their report. */
  readonly executive: ExecutiveOutput;
  readonly records: readonly RegulatoryRecord[];
  readonly report: RegulatoryReport;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The order number as an executive key's reference: the number as written, no white space. */
function orderRef(act: VerifiedAct): string | null {
  return act.number !== null && act.number !== '' && !/\s/u.test(act.number) ? act.number : null;
}

/** A regulatory record's key reference: the number, the docket and day, or the link's path. */
function recordRef(act: VerifiedAct): string {
  if (act.family === 'ag_opinion' && act.number !== null) return act.number;
  if (act.family === 'puc_order' && act.docket !== null) {
    const file = new URL(act.documentUrl ?? act.url).pathname.split('/').pop() ?? '';
    return `${act.docket}@${act.date}:${file}`;
  }
  return new URL(act.url).pathname;
}

function governorDraft(act: VerifiedAct, officeKey: string): ExecutiveDraft | null {
  const ref = orderRef(act);
  if (ref === null) return null;
  return {
    scope: act.state,
    kind: 'executive_order',
    ref,
    officeKey,
    namedActor: null,
    measureKey: null,
    identifier: act.identifier,
    title: act.title,
    date: act.date,
    actionText: act.actionText,
    number: act.number,
    agreementModel: null,
    sourceUrl: act.url,
    documentUrl: act.documentUrl,
  };
}

function textOrNull(value: string | null, max: number): string | null {
  if (value === null) return null;
  const cleaned = cutAtSpace(cleanSourceText(value), max);
  return cleaned === '' ? null : cleaned;
}

/**
 * One state scope's output of its feeds' reads: governors' orders through the executive builder
 * (rows, holder on the date, conflicts queue, report), the other families as regulatory records
 * tied to the state's one office of the feed's type (a commission: each of its offices). A family
 * whose office the bundle lacks, or holds more than once for an office of one holder, gives no
 * records and is counted; nothing is guessed. Records are sorted by key; a later act with a key
 * already written is counted `duplicate_key`.
 */
export function buildRegulatoryOutput(
  index: HolderIndex,
  input: {
    readonly scope: string;
    readonly reads: readonly FeedRead[];
    readonly checkedAt: string;
  },
): RegulatoryOutput {
  const { bump, done } = counter();
  const drafts: ExecutiveDraft[] = [];
  const records = new Map<string, RegulatoryRecord>();
  const byFamily: Record<RegulatoryFamily, number> = {
    governor_executive_order: 0,
    puc_order: 0,
    ag_opinion: 0,
    ag_release: 0,
  };
  const feeds: RegulatoryReport['feeds'] = {};
  for (const read of input.reads) {
    if (read.feed.state !== input.scope) {
      throw new Error('a feed read of another scope');
    }
    for (const [name, count] of Object.entries(read.dropped))
      bump(`${name}:${read.feed.id}`, count);
    const offices = findOffices(index, {
      officeTypeId: read.feed.officeTypeId,
      state: read.feed.state,
    });
    const single = offices.length === 1 ? (offices[0] ?? null) : null;
    const isCommission = read.feed.officeTypeId === UTILITY_COMMISSION_OFFICE_TYPE;
    let kept = 0;
    for (const act of read.acts) {
      if (offices.length === 0 || offices.length > 20 || (!isCommission && single === null)) {
        bump(`${offices.length === 0 ? 'no_office' : 'several_offices'}:${read.feed.id}`);
        continue;
      }
      if (act.family === 'governor_executive_order') {
        const draft = single === null ? null : governorDraft(act, single);
        if (draft === null) {
          bump(`order_without_number:${read.feed.id}`);
          continue;
        }
        drafts.push(draft);
        kept += 1;
        continue;
      }
      const family = act.family;
      const holder =
        single !== null && !isCommission ? resolveHolder(index, single, act.date, null) : null;
      const candidate = {
        key: `reg:${act.state}:${family}:${recordRef(act)}`,
        family,
        state: act.state,
        office_keys: isCommission ? offices : [single ?? ''],
        person_key: holder?.personKey ?? null,
        holder_basis: holder?.personKey == null ? null : ('term_dates' as const),
        number: textOrNull(act.number, 40),
        docket: textOrNull(act.docket, 40),
        title: cutAtSpace(cleanSourceText(act.title), 2000),
        action_date: act.date,
        action_text: cutAtSpace(cleanSourceText(act.actionText), 500),
        source_url: act.url,
        document_url: act.documentUrl,
        feed_id: act.feedId,
        checked_at: input.checkedAt,
      };
      const parsed = RegulatoryRecordSchema.safeParse(candidate);
      if (!parsed.success) {
        bump(`invalid_record:${read.feed.id}`);
        continue;
      }
      if (records.has(parsed.data.key)) {
        bump(`duplicate_key:${read.feed.id}`);
        continue;
      }
      records.set(parsed.data.key, parsed.data);
      byFamily[family] += 1;
      kept += 1;
    }
    feeds[read.feed.id] = { stop: read.stop, pages: read.pages, kept };
  }
  const executive = buildExecutiveOutput(index, {
    scope: input.scope,
    drafts,
    checkedAt: input.checkedAt,
  });
  byFamily.governor_executive_order = executive.rows.length;
  const report = RegulatoryReportSchema.parse({
    scope: input.scope,
    feeds,
    by_family: byFamily,
    dropped: done(),
  });
  return {
    executive,
    records: [...records.values()].sort((a, b) => byteOrder(a.key, b.key)),
    report,
  };
}

// --- county executives' vetoes ---

/**
 * The holder index as the mayoral veto reader should see it to place a Legistar client at its
 * county's `county-executive` office: each such office reads as the jurisdiction's executive, and
 * no other office does. Every office keeps its jurisdiction, so a client's state is found as
 * before.
 */
export function countyExecutiveView(index: HolderIndex): HolderIndex {
  const offices = new Map<string, HolderOffice>();
  for (const [key, office] of index.offices) {
    offices.set(key, {
      ...office,
      officeTypeId:
        office.officeTypeId === COUNTY_EXECUTIVE_OFFICE_TYPE
          ? MAYOR_OFFICE_TYPE
          : office.officeTypeId === MAYOR_OFFICE_TYPE
            ? `${MAYOR_OFFICE_TYPE}:not-read`
            : office.officeTypeId,
    });
  }
  return { ...index, offices };
}

/** A counter of the mayoral reader, named for the county executive it was pointed at. */
function countyCounter(name: string): string {
  return name.replace(/mayor/gu, 'county_executive');
}

/**
 * One state scope's county executives' vetoes: the Legistar clients with the `executive_actions`
 * key (their verified veto statuses and action names) whose jurisdiction holds exactly one
 * `county-executive` office, read by the mayoral veto reader (its window, request budget, host
 * stops and per-client failures) and tied to that office, with the holder on each date by the
 * holder rule over the real index. A city client is not read here; a county with no county
 * executive gives no rows.
 */
export async function buildCountyExecutiveVetoes(
  ctx: RunContext,
  input: {
    readonly scope: string;
    readonly index: HolderIndex;
    readonly clients: LegistarClientsFile;
    readonly since?: string | null;
    readonly budget?: number | null;
  },
): Promise<{ output: ExecutiveOutput; read: LocalVetoRead }> {
  const view = countyExecutiveView(input.index);
  const read = await readLocalVetoes(ctx, { ...input, index: view });
  const dropped: Record<string, number> = {};
  for (const [name, count] of Object.entries(read.dropped)) {
    dropped[countyCounter(name)] = count;
  }
  const output = buildExecutiveOutput(input.index, {
    scope: input.scope,
    drafts: read.drafts,
    checkedAt: ctx.now.toISOString(),
    dropped,
  });
  return { output, read: { ...read, dropped } };
}

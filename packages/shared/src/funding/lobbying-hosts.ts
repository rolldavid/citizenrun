// The official hosts of each state's lobbying filings, and the one rule for where a state lobbying
// row's link leads: the row's own address where a reader can read it, else the state's own page on
// lobbying, else nowhere, and then the row is not sent.
// The hosts are a list of their own, apart from those of the state's campaign money
// (`money_scopes`): another agency often keeps the lobbying filings, and a state can have them with
// no campaign money loaded. Each page was opened at the official site on 2026-12-26 and speaks of
// the state's lobbying filings. Illinois and Wyoming have no entry: their sites could not be read.
import { hostMatches } from '../record/source-hosts.ts';
import type { HostPattern } from '../record/source-hosts.ts';
import { SOURCE_URL_MAX, parseSafeUrl } from '../policy/links.ts';

export type StateLobbyingSite = {
  /** The official page on the state's lobbying filings; null while none is confirmed. */
  page: string | null;
  /** Hosts with pages to read. An address there can still be a file or an API's answer. */
  hosts: readonly HostPattern[];
  /** Hosts that only answer with data: a row read there shows the state's page. */
  dataHosts?: readonly HostPattern[];
};

/** By state code. A state that is not here has no list, and none of its lobbying rows is sent. */
export const STATE_LOBBYING_SITES: Readonly<Record<string, StateLobbyingSite>> = {
  AL: {
    page: 'https://ethics.alabama.gov/search/PublicEmployeeSearch.aspx',
    hosts: ['ethics.alabama.gov'],
  },
  AR: {
    page: 'https://www.sos.arkansas.gov/elections/financial-disclosure/registered-lobbyists-political-action-committees',
    hosts: ['ethics-disclosures.sos.arkansas.gov'],
    dataHosts: ['api-ethics-disclosures.sos.arkansas.gov'],
  },
  CA: {
    page: 'https://www.sos.ca.gov/campaign-lobbying/helpful-resources/raw-data-campaign-finance-and-lobbying-activity',
    hosts: ['www.sos.ca.gov', 'cal-access.sos.ca.gov'],
    dataHosts: ['campaignfinance.cdn.sos.ca.gov'],
  },
  CO: {
    page: 'https://www.coloradosos.gov/lobby/Home.do',
    hosts: ['www.coloradosos.gov'],
    dataHosts: ['data.colorado.gov'],
  },
  CT: {
    page: 'https://portal.ct.gov/ethics/lobbyist-filings/lobbyist-filings/lobbyist-main-page',
    hosts: ['www.oseapps.ct.gov'],
  },
  DC: {
    page: 'https://efiler.bega.dc.gov/LRRSearch',
    hosts: ['efiler.bega.dc.gov'],
  },
  DE: {
    page: 'https://depic.delaware.gov/lobbying/',
    hosts: ['depic.delaware.gov'],
    dataHosts: ['pirsapi.delaware.gov'],
  },
  FL: {
    page: 'https://www.floridalobbyist.gov/CompensationReportSearch',
    // The second is the House's own list of the lobbyists on each bill.
    hosts: ['www.floridalobbyist.gov', 'www.flhouse.gov'],
  },
  GA: {
    page: 'https://media.ethics.ga.gov/search/Lobbyist/Lobbyist_ByExpenditures.aspx',
    hosts: ['media.ethics.ga.gov'],
    dataHosts: ['api-peachfile.ethics.ga.gov'],
  },
  ID: {
    page: 'https://sos.idaho.gov/lobbyist-information/',
    hosts: ['sunshine.voteidaho.gov'],
    dataHosts: ['api-sunshine.voteidaho.gov'],
  },
  IN: {
    page: 'https://www.in.gov/ilrc/lobbying-data',
    hosts: ['secure.in.gov'],
  },
  KS: {
    page: 'https://kpdc.kansas.gov/lobbying/',
    hosts: ['kpdc.kansas.gov'],
  },
  KY: {
    page: 'https://klec.ky.gov/Reports/Pages/Employers-and-Legislative-Agents.aspx',
    hosts: ['klec.ky.gov'],
  },
  MD: {
    page: 'https://lobby-ethics.maryland.gov/public_access',
    hosts: ['lobby-ethics.maryland.gov'],
    dataHosts: ['opendata.maryland.gov'],
  },
  ME: {
    // The reporting site the state's Ethics Commission names as its own (www.maine.gov/ethics).
    page: 'https://mainelobbying.com/',
    hosts: ['mainelobbying.com'],
    dataHosts: ['api.mainelobbying.com'],
  },
  MI: {
    page: 'https://www.michigan.gov/sos/elections/disclosure/lobby',
    hosts: ['www.michigan.gov'],
  },
  MN: {
    page: 'https://cfb.mn.gov/reports-and-data/viewers/lobbying/',
    hosts: ['cfb.mn.gov'],
  },
  MT: {
    page: 'https://lobbyist-ext.mt.gov/LobbyistRegistration/public/searchRegistry/home',
    hosts: ['lobbyist-ext.mt.gov'],
  },
  NC: {
    page: 'https://www.sosnc.gov/divisions/lobbying',
    hosts: ['www.sosnc.gov'],
  },
  NE: {
    page: 'https://nebraskalegislature.gov/lobbyist/view.php',
    hosts: ['nebraskalegislature.gov'],
  },
  NV: {
    page: 'https://www.leg.state.nv.us/Lobbyist/Report',
    hosts: ['www.leg.state.nv.us'],
  },
  NY: {
    page: 'https://reports.ethics.ny.gov/publicquery',
    hosts: ['reports.ethics.ny.gov'],
    dataHosts: ['data.ny.gov'],
  },
  OH: {
    page: 'https://www2.jlec-olig.state.oh.us/OLAC/Reports',
    hosts: ['www2.jlec-olig.state.oh.us', 'www.jlec-olig.state.oh.us'],
  },
  PA: {
    page: 'https://www.palobbyingservices.pa.gov/Public/wfSearch.aspx',
    hosts: ['www.palobbyingservices.pa.gov'],
  },
  RI: {
    page: 'https://lobbytracker.sos.ri.gov/',
    hosts: ['lobbytracker.sos.ri.gov'],
  },
  SC: {
    page: 'https://ethics.sc.gov/lobbying',
    hosts: ['lobbyistfiling.sc.gov'],
  },
  SD: {
    page: 'https://sosenterprise.sd.gov/BusinessServices/Lobbyist/LobbyistSearch.aspx',
    hosts: ['sosenterprise.sd.gov'],
  },
  TN: {
    page: 'https://ilobbysearch.app.tn.gov/ilobbysearch/search.htm',
    hosts: ['ilobbysearch.app.tn.gov'],
  },
  TX: {
    page: 'https://www.ethics.texas.gov/data-reports/lobby/',
    hosts: ['www.ethics.texas.gov'],
    dataHosts: ['prd.tecprd.ethicsefile.com'],
  },
  UT: {
    page: 'https://lobbyist.utah.gov/Search/PublicSearch',
    hosts: ['lobbyist.utah.gov'],
  },
  VT: {
    page: 'https://lobbying.vermont.gov/publicsearch',
    hosts: ['lobbying.vermont.gov'],
  },
  WA: {
    page: 'https://www.pdc.wa.gov/political-disclosure-reporting-data/browse-search-data/lobbyists/employers',
    hosts: ['my.pdc.wa.gov', 'www.pdc.wa.gov'],
    dataHosts: ['data.wa.gov'],
  },
  WI: {
    page: 'https://lobbying.wi.gov/Who/WhoIsLobbying',
    hosts: ['lobbying.wi.gov'],
  },
  WV: {
    page: 'https://ethics.wv.gov/lobbyist-activity-reports',
    hosts: ['ethics.wv.gov'],
  },
};

/**
 * What marks a path or query as a file or an API's answer: the ending of a data file, an API's own
 * path segment, or the words an export goes by. A page wrongly caught shows the state's page, so
 * the rule errs to the side of a page that can be read. A PDF is a page a browser shows.
 */
const FILE_ENDING = /\.(?:csv|tsv|txt|json|xml|zip|gz|xlsx?|docx?|rtf|ods|mdb)$/i;
const DATA_SEGMENT = /\/(?:api|resource|rest|odata|csv|json|wp-json)(?:\/|$)/i;
const EXPORT_WORD = /export|download|generatereport|[?&][^=&]*(?:format|rpt)=/i;

function isData(rest: string): boolean {
  // What follows `#` is read by the page itself and never asks for a file.
  const address = rest.replace(/#.*$/su, '');
  const path = address.replace(/\?.*$/su, '');
  return FILE_ENDING.test(path) || DATA_SEGMENT.test(path) || EXPORT_WORD.test(address);
}

/**
 * Where the link of a state lobbying row leads: its own address when that is a page on one of the
 * state's hosts; the state's page when that is a file or an API's answer; null when the state has
 * no list, the host is not on it, or there is no page to show. A row with null is not sent.
 */
export function lobbyingLinkOf(
  state: string,
  url: string,
  sites: Readonly<Record<string, StateLobbyingSite>> = STATE_LOBBYING_SITES,
): string | null {
  const site = Object.hasOwn(sites, state) ? sites[state] : undefined;
  const safe = parseSafeUrl(url, SOURCE_URL_MAX);
  if (site === undefined || safe === null) {
    return null;
  }
  // parseSafeUrl gives `https://<lower-case host><:port?><rest>`; a pattern read, never URL (L-links).
  const [, authority = '', rest = ''] = /^https:\/\/([^/?#]*)(.*)$/su.exec(safe.url) ?? [];
  const host = authority.replace(/:\d+$/, '');
  if (hostMatches(host, site.hosts)) {
    return isData(rest) ? site.page : url;
  }
  return hostMatches(host, site.dataHosts ?? []) ? site.page : null;
}

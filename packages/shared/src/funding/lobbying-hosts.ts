// The official hosts of each state's lobbying filings: where a state lobbying row's link may lead.
// A list of its own, apart from the hosts of the state's campaign money (`money_scopes`): another
// agency often keeps the lobbying filings, and a state can have them with no campaign money loaded.
// Maine's is the reporting site its Ethics Commission names as its own (www.maine.gov/ethics); the
// host that only serves that site's data files is left out, because a reader cannot read a file.
import { hostMatches } from '../record/source-hosts.ts';
import type { HostPattern } from '../record/source-hosts.ts';
import { SOURCE_URL_MAX, parseSafeUrl } from '../policy/links.ts';

/** By state code. A state that is not here has no list, and none of its lobbying rows is sent. */
export const STATE_LOBBYING_HOSTS: Readonly<Record<string, readonly HostPattern[]>> = {
  AL: ['ethics.alabama.gov'],
  AR: ['ethics-disclosures.sos.arkansas.gov', 'api-ethics-disclosures.sos.arkansas.gov'],
  CA: ['www.sos.ca.gov', 'cal-access.sos.ca.gov', 'campaignfinance.cdn.sos.ca.gov'],
  CO: ['data.colorado.gov'],
  DC: ['efiler.bega.dc.gov'],
  DE: ['pirsapi.delaware.gov'],
  FL: ['www.floridalobbyist.gov'],
  ID: ['sunshine.voteidaho.gov', 'api-sunshine.voteidaho.gov'],
  IN: ['secure.in.gov'],
  KS: ['kpdc.kansas.gov'],
  KY: ['klec.ky.gov'],
  MD: ['lobby-ethics.maryland.gov', 'opendata.maryland.gov'],
  ME: ['mainelobbying.com'],
  MI: ['www.michigan.gov'],
  MN: ['cfb.mn.gov'],
  MT: ['lobbyist-ext.mt.gov'],
  NC: ['www.sosnc.gov'],
  NE: ['nebraskalegislature.gov'],
  NY: ['data.ny.gov'],
  OH: ['www2.jlec-olig.state.oh.us', 'www.jlec-olig.state.oh.us'],
  PA: ['www.palobbyingservices.pa.gov'],
  RI: ['lobbytracker.sos.ri.gov'],
  SC: ['lobbyistfiling.sc.gov'],
  TN: ['ilobbysearch.app.tn.gov'],
  TX: ['prd.tecprd.ethicsefile.com', 'www.ethics.texas.gov'],
  UT: ['lobbyist.utah.gov'],
  WA: ['data.wa.gov', 'www.pdc.wa.gov', 'my.pdc.wa.gov'],
  WV: ['ethics.wv.gov'],
};

/** True when `url` is a safe link whose host is on the state's list. */
export function lobbyingLinkAllowed(state: string, url: string): boolean {
  const hosts = Object.hasOwn(STATE_LOBBYING_HOSTS, state) ? STATE_LOBBYING_HOSTS[state] : null;
  if (hosts === null || hosts === undefined) {
    return false;
  }
  const safe = parseSafeUrl(url, SOURCE_URL_MAX);
  if (safe === null) {
    return false;
  }
  // parseSafeUrl gives `https://<lower-case host><:port?><rest>`; a pattern read, never URL (L-links).
  const authority = /^https:\/\/([^/?#]*)/.exec(safe.url)?.[1] ?? '';
  return hostMatches(authority.replace(/:\d+$/, ''), hosts);
}

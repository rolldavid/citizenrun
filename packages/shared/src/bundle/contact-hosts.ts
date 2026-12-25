import { STATE_NAMES, unitCore } from './contact-text.ts';

// Whose site a host is (B-contact_points, D-1125): the unit's own, its state's, its county's, or one of
// a few national directories. A page of anybody else is no source, another government's included.

/**
 * Hosts that belong to nobody's office: mail providers, home internet providers, and services that
 * give anybody a page. Neither is ever a unit's own host, whatever its website on file is.
 */
export const SHARED_HOSTS: ReadonlySet<string> = new Set(
  `aim.com ameritech.net aol.com arvig.net atlanticbb.net att.net bektel.com bellsouth.net bresnan.net
  cableone.net centurylink.net centurytel.net charter.net comcast.net consolidated.net cox.net
  duck.com earthlink.net email.com embarqmail.com epix.net excite.com fairpoint.net fastmail.com
  fastmail.fm frontier.com frontier.net frontiernet.net gci.net gmail.com gmx.com gmx.net gmx.us
  googlemail.com gwi.net hbci.com hey.com hotmail.co.uk hotmail.com hughes.net icloud.com inbox.com
  juno.com live.com localnet.com lycos.com mac.com mail.com mail.ru mchsi.com me.com mediacombb.net
  metrocast.net midco.net msn.com myfairpoint.net ncn.net nemont.net netscape.net netzero.com
  netzero.net optimum.net optonline.net outlook.com pacbell.net peoplepc.com pm.me prodigy.net
  proton.me protonmail.com ptd.net q.com qwest.net rcn.com roadrunner.com rocketmail.com rr.com
  rushmore.com sbcglobal.net snet.net sover.net sparklight.net spectrum.net srt.com starband.net
  suddenlink.net swbell.net tds.net tidewater.net together.net tuta.io tutanota.com twc.com usa.net
  verizon.net viasat.com wcta.net wildblue.net windstream.net xmission.com yahoo.co.uk yahoo.com
  ymail.com zoho.com zoominternet.net
  angelfire.com blogspot.com business.site carrd.co duckdns.org facebook.com geocities.com github.io godaddysites.com google.com
  homestead.com instagram.com ionos.space netlify.app notion.site pages.dev jimdo.com jimdosite.com linkedin.com linktr.ee nextdoor.com square.site squarespace.com strikingly.com
  tripod.com tumblr.com ucraft.net vercel.app web.app webflow.io twitter.com webnode.page webs.com weebly.com wixsite.com wordpress.com x.com
  yolasite.com youtube.com`
    .trim()
    .split(/\s+/),
);

/** True for a shared host or a name below one. */
export function isSharedHost(host: string): boolean {
  const labels = host.toLowerCase().split('.');
  return labels.some((_, at) => SHARED_HOSTS.has(labels.slice(at).join('.')));
}

/** National directories of governments and schools: a fixed list, added to by review. */
const NATIONAL_HOSTS: ReadonlySet<string> = new Set([
  'census.gov',
  'www2.census.gov',
  'fvap.gov',
  'fcc.gov',
  'opendata.fcc.gov',
  'nces.ed.gov',
  'eac.gov',
  'usa.gov',
]);

/** State hosts whose name holds neither the state's name nor its postal code alone. */
const OTHER_STATE_HOSTS: Readonly<Record<string, readonly string[]>> = {
  AL: ['alabamaag.gov'],
  CT: ['ctvotes.gov'],
  MA: ['mass.gov'],
  OH: ['ohiosos.gov', 'ohioattorneygeneral.gov'],
  AZ: ['azsos.gov', 'azag.gov'],
};

/** A site: its host without `www.`, and the path it begins at when others share the host. */
export type Site = { readonly host: string; readonly path: string };

const withoutWww = (host: string): string => host.toLowerCase().replace(/^www\d?\./, '');

/** True for `domain` itself or a name below it. */
export const isWithin = (host: string, domain: string): boolean =>
  host === domain || host.endsWith(`.${domain}`);

const HOME_PATH = /^\/?(?:(?:index|default|home)(?:\.\w{2,5})?|en|en-us)?\/?$/i;

/** The site of a website on file; null for none, or for a page of a host that gives anybody one. */
export function siteOf(website: string | null): Site | null {
  if (website === null) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(website);
  } catch {
    return null;
  }
  const host = withoutWww(url.hostname);
  if (!host.includes('.') || isSharedHost(host)) {
    return null;
  }
  const path = HOME_PATH.test(url.pathname) ? '/' : url.pathname.replace(/\/*$/, '/');
  return { host, path };
}

/** The unit a host is judged for. */
export type HostUnit = {
  readonly name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly website: string | null;
  /** The website of the county the unit lies in. */
  readonly countyWebsite: string | null;
};

const LOCALITY = /^(ci|city|town|tn|vil|village|boro|borough|twp|township|co|county)$/;

/**
 * True for a government name that says whose it is by itself: `ci.fixture.nc.us`, `fixturenc.gov`,
 * `townoffixturenc.gov`, `fixture.k12.nc.us`. One without the state could be another state's town.
 */
function isGovernmentNameOf(host: string, unit: HostUnit): boolean {
  const core = unitCore(unit.name);
  if (core.length === 0 || unit.state === null) {
    return false;
  }
  const joined = core.join('');
  const state = unit.state.toLowerCase();
  const isCounty = unit.kind === 'county';
  const labels = host.split('.');
  const plain = (label: string | undefined): string => (label ?? '').replaceAll('-', '');
  if (host.endsWith(`.${state}.us`)) {
    const [type, name] = labels.slice(-4);
    if (labels.at(-3) === 'k12') {
      return unit.kind === 'school_district' && plain(labels.at(-4)) === joined;
    }
    return (
      labels.length >= 4 &&
      plain(name) === joined &&
      LOCALITY.test(type ?? '') &&
      /^co/.test(type ?? '') === isCounty
    );
  }
  if (labels.at(-1) !== 'gov' || labels.length < 2) {
    return false;
  }
  const long = (STATE_NAMES[unit.state.toUpperCase()] ?? '').replaceAll(' ', '');
  const own = plain(labels.at(-2));
  const kinds = isCounty
    ? ['county', 'co', 'parish']
    : ['', 'city', 'town', 'village', 'borough', 'township', 'twp'];
  return [state, long]
    .filter((end) => end !== '')
    .some((end) =>
      kinds.some((kind) =>
        [`${joined}${kind}${end}`, ...(kind === '' ? [] : [`${kind}of${joined}${end}`])].includes(
          own,
        ),
      ),
    );
}

/** The unit's own mail and page domain when `host` is one: its website's host, or its government name. */
export function isOwnDomain(host: string, unit: HostUnit): boolean {
  const plain = withoutWww(host);
  const site = siteOf(unit.website);
  if (site !== null && site.host === plain && (site.path === '/' || namesUnit(plain, unit))) {
    return true;
  }
  return isGovernmentNameOf(plain, unit);
}

const namesUnit = (host: string, unit: HostUnit): boolean => {
  const core = unitCore(unit.name).join('');
  return core !== '' && host.replaceAll('-', '').includes(core);
};

/** True for a host of the state's own government. */
function isStateHost(host: string, state: string | null): boolean {
  if (state === null) {
    return false;
  }
  const code = state.toLowerCase();
  const name = (STATE_NAMES[state.toUpperCase()] ?? '').replaceAll(' ', '');
  return [
    `${code}.gov`,
    `${name}.gov`,
    `state.${code}.us`,
    ...(OTHER_STATE_HOSTS[state] ?? []),
  ].some((domain) => domain !== '.gov' && isWithin(host, domain));
}

/** An address of the web that is an ordinary one: https, no port, no name before the host. */
export function plainUrl(value: string): URL | null {
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/i.test(value) || /[\s\\]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    const host = url.hostname;
    return url.port === '' &&
      url.username === '' &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) &&
      !/(?:^|\.)xn--/.test(host)
      ? url
      : null;
  } catch {
    return null;
  }
}

/** True for a page of the unit's own site. */
export function isOwnPage(url: URL, unit: HostUnit): boolean {
  const host = withoutWww(url.hostname);
  const site = siteOf(unit.website);
  // A site below a path of somebody else's host is that path and nothing beside it.
  if (site !== null && (site.path === '/' ? isWithin(host, site.host) : host === site.host)) {
    return `${url.pathname}/`.startsWith(site.path);
  }
  return (unit.kind === 'state' && isStateHost(host, unit.state)) || isGovernmentNameOf(host, unit);
}

/** Whose page a source is; null for one that proves nothing about the unit. */
export function sourceOf(url: URL, unit: HostUnit): 'own' | 'government' | null {
  if (isOwnPage(url, unit)) {
    return 'own';
  }
  const host = withoutWww(url.hostname);
  const county = siteOf(unit.countyWebsite);
  return NATIONAL_HOSTS.has(host) ||
    isStateHost(host, unit.state) ||
    (county !== null && county.path === '/' && isWithin(host, county.host))
    ? 'government'
    : null;
}

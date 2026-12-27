import { DESK_SLUGS } from './contact-desks.ts';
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

/** The shared host a name is or lies below; null for any other. */
export function sharedHostOf(host: string): string | null {
  const labels = host.toLowerCase().split('.');
  const names = labels.map((_, at) => labels.slice(at).join('.'));
  return names.find((name) => SHARED_HOSTS.has(name)) ?? null;
}

/** True for a shared host or a name below one. */
export const isSharedHost = (host: string): boolean => sharedHostOf(host) !== null;

/**
 * The hosts only a government has: .gov and .mil, and the names of the .us tree kept for governments
 * and their schools (RFC 1480), as in ci.alder.or.us and leg.state.or.us.
 */
export const OFFICIAL_HOST =
  /(?:\.(?:gov|mil)|(?:^|\.)(?:(?:ci|city|co|county|town|twp|township|village|vil|borough|boro|parish)\.[a-z0-9-]+|(?:[a-z0-9-]+\.)?(?:state|dst|cog|k12))\.[a-z]{2}\.us)$/;

/** National directories of governments and schools: a fixed list, added to by review. */
const NATIONAL_HOSTS: ReadonlySet<string> = new Set([
  'census.gov',
  'www2.census.gov',
  'fvap.gov',
  'fcc.gov',
  'opendata.fcc.gov',
  'nces.ed.gov',
  'imls.gov',
  'eac.gov',
  'usa.gov',
]);

/** Exact HUD Public Housing Authorities ArcGIS FeatureServer path permitted on services.arcgis.com. */
const HUD_PHA_ARCGIS_PATH = '/VTyQ9soqVukalItT/arcgis/rest/services/Public_Housing_Authorities/';

function isNationalDirectoryUrl(url: URL, host: string): boolean {
  return (
    NATIONAL_HOSTS.has(host) ||
    (host === 'services.arcgis.com' && url.pathname.startsWith(HUD_PHA_ARCGIS_PATH))
  );
}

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

/** A name of a candidate's site: "roeforclerk", "votejaneroe". */
const CAMPAIGN_NAME =
  /^(?:vote|re-?elect|elect(?!ric|ion|ron)|friends-?of|committee-?(?:to|for)|citizens-?for)|(?:for|4)-?(?:mayor|council|clerk|sheriff|judge|congress|senate|commissioner|trustee|supervisor|assembly|governor|treasurer|assessor|president|reeve|schoolboard)(?:20)?(?:\d\d)?$|campaign|candidate/;

/** True for the site of a candidate, which is no unit's whatever is on file. */
const isCampaignHost = (host: string): boolean =>
  !/\.(?:gov|us|edu)$/.test(host) &&
  host
    .split('.')
    .slice(0, -1)
    .some((label) => CAMPAIGN_NAME.test(label));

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
  if (!host.includes('.') || isSharedHost(host) || isCampaignHost(host)) {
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
  /** The .gov name registered to that county (county_gov_site, D-1140); absent or null for none. */
  readonly countyGovSite?: string | null;
  /** The website of its state; absent or null for none on file. */
  readonly stateWebsite?: string | null;
};

/** The registered .gov name of the unit's county; any other address there proves nothing. */
function countyGovOf(unit: HostUnit): Site | null {
  const site = siteOf(unit.countyGovSite ?? null);
  return site !== null && site.path === '/' && site.host.endsWith('.gov') ? site : null;
}

const LOCALITY = /^(ci|city|town|tn|vil|village|boro|borough|twp|township|co|county)$/;

/**
 * The government name at the end of a host that says whose it is by itself: `ci.fixture.nc.us`,
 * `fixturenc.gov`, `townoffixturenc.gov`, `fixture.k12.nc.us`; null for none. One without the state
 * could be another state's town.
 */
function governmentNameOf(host: string, unit: HostUnit): string | null {
  const core = unitCore(unit.name);
  if (core.length === 0 || unit.state === null) {
    return null;
  }
  const joined = core.join('');
  const state = unit.state.toLowerCase();
  const isCounty = unit.kind === 'county';
  const labels = host.split('.');
  const plain = (label: string | undefined): string => (label ?? '').replaceAll('-', '');
  if (host.endsWith(`.${state}.us`)) {
    const [type, name] = labels.slice(-4);
    if (labels.at(-3) === 'k12') {
      return unit.kind === 'school_district' && plain(labels.at(-4)) === joined
        ? labels.slice(-4).join('.')
        : null;
    }
    return labels.length >= 4 &&
      plain(name) === joined &&
      LOCALITY.test(type ?? '') &&
      /^co/.test(type ?? '') === isCounty
      ? labels.slice(-4).join('.')
      : null;
  }
  if (labels.at(-1) !== 'gov' || labels.length < 2) {
    return null;
  }
  const long = (STATE_NAMES[unit.state.toUpperCase()] ?? '').replaceAll(' ', '');
  const own = plain(labels.at(-2));
  const isOwn = [state, long]
    .filter((end) => end !== '')
    .some((end) => localNames(joined, isCounty).some((name) => `${name}${end}` === own));
  return isOwn ? labels.slice(-2).join('.') : null;
}

/** The ways a government writes its name in a host: "fixture", "townoffixture", "fixturecounty". */
function localNames(joined: string, isCounty: boolean): string[] {
  const kinds = isCounty
    ? ['county', 'co', 'parish']
    : ['', 'city', 'town', 'village', 'borough', 'township', 'twp'];
  return kinds.flatMap((kind) =>
    kind === '' ? [joined] : [`${joined}${kind}`, `${kind}of${joined}`],
  );
}

/** The unit's own mail and page domain when `host` is one: its website's host, or its government name. */
export function isOwnDomain(host: string, unit: HostUnit): boolean {
  const plain = withoutWww(host);
  const site = siteOf(unit.website);
  if (site !== null && site.host === plain && (site.path === '/' || namesUnit(plain, unit))) {
    return true;
  }
  // A name below it can be anybody's: "roe.fixturenc.gov".
  return governmentNameOf(plain, unit) === plain;
}

const namesUnit = (host: string, unit: HostUnit): boolean => {
  const core = unitCore(unit.name).join('');
  return core !== '' && host.replaceAll('-', '').includes(core);
};

/** The bodies of a state by the names their hosts have. Every other name below the state's is nobody we know. */
const STATE_BODIES: ReadonlySet<string> = new Set(
  `www www2 www3 web my business sos sosnc secretaryofstate ncsbe sbe elections treasurer auditor sao
  comptroller controller osc ag doj attorneygeneral revenue dor tax taxes dot dotd transportation education
  doe dpi ed osse health doh dph dhhs dhs hhs commerce labor dol agriculture agr courts judicial judiciary
  legislature leg legis lis house senate governor gov ltgov data opendata gis portal local localgov
  localgovernment municipal municipalities dca dcca dlg dolg lgc dfa das doa admin administration omb osbm
  parks dnr dep deq des wildlife library libraries archives history emergencymanagement ema dem corrections
  doc insurance licensing hr personnel jobs tourism housing veterans dva dps publicsafety statepolice
  directory directories agencies apps services oanc`
    .trim()
    .split(/\s+/),
);

/** True for a host of the state's own government, or for the unit's own name below it: "fixture.nc.gov". */
function isStateHost(host: string, { name: unitName, kind, state }: HostUnit): boolean {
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
  ].some((domain) => {
    if (domain === '.gov' || !isWithin(host, domain)) {
      return false;
    }
    const below = host === domain ? [] : host.slice(0, -domain.length - 1).split('.');
    const own = localNames(unitCore(unitName).join(''), kind === 'county');
    return below.every(
      (label) =>
        STATE_BODIES.has(label) ||
        DESK_SLUGS.has(label) ||
        (below.length === 1 && own.includes(label.replaceAll('-', ''))),
    );
  });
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
  return (
    (unit.kind === 'state' && isStateHost(host, unit)) || governmentNameOf(host, unit) !== null
  );
}

/** Whose page a source is; null for one that proves nothing about the unit. */
export function sourceOf(url: URL, unit: HostUnit): 'own' | 'government' | null {
  if (isOwnPage(url, unit)) {
    return 'own';
  }
  const host = withoutWww(url.hostname);
  const county = siteOf(unit.countyWebsite);
  const countyGov = countyGovOf(unit);
  return isNationalDirectoryUrl(url, host) ||
    isStateHost(host, unit) ||
    (county !== null && county.path === '/' && isWithin(host, county.host)) ||
    (countyGov !== null && isWithin(host, countyGov.host))
    ? 'government'
    : null;
}

/** Where the site that a source or a page lies on begins, and the names its host has below that site. */
export function siteBegin(
  url: URL,
  unit: HostUnit,
): { front: string; below: string[]; path: string } {
  const host = withoutWww(url.hostname);
  const below = (domain: string): string[] =>
    host === domain ? [] : host.slice(0, -domain.length - 1).split('.');
  for (const website of [unit.website, unit.countyWebsite, unit.countyGovSite ?? null]) {
    const site = siteOf(website);
    if (site !== null && isWithin(host, site.host)) {
      const front = `https://${new URL(website ?? '').hostname}${site.path}`;
      return { front, below: below(site.host), path: site.path };
    }
  }
  const name = governmentNameOf(host, unit);
  return name === null
    ? { front: `https://${url.hostname}/`, below: [], path: '/' }
    : { front: `https://${name}/`, below: below(name), path: '/' };
}

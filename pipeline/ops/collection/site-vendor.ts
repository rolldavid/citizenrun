// DNS-based site vendor classification, refusing-vendor routing guards, and sitemap board-page
// discovery helpers for local-government and school-district websites. Pure and privacy-safe.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { classifyParkedIp, isForwarderIp } from '../../crawlers/domain-guard.ts';

export type VendorDnsCategory =
  'cms' | 'parked' | 'forward' | 'cloudflare_unknown' | 'no_dns' | 'unknown';

export type VendorDnsClassification = {
  readonly vendor: string;
  readonly category: VendorDnsCategory;
  /** True when plain HTTP requests consistently receive a bot challenge or 403. */
  readonly refusesPlainFetch: boolean;
  /** True when sitemap `<lastmod>` dates are blank or uniform across all pages and cannot be trusted. */
  readonly untrustedSitemapDates: boolean;
};

/**
 * Vendors whose sites consistently return a challenge or 403 to plain HTTP visits and should be
 * routed to state files or secondary official publishers rather than plain HTTP crawls.
 * Apptegy is deliberately excluded here because the browser school-shell crawler reads it.
 */
export const REFUSING_PLAIN_FETCH_VENDORS: ReadonlySet<string> = new Set([
  'Finalsite',
  'Granicus govAccess',
  'Granicus OpenCities',
  'Municipal CMS',
]);

/** Vendors whose sitemaps carry no dates or stamp every page with one uniform date. */
export const SITEMAP_UNTRUSTED_DATE_VENDORS: ReadonlySet<string> = new Set([
  'ParentSquare Smart Sites',
  'Weebly',
  'SchoolBlocks',
  'Florida CDD shared host',
]);

const VENDOR_CNAME_RULES: readonly (readonly [string, RegExp])[] = [
  ['Apptegy', /apptegy\.net$/i],
  ['Finalsite', /finalsite(?:cdn)?\.com$/i],
  ['ParentSquare Smart Sites', /(?:smartsiteshost|parentsquare)\.com$/i],
  ['Edlio', /edlio(?:cloud)?\.com$|educationalnetworks\.net$/i],
  ['Streamline', /getstreamline\.(?:net|com)$|specialdistrict\.(?:org|net)$/i],
  ['Rural Water Impact', /(?:myruralwater|municipalimpact)\.com$/i],
  ['Revize', /revize(?:sites)?\.com$/i],
  ['CivicPlus Web Central', /civicplus\.(?:io|com|net)$/i],
  ['Granicus govAccess', /granicusgovaccess\.net$|visioninternet/i],
  ['Granicus OpenCities', /opencities\.com$/i],
  ['SharpSchool / CivicLive', /(?:sharpschool|civiclive)\.com$/i],
  ['SchoolBlocks', /schoolblocks\.com$/i],
  ['SchoolInSites', /schoolinsites\.com$/i],
  ['SOCS', /(?:socs\.net|fes\.org)$/i],
  ['CMS4Schools', /cms4schools\.net$/i],
  ['eSchoolView', /eschoolview\.net$/i],
  ['CampusSuite', /campussuite\.com$/i],
  ['Municode web', /municodeweb\.com$/i],
  ['GovOffice', /govoffice\d?\.com$/i],
  ['Municipal CMS', /municipalcms\.(?:cloud|com)$/i],
  ['Blackboard Schoolwires', /schoolwires\.(?:com|net)$/i],
  ['Gabbart', /gabbart\.com$/i],
  ['eChalk', /echalksites\.com$/i],
  ['CyberSchool', /cyberschool\.com$/i],
  ['Squarespace', /squarespace\.com$/i],
  ['Wix', /(?:wixdns\.net|wix\.com|wixsite\.com)$/i],
  ['Weebly', /weebly/i],
  ['Duda', /multiscreensite\.com$/i],
  ['Webflow', /webflow\.com$/i],
  ['Google Sites', /googlehosted\.com$|ghs\.google\.com$/i],
  [
    'WordPress host',
    /(?:wpenginepowered|wpengine|wpeproxy|wordpress)\.com$|kinsta\.cloud$|wpdns\.site$/i,
  ],
  ['Pantheon (Drupal or WordPress)', /pantheon(?:site)?\.io$/i],
  ['Plone hosting', /ploud\.(?:net|app)$/i],
];

const EXACT_VENDOR_IPS: Readonly<Record<string, string>> = Object.freeze({
  '34.238.178.141': 'Apptegy',
  '104.17.71.73': 'Finalsite',
  '104.17.67.73': 'Finalsite',
  '104.17.68.73': 'Finalsite',
  '104.17.69.73': 'Finalsite',
  '104.17.70.73': 'Finalsite',
  '18.233.124.95': 'ParentSquare Smart Sites',
  '54.221.139.169': 'ParentSquare Smart Sites',
  '98.95.199.89': 'ParentSquare Smart Sites',
  '100.52.96.59': 'ParentSquare Smart Sites',
  '13.217.67.32': 'ParentSquare Smart Sites',
  '54.235.27.113': 'ParentSquare Smart Sites',
  '52.70.155.240': 'Streamline',
  '52.32.196.230': 'Streamline',
  '34.214.250.249': 'Streamline',
  '104.16.159.133': 'Edlio',
  '104.16.158.133': 'Edlio',
  '104.18.190.233': 'Edlio',
  '104.18.189.233': 'Edlio',
  '104.16.43.42': 'Edlio',
  '104.16.44.42': 'Edlio',
  '135.84.124.41': 'Granicus govAccess',
  '52.247.170.120': 'Granicus OpenCities',
  '172.66.3.8': 'Wix',
  '162.159.143.12': 'Wix',
  '23.236.62.147': 'Wix',
  '52.165.88.0': 'SchoolInSites',
  '20.84.236.215': 'SchoolInSites',
  '198.17.44.158': 'SOCS',
  '104.17.38.2': 'CMS4Schools',
  '104.17.39.2': 'CMS4Schools',
  '104.17.151.77': 'eSchoolView',
  '104.16.209.8': 'eSchoolView',
  '104.18.12.16': 'SharpSchool / CivicLive',
  '104.18.13.16': 'SharpSchool / CivicLive',
  '3.33.229.111': 'SchoolBlocks',
  '15.197.251.173': 'SchoolBlocks',
  '34.231.125.22': 'GovOffice',
  '44.205.215.204': 'GovOffice',
  '52.54.139.97': 'GovOffice',
  '34.197.185.231': 'GovOffice',
  '44.196.186.103': 'GovOffice',
  '69.16.237.158': 'Catalis',
  '69.16.237.57': 'Rural Water Impact',
  '98.129.145.194': 'ezTask (Texas counties)',
  '5.161.88.82': 'TownWeb',
  '23.101.118.145': 'MuniBit',
  '150.171.109.152': 'MuniBit',
  '150.171.109.153': 'MuniBit',
  '74.208.236.245': 'Florida CDD shared host',
  '104.232.38.112': 'CyberSchool',
  '172.64.146.52': 'CivicPlus Web Central',
  '104.18.41.204': 'CivicPlus Web Central',
  '172.64.153.196': 'CivicPlus Web Central',
  '104.18.34.60': 'CivicPlus Web Central',
  '72.11.158.19': 'CivicPlus Web Central',
  '72.11.158.20': 'CivicPlus Web Central',
  '20.114.211.29': 'CivicPlus Web Central',
  '162.221.183.17': 'Municode web',
  '104.26.10.55': 'Municipal CMS',
  '104.26.11.55': 'Municipal CMS',
  '172.67.74.177': 'Municipal CMS',
  '198.202.211.1': 'Webflow',
  '13.248.243.5': 'GoDaddy builder',
  '76.223.105.230': 'GoDaddy builder',
  '35.172.94.1': 'Duda',
  '100.24.208.97': 'Duda',
  '75.2.0.180': 'Duda',
  '99.83.169.22': 'Duda',
  // Revize dedicated edge IPs
  '99.83.171.248': 'Revize',
  '13.248.222.104': 'Revize',
  '75.2.20.73': 'Revize',
  '75.2.21.72': 'Revize',
  '76.223.92.197': 'Revize',
  '99.83.180.235': 'Revize',
  '3.33.137.210': 'Revize',
  '75.2.114.84': 'Revize',
  '75.2.118.107': 'Revize',
  '129.153.97.162': 'Revize',
  '129.153.208.86': 'Revize',
  '99.83.174.252': 'Revize',
  '15.197.135.109': 'Revize',
  '99.83.152.234': 'Revize',
  '75.2.68.86': 'Revize',
  // Verified regional & school CMS hosts
  '34.210.195.109': 'Catapult CMS',
  '35.163.125.69': 'Catapult CMS',
  '54.69.85.177': 'Catapult CMS',
  '52.154.57.236': 'Foxbright',
  '4.150.212.170': 'Foxbright',
  '64.236.66.23': 'Foxbright',
  '50.28.9.200': 'Shumaker',
  '104.198.152.237': 'ProudCity',
  '135.237.219.200': 'VC3 Drupal',
  '20.15.0.36': 'Govstack',
  '170.158.227.225': 'Digital Towpath',
  '72.46.51.223': 'Nebraska county WordPress',
  '54.236.70.72': 'Capital Region WordPress',
  '50.6.4.164': 'GMS and ReAlign',
  '208.109.247.37': 'SDS',
  '20.51.216.100': 'Firehouse Solutions',
});

const PREFIX_VENDOR_IPS: Readonly<Record<string, string>> = Object.freeze({
  '166.78.38.': 'ezTask',
  '89.106.200.': 'CivicPlus Web Central',
  '208.90.188.': 'CivicPlus Web Central',
  '208.90.189.': 'CivicPlus Web Central',
  '208.90.190.': 'CivicPlus Web Central',
  '208.90.191.': 'CivicPlus Web Central',
  '192.196.0.': 'CivicPlus Web Central',
  '96.45.82.': 'CivicPlus Web Central',
  '96.45.83.': 'CivicPlus Web Central',
  '207.38.72.': 'CivicPlus Web Central',
  '207.38.73.': 'CivicPlus Web Central',
  '207.38.74.': 'CivicPlus Web Central',
  '207.38.75.': 'CivicPlus Web Central',
  '207.38.76.': 'CivicPlus Web Central',
  '207.38.77.': 'CivicPlus Web Central',
  '207.38.78.': 'CivicPlus Web Central',
  '198.185.159.': 'Squarespace',
  '198.49.23.': 'Squarespace',
  '199.34.228.': 'Weebly',
  '185.230.63.': 'Wix',
  '141.193.213.': 'WordPress host',
  '23.185.0.': 'Pantheon (Drupal or WordPress)',
});

const CLOUDFLARE_IP_RE = /^(?:104\.(?:1[6-9]|2[0-7])\.|172\.(?:6[4-9]|7[01])\.)/;

function makeResult(vendor: string, category: VendorDnsCategory): VendorDnsClassification {
  return {
    vendor,
    category,
    refusesPlainFetch: REFUSING_PLAIN_FETCH_VENDORS.has(vendor),
    untrustedSitemapDates: SITEMAP_UNTRUSTED_DATE_VENDORS.has(vendor),
  };
}

/**
 * Direct canonical board-roster path(s) to probe before link-crawling for hosting vendors that
 * consistently publish governing boards at one fixed path (`/board-members`).
 */
export function vendorDirectBoardPaths(vendor: string, host?: string): readonly string[] {
  const lowerHost = (host ?? '').trim().toLowerCase();
  if (
    vendor === 'Streamline' ||
    vendor === 'Rural Water Impact' ||
    lowerHost.endsWith('.specialdistrict.org') ||
    lowerHost.endsWith('.specialdistrict.net') ||
    lowerHost.endsWith('.myruralwater.com') ||
    lowerHost.endsWith('.municipalimpact.com')
  ) {
    return ['/board-members'];
  }
  return [];
}

/**
 * Classifies a website's hosting vendor purely from its DNS CNAME and A records (both bare and
 * `www.` lookups combined). Never makes an HTTP request.
 */
export function classifyVendorByDns(records: {
  readonly cnames: readonly string[];
  readonly ips: readonly string[];
}): VendorDnsClassification {
  const cleanCnames = records.cnames.map((c) => c.trim().toLowerCase().replace(/\.+$/u, ''));
  for (const [vendor, pattern] of VENDOR_CNAME_RULES) {
    if (cleanCnames.some((c) => pattern.test(c))) {
      return makeResult(vendor, 'cms');
    }
  }

  const cleanIps = records.ips.map((ip) => ip.trim()).filter((ip) => ip !== '');
  for (const ip of cleanIps) {
    const parked = classifyParkedIp(ip);
    if (parked !== null) {
      return makeResult(`PARKED (${parked})`, 'parked');
    }
    if (isForwarderIp(ip)) {
      return makeResult('GoDaddy forward', 'forward');
    }
    const exact = EXACT_VENDOR_IPS[ip];
    if (exact !== undefined) {
      return makeResult(exact, 'cms');
    }
    const dot = ip.lastIndexOf('.');
    if (dot !== -1) {
      const prefix = ip.slice(0, dot + 1);
      const byPrefix = PREFIX_VENDOR_IPS[prefix];
      if (byPrefix !== undefined) {
        return makeResult(byPrefix, 'cms');
      }
    }
  }

  if (cleanIps.length === 0) {
    return makeResult('no DNS', 'no_dns');
  }
  if (cleanIps.some((ip) => CLOUDFLARE_IP_RE.test(ip))) {
    return makeResult('Cloudflare, unknown', 'cloudflare_unknown');
  }
  return makeResult('unknown', 'unknown');
}

/**
 * True when a vendor's plain HTTP visits should be skipped in favor of state files or secondary
 * publishers. Apptegy is explicitly allowed because the browser school-shell crawler reads it.
 */
export function vendorRefusesPlainFetch(vendor: string): boolean {
  return REFUSING_PLAIN_FETCH_VENDORS.has(vendor);
}

/**
 * Dedicated sitemap slug matcher for governing-body and school-board pages. Intentionally separate
 * from `directoryPath` / `rosterPath` so school and board slugs (`/school-board`,
 * `/board-of-directors`, `/BoardofEducation.aspx`, `/board-of-supervisors`) are admitted cleanly.
 */
const SITEMAP_BOARD_PATH_RE =
  /(?:^|\/)(?:(?:school[-_]?board|board[-_]?of[-_]?(?:education|directors|trustees|supervisors|commissioners|select(?:m[ae]n|persons?)|alder(?:m[ae]n|wom[ae]n|persons?)|school[-_]?directors)|boardofeducation|boardofdirectors|boardoftrustees|boardofsupervisors|boardofcommissioners|boardofalder(?:m[ae]n|persons?)|city[-_]?council|town[-_]?(?:council|board|trustees|supervisors)|village[-_]?(?:council|board|trustees)|borough[-_]?council|township[-_]?(?:board|committee|trustees|supervisors)|county[-_]?(?:commission|commissioners|board|council|supervisors|legislature)|common[-_]?council|select[-_]?board|governing[-_]?(?:board|body)|elected[-_]?officials|council[-_]?members|board[-_]?members|supervisors|trustees|commissioners|alder(?:m[ae]n|wom[ae]n|persons?)|mayor[-_]?(?:and[-_]?)?(?:council|alder(?:m[ae]n|wom[ae]n|persons?)|board))(?:[./_-]|$))/i;

const SITEMAP_BOARD_HARD_EXCLUDE_RE =
  /(?:^|\/)(?:news|blog|events?|calendar|agenda|minutes|packet|archive|20\d{2}\/\d{2}|jobs?|careers?|employment|bids?|rfp|historic|advisory|youth[-_]?council|student[-_]?board|foundation|policies|bylaws|handbook|login|signin|search|tag|category)\b/i;

const SITEMAP_BOARD_EXCLUDE_RE =
  /(?:^|\/)(?:news|blog|events?|calendar|agenda|minutes|packet|archive|20\d{2}\/\d{2}|jobs?|careers?|employment|bids?|rfp|planning[-_]?board|zoning|historic|parks?[-_]?(?:and[-_]?)?rec|library[-_]?board|advisory|youth[-_]?council|student[-_]?board|foundation|policies|bylaws|handbook|login|signin|search|tag|category)\b/i;

/** New England states where towns elect multiple local boards beyond the select board. */
export const NEW_ENGLAND_TOWN_STATES: ReadonlySet<string> = new Set(['CT', 'MA', 'ME', 'NH', 'VT']);

/**
 * URL-path patterns for town boards and offices that New England towns may elect.
 * MUST ONLY be matched when a town's verified elected-office list explicitly includes that kind;
 * never applied generically in states where these boards are appointed.
 */
export const ELECTED_BOARD_SITEMAP_PATTERNS: Readonly<Record<string, RegExp>> = Object.freeze({
  'select-board':
    /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?select(?:men|persons)|select[-_]?board|selectmen|town[-_]?(?:council|board))(?:[./_-]|$)/i,
  'planning-board':
    /(?:^|\/)(?:\d+\/)?(?:planning[-_]?(?:board|commission)|planning[-_]?and[-_]?zoning)(?:[./_-]|$)/i,
  'planning-zoning-commission':
    /(?:^|\/)(?:\d+\/)?(?:planning[-_]?(?:and[-_]?)?zoning(?:[-_]?commission)?)(?:[./_-]|$)/i,
  'library-trustees':
    /(?:^|\/)(?:\d+\/)?(?:(?:[a-z-]+[-_])?library[-_]?(?:board[-_]?of[-_]?)?trustees|board[-_]?of[-_]?library[-_]?trustees|library[-_]?board)(?:[./_-]|$)/i,
  'board-of-assessors':
    /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?assessors|assessors(?:[-_]?department)?|assessing)(?:[./_-]|$)/i,
  'board-of-health': /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?health|health[-_]?board)(?:[./_-]|$)/i,
  'parks-recreation':
    /(?:^|\/)(?:\d+\/)?(?:(?:board[-_]?of[-_]?)?parks?(?:[-_]?(?:and[-_]?)?rec(?:reation)?)?(?:[-_]?commission)?)(?:[./_-]|$)/i,
  'cemetery-commission':
    /(?:^|\/)(?:\d+\/)?(?:(?:trustees[-_]?of[-_]?(?:[a-z-]+[-_])?)?cemet(?:e|a)ry[-_]?(?:commission|trustees)|cemet(?:e|a)ry)(?:[./_-]|$)/i,
  'water-commission': /(?:^|\/)(?:\d+\/)?(?:water[-_]?(?:commission(?:ers)?|board))(?:[./_-]|$)/i,
  'sewer-commission':
    /(?:^|\/)(?:\d+\/)?(?:sewer[-_]?(?:commission(?:ers)?|board)|wpca)(?:[./_-]|$)/i,
  'water-sewer-commission':
    /(?:^|\/)(?:\d+\/)?(?:water[-_]?(?:and[-_]?)?sewer[-_]?(?:commission(?:ers)?|board))(?:[./_-]|$)/i,
  constables: /(?:^|\/)(?:\d+\/)?constables?(?:[./_-]|$)/i,
  moderator: /(?:^|\/)(?:\d+\/)?(?:town[-_]?)?moderator(?:[./_-]|$)/i,
  'board-of-finance':
    /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?finance|finance[-_]?board)(?:[./_-]|$)/i,
  'board-of-assessment-appeals':
    /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?assessment[-_]?appeals|assessment[-_]?appeals)(?:[./_-]|$)/i,
  'zoning-board-of-appeals':
    /(?:^|\/)(?:\d+\/)?(?:zoning[-_]?board[-_]?of[-_]?ap+eals|zba)(?:[./_-]|$)/i,
  'trustees-of-trust-funds':
    /(?:^|\/)(?:\d+\/)?(?:trustees[-_]?of[-_]?(?:the[-_]?)?trust[-_]?funds)(?:[./_-]|$)/i,
  'supervisors-of-the-checklist':
    /(?:^|\/)(?:\d+\/)?(?:supervisors[-_]?of[-_]?(?:the[-_]?)?checklist)(?:[./_-]|$)/i,
  'budget-committee':
    /(?:^|\/)(?:\d+\/)?(?:budget[-_]?committee|municipal[-_]?budget)(?:[./_-]|$)/i,
  'police-commission': /(?:^|\/)(?:\d+\/)?(?:police[-_]?commission(?:ers)?)(?:[./_-]|$)/i,
  'registrars-of-voters': /(?:^|\/)(?:\d+\/)?(?:registrars?[-_]?of[-_]?voters)(?:[./_-]|$)/i,
  'town-clerk': /(?:^|\/)(?:\d+\/)?(?:town[-_]?clerk)(?:[./_-]|$)/i,
  'town-treasurer': /(?:^|\/)(?:\d+\/)?(?:(?:town[-_]?)?treasurer)(?:[./_-]|$)/i,
  'tax-collector':
    /(?:^|\/)(?:\d+\/)?(?:tax[-_]?collector|collector[-_]?of[-_]?taxes)(?:[./_-]|$)/i,
  'school-board':
    /(?:^|\/)(?:\d+\/)?(?:(?:regional[-_]?|town[-_]?)?(?:school[-_]?(?:board|committee)|board[-_]?of[-_]?education|superintending[-_]?school[-_]?committee))(?:[./_-]|$)/i,
  auditors: /(?:^|\/)(?:\d+\/)?(?:town[-_]?)?auditors?(?:[./_-]|$)/i,
  listers: /(?:^|\/)(?:\d+\/)?(?:board[-_]?of[-_]?)?listers?(?:[./_-]|$)/i,
  'all-elected-boards':
    /(?:^|\/)(?:\d+\/)?(?:boards?[-_]?(?:and[-_]?)?(?:committees?|commissions?)|elected[-_]?(?:boards?|officials?|officers?)|town[-_]?(?:officers?|officials?))(?:[./_-]|$)/i,
  'all-elected-officers':
    /(?:^|\/)(?:\d+\/)?(?:elected[-_]?(?:officials?|officers?)|town[-_]?(?:officers?|officials?)|directory)(?:[./_-]|$)/i,
});

const ELECTED_BOARD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'planning-board': 'planning-board',
  'planning board': 'planning-board',
  'planning-commission': 'planning-board',
  'planning-zoning-commission': 'planning-zoning-commission',
  'planning and zoning commission': 'planning-zoning-commission',
  'library-trustees': 'library-trustees',
  'library trustees': 'library-trustees',
  'library-board': 'library-trustees',
  'library board': 'library-trustees',
  'board-of-assessors': 'board-of-assessors',
  assessors: 'board-of-assessors',
  assessor: 'board-of-assessors',
  'board-of-health': 'board-of-health',
  'health-board': 'board-of-health',
  'parks-recreation': 'parks-recreation',
  'parks-board': 'parks-recreation',
  'cemetery-commission': 'cemetery-commission',
  'cemetery-board': 'cemetery-commission',
  'cemetery trustees': 'cemetery-commission',
  'water-commission': 'water-commission',
  'water-district-board': 'water-commission',
  'sewer-commission': 'sewer-commission',
  'water-sewer-commission': 'water-sewer-commission',
  'water or sewer commissioners': 'water-sewer-commission',
  constables: 'constables',
  constable: 'constables',
  moderator: 'moderator',
  'board-of-finance': 'board-of-finance',
  'board of finance': 'board-of-finance',
  'finance-board': 'board-of-finance',
  'board-of-assessment-appeals': 'board-of-assessment-appeals',
  'board of assessment appeals': 'board-of-assessment-appeals',
  'zoning-board-of-appeals': 'zoning-board-of-appeals',
  'zoning board of appeals': 'zoning-board-of-appeals',
  'trustees-of-trust-funds': 'trustees-of-trust-funds',
  'trustees of trust funds': 'trustees-of-trust-funds',
  'supervisors-of-the-checklist': 'supervisors-of-the-checklist',
  'supervisors of the checklist': 'supervisors-of-the-checklist',
  'budget-committee': 'budget-committee',
  'budget committee': 'budget-committee',
  'police-commission': 'police-commission',
  'police commission': 'police-commission',
  'registrars-of-voters': 'registrars-of-voters',
  'registrars of voters': 'registrars-of-voters',
  'select-board': 'select-board',
  'select board': 'select-board',
  selectmen: 'select-board',
  'town-council': 'select-board',
  'town-clerk': 'town-clerk',
  'town clerk': 'town-clerk',
  'town-treasurer': 'town-treasurer',
  treasurer: 'town-treasurer',
  'tax-collector': 'tax-collector',
  'tax collector': 'tax-collector',
  'school-board': 'school-board',
  'school committee': 'school-board',
  auditors: 'auditors',
  listers: 'listers',
  'all-elected-boards': 'all-elected-boards',
  'all-elected-officers': 'all-elected-officers',
});

/** Normalizes a town board label or office type ID to a canonical elected-board kind, or null. */
export function normalizeElectedBoardKind(raw: string): string | null {
  const lower = raw.trim().toLowerCase().replace(/\s+/gu, ' ');
  if (lower in ELECTED_BOARD_SITEMAP_PATTERNS) return lower;
  return ELECTED_BOARD_ALIASES[lower] ?? null;
}

/** True when a sitemap URL path looks like a governing-body or school-board roster page. */
export function isBoardSitemapPath(urlOrPath: string): boolean {
  let pathname = urlOrPath;
  if (urlOrPath.includes('://')) {
    try {
      pathname = new URL(urlOrPath).pathname;
    } catch {
      return false;
    }
  }
  const normalized = pathname.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
  if (SITEMAP_BOARD_EXCLUDE_RE.test(normalized)) return false;
  return SITEMAP_BOARD_PATH_RE.test(normalized);
}

/**
 * Matches a sitemap URL path against a town's verified list of elected boards/offices.
 * Strictly bound to `electedBoardKinds`: appointed boards not in the town's list are never matched.
 */
export function isElectedBoardSitemapPath(
  urlOrPath: string,
  electedBoardKinds: readonly string[],
): string | null {
  if (electedBoardKinds.length === 0) return null;
  let pathname = urlOrPath;
  if (urlOrPath.includes('://')) {
    try {
      pathname = new URL(urlOrPath).pathname;
    } catch {
      return null;
    }
  }
  const normalized = pathname.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
  if (SITEMAP_BOARD_HARD_EXCLUDE_RE.test(normalized)) return null;
  for (const rawKind of electedBoardKinds) {
    const kind = normalizeElectedBoardKind(rawKind);
    if (kind === null) continue;
    const pattern = ELECTED_BOARD_SITEMAP_PATTERNS[kind];
    if (pattern !== undefined && pattern.test(normalized)) {
      return kind;
    }
  }
  return null;
}

/**
 * Extracts child sitemap URLs from a `<sitemapindex>` XML document on the same site host,
 * prioritizing page sitemaps (`page-sitemap`, `pages`, `sitemap-1`) over post/category/tag maps.
 */
export function extractSitemapIndexUrls(xml: string, siteHost: string): readonly string[] {
  const cleanSiteHost = siteHost
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  if (cleanSiteHost === '' || xml.trim() === '' || !/<sitemapindex\b/i.test(xml)) return [];

  const $ = load(xml, { xmlMode: true });
  const candidates: { url: string; priority: number }[] = [];
  const seen = new Set<string>();

  $('sitemap > loc').each((_, el) => {
    const loc = $(el).text().trim();
    if (loc === '') return;
    let parsed: URL;
    try {
      parsed = new URL(loc);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    if (host !== cleanSiteHost) return;
    parsed.protocol = 'https:';
    parsed.hash = '';
    const canonical = parsed.href;
    if (seen.has(canonical)) return;
    seen.add(canonical);

    const pathLower = parsed.pathname.toLowerCase();
    const isSkip =
      /(?:post[-_]|news|event|calendar|category|tag|author|attachment|media|image)/i.test(
        pathLower,
      );
    const isPage = /(?:page[-_]?sitemap|pages\.xml|sitemap[-_]?1\.xml|main[-_]?sitemap)/i.test(
      pathLower,
    );
    const priority = isPage ? 0 : isSkip ? 2 : 1;
    candidates.push({ url: canonical, priority });
  });

  return candidates
    .filter((c) => c.priority < 2)
    .sort((a, b) => a.priority - b.priority)
    .map((c) => c.url);
}

export type SitemapBoardCandidate = {
  readonly url: string;
  /** ISO date `YYYY-MM-DD` when present and trusted for this vendor; null otherwise. */
  readonly lastmod: string | null;
  /** Matched elected board kind when admitted via a town's verified elected-board allowlist. */
  readonly boardKind?: string;
};

export type ExtractBoardSitemapOptions = {
  /** Verified elected board kinds for this specific town (used for New England towns). */
  readonly electedBoardKinds?: readonly string[];
};

/**
 * Extracts candidate governing-body / school-board page URLs from an XML sitemap.
 * Uses sitemaps to discover board pages and signal updates — never to skip periodic reads.
 * Suppresses untrusted `<lastmod>` values for vendors known to stamp uniform or missing dates.
 * When `opts.electedBoardKinds` is supplied, also admits town board pages matching ONLY those
 * explicitly elected kinds.
 */
export function extractBoardSitemapUrls(
  xml: string,
  siteHost: string,
  vendor?: string | null,
  opts?: ExtractBoardSitemapOptions,
): readonly SitemapBoardCandidate[] {
  const cleanSiteHost = siteHost
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  if (cleanSiteHost === '' || xml.trim() === '') return [];

  const electedKinds = opts?.electedBoardKinds ?? [];
  const $ = load(xml, { xmlMode: true });
  const raw: { url: string; lastmod: string | null; boardKind?: string }[] = [];
  const seen = new Set<string>();
  const allLastmods = new Set<string>();
  let totalUrls = 0;

  $('url').each((_, el) => {
    totalUrls += 1;
    const loc = $(el).find('loc').first().text().trim();
    const rawMod = $(el).find('lastmod').first().text().trim();
    const modDate = /^\d{4}-\d{2}-\d{2}/.exec(rawMod)?.[0] ?? null;
    if (modDate !== null) allLastmods.add(modDate);

    if (loc === '') return;
    let parsed: URL;
    try {
      parsed = new URL(loc);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    if (host !== cleanSiteHost) return;

    const matchedKind = isElectedBoardSitemapPath(parsed.pathname, electedKinds);
    if (matchedKind === null && !isBoardSitemapPath(parsed.pathname)) return;

    parsed.protocol = 'https:';
    parsed.hash = '';
    const canonical = parsed.href;
    if (seen.has(canonical)) return;
    seen.add(canonical);
    raw.push({
      url: canonical,
      lastmod: modDate,
      ...(matchedKind !== null ? { boardKind: matchedKind } : {}),
    });
  });

  const uniformSingleDate = totalUrls >= 5 && allLastmods.size === 1;
  const untrustedDates =
    uniformSingleDate || (vendor != null && SITEMAP_UNTRUSTED_DATE_VENDORS.has(vendor));

  return raw.map((item) => ({
    url: item.url,
    lastmod: untrustedDates ? null : item.lastmod,
    ...(item.boardKind !== undefined ? { boardKind: item.boardKind } : {}),
  }));
}

const BROWSER_CHALLENGE_HTML_RE =
  /checking your browser|just a moment\.\.\.|attention required!\s*\|\s*cloudflare|enable javascript and cookies to continue|cf-browser-verification|verify you are human/i;

/** True when an HTML response is a browser/bot challenge interstitial even with HTTP status 200. */
export function isBrowserChallengeHtml(html: string): boolean {
  if (html.trim() === '') return false;
  return BROWSER_CHALLENGE_HTML_RE.test(html);
}

const NE_SECTION_START_RE =
  /^(?:(?:board|commission|committee|council|current)\s+)?(?:members|trustees|supervisors|commissioners|elected\s+(?:officials|officers)|officers)\b/i;
const NE_SECTION_STOP_RE =
  /^(?:contact\s+us|contact\s+information|overview|meetings?|agendas?|minutes|documents?|forms?|related\s+links|staff\s+contacts?|quick\s+links|calendar)\b/i;
const NE_NON_VOTING_ROLE_RE =
  /\b(?:alternate|alt\.?|representative|rep\.?|recording\s+secretary|secretary|staff\s+liaison|liaison|superintendent|administrative\s+assistant|clerk\s+to\s+the\s+board|board\s+clerk|ex[- ]officio|student\s+rep)\b/i;
const NE_VACANT_RE = /\b(?:vacant|vacancy|open\s+seat|unfilled)\b/i;
const NE_CONTACT_STRIP_RE =
  /\S+@\S+|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{3}[-.\s]\d{4}\b|\b(?:p\.?\s*o\.?\s*box|po\s+box)\s+\d+\b|\b\d{1,5}\s+[A-Za-z0-9.'#-]+\s+(?:st|street|rd|road|ave|avenue|dr|drive|ln|lane|way|ct|court|circle|blvd|hwy|route)\b.*/giu;

export type NewEnglandBoardMember = {
  readonly name: string;
  readonly role: string | null;
  readonly termEndYear: number | null;
};

export type NewEnglandBoardSectionParse = {
  readonly currentMembers: readonly NewEnglandBoardMember[];
  readonly heldExpiredCount: number;
  readonly skippedNonVotingCount: number;
  readonly vacantCount: number;
  readonly browserChallenge: boolean;
};

/**
 * Parses a New England town or school-union board HTML page into contact-free member entries:
 * - Stops immediately if `isBrowserChallengeHtml(html)` triggers (even on HTTP 200).
 * - When `targetHeading` is given (e.g. Maine town page `School Committee` / `School Board` or a
 *   multi-board union page), reads only the block under that heading until the next heading.
 * - Otherwise reads from `Members` / `Board Members` / `Commission Members` / `Trustees` down to
 *   `Contact Us` / `Overview` / `Meetings`.
 * - Joins split 4-digit years (`202 8` -> `2028`), strips private phones/emails/home addresses,
 *   drops alternates/representatives/secretaries, counts printed vacancies, and holds back any
 *   member whose printed term end year is strictly before `readYear` (default 2027, holding 2026
 *   and earlier).
 */
export function parseNewEnglandBoardSectionHtml(
  html: string,
  opts: {
    readonly readYear?: number;
    readonly targetHeading?: RegExp;
  } = {},
): NewEnglandBoardSectionParse {
  if (isBrowserChallengeHtml(html)) {
    return {
      currentMembers: [],
      heldExpiredCount: 0,
      skippedNonVotingCount: 0,
      vacantCount: 0,
      browserChallenge: true,
    };
  }
  const readYear = opts.readYear ?? 2027;
  const $ = load(html);
  $('script, style, nav, footer, noscript, template').remove();

  const lines: string[] = [];
  $('h1, h2, h3, h4, h5, h6, tr, li, p, dt, dd').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .find('th, td')
        .map((__, td) => $(td).text().replace(/\s+/gu, ' ').trim())
        .get()
        .filter(Boolean);
      if (cells.length > 0) lines.push(cells.join(' | '));
      return;
    }
    if ($(el).parents('tr').length > 0) return;
    const txt = $(el).text().replace(/\s+/gu, ' ').trim();
    if (txt !== '') {
      const marker = /^h[1-6]$/.test(tag) ? `##HEADING## ${txt}` : txt;
      lines.push(marker);
    }
  });

  // Slice to the target section.
  let inSection = false;
  const sectionLines: string[] = [];
  for (const rawLine of lines) {
    const isHeading = rawLine.startsWith('##HEADING## ');
    const text = isHeading ? rawLine.slice('##HEADING## '.length).trim() : rawLine;
    if (opts.targetHeading !== undefined) {
      if (isHeading && opts.targetHeading.test(text)) {
        inSection = true;
        continue;
      }
      if (inSection && isHeading) {
        break;
      }
      if (inSection) sectionLines.push(text);
    } else {
      if (isHeading && NE_SECTION_START_RE.test(text)) {
        inSection = true;
        continue;
      }
      if (inSection && isHeading && NE_SECTION_STOP_RE.test(text)) {
        break;
      }
      if (inSection) sectionLines.push(text);
    }
  }

  const currentMembers: NewEnglandBoardMember[] = [];
  const seenNames = new Set<string>();
  let heldExpiredCount = 0;
  let skippedNonVotingCount = 0;
  let vacantCount = 0;

  for (const rawLine of sectionLines) {
    // Repair split 4-digit years such as "202 8" -> "2028".
    const repaired = rawLine.replace(/\b(20\d)\s+(\d)\b/gu, '$1$2');
    if (NE_VACANT_RE.test(repaired)) {
      vacantCount += 1;
      continue;
    }
    if (NE_NON_VOTING_ROLE_RE.test(repaired)) {
      skippedNonVotingCount += 1;
      continue;
    }

    const yearMatches = [...repaired.matchAll(/\b(20[1-3]\d)\b/gu)].map((m) => Number(m[1]));
    const termEndYear =
      yearMatches.length > 0 ? (yearMatches[yearMatches.length - 1] ?? null) : null;
    if (termEndYear !== null && termEndYear < readYear) {
      heldExpiredCount += 1;
      continue;
    }

    const roleMatch =
      /\b(chair(?:man|person|woman)?|vice\s+chair(?:man|person|woman)?|president|vice\s+president|clerk|treasurer|member|trustee|supervisor|commissioner|select(?:man|person|woman))\b/iu.exec(
        repaired,
      );
    const role = roleMatch?.[1] ?? null;

    // Strip contact details, term labels, dates, and roles to isolate the person name.
    const candidate = repaired
      .replace(NE_CONTACT_STRIP_RE, ' ')
      .replace(/\b(?:term\s*(?:ends?|expires?|exp\.?)?|expires?|ending|through|thru)\b.*$/iu, ' ')
      .replace(
        /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*\d{0,2},?\s*20\d{2}\b/giu,
        ' ',
      )
      .replace(/\b20\d{2}(?:\s*[-–—/]\s*20\d{2})?\b/gu, ' ')
      .replace(/\|.*$/u, ' ')
      .replace(
        /\b(?:chair(?:man|person|woman)?|vice\s+chair(?:man|person|woman)?|president|vice\s+president|member|trustee|supervisor|commissioner|select(?:man|person|woman))\b/giu,
        ' ',
      )
      .replace(/[-–—:,()]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();

    if (candidate === '' || looksPersonal(candidate) || /\d/u.test(candidate)) continue;
    const wordsList = candidate.split(' ').filter(Boolean);
    if (wordsList.length < 2 || wordsList.length > 5) continue;
    if (wordsList[wordsList.length - 1]?.replace(/\.$/u, '').length === 1) continue;
    if (!wordsList.every((w) => /^[A-Z][A-Za-z'’.-]*$|^(?:de|del|la|le|van|von|st\.?)$/u.test(w))) {
      continue;
    }
    const key = candidate.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    currentMembers.push({ name: candidate, role, termEndYear });
  }

  return {
    currentMembers,
    heldExpiredCount,
    skippedNonVotingCount,
    vacantCount,
    browserChallenge: false,
  };
}

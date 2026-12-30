// Guard against hijacked, expired, parked, gambling/casino, and foreign-spam domains and pages
// in local-government website discovery and directory ingestion.
import { load } from 'cheerio';

export type SuspiciousReason =
  'gambling_spam' | 'adult_content' | 'parked_domain' | 'foreign_spam' | 'non_us_tld';

export type SuspiciousVerdict = {
  readonly suspicious: true;
  readonly reason: SuspiciousReason;
  readonly detail: string;
};

/** Official US public-sector TLDs exempt from heuristic hostname-keyword rejections. */
const US_PUBLIC_TLD = /\.(?:gov|mil|us|edu)$/iu;

/** Known domain-parking, expired-domain auction, and broker hosts. */
const PARKED_HOST_SUFFIXES: readonly string[] = [
  'sedoparking.com',
  'sedo.com',
  'bodis.com',
  'parkingcrew.net',
  'hugedomains.com',
  'dan.com',
  'afternic.com',
  'buydomains.com',
  'domainmarket.com',
  'sav.com',
  'epik.com',
  'uniregistry.com',
  'parklogic.com',
  'above.com',
  'domainnameshop.com',
  'brandbucket.com',
  'squadhelp.com',
  'unstoppabledomains.com',
  'mediaoptions.com',
  'spotcow.com',
  'citydirect.com',
  'cashparking.com',
  'dropcatch.com',
  'gname-dns.com',
  'renewyourname.net',
];

/** Exact IPv4 addresses known to serve domain-for-sale / parking landers. */
export const PARKED_SALE_PAGE_IPS: Readonly<Record<string, string>> = Object.freeze({
  '99.83.224.181': 'GoDaddy lander',
  '166.117.53.61': 'GoDaddy lander',
  '54.243.117.197': 'HugeDomains',
  '13.223.25.84': 'HugeDomains',
  '208.91.197.27': 'Network Solutions',
  '3.33.130.190': 'GoDaddy sale page',
  '15.197.148.33': 'GoDaddy sale page',
  '13.248.169.48': 'GoDaddy sale page',
  '76.223.54.146': 'GoDaddy sale page',
  '76.223.67.189': 'GoDaddy sale page',
  '13.248.213.45': 'GoDaddy sale page',
});

/** IPv4 `/24` prefixes known to serve domain-parking landers. */
export const PARKED_SALE_PAGE_PREFIXES: Readonly<Record<string, string>> = Object.freeze({
  '103.224.182.': 'Trellian',
});

/** IPv4 addresses of GoDaddy HTTP-forwarding relays whose real destination sits behind a redirect. */
export const FORWARDER_IPS: ReadonlySet<string> = new Set(['15.197.225.128', '3.33.251.168']);

/** Returns the parking provider label when an IPv4 address belongs to a known domain-sale lander. */
export function classifyParkedIp(ip: string): string | null {
  const trimmed = ip.trim();
  const exact = PARKED_SALE_PAGE_IPS[trimmed];
  if (exact !== undefined) return exact;
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot === -1) return null;
  const prefix = trimmed.slice(0, lastDot + 1);
  return PARKED_SALE_PAGE_PREFIXES[prefix] ?? null;
}

const EXPIRED_NS_RE = /(?:^|[.-])(?:expired|pendingrenewaldeletion|verification-hold)(?:[.-]|$)/iu;

/**
 * Returns the domain-seller or expired-parking label when a nameserver hostname belongs to a
 * known domain broker, parking network, or expired-domain hold zone; null otherwise.
 */
export function classifySellerNameserver(nameserver: string): string | null {
  const host = nameserver.trim().toLowerCase().replace(/\.+$/u, '');
  if (host === '') return null;
  for (const suffix of PARKED_HOST_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return suffix;
    }
  }
  if (EXPIRED_NS_RE.test(host)) {
    return 'expired-nameserver';
  }
  return null;
}

/** True when an IPv4 address is a GoDaddy domain-forwarding relay. */
export function isForwarderIp(ip: string): boolean {
  return FORWARDER_IPS.has(ip.trim());
}

/** Foreign ccTLDs and spam-heavy generic TLDs never used by US local governments. */
const NON_US_OR_SPAM_TLDS: ReadonlySet<string> = new Set([
  'bet',
  'casino',
  'poker',
  'lotto',
  'xyz',
  'top',
  'click',
  'icu',
  'cyou',
  'buzz',
  'vip',
  'win',
  'loan',
  'gq',
  'tk',
  'ml',
  'ga',
  'cf',
  'id',
  'cn',
  'ru',
  'tr',
  'vn',
  'th',
  'ph',
  'br',
  'pk',
  'bd',
  'ng',
  'ua',
  'kz',
  'by',
]);

/** Gambling, online casino, sportsbook, and numbered betting mirror patterns in hostnames. */
const GAMBLING_HOST_RE =
  /(?:^|[.-])(?:casino|poker|sportsbook|sbobet|slot(?:s|gacor\d*|\d+)|[a-z0-9]*demoslot[a-z0-9]*|gacor\d*|[a-z0-9]*togel\d*|judi\d*|maxwin\d*|jackpot|roulette|baccarat|betting|wager|1xbet|betpipo\d*|bet\d+|bet[a-z]{2,12}\d+|[a-z]{2,12}bet\d+)(?:$|[.-])/iu;

/** Hijacked Indonesian/foreign-agency spam hostname prefixes seen on expired US district domains. */
const FOREIGN_SPAM_HOST_RE =
  /(?:^|[.-])(?:disdik[a-z]{3,}|dinkes[a-z]{3,}|pemkab[a-z]{3,}|pemkot[a-z]{3,}|bappeda[a-z]{3,}|kominfo[a-z]{3,}|kemen[a-z]{3,}|linkalternatif|situs(?:slot|judi|togel|gacor)|daftar(?:slot|judi|togel))/iu;

/** Parked/for-sale domain phrases in HTML title, headings, or visible body text. */
const PARKED_PAGE_RE =
  /\b(?:this\s+domain\s+(?:name\s+)?is\s+for\s+sale|domain\s+name\s+is\s+for\s+sale|buy\s+this\s+domain|inquire\s+about\s+this\s+domain|make\s+an\s+offer\s+on\s+this\s+domain|this\s+website\s+is\s+for\s+sale|hugedomains\.com|sedo\s+domain\s+parking|parked\s+free,?\s+courtesy\s+of|domain\s+has\s+expired|renew\s+this\s+domain|afternic\.com|dan\.com\s+buyer\s+protection)\b/iu;

/** Online gambling, slot, and sportsbook spam markers in HTML content. */
const GAMBLING_PAGE_RE =
  /\b(?:slot\s+gacor|judi\s+online|situs\s+slot|situs\s+judi|togel\s+online|bandar\s+togel|daftar\s+slot|link\s+alternatif|pragmatic\s+play|bonus\s+new\s+member|deposit\s+pulsa|online\s+casino|live\s+casino|sports\s+betting|rtp\s+live\s+slot|betpipo|sbobet|maxwin)\b/iu;

/** Adult-content markers seen on expired municipal domains hijacked for pornography or escort spam. */
const ADULT_PAGE_RE =
  /\b(?:free\s+porn|porn\s+videos?|pornhub|xvideos|xnxx|xxx\s+videos?|adult\s+videos?|live\s+sex\s+cams?|sex\s+cams?|cam\s+girls?|escort\s+services?|hardcore\s+porn|amateur\s+porn|hentai\s+videos?|onlyfans\s+leaks?|nude\s+girls?)\b/iu;

/** Foreign non-English language codes that indicate hijacked spam when civic terms are absent. */
const FOREIGN_SPAM_LANGS: ReadonlySet<string> = new Set([
  'id',
  'tr',
  'vi',
  'th',
  'ru',
  'zh',
  'zh-cn',
  'zh-tw',
  'ar',
  'fa',
  'uk',
  'kk',
]);

/** Basic US civic markers that appear on genuine municipal, county, school, or special-district pages. */
const CIVIC_MARKER_RE =
  /\b(?:district|county|city|town|village|township|borough|board\s+of\s+(?:directors|trustees|supervisors|commissioners|education)|fire\s+(?:protection|department|rescue)|water\s+(?:and\s+sanitation|district)|hospital\s+district|health\s+service\s+district|public\s+schools|school\s+district|municipality|government|agendas?|minutes|ordinances?)\b/iu;

/** Government-specific terms expected on a moved or redirected official local government landing page. */
const GOVERNMENT_WORD_RE =
  /\b(?:government|municipality|municipal|city\s+(?:of|hall|council|clerk|government|manager)|town\s+(?:of|hall|clerk|board|council|meeting|selectmen|government)|village\s+(?:of|hall|clerk|board|council|trustees|government)|borough\s+(?:of|hall|council|clerk|government)|township\s+(?:of|hall|clerk|board|supervisors|trustees|government)|county\s+(?:of|government|commissioners|board|clerk|courthouse|council|supervisors)|parish\s+(?:of|government|council)|school\s+district|public\s+schools|fire\s+(?:district|protection|department|rescue)|water\s+(?:district|and\s+sanitation|authority)|sanitary\s+district|sewer\s+district|park\s+district|library\s+district|hospital\s+district|health\s+(?:service\s+)?district|conservation\s+district|special\s+district|utility\s+district|transit\s+authority|housing\s+authority|board\s+of\s+(?:directors|trustees|supervisors|commissioners|education|selectmen|aldermen)|selectboard|city\s+council|town\s+council|village\s+board|mayor|town\s+meeting|ordinances?|bylaws?|agendas?|minutes|public\s+(?:works|notices?|records?)|official\s+(?:website|site))\b/iu;

const META_REFRESH_RE =
  /<meta[^>]+http-equiv\s*=\s*['"]?refresh['"]?[^>]+content\s*=\s*['"][^'"]*?url\s*=\s*([^'"\s;>]+)/giu;
const JS_LOCATION_REDIRECT_RE =
  /\b(?:window\.)?location(?:\.(?:href|replace|assign))?\s*(?:=\s*|\(\s*)['"]([^'"\s]+)['"]/giu;
const LANDER_PATH_RE = /^\/lander(?:[/?#]|$)/iu;

const NON_LATIN_SCRIPT_RE = /[\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF]/gu;

/** True when `hostOrUrl` ends with an official US public-sector TLD (`.gov`, `.mil`, `.us`, `.edu`). */
export function isUsPublicTld(hostOrUrl: string): boolean {
  const host = extractHostname(hostOrUrl);
  return host !== null && US_PUBLIC_TLD.test(host);
}

/** Extracts target URLs from HTML meta-refresh and inline JavaScript location redirects. */
export function extractClientRedirectTargets(html: string): readonly string[] {
  const targets: string[] = [];
  for (const pattern of [META_REFRESH_RE, JS_LOCATION_REDIRECT_RE]) {
    pattern.lastIndex = 0;
    let match = pattern.exec(html);
    while (match !== null) {
      const target = (match[1] ?? '').trim();
      if (target !== '') targets.push(target);
      match = pattern.exec(html);
    }
  }
  return targets;
}

function isLanderTarget(target: string): boolean {
  if (LANDER_PATH_RE.test(target)) return true;
  if (target.includes('://')) {
    try {
      return LANDER_PATH_RE.test(new URL(target).pathname);
    } catch {
      return false;
    }
  }
  return false;
}

/** True when an HTML document contains at least one government-specific word in title, headings, or body. */
export function hasGovernmentWord(html: string): boolean {
  if (html.trim() === '') return false;
  const $ = load(html);
  const title = $('title').first().text().replace(/\s+/gu, ' ').trim();
  const headings = $('h1, h2')
    .map((_, el) => $(el).text().replace(/\s+/gu, ' ').trim())
    .get()
    .join(' ');
  const metaDesc = ($('meta[name="description"]').attr('content') ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  const bodySample = $('body').text().replace(/\s+/gu, ' ').trim().slice(0, 8000);
  const combined = `${title} ${headings} ${metaDesc} ${bodySample}`.trim();
  return GOVERNMENT_WORD_RE.test(combined);
}

function extractHostname(hostOrUrl: string): string | null {
  const trimmed = hostOrUrl.trim().toLowerCase();
  if (trimmed === '') return null;
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  const bare = trimmed.split(/[/?#]/u, 1)[0] ?? '';
  return bare.replace(/:\d+$/u, '') || null;
}

/**
 * Classifies a hostname or URL as a hijacked, parked, gambling, or foreign-spam domain.
 * Returns null for clean civic and standard US domains.
 */
export function classifySuspiciousDomain(hostOrUrl: string): SuspiciousVerdict | null {
  const host = extractHostname(hostOrUrl);
  if (host === null) return null;

  for (const suffix of PARKED_HOST_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return { suspicious: true, reason: 'parked_domain', detail: `parked host ${suffix}` };
    }
  }

  if (US_PUBLIC_TLD.test(host)) return null;

  const tld = host.split('.').at(-1) ?? '';
  if (NON_US_OR_SPAM_TLDS.has(tld)) {
    return { suspicious: true, reason: 'non_us_tld', detail: `disallowed TLD .${tld}` };
  }

  if (GAMBLING_HOST_RE.test(host)) {
    return { suspicious: true, reason: 'gambling_spam', detail: `gambling hostname ${host}` };
  }

  if (FOREIGN_SPAM_HOST_RE.test(host)) {
    return { suspicious: true, reason: 'foreign_spam', detail: `foreign spam hostname ${host}` };
  }

  return null;
}

/** True when `hostOrUrl` matches a hijacked, parked, gambling, or foreign-spam domain. */
export function isSuspiciousDomain(hostOrUrl: string): boolean {
  return classifySuspiciousDomain(hostOrUrl) !== null;
}

/**
 * Classifies an HTML document as a parked/for-sale, gambling/casino spam, or hijacked
 * foreign-language page. Returns null for clean civic pages.
 */
export function classifySuspiciousPage(html: string): SuspiciousVerdict | null {
  if (html.trim() === '') return null;
  for (const target of extractClientRedirectTargets(html)) {
    if (isLanderTarget(target)) {
      return {
        suspicious: true,
        reason: 'parked_domain',
        detail: 'redirect to domain parking lander',
      };
    }
    if (target.includes('://')) {
      const targetVerdict = classifySuspiciousDomain(target);
      if (targetVerdict !== null) return targetVerdict;
    }
  }
  const $ = load(html);
  const lang = ($('html').attr('lang') ?? '').trim().toLowerCase();
  const title = $('title').first().text().replace(/\s+/gu, ' ').trim();
  const h1 = $('h1').first().text().replace(/\s+/gu, ' ').trim();
  const metaDesc = ($('meta[name="description"]').attr('content') ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  const bodySample = $('body').text().replace(/\s+/gu, ' ').trim().slice(0, 6000);
  const headText = `${title} ${h1} ${metaDesc}`.trim();
  const combined = `${headText} ${bodySample}`.trim();

  if (PARKED_PAGE_RE.test(combined)) {
    return { suspicious: true, reason: 'parked_domain', detail: 'parked or for-sale domain page' };
  }

  if (GAMBLING_PAGE_RE.test(combined)) {
    return { suspicious: true, reason: 'gambling_spam', detail: 'gambling or slot spam content' };
  }

  if (ADULT_PAGE_RE.test(combined) && !CIVIC_MARKER_RE.test(combined)) {
    return {
      suspicious: true,
      reason: 'adult_content',
      detail: 'adult content on hijacked domain',
    };
  }

  if (headText !== '') {
    const nonLatinMatches = headText.match(NON_LATIN_SCRIPT_RE);
    const nonLatinRatio = (nonLatinMatches?.length ?? 0) / Math.max(1, headText.length);
    if (nonLatinRatio >= 0.25 && !CIVIC_MARKER_RE.test(combined)) {
      return {
        suspicious: true,
        reason: 'foreign_spam',
        detail: 'non-Latin hijacked page without civic identity',
      };
    }
  }

  if (lang !== '' && FOREIGN_SPAM_LANGS.has(lang) && !CIVIC_MARKER_RE.test(combined)) {
    return {
      suspicious: true,
      reason: 'foreign_spam',
      detail: `foreign page lang="${lang}" without US civic identity`,
    };
  }

  return null;
}

/** True when `html` matches a parked, gambling, or hijacked foreign-spam page. */
export function isSuspiciousPage(html: string): boolean {
  return classifySuspiciousPage(html) !== null;
}

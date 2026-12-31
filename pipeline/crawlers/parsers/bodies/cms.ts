// Pure host/HTML CMS family detection for body-page parser root-cause aggregation.
// Privacy-safe: returns only canonical CMS family tokens, never hostnames or URLs.

export const CMS_FAMILIES = [
  'CivicPlus',
  'Revize',
  'Granicus',
  'BoardDocs',
  'Simbli',
  'WordPress',
  'TownWeb',
  'Finalsite',
  'ParentSquare',
  'RuralWaterImpact',
  'WebsiteBuilder',
  'Other',
] as const;

export type CmsFamily = (typeof CMS_FAMILIES)[number];

const TOKEN_BY_FAMILY: Readonly<Record<CmsFamily, string>> = Object.freeze({
  CivicPlus: 'civicplus',
  Revize: 'revize',
  Granicus: 'granicus',
  BoardDocs: 'boarddocs',
  Simbli: 'simbli',
  WordPress: 'wordpress',
  TownWeb: 'townweb',
  Finalsite: 'finalsite',
  ParentSquare: 'parentsquare',
  RuralWaterImpact: 'ruralwaterimpact',
  WebsiteBuilder: 'websitebuilder',
  Other: 'other',
});

const FAMILY_BY_TOKEN: Readonly<Record<string, CmsFamily>> = Object.freeze(
  Object.fromEntries(CMS_FAMILIES.map((family) => [TOKEN_BY_FAMILY[family], family])),
);

/** Lowercase snake-safe token for structured stage diagnostic counters. */
export function cmsFamilyToken(family: CmsFamily): string {
  return TOKEN_BY_FAMILY[family];
}

/** Resolves a lowercase token (or platform name) to a canonical CMS family, or null. */
export function cmsFamilyFromToken(token: string): CmsFamily | null {
  const lower = token.trim().toLowerCase();
  if (lower === 'legistar' || lower === 'govaccess') return 'Granicus';
  return FAMILY_BY_TOKEN[lower] ?? null;
}

const CIVICPLUS_URL = /\/(?:directory\.aspx|agendacenter|documentcenter|civicalerts|formcenter)\b/i;
const CIVICPLUS_HTML =
  /civicplus|civicengage|\/directory\.aspx\?(?:[^"'\s]*&)?eid=|cp-component|modulecontentnew|class=["'][^"']*\b(?:widgetBody|widgetStaffDirectory|fr-view)\b/i;
const REVIZE_URL = /(?:^|\.)revize\.com$|\/revize\//i;
const REVIZE_HTML =
  /website\s+by\s+revize|powered\s+by\s+revize|revize\.com|\/revize\/|\brz[-_](?:card|btn|nav|widget|container|header|block-edit|business-desc|bus-readmore)\b|RZ\.module\b/i;
const GRANICUS_URL = /(?:^|\.)(?:granicus|legistar|iqm2|swagit)\.com$/i;
const GRANICUS_HTML =
  /granicus\.com|legistar\.com|govaccess|visioninternet|visionlive|opencities|class=["'][^"']*\b(?:granicus|oc-list|oc-card)\b/i;
const BOARDDOCS_URL = /(?:^|\.)boarddocs\.com$|\/board\.nsf\b/i;
const BOARDDOCS_HTML = /go\.boarddocs\.com|boarddocs\.com|\/board\.nsf\/public/i;
const SIMBLI_URL = /(?:^|\.)eboardsolutions\.com$|simbli\./i;
const SIMBLI_HTML = /simbli\.eboardsolutions\.com|eboardsolutions\.com|\bsimbli\b/i;
const TOWNWEB_URL = /(?:^|\.)townweb\.com$/i;
const TOWNWEB_HTML = /powered\s+by\s+town\s?web|website\s+by\s+town\s?web|townweb\.com|\btownweb-/i;
const FINALSITE_URL = /(?:^|\.)finalsite\.com$/i;
const FINALSITE_HTML = /fsconstituent|fspagelayout|finalsite\.com/i;
const PARENTSQUARE_URL = /(?:^|\.)(?:parentsquare|smartsiteshost)\.com$/i;
const PARENTSQUARE_HTML =
  /parentsquare\.com|smartsiteshost\.com|\bdata-ps-[a-z0-9_-]+|\bps-(?:staff-card|user-card|board-member)\b/i;
const RURALWATERIMPACT_URL = /(?:^|\.)ruralwaterimpact\.com$/i;
const RURALWATERIMPACT_HTML =
  /ruralwaterimpact\.com|(?:powered|website)\s+by\s+rural\s+water\s+impact|\brwi-(?:board|director|member|content|container|table)\b/i;
const WEBSITEBUILDER_URL = /(?:^|\.)storage\.googleapis\.com$/i;
const WEBSITEBUILDER_PATH = /^\/wzukusers\//i;
const WEBSITEBUILDER_HTML =
  /<script\b[^>]*\bsrc=["'](?:https?:)?\/\/storage\.googleapis\.com\/wzukusers\/[^"']+["'][^>]*>/i;
const WORDPRESS_URL = /\/wp-(?:content|includes|json)\//i;
const WORDPRESS_HTML =
  /\/wp-(?:content|includes)\/|<meta[^>]+name=["']generator["'][^>]+wordpress|\bwp-block-|\belementor-widget|\bet_pb_|\bfusion-builder|\bbrxe-/i;

function safeUrlParts(url: string | undefined): { host: string; path: string } {
  if (!url) return { host: '', path: '' };
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname.toLowerCase(),
      path: `${parsed.pathname}${parsed.search}`.toLowerCase(),
    };
  } catch {
    return { host: '', path: url.toLowerCase() };
  }
}

/**
 * Classifies a governing-body page into its canonical CMS family using explicit platform metadata,
 * URL host/path markers, or HTML signatures. Pure and deterministic.
 */
export function detectCmsFamily(input: {
  readonly url?: string;
  readonly html?: string;
  readonly platform?: string | null;
}): CmsFamily {
  if (input.platform) {
    const mapped = cmsFamilyFromToken(input.platform);
    if (mapped !== null && mapped !== 'Other') return mapped;
  }
  const { host, path } = safeUrlParts(input.url);
  const html = input.html ?? '';

  if (BOARDDOCS_URL.test(host) || BOARDDOCS_URL.test(path)) return 'BoardDocs';
  if (SIMBLI_URL.test(host) || SIMBLI_URL.test(path)) return 'Simbli';
  if (GRANICUS_URL.test(host)) return 'Granicus';
  if (REVIZE_URL.test(host) || REVIZE_URL.test(path)) return 'Revize';
  if (TOWNWEB_URL.test(host)) return 'TownWeb';
  if (FINALSITE_URL.test(host)) return 'Finalsite';
  if (PARENTSQUARE_URL.test(host)) return 'ParentSquare';
  if (RURALWATERIMPACT_URL.test(host)) return 'RuralWaterImpact';
  if (WEBSITEBUILDER_URL.test(host) && WEBSITEBUILDER_PATH.test(path)) return 'WebsiteBuilder';
  if (CIVICPLUS_URL.test(path)) return 'CivicPlus';
  if (WORDPRESS_URL.test(path)) return 'WordPress';

  if (html !== '') {
    if (CIVICPLUS_HTML.test(html)) return 'CivicPlus';
    if (REVIZE_HTML.test(html)) return 'Revize';
    if (TOWNWEB_HTML.test(html)) return 'TownWeb';
    if (FINALSITE_HTML.test(html)) return 'Finalsite';
    if (PARENTSQUARE_HTML.test(html)) return 'ParentSquare';
    if (RURALWATERIMPACT_HTML.test(html)) return 'RuralWaterImpact';
    if (WEBSITEBUILDER_HTML.test(html)) return 'WebsiteBuilder';
    if (SIMBLI_HTML.test(html)) return 'Simbli';
    if (GRANICUS_HTML.test(html)) return 'Granicus';
    if (WORDPRESS_HTML.test(html)) return 'WordPress';
    if (BOARDDOCS_HTML.test(html)) return 'BoardDocs';
  }
  return 'Other';
}

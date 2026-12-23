// Deterministic CMS and open-data endpoint fingerprint scorer for candidate official directories.
// Classifies platform markers (CivicPlus, Granicus, Revize, WordPress, Finalsite, Streamline,
// Legistar, ArcGIS, Socrata), predicts whether an existing universal parser can extract sitting
// officials directly with zero bespoke scraper, and strictly rejects PII-heavy, non-incumbent,
// candidate-only, and unofficial pages.
import { EMAIL, PHONE, SOURCE_URL_MAX, STREET_ADDRESS, parseSafeUrl } from '@citizenrun/shared';

export type DirectoryPlatform =
  | 'civicplus'
  | 'granicus'
  | 'revize'
  | 'wordpress'
  | 'finalsite'
  | 'streamline'
  | 'legistar'
  | 'arcgis'
  | 'socrata'
  | 'generic_html'
  | 'unknown';

export type UniversalParser = 'cms-directory' | 'arcgis-officials' | 'legistar' | 'none';

export type DomainConfidenceTier =
  'official_gov' | 'official_hosted' | 'civic_other' | 'unofficial';

export type RejectionReason =
  'unsafe_url' | 'unofficial_domain' | 'pii_heavy' | 'candidate_only' | 'non_incumbent_directory';

export type DirectoryFingerprintInput = {
  readonly url: string;
  readonly html?: string | null;
  readonly headers?: Readonly<Record<string, string>> | null;
  readonly title?: string | null;
  readonly anchor?: string | null;
};

export type DirectoryFingerprintResult = {
  readonly url: string;
  readonly host: string | null;
  readonly eligible: boolean;
  readonly platform: DirectoryPlatform;
  readonly platformConfidence: number;
  readonly predictedParser: UniversalParser;
  readonly zeroBespokeScraper: boolean;
  readonly domainTier: DomainConfidenceTier;
  readonly domainScore: number;
  readonly rosterSignalScore: number;
  readonly score: number;
  readonly matchedMarkers: readonly string[];
  readonly rosterSignals: readonly string[];
  readonly rejections: readonly RejectionReason[];
};

const OFFICIAL_HOSTED_SUFFIXES = [
  '.legistar.com',
  '.arcgis.com',
  '.civicplus.com',
  '.granicus.com',
  '.granicusideas.com',
  '.revize.com',
  '.getstreamline.com',
  '.finalsite.com',
  '.civicclerk.com',
  '.socrata.com',
] as const;

const UNOFFICIAL_AGGREGATOR_HOSTS = new Set([
  'ballotpedia.org',
  'wikipedia.org',
  'en.wikipedia.org',
  'ballotready.org',
  'votesmart.org',
  'opensecrets.org',
  'followthemoney.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'yelp.com',
  'patch.com',
]);

const CIVIC_DOMAIN_HINT =
  /(?:(?:^|\.)(?:cityof|townof|villageof|boroughof|countyof|co\.|ci\.)|(?:schools?|isd|usd|csd|esd|hsd|k12|county|township|municipality|district|waterdistrict|firedistrict|parks?district|gov)\.(?:org|edu|net)$)/iu;

const CAMPAIGN_HOST_HINT =
  /(?:for(?:mayor|council|governor|senate|congress|commissioner|sheriff|judge|board|supervisor|office)|elect[a-z0-9-]+|vote(?:for)?[a-z0-9-]+|campaign)/iu;

const ROSTER_VOCAB_PATTERNS: readonly {
  readonly id: string;
  readonly re: RegExp;
  readonly weight: number;
}[] = [
  { id: 'elected_officials', re: /\belected\s+officials?\b/iu, weight: 0.28 },
  {
    id: 'governing_body',
    re: /\b(?:city|town|village|borough|common|municipal)\s+council\b|\bboard\s+of\s+(?:supervisors|commissioners|trustees|aldermen|selectmen|education|directors)\b|\bcounty\s+(?:commission|board|legislature)\b|\bselect\s?board\b|\bschool\s+board\b/iu,
    weight: 0.25,
  },
  {
    id: 'member_titles',
    re: /\b(?:council\s?members?|alder(?:man|woman|person|men)|county\s+commissioners?|supervisors?|trustees?|select(?:man|woman|men)|mayor\s+pro\s+tem)\b/iu,
    weight: 0.2,
  },
  {
    id: 'seat_labels',
    re: /\b(?:district|ward|seat|position|precinct|division)\s*(?:#|no\.?)?\s*[0-9a-z]\b|\bat[- ]large\b/iu,
    weight: 0.16,
  },
  {
    id: 'term_markers',
    re: /\b(?:term\s+(?:expires?|ends?|expiration|dates?)|current\s+term|elected\s+in\s+\d{4}|sworn\s+in)\b/iu,
    weight: 0.16,
  },
  {
    id: 'structured_roster_markup',
    re: /(?:<table[\s\S]{0,600}<th[^>]*>[\s\S]{0,120}(?:name|member|official|title|district|ward|term)|class=["'][^"']*(?:h-card|p-name|fsConstituentItem|rgMasterTable|directoryListing|board-member)[^"']*["']|"features"\s*:\s*\[[\s\S]{0,400}"attributes"\s*:\s*\{)/iu,
    weight: 0.25,
  },
];

// Candidate-only / ballot-filing signals (rejected unless clear sitting-incumbent roster).
const CANDIDATE_ONLY_RE =
  /\b(?:qualified\s+candidates?|certified\s+candidates?|unofficial\s+candidate\s+list|candidates?\s+on\s+the\s+ballot|candidates?\s+who\s+filed|candidate\s+filing\s+list|sample\s+ballot|run\s+for\s+office|how\s+to\s+file\s+for\s+office|petition\s+signatures?\s+required)\b/iu;

const INCUMBENT_OVERRIDE_RE =
  /\b(?:current\s+(?:elected\s+officials?|council\s?members?|board\s+members?|commissioners?|supervisors?)|sitting\s+officials?|meet\s+(?:your|the)\s+(?:council|board|commissioners?|supervisors?|mayor)|term\s+expires?)\b/iu;

// Non-incumbent / staff / historical / vendor / archive directories.
const NON_INCUMBENT_RE =
  /\b(?:employee\s+directory|staff\s+directory|department\s+phone\s+directory|former\s+(?:mayors?|council\s?members?|commissioners?|governors?)|past\s+(?:mayors?|council\s?members?|board\s+members?|presidents?)|historical\s+(?:officials?|mayors?|roster)|registered\s+lobbyists?|vendor\s+directory|job\s+openings?|career\s+opportunities|bid\s+opportunities|individual\s+contributors?)\b/iu;

// Strict PII-heavy detectors.
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/u;
const DOB_LABEL_RE = /\b(?:date\s+of\s+birth|d\.?o\.?b\.?|birth\s*date)\s*[:#-]?\s*\d{1,4}/iu;
const RESIDENTIAL_ADDRESS_RE =
  /\b(?:home\s+address|residential\s+address|residence\s+address|personal\s+address|voter\s+address|street\s+residence)\b/iu;
const PERSONAL_EMAIL_RE =
  /\b[a-z0-9._%+-]+@(?:gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|aol\.com|icloud\.com|comcast\.net|verizon\.net|sbcglobal\.net|att\.net|protonmail\.com)\b/giu;
const VOTER_FILE_RE =
  /\b(?:voter\s+registration\s+(?:list|roll|file)|registered\s+voter\s+lookup|party\s+affiliation\s+and\s+home\s+address)\b/iu;

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function normalizeHeaders(
  headers: Readonly<Record<string, string>> | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!headers) return map;
  for (const [key, value] of Object.entries(headers)) {
    map.set(key.trim().toLowerCase(), value.trim());
  }
  return map;
}

function stripTagsToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function classifyDomain(host: string): {
  readonly tier: DomainConfidenceTier;
  readonly score: number;
} {
  const lower = host.toLowerCase().replace(/\.$/u, '');

  for (const bad of UNOFFICIAL_AGGREGATOR_HOSTS) {
    if (lower === bad || lower.endsWith(`.${bad}`)) {
      return { tier: 'unofficial', score: 0 };
    }
  }
  if (CAMPAIGN_HOST_HINT.test(lower) && !lower.endsWith('.gov') && !lower.endsWith('.us')) {
    return { tier: 'unofficial', score: 0 };
  }
  if (lower.endsWith('.gov') || lower.endsWith('.mil')) {
    return { tier: 'official_gov', score: 1 };
  }
  if (
    lower.endsWith('.us') &&
    /(?:\.(?:state|ci|co|twp|vil|boro|k12|lib|dst)\.[a-z]{2}\.us$|\.(?:gov|county|city)\.[a-z]{2}\.us$|\.[a-z]{2}\.us$)/u.test(
      lower,
    )
  ) {
    return { tier: 'official_gov', score: 0.95 };
  }
  if (OFFICIAL_HOSTED_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return { tier: 'official_hosted', score: 0.85 };
  }
  if (
    (lower.endsWith('.org') || lower.endsWith('.edu') || lower.endsWith('.net')) &&
    CIVIC_DOMAIN_HINT.test(lower)
  ) {
    return { tier: 'civic_other', score: 0.55 };
  }
  return { tier: 'unofficial', score: 0 };
}

type PlatformCandidate = {
  readonly platform: DirectoryPlatform;
  readonly confidence: number;
  readonly markers: readonly string[];
};

function detectPlatform(
  url: URL,
  html: string,
  headers: ReadonlyMap<string, string>,
): PlatformCandidate {
  const host = url.hostname.toLowerCase();
  const pathAndQuery = `${url.pathname}${url.search}`;
  const scores = new Map<DirectoryPlatform, { score: number; markers: string[] }>();

  const add = (platform: DirectoryPlatform, weight: number, marker: string) => {
    const cur = scores.get(platform) ?? { score: 0, markers: [] };
    cur.score = Math.min(1, cur.score + weight);
    if (!cur.markers.includes(marker)) cur.markers.push(marker);
    scores.set(platform, cur);
  };

  // Legistar
  if (host.endsWith('.legistar.com') || host === 'webapi.legistar.com') {
    add('legistar', 0.85, 'host:legistar');
  }
  if (/\/(?:DepartmentDetail|People|Legislation|Calendar)\.aspx\b/iu.test(pathAndQuery)) {
    add('legistar', 0.45, 'path:legistar_aspx');
  }
  if (/rgMasterTable|ctl00_ContentPlaceHolder1_gridPeople|Legistar\s+InSite/iu.test(html)) {
    add('legistar', 0.5, 'html:legistar_grid');
  }

  // ArcGIS / Esri FeatureServer & Open Data Hub
  if (
    host.endsWith('.arcgis.com') ||
    host === 'hub.arcgis.com' ||
    host === 'opendata.arcgis.com' ||
    host === 'services.arcgis.com'
  ) {
    add('arcgis', 0.8, 'host:arcgis');
  }
  if (/\/(?:arcgis\/rest\/services|FeatureServer|MapServer)(?:\/|\?|$)/iu.test(pathAndQuery)) {
    add('arcgis', 0.75, 'path:arcgis_rest');
  }
  if (
    /ArcGIS\s+REST\s+Services|"geometryType"\s*:|"spatialReference"\s*:|arcgis-hub|hub\.arcgis\.com/iu.test(
      html,
    )
  ) {
    add('arcgis', 0.5, 'body:arcgis_schema');
  }
  if (headers.has('x-esri-request-id') || /arcgis|esri/iu.test(headers.get('server') ?? '')) {
    add('arcgis', 0.4, 'header:esri');
  }

  // Socrata / Tyler Data & Insights
  if (host.endsWith('.socrata.com') || /\/resource\/[a-z0-9]{4}-[a-z0-9]{4}/iu.test(pathAndQuery)) {
    add('socrata', 0.8, 'url:socrata_resource');
  }
  if (/\/api\/views\/[a-z0-9]{4}-[a-z0-9]{4}/iu.test(pathAndQuery)) {
    add('socrata', 0.7, 'path:socrata_views');
  }
  if (headers.has('x-socrata-requestid') || headers.has('x-soda2-fields')) {
    add('socrata', 0.85, 'header:socrata_soda2');
  }
  if (/socrata|data-socrata|tylertech\.com\/products\/data-insights/iu.test(html)) {
    add('socrata', 0.45, 'html:socrata');
  }

  // CivicPlus
  if (
    host.endsWith('.civicplus.com') ||
    /\/(?:Directory\.aspx|AgendaCenter|CivicAlerts)\b/iu.test(pathAndQuery)
  ) {
    add('civicplus', 0.65, 'url:civicplus');
  }
  if (
    /civicplus|class=["'][^"']*(?:cp-|directoryListing|moduleContentNew|fr-view)[^"']*["']/iu.test(
      html,
    )
  ) {
    add('civicplus', 0.55, 'html:civicplus');
  }
  if (/class=["'][^"']*\bh-card\b[^"']*["']/iu.test(html)) {
    add('civicplus', 0.35, 'html:hcard_microformat');
  }
  if (headers.has('x-civicplus') || /civicplus/iu.test(headers.get('x-powered-by') ?? '')) {
    add('civicplus', 0.5, 'header:civicplus');
  }

  // Granicus / VisionLive / OpenCities
  if (
    host.endsWith('.granicus.com') ||
    host.endsWith('.granicusideas.com') ||
    /\/ViewPublisher\.php\b/iu.test(pathAndQuery)
  ) {
    add('granicus', 0.75, 'url:granicus');
  }
  if (
    /granicus|visionlive|visioninternet|opencities|govaccess|class=["'][^"']*oc-list[^"']*["']/iu.test(
      html,
    )
  ) {
    add('granicus', 0.55, 'html:granicus');
  }
  if (/granicus/iu.test(headers.get('server') ?? '') || headers.has('x-granicus-server')) {
    add('granicus', 0.45, 'header:granicus');
  }

  // Revize
  if (host.endsWith('.revize.com') || /\/revize\//iu.test(pathAndQuery)) {
    add('revize', 0.75, 'url:revize');
  }
  if (/powered\s+by\s+revize|revize_cms|class=["'][^"']*rz_[a-z0-9_-]+|revize\.com/iu.test(html)) {
    add('revize', 0.6, 'html:revize');
  }

  // Finalsite
  if (host.endsWith('.finalsite.com')) {
    add('finalsite', 0.75, 'host:finalsite');
  }
  if (/fsConstituentItem|fsFullName|fsElementContent|finalsite/iu.test(html)) {
    add('finalsite', 0.65, 'html:finalsite');
  }

  // Streamline special districts
  if (host.endsWith('.getstreamline.com')) {
    add('streamline', 0.75, 'host:streamline');
  }
  if (
    (/getstreamline\.com/iu.test(html) || /metropolitan\s+district/iu.test(html)) &&
    /<p[^>]*class=["'][^"']*teaser[^"']*["'][^>]*>[\s\S]{0,300}Position:/iu.test(html)
  ) {
    add('streamline', 0.75, 'html:streamline_cards');
  }

  // WordPress
  if (/\/(?:wp-content|wp-json|wp-includes)\//iu.test(pathAndQuery)) {
    add('wordpress', 0.65, 'path:wordpress');
  }
  if (
    /<meta[^>]+name=["']generator["'][^>]+content=["'][^"']*WordPress/iu.test(html) ||
    /\/wp-content\/(?:themes|plugins)\/|wp-block-/iu.test(html)
  ) {
    add('wordpress', 0.6, 'html:wordpress');
  }
  if (
    headers.has('x-pingback') ||
    /rel=["']https:\/\/api\.w\.org\/["']/iu.test(headers.get('link') ?? '')
  ) {
    add('wordpress', 0.5, 'header:wordpress');
  }

  // Generic structured HTML table / council roster fallback
  if (
    /<table[\s\S]{0,800}<th[^>]*>[\s\S]{0,160}(?:name|member|official|title|district|ward|term)/iu.test(
      html,
    )
  ) {
    add('generic_html', 0.45, 'html:structured_table');
  }

  if (scores.size === 0) {
    return { platform: 'unknown', confidence: 0, markers: [] };
  }

  const ranked = [...scores.entries()].sort(
    ([platA, a], [platB, b]) =>
      b.score - a.score || b.markers.length - a.markers.length || platA.localeCompare(platB),
  );
  const best = ranked[0];
  if (!best) return { platform: 'unknown', confidence: 0, markers: [] };
  return {
    platform: best[0],
    confidence: roundMetric(best[1].score),
    markers: best[1].markers.sort(),
  };
}

function detectPiiHeavy(plainText: string, html: string): boolean {
  if (SSN_RE.test(plainText) || DOB_LABEL_RE.test(plainText) || VOTER_FILE_RE.test(plainText)) {
    return true;
  }
  if (RESIDENTIAL_ADDRESS_RE.test(plainText)) {
    return true;
  }

  // Personal (non-official) email addresses on a roster page.
  const personalEmails = plainText.match(PERSONAL_EMAIL_RE) ?? [];
  if (personalEmails.length >= 2) {
    return true;
  }

  // Dense per-row street addresses + phones + emails indicates a personal contact/voter dump
  // rather than a single City Hall footer address.
  const streetMatches = plainText.match(new RegExp(STREET_ADDRESS.source, 'giu')) ?? [];
  const phoneMatches = plainText.match(new RegExp(PHONE.source, 'giu')) ?? [];
  const emailMatches = plainText.match(new RegExp(EMAIL.source, 'giu')) ?? [];
  if (streetMatches.length >= 4 && (phoneMatches.length >= 4 || emailMatches.length >= 4)) {
    return true;
  }
  if (
    streetMatches.length >= 3 &&
    /<tr\b/giu.test(html) &&
    /(?:home|residence|mailing)\s+address/iu.test(plainText)
  ) {
    return true;
  }
  return false;
}

function predictUniversalParser(
  platform: DirectoryPlatform,
  platformConfidence: number,
  rosterSignalScore: number,
  html: string,
  url: URL,
): { readonly parser: UniversalParser; readonly zeroBespoke: boolean } {
  if (platform === 'legistar' && platformConfidence >= 0.45) {
    return { parser: 'legistar', zeroBespoke: true };
  }
  if (platform === 'arcgis') {
    const isStructuredEndpoint =
      /\/(?:FeatureServer|MapServer|arcgis\/rest\/services)/iu.test(url.pathname) ||
      /"features"\s*:\s*\[/u.test(html) ||
      platformConfidence >= 0.7;
    return isStructuredEndpoint
      ? { parser: 'arcgis-officials', zeroBespoke: true }
      : { parser: 'none', zeroBespoke: false };
  }
  if (platform === 'socrata') {
    const isDataEndpoint =
      /\/(?:resource|api\/views)\/[a-z0-9]{4}-[a-z0-9]{4}/iu.test(url.pathname) ||
      platformConfidence >= 0.75;
    return isDataEndpoint
      ? { parser: 'arcgis-officials', zeroBespoke: true }
      : { parser: 'none', zeroBespoke: false };
  }
  if (
    platform === 'civicplus' ||
    platform === 'finalsite' ||
    platform === 'streamline' ||
    platform === 'granicus' ||
    platform === 'revize'
  ) {
    const supported = platformConfidence >= 0.45 && rosterSignalScore >= 0.2;
    return supported
      ? { parser: 'cms-directory', zeroBespoke: true }
      : { parser: 'none', zeroBespoke: false };
  }
  if (platform === 'wordpress' || platform === 'generic_html') {
    const hasStructuredMarkup =
      /<table\b/iu.test(html) || /class=["'][^"']*(?:h-card|p-name|member|council)/iu.test(html);
    const supported = hasStructuredMarkup && rosterSignalScore >= 0.35;
    return supported
      ? { parser: 'cms-directory', zeroBespoke: true }
      : { parser: 'none', zeroBespoke: false };
  }
  return { parser: 'none', zeroBespoke: false };
}

/**
 * Classifies a candidate official directory page's platform fingerprint, scores its official-domain
 * confidence and sitting-official roster signals, predicts universal parser eligibility, and
 * strictly rejects PII-heavy, non-incumbent, candidate-only, and unofficial pages.
 */
export function fingerprintDirectory(input: DirectoryFingerprintInput): DirectoryFingerprintResult {
  const safeUrl = parseSafeUrl(input.url, SOURCE_URL_MAX);
  if (!safeUrl) {
    return {
      url: input.url,
      host: null,
      eligible: false,
      platform: 'unknown',
      platformConfidence: 0,
      predictedParser: 'none',
      zeroBespokeScraper: false,
      domainTier: 'unofficial',
      domainScore: 0,
      rosterSignalScore: 0,
      score: 0,
      matchedMarkers: [],
      rosterSignals: [],
      rejections: ['unsafe_url'],
    };
  }

  const parsedUrl = new URL(safeUrl.url);
  const host = parsedUrl.hostname.toLowerCase();
  const html = input.html ?? '';
  const headers = normalizeHeaders(input.headers);
  const plainText = stripTagsToText(html);
  const combinedText = [
    parsedUrl.pathname.replace(/[-_/]+/gu, ' '),
    input.title ?? '',
    input.anchor ?? '',
    plainText,
  ]
    .filter((s) => s.length > 0)
    .join(' ');

  const domain = classifyDomain(host);
  const platform = detectPlatform(parsedUrl, html, headers);

  // Evaluate official-roster signals.
  const rosterSignals: string[] = [];
  let rosterRaw = 0;
  for (const rule of ROSTER_VOCAB_PATTERNS) {
    const target = rule.id === 'structured_roster_markup' ? html : combinedText;
    if (rule.re.test(target)) {
      rosterSignals.push(rule.id);
      rosterRaw += rule.weight;
    }
  }
  const rosterSignalScore = roundMetric(Math.min(1, rosterRaw));

  // Evaluate strict rejection gates.
  const rejections: RejectionReason[] = [];
  if (domain.tier === 'unofficial') {
    rejections.push('unofficial_domain');
  }
  if (detectPiiHeavy(plainText, html)) {
    rejections.push('pii_heavy');
  }
  if (CANDIDATE_ONLY_RE.test(combinedText) && !INCUMBENT_OVERRIDE_RE.test(combinedText)) {
    rejections.push('candidate_only');
  }
  if (NON_INCUMBENT_RE.test(combinedText) && !INCUMBENT_OVERRIDE_RE.test(combinedText)) {
    rejections.push('non_incumbent_directory');
  }

  if (rejections.length > 0) {
    return {
      url: safeUrl.url,
      host,
      eligible: false,
      platform: platform.platform,
      platformConfidence: platform.confidence,
      predictedParser: 'none',
      zeroBespokeScraper: false,
      domainTier: domain.tier,
      domainScore: domain.score,
      rosterSignalScore,
      score: 0,
      matchedMarkers: platform.markers,
      rosterSignals: rosterSignals.sort(),
      rejections,
    };
  }

  const prediction = predictUniversalParser(
    platform.platform,
    platform.confidence,
    rosterSignalScore,
    html,
    parsedUrl,
  );

  // Composite score (0..100): 35% official domain, 35% platform match + universal parser, 30% roster signals.
  const parserBonus = prediction.zeroBespoke ? 0.1 : 0;
  const rawScore = Math.min(
    1,
    domain.score * 0.35 + platform.confidence * 0.3 + rosterSignalScore * 0.25 + parserBonus,
  );

  return {
    url: safeUrl.url,
    host,
    eligible: true,
    platform: platform.platform,
    platformConfidence: platform.confidence,
    predictedParser: prediction.parser,
    zeroBespokeScraper: prediction.zeroBespoke,
    domainTier: domain.tier,
    domainScore: domain.score,
    rosterSignalScore,
    score: roundMetric(rawScore * 100),
    matchedMarkers: platform.markers,
    rosterSignals: rosterSignals.sort(),
    rejections: [],
  };
}

/**
 * Fingerprints and deterministically ranks candidate official directories by eligibility,
 * zero-bespoke-scraper readiness, composite score, official-domain score, and URL.
 */
export function rankDirectoryCandidates(
  inputs: readonly DirectoryFingerprintInput[],
): readonly DirectoryFingerprintResult[] {
  return inputs
    .map(fingerprintDirectory)
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        Number(b.zeroBespokeScraper) - Number(a.zeroBespokeScraper) ||
        b.score - a.score ||
        b.domainScore - a.domainScore ||
        b.platformConfidence - a.platformConfidence ||
        a.url.localeCompare(b.url),
    );
}

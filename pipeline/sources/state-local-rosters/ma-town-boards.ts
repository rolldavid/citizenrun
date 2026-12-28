// Massachusetts town and city board members verified live on each municipality's own official
// page, discovered from Civic-Data leads (`pipeline/sources/civic-data.ts`).
//
// Strict verification guards:
// 1. Archive leads are NEVER published on their own: every emitted holder must be verified beside
//    their post on the municipality's own official web page or text-layer PDF.
// 2. Only leads explicitly marked `how_seated: elected` are eligible; appointed or unknown-mode
//    posts are excluded and flagged so appointed boards are never published as elected.
// 3. Scanned image PDFs, script-only shells, and refused/challenged hosts are recorded in
//    structured diagnostics and non-PII skip summaries without guessing or publishing.
// 4. Term-end years distinguish printed values (on the town page or archive) from values inferred
//    or derived from an election cycle.
// 5. All town pages are streamed strictly in memory (`transientStream: true`) and all contact data
//    (emails, phones, street addresses, voter IDs) is stripped before any row is emitted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { DataFileError, parseYaml } from '../../lib/yaml.ts';
import { CIVIC_DATA_REPO_URL, loadCivicDataLeads } from '../civic-data.ts';
import type {
  CivicDataLead,
  CivicDataPostSelectionMode,
  CivicDataPostSummary,
  CivicDataUnitKind,
  LoadCivicDataOptions,
} from '../civic-data.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';

export const SOURCE_IDS = ['civic-data', 'ma-town-boards'] as const;

export const MA_TOWN_BOARDS_URL = `${CIVIC_DATA_REPO_URL}/tree/main/data/us/ma`;

export const MA_TOWN_BOARDS: DirectorySource = {
  key: 'ma-town-boards',
  state: 'MA',
  name: 'Massachusetts Municipal Town Board Pages',
  publisher: 'Massachusetts Cities and Towns',
  url: MA_TOWN_BOARDS_URL,
  hosts: [],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public municipal board and elected official pages published on each Massachusetts municipality official website, fetched through the fetcher respecting robots.txt and denied hosts.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'bodySize',
    'selection',
    'unitSite',
    'bodyPage',
  ],
  notes:
    'Uses Civic-Data strictly as a lead index, opens each municipality official page in memory (`transientStream: true`), and publishes elected board members only when the name stands beside the post on the town own page. Records scans, script shells, and refused hosts in diagnostics without publishing unverified leads.',
};

const MAX_TOWN_PAGE_BYTES = 8_000_000;
const MIN_PDF_ALPHA_CHARS = 40;
const MIN_HTML_ALPHA_CHARS = 80;
const MIN_TERM_END_YEAR = 2020;
const MAX_TERM_END_YEAR = 2036;
const IsoDateSchema = z.iso.date();

/** Hosts that are never a Massachusetts municipality's own official board page. */
const NON_TOWN_HOST_SUFFIXES: readonly string[] = [
  'ecode360.com',
  'municode.com',
  'amlegal.com',
  'generalcode.com',
  'qcode.us',
  'mass.gov',
  'malegislature.gov',
  'ocpf.us',
  'census.gov',
  'wikipedia.org',
  'wikidata.org',
  'ballotpedia.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'github.com',
  'githubusercontent.com',
  'civicpatch.org',
  'civicmirror.app',
  'patch.com',
  'wickedlocal.com',
  'southshore.news',
  'bostonglobe.com',
  'masslive.com',
  'capecodtimes.com',
  'patriotledger.com',
  'telegram.com',
  'enterprisenews.com',
  'lowellsun.com',
  'metrowestdailynews.com',
  'gazettenet.com',
  'berkshireeagle.com',
  'recorder.com',
  'salemnews.com',
  'eagletribune.com',
  'heraldnews.com',
  'tauntongazette.com',
  'southcoasttoday.com',
  'mvtimes.com',
  'vineyardgazette.com',
  'provincetownindependent.org',
  'substack.com',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'google.com',
  'docs.google.com',
  'drive.google.com',
  'boarddocs.com',
];

const SUFFIX_TOKENS = new Set([
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'dr',
  'hon',
  'mr',
  'ms',
  'mrs',
  'rev',
]);

const PAST_OR_NON_SITTING_RE =
  /\b(?:former|past\s+(?:member|chair|chairman|chairperson|select\s*board|selectm[ae]n|assessor|trustee|moderator|council(?:or|lor)?|mayor|clerk|treasurer|constable|commissioner|board|official)|in\s+memory|in\s+memoriam|memoriam|deceased|resigned|retired|emeritus|candidate|challenger|nominee|defeated|minutes\s+of)\b/iu;

const STARRED_RESIGNED_FOOTNOTE_RE =
  /\*\s*(?:resigned|deceased|vacated|retired|removed|no\s+longer\s+serving)\b/iu;

const BOARD_TITLE_CUE_RE =
  /\b(?:select\s*board|selectm[ae]n|selectperson|assessor|planning|health|library|trustee|constable|moderator|clerk|treasurer|collector|housing|cemetery|water|sewer|park|recreation|finance|tree\s+warden|light|school\s+committee|council(?:or|lor)?|mayor|alderm[ae]n|commissioner|chair(?:man|person)?|vice[\s-]+chair|member|board|committee|term|expires?|20[2-3]\d)\b/iu;

const EXPLICIT_TERM_END_PATTERNS: readonly RegExp[] = [
  /\b(?:term\s+(?:ends?|expires?|exp\.?|ending)|expires?|exp\.?|through|thru|until)\s*[:.]?\s*(?:[a-z]+\s+\d{1,2},?\s*)?(20[2-3]\d)\b/iu,
  /\b20[1-3]\d\s*[-–—]\s*(20[2-3]\d)\b/u,
  /\(\s*(20[2-3]\d)\s*\)/u,
];

const TERM_START_CUE_BEFORE_YEAR_RE =
  /\b(?:since|elected\s+(?:in\s+)?|from|started|began|sworn\s+in)\s*$/iu;

const BOARD_BODY_RE =
  /\b(?:select\s*board|board\s+of\s+selectmen|board\s+of\s+assessors|assessors|planning\s+board|zoning\s+board|board\s+of\s+health|library\s+trustees|school\s+committee|housing\s+authority|cemetery\s+commission|water\s+(?:and\s+sewer\s+)?commission|sewer\s+commission|park\s+(?:and\s+recreation\s+)?commission|recreation\s+commission|conservation\s+commission|finance\s+committee|light\s+(?:board|commission)|trust\s+funds?|public\s+works|city\s+council|town\s+council|board\s+of\s+(?:aldermen|commissioners|trustees)|commissioners?\s+of\s+\w+)\b/iu;

const GENERIC_POST_TITLE_RE =
  /^(?:member|board\s+member|committee\s+member|commission\s+member|commissioner|trustee|chair(?:man|woman|person)?|vice[\s-]+chair|representative|director)$/iu;

const MA_GOVERNING_BODY_POST_KINDS: ReadonlySet<string> = new Set(['select-board', 'city-council']);

const GENERIC_POST_WORDS = new Set([
  'board',
  'member',
  'members',
  'town',
  'city',
  'committee',
  'commission',
  'commissioner',
  'commissioners',
  'trustee',
  'trustees',
  'authority',
  'office',
  'official',
  'officials',
  'elected',
  'municipal',
  'municipality',
  'district',
  'large',
  'seat',
  'representative',
  'department',
]);

type PostKeywordRule = {
  readonly canonical: string;
  readonly matchTitle: RegExp;
  readonly pageTerms: readonly RegExp[];
  readonly sectionHeading: RegExp;
};

const POST_KEYWORD_RULES: readonly PostKeywordRule[] = [
  {
    canonical: 'select-board',
    matchTitle: /\b(?:select\s*board|selectm[ae]n|selectperson)\b/iu,
    pageTerms: [/\bselect\s*board\b/iu, /\bselectm[ae]n\b/iu, /\bselectperson\b/iu],
    sectionHeading: /\b(?:select\s*board|board\s+of\s+selectmen)\b/iu,
  },
  {
    canonical: 'assessors',
    matchTitle: /\bassessor/iu,
    pageTerms: [/\bassessor/iu],
    sectionHeading: /\b(?:board\s+of\s+assessors|assessors)\b/iu,
  },
  {
    canonical: 'planning-board',
    matchTitle: /\bplanning\b/iu,
    pageTerms: [/\bplanning\b/iu],
    sectionHeading: /\bplanning\s+board\b/iu,
  },
  {
    canonical: 'board-of-health',
    matchTitle: /\bhealth\b/iu,
    pageTerms: [/\bhealth\b/iu],
    sectionHeading: /\bboard\s+of\s+health\b/iu,
  },
  {
    canonical: 'library-trustees',
    matchTitle: /\blibrary\b/iu,
    pageTerms: [/\blibrary\b/iu],
    sectionHeading: /\blibrary\s+trustees?\b/iu,
  },
  {
    canonical: 'moderator',
    matchTitle: /\bmoderator\b/iu,
    pageTerms: [/\bmoderator\b/iu],
    sectionHeading: /\btown\s+moderator\b/iu,
  },
  {
    canonical: 'constable',
    matchTitle: /\bconstable/iu,
    pageTerms: [/\bconstable/iu],
    sectionHeading: /\bconstables?\b/iu,
  },
  {
    canonical: 'housing-authority',
    matchTitle: /\bhousing\b/iu,
    pageTerms: [/\bhousing\b/iu],
    sectionHeading: /\bhousing\s+authority\b/iu,
  },
  {
    canonical: 'cemetery-commission',
    matchTitle: /\bcemetery\b/iu,
    pageTerms: [/\bcemetery\b/iu],
    sectionHeading: /\bcemetery\s+commission(?:ers?)?\b/iu,
  },
  {
    canonical: 'water-commission',
    matchTitle: /\bwater\b/iu,
    pageTerms: [/\bwater\b/iu],
    sectionHeading: /\bwater\s+commission(?:ers?)?\b/iu,
  },
  {
    canonical: 'sewer-commission',
    matchTitle: /\bsewer\b/iu,
    pageTerms: [/\bsewer\b/iu],
    sectionHeading: /\bsewer\s+commission(?:ers?)?\b/iu,
  },
  {
    canonical: 'park-commission',
    matchTitle: /\bpark\b|\bparks\b/iu,
    pageTerms: [/\bpark(?:s)?\b/iu],
    sectionHeading: /\bparks?\s+commission(?:ers?)?\b/iu,
  },
  {
    canonical: 'recreation-commission',
    matchTitle: /\brecreation\b/iu,
    pageTerms: [/\brecreation\b/iu],
    sectionHeading: /\brecreation\s+commission(?:ers?)?\b/iu,
  },
  {
    canonical: 'finance-committee',
    matchTitle: /\bfinance\b/iu,
    pageTerms: [/\bfinance\b/iu],
    sectionHeading: /\bfinance\s+committee\b/iu,
  },
  {
    canonical: 'tree-warden',
    matchTitle: /\btree\s+warden\b/iu,
    pageTerms: [/\btree\s+warden\b/iu],
    sectionHeading: /\btree\s+warden\b/iu,
  },
  {
    canonical: 'town-clerk',
    matchTitle: /\b(?:town|city)\s+clerk\b|^clerk$/iu,
    pageTerms: [/\b(?:town|city)\s+clerk\b/iu, /\bclerk\b/iu],
    sectionHeading: /\b(?:town|city)\s+clerk\b/iu,
  },
  {
    canonical: 'town-treasurer',
    matchTitle: /\btreasurer\b|\bcollector\b/iu,
    pageTerms: [/\btreasurer\b/iu, /\bcollector\b/iu],
    sectionHeading: /\b(?:town|city)\s+(?:treasurer|collector)\b/iu,
  },
  {
    canonical: 'light-commission',
    matchTitle: /\b(?:electric|municipal)\s+light\b|\blight\s+(?:board|commission)/iu,
    pageTerms: [/\blight\b/iu],
    sectionHeading: /\b(?:electric|municipal)\s+light\s+(?:board|commission)\b/iu,
  },
  {
    canonical: 'school-committee',
    matchTitle: /\bschool\s+(?:committee|cttee|board)\b/iu,
    pageTerms: [/\bschool\s+(?:committee|board)\b/iu, /\bschool\b/iu],
    sectionHeading: /\bschool\s+(?:committee|board)\b/iu,
  },
  {
    canonical: 'city-council',
    matchTitle: /\b(?:city|town)\s+council|\bcouncil(?:or|lor)\b|\balderm[ae]n\b/iu,
    pageTerms: [/\bcouncil/iu, /\balderm[ae]n\b/iu],
    sectionHeading: /\b(?:city|town)\s+council\b/iu,
  },
  {
    canonical: 'mayor',
    matchTitle: /\bmayor\b/iu,
    pageTerms: [/\bmayor\b/iu],
    sectionHeading: /\boffice\s+of\s+the\s+mayor\b/iu,
  },
];

export type TermEndProvenance = 'printed_on_page' | 'printed_in_archive' | 'derived_from_cycle';

export type UnverifiedLeadReason =
  | 'refused_host'
  | 'scan_pdf'
  | 'script_shell'
  | 'fetch_error'
  | 'deferred'
  | 'no_official_page'
  | 'not_found_on_page'
  | 'past_or_former'
  | 'not_elected'
  | 'unknown_selection'
  | 'expired_term'
  | 'invalid_name';

export type UnverifiedTownLead = {
  readonly municipality: string;
  readonly postTitle: string;
  readonly pageUrl: string | null;
  readonly reason: UnverifiedLeadReason;
  readonly status: number | null;
};

export type VerifiedTownBoardEntry = {
  readonly row: DirectoryRow;
  readonly verifiedUrl: string;
  readonly termEndYear: number | null;
  readonly termEndProvenance: TermEndProvenance | null;
  readonly termEndInferred: boolean;
};

export type MaTownBoardsDiagnostics = {
  readonly totalLeads: number;
  readonly eligibleElectedLeads: number;
  readonly verifiedCount: number;
  readonly verifiedWithTermEnd: number;
  readonly verifiedWithPrintedTermEnd: number;
  readonly verifiedWithDerivedTermEnd: number;
  readonly pagesFetched: number;
  readonly pagesRefused: readonly string[];
  readonly pagesFailed: readonly string[];
  readonly pagesScanPdf: readonly string[];
  readonly pagesScriptShell: readonly string[];
  readonly unverifiedByReason: Readonly<Record<UnverifiedLeadReason, number>>;
  readonly unverifiedLeads: readonly UnverifiedTownLead[];
};

export type ExtractedTownPage =
  | {
      readonly kind: 'text';
      readonly headingText: string;
      readonly bodyText: string;
      readonly isPdf: boolean;
    }
  | { readonly kind: 'scan_pdf'; readonly alphaChars: number }
  | { readonly kind: 'script_shell'; readonly alphaChars: number };

// ---------------------------------------------------------------------------------------------
// 1. Official Massachusetts town page URL validation

function hostMatchesSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function registrableDomain(host: string): string {
  const parts = host.toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  if (parts.at(-1) === 'us' && parts.at(-2) === 'ma' && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

function municipalitySlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/gu, '');
}

/**
 * True when `rawUrl` points to a Massachusetts municipality's own official page (not a news
 * outlet, charter library, state agency portal, wiki, or social-media host).
 */
export function isOfficialMaTownUrl(
  rawUrl: string,
  opts?: {
    readonly municipalityName?: string | undefined;
    readonly jurisdictionWebsite?: string | null | undefined;
    readonly officialsDirectoryUrl?: string | null | undefined;
  },
): boolean {
  const safe = officialUrl(rawUrl);
  if (safe === null) return false;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (NON_TOWN_HOST_SUFFIXES.some((suffix) => hostMatchesSuffix(host, suffix))) {
    return false;
  }

  for (const reference of [opts?.jurisdictionWebsite, opts?.officialsDirectoryUrl]) {
    if (reference === null || reference === undefined) continue;
    const safeRef = officialUrl(reference);
    if (safeRef === null) continue;
    try {
      const refHost = new URL(safeRef).hostname.toLowerCase();
      if (
        !NON_TOWN_HOST_SUFFIXES.some((suffix) => hostMatchesSuffix(refHost, suffix)) &&
        registrableDomain(host) === registrableDomain(refHost)
      ) {
        return true;
      }
    } catch {
      continue;
    }
  }

  if (host.endsWith('.gov') || host.endsWith('.ma.us')) {
    return true;
  }

  const slug = opts?.municipalityName ? municipalitySlug(opts.municipalityName) : '';
  if (
    slug.length >= 4 &&
    /\.(?:org|us|net|com)$/u.test(host) &&
    host.replace(/[^a-z0-9]/gu, '').includes(slug)
  ) {
    return true;
  }
  return false;
}

/** Ordered candidate official town page URLs for one archive lead. */
export function candidateTownPageUrls(lead: CivicDataLead): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | null): void => {
    if (raw === null) return;
    const safe = officialUrl(raw);
    if (safe === null || seen.has(safe)) return;
    if (
      !isOfficialMaTownUrl(safe, {
        municipalityName: lead.municipalityName,
        jurisdictionWebsite: lead.jurisdictionWebsite,
        officialsDirectoryUrl: lead.officialsDirectoryUrl,
      })
    ) {
      return;
    }
    seen.add(safe);
    out.push(safe);
  };
  for (const url of lead.sourceUrls) add(url);
  add(lead.officialsDirectoryUrl);
  return out;
}

// ---------------------------------------------------------------------------------------------
// 2. HTML & PDF extraction with scan/script-shell detection

function foldText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[-–—/]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function countAlphaChars(text: string): number {
  const matches = text.match(/[A-Za-z]/gu);
  return matches === null ? 0 : matches.length;
}

function looksLikePdf(bytes: Uint8Array, contentType: string | null, url: string): boolean {
  if (contentType !== null && /application\/pdf/iu.test(contentType)) return true;
  if (/\.pdf(?:[?#]|$)/iu.test(url)) return true;
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Extracts text from a fetched town HTML page or PDF strictly in memory, classifying scanned
 * image PDFs (`scan_pdf`) and JavaScript-only shells (`script_shell`) explicitly.
 */
export async function extractTownPageDocument(
  bytes: Uint8Array,
  contentType: string | null,
  url: string,
): Promise<ExtractedTownPage> {
  if (looksLikePdf(bytes, contentType, url)) {
    let pages: readonly (readonly { readonly str: string }[])[];
    try {
      pages = await pdfItems(bytes);
    } catch {
      return { kind: 'scan_pdf', alphaChars: 0 };
    }
    const text = words(pages.flatMap((page) => page.map((item) => item.str)).join(' '));
    const alphaChars = countAlphaChars(text);
    if (pages.length === 0 || alphaChars < MIN_PDF_ALPHA_CHARS) {
      return { kind: 'scan_pdf', alphaChars };
    }
    const headingText = words(
      (pages[0] ?? [])
        .slice(0, 25)
        .map((item) => item.str)
        .join(' '),
    );
    return { kind: 'text', headingText, bodyText: text, isPdf: true };
  }

  const html = new TextDecoder('utf-8').decode(bytes);
  const $ = load(html);
  const scriptCount = $('script').length;
  const hasSpaRoot = $('#root, #app, #__next, [data-reactroot], [ng-app], app-root').length > 0;
  const headingParts = [
    $('title').text(),
    ...$('h1')
      .toArray()
      .map((el) => $(el).text()),
  ];
  const headingText = words(headingParts.join(' '));
  $('script, style, noscript, template, iframe, svg').remove();
  // Insert spaces around block elements so adjacent cells/paragraphs do not glue words together.
  $('p, div, li, tr, td, th, br, h1, h2, h3, h4, h5, h6, dt, dd, section, article, span').append(
    ' ',
  );
  const bodyText = words($('body').length > 0 ? $('body').text() : $.root().text());
  const alphaChars = countAlphaChars(bodyText);
  const jsRequired =
    /\b(?:enable\s+javascript|javascript\s+is\s+required|turn\s+on\s+javascript)\b/iu.test(
      bodyText,
    );
  if (alphaChars < MIN_HTML_ALPHA_CHARS && (scriptCount > 0 || hasSpaRoot || jsRequired)) {
    return { kind: 'script_shell', alphaChars };
  }
  return { kind: 'text', headingText, bodyText, isPdf: false };
}

// ---------------------------------------------------------------------------------------------
// 3. Proof-by-presence verification (name beside post + term-end provenance)

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function normalizedNameWords(rawName: string): string[] {
  const withoutNick = foldText(rawName.replace(/['"(][^'")]{1,24}['")]/gu, ' '));
  return withoutNick
    .replace(/[^a-z ]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token !== '' && !SUFFIX_TOKENS.has(token));
}

function postTermPatterns(
  postTitle: string,
  organizationName: string,
  role: string,
): readonly RegExp[] {
  const combined = `${postTitle} ${organizationName} ${role}`;
  for (const rule of POST_KEYWORD_RULES) {
    if (rule.matchTitle.test(combined)) {
      return rule.pageTerms;
    }
  }
  const fallbackWords = foldText(combined)
    .replace(/[^a-z ]/gu, ' ')
    .split(/\s+/u)
    .filter((w) => w.length >= 4 && !GENERIC_POST_WORDS.has(w));
  const unique = [...new Set(fallbackWords)];
  return unique.map((word) => new RegExp(`\\b${escapeRegExp(word)}`, 'iu'));
}

function isOtherBoardHeadingBetween(
  windowBefore: string,
  leadPatterns: readonly RegExp[],
): boolean {
  let lastLeadIdx = -1;
  for (const pat of leadPatterns) {
    const flags = pat.flags.includes('g') ? pat.flags : `${pat.flags}g`;
    for (const m of windowBefore.matchAll(new RegExp(pat.source, flags))) {
      if (m.index > lastLeadIdx) lastLeadIdx = m.index;
    }
  }
  if (lastLeadIdx === -1) return false;
  const afterLead = windowBefore.slice(lastLeadIdx);
  for (const rule of POST_KEYWORD_RULES) {
    const isOwnRule = rule.pageTerms.some((term) =>
      leadPatterns.some((leadPat) => leadPat.source === term.source),
    );
    if (isOwnRule) continue;
    if (rule.sectionHeading.test(afterLead)) {
      return true;
    }
  }
  return false;
}

function extractPrintedTermEndYear(
  rawBody: string,
  matchStart: number,
  matchEnd: number,
  leadTermEndYear: number | null,
): number | null {
  const windowStart = Math.max(0, matchStart - 12);
  const windowEnd = Math.min(rawBody.length, matchEnd + 120);
  const snippet = rawBody.slice(windowStart, windowEnd);

  for (const pattern of EXPLICIT_TERM_END_PATTERNS) {
    const match = pattern.exec(snippet);
    if (match?.[1] !== undefined) {
      const yr = Number.parseInt(match[1], 10);
      if (yr >= MIN_TERM_END_YEAR && yr <= MAX_TERM_END_YEAR) return yr;
    }
  }

  if (
    leadTermEndYear !== null &&
    leadTermEndYear >= MIN_TERM_END_YEAR &&
    leadTermEndYear <= MAX_TERM_END_YEAR
  ) {
    const yrRe = new RegExp(`\\b${String(leadTermEndYear)}\\b`, 'gu');
    for (const m of snippet.matchAll(yrRe)) {
      const beforeYear = snippet.slice(Math.max(0, m.index - 24), m.index);
      if (!TERM_START_CUE_BEFORE_YEAR_RE.test(beforeYear)) {
        return leadTermEndYear;
      }
    }
  }
  return null;
}

function isTermExpired(termEnd: string, readOn: string): boolean {
  if (/^\d{4}$/u.test(termEnd)) {
    return termEnd < readOn.slice(0, 4);
  }
  if (/^\d{4}-\d{2}$/u.test(termEnd)) {
    return termEnd < readOn.slice(0, 7);
  }
  return termEnd < readOn;
}

function sanitizeTermYear(termEnd: string | null): {
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
} {
  if (termEnd === null) return { termEnd: null, termEndYear: null };
  const year = Number.parseInt(termEnd.slice(0, 4), 10);
  if (!Number.isInteger(year) || year < MIN_TERM_END_YEAR || year > MAX_TERM_END_YEAR) {
    return { termEnd: null, termEndYear: null };
  }
  return { termEnd, termEndYear: year };
}

export type VerifyLeadOutcome =
  | {
      readonly kind: 'verified';
      readonly entry: VerifiedTownBoardEntry;
    }
  | {
      readonly kind: 'rejected';
      readonly reason: Extract<
        UnverifiedLeadReason,
        'not_found_on_page' | 'past_or_former' | 'expired_term' | 'invalid_name'
      >;
    };

/**
 * Verifies one elected archive lead against extracted text from the municipality's own official
 * page. Returns `verified` ONLY when the person's name stands beside their post on the page.
 */
export function verifyLeadOnTownPage(
  lead: CivicDataLead,
  doc: Extract<ExtractedTownPage, { readonly kind: 'text' }>,
  opts: { readonly verifiedUrl: string; readonly readOn: string },
): VerifyLeadOutcome {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'rejected', reason: 'not_found_on_page' };
  }
  const holder = parseRosterPerson(lead.personName);
  if (holder === null) {
    return { kind: 'rejected', reason: 'invalid_name' };
  }
  const nameWords = normalizedNameWords(lead.personName);
  const firstWord = nameWords[0];
  const lastWord = nameWords.at(-1);
  if (nameWords.length < 2 || firstWord === undefined || lastWord === undefined) {
    return { kind: 'rejected', reason: 'invalid_name' };
  }
  const firstPrefix = firstWord.length >= 3 ? firstWord.slice(0, 3) : firstWord;

  const foldedBody = foldText(doc.bodyText);
  const foldedHeading = foldText(doc.headingText);
  const postPatterns = postTermPatterns(lead.postTitle, lead.organizationName, lead.role);
  const distinctBoardHeadings = POST_KEYWORD_RULES.filter((rule) =>
    rule.sectionHeading.test(foldedBody),
  ).length;
  const isMultiBoardPage = distinctBoardHeadings >= 2;
  const headingMatchesPost =
    !isMultiBoardPage && postPatterns.some((pat) => pat.test(foldedHeading));

  const hasStarredResignedFootnote = STARRED_RESIGNED_FOOTNOTE_RE.test(foldedBody);
  const lastRe = new RegExp(`\\b${escapeRegExp(lastWord)}\\b`, 'gu');
  let sawNameButPast = false;
  let verifiedMatch: { readonly start: number; readonly end: number } | null = null;

  for (const m of foldedBody.matchAll(lastRe)) {
    const matchStart = m.index;
    const matchEnd = matchStart + m[0].length;

    const nearRaw = foldedBody.slice(
      Math.max(0, matchStart - 55),
      Math.min(foldedBody.length, matchEnd + 45),
    );
    const nearTokens = nearRaw
      .replace(/[^a-z ]/gu, ' ')
      .split(/\s+/u)
      .filter(Boolean);
    const hasFirstBeside = nearTokens.some((tok) =>
      firstWord.length >= 3 ? tok.startsWith(firstPrefix) : tok === firstWord,
    );
    if (!hasFirstBeside) continue;

    const beforeTight = foldedBody.slice(Math.max(0, matchStart - 60), matchStart);
    const aroundTight = foldedBody.slice(
      Math.max(0, matchStart - 45),
      Math.min(foldedBody.length, matchEnd + 35),
    );
    const adjacentStar = foldedBody.slice(
      Math.max(0, matchStart - 16),
      Math.min(foldedBody.length, matchEnd + 6),
    );
    if (
      PAST_OR_NON_SITTING_RE.test(beforeTight) ||
      PAST_OR_NON_SITTING_RE.test(aroundTight) ||
      (hasStarredResignedFootnote && adjacentStar.includes('*'))
    ) {
      sawNameButPast = true;
      continue;
    }
    if (/\bappointed\b/iu.test(aroundTight) && !/\belected\b/iu.test(aroundTight)) {
      sawNameButPast = true;
      continue;
    }

    const postWindowBefore = foldedBody.slice(Math.max(0, matchStart - 350), matchStart);
    const postWindowAround = foldedBody.slice(
      Math.max(0, matchStart - 350),
      Math.min(foldedBody.length, matchEnd + 200),
    );
    const titleWindowAround = foldedBody.slice(
      Math.max(0, matchStart - 200),
      Math.min(foldedBody.length, matchEnd + 200),
    );

    const postBesideRaw = postPatterns.some((pat) => pat.test(postWindowAround));
    const postBesideClean =
      postBesideRaw && !isOtherBoardHeadingBetween(postWindowBefore, postPatterns);
    const dedicatedPageBesideCue = headingMatchesPost && BOARD_TITLE_CUE_RE.test(titleWindowAround);

    if (postBesideClean || dedicatedPageBesideCue) {
      verifiedMatch = { start: matchStart, end: matchEnd };
      break;
    }
  }

  if (verifiedMatch === null) {
    return {
      kind: 'rejected',
      reason: sawNameButPast ? 'past_or_former' : 'not_found_on_page',
    };
  }

  const printedOnPageYear = extractPrintedTermEndYear(
    foldedBody,
    verifiedMatch.start,
    verifiedMatch.end,
    lead.termEndYear,
  );

  let termEnd: string | null = null;
  let termEndYear: number | null = null;
  let termEndProvenance: TermEndProvenance | null = null;
  let termEndInferred = false;

  if (printedOnPageYear !== null) {
    termEnd = String(printedOnPageYear);
    termEndYear = printedOnPageYear;
    termEndProvenance = 'printed_on_page';
    termEndInferred = false;
  } else if (lead.termEnd !== null) {
    const clean = sanitizeTermYear(lead.termEnd);
    if (clean.termEnd !== null && clean.termEndYear !== null) {
      termEnd = clean.termEnd;
      termEndYear = clean.termEndYear;
      termEndProvenance = lead.termEndDerived ? 'derived_from_cycle' : 'printed_in_archive';
      termEndInferred = lead.termEndDerived;
    }
  }

  if (termEnd !== null && isTermExpired(termEnd, opts.readOn)) {
    return { kind: 'rejected', reason: 'expired_term' };
  }

  const rawPostTitle = titleCasePlace(lead.postTitle);
  const orgTitle = lead.organizationName.trim() !== '' ? titleCasePlace(lead.organizationName) : '';
  const officeTitle =
    GENERIC_POST_TITLE_RE.test(rawPostTitle) && orgTitle !== ''
      ? words(`${orgTitle} ${rawPostTitle}`)
      : rawPostTitle;
  const bodyName =
    orgTitle !== '' &&
    (BOARD_BODY_RE.test(lead.organizationName) ||
      /\b(?:board|commission|committee|authority|trustees|council)\b/iu.test(lead.organizationName))
      ? orgTitle
      : BOARD_BODY_RE.test(lead.postTitle)
        ? titleCasePlace(lead.postTitle.replace(/\s+Member$/iu, ''))
        : null;
  const postKind = canonicalMaPostKind(`${officeTitle} ${lead.organizationName}`);
  const isGoverningBody = MA_GOVERNING_BODY_POST_KINDS.has(postKind);

  const termStart =
    lead.termStart !== null && lead.termStart <= opts.readOn ? lead.termStart : null;

  const provenanceTag =
    termEnd === null
      ? 'verified on town page'
      : termEndProvenance === 'printed_on_page'
        ? `term end ${termEnd} printed on town page`
        : termEndProvenance === 'derived_from_cycle'
          ? `term end ${termEnd} inferred from election cycle`
          : `term end ${termEnd} from archive lead`;

  const quote = words(
    `${lead.municipalityName} | ${officeTitle} | ${holder.full} (${provenanceTag})`,
  );

  const row = directoryRow({
    directory: MA_TOWN_BOARDS.key,
    unit: {
      state: 'MA',
      name: lead.municipalityName,
      kind: lead.unitKind,
      county: null,
    },
    officeTitle,
    bodyName,
    seat: lead.seat,
    holder,
    role: null,
    termStart,
    termEnd,
    bodySize:
      isGoverningBody && lead.postSeats !== null && lead.postSeats > 1 ? lead.postSeats : null,
    selection: 'elected',
    unitSite: lead.jurisdictionWebsite,
    bodyPage: opts.verifiedUrl,
    sourceUrl: opts.verifiedUrl,
    quote,
    readOn: opts.readOn,
  });

  return {
    kind: 'verified',
    entry: {
      row,
      verifiedUrl: opts.verifiedUrl,
      termEndYear,
      termEndProvenance,
      termEndInferred,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Template comparison utility against data/templates/ma/municipal.yaml

export type MaTemplateOfficeSpec = {
  readonly governmentType: 'city' | 'town';
  readonly key: string;
  readonly officeType: string;
  readonly title: string;
  readonly namePattern: string | null;
  readonly seatCount: number | null;
  readonly bodySize: number | null;
  readonly canonicalKind: string;
};

export type MaTemplateComparisonStatus =
  | 'matches_template'
  | 'template_seat_count_unset'
  | 'seat_count_differs'
  | 'missing_from_template'
  | 'unknown_selection_mode'
  | 'appointed_excluded'
  | 'mixed_selection_mode';

export type MaTemplatePostComparison = {
  readonly municipalityName: string;
  readonly unitKind: CivicDataUnitKind;
  readonly postId: string;
  readonly postTitle: string;
  readonly canonicalKind: string;
  readonly archiveSeats: number;
  readonly membershipCount: number;
  readonly selectionMode: CivicDataPostSelectionMode;
  readonly safeToAssumeElected: boolean;
  readonly templateOfficeKey: string | null;
  readonly templateSeats: number | null;
  readonly status: MaTemplateComparisonStatus;
  readonly sourceUrls: readonly string[];
};

export type MaTemplateComparisonReport = {
  readonly totalPosts: number;
  readonly electedPosts: number;
  readonly unknownSelectionPosts: number;
  readonly appointedPosts: number;
  readonly mixedSelectionPosts: number;
  readonly matchesTemplate: number;
  readonly templateSeatCountUnset: number;
  readonly seatCountDiffers: number;
  readonly missingFromTemplate: number;
  readonly differences: readonly MaTemplatePostComparison[];
  readonly flaggedUnknownOrAppointed: readonly MaTemplatePostComparison[];
  readonly all: readonly MaTemplatePostComparison[];
};

const MaTemplateYamlSchema = z.object({
  state: z.string(),
  government_types: z.array(
    z.object({
      key: z.string(),
      offices: z.array(
        z.object({
          key: z.string(),
          office_type: z.string(),
          title: z.string(),
          applies_to: z
            .object({
              name_pattern: z.string().nullable().optional(),
            })
            .nullable()
            .optional(),
          seats: z
            .object({
              count: z.object({ value: z.number().int() }).nullable().optional(),
              district_count: z.object({ value: z.number().int() }).nullable().optional(),
            })
            .optional(),
          body_size: z.object({ value: z.number().int() }).nullable().optional(),
        }),
      ),
    }),
  ),
});

/** Canonicalizes a Massachusetts municipal office/post title for template comparison. */
export function canonicalMaPostKind(title: string): string {
  for (const rule of POST_KEYWORD_RULES) {
    if (rule.matchTitle.test(title)) {
      return rule.canonical;
    }
  }
  const slug = foldText(title)
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return `other:${slug || 'unknown'}`;
}

/** Parses `data/templates/ma/municipal.yaml` into template office specs for comparison. */
export function parseMaMunicipalTemplate(yamlText: string): readonly MaTemplateOfficeSpec[] {
  let raw: unknown;
  try {
    raw = parseYaml(yamlText, 'data/templates/ma/municipal.yaml');
  } catch (error) {
    if (error instanceof DataFileError) return [];
    throw error;
  }
  const parsed = MaTemplateYamlSchema.safeParse(raw);
  if (!parsed.success) return [];

  const specs: MaTemplateOfficeSpec[] = [];
  for (const govType of parsed.data.government_types) {
    if (govType.key !== 'city' && govType.key !== 'town') continue;
    for (const office of govType.offices) {
      const seatCount = office.seats?.count?.value ?? office.seats?.district_count?.value ?? null;
      const bodySize = office.body_size?.value ?? null;
      const cleanTitle = office.title.replace(/\{jurisdiction\}\s*/gu, '').trim();
      specs.push({
        governmentType: govType.key,
        key: office.key,
        officeType: office.office_type,
        title: cleanTitle,
        namePattern: office.applies_to?.name_pattern ?? null,
        seatCount,
        bodySize,
        canonicalKind: canonicalMaPostKind(cleanTitle),
      });
    }
  }
  return specs;
}

/** Loads `data/templates/ma/municipal.yaml` from the repository tree. */
export async function loadMaMunicipalTemplate(
  templatePath: string = join(repoRoot(), 'data', 'templates', 'ma', 'municipal.yaml'),
): Promise<readonly MaTemplateOfficeSpec[]> {
  const text = await readFile(templatePath, 'utf8');
  return parseMaMunicipalTemplate(text);
}

function templateMatchesUnit(spec: MaTemplateOfficeSpec, post: CivicDataPostSummary): boolean {
  const expectedType: 'city' | 'town' = post.unitKind === 'city' ? 'city' : 'town';
  if (spec.governmentType !== expectedType) return false;
  if (spec.namePattern === null) return true;
  const censusName = `${post.municipalityName} ${expectedType}`;
  try {
    return new RegExp(spec.namePattern, 'iu').test(censusName);
  } catch {
    return false;
  }
}

/**
 * Compares Civic-Data Massachusetts post summaries & seat counts against `municipal.yaml`.
 * Explicitly flags rows with `unknown`, `appointed`, or `mixed` selection mode so appointed
 * boards are never assumed to be elected.
 */
export function compareCivicDataPostsWithMaTemplate(
  posts: readonly CivicDataPostSummary[],
  templateSpecs: readonly MaTemplateOfficeSpec[],
): MaTemplateComparisonReport {
  const all: MaTemplatePostComparison[] = [];
  const differences: MaTemplatePostComparison[] = [];
  const flaggedUnknownOrAppointed: MaTemplatePostComparison[] = [];

  let electedPosts = 0;
  let unknownSelectionPosts = 0;
  let appointedPosts = 0;
  let mixedSelectionPosts = 0;
  let matchesTemplate = 0;
  let templateSeatCountUnset = 0;
  let seatCountDiffers = 0;
  let missingFromTemplate = 0;

  for (const post of posts) {
    const canonicalKind = canonicalMaPostKind(`${post.postTitle} ${post.organizationName}`);

    if (post.selectionMode !== 'elected') {
      const status: MaTemplateComparisonStatus =
        post.selectionMode === 'appointed'
          ? 'appointed_excluded'
          : post.selectionMode === 'mixed'
            ? 'mixed_selection_mode'
            : 'unknown_selection_mode';
      if (post.selectionMode === 'appointed') appointedPosts += 1;
      else if (post.selectionMode === 'mixed') mixedSelectionPosts += 1;
      else unknownSelectionPosts += 1;

      const entry: MaTemplatePostComparison = {
        municipalityName: post.municipalityName,
        unitKind: post.unitKind,
        postId: post.postId,
        postTitle: post.postTitle,
        canonicalKind,
        archiveSeats: post.seats,
        membershipCount: post.membershipCount,
        selectionMode: post.selectionMode,
        safeToAssumeElected: false,
        templateOfficeKey: null,
        templateSeats: null,
        status,
        sourceUrls: post.sourceUrls,
      };
      all.push(entry);
      flaggedUnknownOrAppointed.push(entry);
      continue;
    }

    electedPosts += 1;
    const matchingSpecs = templateSpecs.filter(
      (spec) => spec.canonicalKind === canonicalKind && templateMatchesUnit(spec, post),
    );
    // Prefer specific city charter specs (with namePattern) over generic placeholders.
    matchingSpecs.sort((a, b) => (a.namePattern !== null ? -1 : b.namePattern !== null ? 1 : 0));
    const matched = matchingSpecs[0] ?? null;

    if (matched === null) {
      missingFromTemplate += 1;
      const entry: MaTemplatePostComparison = {
        municipalityName: post.municipalityName,
        unitKind: post.unitKind,
        postId: post.postId,
        postTitle: post.postTitle,
        canonicalKind,
        archiveSeats: post.seats,
        membershipCount: post.membershipCount,
        selectionMode: post.selectionMode,
        safeToAssumeElected: true,
        templateOfficeKey: null,
        templateSeats: null,
        status: 'missing_from_template',
        sourceUrls: post.sourceUrls,
      };
      all.push(entry);
      differences.push(entry);
      continue;
    }

    const templateExpectedSeats = matched.bodySize ?? matched.seatCount;
    let status: MaTemplateComparisonStatus;
    if (templateExpectedSeats === null) {
      status = 'template_seat_count_unset';
      templateSeatCountUnset += 1;
    } else if (templateExpectedSeats === post.seats) {
      status = 'matches_template';
      matchesTemplate += 1;
    } else {
      status = 'seat_count_differs';
      seatCountDiffers += 1;
    }

    const entry: MaTemplatePostComparison = {
      municipalityName: post.municipalityName,
      unitKind: post.unitKind,
      postId: post.postId,
      postTitle: post.postTitle,
      canonicalKind,
      archiveSeats: post.seats,
      membershipCount: post.membershipCount,
      selectionMode: post.selectionMode,
      safeToAssumeElected: true,
      templateOfficeKey: matched.key,
      templateSeats: templateExpectedSeats,
      status,
      sourceUrls: post.sourceUrls,
    };
    all.push(entry);
    if (status !== 'matches_template') {
      differences.push(entry);
    }
  }

  return {
    totalPosts: posts.length,
    electedPosts,
    unknownSelectionPosts,
    appointedPosts,
    mixedSelectionPosts,
    matchesTemplate,
    templateSeatCountUnset,
    seatCountDiffers,
    missingFromTemplate,
    differences,
    flaggedUnknownOrAppointed,
    all,
  };
}

// ---------------------------------------------------------------------------------------------
// 5. Live town-page verification reader

type PageFetchCacheEntry =
  | { readonly kind: 'doc'; readonly finalUrl: string; readonly doc: ExtractedTownPage }
  | { readonly kind: 'refused'; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error' };

export type ReadMaTownBoardsOptions = {
  /** Optional pre-loaded leads (for deterministic testing without fetching the tarball). */
  readonly leads?: readonly CivicDataLead[] | undefined;
  /** Optional pre-loaded posts (for template comparison). */
  readonly posts?: readonly CivicDataPostSummary[] | undefined;
  /** Optional Civic-Data archive loader overrides. */
  readonly archiveOptions?: LoadCivicDataOptions | undefined;
  /** Maximum distinct town pages to fetch in one run (defaults to unlimited). */
  readonly maxPages?: number | undefined;
  /** Optional pre-parsed template specs to produce a template comparison report. */
  readonly templateSpecs?: readonly MaTemplateOfficeSpec[] | undefined;
};

export type MaTownBoardsDetailedResult = {
  readonly read: DirectoryRead;
  readonly verifiedEntries: readonly VerifiedTownBoardEntry[];
  readonly diagnostics: MaTownBoardsDiagnostics;
  readonly templateComparison: MaTemplateComparisonReport | null;
};

function emptyUnverifiedCounts(): Record<UnverifiedLeadReason, number> {
  return {
    refused_host: 0,
    scan_pdf: 0,
    script_shell: 0,
    fetch_error: 0,
    deferred: 0,
    no_official_page: 0,
    not_found_on_page: 0,
    past_or_former: 0,
    not_elected: 0,
    unknown_selection: 0,
    expired_term: 0,
    invalid_name: 0,
  };
}

/**
 * Runs the Massachusetts town boards verification pipeline:
 * 1. Reads leads from Civic-Data (never publishing directly from the archive).
 * 2. Filters strictly to `how_seated === 'elected'` leads with an official town page URL.
 * 3. Streams each town page strictly in memory (`transientStream: true`) through `ctx.fetcher`.
 * 4. Publishes a `DirectoryRow` ONLY when the person stands beside their post on the town page.
 * 5. Records scans, script shells, refused hosts, and unverified leads in structured diagnostics.
 */
export async function readMaTownBoardsDetailed(
  ctx: RunContext,
  opts?: ReadMaTownBoardsOptions,
): Promise<MaTownBoardsDetailedResult> {
  const directory = MA_TOWN_BOARDS.key;
  let leads: readonly CivicDataLead[];
  let posts: readonly CivicDataPostSummary[];

  if (opts?.leads !== undefined) {
    leads = opts.leads;
    posts = opts.posts ?? [];
  } else {
    let archive;
    try {
      archive = await loadCivicDataLeads(ctx, {
        state: 'MA',
        tiers: ['municipal'],
        ...opts?.archiveOptions,
      });
    } catch {
      const emptyDiag: MaTownBoardsDiagnostics = {
        totalLeads: 0,
        eligibleElectedLeads: 0,
        verifiedCount: 0,
        verifiedWithTermEnd: 0,
        verifiedWithPrintedTermEnd: 0,
        verifiedWithDerivedTermEnd: 0,
        pagesFetched: 0,
        pagesRefused: [],
        pagesFailed: [],
        pagesScanPdf: [],
        pagesScriptShell: [],
        unverifiedByReason: emptyUnverifiedCounts(),
        unverifiedLeads: [],
      };
      return {
        read: readFailure(directory, { kind: 'fetch_error', url: MA_TOWN_BOARDS_URL }),
        verifiedEntries: [],
        diagnostics: emptyDiag,
        templateComparison: null,
      };
    }
    leads = archive.leads;
    posts = opts?.posts ?? archive.posts;
  }

  const templateComparison =
    opts?.templateSpecs !== undefined
      ? compareCivicDataPostsWithMaTemplate(posts, opts.templateSpecs)
      : null;

  const unverifiedCounts = emptyUnverifiedCounts();
  const unverifiedLeads: UnverifiedTownLead[] = [];
  const recordUnverified = (item: UnverifiedTownLead): void => {
    unverifiedCounts[item.reason] += 1;
    unverifiedLeads.push(item);
  };

  // Separate eligible elected leads with at least one official town page URL.
  const eligible: { readonly lead: CivicDataLead; readonly urls: readonly string[] }[] = [];
  for (const lead of leads) {
    if (lead.state !== 'MA') continue;
    if (lead.howSeated === null) {
      recordUnverified({
        municipality: lead.municipalityName,
        postTitle: lead.postTitle,
        pageUrl: null,
        reason: 'unknown_selection',
        status: null,
      });
      continue;
    }
    if (lead.howSeated !== 'elected') {
      recordUnverified({
        municipality: lead.municipalityName,
        postTitle: lead.postTitle,
        pageUrl: null,
        reason: 'not_elected',
        status: null,
      });
      continue;
    }
    if (lead.termEnd !== null) {
      const clean = sanitizeTermYear(lead.termEnd);
      if (clean.termEnd !== null && isTermExpired(clean.termEnd, ctx.today)) {
        recordUnverified({
          municipality: lead.municipalityName,
          postTitle: lead.postTitle,
          pageUrl: lead.sourceUrls[0] ?? null,
          reason: 'expired_term',
          status: null,
        });
        continue;
      }
    }
    const urls = candidateTownPageUrls(lead);
    if (urls.length === 0) {
      recordUnverified({
        municipality: lead.municipalityName,
        postTitle: lead.postTitle,
        pageUrl: null,
        reason: 'no_official_page',
        status: null,
      });
      continue;
    }
    eligible.push({ lead, urls });
  }

  const pageCache = new Map<string, PageFetchCacheEntry>();
  const refusedSet = new Set<string>();
  const failedSet = new Set<string>();
  const scanPdfSet = new Set<string>();
  const scriptShellSet = new Set<string>();
  let pagesFetched = 0;

  const fetchTownPage = async (url: string): Promise<PageFetchCacheEntry> => {
    const cached = pageCache.get(url);
    if (cached !== undefined) return cached;
    if (opts?.maxPages !== undefined && pagesFetched >= opts.maxPages) {
      return { kind: 'deferred' };
    }
    const res = await readInMemory(
      ctx.fetcher,
      {
        url,
        class: 'crawl',
        state: 'MA',
        transientStream: true,
      },
      MAX_TOWN_PAGE_BYTES,
    );
    if (res.kind !== 'read') {
      const fail = failureOf(url, res);
      let entry: PageFetchCacheEntry;
      if (fail.kind === 'deferred') {
        entry = { kind: 'deferred' };
      } else if (fail.kind === 'refused') {
        refusedSet.add(url);
        entry = { kind: 'refused', status: fail.status };
      } else {
        failedSet.add(url);
        entry = { kind: 'fetch_error' };
      }
      pageCache.set(url, entry);
      return entry;
    }
    pagesFetched += 1;
    const doc = await extractTownPageDocument(res.bytes, res.contentType, res.finalUrl);
    if (doc.kind === 'scan_pdf') scanPdfSet.add(url);
    else if (doc.kind === 'script_shell') scriptShellSet.add(url);
    const entry: PageFetchCacheEntry = { kind: 'doc', finalUrl: res.finalUrl, doc };
    pageCache.set(url, entry);
    return entry;
  };

  const verifiedEntries: VerifiedTownBoardEntry[] = [];
  const seenRowKeys = new Set<string>();

  for (const { lead, urls } of eligible) {
    let resolved = false;
    let lastReason: UnverifiedLeadReason = 'not_found_on_page';
    let lastUrl: string | null = urls[0] ?? null;
    let lastStatus: number | null = null;

    for (const url of urls) {
      const fetched = await fetchTownPage(url);
      lastUrl = url;
      if (fetched.kind === 'refused') {
        lastReason = 'refused_host';
        lastStatus = fetched.status;
        continue;
      }
      if (fetched.kind === 'deferred') {
        lastReason = 'deferred';
        lastStatus = null;
        continue;
      }
      if (fetched.kind === 'fetch_error') {
        lastReason = 'fetch_error';
        lastStatus = null;
        continue;
      }
      if (fetched.doc.kind === 'scan_pdf') {
        lastReason = 'scan_pdf';
        lastStatus = null;
        continue;
      }
      if (fetched.doc.kind === 'script_shell') {
        lastReason = 'script_shell';
        lastStatus = null;
        continue;
      }

      const verifiedUrl = officialUrl(fetched.finalUrl) ?? url;
      const outcome = verifyLeadOnTownPage(lead, fetched.doc, {
        verifiedUrl,
        readOn: ctx.today,
      });
      if (outcome.kind === 'verified') {
        const row = outcome.entry.row;
        const dedupeKey = `${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
        if (!seenRowKeys.has(dedupeKey)) {
          seenRowKeys.add(dedupeKey);
          verifiedEntries.push(outcome.entry);
        }
        resolved = true;
        break;
      }
      lastReason = outcome.reason;
      lastStatus = null;
      if (outcome.reason === 'expired_term' || outcome.reason === 'invalid_name') {
        break;
      }
    }

    if (!resolved) {
      recordUnverified({
        municipality: lead.municipalityName,
        postTitle: lead.postTitle,
        pageUrl: lastUrl,
        reason: lastReason,
        status: lastStatus,
      });
    }
  }

  verifiedEntries.sort(
    (a, b) =>
      byteOrder(a.row.unit.name, b.row.unit.name) ||
      byteOrder(a.row.officeTitle ?? '', b.row.officeTitle ?? '') ||
      byteOrder(a.row.holder?.full ?? '', b.row.holder?.full ?? ''),
  );

  const { rows, droppedContact } = cleanRows(verifiedEntries.map((v) => v.row));
  const keptRowSet = new Set(rows);
  const keptVerified = verifiedEntries.filter((v) => keptRowSet.has(v.row));

  const verifiedWithTermEnd = keptVerified.filter((v) => v.termEndYear !== null).length;
  const verifiedWithDerivedTermEnd = keptVerified.filter((v) => v.termEndInferred).length;
  const verifiedWithPrintedTermEnd = verifiedWithTermEnd - verifiedWithDerivedTermEnd;

  const refused = [...refusedSet].sort(byteOrder);
  const failed = [...failedSet].sort(byteOrder);
  const pagesScanPdf = [...scanPdfSet].sort(byteOrder);
  const pagesScriptShell = [...scriptShellSet].sort(byteOrder);

  // Build concise, non-PII skip summary lines for scans, script shells, and refused hosts.
  const summaryBuckets = new Map<string, number>();
  for (const item of unverifiedLeads) {
    if (
      item.reason !== 'scan_pdf' &&
      item.reason !== 'script_shell' &&
      item.reason !== 'refused_host'
    ) {
      continue;
    }
    const label = `${item.reason} | ${item.municipality} | ${item.postTitle} | ${item.pageUrl ?? 'none'}`;
    if (looksPersonal(label)) continue;
    summaryBuckets.set(label, (summaryBuckets.get(label) ?? 0) + 1);
  }
  const unreadLines = withoutContact(
    [...summaryBuckets.entries()]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([label, count]) => `${label} (${String(count)} ${count === 1 ? 'lead' : 'leads'})`),
  );

  const diagnostics: MaTownBoardsDiagnostics = {
    totalLeads: leads.length,
    eligibleElectedLeads: eligible.length,
    verifiedCount: rows.length,
    verifiedWithTermEnd,
    verifiedWithPrintedTermEnd,
    verifiedWithDerivedTermEnd,
    pagesFetched,
    pagesRefused: refused,
    pagesFailed: failed,
    pagesScanPdf,
    pagesScriptShell,
    unverifiedByReason: unverifiedCounts,
    unverifiedLeads,
  };

  let read: DirectoryRead;
  if (rows.length === 0 && pagesFetched === 0) {
    if (refused.length > 0 && failed.length === 0) {
      read = readFailure(directory, {
        kind: 'refused',
        url: refused[0] ?? MA_TOWN_BOARDS_URL,
        status: null,
      });
    } else if (unverifiedCounts.deferred > 0 && failed.length === 0) {
      read = { kind: 'deferred', directory };
    } else if (failed.length > 0) {
      read = readFailure(directory, { kind: 'fetch_error', url: failed[0] ?? MA_TOWN_BOARDS_URL });
    } else {
      read = {
        kind: 'ok',
        directory,
        rows: [],
        counts: countsOf([], pagesFetched, droppedContact, unverifiedLeads.length),
        refused,
        failed,
        unreadLines,
      };
    }
  } else {
    read = {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, pagesFetched, droppedContact, unverifiedLeads.length),
      refused,
      failed,
      unreadLines,
    };
  }

  return {
    read,
    verifiedEntries: keptVerified,
    diagnostics,
    templateComparison,
  };
}

/**
 * Directory reader entry point for Massachusetts town board members verified on each town's own
 * official page. Wired into `pipeline/stages/local/readers/ma.ts`.
 */
export async function readMaTownBoards(
  ctx: RunContext,
  opts?: ReadMaTownBoardsOptions,
): Promise<DirectoryRead> {
  const { read } = await readMaTownBoardsDetailed(ctx, opts);
  return read;
}

// Direct official board-of-directors roster adapters for 18 Colorado Title 32 special districts
// (11 fire protection districts, 5 water/sanitation districts, and 2 hospital districts).
//
// Each source has verified allowing robots.txt and non-restrictive public privacy/terms pages.
// Reads only sitting board member names, board leadership roles, district/ward seats, and
// published term dates; rejects non-board staff (e.g. District Manager), rejects hijacked/parked
// pages, and never parses or retains email addresses, phone numbers, or street addresses.
import { load } from 'cheerio';
import { z } from 'zod';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  HolderName,
  SelectionMethod,
} from './types.ts';

export const SOURCE_IDS = [
  'co-south-metro-fire-board',
  'co-parker-water-board',
  'co-west-metro-fire-board',
  'co-south-adams-fire-board',
  'co-adams-county-fire-board',
  'co-brighton-fire-board',
  'co-aspen-fire-board',
  'co-eagle-river-fire-board',
  'co-berthoud-fire-board',
  'co-carbondale-fire-board',
  'co-falcon-fire-board',
  'co-fort-lupton-fire-board',
  'co-eccv-water-board',
  'co-fclwd-water-board',
  'co-north-weld-water-board',
  'co-little-thompson-water-board',
  'co-grand-river-hospital-board',
  'co-delta-hospital-board',
] as const;

export type CoSpecialDistrictId = (typeof SOURCE_IDS)[number];

type ParserKind =
  | 'streamline'
  | 'parker_water'
  | 'brighton_fire'
  | 'eagle_river_fire'
  | 'eccv_water'
  | 'fclwd_water'
  | 'grand_river_hospital'
  | 'delta_hospital';

export type CoSpecialDistrictConfig = {
  readonly key: CoSpecialDistrictId;
  readonly unitName: string;
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly host: string;
  readonly termsUrl: string | null;
  readonly termsSentence: string | null;
  readonly minMembers: number;
  readonly maxMembers: number;
  readonly parser: ParserKind;
  readonly notes: string;
};

const MAX_BYTES = 2_000_000;
const READ_ON = '2026-12-23';
const IsoDateSchema = z.iso.date();

const STREAMLINE_TERMS_SENTENCE =
  'Official Colorado special-district board page with robots.txt allowing all crawlers and a privacy notice imposing no restriction on automated reading or public-record reuse.';

export const CO_SPECIAL_DISTRICT_CONFIGS: readonly CoSpecialDistrictConfig[] = [
  {
    key: SOURCE_IDS[0],
    unitName: 'South Metro Fire Rescue Protection District',
    name: 'South Metro Fire Rescue Protection District Board of Directors',
    publisher: 'South Metro Fire Rescue Protection District',
    url: 'https://www.southmetro.org/board-of-directors',
    host: 'www.southmetro.org',
    termsUrl: 'https://www.southmetro.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 5,
    maxMembers: 9,
    parser: 'streamline',
    notes:
      'Official South Metro Fire Rescue board directory listing all 7 district directors with District 1-7 seats, officer roles, and 2027/2029 term years; zero contact data.',
  },
  {
    key: SOURCE_IDS[1],
    unitName: 'Parker Water and Sanitation District',
    name: 'Parker Water and Sanitation District Board Members',
    publisher: 'Parker Water and Sanitation District',
    url: 'https://www.pwsd.org/532/Board-Members',
    host: 'www.pwsd.org',
    termsUrl: 'https://www.pwsd.org/3427/Privacy-Policy',
    termsSentence:
      'Official CivicPlus board directory whose robots.txt permits /532/Board-Members and whose privacy policy states no restriction on automated reading or reuse.',
    minMembers: 4,
    maxMembers: 7,
    parser: 'parker_water',
    notes:
      'Official Parker Water and Sanitation District board roster listing 5 directors with officer roles and 2023-2027/2025-2029 term labels; zero contact data.',
  },
  {
    key: SOURCE_IDS[2],
    unitName: 'West Metropolitan Fire Protection District',
    name: 'West Metro Fire Rescue Board of Directors',
    publisher: 'West Metropolitan Fire Protection District',
    url: 'https://www.westmetrofire.org/board-of-directors',
    host: 'www.westmetrofire.org',
    termsUrl: 'https://www.westmetrofire.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 5,
    maxMembers: 9,
    parser: 'streamline',
    notes:
      'Official West Metro Fire Rescue board directory listing 7 directors and leadership roles; excludes generic board contact card and all email addresses.',
  },
  {
    key: SOURCE_IDS[3],
    unitName: 'South Adams County Fire Protection District 4',
    name: 'South Adams County Fire Protection District Board of Directors',
    publisher: 'South Adams County Fire Protection District 4',
    url: 'https://www.sacfd.org/meet-our-district-board-of-directors',
    host: 'www.sacfd.org',
    termsUrl: 'https://www.sacfd.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official South Adams County Fire Protection District 4 board directory listing 5 directors and leadership roles; zero contact data.',
  },
  {
    key: SOURCE_IDS[4],
    unitName: 'Adams County Fire Protection District',
    name: 'Adams County Fire Protection District Board of Directors',
    publisher: 'Adams County Fire Protection District',
    url: 'https://www.acfpd.org/board-of-directors',
    host: 'www.acfpd.org',
    termsUrl: null,
    termsSentence: null,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Adams County Fire Protection District board directory listing 5 directors and roles; robots.txt allows all crawlers; zero contact data.',
  },
  {
    key: SOURCE_IDS[5],
    unitName: 'Greater Brighton Fire Protection District',
    name: 'Greater Brighton Fire Protection District Board of Directors',
    publisher: 'Greater Brighton Fire Protection District',
    url: 'https://brightonfire.org/about-us/board-of-directors/',
    host: 'brightonfire.org',
    termsUrl: null,
    termsSentence: null,
    minMembers: 4,
    maxMembers: 7,
    parser: 'brighton_fire',
    notes:
      'Official Greater Brighton Fire Protection District board table listing 5 elected directors, roles, and service start years; robots.txt disallows nothing.',
  },
  {
    key: SOURCE_IDS[6],
    unitName: 'Aspen Fire Protection District',
    name: 'Aspen Fire Protection District Board of Directors',
    publisher: 'Aspen Fire Protection District',
    url: 'https://www.aspenfire.com/board-of-directors',
    host: 'www.aspenfire.com',
    termsUrl: 'https://www.aspenfire.com/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Aspen Fire Protection District board directory listing 5 directors with roles, 2023-2027/2025-2029 terms, and appointed status; drops phone/email/mailing fields.',
  },
  {
    key: SOURCE_IDS[7],
    unitName: 'Eagle River Fire Protection District',
    name: 'Eagle River Fire Protection District Board of Directors',
    publisher: 'Eagle River Fire Protection District',
    url: 'https://eagleriverfire.org/board-of-directors/',
    host: 'eagleriverfire.org',
    termsUrl: null,
    termsSentence: null,
    minMembers: 4,
    maxMembers: 7,
    parser: 'eagle_river_fire',
    notes:
      'Official Eagle River Fire Protection District board page listing 5 directors and roles; robots.txt allows all paths; ignores email links.',
  },
  {
    key: SOURCE_IDS[8],
    unitName: 'Berthoud Fire Protection District',
    name: 'Berthoud Fire Protection District Board of Directors',
    publisher: 'Berthoud Fire Protection District',
    url: 'https://www.berthoudfire.org/board-of-directors',
    host: 'www.berthoudfire.org',
    termsUrl: 'https://www.berthoudfire.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Berthoud Fire Protection District board directory listing 5 directors with roles and 2027/2029 term expirations; zero contact data.',
  },
  {
    key: SOURCE_IDS[9],
    unitName: 'Carbondale Rural Fire Protection District',
    name: 'Carbondale Rural Fire Protection District Board of Directors',
    publisher: 'Carbondale Rural Fire Protection District',
    url: 'https://www.carbondalefire.org/board-of-directors',
    host: 'www.carbondalefire.org',
    termsUrl: 'https://www.carbondalefire.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Carbondale & Rural Fire Protection District board directory listing 5 directors and leadership roles; drops email fields.',
  },
  {
    key: SOURCE_IDS[10],
    unitName: 'Falcon Fire Protection District',
    name: 'Falcon Fire Protection District Board Members',
    publisher: 'Falcon Fire Protection District',
    url: 'https://www.falconfirepd.org/board-members',
    host: 'www.falconfirepd.org',
    termsUrl: 'https://www.falconfirepd.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Falcon Fire Protection District board directory listing 5 directors and officer roles; zero contact data.',
  },
  {
    key: SOURCE_IDS[11],
    unitName: 'Fort Lupton Fire Protection District',
    name: 'Fort Lupton Fire Protection District Board Members',
    publisher: 'Fort Lupton Fire Protection District',
    url: 'https://www.fortluptonfire.org/board-members',
    host: 'www.fortluptonfire.org',
    termsUrl: 'https://www.fortluptonfire.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official Fort Lupton Fire Protection District board directory listing 5 directors with roles and 2023-2027/2025-2029 terms; drops phone/mailing fields.',
  },
  {
    key: SOURCE_IDS[12],
    unitName: 'East Cherry Creek Valley Water and Sanitation District',
    name: 'East Cherry Creek Valley Water and Sanitation District Board Members',
    publisher: 'East Cherry Creek Valley Water and Sanitation District',
    url: 'https://www.eccv.org/board-members',
    host: 'www.eccv.org',
    termsUrl: 'https://www.eccv.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'eccv_water',
    notes:
      'Official ECCV Water and Sanitation District board roster listing 5 directors with titles and May 2027/May 2029 term expirations; excludes District Manager.',
  },
  {
    key: SOURCE_IDS[13],
    unitName: 'Ft Collins-loveland Water District',
    name: 'Fort Collins-Loveland Water District Board Members',
    publisher: 'Fort Collins-Loveland Water District',
    url: 'https://fclwd.com/who-we-are/board-of-directors/board-members/',
    host: 'fclwd.com',
    termsUrl: 'https://fclwd.com/privacy-policy/',
    termsSentence:
      'Official district board page with robots.txt allowing all paths (Crawl-delay: 10) and a privacy policy imposing no restriction on automated reading or reuse.',
    minMembers: 4,
    maxMembers: 7,
    parser: 'fclwd_water',
    notes:
      'Official Fort Collins-Loveland Water District board directory listing 5 directors with roles and May 2027/May 2029 term expirations; zero contact data.',
  },
  {
    key: SOURCE_IDS[14],
    unitName: 'North Weld County Water District',
    name: 'North Weld County Water District Board Members',
    publisher: 'North Weld County Water District',
    url: 'https://www.nwcwd.org/board-members',
    host: 'www.nwcwd.org',
    termsUrl: 'https://www.nwcwd.org/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 4,
    maxMembers: 7,
    parser: 'streamline',
    notes:
      'Official North Weld County Water District board directory listing 5 directors and roles; excludes staff District Manager card and email fields.',
  },
  {
    key: SOURCE_IDS[15],
    unitName: 'Little Thompson Water District',
    name: 'Little Thompson Water District Board of Directors',
    publisher: 'Little Thompson Water District',
    url: 'https://www.littlethompsonwd.gov/meet-the-board',
    host: 'www.littlethompsonwd.gov',
    termsUrl: 'https://www.littlethompsonwd.gov/privacy-policy',
    termsSentence: STREAMLINE_TERMS_SENTENCE,
    minMembers: 5,
    maxMembers: 9,
    parser: 'streamline',
    notes:
      'Official Little Thompson Water District board directory listing 7 ward directors (Wards 1-7) with roles and 2023-2027/2025-2029/2025-2027 terms; drops emails.',
  },
  {
    key: SOURCE_IDS[16],
    unitName: 'Grand River Hospital District',
    name: 'Grand River Hospital District Board of Directors',
    publisher: 'Grand River Hospital District',
    url: 'https://grandriverhealth.org/your-hospital-district/board-of-directors/',
    host: 'grandriverhealth.org',
    termsUrl: null,
    termsSentence: null,
    minMembers: 4,
    maxMembers: 9,
    parser: 'grand_river_hospital',
    notes:
      'Official Grand River Hospital District board page listing 6 board directors and leadership roles; robots.txt allows all paths; zero contact data.',
  },
  {
    key: SOURCE_IDS[17],
    unitName: 'Delta County Memorial Hospital District',
    name: 'Delta Health Board of Directors',
    publisher: 'Delta County Memorial Hospital District',
    url: 'https://deltahealthco.org/board-directors/',
    host: 'deltahealthco.org',
    termsUrl: 'https://deltahealthco.org/privacy-policy/',
    termsSentence:
      'Official Delta Health hospital district board page with robots.txt allowing all paths (Crawl-delay: 10) and privacy/terms pages placing no restriction on automated reading or reuse.',
    minMembers: 4,
    maxMembers: 7,
    parser: 'delta_hospital',
    notes:
      'Official Delta County Memorial Hospital District (Delta Health) board roster listing 5 elected directors and officer roles; zero contact data.',
  },
];

export const CO_SPECIAL_DISTRICT_BOARD_SOURCES: readonly DirectorySource[] =
  CO_SPECIAL_DISTRICT_CONFIGS.map((cfg) => ({
    key: cfg.key,
    state: 'CO',
    name: cfg.name,
    publisher: cfg.publisher,
    url: cfg.url,
    hosts: [cfg.host],
    form: 'html',
    cadence: 'weekly',
    terms: {
      decision: cfg.termsUrl === null ? 'no_terms_found' : 'allow',
      url: cfg.termsUrl,
      sentence: cfg.termsSentence,
      readOn: READ_ON,
    },
    fields: [
      'officeTitle',
      'bodyName',
      'seat',
      'holder',
      'role',
      'termStart',
      'termEnd',
      'selection',
    ],
    notes: cfg.notes,
  }));

const NON_BOARD_STAFF_RE =
  /\b(?:district\s+manager|general\s+manager|fire\s+chief|deputy\s+chief|battalion\s+chief|division\s+chief|executive\s+director|chief\s+executive|ceo|cfo|administrator|legal\s+counsel|attorney|staff|clerk\s+to\s+the\s+board|recording\s+secretary)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unfilled|unknown|pending|tbd|open\s+seat|board\s+of\s+directors|fire\s+rescue|fire\s+protection|water\s+district|hospital\s+district|loading|district\s+manager)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Hon\.?|Rev\.?)\s+/iu;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseAllCaps(text: string): string {
  const clean = words(text);
  if (clean === '' || clean !== clean.toUpperCase() || !/[A-Z]{2}/u.test(clean)) return clean;
  return clean
    .split(' ')
    .map((tok) => {
      if (/^[A-Z]{1,3}\.?$/u.test(tok) && tok.length <= 2) return tok;
      if (/^(?:II|III|IV|V|VI)$/u.test(tok)) return tok;
      return tok
        .toLowerCase()
        .replace(
          /(^|[-'’])([a-z])/gu,
          (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
        );
    })
    .join(' ');
}

/** Normalizes a director name (stripping honorifics, zero-width chars, and trailing seats). */
function parseDirectorName(raw: string): HolderName | null {
  let cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[\u200B-\u200D\uFEFF]/gu, '')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"'),
  );
  for (let i = 0; i < 2; i += 1) {
    const next = words(cleaned.replace(HONORIFIC_RE, ''));
    if (next === cleaned) break;
    cleaned = next;
  }
  cleaned = titleCaseAllCaps(cleaned);
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (holder === null || hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

/** Extracts `termStart` and `termEnd` (`YYYY` or `YYYY-MM`) from published term labels. */
export function parseTermLabel(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const clean = words(raw.replaceAll('\u00a0', ' '));
  if (clean === '') return { termStart: null, termEnd: null };

  // Range: "2023-2027", "2025 - 2029 (4-year term)", "4 Year Term (2023-2027)"
  const range = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(clean);
  if (range !== null) {
    return { termStart: range[1] ?? null, termEnd: range[2] ?? null };
  }

  // Month + Year expiration: "May 2027", "Term Expires in May 2029"
  const monthYear =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?\s+(20\d{2})\b/iu.exec(
      clean,
    );
  if (monthYear !== null) {
    const m = MONTHS[(monthYear[1] ?? '').toLowerCase()];
    const y = monthYear[2];
    if (m !== undefined && y !== undefined) {
      return { termStart: null, termEnd: `${y}-${m}` };
    }
  }

  // Single expiration year: "2027", "Expires 2029"
  const singleYear = /\b(20\d{2})\b/u.exec(clean);
  if (singleYear !== null) {
    return { termStart: null, termEnd: singleYear[1] ?? null };
  }

  return { termStart: null, termEnd: null };
}

/** Normalizes a board role, extracting any embedded `District N` or `Ward N` seat label. */
function parseRoleAndSeat(rawPosition: string): {
  readonly role: string | null;
  readonly seat: string | null;
  readonly selection: SelectionMethod;
} {
  const base = words(rawPosition.replaceAll('\u00a0', ' ').replace(/[\u200B-\u200D\uFEFF]/gu, ''));
  if (base === '') return { role: null, seat: null, selection: 'elected' };

  // Drop secondary board clause (e.g., "/ Pension Board of Trustees - Chair")
  const primary = words(base.split(/\s+\/\s+/u, 1)[0] ?? base);
  const selection: SelectionMethod = /\bappointed\b/iu.test(primary) ? 'appointed' : 'elected';

  let seat: string | null = null;
  const seatMatch = /\b(District|Ward)\s+(\d+)\b/iu.exec(primary);
  if (seatMatch !== null) {
    const label = (seatMatch[1] ?? 'District').toLowerCase() === 'ward' ? 'Ward' : 'District';
    seat = `${label} ${seatMatch[2] ?? ''}`;
  } else if (/\bat[\s-]+large\b/iu.test(primary)) {
    seat = 'At-Large';
  }

  let roleText = words(
    primary
      .replace(/\s*[-–—]\s*(?:District|Ward)\s+\d+\b/giu, '')
      .replace(/\b(?:District|Ward)\s+\d+\b/giu, '')
      .replace(/\s*[-–—]\s*At[\s-]+Large\b/giu, '')
      .replace(/^District\s+Board\s+/iu, '')
      .replace(
        /^Board\s+(?=(?:Chair(?:man|person)?|Vice|President|Treasurer|Secretary|Director|Member)\b)/iu,
        '',
      ),
  );
  roleText = titleCaseAllCaps(roleText);
  if (
    roleText === '' ||
    /^(?:Director|Member|Board\s+Member|Board\s+Director|Appointed\s+Member)$/iu.test(roleText)
  ) {
    return { role: null, seat, selection };
  }
  return { role: roleText, seat, selection };
}

type RawMember = {
  readonly rawName: string;
  readonly rawPosition: string;
  readonly rawSeat?: string | null;
  readonly rawTerm?: string;
  readonly termStartOverride?: string | null;
  readonly quote: string;
};

function buildBoardRows(
  cfg: CoSpecialDistrictConfig,
  members: readonly RawMember[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  for (const item of members) {
    if (NON_BOARD_STAFF_RE.test(item.rawPosition) || NON_BOARD_STAFF_RE.test(item.rawName)) {
      continue;
    }

    // Separate trailing "- Ward N" / "- District N" embedded in heading names (e.g., Little Thompson).
    let nameText = words(item.rawName.replaceAll('\u00a0', ' '));
    let seatFromName: string | null = item.rawSeat ?? null;
    const nameSeatMatch = /^(.+?)\s*[-–—]\s*((?:Ward|District)\s+\d+)$/iu.exec(nameText);
    if (nameSeatMatch !== null) {
      nameText = words(nameSeatMatch[1] ?? '');
      seatFromName = words(nameSeatMatch[2] ?? '');
    }

    const holder = parseDirectorName(nameText);
    if (holder === null) {
      if (!BLOCKED_NAME_RE.test(nameText)) unread.push(item.quote);
      continue;
    }

    const dedupeKey = holder.full.toLowerCase();
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    const parsedRole = parseRoleAndSeat(item.rawPosition);
    const term = parseTermLabel(item.rawTerm ?? '');

    rows.push(
      directoryRow({
        directory: cfg.key,
        unit: { state: 'CO', name: cfg.unitName, kind: 'special_district', county: null },
        officeTitle: 'Board of Directors',
        bodyName: 'Board of Directors',
        seat: seatFromName ?? parsedRole.seat,
        holder,
        role: parsedRole.role,
        termStart: item.termStartOverride ?? term.termStart,
        termEnd: term.termEnd,
        selection: parsedRole.selection,
        sourceUrl: source.sourceUrl,
        quote: words(item.quote),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < cfg.minMembers || rows.length > cfg.maxMembers) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Extracts a labelled field (e.g. `Position:`, `Term:`) from a Streamline `<p class="teaser">`. */
function extractStreamlineField(teaserHtml: string, label: string): string {
  const re = new RegExp(`<strong>\\s*${label}:?\\s*<\\/strong>\\s*([^<]+)`, 'iu');
  const match = re.exec(teaserHtml);
  if (match === null) return '';
  return words(load(`<span>${match[1] ?? ''}</span>`).text());
}

/** Parser for Streamline CMS `article.poc-type-profile` board cards (11 Colorado districts). */
function extractStreamlineMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  $('article.poc-type-profile').each((_, el) => {
    const rawName = words($(el).find('h2, h3, h4').first().text());
    if (rawName === '') return;
    const teaser = $(el).find('p.teaser').first();
    const teaserHtml = teaser.html() ?? '';
    let rawPosition = extractStreamlineField(teaserHtml, 'Position');
    const rawTerm = extractStreamlineField(teaserHtml, 'Term');
    if (rawPosition === '' && !/<strong>/iu.test(teaserHtml)) {
      // Plain-text role teaser (e.g., Adams County Fire: `<p class="teaser">President</p>`).
      const plain = words(teaser.text());
      if (plain.length <= 80 && !plain.includes('@')) {
        rawPosition = plain;
      }
    }
    const quoteParts = [rawName];
    if (rawPosition !== '') quoteParts.push(`Position: ${rawPosition}`);
    if (rawTerm !== '') quoteParts.push(`Term: ${rawTerm}`);
    out.push({
      rawName,
      rawPosition,
      rawTerm,
      quote: quoteParts.join(' | '),
    });
  });
  return out;
}

/** Parser for Parker Water & Sanitation District CivicPlus `h3` headings. */
function extractParkerWaterMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  const headingRe = /^(.+?)\s*[-–—]\s*(.+?)\s*\(\s*Term\s+([^)]+)\s*\)$/iu;
  $('h2, h3, h4').each((_, el) => {
    const text = words($(el).text());
    const match = headingRe.exec(text);
    if (match === null) return;
    out.push({
      rawName: words(match[1] ?? ''),
      rawPosition: words(match[2] ?? ''),
      rawTerm: words(match[3] ?? ''),
      quote: text,
    });
  });
  return out;
}

/** Parser for Greater Brighton Fire Protection District board table (`tr.pp-table-row`). */
function extractBrightonFireMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  $('tr.pp-table-row, table tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((__, cell) => words($(cell).text()))
      .get()
      .filter((c) => c !== '');
    if (cells.length < 2) return;
    const rawName = cells[0] ?? '';
    const rawPosition = cells[1] ?? '';
    const servingCell = cells[2] ?? '';
    const sinceMatch = /\bSERVING\s+SINCE\s+(\d{4})\b/iu.exec(servingCell);
    if (
      sinceMatch === null &&
      !/\b(?:PRESIDENT|TREASURER|SECRETARY|DIRECTOR)\b/iu.test(rawPosition)
    ) {
      return;
    }
    out.push({
      rawName,
      rawPosition,
      termStartOverride: sinceMatch?.[1] ?? null,
      quote: cells.slice(0, 3).join(' | '),
    });
  });
  return out;
}

/** Parser for Eagle River Fire Protection District Kadence `h3.wp-block-heading` cards. */
function extractEagleRiverFireMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  $('h3.wp-block-heading').each((_, el) => {
    const innerHtml = $(el).html() ?? '';
    const brParts = innerHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((part) => part !== '');
    if (brParts.length >= 2) {
      out.push({
        rawName: brParts[0] ?? '',
        rawPosition: brParts.slice(1).join(' '),
        quote: brParts.join(' | '),
      });
      return;
    }
    const text = words($(el).text());
    const dash = /^(.+?)\s*[-–—]\s*(.+)$/u.exec(text);
    if (dash !== null) {
      out.push({
        rawName: words(dash[1] ?? ''),
        rawPosition: words(dash[2] ?? ''),
        quote: text,
      });
    }
  });
  return out;
}

/** Parser for East Cherry Creek Valley Water & Sanitation District board list paragraphs. */
function extractEccvWaterMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  const lineRe =
    /^(.+?)\s+(Chair|Vice\s+Chair|President|Vice\s+President|Treasurer|Assistant\s+Secretary|Secretary|Director)\s+((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2}|20\d{2})$/iu;
  let inList = false;
  $('p').each((_, el) => {
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') return;
    if (/^Director\s+Title\s+Term$/iu.test(text)) {
      inList = true;
      return;
    }
    if (/^District\s+Manager\b/iu.test(text)) {
      inList = false;
      return;
    }
    if (!inList) return;
    const match = lineRe.exec(text);
    if (match === null) return;
    out.push({
      rawName: words(match[1] ?? ''),
      rawPosition: words(match[2] ?? ''),
      rawTerm: words(match[3] ?? ''),
      quote: text,
    });
  });
  return out;
}

/** Parser for Fort Collins-Loveland Water District Elementor `.board-menebers-mob` cards. */
function extractFclwdWaterMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  $('.board-menebers-mob').each((_, card) => {
    const rawName = words($(card).find('h2, h3, h4').first().text());
    if (rawName === '') return;
    const lines = $(card)
      .find('p, .elementor-widget-text-editor')
      .map((__, node) => words($(node).text()))
      .get()
      .filter((line) => line !== '' && !/^Read\s+More$/iu.test(line));
    const uniqueLines = [...new Set(lines)];
    const rawPosition =
      uniqueLines.find((line) =>
        /\b(?:Chair|Chairman|Vice|President|Treasurer|Secretary|Director)\b/iu.test(line),
      ) ?? '';
    const rawTerm = uniqueLines.find((line) => /\bTerm\s+Expires\b/iu.test(line)) ?? '';
    out.push({
      rawName,
      rawPosition,
      rawTerm,
      quote: [rawName, rawPosition, rawTerm].filter(Boolean).join(' | '),
    });
  });
  return out;
}

/** Parser for Grand River Hospital District Elementor board section. */
function extractGrandRiverHospitalMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  let inBoardSection = false;
  $('h2, h3, .elementor-inner-column').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2' || tag === 'h3') {
      const text = words($(el).text());
      if (/GRHD\s+Board\s+of\s+Directors/iu.test(text)) {
        inBoardSection = true;
      } else if (inBoardSection && /News|Chronicles|Agendas/iu.test(text)) {
        inBoardSection = false;
      }
      return;
    }
    if (!inBoardSection) return;
    const rawName =
      $(el)
        .find('p')
        .map((__, p) => words($(p).text()))
        .get()
        .find((t) => t !== '') ?? '';
    if (rawName === '' || rawName.length > 60) return;
    const paragraphs = $(el)
      .find('p')
      .map((__, p) => words($(p).text()))
      .get()
      .filter((t) => t !== '' && t !== rawName);
    const rawPosition = paragraphs[0] ?? '';
    out.push({
      rawName,
      rawPosition,
      quote: [rawName, rawPosition].filter(Boolean).join(' | '),
    });
  });
  return out;
}

/** Parser for Delta County Memorial Hospital District Divi `.et_pb_team_member` cards. */
function extractDeltaHospitalMembers(html: string): RawMember[] {
  const $ = load(html);
  const out: RawMember[] = [];
  $('.et_pb_team_member').each((_, card) => {
    const rawName = words($(card).find('.et_pb_module_header, h4, h3').first().text());
    const rawPosition = words($(card).find('.et_pb_member_position').first().text());
    if (rawName === '') return;
    out.push({
      rawName,
      rawPosition,
      quote: [rawName, rawPosition].filter(Boolean).join(' | '),
    });
  });
  return out;
}

/**
 * Parses HTML for any configured Colorado special-district board adapter, rejecting hijacked or
 * parked pages and returning null when the parsed count falls outside the board's expected bounds.
 */
export function parseCoSpecialDistrictBoardHtml(
  config: CoSpecialDistrictConfig,
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (isSuspiciousPage(html)) return null;

  let members: RawMember[];
  switch (config.parser) {
    case 'streamline':
      members = extractStreamlineMembers(html);
      break;
    case 'parker_water':
      members = extractParkerWaterMembers(html);
      break;
    case 'brighton_fire':
      members = extractBrightonFireMembers(html);
      break;
    case 'eagle_river_fire':
      members = extractEagleRiverFireMembers(html);
      break;
    case 'eccv_water':
      members = extractEccvWaterMembers(html);
      break;
    case 'fclwd_water':
      members = extractFclwdWaterMembers(html);
      break;
    case 'grand_river_hospital':
      members = extractGrandRiverHospitalMembers(html);
      break;
    case 'delta_hospital':
      members = extractDeltaHospitalMembers(html);
      break;
  }

  return buildBoardRows(config, members, source);
}

/** Reads one Colorado special-district board directory through the fetch layer. */
export async function readCoSpecialDistrictBoard(
  ctx: RunContext,
  config: CoSpecialDistrictConfig,
): Promise<DirectoryRead> {
  const file = await fetchBody(ctx, config.url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(config.key, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCoSpecialDistrictBoardHtml(config, html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: config.key, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: config.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** All 18 Colorado special-district board readers ready for stage registration. */
export const CO_SPECIAL_DISTRICT_BOARD_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = CO_SPECIAL_DISTRICT_CONFIGS.map((cfg) => [
  cfg.key,
  (ctx: RunContext) => readCoSpecialDistrictBoard(ctx, cfg),
]);

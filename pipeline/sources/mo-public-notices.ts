// Missouri public notice extractor for municipal, school, township, and special-district election
// filing notices (`mopublicnotices.com` ASPX press lists and the national Column full-text feed).
//
// Design & safety guards:
//   - Extracts genuinely new structured facts beyond statutory filing windows: seats up for
//     election, ward/district labels, regular vs. short/unexpired terms, place and hours to file,
//     and non-default opening dates (such as cities opening December 8 instead of December 15).
//   - Matches strictly against a verified Census unit table (`state`, `county`, `unitKind`,
//     normalized name); rejects garbage fragments ("riii sd", "city of", county-only names) and
//     holds ambiguous or unmatched notices instead of attaching them to the wrong government unit.
//   - Rejects stale notices carrying a prior election year (e.g. April 2026 during the 2027 cycle).
//   - Never loads individual ASPX `Details.aspx` notice pages behind a CAPTCHA; reads only the
//     ASPX search-result list HTML and Column JSON full-text hits (flagging 9,000-char truncations).
//   - Additive-only merge: notices only add or confirm facts; failed reads preserve last-good rows.
//   - Strips all personal contact data (personal emails, personal phones, residential addresses)
//     in memory before extraction.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';

export const SOURCE_IDS = ['mo-public-notices'] as const;

export const MO_PRESS_LIST_HOST = 'www.mopublicnotices.com';
export const MO_PRESS_LIST_URL = 'https://www.mopublicnotices.com/default.aspx';
export const COLUMN_SEARCH_URL = 'https://api.column.us/v1/column/default/search/public-notices';

/** Column API truncates notice text at 9,000 characters. */
export const COLUMN_TEXT_LIMIT = 9_000;

/** Default Missouri statutory filing opening date for an April election year (RSMo 115.127.5). */
export const MO_DEFAULT_OPENING_MMDD = '12-15';

export type MoUnitKind =
  'muni' | 'school' | 'twp' | 'fire' | 'ambulance' | 'road' | 'water' | 'hospital';

export type MoCensusUnit = {
  readonly censusId: string;
  readonly kind: MoUnitKind;
  readonly name: string;
  readonly county: string;
};

export type MoRawNotice = {
  readonly source: 'mo_aspx_list' | 'column_api';
  readonly noticeId?: string | null;
  readonly newspaper: string;
  readonly countyHint?: string | null;
  readonly publishedDate: string | null;
  readonly text: string;
  readonly sourceUrl: string;
};

export type MoExtractedSeat = {
  readonly officeTitle: string;
  readonly seatCount: number;
  readonly wardOrDistrict: string | null;
  readonly termYears: number | null;
  readonly isShortTerm: boolean;
};

export type MoPlaceToFile = {
  readonly location: string;
  readonly hours: string | null;
};

export type MoNoticeRejectionReason =
  | 'non_election_notice'
  | 'stale_election_year'
  | 'invalid_unit_name'
  | 'unmatched_census_unit'
  | 'ambiguous_census_unit';

export type MoFilingNoticeFact = {
  readonly textHash: string;
  readonly source: 'mo_aspx_list' | 'column_api';
  readonly sourceUrl: string;
  readonly newspaper: string;
  readonly publishedDate: string | null;
  readonly censusId: string;
  readonly unitKind: MoUnitKind;
  readonly unitName: string;
  readonly county: string;
  readonly electionDate: string | null;
  readonly filingOpenDate: string | null;
  readonly filingCloseDate: string | null;
  readonly customOpeningDate: boolean;
  readonly seats: readonly MoExtractedSeat[];
  readonly placeToFile: MoPlaceToFile | null;
  readonly truncatedAtLimit: boolean;
};

export type MoNoticeExtractionResult =
  | {
      readonly accepted: true;
      readonly fact: MoFilingNoticeFact;
      readonly strippedPiiCount: number;
    }
  | {
      readonly accepted: false;
      readonly reason: MoNoticeRejectionReason;
      readonly detail: string;
      readonly candidateUnitName: string | null;
      readonly strippedPiiCount: number;
    };

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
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
});

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
});

const PII_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PII_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|fax|cell|call)\s*[:.]?\s*)?(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/giu;
const PII_RESIDENTIAL_RE =
  /\b(?:residing\s+at|home\s+address\s*:?|residence\s*:?)\s+\d{1,6}\s+[^,;\n]{3,80}/giu;
const PII_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu;

const FORECLOSURE_OR_NON_ELECTION_RE =
  /\b(?:trustee['’]?s\s+sale|deed\s+of\s+trust|foreclosure|letters\s+testamentary|probate\s+division|decedent|estate\s+of|sheriff['’]?s\s+sale|dissolution\s+of\s+marriage)\b/iu;

const FILING_ELECTION_SIGNAL_RE =
  /\b(?:filing\s+(?:for|of)\s+candidacy|declaration\s+of\s+candidacy|notice\s+of\s+(?:filing|election|candidate\s+filing)|municipal\s+election|general\s+municipal\s+election|school\s+board\s+election|board\s+of\s+education\s+election|file\s+for\s+(?:the\s+)?(?:office|board|position|seat))\b/iu;

const GARBAGE_UNIT_NAME_RE =
  /^(?:city\s+of|town\s+of|village\s+of|at\s+the\s+\w+|r[\s-]*i+v?\s*s\.?d\.?|school\s+district|water\s+district|fire\s+district|road\s+district|township|county|board\s+of\s+\w+|the\s+\w+)$/iu;

function collapseWhitespace(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function normalizeUnitToken(raw: string): string {
  return collapseWhitespace(raw)
    .toLowerCase()
    .replace(/^(?:the\s+)?(?:city|town|village)\s+of\s+/u, '')
    .replace(/\b(?:city|town|village|township|twp\.?|county|missouri|mo)\b/gu, '')
    .replace(/\b(?:reorganized\s+)?school\s+district\b/gu, '')
    .replace(/\b(?:r[\s-]*[ivx0-9]+|c[\s-]*\d+|s\.?d\.?)\b/gu, (m) => m.replace(/\s+/gu, ''))
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeCounty(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = collapseWhitespace(raw)
    .replace(/\bcounty\b/giu, '')
    .replace(/[^A-Za-z0-9 .'-]+/gu, '')
    .trim()
    .toUpperCase()
    .replace(/^SAINT\b/u, 'ST')
    .replace(/^ST\.\s*/u, 'ST ')
    .replace(/^STE\.\s*/u, 'STE ');
  return cleaned === '' ? null : cleaned;
}

/** Strips personal emails, phone numbers, residential lines, and PO boxes in memory. */
export function scrubMoNoticePii(raw: string): {
  readonly text: string;
  readonly strippedCount: number;
} {
  let strippedCount = 0;
  let text = raw.replace(/\r\n?/gu, '\n');
  for (const pattern of [PII_EMAIL_RE, PII_PHONE_RE, PII_RESIDENTIAL_RE, PII_PO_BOX_RE]) {
    const re = new RegExp(pattern.source, pattern.flags);
    text = text.replace(re, () => {
      strippedCount += 1;
      return ' ';
    });
  }
  return {
    text: text
      .split('\n')
      .map((l) => collapseWhitespace(l))
      .join('\n')
      .trim(),
    strippedCount,
  };
}

/** Computes a deterministic SHA-256 hash of cleaned notice text for cross-newspaper deduplication. */
export function hashMoNoticeText(cleanedText: string): string {
  const normalized = collapseWhitespace(cleanedText).toLowerCase();
  return createHash('sha256').update(normalized).digest('hex');
}

function parseMonthDayYear(raw: string): string | null {
  const m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const year = Number(m[3]);
  const day = Number(m[2]);
  if (year < 2020 || year > 2100 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(iso) ? iso : null;
}

/**
 * Builds a Column API JSON search body for Missouri notices.
 * Column requires every word in `search` to appear in the notice (never use `OR`), accepts full
 * state name `'Missouri'`, and truncates text at 9,000 characters.
 */
export function buildMoColumnSearchBody(opts: {
  readonly words: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly page?: number;
  readonly pageSize?: number;
}): {
  readonly search: string;
  readonly allFilters: readonly Record<string, unknown>[];
  readonly noneFilters: readonly Record<string, unknown>[];
  readonly sort: readonly Record<string, string>[];
  readonly pageSize: number;
  readonly current: number;
  readonly isDemo: false;
} {
  const cleanedWords = collapseWhitespace(opts.words.replace(/\bOR\b/gu, ' '));
  return {
    search: cleanedWords,
    allFilters: [
      { publishedtimestamp: { from: opts.startMs, to: opts.endMs } },
      { state: ['Missouri'] },
    ],
    noneFilters: [],
    sort: [{ publishedtimestamp: 'desc' }],
    pageSize: Math.min(1000, Math.max(1, opts.pageSize ?? 1000)),
    current: Math.max(1, opts.page ?? 1),
    isDemo: false,
  };
}

const ColumnHitSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  content: z.string().optional(),
  text: z.string().optional(),
  newspaper: z.string().optional(),
  newspaperName: z.string().optional(),
  county: z.string().optional(),
  publishedDate: z.string().optional(),
  publishedtimestamp: z.number().optional(),
  url: z.string().optional(),
});

/** Parses a Column API search JSON payload into `MoRawNotice` rows. */
export function parseMoColumnSearchJson(data: unknown): readonly MoRawNotice[] {
  if (typeof data !== 'object' || data === null) return [];
  const obj = data as Record<string, unknown>;
  const rawList = Array.isArray(obj['results'])
    ? obj['results']
    : Array.isArray(obj['notices'])
      ? obj['notices']
      : Array.isArray(obj['data'])
        ? obj['data']
        : [];

  const out: MoRawNotice[] = [];
  for (const item of rawList) {
    const parsed = ColumnHitSchema.safeParse(item);
    if (!parsed.success) continue;
    const hit = parsed.data;
    const text = hit.content ?? hit.text ?? '';
    if (collapseWhitespace(text) === '') continue;
    let publishedDate: string | null = null;
    if (hit.publishedDate) {
      publishedDate = /^\d{4}-\d{2}-\d{2}/u.test(hit.publishedDate)
        ? hit.publishedDate.slice(0, 10)
        : parseMonthDayYear(hit.publishedDate);
    } else if (
      typeof hit.publishedtimestamp === 'number' &&
      Number.isFinite(hit.publishedtimestamp)
    ) {
      publishedDate = new Date(hit.publishedtimestamp).toISOString().slice(0, 10);
    }
    out.push({
      source: 'column_api',
      noticeId: hit.id !== undefined ? String(hit.id) : null,
      newspaper: collapseWhitespace(hit.newspaperName ?? hit.newspaper ?? 'Missouri Newspaper'),
      countyHint: hit.county ? collapseWhitespace(hit.county) : null,
      publishedDate,
      text,
      sourceUrl: hit.url ?? COLUMN_SEARCH_URL,
    });
  }
  return out;
}

/**
 * Parses `mopublicnotices.com` ASPX `GridView1` search-result list HTML into `MoRawNotice` rows.
 * Reads ONLY the list previews without ever requesting CAPTCHA-protected `Details.aspx` pages.
 */
export function parseMoAspxListHtml(
  html: string,
  sourceUrl: string = MO_PRESS_LIST_URL,
): readonly MoRawNotice[] {
  const gridIdx = html.indexOf('GridView1');
  if (gridIdx < 0) return [];
  const slice = html.slice(gridIdx);
  const $ = load(slice);
  $('script, style').remove();
  const rawText = $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\s*\n\s*/gu, '\n');

  const chunks = rawText.split(/click\s+'view'\s+to\s+open\s+the\s+full\s+text\./iu);
  const out: MoRawNotice[] = [];
  const dayRe = /((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+[A-Za-z]+\s+\d{1,2},\s+\d{4})/u;

  for (const chunk of chunks.slice(0, -1)) {
    const match = dayRe.exec(chunk);
    if (!match) continue;
    const before = chunk.slice(0, match.index).trim();
    const paperLines = before
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    const newspaper = paperLines.at(-1) ?? 'Missouri Newspaper';
    const publishedDate = parseMonthDayYear(match[1] ?? '');
    const preview = collapseWhitespace(chunk.slice(match.index + match[0].length));
    if (preview === '') continue;
    out.push({
      source: 'mo_aspx_list',
      noticeId: null,
      newspaper,
      countyHint: null,
      publishedDate,
      text: preview,
      sourceUrl,
    });
  }
  return out;
}

function extractBodyCandidate(text: string): {
  readonly kindHint: MoUnitKind | null;
  readonly name: string | null;
  readonly countyFromText: string | null;
} {
  const countyMatch = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+County,\s*(?:Missouri|MO)\b/u.exec(
    text,
  );
  const countyFromText = countyMatch?.[1] ?? null;

  const patterns: readonly { readonly kind: MoUnitKind; readonly re: RegExp }[] = [
    {
      kind: 'school',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,50}?\s+(?:R-[IVX0-9]+|C-\d+)?\s*School\s+District)\b/u,
    },
    {
      kind: 'muni',
      re: /\b(?:City|Town|Village)\s+of\s+([A-Z][A-Za-z.' -]{1,40}?)(?=\s*(?:,|\.|;|\bwill\b|\bshall\b|\bhereby\b|\bis\b|\baccepts?\b|\bfiling\b|\bgeneral\b|\bmunicipal\b|\belection\b|\bmissouri\b|\bmo\b|\n|$))/u,
    },
    {
      kind: 'twp',
      re: /\b([A-Z][A-Za-z.' -]{1,35}?)\s+Township\b/u,
    },
    {
      kind: 'fire',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,45}?\s+Fire\s+Protection\s+District)\b/u,
    },
    {
      kind: 'ambulance',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,45}?\s+Ambulance\s+District)\b/u,
    },
    {
      kind: 'road',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,45}?\s+(?:Special\s+)?Road\s+District)\b/u,
    },
    {
      kind: 'water',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,45}?\s+(?:Public\s+)?Water\s+Supply\s+District(?:\s+(?:No\.?\s*)?#?\d+)?)\b/u,
    },
    {
      kind: 'hospital',
      re: /\b([A-Z][A-Za-z0-9.' -]{1,45}?\s+Hospital\s+District)\b/u,
    },
  ];

  for (const entry of patterns) {
    const m = entry.re.exec(text);
    if (m?.[1]) {
      const candidate = collapseWhitespace(m[1]);
      return { kindHint: entry.kind, name: candidate, countyFromText };
    }
  }
  return { kindHint: null, name: null, countyFromText };
}

function matchCensusUnit(
  candidateName: string | null,
  kindHint: MoUnitKind | null,
  countyHint: string | null,
  units: readonly MoCensusUnit[],
):
  | { readonly status: 'matched'; readonly unit: MoCensusUnit }
  | { readonly status: 'invalid' | 'unmatched' | 'ambiguous' } {
  if (candidateName === null || collapseWhitespace(candidateName) === '') {
    return { status: 'invalid' };
  }
  const trimmed = collapseWhitespace(candidateName);
  if (GARBAGE_UNIT_NAME_RE.test(trimmed)) {
    return { status: 'invalid' };
  }
  const targetNorm = normalizeUnitToken(trimmed);
  if (targetNorm.length < 3) return { status: 'invalid' };

  const countyNorm = normalizeCounty(countyHint);

  let candidates = units.filter((u) => {
    if (kindHint !== null && u.kind !== kindHint) return false;
    return normalizeUnitToken(u.name) === targetNorm;
  });

  if (countyNorm !== null && candidates.length > 1) {
    const countyFiltered = candidates.filter((u) => normalizeCounty(u.county) === countyNorm);
    if (countyFiltered.length > 0) candidates = countyFiltered;
  } else if (countyNorm !== null && candidates.length === 1) {
    // Reject cross-county false positive when county is known and conflicts.
    const only = candidates[0];
    if (only && normalizeCounty(only.county) !== countyNorm) {
      return { status: 'unmatched' };
    }
  }

  if (candidates.length === 1 && candidates[0]) {
    return { status: 'matched', unit: candidates[0] };
  }
  if (candidates.length > 1) {
    return { status: 'ambiguous' };
  }
  return { status: 'unmatched' };
}

function parseNumberWordOrDigit(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[()]/gu, '').trim().toLowerCase();
  if (/^\d{1,2}$/u.test(cleaned)) return Number(cleaned);
  return NUMBER_WORDS[cleaned] ?? null;
}

function extractSeats(text: string): readonly MoExtractedSeat[] {
  const seats: MoExtractedSeat[] = [];
  const seen = new Set<string>();

  const pushSeat = (seat: MoExtractedSeat): void => {
    const key = `${seat.officeTitle.toLowerCase()}|${seat.wardOrDistrict ?? ''}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`;
    if (seen.has(key)) return;
    seen.add(key);
    seats.push(seat);
  };

  // Pattern 1: "one (1) Alderman from each of Wards 1, 2, 3, and 4 for a two-year term"
  const multiWardRe =
    /\b(?<count>one|two|three|\d+)\s*(?:\(\d+\))?\s+(?<title>alder(?:man|men|person|persons)|council\s*(?:member|man|woman|person)s?|trustees?|directors?)\s+(?:from|in|for)\s+(?:each\s+of\s+)?wards?\s+(?<wards>\d+(?:\s*,\s*\d+)*(?:\s*,?\s*and\s+\d+)?)(?:[^.;\n]{0,60}?(?<term>one|two|three|four|six|\d+)[\s-]*year\s+(?<unexp>unexpired\s+|short\s+)?term)?/giu;
  for (const m of text.matchAll(multiWardRe)) {
    const count = parseNumberWordOrDigit(m.groups?.['count']) ?? 1;
    const title = collapseWhitespace(m.groups?.['title'] ?? 'Alderman');
    const termYears = parseNumberWordOrDigit(m.groups?.['term']);
    const isShortTerm = Boolean(m.groups?.['unexp']);
    const wardNums = (m.groups?.['wards'] ?? '').match(/\d+/gu) ?? [];
    for (const ward of wardNums) {
      pushSeat({
        officeTitle: title,
        seatCount: count,
        wardOrDistrict: `Ward ${ward}`,
        termYears,
        isShortTerm,
      });
    }
  }

  // Pattern 2: Individual seat/office clauses with optional ward/district, count, term, and unexpired/short-term marker
  const seatClauseRe =
    /\b(?:(?<count>one|two|three|four|five|six|\d+)\s*(?:\(\d+\))?\s+)?(?<title>mayor|alder(?:man|men|woman|person|persons)|council\s*(?:member|man|woman|person)s?|trustees?|board\s+of\s+education\s+members?|school\s+board\s+(?:member|director)s?|directors?|commissioners?|collector|marshal|city\s+clerk|clerk|treasurer|trustee\s+and\s+ex[-\s]officio\s+collector)\b(?:\s*[-–—,]\s*|\s+)?(?:(?<ward>(?:ward|district|subdistrict|zone)\s*#?\s*\d+[A-Za-z]?|at[\s-]*large))?(?:[^.;\n]{0,80}?(?:(?<term1>one|two|three|four|six|\d+)\s*(?:\(\d+\))?[\s-]*year\s+(?<unexp1>unexpired\s+|short\s+|partial\s+)?term|(?<unexp2>unexpired|short)\s+term\s+of\s+(?<term2>one|two|three|four|\d+)\s*(?:\(\d+\))?\s*years?))?/giu;

  for (const m of text.matchAll(seatClauseRe)) {
    const titleRaw = collapseWhitespace(m.groups?.['title'] ?? '');
    if (titleRaw === '') continue;
    const count = parseNumberWordOrDigit(m.groups?.['count']) ?? 1;
    const ward = m.groups?.['ward'] ? collapseWhitespace(m.groups['ward']) : null;
    const termYears =
      parseNumberWordOrDigit(m.groups?.['term1']) ?? parseNumberWordOrDigit(m.groups?.['term2']);
    const isShortTerm = Boolean(m.groups?.['unexp1'] || m.groups?.['unexp2']);
    // Avoid spurious matches on "Office of the City Clerk" filing-location phrases.
    const idx = m.index;
    const before = text.slice(Math.max(0, idx - 32), idx).toLowerCase();
    if (
      /\b(?:office\s+of\s+(?:the\s+)?|file\s+with\s+(?:the\s+)?|filed\s+with\s+(?:the\s+)?|contact\s+(?:the\s+)?|at\s+the\s+)$/u.test(
        before,
      )
    ) {
      continue;
    }
    // Avoid duplicating multi-ward clauses already expanded by Pattern 1.
    const afterTitle = text.slice(idx, idx + m[0].length + 40);
    if (/\b(?:from|in|for)\s+(?:each\s+of\s+)?wards?\s+\d+/iu.test(afterTitle)) {
      continue;
    }
    if (ward === null && termYears === null && !m.groups?.['count'] && !isShortTerm) {
      // Require at least one structural qualifier (count, ward, term, or short-term) unless Mayor.
      if (!/^mayor$/iu.test(titleRaw)) continue;
    }
    pushSeat({
      officeTitle: titleRaw,
      seatCount: count,
      wardOrDistrict: ward,
      termYears,
      isShortTerm,
    });
  }

  return seats;
}

function extractPlaceToFile(text: string): MoPlaceToFile | null {
  const placeMatch =
    /\b(?:file|filed|filing|declarations?\s+of\s+candidacy\s+(?:will\s+be\s+|may\s+be\s+|shall\s+be\s+)?(?:accepted|received|filed))\s+(?:in\s+person\s+)?(?:at|with)\s+(?:the\s+)?(?<place>[^.;\n]{4,120})/iu.exec(
      text,
    );
  if (!placeMatch?.groups?.['place']) return null;
  const location = collapseWhitespace(placeMatch.groups['place']);
  if (location === '' || looksPersonal(location)) return null;

  const hoursMatch =
    /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*(?:to|-|–|through)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?:[^.;\n]{0,40})?)/iu.exec(
      text,
    );
  const hours = hoursMatch?.[1] ? collapseWhitespace(hoursMatch[1]) : null;
  return { location, hours };
}

function extractDates(text: string): {
  readonly electionDate: string | null;
  readonly filingOpenDate: string | null;
  readonly filingCloseDate: string | null;
} {
  let electionDate: string | null = null;
  const electionRe =
    /\b(?:election(?:\s+to\s+be\s+held)?(?:\s+on)?|general\s+municipal\s+election(?:\s+on)?)\s+(?:Tuesday,?\s+)?([A-Za-z]{3,9}\.?\s+\d{1,2},?\s*\d{4})\b/iu;
  const elecMatch = electionRe.exec(text);
  if (elecMatch?.[1]) electionDate = parseMonthDayYear(elecMatch[1]);

  let filingOpenDate: string | null = null;
  const openRe =
    /\b(?:filing\s+(?:will\s+)?(?:open|begin|start)s?(?:\s+on)?|opens?\s+(?:at\s+[^,]{1,20}\s+on\s+)?)\s*(?:[A-Za-z]+day,?\s+)?([A-Za-z]{3,9}\.?\s+\d{1,2},?\s*\d{4})\b/iu;
  const openMatch = openRe.exec(text);
  if (openMatch?.[1]) filingOpenDate = parseMonthDayYear(openMatch[1]);

  let filingCloseDate: string | null = null;
  const closeRe =
    /\b(?:filing\s+(?:will\s+)?(?:close|end)s?(?:\s+on)?|closes?\s+(?:at\s+[^,]{1,20}\s+on\s+)?|deadline(?:\s+to\s+file)?(?:\s+is)?|no\s+later\s+than\s+(?:[^,]{1,20}\s+on\s+)?)\s*(?:[A-Za-z]+day,?\s+)?([A-Za-z]{3,9}\.?\s+\d{1,2},?\s*\d{4})\b/iu;
  const closeMatch = closeRe.exec(text);
  if (closeMatch?.[1]) filingCloseDate = parseMonthDayYear(closeMatch[1]);

  return { electionDate, filingOpenDate, filingCloseDate };
}

/**
 * Extracts verified Missouri election filing facts (seats, wards, regular/short terms, place and
 * hours to file, and custom opening dates) from one ASPX list preview or Column full-text notice.
 */
export function extractMoFilingNotice(
  notice: MoRawNotice,
  opts: {
    readonly censusUnits: readonly MoCensusUnit[];
    /** Expected election year (e.g. `2027`); notices naming a prior year are rejected as stale. */
    readonly targetElectionYear: number;
  },
): MoNoticeExtractionResult {
  const { text: cleaned, strippedCount } = scrubMoNoticePii(notice.text);
  const truncatedAtLimit =
    notice.source === 'column_api' && notice.text.length >= COLUMN_TEXT_LIMIT - 20;

  if (FORECLOSURE_OR_NON_ELECTION_RE.test(cleaned) || !FILING_ELECTION_SIGNAL_RE.test(cleaned)) {
    return {
      accepted: false,
      reason: 'non_election_notice',
      detail: 'Notice is not a Missouri candidate filing or municipal/district election notice.',
      candidateUnitName: null,
      strippedPiiCount: strippedCount,
    };
  }

  const { electionDate, filingOpenDate, filingCloseDate } = extractDates(cleaned);
  if (electionDate !== null) {
    const elecYear = Number(electionDate.slice(0, 4));
    if (elecYear < opts.targetElectionYear) {
      return {
        accepted: false,
        reason: 'stale_election_year',
        detail: `Notice prints election date ${electionDate}, prior to target election year ${String(opts.targetElectionYear)}.`,
        candidateUnitName: null,
        strippedPiiCount: strippedCount,
      };
    }
  }

  const body = extractBodyCandidate(cleaned);
  const match = matchCensusUnit(
    body.name,
    body.kindHint,
    notice.countyHint ?? body.countyFromText,
    opts.censusUnits,
  );
  if (match.status !== 'matched') {
    const reason: MoNoticeRejectionReason =
      match.status === 'invalid'
        ? 'invalid_unit_name'
        : match.status === 'ambiguous'
          ? 'ambiguous_census_unit'
          : 'unmatched_census_unit';
    return {
      accepted: false,
      reason,
      detail: `Notice body name (${body.name ?? 'none'}) failed strict Missouri Census unit matching (${match.status}).`,
      candidateUnitName: body.name,
      strippedPiiCount: strippedCount,
    };
  }

  const seats = extractSeats(cleaned);
  const placeToFile = extractPlaceToFile(cleaned);
  const customOpeningDate =
    filingOpenDate !== null && filingOpenDate.slice(5) !== MO_DEFAULT_OPENING_MMDD;

  return {
    accepted: true,
    fact: {
      textHash: hashMoNoticeText(cleaned),
      source: notice.source,
      sourceUrl: notice.sourceUrl,
      newspaper: notice.newspaper,
      publishedDate: notice.publishedDate,
      censusId: match.unit.censusId,
      unitKind: match.unit.kind,
      unitName: match.unit.name,
      county: match.unit.county,
      electionDate,
      filingOpenDate,
      filingCloseDate,
      customOpeningDate,
      seats,
      placeToFile,
      truncatedAtLimit,
    },
    strippedPiiCount: strippedCount,
  };
}

/**
 * Additive-only merge of Missouri public notice facts: deduplicates by `textHash`, enriches a
 * Census unit when a newer full-text notice supplies seats or filing location missing from a
 * preview, and preserves all last-good facts unchanged when `incoming` is null/empty on read failure.
 */
export function mergeMoNoticeFacts(
  previous: readonly MoFilingNoticeFact[],
  incoming: readonly MoFilingNoticeFact[] | null,
): readonly MoFilingNoticeFact[] {
  if (incoming === null || incoming.length === 0) return previous;

  const byKey = new Map<string, MoFilingNoticeFact>();
  for (const fact of previous) {
    byKey.set(`${fact.censusId}|${fact.textHash}`, fact);
  }
  for (const fact of incoming) {
    const key = `${fact.censusId}|${fact.textHash}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, fact);
      continue;
    }
    // Prefer richer full-text fields without erasing previously confirmed facts.
    byKey.set(key, {
      ...existing,
      electionDate: existing.electionDate ?? fact.electionDate,
      filingOpenDate: existing.filingOpenDate ?? fact.filingOpenDate,
      filingCloseDate: existing.filingCloseDate ?? fact.filingCloseDate,
      customOpeningDate: existing.customOpeningDate || fact.customOpeningDate,
      seats: existing.seats.length >= fact.seats.length ? existing.seats : fact.seats,
      placeToFile: existing.placeToFile ?? fact.placeToFile,
      truncatedAtLimit: existing.truncatedAtLimit && fact.truncatedAtLimit,
    });
  }
  return [...byKey.values()].sort((a, b) =>
    `${a.censusId}|${a.textHash}`.localeCompare(`${b.censusId}|${b.textHash}`),
  );
}

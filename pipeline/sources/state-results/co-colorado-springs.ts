// City of Colorado Springs, Colorado municipal election results reader (`co-colorado-springs`).
//
// Reads certified municipal election results linked from Colorado Springs' Past Election Results
// page (`https://coloradosprings.gov/node/50781`). Handles Colorado Springs' Drupal wrapper-page
// trap where links ending in `.pdf` return an HTML page referencing the actual PDF under
// `/system/files/`. Covers the April 4, 2023 general municipal election (3 At-Large Council
// seats), May 16, 2023 mayoral runoff, April 1, 2025 district council election (6 district seats,
// with an OCR/text-fallback hook for page 2 Districts 5 & 6 when embedded PDF text is missing),
// and future odd-year municipal election dates (such as April 6, 2027).
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateCanvassCertification } from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'co-colorado-springs' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const COLORADO_SPRINGS_INDEX_URL = 'https://coloradosprings.gov/node/50781';
const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'coloradosprings.gov',
  'www.coloradosprings.gov',
]);
const CITY_NAME = 'Colorado Springs';

/** Verified past municipal election dates published on Colorado Springs' results index. */
export const COLORADO_SPRINGS_KNOWN_DATES = ['2023-04-04', '2023-05-16', '2025-04-01'] as const;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const UNOFFICIAL_RE =
  /\b(?:unofficial|preliminary|election\s+night|draft|sample\s+ballot|notice\s+of|candidate\s+list|polling|drop\s+box)\b/iu;
const RESULTS_LINK_RE = /\b(?:results?|canvass|abstract|official|certified|runoff|municipal)\b/iu;

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const COUNCIL_DISTRICTS = [
  'District 1',
  'District 2',
  'District 3',
  'District 4',
  'District 5',
  'District 6',
] as const;

const BALLOT_ISSUE_RE =
  /\b(?:ballot\s+(?:issue|question|measure)|referred\s+measure|initiated\s+ordinance|amendment|proposition|charter\s+amendment|issue\s+\d+[a-z]?|question\s+\d+[a-z]?)\b/iu;

const SKIP_LINE_RE =
  /^(?:city\s+of\s+colorado\s+springs\b|colorado\s+springs\s+(?:municipal|general|runoff|special)|office\s+of\s+the\s+city\s+clerk|city\s+clerk|official\s+(?:results|abstract|canvass|election|municipal|runoff)|certified\s+(?:official|results|abstract|canvass)|abstract\s+of\s+votes|general\s+municipal\s+election|municipal\s+(?:general|runoff)\s+election|registered\s+voters|ballots\s+cast|voter\s+turnout|total\s+ballots|total\s+votes(?:\s+cast)?|cast\s+votes|overvotes?|undervotes?|blank\s+votes?|page\s+\d+|april\s+\d{1,2},?\s+\d{4}|may\s+\d{1,2},?\s+\d{4}|candidate\s+votes|choice\s+votes|precincts?\s+reporting)/iu;

const NON_CANDIDATE_VOTE_LABEL_RE =
  /^(?:total(?:\s+(?:votes|ballots|cast))?|contest\s+totals?|overvotes?|undervotes?|blank(?:s|\s+votes)?|registered(?:\s+voters)?|ballots(?:\s+cast)?|times\s+counted|yes|no|for|against)$/iu;

const VOTE_LINE_RE =
  /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+|\d{1,3}(?:\.\d+)?%))*$/u;

const OFFICE_HEADING_RE =
  /\b(?:mayor(?:\s+runoff)?|city\s+council(?:\s+member)?|council\s*member|council\s+at[- ]?large|council\s+district\s*[1-6]|district\s*[1-6])\b/iu;

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

function isAllowedHost(url: URL): boolean {
  return url.protocol === 'https:' && ALLOWED_HOSTS.has(url.hostname.toLowerCase());
}

function toValidIso(year: number, month: number, day: number): string | null {
  if (year < 2015 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Returns the ISO date (`YYYY-MM-DD`) of the first Tuesday in April for a given year
 * (Colorado Springs regular general municipal election day in odd-numbered years).
 */
export function firstTuesdayOfApril(year: number): string {
  const apr1Dow = new Date(Date.UTC(year, 3, 1)).getUTCDay();
  const day = 1 + ((2 - apr1Dow + 7) % 7);
  return `${String(year)}-04-${String(day).padStart(2, '0')}`;
}

function extractElectionDate(combined: string): string | null {
  // 1. Explicit ISO YYYY-MM-DD
  const isoMatch = /\b(20\d{2})[-_/](\d{1,2})[-_/](\d{1,2})\b/u.exec(combined);
  if (isoMatch?.[1] && isoMatch[2] && isoMatch[3]) {
    const iso = toValidIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso !== null) return iso;
  }

  // 2. Explicit MM-DD-YYYY or MM/DD/YYYY
  const mdyMatch = /\b(\d{1,2})[-_/](\d{1,2})[-_/](20\d{2})\b/u.exec(combined);
  if (mdyMatch?.[1] && mdyMatch[2] && mdyMatch[3]) {
    const iso = toValidIso(Number(mdyMatch[3]), Number(mdyMatch[1]), Number(mdyMatch[2]));
    if (iso !== null) return iso;
  }

  // 3. Explicit Month DD, YYYY (or DD Month YYYY)
  const monthDayYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      combined,
    );
  if (monthDayYear?.[1] && monthDayYear[2] && monthDayYear[3]) {
    const m = MONTHS[monthDayYear[1].toLowerCase()];
    if (m !== undefined) {
      const iso = toValidIso(Number(monthDayYear[3]), m, Number(monthDayYear[2]));
      if (iso !== null) return iso;
    }
  }
  const dayMonthYear =
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2})\b/iu.exec(
      combined,
    );
  if (dayMonthYear?.[1] && dayMonthYear[2] && dayMonthYear[3]) {
    const m = MONTHS[dayMonthYear[2].toLowerCase()];
    if (m !== undefined) {
      const iso = toValidIso(Number(dayMonthYear[3]), m, Number(dayMonthYear[1]));
      if (iso !== null) return iso;
    }
  }

  // 4. Year + Runoff / General Municipal Election inference (known 2023 May 16 runoff, odd-year April general).
  const yearMatch = /\b(20(?:1[5-9]|[2-4]\d|50))\b/u.exec(combined);
  if (yearMatch?.[1] === undefined) return null;
  const year = Number(yearMatch[1]);
  if (/\brunoff\b/iu.test(combined)) {
    if (year === 2023) return '2023-05-16';
    // Colorado Springs runoffs occur 6 weeks after the first Tuesday in April (third Tuesday in May).
    const aprDate = firstTuesdayOfApril(year);
    const dt = new Date(`${aprDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + 42);
    return dt.toISOString().slice(0, 10);
  }
  if (year % 2 === 1 && /\b(?:april|apr|general|municipal)\b/iu.test(combined)) {
    return firstTuesdayOfApril(year);
  }
  return null;
}

/**
 * Extracts official municipal election result links from Colorado Springs' Past Election Results
 * page (`/node/50781`), keyed by ISO election date (`YYYY-MM-DD`). Note that `.pdf` links on this
 * Drupal site often point to HTML wrapper pages rather than raw PDF bytes — call
 * `resolveColoradoSpringsPdfUrl` when a fetched link returns HTML.
 */
export function parseColoradoSpringsIndexLinks(
  html: string,
  pageUrl: string = COLORADO_SPRINGS_INDEX_URL,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (!isAllowedHost(resolved)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    let pathText = resolved.pathname;
    try {
      pathText = decodeURIComponent(resolved.pathname);
    } catch {
      // Keep raw pathname when percent-encoding is malformed.
    }
    const normalizedPath = pathText.replace(/[_-]+/gu, ' ');
    const contextHeading = $(anchor)
      .closest('section, div, li, tr, article')
      .find('h1, h2, h3, h4, strong')
      .first()
      .text()
      .replace(/\s+/gu, ' ')
      .trim();

    const combined = `${text} ${normalizedPath}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (!RESULTS_LINK_RE.test(combined) && !RESULTS_LINK_RE.test(contextHeading)) return;

    const date =
      extractElectionDate(combined) ?? extractElectionDate(`${combined} ${contextHeading}`);
    if (date === null) return;

    const isDirectSystemFile = /^\/system\/files\//iu.test(resolved.pathname);
    const isPdfUrl = /\.pdf$/iu.test(resolved.pathname);
    const isOfficial = /\b(?:official|certified|canvass|abstract)\b/iu.test(combined);
    const priority = (isDirectSystemFile ? 8 : 0) + (isOfficial ? 4 : 0) + (isPdfUrl ? 2 : 0);
    const prev = byDate.get(date);
    if (prev === undefined || priority > prev.priority) {
      byDate.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...byDate.entries()].map(([date, item]) => [date, item.url]));
}

/**
 * Resolves the real PDF URL under `/system/files/` from a Colorado Springs Drupal HTML wrapper
 * page (including links whose URL appears to end in `.pdf` but serve an HTML document page).
 * Returns null when no allowed `/system/files/` PDF link exists on the page.
 */
export function resolveColoradoSpringsPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly priority: number }[] = [];

  const consider = (rawHref: string | undefined, label: string, baseBonus: number): void => {
    const trimmed = (rawHref ?? '').trim();
    if (trimmed === '') return;
    let resolved: URL;
    try {
      resolved = new URL(trimmed, pageUrl);
    } catch {
      return;
    }
    if (!isAllowedHost(resolved)) return;
    if (!/^\/system\/files\//iu.test(resolved.pathname)) return;
    const combined = `${label} ${resolved.pathname}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    const isPdf = /\.pdf$/iu.test(resolved.pathname);
    const isOfficial = /\b(?:official|certified|canvass|abstract|results?)\b/iu.test(combined);
    candidates.push({
      url: resolved.toString(),
      priority: baseBonus + (isPdf ? 4 : 0) + (isOfficial ? 2 : 0),
    });
  };

  $('a[href]').each((_, el) => {
    consider($(el).attr('href'), $(el).text().replace(/\s+/gu, ' ').trim(), 2);
  });
  $('iframe[src], embed[src]').each((_, el) => {
    consider($(el).attr('src'), $(el).attr('title') ?? '', 3);
  });
  $('object[data]').each((_, el) => {
    consider($(el).attr('data'), $(el).attr('title') ?? '', 3);
  });
  $('meta[http-equiv]').each((_, el) => {
    if (($(el).attr('http-equiv') ?? '').toLowerCase() !== 'refresh') return;
    const content = $(el).attr('content') ?? '';
    const m = /url\s*=\s*['"]?([^'";\s]+)/iu.exec(content);
    if (m?.[1]) consider(m[1], 'meta-refresh', 1);
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.url ?? null;
}

export type ColoradoSpringsPageOcrFn = (
  raw: Uint8Array,
  missingPages: readonly number[],
) => Promise<readonly string[]> | readonly string[];

export type ColoradoSpringsParseOptions = {
  readonly electionDate?: string | null | undefined;
  readonly electionLabel?: string | undefined;
  /** Optional OCR callback invoked when one or more PDF pages contain no embedded text (e.g. 2025 page 2 Districts 5 & 6). */
  readonly ocrFallback?: ColoradoSpringsPageOcrFn | undefined;
  /** Optional pre-extracted text lines keyed by 1-based page number to fill scanned pages without embedded text. */
  readonly pageTextFallback?: Readonly<Record<number, readonly string[]>> | undefined;
};

export type ColoradoSpringsParseResult = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
  readonly missingTextPages: readonly number[];
  readonly missingDistricts: readonly string[];
  readonly usedFallback: boolean;
};

function canonicalizeContestMeta(
  rawHeading: string,
  explicitMag: number | null,
  electionDate: string | null | undefined,
): {
  readonly title: string;
  readonly districtText: string | null;
  readonly magnitude: number | null;
} | null {
  const cleaned = cleanCell(rawHeading)
    .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
    .replace(/\s*[-–—]\s*(?:vote\s+for|elect)\b.*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || BALLOT_ISSUE_RE.test(cleaned)) return null;

  const districtMatch = /\bdistrict\s*#?\s*([1-6])\b/iu.exec(cleaned);
  if (districtMatch?.[1] !== undefined) {
    const num = districtMatch[1];
    return {
      title: `City Council District ${num}`,
      districtText: `District ${num}`,
      magnitude: explicitMag ?? 1,
    };
  }

  if (/\bat[- ]?large\b/iu.test(cleaned) && /\bcouncil\b/iu.test(cleaned)) {
    return {
      title: 'City Council At-Large',
      districtText: 'At-Large',
      magnitude: explicitMag ?? parseSeatCountFromTitle(rawHeading) ?? 3,
    };
  }

  if (/\bmayor\b/iu.test(cleaned)) {
    const isRunoff = /\brunoff\b/iu.test(cleaned) || electionDate === '2023-05-16';
    return {
      title: isRunoff ? 'Mayor Runoff' : 'Mayor',
      districtText: null,
      magnitude: explicitMag ?? 1,
    };
  }

  return {
    title: cleaned,
    districtText: null,
    magnitude: explicitMag ?? parseSeatCountFromTitle(rawHeading),
  };
}

function parseCandidateName(raw: string): { readonly name: string; readonly writeIn: boolean } {
  const cleaned = cleanCell(raw)
    .replace(/\s*\((?:NP|Nonpartisan|Unaligned)\)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (/^(?:write[- ]?ins?(?:\s+totals?)?|scattering)$/iu.test(cleaned)) {
    return { name: 'Write-In', writeIn: true };
  }
  const namedWi = /^(?:write[- ]?in\s*[:–—-]\s*(?<a1>.+)|(?<a2>.+?)\s*\(write[- ]?in\))$/iu.exec(
    cleaned,
  );
  if (namedWi !== null) {
    const inner = cleanCell(namedWi.groups?.['a1'] ?? namedWi.groups?.['a2'] ?? '');
    return { name: inner === '' ? 'Write-In' : inner, writeIn: true };
  }
  return { name: cleaned, writeIn: false };
}

function isCertifiedColoradoSpringsText(text: string): boolean {
  const cert = evaluateCanvassCertification(text, { requireExplicitCertification: false });
  if (!cert.accepted) return false;
  if (cert.certified) return true;
  return /\b(?:official|certified|canvass|abstract\s+of\s+votes)\b/iu.test(text.slice(0, 6000));
}

function computeMissingDistricts(
  tallies: readonly ContestTally[],
  electionDate: string | null | undefined,
): string[] {
  const presentDistricts = new Set(
    tallies
      .map((t) => t.districtText)
      .filter((d): d is string => d !== null && /^District [1-6]$/u.test(d)),
  );
  const expectsSixDistricts = electionDate === '2025-04-01' || presentDistricts.size > 0;
  if (!expectsSixDistricts) return [];
  return COUNCIL_DISTRICTS.filter((d) => !presentDistricts.has(d));
}

/**
 * Pure line parser for City of Colorado Springs official municipal election results.
 * Supports Mayor, Mayor Runoff (2023-05-16), City Council At-Large (3 seats, 2023-04-04),
 * City Council Districts 1–6 (2025-04-01), and future municipal cycles (e.g. 2027-04-06).
 */
export function parseColoradoSpringsLines(
  rawLines: readonly string[],
  options?: {
    readonly electionDate?: string | null | undefined;
    readonly electionLabel?: string | undefined;
    readonly missingTextPages?: readonly number[] | undefined;
    readonly usedFallback?: boolean | undefined;
  },
): ColoradoSpringsParseResult {
  const lines = rawLines
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');
  const fullText = lines.join('\n');

  if (!isCertifiedColoradoSpringsText(fullText)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Colorado Springs export rejected: unofficial or missing official/certified header',
    );
  }

  const electionDate = options?.electionDate ?? null;
  const yearLabel =
    electionDate !== null
      ? electionDate.slice(0, 4)
      : (/\b(20(?:1[5-9]|[2-4]\d|50))\b/u.exec(fullText.slice(0, 2000))?.[1] ?? '');
  const isRunoff = electionDate === '2023-05-16' || /\brunoff\b/iu.test(fullText.slice(0, 1000));
  const electionLabel =
    options?.electionLabel ??
    (yearLabel !== ''
      ? `${yearLabel} ${isRunoff ? 'Municipal Runoff Election' : 'General Municipal Election'}`
      : 'Municipal Election');

  type OpenRace = {
    readonly title: string;
    readonly districtText: string | null;
    magnitude: number | null;
    readonly candidates: Map<
      string,
      { readonly name: string; votes: number; readonly writeIn: boolean }
    >;
    writeInTotal: number;
  };

  const races = new Map<string, OpenRace>();
  let current: OpenRace | null = null;
  let pendingHeading: string | null = null;

  const openRace = (heading: string, explicitMag: number | null): OpenRace | null => {
    const meta = canonicalizeContestMeta(heading, explicitMag, electionDate);
    if (meta === null) return null;
    const key = `${meta.title}|${meta.districtText ?? ''}`;
    let existing = races.get(key);
    if (existing === undefined) {
      existing = {
        title: meta.title,
        districtText: meta.districtText,
        magnitude: meta.magnitude,
        candidates: new Map(),
        writeInTotal: 0,
      };
      races.set(key, existing);
    } else if (meta.magnitude !== null && existing.magnitude === null) {
      existing.magnitude = meta.magnitude;
    }
    return existing;
  };

  for (const line of lines) {
    if (SKIP_LINE_RE.test(line)) {
      pendingHeading = null;
      continue;
    }

    if (/^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu.test(line)) {
      const mag = parseVoteForInstruction(line) ?? parseSeatCountFromTitle(line);
      if (pendingHeading !== null) {
        current = openRace(pendingHeading, mag);
        pendingHeading = null;
      } else if (current !== null && mag !== null) {
        current.magnitude = mag;
      }
      continue;
    }

    // Check inline `Vote for N` or explicit district/mayor/at-large heading BEFORE VOTE_LINE_RE
    // so "City Council District 1" or "City Council At-Large - Vote for 3" is never misread as a vote line.
    if (BALLOT_ISSUE_RE.test(line)) {
      current = null;
      pendingHeading = null;
      continue;
    }

    const inlineMag = parseSeatCountFromTitle(line);
    if (inlineMag !== null && /\b(?:vote\s+for|elect)\b/iu.test(line)) {
      current = openRace(line, inlineMag);
      pendingHeading = null;
      continue;
    }

    if (
      OFFICE_HEADING_RE.test(line) &&
      (!VOTE_LINE_RE.test(line) ||
        /\b(?:district\s*#?\s*[1-6]|at[- ]?large|mayor(?:\s+runoff)?)\s*(?:\([^)]*\))?$/iu.test(
          line,
        ))
    ) {
      current = openRace(line, null);
      pendingHeading = null;
      continue;
    }

    const voteMatch = VOTE_LINE_RE.exec(line);
    if (voteMatch?.groups?.['label'] !== undefined && voteMatch.groups['votes'] !== undefined) {
      const label = cleanCell(voteMatch.groups['label']);
      const votes = Number(voteMatch.groups['votes'].replaceAll(',', ''));
      if (NON_CANDIDATE_VOTE_LABEL_RE.test(label)) continue;
      if (current === null && pendingHeading !== null) {
        current = openRace(pendingHeading, null);
        pendingHeading = null;
      }
      if (current === null) continue;

      const parsed = parseCandidateName(label);
      if (parsed.writeIn) {
        if (/^write[- ]?in$/iu.test(parsed.name)) {
          current.writeInTotal += votes;
        } else {
          const k = `wi:${parsed.name.toLowerCase()}`;
          const prev = current.candidates.get(k);
          if (prev === undefined) {
            current.candidates.set(k, { name: parsed.name, votes, writeIn: true });
          } else {
            prev.votes += votes;
          }
        }
      } else if (parsed.name !== '') {
        const k = parsed.name.toLowerCase();
        const prev = current.candidates.get(k);
        if (prev === undefined) {
          current.candidates.set(k, { name: parsed.name, votes, writeIn: false });
        } else {
          prev.votes += votes;
        }
      }
      continue;
    }

    if (line.length <= 160 && !/^\d/u.test(line)) {
      pendingHeading = line;
    } else {
      pendingHeading = null;
    }
  }

  const tallies: ContestTally[] = [];
  for (const race of races.values()) {
    const acc = new ContestAccumulator(race.title, {
      districtText: race.districtText,
      partyText: null,
      electionLabel,
    });
    for (const cand of race.candidates.values()) {
      acc.add({
        choice: cand.name,
        namedWriteIn: cand.writeIn ? cand.name : null,
        partyText: cand.writeIn ? null : 'NP',
        votes: cand.votes,
        place: CITY_NAME,
        magnitude: race.magnitude,
      });
    }
    acc.writeInTotal += race.writeInTotal;
    const built = acc.tally(SOURCE_ID, CITY_NAME);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'no official Colorado Springs contests were parsed from PDF',
    );
  }

  const sorted = sortTallies(tallies);
  return {
    official: true,
    tallies: sorted,
    missingTextPages: options?.missingTextPages ?? [],
    missingDistricts: computeMissingDistricts(sorted, electionDate),
    usedFallback: options?.usedFallback ?? false,
  };
}

/**
 * Parses a Colorado Springs official election results PDF. Detects scanned pages with missing
 * embedded text (such as page 2 Districts 5 & 6 of the April 1, 2025 PDF) and invokes
 * `options.pageTextFallback` or `options.ocrFallback` when provided.
 */
export async function parseColoradoSpringsPdf(
  raw: Uint8Array,
  options?: ColoradoSpringsParseOptions,
): Promise<ColoradoSpringsParseResult> {
  if (!isPdfBytes(raw)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Colorado Springs export is not a PDF (possible unresolved Drupal HTML wrapper page)',
    );
  }

  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'Colorado Springs export is not a readable PDF');
  }

  const allLines: string[] = [];
  const missingTextPages: number[] = [];
  let usedFallback = false;

  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = cleanCell(item.str);
      if (str === '') continue;
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row === undefined) rows.push({ y, items: [{ x, str }] });
      else row.items.push({ x, str });
    }
    const pageLines = rows
      .sort((a, b) => b.y - a.y)
      .map((row) =>
        row.items
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(' ')
          .replace(/\s+/gu, ' ')
          .trim(),
      )
      .filter((line) => line !== '');

    const nonSpaceChars = pageLines.join('').replace(/\s+/gu, '').length;
    if (nonSpaceChars < 15) {
      missingTextPages.push(p);
      const preSupplied = options?.pageTextFallback?.[p];
      if (preSupplied !== undefined && preSupplied.length > 0) {
        allLines.push(...preSupplied);
        usedFallback = true;
      }
    } else {
      allLines.push(...pageLines);
    }
  }

  if (missingTextPages.length > 0 && !usedFallback && options?.ocrFallback !== undefined) {
    const ocrLines = await options.ocrFallback(raw, missingTextPages);
    if (ocrLines.length > 0) {
      allLines.push(...ocrLines);
      usedFallback = true;
    }
  }

  return parseColoradoSpringsLines(allLines, {
    electionDate: options?.electionDate,
    electionLabel: options?.electionLabel,
    missingTextPages,
    usedFallback,
  });
}

export const coColoradoSpringsResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'CO',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>(COLORADO_SPRINGS_KNOWN_DATES);
    try {
      const page = await fetchPage(ctx, coColoradoSpringsResults, COLORADO_SPRINGS_INDEX_URL);
      if (page !== null) {
        for (const date of parseColoradoSpringsIndexLinks(
          decodeText(page.bytes),
          page.finalUrl,
        ).keys()) {
          dates.add(date);
        }
      }
    } catch (error) {
      if (error instanceof FetcherUnavailableError) {
        return [...dates].sort();
      }
      if (error instanceof ResultsFetchError) {
        ctx.log.warn('results_export.listing_failed', {
          state: 'CO',
          source: SOURCE_ID,
          error: error.name,
        });
        return [...dates].sort();
      }
      throw error;
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const indexPage = await fetchPage(ctx, coColoradoSpringsResults, COLORADO_SPRINGS_INDEX_URL);
    if (indexPage === null) return null;
    const candidateUrl = parseColoradoSpringsIndexLinks(
      decodeText(indexPage.bytes),
      indexPage.finalUrl,
    ).get(date);
    if (candidateUrl === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }

    let pdfUrl = candidateUrl;
    const parsedCandidate = new URL(candidateUrl);
    // Colorado Springs' Drupal `.pdf` links are often HTML wrapper pages referencing `/system/files/`.
    if (!/^\/system\/files\//iu.test(parsedCandidate.pathname)) {
      const wrapper = await fetchPage(ctx, coColoradoSpringsResults, candidateUrl);
      if (wrapper === null) return null;
      if (!isPdfBytes(wrapper.bytes)) {
        const resolved = resolveColoradoSpringsPdfUrl(decodeText(wrapper.bytes), wrapper.finalUrl);
        if (resolved === null) {
          throw new ResultsFormatError(
            SOURCE_ID,
            `could not resolve /system/files/ PDF from Colorado Springs wrapper page: ${wrapper.finalUrl}`,
          );
        }
        pdfUrl = resolved;
      } else {
        pdfUrl = wrapper.finalUrl;
      }
    }

    const fileName = decodeURIComponent(
      new URL(pdfUrl).pathname.split('/').at(-1) ?? `colorado-springs-${date}.pdf`,
    );
    return downloadExport(ctx, coColoradoSpringsResults, {
      date,
      url: pdfUrl,
      fileName,
      previous,
    });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseColoradoSpringsPdf(raw, { electionDate: date })).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseColoradoSpringsPdf(raw, { electionDate: stored.date })).official;
    } catch {
      return false;
    }
  },
};

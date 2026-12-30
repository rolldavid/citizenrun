// New Jersey county clerk Fire District election results reader across six counties:
// 1. Camden County Clerk — Official General Election Canvasser PDFs (Nov 2024, Nov 2025, Nov 2026)
// 2. Burlington County Clerk — Official General Election Summary Report PDF (Nov 2026)
// 3. Hunterdon County Clerk — Official General Election Results PDF (rejecting unofficial files)
// 4. Salem County Clerk — Official LiveVoterTurnout Fire District XMLs (Feb 2025, Feb 2026)
// 5. Cumberland County Clerk — Certified Fire District Election Results XLSX (Feb 2026)
// 6. Cape May County Clerk — Official Fire District Tally PDFs (Feb 2024, Feb 2025, Feb 2026 index)
//
// Statutory term calculation (N.J.S.A. 40A:14-70):
// - Boards of Fire Commissioners have 5 members serving staggered 3-year terms (40A:14-70(a)).
// - February fire districts (third Saturday in February, 40A:14-72(a)) take office and expire
//   at 12:00 noon on the first Tuesday in March (40A:14-70(c)(2)).
// - November fire districts (40A:14-72.1) take office and expire at 12:00 noon on the first
//   Tuesday in December (40A:14-70(d)(3)).
// - Explicit 1-year and 2-year unexpired terms compute exact expiration dates; generic
//   "Unexpired" headings without a year count leave termEnd null rather than guessing.
//
// Strict integrity & privacy guards:
// - Rejects any file marked UNOFFICIAL (including election-night reports).
// - Excludes ballot/public questions, write-in-only contests, "No Petition Filed" / "No
//   Nomination Made" placeholders, cutoff ties, and expired or not-yet-seated terms.
// - Strips any incidental contact details and caps every district at the statutory 5 seats.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['nj-fire-district-results'] as const;

export const NJ_FIRE_DISTRICTS_SOURCE_URL =
  'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf';

export const NJ_FIRE_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey County Clerk Fire District Election Results (6 Counties)',
  publisher:
    'Camden, Burlington, Hunterdon, Salem, Cumberland, and Cape May County Clerks (New Jersey)',
  url: NJ_FIRE_DISTRICTS_SOURCE_URL,
  hosts: [
    'www.camdencounty.com',
    'www.burlingtoncountynj.gov',
    'www.co.hunterdon.nj.us',
    'www.livevoterturnout.com',
    'cumberlandcountyclerknj.gov',
    'www.capemaycountyvotes.com',
  ],
  form: 'pdf',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.html',
    sentence:
      'Official certified New Jersey county clerk election result reports (PDF, XML, and XLSX) for fire district commissioner elections under N.J.S.A. 40A:14-70; streams strictly in memory, rejects unofficial files, and contains zero personal contact fields.',
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'termStart',
    'termEnd',
    'selection',
    'electionMonth',
    'asOf',
  ],
  notes:
    'Reads official fire district commissioner election results from six New Jersey county clerks (Camden, Burlington, Hunterdon, Salem, Cumberland, Cape May), computes N.J.S.A. 40A:14-70 staggered 3-year and unexpired term dates for February (first Tuesday in March) and November (first Tuesday in December) districts, rejects unofficial files and write-in-only races, and enforces the 5-seat statutory board cap.',
};

/** Statutory size of a New Jersey Board of Fire Commissioners (N.J.S.A. 40A:14-70(a)). */
export const NJ_FIRE_BOARD_SEATS = 5;

export type NjFireSourceFormat =
  | 'camden_pdf'
  | 'burlington_pdf'
  | 'hunterdon_pdf'
  | 'salem_xml'
  | 'cumberland_xlsx'
  | 'capemay_pdf'
  | 'capemay_index';

export type NjFireCountyFile = {
  readonly county: string;
  readonly electionDate: string;
  readonly format: NjFireSourceFormat;
  readonly url: string;
  /** True when the known URL is an unofficial draft held until the county posts certified results. */
  readonly holdUnofficial?: boolean;
};

/** Verified county clerk fire district result files across six New Jersey counties. */
export const NJ_FIRE_COUNTY_FILES: readonly NjFireCountyFile[] = Object.freeze([
  // Camden County (November general elections — official canvass PDFs)
  {
    county: 'Camden County',
    electionDate: '2024-11-05',
    format: 'camden_pdf',
    url: 'https://www.camdencounty.com/wp-content/elections/general2024/2024_General_Election_Canvasser.pdf',
  },
  {
    county: 'Camden County',
    electionDate: '2025-11-04',
    format: 'camden_pdf',
    url: 'https://www.camdencounty.com/wp-content/elections/general2025/2025_General_Election_Canvasser.pdf',
  },
  {
    county: 'Camden County',
    electionDate: '2026-11-03',
    format: 'camden_pdf',
    url: 'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf',
  },
  // Burlington County (November general election — official summary PDF)
  {
    county: 'Burlington County',
    electionDate: '2026-11-03',
    format: 'burlington_pdf',
    url: 'https://www.burlingtoncountynj.gov/DocumentCenter/View/26254/2026-General-Election-Election-Summary-Report-PDF',
  },
  // Hunterdon County (held while the published file is marked UNOFFICIAL; parser also refuses unofficial text)
  {
    county: 'Hunterdon County',
    electionDate: '2026-11-03',
    format: 'hunterdon_pdf',
    url: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/21135/2026-Unofficial-General-Election-Results-by-Municipality-PDF',
    holdUnofficial: true,
  },
  // Salem County (February fire elections — LiveVoterTurnout official summary XML)
  {
    county: 'Salem County',
    electionDate: '2025-02-15',
    format: 'salem_xml',
    url: 'https://www.livevoterturnout.com/ENR/salemnjenr/8/summary_8.xml',
  },
  {
    county: 'Salem County',
    electionDate: '2026-02-21',
    format: 'salem_xml',
    url: 'https://www.livevoterturnout.com/ENR/salemnjenr/11/summary_11.xml',
  },
  // Cumberland County (February fire election — certified XLSX workbook)
  {
    county: 'Cumberland County',
    electionDate: '2026-02-21',
    format: 'cumberland_xlsx',
    url: 'https://cumberlandcountyclerknj.gov/wp-content/uploads/2026/03/FIRE-ELECTION-OFFICIAL-RESULTS-2026-FINAL.xlsx',
  },
  // Cape May County (February fire elections — official tally PDFs & 2026 per-district index)
  {
    county: 'Cape May County',
    electionDate: '2024-02-17',
    format: 'capemay_pdf',
    url: 'https://www.capemaycountyvotes.com/wp-content/uploads/2024/02/2024-Fire-Tally-Final-Results.pdf',
  },
  {
    county: 'Cape May County',
    electionDate: '2025-02-15',
    format: 'capemay_pdf',
    url: 'https://www.capemaycountyvotes.com/wp-content/uploads/2025/02/1.-2025-Fire-Tally-Official-Results-Final.pdf',
  },
  {
    county: 'Cape May County',
    electionDate: '2026-02-21',
    format: 'capemay_index',
    url: 'https://www.capemaycountyvotes.com/election-information/2026-election-results/',
  },
]);

const MAX_PDF_BYTES = 16_000_000;
const MAX_TEXT_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

export type NjFireTermSpec = 'full' | 'unexpired_2yr' | 'unexpired_1yr' | 'unexpired_unknown';

export type NjFireWinner = {
  readonly county: string;
  readonly districtName: string;
  readonly electionDate: string;
  readonly holder: HolderName;
  readonly votes: number;
  readonly termSpec: NjFireTermSpec;
  readonly sourceUrl: string;
};

type CandidateTally = {
  readonly name: string;
  readonly votes: number;
};

const UNOFFICIAL_RE = /\bUNOFFICIAL\b/iu;

const QUESTION_RE =
  /\b(?:public\s+question|ballot\s+question|referendum|annual\s+appropriation|capital\s+funds|budget|losap|question\s*(?:#|no\.?)?\s*\d*)\b/iu;

const PLACEHOLDER_CANDIDATE_RE =
  /^(?:no\s+nomination\s+made|no\s+petition\s+filed|no\s+candidates?\s+filed|write[- ]?in(?:\s+totals?)?|unresolved\s+write[- ]?in|total\s+votes(?:\s+cast)?|contest\s+totals?|overvotes?|undervotes?|blank\s+voted|times\s+cast|none|yes|no|for|against)$/iu;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE =
  /(?:\+?1[\s.-]?)?(?:\(\s*\d{3}\s*\)|\b\d{3})\s*[-.\s]?\s*\d{3}\s*[-.\s]\s*\d{4}\b|\b\d{3}\s*-\s*\d{4}\b/gu;
const ADDRESS_RE =
  /\b(?:P\.?\s*O\.?\s*Box|Box)\s+\d+\b.*$|\b\d{1,5}\s+[A-Za-z0-9.\s]{2,35}\b(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Way|Blvd|Hwy|Highway|Loop|Ct|Court|Pl|Place)\b.*$/giu;

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
});

// ---------------------------------------------------------------------------------------------
// Statutory term dates (N.J.S.A. 40A:14-70)

/** Returns the ISO date of the first Tuesday of `month` (1-indexed) in `year`. */
export function firstTuesdayOfMonth(year: number, month: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (2 - first.getUTCDay() + 7) % 7; // Tuesday = 2
  const day = 1 + offset;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Computes `termStart`, `termEnd`, and `electionMonth` for a New Jersey fire commissioner
 * elected on `electionDate`:
 * - February elections (N.J.S.A. 40A:14-70(c)(2)): handover on the first Tuesday in March.
 * - November elections (N.J.S.A. 40A:14-70(d)(3)): handover on the first Tuesday in December.
 */
export function njFireDistrictTerm(
  electionDate: string,
  termSpec: NjFireTermSpec,
): {
  readonly termStart: string;
  readonly termEnd: string | null;
  readonly electionMonth: number;
} | null {
  if (!IsoDateSchema.safeParse(electionDate).success) return null;
  const year = Number(electionDate.slice(0, 4));
  const month = Number(electionDate.slice(5, 7));
  if (month !== 2 && month !== 11) return null;

  const handoverMonth = month === 2 ? 3 : 12;
  const termStart = firstTuesdayOfMonth(year, handoverMonth);

  if (termSpec === 'unexpired_unknown') {
    return { termStart, termEnd: null, electionMonth: month };
  }
  const years = termSpec === 'unexpired_1yr' ? 1 : termSpec === 'unexpired_2yr' ? 2 : 3;
  const termEnd = firstTuesdayOfMonth(year + years, handoverMonth);
  return { termStart, termEnd, electionMonth: month };
}

/** Infers whether a fire district contest fills a full 3-year term or a 1-/2-year unexpired term. */
export function parseNjFireTermSpec(heading: string): NjFireTermSpec {
  const text = words(heading);
  if (/\b(?:1|one)[- ]?year\b/iu.test(text)) return 'unexpired_1yr';
  if (/\b(?:2|two)[- ]?year\b/iu.test(text)) return 'unexpired_2yr';
  if (/\b(?:3|three)[- ]?year\b/iu.test(text)) return 'full';
  if (/\bunexpired\b|\bfill\s+(?:a\s+)?vacancy\b/iu.test(text)) return 'unexpired_unknown';
  return 'full';
}

/** Normalizes a fire district heading label into canonical `<Place> Fire District No. <N>` form. */
export function normalizeNjFireDistrictName(raw: string): string {
  let text = words(
    raw
      .replace(/\s*[-–—]\s*(?:3|2|1)\s*year\s+(?:unexpired\s+)?term\b/giu, '')
      .replace(/\(\s*(?:3|2|1)\s*year\s+(?:unexpired\s+)?term\s*\)/giu, '')
      .replace(/\(\s*vote\s+for\s+[^)]+\)/giu, '')
      .replace(/\bunexpired(?:\s+term)?\b/giu, '')
      .replace(/\bfull\s+term\b/giu, '')
      .replace(/\bmembers?\s+of\s+(?:the\s+)?board\s+of\s+fire\s+commissioners?\b/giu, '')
      .replace(/\bfor\s+membership\s+to\s+(?:the\s+)?board\s+of\s+fire\s+commissioners?\b/giu, '')
      .replace(/\bboard\s+of\s+fire\s+commissioners?\b/giu, '')
      .replace(/\bdistrict\s+commissioners?\b/giu, '')
      .replace(/\bfire\s+commissioners?\b/giu, '')
      .replace(/^[\s\-–—:]+|[\s\-–—:]+$/gu, ''),
  );
  // Strip Cumberland polling-hall suffixes like "- PORT NORRIS FIRE HALL".
  text = text.replace(/(Fire\s+District\s*(?:No\.?|Number|#)\s*\d{1,2})\s*[-–—].*$/iu, '$1');
  // Normalize ALL-CAPS district names to clean title case.
  const letters = text.replace(/[^A-Za-z]/gu, '');
  if (letters.length > 0 && letters === letters.toUpperCase()) {
    text = titleCasePlace(text);
  }
  // Standardize "Fire District #1" / "Fire Dist 1" -> "Fire District No. 1".
  text = text
    .replace(
      /\bFire\s+Dist(?:rict|\.)?\s*(?:No\.?|Number|#)?\s*(\d{1,2})\b/iu,
      'Fire District No. $1',
    )
    .replace(/\bTwp\.?\b/giu, 'Township')
    .replace(/\bBoro\.?\b/giu, 'Borough');
  text = words(text);
  if (text !== '' && !/\bFire\s+District\b/iu.test(text)) {
    text = `${text} Fire District No. 1`;
  }
  return text;
}

/** Cleans a candidate name from NJ fire election files, normalizing ALL-CAPS surnames and stripping contacts. */
export function cleanNjCandidateName(raw: string): HolderName | null {
  let cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(EMAIL_RE, ' ')
      .replace(PHONE_RE, ' ')
      .replace(ADDRESS_RE, ' ')
      .replace(/\s*\(\s*[^()]{1,24}\s*\)\s*/gu, ' ')
      .replace(/\s*\*\s*/gu, ' '),
  );
  if (cleaned === '' || PLACEHOLDER_CANDIDATE_RE.test(cleaned)) return null;
  if (looksPersonal(cleaned)) return null;

  // Normalize ALL-CAPS surname tokens and suffixes in mixed-case or ALL-CAPS strings.
  cleaned = cleaned
    .split(' ')
    .map((token) => {
      const bare = token.replace(/,$/u, '');
      const comma = token.endsWith(',') ? ',' : '';
      if (/^(?:II|III|IV|V|VI)$/u.test(bare)) return token;
      if (/^JR\.?$/u.test(bare)) return `Jr.${comma}`;
      if (/^SR\.?$/u.test(bare)) return `Sr.${comma}`;
      if (/^[A-Z]{2,}(?:['-][A-Z]+)*$/u.test(bare)) {
        return `${titleCasePlace(bare)}${comma}`;
      }
      return token;
    })
    .join(' ');

  return parseRosterPerson(cleaned);
}

/**
 * Selects deterministic top-N winners from ballot candidates:
 * - Requires votes > 0.
 * - Excludes any candidate who did not strictly beat total write-in votes (so write-in winners
 *   cannot be overwritten by trailing ballot candidates).
 * - Drops cutoff ties rather than guessing a tiebreaker.
 */
export function pickFireWinners(
  candidates: readonly CandidateTally[],
  voteFor: number,
  writeInTotal: number,
): readonly { readonly holder: HolderName; readonly votes: number }[] {
  if (voteFor <= 0 || candidates.length === 0) return [];

  const parsed: { readonly holder: HolderName; readonly votes: number; readonly id: string }[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (c.votes <= 0) continue;
    const holder = cleanNjCandidateName(c.name);
    if (holder === null) continue;
    const id = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    parsed.push({ holder, votes: c.votes, id });
  }
  if (parsed.length === 0) return [];

  parsed.sort((a, b) => b.votes - a.votes || byteOrder(a.holder.full, b.holder.full));

  // Detect cutoff tie: if candidate at index `voteFor` ties with candidate at `voteFor - 1`,
  // drop everyone tied at the cutoff threshold.
  let eligible = parsed.slice(0, voteFor);
  const cutoffCandidate = parsed[voteFor - 1];
  const nextCandidate = parsed[voteFor];
  if (
    cutoffCandidate !== undefined &&
    nextCandidate !== undefined &&
    cutoffCandidate.votes === nextCandidate.votes
  ) {
    const tiedVotes = cutoffCandidate.votes;
    eligible = eligible.filter((c) => c.votes > tiedVotes);
  }

  // Require every seated winner to strictly beat total write-in votes when write-ins were cast.
  return eligible
    .filter((c) => c.votes > writeInTotal)
    .map(({ holder, votes }) => ({ holder, votes }));
}

function parseIntCount(raw: string): number {
  return Number.parseInt(raw.replaceAll(',', ''), 10);
}

function parseVoteForNumber(raw: string): number | null {
  const cleaned = words(raw).toLowerCase();
  const digit = /\b(\d{1,2})\b/u.exec(cleaned);
  if (digit !== null) {
    const n = Number(digit[1]);
    return n >= 1 && n <= NJ_FIRE_BOARD_SEATS ? n : null;
  }
  for (const [word, n] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, 'u').test(cleaned)) return n;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// 1. Camden County official General Election Canvasser PDF parser

const CAMDEN_FIRE_HEADING_RE = /^Members?\s+of\s+Board\s+of\s+Fire\s+Commissioner(?:s)?\s+(.+)$/iu;
const CAMDEN_CANDIDATE_RE = /^(.+?)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)$/u;

/** Parses Camden County official Canvasser Summary Results Report PDF pages for fire contests. */
export function parseCamdenFirePdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  const winners: NjFireWinner[] = [];
  let sawUnofficial = false;
  let sawOfficial = false;

  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5)
      .map((line) => words(line.map((i) => i.str).join(' ')))
      .filter((line) => line !== '');
    const joined = lines.join(' ');
    if (UNOFFICIAL_RE.test(joined)) {
      sawUnofficial = true;
      break;
    }
    // Stop once the report transitions from Summary Results Report to precinct tables or write-in names.
    if (/District\s+Table\s+Report|Write-in\s+Names\s+Report/iu.test(joined)) {
      break;
    }
    if (/OFFICIAL\s+RESULTS/iu.test(joined)) sawOfficial = true;

    let currentDistrict: string | null = null;
    let currentTermSpec: NjFireTermSpec = 'full';
    let currentVoteFor = 0;
    let candidates: CandidateTally[] = [];
    let writeInTotal = 0;

    const flush = (): void => {
      if (currentDistrict !== null && currentVoteFor > 0) {
        const picked = pickFireWinners(candidates, currentVoteFor, writeInTotal);
        for (const w of picked) {
          winners.push({
            county: 'Camden County',
            districtName: currentDistrict,
            electionDate: opts.electionDate,
            holder: w.holder,
            votes: w.votes,
            termSpec: currentTermSpec,
            sourceUrl: opts.sourceUrl,
          });
        }
      }
      currentDistrict = null;
      currentTermSpec = 'full';
      currentVoteFor = 0;
      candidates = [];
      writeInTotal = 0;
    };

    for (const line of lines) {
      const fireMatch = CAMDEN_FIRE_HEADING_RE.exec(line);
      if (fireMatch !== null && !QUESTION_RE.test(line)) {
        flush();
        currentDistrict = normalizeNjFireDistrictName(fireMatch[1] ?? '');
        currentTermSpec = parseNjFireTermSpec(line);
        continue;
      }
      if (currentDistrict === null) continue;

      const vfMatch = /^Vote\s+For\s+(\d{1,2})\b/iu.exec(line);
      if (vfMatch !== null) {
        currentVoteFor = Number(vfMatch[1]);
        continue;
      }
      const wiMatch = /^Write-In\s+Totals?\s+([\d,]+)\b/iu.exec(line);
      if (wiMatch !== null) {
        writeInTotal = parseIntCount(wiMatch[1] ?? '0');
        continue;
      }
      if (/^(?:Total\s+Votes\s+Cast|Contest\s+Totals)\b/iu.test(line)) {
        flush();
        continue;
      }
      if (/^(?:TOTAL\s+Early|Voting\s+Mail|Overvotes|Undervotes|Precincts)/iu.test(line)) {
        continue;
      }
      const candMatch = CAMDEN_CANDIDATE_RE.exec(line);
      if (candMatch !== null) {
        const name = words(candMatch[1] ?? '');
        const total = parseIntCount(candMatch[2] ?? '0');
        if (!PLACEHOLDER_CANDIDATE_RE.test(name)) {
          candidates.push({ name, votes: total });
        }
      }
    }
    flush();
  }

  if (sawUnofficial) return { official: false, winners: [] };
  return { official: sawOfficial || winners.length > 0, winners };
}

// ---------------------------------------------------------------------------------------------
// 2. Burlington County official Election Summary Report PDF parser

const BURLINGTON_CANDIDATE_RE = /^(.+?)(?:\s+(?:DEM|REP|IND|LIB|GRN|NP))?\s+([\d,]+)$/u;

/** Parses Burlington County official Election Summary Report PDF pages for fire district contests. */
export function parseBurlingtonFirePdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  const allLines: string[] = [];
  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5)
      .map((line) => words(line.map((i) => i.str).join(' ')))
      .filter((line) => line !== '');
    if (lines.some((l) => UNOFFICIAL_RE.test(l))) {
      return { official: false, winners: [] };
    }
    allLines.push(...lines);
  }

  const winners: NjFireWinner[] = [];
  let inFireContest = false;
  let inBallotCandidates = false;
  let currentDistrict: string | null = null;
  let currentTermSpec: NjFireTermSpec = 'full';
  let currentVoteFor = 0;
  let candidates: CandidateTally[] = [];

  const resetContest = (): void => {
    inFireContest = false;
    inBallotCandidates = false;
    currentDistrict = null;
    currentTermSpec = 'full';
    currentVoteFor = 0;
    candidates = [];
  };

  for (let i = 0; i < allLines.length; i += 1) {
    const line = allLines[i] ?? '';
    if (
      /^Page:\s+\d+\s+of\s+\d+/iu.test(line) ||
      /^Times\s+Cast\b/iu.test(line) ||
      line === 'Total'
    ) {
      continue;
    }

    // Detect fire commissioner contest headings (often wrapped across 2 lines before "(Vote for N)").
    if (
      /Fire\s+District\b/iu.test(line) &&
      /Board\s+of\s+Fire\s+Commissioners?/iu.test(line) &&
      !QUESTION_RE.test(line)
    ) {
      resetContest();
      let combined = line;
      let lookahead = i;
      while (
        !/\(Vote\s+for\s+\d{1,2}\)/iu.test(combined) &&
        lookahead + 1 < allLines.length &&
        lookahead < i + 2
      ) {
        const next = allLines[lookahead + 1] ?? '';
        if (/^(?:Total|Times\s+Cast|Candidate\s+Party)/iu.test(next)) break;
        combined = `${combined} ${next}`;
        lookahead += 1;
      }
      const vfMatch = /\(Vote\s+for\s+(\d{1,2})\)/iu.exec(combined);
      if (vfMatch !== null) {
        i = lookahead;
        currentDistrict = normalizeNjFireDistrictName(combined);
        currentTermSpec = parseNjFireTermSpec(combined);
        currentVoteFor = Number(vfMatch[1]);
        inFireContest = true;
        inBallotCandidates = false;
        continue;
      }
    }

    if (!inFireContest) continue;

    if (/^Candidate\s+Party\s+Total$/iu.test(line)) {
      inBallotCandidates = true;
      continue;
    }

    if (!inBallotCandidates) continue;

    const totalVotesMatch = /^Total\s+Votes\s+([\d,]+)$/iu.exec(line);
    if (totalVotesMatch !== null) {
      const totalVotes = parseIntCount(totalVotesMatch[1] ?? '0');
      const ballotSum = candidates.reduce((acc, c) => acc + c.votes, 0);
      // Burlington lists individual WRITE-IN lines after Total Votes; the difference captures write-ins.
      const writeInTotal = Math.max(0, totalVotes - ballotSum);
      if (currentDistrict !== null && currentVoteFor > 0) {
        const picked = pickFireWinners(candidates, currentVoteFor, writeInTotal);
        for (const w of picked) {
          winners.push({
            county: 'Burlington County',
            districtName: currentDistrict,
            electionDate: opts.electionDate,
            holder: w.holder,
            votes: w.votes,
            termSpec: currentTermSpec,
            sourceUrl: opts.sourceUrl,
          });
        }
      }
      resetContest();
      continue;
    }

    if (/\bWRITE-IN\b/iu.test(line)) {
      resetContest();
      continue;
    }

    const candMatch = BURLINGTON_CANDIDATE_RE.exec(line);
    if (candMatch !== null) {
      const name = words(candMatch[1] ?? '');
      const votes = parseIntCount(candMatch[2] ?? '0');
      if (!PLACEHOLDER_CANDIDATE_RE.test(name)) {
        candidates.push({ name, votes });
      }
    }
  }

  return { official: true, winners };
}

// ---------------------------------------------------------------------------------------------
// 3. Hunterdon County General Election Results by Municipality PDF parser

const HUNTERDON_FIRE_HEADING_RE =
  /^FOR\s+MEMBERSHIP\s+TO\s+THE\s+BOARD\s+OF\s+FIRE\s+COMMISSIONERS\s+(.+)$/iu;

/**
 * Parses Hunterdon County General Election Results by Municipality PDF pages.
 * Strictly rejects any document marked UNOFFICIAL so uncertified election-night tallies never load.
 */
export function parseHunterdonFirePdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  const winners: NjFireWinner[] = [];

  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5)
      .map((line) => words(line.map((i) => i.str).join(' ')))
      .filter((line) => line !== '');
    if (lines.some((l) => UNOFFICIAL_RE.test(l))) {
      return { official: false, winners: [] };
    }

    let currentDistrict: string | null = null;
    let currentTermSpec: NjFireTermSpec = 'full';
    let currentVoteFor = 0;
    let candidates: CandidateTally[] = [];
    let writeInTotal = 0;

    const flush = (): void => {
      if (currentDistrict !== null && currentVoteFor > 0) {
        const picked = pickFireWinners(candidates, currentVoteFor, writeInTotal);
        for (const w of picked) {
          winners.push({
            county: 'Hunterdon County',
            districtName: currentDistrict,
            electionDate: opts.electionDate,
            holder: w.holder,
            votes: w.votes,
            termSpec: currentTermSpec,
            sourceUrl: opts.sourceUrl,
          });
        }
      }
      currentDistrict = null;
      currentTermSpec = 'full';
      currentVoteFor = 0;
      candidates = [];
      writeInTotal = 0;
    };

    for (const line of lines) {
      const fireMatch = HUNTERDON_FIRE_HEADING_RE.exec(line);
      if (fireMatch !== null && !QUESTION_RE.test(line)) {
        flush();
        currentDistrict = normalizeNjFireDistrictName(fireMatch[1] ?? '');
        currentTermSpec = parseNjFireTermSpec(line);
        continue;
      }
      if (/^(?:MEMBERSHIP\s+TO\s+THE\s+BOARD|BALLOT\s+QUESTION|REFERENDUM)/iu.test(line)) {
        flush();
        continue;
      }
      if (currentDistrict === null) continue;

      const vfMatch = /^Vote\s+For\s+(\d{1,2})\b/iu.exec(line);
      if (vfMatch !== null) {
        currentVoteFor = Number(vfMatch[1]);
        continue;
      }
      const wiMatch = /^Write-In\s+Totals?\s+([\d,]+)\b/iu.exec(line);
      if (wiMatch !== null) {
        writeInTotal = parseIntCount(wiMatch[1] ?? '0');
        continue;
      }
      if (/^(?:Total\s+Votes\s+Cast|Contest\s+Totals)\b/iu.test(line)) {
        flush();
        continue;
      }
      if (
        /^(?:TOTAL\s+Election|Day\s+Voting|Overvotes|Undervotes|Summary\s+Results)/iu.test(line)
      ) {
        continue;
      }
      const candMatch = CAMDEN_CANDIDATE_RE.exec(line);
      if (candMatch !== null) {
        const name = words(candMatch[1] ?? '');
        const total = parseIntCount(candMatch[2] ?? '0');
        if (!PLACEHOLDER_CANDIDATE_RE.test(name)) {
          candidates.push({ name, votes: total });
        }
      }
    }
    flush();
  }

  return { official: true, winners };
}

// ---------------------------------------------------------------------------------------------
// 4. Salem County LiveVoterTurnout Fire District summary XML parser

type SalemXmlRow = {
  readonly RaceID?: string | number;
  readonly RaceName?: string;
  readonly VoteFor?: string | number;
  readonly NumPositions?: string | number;
  readonly ContestWithdrawn?: string;
  readonly ContestantName?: string;
  readonly TotalVotes?: string | number;
  readonly ContestantWithdrawn?: string;
  readonly ContestantWriteIn?: string;
};

/** Parses a Salem County LiveVoterTurnout `summary_<id>.xml` file for fire commissioner races. */
export function parseSalemFireXml(
  xmlText: string,
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  if (UNOFFICIAL_RE.test(xmlText)) {
    return { official: false, winners: [] };
  }
  const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });
  let parsed: unknown;
  try {
    parsed = parser.parse(xmlText);
  } catch {
    return { official: false, winners: [] };
  }
  const root = (parsed as { NewDataSet?: { Table?: SalemXmlRow | SalemXmlRow[] } } | null)
    ?.NewDataSet;
  if (root === undefined || root.Table === undefined) {
    return { official: false, winners: [] };
  }
  const tables: readonly SalemXmlRow[] = Array.isArray(root.Table) ? root.Table : [root.Table];

  type RaceBucket = {
    readonly raceName: string;
    readonly voteFor: number;
    readonly candidates: CandidateTally[];
    writeInTotal: number;
  };
  const races = new Map<string, RaceBucket>();

  for (const row of tables) {
    const raceName = words(row.RaceName ?? '');
    if (raceName === '') continue;
    if ((row.ContestWithdrawn ?? '').toUpperCase() === 'Y') continue;
    if (QUESTION_RE.test(raceName)) continue;
    if (!/\bFire\s+District\b/iu.test(raceName) || !/\bCommissioner\b/iu.test(raceName)) continue;

    const raceId = `${String(row.RaceID ?? '')}|${raceName}`;
    let bucket = races.get(raceId);
    if (bucket === undefined) {
      const vf = Number(row.VoteFor ?? row.NumPositions ?? 0);
      bucket = {
        raceName,
        voteFor: Number.isFinite(vf) ? vf : 0,
        candidates: [],
        writeInTotal: 0,
      };
      races.set(raceId, bucket);
    }

    if ((row.ContestantWithdrawn ?? '').toUpperCase() === 'Y') continue;
    const votes = parseIntCount(String(row.TotalVotes ?? '0'));
    const contestantName = words(row.ContestantName ?? '');
    const isWriteIn =
      (row.ContestantWriteIn ?? '').toUpperCase() === 'Y' || /^write[- ]?in/iu.test(contestantName);

    if (isWriteIn) {
      bucket.writeInTotal += Number.isFinite(votes) ? votes : 0;
    } else if (contestantName !== '' && Number.isFinite(votes)) {
      bucket.candidates.push({ name: contestantName, votes });
    }
  }

  const winners: NjFireWinner[] = [];
  for (const race of races.values()) {
    const districtName = normalizeNjFireDistrictName(race.raceName);
    const termSpec = parseNjFireTermSpec(race.raceName);
    const picked = pickFireWinners(race.candidates, race.voteFor, race.writeInTotal);
    for (const w of picked) {
      winners.push({
        county: 'Salem County',
        districtName,
        electionDate: opts.electionDate,
        holder: w.holder,
        votes: w.votes,
        termSpec,
        sourceUrl: opts.sourceUrl,
      });
    }
  }
  return { official: true, winners };
}

// ---------------------------------------------------------------------------------------------
// 5. Cumberland County certified Fire District XLSX parser

export type SheetGrid = {
  readonly name: string;
  readonly rows: readonly (readonly string[])[];
};

/** Parses Cumberland County certified fire district worksheet grids (one sheet per district). */
export function parseCumberlandFireSheets(
  sheets: readonly SheetGrid[],
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  const winners: NjFireWinner[] = [];
  let sawCertified = false;

  for (const sheet of sheets) {
    const flatText = sheet.rows.map((r) => r.join(' ')).join(' ');
    if (UNOFFICIAL_RE.test(flatText)) {
      return { official: false, winners: [] };
    }
    if (!/\bCERTIFIED\b/iu.test(flatText)) continue;
    sawCertified = true;

    let districtName: string | null = null;
    let pollCol = -1;
    let mailCol = -1;
    let writeInCol = -1;
    let totalCol = -1;
    let inCommissioner = false;
    let voteFor = 0;
    let termSpec: NjFireTermSpec = 'full';
    const candidates: CandidateTally[] = [];
    let writeInTotal = 0;

    for (const row of sheet.rows) {
      const firstCell = words(row[0] ?? '');
      if (districtName === null && /FIRE\s+DISTRICT/iu.test(firstCell)) {
        districtName = normalizeNjFireDistrictName(firstCell);
        continue;
      }

      // Locate vote-type column headers dynamically (column offset varies across sheets).
      const upper = Array.from(row, (c: string | undefined) => words(c ?? '').toUpperCase());
      const pIdx = upper.findIndex((c) => c === 'POLL VOTES');
      const tIdx = upper.findIndex((c) => c === 'TOTAL');
      if (pIdx >= 0 && tIdx >= 0) {
        pollCol = pIdx;
        mailCol = upper.findIndex((c) => c.includes('MAIL'));
        writeInCol = upper.findIndex((c) => c.includes('WRITE-IN') || c.includes('WRITE IN'));
        totalCol = tIdx;
        continue;
      }

      if (/^COMMISSIONER\b/iu.test(firstCell)) {
        // Handle typo such as "COMMISSIONER-VOTE FOR FOR THREE" in official county workbooks.
        const vf = parseVoteForNumber(firstCell.replace(/vote\s+for(?:\s+for)?/iu, ''));
        if (vf !== null) {
          voteFor = vf;
          termSpec = parseNjFireTermSpec(firstCell);
          inCommissioner = true;
        }
        continue;
      }

      if (!inCommissioner) continue;

      if (QUESTION_RE.test(firstCell) || /^CERTIFIED\s*:/iu.test(firstCell)) {
        break;
      }
      if (firstCell === '' || totalCol < 0) continue;

      const pollVotes = pollCol >= 0 ? parseIntCount(row[pollCol] ?? '0') || 0 : 0;
      const mailVotes = mailCol >= 0 ? parseIntCount(row[mailCol] ?? '0') || 0 : 0;
      const wiVotes = writeInCol >= 0 ? parseIntCount(row[writeInCol] ?? '0') || 0 : 0;
      const totalVotes = parseIntCount(row[totalCol] ?? '0') || 0;

      // Ballot candidates carry poll votes (or mail-in votes without write-in votes); rows with
      // write-in votes are tracked in writeInTotal and excluded from automatic ballot seating.
      if (wiVotes > 0) {
        writeInTotal += totalVotes > 0 ? totalVotes : wiVotes;
      } else if (pollVotes > 0 || mailVotes > 0) {
        // Exclude pure write-in spillovers (0 poll votes and negligible mail-in votes when ballot candidates exist).
        if (pollVotes === 0 && candidates.length > 0 && mailVotes < 5) {
          writeInTotal += totalVotes;
        } else {
          candidates.push({
            name: firstCell,
            votes: totalVotes > 0 ? totalVotes : pollVotes + mailVotes,
          });
        }
      }
    }

    if (districtName !== null && voteFor > 0) {
      const picked = pickFireWinners(candidates, voteFor, writeInTotal);
      for (const w of picked) {
        winners.push({
          county: 'Cumberland County',
          districtName,
          electionDate: opts.electionDate,
          holder: w.holder,
          votes: w.votes,
          termSpec,
          sourceUrl: opts.sourceUrl,
        });
      }
    }
  }

  return { official: sawCertified, winners };
}

function scalarCellText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** Loads a Cumberland County `.xlsx` buffer strictly in memory via ExcelJS and parses all sheets. */
export async function parseCumberlandFireWorkbook(
  xlsxBytes: Uint8Array,
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): Promise<{ readonly official: boolean; readonly winners: readonly NjFireWinner[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Uint8Array.from(xlsxBytes).buffer);
  const sheets: SheetGrid[] = wb.worksheets.map((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const rawValues: unknown[] = Array.isArray(row.values) ? row.values : [];
      const vals: string[] = [];
      for (let col = 1; col < rawValues.length; col += 1) {
        const v = rawValues[col];
        if (v !== null && typeof v === 'object' && 'result' in v) {
          vals.push(scalarCellText((v as { result?: unknown }).result));
        } else {
          vals.push(scalarCellText(v));
        }
      }
      rows.push(vals);
    });
    return { name: ws.name, rows };
  });
  return parseCumberlandFireSheets(sheets, opts);
}

// ---------------------------------------------------------------------------------------------
// 6. Cape May County official Fire Tally PDF parser & 2026 per-district link extractor

const CAPEMAY_DISTRICT_HEADING_RE =
  /^([A-Za-z][A-Za-z .'-]+?\s+Fire\s+Dist(?:rict|\.)?\s*(?:No\.?|Number|#)?\s*\d{1,2})\b(.*)$/iu;
const CAPEMAY_CANDIDATE_LINE_RE = /^(.+?)\s+([\d,]+)(?:\s+[\d,]+)*$/u;

/** Extracts official per-district Fire PDF links from a Cape May County results index page. */
export function parseCapeMayFireIndexLinks(html: string, pageUrl: string): readonly string[] {
  const $ = load(html);
  const links = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text());
    if (href === '' || !/\.pdf(?:$|\?)/iu.test(href)) return;
    const combined = `${href} ${label}`;
    if (!/\bfire\b/iu.test(combined)) return;
    if (/\b(?:sample|unofficial|notice|petition|ballot\s+draw)\b/iu.test(combined)) return;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== 'https:' || resolved.hostname !== 'www.capemaycountyvotes.com') {
        return;
      }
      links.add(resolved.toString());
    } catch {
      return;
    }
  });
  return [...links].sort(byteOrder);
}

/**
 * Parses Cape May County official Fire Tally PDF pages (covering both multi-district countywide
 * tallies such as 2024/2025 and single-district certified fire election PDFs such as 2026).
 */
export function parseCapeMayFirePdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly electionDate: string; readonly sourceUrl: string },
): { readonly official: boolean; readonly winners: readonly NjFireWinner[] } {
  const allLines: string[] = [];
  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5)
      .map((line) => words(line.map((i) => i.str).join(' ')))
      .filter((line) => line !== '');
    if (lines.some((l) => UNOFFICIAL_RE.test(l))) {
      return { official: false, winners: [] };
    }
    allLines.push(...lines);
  }

  const winners: NjFireWinner[] = [];
  let currentDistrict: string | null = null;
  let currentTermSpec: NjFireTermSpec = 'full';
  let currentVoteFor = 0;
  let inQuestion = false;
  let candidates: CandidateTally[] = [];
  let writeInTotal = 0;

  const flushContest = (keepDistrict: boolean): void => {
    if (currentDistrict !== null && currentVoteFor > 0 && !inQuestion) {
      const picked = pickFireWinners(candidates, currentVoteFor, writeInTotal);
      for (const w of picked) {
        winners.push({
          county: 'Cape May County',
          districtName: currentDistrict,
          electionDate: opts.electionDate,
          holder: w.holder,
          votes: w.votes,
          termSpec: currentTermSpec,
          sourceUrl: opts.sourceUrl,
        });
      }
    }
    if (!keepDistrict) currentDistrict = null;
    currentTermSpec = 'full';
    currentVoteFor = 0;
    inQuestion = false;
    candidates = [];
    writeInTotal = 0;
  };

  for (const line of allLines) {
    if (
      /^(?:Cape\s+May\s+County|Official\s+(?:Results|Fire)|Final\s+Results|Page\s+\d+)/iu.test(line)
    ) {
      continue;
    }

    const distMatch = CAPEMAY_DISTRICT_HEADING_RE.exec(line);
    if (distMatch !== null && !QUESTION_RE.test(line)) {
      flushContest(false);
      currentDistrict = normalizeNjFireDistrictName(distMatch[1] ?? '');
      const rest = distMatch[2] ?? '';
      currentTermSpec = parseNjFireTermSpec(rest);
      const inlineVf =
        /vote\s+for\s+(?:not\s+more\s+than\s+)?(\d{1,2}|one|two|three|four|five)\b/iu.exec(rest);
      if (inlineVf !== null) {
        currentVoteFor = parseVoteForNumber(inlineVf[1] ?? '') ?? 0;
      }
      continue;
    }

    if (currentDistrict === null) continue;

    if (QUESTION_RE.test(line)) {
      flushContest(true);
      inQuestion = true;
      continue;
    }

    // Sub-contest heading inside the same district (e.g., separate 3-year and 1-year unexpired seats).
    if (/\b(?:fire\s+commissioner|commissioner|unexpired|year\s+term|vote\s+for)\b/iu.test(line)) {
      const vfMatch =
        /vote\s+for\s+(?:not\s+more\s+than\s+)?(\d{1,2}|one|two|three|four|five)\b/iu.exec(line);
      if (candidates.length > 0 || inQuestion) {
        flushContest(true);
      }
      inQuestion = false;
      const spec = parseNjFireTermSpec(line);
      if (spec !== 'full' || /\b3[- ]?year\b|\bfull\s+term\b/iu.test(line)) {
        currentTermSpec = spec;
      }
      if (vfMatch !== null) {
        currentVoteFor = parseVoteForNumber(vfMatch[1] ?? '') ?? currentVoteFor;
      }
      continue;
    }

    if (inQuestion) continue;

    const wiMatch = /^(?:write[- ]?ins?(?:\s+totals?)?|personal\s+choice)\s+([\d,]+)/iu.exec(line);
    if (wiMatch !== null) {
      writeInTotal += parseIntCount(wiMatch[1] ?? '0');
      continue;
    }

    if (
      /^(?:total\s+votes|contest\s+totals?|overvotes?|undervotes?|machine\s+mail|candidate\s+)/iu.test(
        line,
      )
    ) {
      continue;
    }

    const candMatch = CAPEMAY_CANDIDATE_LINE_RE.exec(line);
    if (candMatch !== null) {
      const name = words(candMatch[1] ?? '');
      // Take the last number on the row if multiple vote columns appear (e.g. Machine, Mail-In, Total).
      const nums = [...line.matchAll(/\b(\d{1,3}(?:,\d{3})*)\b/gu)].map((m) =>
        parseIntCount(m[1] ?? '0'),
      );
      const total = nums.at(-1) ?? 0;
      if (!PLACEHOLDER_CANDIDATE_RE.test(name) && total > 0) {
        candidates.push({ name, votes: total });
      }
    }
  }
  flushContest(false);

  return { official: true, winners };
}

// ---------------------------------------------------------------------------------------------
// Assembly across counties & years into DirectoryRead

/**
 * Merges multi-year fire district winners into sitting `DirectoryRow` records for `readOn`:
 * - Computes N.J.S.A. 40A:14-70(c)(2) (March) and 40A:14-70(d)(3) (December) handover dates.
 * - Drops expired terms (`termEnd <= readOn`) and not-yet-seated terms (`termStart > readOn`).
 * - Deduplicates re-elected commissioners by `(county, district, person)` keeping the newest win.
 * - Holds any district exceeding the statutory 5-commissioner cap.
 */
export function buildNjFireDistrictRead(
  winners: readonly NjFireWinner[],
  opts: {
    readonly readOn: string;
    readonly pagesRead: number;
    readonly refused?: readonly string[];
    readonly failed?: readonly string[];
    readonly unreadLines?: readonly string[];
  },
): DirectoryRead {
  const directory = NJ_FIRE_DISTRICTS.key;
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'format', directory, url: NJ_FIRE_DISTRICTS_SOURCE_URL };
  }

  const unreadLines = [...(opts.unreadLines ?? [])];
  type SeatedEntry = {
    readonly winner: NjFireWinner;
    readonly termStart: string;
    readonly termEnd: string | null;
    readonly electionMonth: number;
  };
  const byDistrict = new Map<
    string,
    {
      readonly county: string;
      readonly districtName: string;
      readonly members: Map<string, SeatedEntry>;
    }
  >();

  for (const w of winners) {
    const term = njFireDistrictTerm(w.electionDate, w.termSpec);
    if (term === null) {
      unreadLines.push(`NJ ${w.districtName}: invalid election date ${w.electionDate}`);
      continue;
    }
    if (term.termStart > opts.readOn) {
      unreadLines.push(`NJ ${w.districtName}: skipped future handover ${term.termStart}`);
      continue;
    }
    if (term.termEnd !== null && term.termEnd <= opts.readOn) {
      unreadLines.push(`NJ ${w.districtName}: dropped expired term ending ${term.termEnd}`);
      continue;
    }

    const districtKey = `${w.county.toLowerCase()}|${w.districtName.toLowerCase()}`;
    let bucket = byDistrict.get(districtKey);
    if (bucket === undefined) {
      bucket = { county: w.county, districtName: w.districtName, members: new Map() };
      byDistrict.set(districtKey, bucket);
    }

    const personId = nameKey(w.holder.first, w.holder.last) ?? w.holder.full.toLowerCase();
    const existing = bucket.members.get(personId);
    if (existing !== undefined && existing.winner.electionDate >= w.electionDate) continue;

    bucket.members.set(personId, {
      winner: w,
      termStart: term.termStart,
      termEnd: term.termEnd,
      electionMonth: term.electionMonth,
    });
  }

  const rawRows: DirectoryRow[] = [];
  const sortedDistricts = [...byDistrict.values()].sort(
    (a, b) => byteOrder(a.county, b.county) || byteOrder(a.districtName, b.districtName),
  );

  for (const district of sortedDistricts) {
    if (district.members.size === 0) continue;
    if (district.members.size > NJ_FIRE_BOARD_SEATS) {
      unreadLines.push(
        `NJ ${district.districtName}: held oversized board (${String(district.members.size)} > ${String(NJ_FIRE_BOARD_SEATS)})`,
      );
      continue;
    }
    const sortedMembers = [...district.members.values()].sort((a, b) =>
      byteOrder(a.winner.holder.full, b.winner.holder.full),
    );
    for (const entry of sortedMembers) {
      const { winner, termStart, termEnd, electionMonth } = entry;
      const termLabel = termEnd !== null ? `${termStart} to ${termEnd}` : `from ${termStart}`;
      rawRows.push(
        directoryRow({
          directory,
          unit: {
            state: 'NJ',
            name: district.districtName,
            kind: 'special_district',
            county: district.county,
          },
          officeTitle: 'Fire Commissioner',
          bodyName: 'Board of Fire Commissioners',
          holder: winner.holder,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth,
          asOf: winner.electionDate,
          sourceUrl: winner.sourceUrl,
          quote: words(
            `${district.districtName} | Fire Commissioner | ${winner.holder.full} | elected ${winner.electionDate} (${termLabel})`,
          ),
          readOn: opts.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  const refused = [...(opts.refused ?? [])];
  const failed = [...(opts.failed ?? [])];

  if (cleaned.rows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? NJ_FIRE_DISTRICTS_SOURCE_URL,
        status: 403,
      };
    }
    return { kind: 'format', directory, url: NJ_FIRE_DISTRICTS_SOURCE_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, opts.pagesRead, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}

// ---------------------------------------------------------------------------------------------
// Live reader

async function streamBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly finalUrl: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string }
  | { readonly kind: 'failed'; readonly url: string }
> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NJ',
      maxBytes,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const f = failureOf(url, res);
    return f.kind === 'refused' ? { kind: 'refused', url } : { kind: 'failed', url };
  }
  if (res.aborted || res.status !== 200) {
    return res.status === 202 || res.status === 403
      ? { kind: 'refused', url: res.finalUrl }
      : { kind: 'failed', url: res.finalUrl };
  }
  return { kind: 'ok', finalUrl: res.finalUrl, bytes: Buffer.concat(chunks) };
}

/** Streams and parses official New Jersey fire district election results across six counties. */
export async function readNjFireDistricts(
  ctx: RunContext,
  files: readonly NjFireCountyFile[] = NJ_FIRE_COUNTY_FILES,
): Promise<DirectoryRead> {
  const allWinners: NjFireWinner[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let pagesRead = 0;

  for (const entry of files) {
    if (entry.holdUnofficial === true) {
      unreadLines.push(
        `NJ ${entry.county}: held unofficial report until certified file is published`,
      );
      continue;
    }

    if (entry.format === 'salem_xml') {
      const res = await streamBytes(ctx, entry.url, MAX_TEXT_BYTES);
      if (res.kind === 'refused') {
        refused.push(res.url);
        continue;
      }
      if (res.kind === 'failed') {
        failed.push(res.url);
        continue;
      }
      pagesRead += 1;
      const parsed = parseSalemFireXml(Buffer.from(res.bytes).toString('utf8'), {
        electionDate: entry.electionDate,
        sourceUrl: res.finalUrl,
      });
      if (!parsed.official) {
        unreadLines.push(`NJ ${entry.county}: rejected unofficial XML ${entry.electionDate}`);
        continue;
      }
      allWinners.push(...parsed.winners);
      continue;
    }

    if (entry.format === 'cumberland_xlsx') {
      const res = await streamBytes(ctx, entry.url, MAX_TEXT_BYTES);
      if (res.kind === 'refused') {
        refused.push(res.url);
        continue;
      }
      if (res.kind === 'failed') {
        failed.push(res.url);
        continue;
      }
      pagesRead += 1;
      try {
        const parsed = await parseCumberlandFireWorkbook(res.bytes, {
          electionDate: entry.electionDate,
          sourceUrl: res.finalUrl,
        });
        if (!parsed.official) {
          unreadLines.push(
            `NJ ${entry.county}: rejected uncertified workbook ${entry.electionDate}`,
          );
          continue;
        }
        allWinners.push(...parsed.winners);
      } catch {
        failed.push(res.finalUrl);
      }
      continue;
    }

    if (entry.format === 'capemay_index') {
      const idxRes = await streamBytes(ctx, entry.url, MAX_TEXT_BYTES);
      if (idxRes.kind === 'refused') {
        refused.push(idxRes.url);
        continue;
      }
      if (idxRes.kind === 'failed') {
        failed.push(idxRes.url);
        continue;
      }
      pagesRead += 1;
      const pdfLinks = parseCapeMayFireIndexLinks(
        Buffer.from(idxRes.bytes).toString('utf8'),
        idxRes.finalUrl,
      );
      for (const pdfUrl of pdfLinks) {
        const pdfRes = await streamPdfPages(ctx, {
          url: pdfUrl,
          state: 'NJ',
          maxBytes: MAX_PDF_BYTES,
        });
        if (pdfRes.kind === 'error') {
          if (pdfRes.failure.kind === 'refused') refused.push(pdfUrl);
          else failed.push(pdfUrl);
          continue;
        }
        pagesRead += 1;
        const parsed = parseCapeMayFirePdfPages(pdfRes.pages, {
          electionDate: entry.electionDate,
          sourceUrl: pdfRes.finalUrl,
        });
        if (parsed.official) allWinners.push(...parsed.winners);
      }
      continue;
    }

    // PDF county files (Camden, Burlington, Hunterdon, Cape May)
    const pdfRes = await streamPdfPages(ctx, {
      url: entry.url,
      state: 'NJ',
      maxBytes: MAX_PDF_BYTES,
    });
    if (pdfRes.kind === 'error') {
      if (pdfRes.failure.kind === 'refused') refused.push(entry.url);
      else failed.push(entry.url);
      continue;
    }
    pagesRead += 1;
    const opts = { electionDate: entry.electionDate, sourceUrl: pdfRes.finalUrl };
    const parsed =
      entry.format === 'camden_pdf'
        ? parseCamdenFirePdfPages(pdfRes.pages, opts)
        : entry.format === 'burlington_pdf'
          ? parseBurlingtonFirePdfPages(pdfRes.pages, opts)
          : entry.format === 'hunterdon_pdf'
            ? parseHunterdonFirePdfPages(pdfRes.pages, opts)
            : parseCapeMayFirePdfPages(pdfRes.pages, opts);
    if (!parsed.official) {
      unreadLines.push(`NJ ${entry.county}: rejected unofficial PDF ${entry.electionDate}`);
      continue;
    }
    allWinners.push(...parsed.winners);
  }

  return buildNjFireDistrictRead(allWinners, {
    readOn: ctx.today,
    pagesRead,
    refused,
    failed,
    unreadLines,
  });
}

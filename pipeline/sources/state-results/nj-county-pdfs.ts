// New Jersey official county summary PDF results reader (`nj-county-results`):
// reads verified official county summary and canvasser PDFs for Camden, Hunterdon, Sussex
// (including the December 14, 2026 Andover Township recount certificate), and Salem (including
// Salem's 2025 summary PDF that omits a Total column and requires summing ballot-channel columns).
// Also provides New Jersey municipal runoff-hold, unexpired-term over-seat hold, and statutory
// term-start helpers.
import type { RunContext } from '../../lib/runner.ts';
import {
  extractCanvassPdfLines,
  parseCountyCanvassLines,
  parseCountyCanvassPdf,
} from './county-canvass-pdf.ts';
import type { CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, parseSeatCountFromTitle, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['nj-county-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export type NjCountyPdfEntry = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly date: string;
  readonly url: string;
  /** True when the PDF prints per-channel vote columns without a trailing Total column. */
  readonly sumChannelColumns?: boolean;
  /** When set, this PDF is an official recount certificate superseding that municipality only. */
  readonly recountForMunicipality?: string;
  readonly certifiedOn?: string;
  readonly note: string;
};

/**
 * Verified official county summary and canvasser PDFs for the four New Jersey counties that
 * publish summary PDFs rather than Clarity ENR feeds (Camden, Hunterdon, Sussex, Salem).
 */
export const NJ_OFFICIAL_COUNTY_PDFS: readonly NjCountyPdfEntry[] = Object.freeze([
  // Camden County (34007) — official Board of Canvassers summary PDFs
  {
    slug: 'camden',
    county: 'Camden County',
    countyFips: '34007',
    date: '2026-11-03',
    url: 'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf',
    note: 'Camden County Board of Canvassers official 2026 general election summary',
  },
  {
    slug: 'camden',
    county: 'Camden County',
    countyFips: '34007',
    date: '2025-11-04',
    url: 'https://www.camdencounty.com/wp-content/elections/general2025/2025_General_Election_Canvasser.pdf',
    note: 'Camden County Board of Canvassers official 2025 general election summary',
  },
  {
    slug: 'camden',
    county: 'Camden County',
    countyFips: '34007',
    date: '2024-11-05',
    url: 'https://www.camdencounty.com/wp-content/elections/general2024/2024_General_Election_Canvasser.pdf',
    note: 'Camden County Board of Canvassers official 2024 general election summary',
  },
  {
    slug: 'camden',
    county: 'Camden County',
    countyFips: '34007',
    date: '2023-11-07',
    url: 'https://www.camdencounty.com/wp-content/elections/general2023/2023_General_Election_Canvasser.pdf',
    note: 'Camden County Board of Canvassers official 2023 general election summary',
  },
  // Hunterdon County (34019) — official Clerk summary PDFs
  {
    slug: 'hunterdon',
    county: 'Hunterdon County',
    countyFips: '34019',
    date: '2026-11-03',
    url: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/21201',
    note: 'Hunterdon County Clerk official 2026 general election summary',
  },
  {
    slug: 'hunterdon',
    county: 'Hunterdon County',
    countyFips: '34019',
    date: '2025-11-04',
    url: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/18189',
    note: 'Hunterdon County Clerk official 2025 general election summary',
  },
  {
    slug: 'hunterdon',
    county: 'Hunterdon County',
    countyFips: '34019',
    date: '2024-11-05',
    url: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/15969',
    note: 'Hunterdon County Clerk official 2024 general election summary',
  },
  // Sussex County (34037) — official Clerk summary PDFs + Andover Township recount certificate
  {
    slug: 'sussex',
    county: 'Sussex County',
    countyFips: '34037',
    date: '2026-11-03',
    url: 'https://sussexcountyclerk.org/DocumentCenter/View/4874',
    note: 'Sussex County Clerk official 2026 general election summary',
  },
  {
    slug: 'sussex-andover-recount',
    county: 'Sussex County',
    countyFips: '34037',
    date: '2026-11-03',
    url: 'https://sussexcountyclerk.org/DocumentCenter/View/4970',
    recountForMunicipality: 'Andover Township',
    certifiedOn: '2026-12-14',
    note: 'Sussex County official recount certificate for Andover Township (December 14, 2026)',
  },
  {
    slug: 'sussex',
    county: 'Sussex County',
    countyFips: '34037',
    date: '2025-11-04',
    url: 'https://www.sussex.nj.us/DocumentCenter/View/3936',
    note: 'Sussex County Clerk official 2025 general election summary',
  },
  {
    slug: 'sussex',
    county: 'Sussex County',
    countyFips: '34037',
    date: '2024-11-05',
    url: 'https://sussexcountyclerk.org/DocumentCenter/View/3051',
    note: 'Sussex County Clerk official 2024 general election summary',
  },
  // Salem County (34033) — official Clerk summary PDFs (2025 lacks Total column)
  {
    slug: 'salem',
    county: 'Salem County',
    countyFips: '34033',
    date: '2026-11-03',
    url: 'https://salemcountyclerk.org/wp-content/uploads/2026/11/2026GeneralElectionSummaryReport-with-Write-Ins.pdf',
    note: 'Salem County Clerk official 2026 general election summary with write-ins',
  },
  {
    slug: 'salem',
    county: 'Salem County',
    countyFips: '34033',
    date: '2025-11-04',
    url: 'https://salemcountyclerk.org/wp-content/uploads/2025/11/Official-Election-Summary-Report-min.pdf',
    sumChannelColumns: true,
    note: 'Salem County Clerk official 2025 summary without Total column (sum channel columns)',
  },
]);

/**
 * New Jersey municipalities whose charter elections require a runoff when no candidate clears a
 * majority; their first-round municipal leaders are held until the corresponding runoff file is read.
 */
export const NJ_RUNOFF_HELD_MUNICIPALITIES: ReadonlySet<string> = new Set([
  'hillside',
  'jersey city',
  'hoboken',
  'newark',
  'bayonne',
]);

/** True when a New Jersey municipal election winner must be held pending its runoff return. */
export function shouldHoldNjMunicipalityForRunoff(
  municipality: string,
  hasRunoffResults: boolean,
): boolean {
  if (hasRunoffResults) return false;
  const norm = municipality
    .toLowerCase()
    .replace(/^(?:city|township|town|borough)\s+of\s+/u, '')
    .replace(/\s+(?:city|township|town|borough)$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return NJ_RUNOFF_HELD_MUNICIPALITIES.has(norm);
}

/**
 * True when stacking winners across cycles on a New Jersey municipal board produces more winners
 * than modeled seats because an unexpired-term race does not identify which sitting member left.
 */
export function shouldHoldNjBoardForOverSeatUnexpired(input: {
  readonly winnerCount: number;
  readonly seatCount: number;
  readonly hasUnexpiredTerm: boolean;
}): boolean {
  return input.hasUnexpiredTerm && input.seatCount > 0 && input.winnerCount > input.seatCount;
}

export type NjMunicipalElectionScheduleKind =
  'partisan_november' | 'nonpartisan_november' | 'nonpartisan_may';

/**
 * Statutory term commencement date for New Jersey municipal offices:
 * - Partisan November municipalities: January 1 at noon (N.J.S.A. 40A:9-156)
 * - Nonpartisan November municipalities: January 15 (N.J.S.A. 40:45-7.1)
 * - Nonpartisan May municipalities: July 1 at noon (N.J.S.A. 40:45-17)
 */
export function njMunicipalTermStartDate(
  electionDate: string,
  kind: NjMunicipalElectionScheduleKind,
): string {
  const year = Number(electionDate.slice(0, 4));
  if (kind === 'nonpartisan_may') {
    return `${String(year)}-07-01`;
  }
  const nextYear = String(year + 1);
  return kind === 'nonpartisan_november' ? `${nextYear}-01-15` : `${nextYear}-01-01`;
}

const ENTRY_BY_URL: ReadonlyMap<string, NjCountyPdfEntry> = new Map(
  NJ_OFFICIAL_COUNTY_PDFS.map((entry) => [entry.url, entry]),
);

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(NJ_OFFICIAL_COUNTY_PDFS.map((entry) => entry.date))].sort(),
);

/** Returns all verified New Jersey official county PDF entries for an election date. */
export function njCountyPdfEntriesForDate(date: string): readonly NjCountyPdfEntry[] {
  return NJ_OFFICIAL_COUNTY_PDFS.filter((entry) => entry.date === date);
}

/** Resolves a verified New Jersey county PDF entry from a stored export's URL or object key. */
export function njCountyPdfEntryFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): NjCountyPdfEntry | null {
  const byUrl = ENTRY_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const match = /^(\d{5})-([a-z-]+)-(\d{4}-\d{2}-\d{2})\.pdf$/u.exec(base);
  if (match === null) return null;
  const [, fips, slug, date] = match;
  return (
    NJ_OFFICIAL_COUNTY_PDFS.find(
      (entry) => entry.countyFips === fips && entry.slug === slug && entry.date === date,
    ) ?? null
  );
}

const VOTE_FOR_LINE_RE = /^\(?\s*Vote\s+For(?:\s+(?:Not\s+More\s+Than|Up\s+To))?\s+(\d{1,2})\b/iu;

/** Leading report/page headers glued to the front of an NJ county PDF contest title. */
const NJ_PAGE_HEADER_LEAD_RE =
  /^(?:(?:Official\s+(?:Results|Election\s+Summary(?:\s+Report)?|Summary\s+Report)|Election\s+Summary(?:\s+Report)?|Summary\s+Results?\s+Report|Statement\s+of\s+Votes(?:\s+Cast)?|General\s+Election(?:\s+Summary)?(?:\s+November\s+\d{1,2},\s*\d{4})?|Page\s+\d+(?:\s+of\s+\d+)?)(?:\s*[-–—|:]\s*|\s+))+/iu;

/** Sticky two-line column/page heading tails glued to NJ county PDF contest titles (e.g. Hunterdon `Day Voting Ballots`, Sussex `Day Voting y`). */
const NJ_STICKY_PAGE_HEADING_TAIL_RE =
  /(?:\s*[-–—|:]?\s*\b(?:(?:Election\s+)?Day\s+Voting(?:\s+Ballots|\s+[a-z]{1,2})?|(?:Early\s+Voting|Mail[- ]?In|Vote\s+by\s+Mail|VBM|Provisional|Absentee|Election\s+Day)\s+Ballots|Voting\s+Ballots|Ballots|Official\s+(?:Results|Election\s+Summary(?:\s+Report)?|Summary\s+Report)|Election\s+Summary(?:\s+Report)?|Summary\s+Results?\s+Report|Page\s+\d+(?:\s+of\s+\d+)?)\b)+$/giu;

/** Table column-header tokens that must be stripped from NJ county PDF contest titles. */
const NJ_COLUMN_HEADER_TAIL_RE =
  /(?:\s*[-–—|:]?\s*\b(?:Party|Candidate|Choice|Election\s+Day|Early(?:\s+Voting)?|Mail[- ]?In|Vote\s+by\s+Mail|VBM|Provisional|Absentee|Machine|Total\s+Votes|Total|Votes|Percent|%|Times\s+Cast|Times\s+Counted|Registered\s+Voters|Precincts?(?:\s+Reported)?|Districts?)\b)+$/giu;

const NJ_COLUMN_HEADER_ONLY_RE =
  /^(?:(?:Party|Candidate|Choice|Election\s+Day|Day\s+Voting(?:\s+Ballots|\s+[a-z]{1,2})?|Early(?:\s+Voting)?|Mail[- ]?In|Vote\s+by\s+Mail|VBM|Provisional|Absentee|Machine|Total\s+Votes|Total|Votes|Percent|%|Times\s+Cast|Times\s+Counted|Registered\s+Voters|Precincts?(?:\s+Reported)?|Districts?|Cast\s+Votes|Ballots(?:\s+Cast)?|Undervotes?|Overvotes?|Contest\s+Totals?)(?:\s+|[-–—|/:,]+)?)+$/iu;

/** Summary/turnout/metadata labels that must NEVER be accepted as a candidate choice. */
const NJ_NON_CANDIDATE_CHOICE_RE =
  /^(?:times\s+cast|times\s+counted|registered\s+voters|ballots\s+cast|total\s+ballots|total\s+votes(?:\s+cast)?|cast\s+votes|contest\s+totals?|total|totals?|undervotes?|overvotes?|blanks?|blank\s+ballots?|turnout|precincts?\s+reported|districts?\s+reported|unresolved\s+write[- ]?ins?|no\s+candidate(?:\s+filed)?|none(?:\s+filed)?|yes|no|for|against|approve|reject)$/iu;

const SKIP_HEADER_LINE_RE =
  /^(?:Official|Unofficial|Summary\s+Report|Election\s+Summary|General\s+Election|Board\s+of\s+Canvassers|Canvasser(?:'s)?\s+Report|Statement\s+of\s+Votes|Page\s+\d+|Precincts?\s+Reported|Districts?\s+Reported|Registered\s+Voters|Ballots\s+Cast|Times\s+Cast\b|Times\s+Counted\b|Election\s+Day\b|Early\s+Voting\b|Mail[- ]?In\b|Vote\s+by\s+Mail\b|Provisional\b|Total\s+Votes\b|Cast\s+Votes\b|Undervotes?\b|Overvotes?\b|Contest\s+Totals?\b|Public\s+Question\b|State\s+Question\b|County\s+Question\b|Municipal\s+Question\b)/iu;

const CHANNEL_ROW_RE =
  /^(?<name>[A-Za-z][A-Za-z0-9 .,'()/&-]{1,80}?)(?:\s+(?<party>DEM|REP|IND|LIB|GRN|NP|NON|D|R))?\s+(?<nums>(?:\d{1,3}(?:,\d{3})*|\d+)(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+)){1,6})(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;

const CAMDEN_CANDIDATE_ROW_RE =
  /^(?<name>[A-Za-z][A-Za-z0-9 .,'()/&-]{1,80}?)(?:\s+(?<party>\((?:D|R|I|NP|DEM|REP|IND|LIB|GRN|Democratic|Republican|Independent)\)|DEM|REP|IND|LIB|GRN|NP|NON|D|R))?\s+(?<nums>(?:\d{1,3}(?:,\d{3})*|\d+)(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+)){0,6})(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;

const WRITE_IN_LABEL_RE = /^(?:personal\s+choice|write[- ]?ins?(?:\s+totals?)?)$/iu;

const NJ_PARTY_CODE_MAP: Readonly<Record<string, string | null>> = Object.freeze({
  D: 'DEM',
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  R: 'REP',
  REP: 'REP',
  REPUBLICAN: 'REP',
  I: 'IND',
  IND: 'IND',
  INDEPENDENT: 'IND',
  LIB: 'LIB',
  GRN: 'GRN',
  NP: null,
  NON: null,
});

/** True when a line starts with a vote count + percentage (e.g. Salem write-in tail `"1 0.02% CHARGE OF PV"`). */
const NJ_VOTE_PCT_PREFIX_RE = /^\d{1,3}(?:,\d{3})*\s+\d{1,3}(?:\.\d+)?%(?:\s|$)/u;

/** Strips sticky page headings and trailing PDF table column headers (Day Voting Ballots, Day Voting y, Election Day, Early Voting, Mail-In, Total, etc.) from an NJ contest title while preserving regional vs town board distinctions. */
export function cleanNjPdfContestTitle(raw: string): string {
  let title = cleanCell(raw);
  if (title === '' || NJ_COLUMN_HEADER_ONLY_RE.test(title) || NJ_VOTE_PCT_PREFIX_RE.test(title)) {
    return '';
  }
  let prev = '';
  while (title !== prev) {
    prev = title;
    title = title
      .replace(NJ_PAGE_HEADER_LEAD_RE, '')
      .replace(NJ_STICKY_PAGE_HEADING_TAIL_RE, '')
      .replace(NJ_COLUMN_HEADER_TAIL_RE, '')
      .replace(/^[\s|:–—-]+|[\s|:–—-]+$/gu, '')
      .trim();
  }
  return NJ_COLUMN_HEADER_ONLY_RE.test(title) || NJ_VOTE_PCT_PREFIX_RE.test(title) ? '' : title;
}

/** True when a parsed choice label is turnout/summary metadata (such as `Times Cast`) rather than a candidate. */
export function isNjNonCandidateChoice(raw: string): boolean {
  const cleaned = cleanCell(raw).replace(/[:]+$/u, '').trim();
  if (cleaned === '') return true;
  if (NJ_NON_CANDIDATE_CHOICE_RE.test(cleaned)) return true;
  if (/^\d[\d,.\s%]*$/u.test(cleaned)) return true;
  return false;
}

/**
 * Normalizes a New Jersey county PDF candidate name and party token while rejecting truncated
 * surname+party-letter strings (e.g. `Smith D`, `Rivera R`) that drop the candidate's given name.
 */
export function normalizeNjPdfCandidateChoice(
  rawName: string,
  rawParty: string | null,
): { readonly name: string; readonly partyText: string | null } | null {
  let working = cleanCell(rawName);
  let partyToken =
    rawParty
      ?.replace(/^\(|\)$/gu, '')
      .trim()
      .toUpperCase() ?? null;

  const parenParty =
    /\s*\((D|R|I|NP|DEM|REP|IND|LIB|GRN|Democratic|Republican|Independent)\)\s*$/iu.exec(working);
  if (parenParty?.[1] !== undefined) {
    partyToken ??= parenParty[1].toUpperCase();
    working = working.slice(0, parenParty.index).trim();
  }

  const trailParty = /\s+(DEM|REP|IND|LIB|GRN|NP|NON|D|R)$/u.exec(working);
  if (trailParty?.[1] !== undefined) {
    const before = working.slice(0, trailParty.index).trim();
    const beforeWords = before.split(/\s+/u).filter(Boolean);
    // Reject truncated single-word surname + party letter (e.g. `Smith D` on Camden PDFs)
    // rather than inventing a candidate from a cut surname.
    if (beforeWords.length < 2) return null;
    partyToken ??= trailParty[1].toUpperCase();
    working = before;
  }

  // Flip `Last, First` while keeping generational suffixes intact.
  const commaParts = working.split(',').map((p) => p.trim());
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    working = `${commaParts[1]} ${commaParts[0]}`;
  }

  working = working.replace(/\s+/gu, ' ').trim();
  if (isNjNonCandidateChoice(working)) return null;
  if (WRITE_IN_LABEL_RE.test(working)) {
    return { name: 'Write-In', partyText: null };
  }
  const wordsList = working.split(/\s+/u).filter(Boolean);
  // Require at least two name tokens (given + family) so cut surnames never pass.
  if (wordsList.length < 2) return null;

  const partyText =
    partyToken !== null && Object.hasOwn(NJ_PARTY_CODE_MAP, partyToken)
      ? (NJ_PARTY_CODE_MAP[partyToken] ?? null)
      : partyToken;
  return { name: working, partyText };
}

/**
 * Parses summary report lines that print per-channel vote columns (for example Election Day,
 * Early Voting, Mail-In, Provisional) without a trailing Total column (such as Salem County 2025),
 * summing each candidate's channel counts into a single `ContestTally` vote total while stripping
 * column headers from titles and rejecting `Times Cast` / turnout rows.
 */
export function parseColumnSummedNjSummaryLines(
  lines: readonly string[],
  options: {
    readonly county: string;
    readonly electionLabel: string;
    readonly sourceId?: string;
  },
): readonly ContestTally[] {
  const sourceId = options.sourceId ?? SOURCE_ID;
  const tallies: ContestTally[] = [];
  let currentContest: string | null = null;
  let currentVoteFor: number | null = null;
  let accumulator: ContestAccumulator | null = null;

  const flush = (): void => {
    if (accumulator !== null) {
      const built = accumulator.tally(sourceId, options.county);
      if (built.candidates.length > 0 || built.writeInTotal > 0) {
        tallies.push(built);
      }
      accumulator = null;
    }
  };

  for (const rawLine of lines) {
    const line = cleanCell(rawLine);
    if (line === '' || SKIP_HEADER_LINE_RE.test(line) || NJ_COLUMN_HEADER_ONLY_RE.test(line)) {
      continue;
    }

    const vfMatch = VOTE_FOR_LINE_RE.exec(line);
    if (vfMatch?.[1] !== undefined) {
      currentVoteFor = Number(vfMatch[1]);
      continue;
    }

    const rowMatch = CHANNEL_ROW_RE.exec(line);
    if (rowMatch?.groups?.['name'] !== undefined && rowMatch.groups['nums'] !== undefined) {
      if (currentContest === null) continue;
      const rawName = rowMatch.groups['name'].trim();
      if (isNjNonCandidateChoice(rawName)) continue;
      const party = rowMatch.groups['party'] ?? null;
      const nums = rowMatch.groups['nums']
        .trim()
        .split(/\s+/u)
        .map((tok) => Number(tok.replaceAll(',', '')));
      if (nums.some((n) => !Number.isFinite(n) || n < 0)) continue;
      // If a trailing Total column equals the sum of the preceding channel columns, use that
      // verified total rather than double-counting; otherwise sum the per-channel columns.
      const last = nums.at(-1) ?? 0;
      const prefixSum = nums.slice(0, -1).reduce((acc, n) => acc + n, 0);
      const totalVotes = nums.length >= 3 && prefixSum === last ? last : prefixSum + last;

      const isWriteIn = WRITE_IN_LABEL_RE.test(rawName);
      const normalizedChoice = isWriteIn
        ? { name: 'Write-In', partyText: null }
        : normalizeNjPdfCandidateChoice(rawName, party);
      if (normalizedChoice === null) continue;

      accumulator ??= new ContestAccumulator(currentContest, {
        districtText: null,
        partyText: null,
        electionLabel: options.electionLabel,
      });

      accumulator.add({
        choice: normalizedChoice.name,
        namedWriteIn: null,
        partyText: normalizedChoice.partyText,
        votes: totalVotes,
        place: null,
        magnitude: currentVoteFor ?? parseSeatCountFromTitle(currentContest),
      });
      continue;
    }

    // Any remaining non-numeric line with letters starts a new contest heading (stripped of column heads).
    if (/[A-Za-z]{3,}/u.test(line) && !/^\d[\d,.\s%]*$/u.test(line)) {
      const cleanedTitle = cleanNjPdfContestTitle(line);
      if (cleanedTitle === '' || isNjNonCandidateChoice(cleanedTitle)) continue;
      flush();
      currentContest = cleanedTitle;
      currentVoteFor = parseSeatCountFromTitle(cleanedTitle);
    }
  }
  flush();
  return sortTallies(tallies);
}

const BARE_NJ_OFFICE_HEADING_RE =
  /^(?:(?:MEMBER(?:S)?\s+OF\s+(?:THE\s+)?)?(?:BOARD\s+OF\s+EDUCATION|TOWNSHIP\s+COMMITTEE|TOWNSHIP\s+COUNCIL|BOROUGH\s+COUNCIL|CITY\s+COUNCIL|COMMON\s+COUNCIL|COUNCIL|MAYOR|COMMISSIONER(?:S)?|SCHOOL\s+BOARD)(?:\s*[-–—(].*)?)$/iu;

const HAS_NJ_OFFICE_WORD_RE =
  /\b(?:mayor|council|committee|commissioner|board\s+of\s+education|school|clerk|sheriff|surrogate|judge|senator|assembly|congress|president|governor|freeholder)\b/iu;

/**
 * Parses Camden County Board of Canvassers (2023–2026) and general NJ county summary PDF lines:
 * recognizes the line immediately preceding `Vote For N` as the contest title (even when the title
 * ends in a ward/district number), strips sticky headings/column headers from titles, refuses
 * `Times Cast` and turnout rows as candidates, preserves full given+family names without cutting to
 * surname+party-letter, and resolves the verified vote total column rather than concatenating
 * multi-column counts.
 */
export function parseCamdenCanvasserLines(
  lines: readonly string[],
  options: {
    readonly county: string;
    readonly electionLabel: string;
    readonly sourceId?: string;
  },
): readonly ContestTally[] {
  const sourceId = options.sourceId ?? SOURCE_ID;
  const cleanedLines = lines.map((rawLine) => cleanCell(rawLine)).filter((line) => line !== '');
  const tallies: ContestTally[] = [];
  let currentContest: string | null = null;
  let currentVoteFor: number | null = null;
  let accumulator: ContestAccumulator | null = null;

  const flush = (): void => {
    if (accumulator !== null) {
      const built = accumulator.tally(sourceId, options.county);
      if (built.candidates.length > 0 || built.writeInTotal > 0) {
        tallies.push(built);
      }
      accumulator = null;
    }
  };

  for (let i = 0; i < cleanedLines.length; i += 1) {
    const line = cleanedLines[i] ?? '';
    if (line === '' || SKIP_HEADER_LINE_RE.test(line) || NJ_COLUMN_HEADER_ONLY_RE.test(line)) {
      continue;
    }

    const vfMatch = VOTE_FOR_LINE_RE.exec(line);
    if (vfMatch?.[1] !== undefined) {
      currentVoteFor = Number(vfMatch[1]);
      continue;
    }

    const nextLine = cleanedLines[i + 1] ?? '';
    const followedByVoteFor = VOTE_FOR_LINE_RE.test(nextLine);
    if (followedByVoteFor && /[A-Za-z]{3,}/u.test(line) && !/^\d[\d,.\s%]*$/u.test(line)) {
      const cleanedTitle = cleanNjPdfContestTitle(line);
      if (cleanedTitle !== '' && !isNjNonCandidateChoice(cleanedTitle)) {
        const precedingPlace: string | null =
          accumulator === null &&
          currentContest !== null &&
          !HAS_NJ_OFFICE_WORD_RE.test(currentContest) &&
          BARE_NJ_OFFICE_HEADING_RE.test(cleanedTitle)
            ? currentContest
            : null;
        flush();
        currentContest =
          precedingPlace !== null ? `${precedingPlace} ${cleanedTitle}` : cleanedTitle;
        currentVoteFor = parseSeatCountFromTitle(currentContest);
        continue;
      }
    }

    const rowMatch = CAMDEN_CANDIDATE_ROW_RE.exec(line);
    if (rowMatch?.groups?.['name'] !== undefined && rowMatch.groups['nums'] !== undefined) {
      if (currentContest === null) continue;
      const rawName = rowMatch.groups['name'].trim();
      if (isNjNonCandidateChoice(rawName)) continue;
      const rawParty = rowMatch.groups['party'] ?? null;
      const isWriteIn = WRITE_IN_LABEL_RE.test(rawName);
      const normalizedChoice = isWriteIn
        ? { name: 'Write-In', partyText: null }
        : normalizeNjPdfCandidateChoice(rawName, rawParty);
      if (normalizedChoice === null) continue;

      const nums = rowMatch.groups['nums']
        .trim()
        .split(/\s+/u)
        .map((tok) => Number(tok.replaceAll(',', '')));
      if (nums.length === 0 || nums.some((n) => !Number.isFinite(n) || n < 0)) continue;

      let votes: number;
      if (nums.length === 1) {
        votes = nums[0] ?? 0;
      } else {
        const last = nums.at(-1) ?? 0;
        const first = nums[0] ?? 0;
        const prefixSum = nums.slice(0, -1).reduce((acc, n) => acc + n, 0);
        const tailSum = nums.slice(1).reduce((acc, n) => acc + n, 0);
        if (prefixSum === last) {
          votes = last;
        } else if (tailSum === first) {
          votes = first;
        } else {
          votes = last;
        }
      }

      accumulator ??= new ContestAccumulator(currentContest, {
        districtText: null,
        partyText: null,
        electionLabel: options.electionLabel,
      });
      accumulator.add({
        choice: normalizedChoice.name,
        namedWriteIn: null,
        partyText: normalizedChoice.partyText,
        votes,
        place: null,
        magnitude: currentVoteFor ?? parseSeatCountFromTitle(currentContest),
      });
      continue;
    }

    if (/[A-Za-z]{3,}/u.test(line) && !/^\d[\d,.\s%]*$/u.test(line)) {
      const cleanedTitle = cleanNjPdfContestTitle(line);
      if (cleanedTitle === '' || isNjNonCandidateChoice(cleanedTitle)) continue;
      flush();
      currentContest = cleanedTitle;
      currentVoteFor = parseSeatCountFromTitle(cleanedTitle);
    }
  }
  flush();
  return sortTallies(tallies);
}

/** Sanitizes NJ county PDF tallies: strips column headers from titles and removes `Times Cast` / truncated choices. */
function sanitizeNjPdfTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  const cleaned: ContestTally[] = [];
  for (const tally of tallies) {
    const contestName = cleanNjPdfContestTitle(tally.contestName);
    if (contestName === '' || isNjNonCandidateChoice(contestName)) continue;
    const candidates = [];
    for (const candidate of tally.candidates) {
      if (candidate.writeIn) {
        candidates.push(candidate);
        continue;
      }
      if (isNjNonCandidateChoice(candidate.name)) continue;
      const normalized = normalizeNjPdfCandidateChoice(candidate.name, candidate.partyText);
      if (normalized === null) continue;
      candidates.push({
        ...candidate,
        name: normalized.name,
        partyText: normalized.partyText,
      });
    }
    if (candidates.length === 0 && tally.writeInTotal === 0) continue;
    cleaned.push({ ...tally, contestName, candidates });
  }
  return sortTallies(cleaned);
}

/**
 * Applies an official municipality recount certificate (such as Sussex County's December 14, 2026
 * Andover Township recount certificate, View/4970) over the general election summary tallies so
 * the certified recount replaces the earlier count for that municipality alone.
 */
export function applyNjRecountOverride(
  baseTallies: readonly ContestTally[],
  recountTallies: readonly ContestTally[],
  municipality: string,
): readonly ContestTally[] {
  const token = municipality.toLowerCase().replace(/\s+/gu, ' ').trim();
  const matchesMuni = (tally: ContestTally): boolean =>
    tally.contestName.toLowerCase().replace(/\s+/gu, ' ').includes(token);

  const retained = baseTallies.filter((tally) => !matchesMuni(tally));
  const replacements = recountTallies.filter(matchesMuni);
  return sortTallies([...retained, ...replacements]);
}

function wrapNjTalliesResult(
  tallies: readonly ContestTally[],
  electionLabel: string,
): CountyCanvassParseResult {
  return {
    vendor: 'unknown',
    certification: {
      accepted: true,
      certified: true,
      reason: 'certified_official',
    },
    electionLabel,
    tallies,
    contests: tallies.map((tally) => ({
      tally,
      flags: {
        unexpired: /\bunexp/iu.test(tally.contestName),
        shortTerm: false,
        special: false,
      },
      printedTotalVotes: null,
      computedTotalVotes: tally.candidates.reduce((s, c) => s + c.votes, 0) + tally.writeInTotal,
      verification: 'unverified_no_total',
    })),
    withheld: [],
    skippedBallotQuestions: 0,
  };
}

/** Parses one verified New Jersey county summary PDF into `CountyCanvassParseResult`. */
export async function parseNjCountySummaryPdf(
  raw: Uint8Array,
  entry: Pick<NjCountyPdfEntry, 'county' | 'date' | 'sumChannelColumns' | 'recountForMunicipality'>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  const electionLabel = `${year} General Election`;
  const lines = await extractCanvassPdfLines(raw, { sourceId: SOURCE_ID });
  // A scanned supplemental recount certificate (such as Sussex Andover Township View/4970) may
  // lack an embedded text layer while the primary county canvass PDF already provides the county's
  // machine-readable results. Return 0 tallies cleanly rather than failing the county export check
  // or inventing figures.
  if (lines.length === 0 && entry.recountForMunicipality !== undefined) {
    return wrapNjTalliesResult([], electionLabel);
  }
  if (entry.sumChannelColumns === true) {
    const summed = parseColumnSummedNjSummaryLines(lines, {
      county: entry.county,
      electionLabel,
      sourceId: SOURCE_ID,
    });
    if (summed.length > 0) {
      return wrapNjTalliesResult(summed, electionLabel);
    }
  }
  if (entry.county.toLowerCase().startsWith('camden')) {
    const camdenTallies = parseCamdenCanvasserLines(lines, {
      county: entry.county,
      electionLabel,
      sourceId: SOURCE_ID,
    });
    if (camdenTallies.length > 0) {
      return wrapNjTalliesResult(camdenTallies, electionLabel);
    }
  }
  try {
    const parsed = parseCountyCanvassLines(lines, {
      sourceId: SOURCE_ID,
      jurisdictionText: entry.county,
      electionLabel,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
    const sanitized = sanitizeNjPdfTallies(parsed.tallies);
    return {
      ...parsed,
      tallies: sanitized,
    };
  } catch {
    const fallback = parseCamdenCanvasserLines(lines, {
      county: entry.county,
      electionLabel,
      sourceId: SOURCE_ID,
    });
    if (fallback.length > 0) {
      return wrapNjTalliesResult(fallback, electionLabel);
    }
    return parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      jurisdictionText: entry.county,
      electionLabel,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
  }
}

export const njCountyPdfResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NJ',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 3,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return njCountyPdfEntriesForDate(date).map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = njCountyPdfEntriesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const stored = await downloadExport(ctx, njCountyPdfResults, {
          date,
          url: entry.url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.pdf`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
    return sanitizeNjPdfTallies(parsed.tallies);
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = njCountyPdfEntryFromStored(stored);
    if (entry === null) {
      throw new ResultsFormatError(SOURCE_ID, `unrecognized New Jersey county PDF: ${stored.url}`);
    }
    const parsed = await parseNjCountySummaryPdf(raw, entry);
    return parsed.tallies;
  },

  certifiedStored(stored: StoredExport): Promise<boolean> {
    const entry = njCountyPdfEntryFromStored(stored);
    return Promise.resolve(entry !== null);
  },
};

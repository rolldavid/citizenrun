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

const VOTE_FOR_LINE_RE = /^Vote\s+For\s+(\d{1,2})\b/iu;
const SKIP_HEADER_LINE_RE =
  /^(?:Official|Summary\s+Report|Election\s+Summary|General\s+Election|Page\s+\d+|Precincts\s+Reported|Registered\s+Voters|Ballots\s+Cast|Election\s+Day\b|Early\s+Voting\b|Mail[- ]?In\b|Provisional\b|Total\s+Votes\b|Cast\s+Votes\b|Undervotes\b|Overvotes\b|Contest\s+Totals\b|Times\s+Counted\b|Public\s+Question\b|State\s+Question\b)/iu;
const CHANNEL_ROW_RE =
  /^(?<name>[A-Za-z][A-Za-z0-9 .,'()/&-]{1,80}?)(?:\s+(?<party>DEM|REP|IND|LIB|GRN|NP|NON))?\s+(?<nums>(?:\d{1,3}(?:,\d{3})*|\d+)(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+)){1,5})$/u;
const WRITE_IN_LABEL_RE = /^write[- ]?in(?:\s+totals?)?$/iu;

/**
 * Parses summary report lines that print per-channel vote columns (for example Election Day,
 * Early Voting, Mail-In, Provisional) without a trailing Total column (such as Salem County 2025),
 * summing each candidate's channel counts into a single `ContestTally` vote total.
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
    if (line === '' || SKIP_HEADER_LINE_RE.test(line)) continue;

    const vfMatch = VOTE_FOR_LINE_RE.exec(line);
    if (vfMatch?.[1] !== undefined) {
      currentVoteFor = Number(vfMatch[1]);
      continue;
    }

    const rowMatch = CHANNEL_ROW_RE.exec(line);
    if (rowMatch?.groups?.['name'] !== undefined && rowMatch.groups['nums'] !== undefined) {
      if (currentContest === null) continue;
      const rawName = rowMatch.groups['name'].trim();
      const party = rowMatch.groups['party'] ?? null;
      const nums = rowMatch.groups['nums']
        .trim()
        .split(/\s+/u)
        .map((tok) => Number(tok.replaceAll(',', '')));
      if (nums.some((n) => !Number.isFinite(n) || n < 0)) continue;
      const sum = nums.reduce((acc, n) => acc + n, 0);

      accumulator ??= new ContestAccumulator(currentContest, {
        districtText: null,
        partyText: null,
        electionLabel: options.electionLabel,
      });

      const isWriteIn = WRITE_IN_LABEL_RE.test(rawName);
      accumulator.add({
        choice: isWriteIn ? 'Write-In' : rawName,
        namedWriteIn: null,
        partyText: party,
        votes: sum,
        place: null,
        magnitude: currentVoteFor ?? parseSeatCountFromTitle(currentContest),
      });
      continue;
    }

    // Any remaining non-numeric line with letters starts a new contest heading.
    if (/[A-Za-z]{3,}/u.test(line) && !/^\d[\d,.\s%]*$/u.test(line)) {
      flush();
      currentContest = line;
      currentVoteFor = parseSeatCountFromTitle(line);
    }
  }
  flush();
  return sortTallies(tallies);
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

/** Parses one verified New Jersey county summary PDF into `CountyCanvassParseResult`. */
export async function parseNjCountySummaryPdf(
  raw: Uint8Array,
  entry: Pick<NjCountyPdfEntry, 'county' | 'date' | 'sumChannelColumns'>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  const electionLabel = `${year} General Election`;
  if (entry.sumChannelColumns === true) {
    const lines = await extractCanvassPdfLines(raw, { sourceId: SOURCE_ID });
    const summed = parseColumnSummedNjSummaryLines(lines, {
      county: entry.county,
      electionLabel,
      sourceId: SOURCE_ID,
    });
    if (summed.length > 0) {
      return {
        vendor: 'unknown',
        certification: {
          accepted: true,
          certified: true,
          reason: 'certified_official',
        },
        electionLabel,
        tallies: summed,
        contests: summed.map((tally) => ({
          tally,
          flags: {
            unexpired: /\bunexp/iu.test(tally.contestName),
            shortTerm: false,
            special: false,
          },
          printedTotalVotes: null,
          computedTotalVotes:
            tally.candidates.reduce((s, c) => s + c.votes, 0) + tally.writeInTotal,
          verification: 'unverified_no_total',
        })),
        withheld: [],
        skippedBallotQuestions: 0,
      };
    }
    return parseCountyCanvassLines(lines, {
      sourceId: SOURCE_ID,
      jurisdictionText: entry.county,
      electionLabel,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
  }
  return parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel,
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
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
  parserVersion: 1,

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
    return parsed.tallies;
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

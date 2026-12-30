// Illinois county canvass PDF reader (`il-county-results`):
// reads verified machine-readable official county abstracts for April 2023 and April 2025
// Illinois consolidated elections (St. Clair, Clinton, Wayne, Menard, Fulton, Jasper, and
// Crawford County's April 16, 2025 signed canvass), plus structured parsers and second-proof
// corroboration gates for the five April 1, 2025 election-night county prints (Saline, Clay,
// Lawrence, Massac, and Pope) whose names may only be seated when corroborated by a second
// official record (Comptroller local-officers file, highway list, county assessor page, or
// municipal board page).
//
// Explicit exclusions enforced by guard:
// - Hancock County April 2025 PDF: election-night print differing on 132 of 149 contests (use the
//   official ElectionStats CSV feed via `il-electionstats-results` instead).
// - Ford County: host refuses automated requests.
// - McDonough County: printed 7 days after election day, inside the mail-ballot window.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  extractCanvassPdfLines,
  parseCountyCanvassLines,
  parseCountyCanvassPdf,
  parseCrawfordOneContestPerPageLines,
  parseEl52NumberedCanvassLines,
  parseGemsSummaryLines,
} from './county-canvass-pdf.ts';
import type { CanvassContestFlags, CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-county-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export type IlCountyPdfVendor =
  | 'signed_abstract'
  | 'crawford_sovc'
  | 'dominion'
  | 'electionware'
  | 'hart'
  | 'gems_summary'
  | 'el52_numbered_canvass';

export type IlSecondProofKind =
  | 'il-comptroller-local-officers'
  | 'il-highway-commissioners'
  | 'il-county-assessor'
  | 'village-board-page';

export type IlCountyPdfEntry = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly date: string;
  readonly url: string;
  readonly vendor: IlCountyPdfVendor;
  /** True when the published document is a verified post-canvass official/final abstract. */
  readonly officialAbstract: boolean;
  /** True when election-night winners require a second official proof before seating. */
  readonly requiresSecondProof?: boolean | undefined;
  /** Optional x-coordinate column boundaries for 2-column summary PDFs (e.g. Clay). */
  readonly columns?: readonly number[] | undefined;
  /** Optional 1-based page numbers known to be rotated 180 degrees in a scan (e.g. Saline 9 & 12). */
  readonly rotatedPages?: readonly number[] | undefined;
  /** Official second-proof source kinds accepted to corroborate election-night winners. */
  readonly secondProofSources?: readonly IlSecondProofKind[] | undefined;
  readonly canvassNote: string;
};

/**
 * Verified official county abstracts and signed post-canvass PDFs for Illinois April 2023 and
 * April 2025 consolidated elections eligible for direct loading.
 */
export const IL_OFFICIAL_COUNTY_PDFS: readonly IlCountyPdfEntry[] = Object.freeze([
  {
    slug: 'st-clair',
    county: 'St. Clair County',
    countyFips: '17163',
    date: '2025-04-01',
    url: 'https://www.stclaircountyil.gov/WebDocuments/Departments/CountyClerk/previousResults/2025%20Consolidated%20Election%20Abstract.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (18 and 25 April 2025)',
  },
  {
    slug: 'st-clair',
    county: 'St. Clair County',
    countyFips: '17163',
    date: '2023-04-04',
    url: 'https://www.stclaircountyil.gov/WebDocuments/Departments/CountyClerk/previousResults/2023%20Consolidated%20Election%20Abstract%204-4-23.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (25 April 2023)',
  },
  {
    slug: 'clinton',
    county: 'Clinton County',
    countyFips: '17027',
    date: '2025-04-01',
    url: 'https://clintonco.illinois.gov/wp-content/uploads/Clinton-CONSOLIDATED-ELECTION-04-01-2025-Abstract.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (22 April 2025)',
  },
  {
    slug: 'wayne',
    county: 'Wayne County',
    countyFips: '17191',
    date: '2025-04-01',
    url: 'https://waynecountyil.gov/wp-content/uploads/2025/07/Wayne-CONSOLIDATED-ELECTION-04-01-2025-Updated-with-Crossovers-2.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract with crossovers (16 April 2025)',
  },
  {
    slug: 'crawford',
    county: 'Crawford County',
    countyFips: '17033',
    date: '2025-04-01',
    url: 'https://crawfordcounty.illinois.gov/wp-content/uploads/2025/07/april-1-2025-SOVC-canvass-1.pdf',
    vendor: 'crawford_sovc',
    officialAbstract: true,
    requiresSecondProof: false,
    canvassNote: 'Signed canvass statement of votes cast (16 April 2025, one contest per page)',
  },
  // Bond and Montgomery 2-column Dominion summaries remain withheld pending full layout verification.
  {
    slug: 'menard',
    county: 'Menard County',
    countyFips: '17129',
    date: '2025-04-01',
    url: 'https://menardcountyil.gov/index.php/download_file/view/3036/1',
    vendor: 'electionware',
    officialAbstract: true,
    canvassNote: 'ES&S official summary (April 2025)',
  },
  {
    slug: 'fulton',
    county: 'Fulton County',
    countyFips: '17057',
    date: '2025-04-01',
    url: 'https://fultoncountyilelections.gov/wp-content/uploads/2025/04/2025-Consolidated-OFFICIAL-results.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (15 April 2025)',
  },
  {
    slug: 'fulton',
    county: 'Fulton County',
    countyFips: '17057',
    date: '2023-04-04',
    url: 'https://fultoncountyilelections.gov/wp-content/uploads/2023/04/Cumulative-Results-4-18-2023-11-56-40-AM.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (18 April 2023)',
  },
  {
    slug: 'jasper',
    county: 'Jasper County',
    countyFips: '17079',
    date: '2025-04-01',
    url: 'https://jaspercountyillinois.gov/wp-content/uploads/2025/04/Official-Cumulative-Results-Consolidated-Election-2025.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (22 April 2025)',
  },
]);

const DEFAULT_SECOND_PROOF_SOURCES: readonly IlSecondProofKind[] = Object.freeze([
  'il-comptroller-local-officers',
  'il-highway-commissioners',
  'il-county-assessor',
  'village-board-page',
]);

/**
 * Five April 1, 2025 Illinois election-night county scan prints (Saline, Clay, Lawrence, Massac,
 * Pope). Marked `officialAbstract: false` and `requiresSecondProof: true`: winners parsed from
 * these prints are NEVER seated alone and must be corroborated by a second official record.
 */
export const IL_UNOFFICIAL_ELECTION_NIGHT_PDFS: readonly IlCountyPdfEntry[] = Object.freeze([
  {
    slug: 'saline',
    county: 'Saline County',
    countyFips: '17165',
    date: '2025-04-01',
    url: 'https://dehayf5mhw1h7.cloudfront.net/wp-content/uploads/sites/1515/2025/04/01210211/unofficial-results-04-01-2025-consolidated-general-election-saline-county.pdf',
    vendor: 'gems_summary',
    officialAbstract: false,
    requiresSecondProof: true,
    rotatedPages: [9, 12],
    secondProofSources: DEFAULT_SECOND_PROOF_SOURCES,
    canvassNote: 'Unofficial GEMS Election Summary Report (1 April 2025; rotated pages 9 and 12)',
  },
  {
    slug: 'clay',
    county: 'Clay County',
    countyFips: '17025',
    date: '2025-04-01',
    url: 'https://claycounty.illinois.gov/wp-content/uploads/2026/03/Unofficial-Election-Results-Apr-1-2025.pdf',
    vendor: 'dominion',
    officialAbstract: false,
    requiresSecondProof: true,
    columns: [0, 306],
    secondProofSources: DEFAULT_SECOND_PROOF_SOURCES,
    canvassNote: 'Unofficial Dominion two-column election-night summary (1 April 2025)',
  },
  {
    slug: 'lawrence',
    county: 'Lawrence County',
    countyFips: '17101',
    date: '2025-04-01',
    url: 'https://lawrencecounty.illinois.gov/uploads/media/2025/04/02/c41c2cc2420d575df3fcea58d46464964a58cec2/UNOFFICIALCONSTWFV.pdf',
    vendor: 'el52_numbered_canvass',
    officialAbstract: false,
    requiresSecondProof: true,
    secondProofSources: DEFAULT_SECOND_PROOF_SOURCES,
    canvassNote: 'Unofficial EL52 numbered-key canvass (1 April 2025, one contest per page)',
  },
  {
    slug: 'massac',
    county: 'Massac County',
    countyFips: '17127',
    date: '2025-04-01',
    url: 'https://massaccountyil.gov/wp-content/uploads/2025/04/Black-and-White0176.pdf',
    vendor: 'hart',
    officialAbstract: false,
    requiresSecondProof: true,
    secondProofSources: DEFAULT_SECOND_PROOF_SOURCES,
    canvassNote: 'Unofficial Hart cumulative scan (2 April 2025)',
  },
  {
    slug: 'pope',
    county: 'Pope County',
    countyFips: '17151',
    date: '2025-04-01',
    url: 'https://dehayf5mhw1h7.cloudfront.net/wp-content/uploads/sites/1515/2025/04/02140311/img20250401_20282701.pdf',
    vendor: 'hart',
    officialAbstract: false,
    requiresSecondProof: true,
    secondProofSources: DEFAULT_SECOND_PROOF_SOURCES,
    canvassNote: 'Unofficial Hart cumulative scan (1 April 2025)',
  },
]);

/**
 * Crawford County multi-township assessment district shared by Oblong, Martin, and Licking
 * townships so a single assessor seat is never duplicated across three separate townships.
 */
export const CRAWFORD_OBLONG_SHARED_ASSESSOR_TOWNSHIPS: readonly string[] = Object.freeze([
  'Oblong Township',
  'Martin Township',
  'Licking Township',
]);

/** County hosts explicitly excluded from text-layer PDF ingestion and why. */
export const EXCLUDED_IL_COUNTY_PDF_HOSTS: Readonly<Record<string, string>> = Object.freeze({
  'hancockcounty-il.gov': 'election_night_pdf_use_electionstats_feed',
  'fordcounty.illinois.gov': 'refuses_automated_requests',
  'mcg.mcdonough.il.us': 'printed_inside_mail_ballot_window',
});

const ENTRY_BY_URL: ReadonlyMap<string, IlCountyPdfEntry> = new Map(
  IL_OFFICIAL_COUNTY_PDFS.map((entry) => [entry.url, entry]),
);

const UNOFFICIAL_BY_URL: ReadonlyMap<string, IlCountyPdfEntry> = new Map(
  IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.map((entry) => [entry.url, entry]),
);

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(IL_OFFICIAL_COUNTY_PDFS.map((entry) => entry.date))].sort(),
);

/** Returns all verified Illinois official county abstract PDF entries for an election date. */
export function ilCountyPdfEntriesForDate(date: string): readonly IlCountyPdfEntry[] {
  return IL_OFFICIAL_COUNTY_PDFS.filter((entry) => entry.date === date);
}

/** Validates that a PDF URL belongs to the verified official Illinois registry and is not excluded. */
export function assertAllowedIlCountyPdfUrl(url: string): IlCountyPdfEntry {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, `invalid Illinois county PDF URL: ${url}`);
  }
  const excludedReason = EXCLUDED_IL_COUNTY_PDF_HOSTS[parsed.hostname.toLowerCase()];
  if (excludedReason !== undefined) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `excluded Illinois county PDF host (${excludedReason}): ${parsed.hostname}`,
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new ResultsFormatError(SOURCE_ID, `Illinois county PDF URL must use https: ${url}`);
  }
  const entry = ENTRY_BY_URL.get(url);
  if (entry === undefined) {
    throw new ResultsFormatError(SOURCE_ID, `unregistered Illinois county PDF URL: ${url}`);
  }
  return entry;
}

/** Validates an unofficial April 2025 election-night county scan URL (never accepted for direct load). */
export function assertUnofficialIlScanUrl(url: string): IlCountyPdfEntry {
  const entry = UNOFFICIAL_BY_URL.get(url);
  if (entry === undefined) {
    throw new ResultsFormatError(SOURCE_ID, `unregistered Illinois unofficial scan URL: ${url}`);
  }
  return entry;
}

/** Resolves a verified Illinois county PDF entry from a stored export's URL or FIPS-prefixed key. */
export function ilCountyPdfEntryFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): IlCountyPdfEntry | null {
  const byUrl = ENTRY_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips === undefined) return null;
  return (
    IL_OFFICIAL_COUNTY_PDFS.find(
      (entry) => entry.countyFips === fips && entry.date === stored.date,
    ) ?? null
  );
}

/**
 * Normalizes known county-specific contest title aliases in April 2025 Illinois scans:
 * - Saline County: `ELDORADO TWP` -> `East Eldorado Township`
 * - Crawford County: Oblong / Martin / Licking multi-township shared assessor -> canonical
 *   `Oblong Multi-Township Assessor` label with the 3 constituent townships attached.
 */
export function normalizeIlAprilContestTitle(
  countySlug: string,
  contestTitle: string,
): {
  readonly normalizedTitle: string;
  readonly sharedAssessorTownships: readonly string[] | null;
} {
  let normalized = contestTitle.replace(/\s+/gu, ' ').trim();
  if (countySlug === 'saline') {
    normalized = normalized.replace(
      /\b(?<!East\s)Eldorado\s+(?:Twp\.?|Township)\b/giu,
      'East Eldorado Township',
    );
  }
  if (
    countySlug === 'crawford' &&
    /\b(?:oblong|martin|licking)\b/iu.test(normalized) &&
    /\bassessor\b/iu.test(normalized) &&
    /\b(?:multi[- ]?township|oblong[- /]+martin|oblong.*licking|shared|mtad)\b/iu.test(normalized)
  ) {
    return {
      normalizedTitle: 'Oblong-Martin-Licking Multi-Township Assessor',
      sharedAssessorTownships: CRAWFORD_OBLONG_SHARED_ASSESSOR_TOWNSHIPS,
    };
  }
  return { normalizedTitle: normalized, sharedAssessorTownships: null };
}

/**
 * Statutory term end for Illinois April 1, 2025 consolidated election contests:
 * standard 4-year township, municipal, library, and park terms run to spring 2029 (`2029-05-01`);
 * explicit 2-year / unexpired / short-term contests run to spring 2027 (`2027-05-01`).
 */
export function ilAprilTermEnd(contestTitle: string, flags: CanvassContestFlags): string {
  if (
    flags.shortTerm ||
    flags.unexpired ||
    /\b(?:2[- ]?yr|2[- ]?year|two[- ]?year|unexpired)\b/iu.test(contestTitle)
  ) {
    return '2027-05-01';
  }
  return '2029-05-01';
}

export type IlAprilWinnerCandidate = {
  readonly countySlug: string;
  readonly county: string;
  readonly contestName: string;
  readonly winnerName: string;
  readonly votes: number;
  readonly magnitude: number;
  readonly termEnd: string;
  readonly sharedAssessorTownships: readonly string[] | null;
  readonly unofficial: boolean;
  readonly requiresSecondProof: boolean;
};

export type IlAprilScanParseResult = {
  readonly entry: IlCountyPdfEntry;
  readonly directLoad: boolean;
  readonly requiresSecondProof: boolean;
  readonly parsed: CountyCanvassParseResult;
  readonly vacantContests: readonly string[];
  readonly winners: readonly IlAprilWinnerCandidate[];
};

function buildAprilScanResult(
  entry: IlCountyPdfEntry,
  parsed: CountyCanvassParseResult,
): IlAprilScanParseResult {
  const requiresSecondProof = entry.requiresSecondProof === true || !entry.officialAbstract;
  const directLoad = entry.officialAbstract && !requiresSecondProof;
  const winners: IlAprilWinnerCandidate[] = [];
  for (const record of parsed.contests) {
    const { normalizedTitle, sharedAssessorTownships } = normalizeIlAprilContestTitle(
      entry.slug,
      record.tally.contestName,
    );
    const magnitude =
      record.tally.magnitude !== null && record.tally.magnitude >= 1 ? record.tally.magnitude : 1;
    const ranked = [...record.tally.candidates]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    const termEnd = ilAprilTermEnd(normalizedTitle, record.flags);
    for (const candidate of ranked.slice(0, magnitude)) {
      winners.push({
        countySlug: entry.slug,
        county: entry.county,
        contestName: normalizedTitle,
        winnerName: candidate.name,
        votes: candidate.votes,
        magnitude,
        termEnd,
        sharedAssessorTownships,
        unofficial: !entry.officialAbstract,
        requiresSecondProof,
      });
    }
  }
  const vacantContests = (parsed.vacantContests ?? []).map(
    (title) => normalizeIlAprilContestTitle(entry.slug, title).normalizedTitle,
  );
  return {
    entry,
    directLoad,
    requiresSecondProof,
    parsed,
    vacantContests,
    winners,
  };
}

/**
 * Parses extracted OCR/text lines for any of the six April 2025 Illinois county scan entries
 * using its county-specific layout parser and official-vs-unofficial gate.
 */
export function parseIlAprilCountyScanLines(
  rawLines: readonly string[],
  entry: IlCountyPdfEntry,
): IlAprilScanParseResult {
  const year = entry.date.slice(0, 4);
  const parseOptions = {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Consolidated Election`,
    columns: entry.columns,
    rotatedPages: entry.rotatedPages,
    requireExplicitCertification: false,
    allowUnofficialForSecondProof: !entry.officialAbstract,
    skipBallotQuestions: true,
  } as const;

  let parsed: CountyCanvassParseResult;
  switch (entry.vendor) {
    case 'crawford_sovc':
      parsed = parseCrawfordOneContestPerPageLines(rawLines, parseOptions);
      break;
    case 'el52_numbered_canvass':
      parsed = parseEl52NumberedCanvassLines(rawLines, parseOptions);
      break;
    case 'gems_summary':
      parsed = parseGemsSummaryLines(rawLines, parseOptions);
      break;
    case 'signed_abstract':
    case 'dominion':
    case 'electionware':
    case 'hart':
      parsed = parseCountyCanvassLines(rawLines, parseOptions);
      break;
  }
  return buildAprilScanResult(entry, parsed);
}

/**
 * Extracts text lines (applying any column split and 180-degree rotated-page correction) and
 * parses any of the six April 2025 Illinois county scan PDFs.
 */
export async function parseIlAprilCountyScanPdf(
  raw: Uint8Array,
  entry: IlCountyPdfEntry,
): Promise<IlAprilScanParseResult> {
  const lines = await extractCanvassPdfLines(raw, {
    sourceId: SOURCE_ID,
    columns: entry.columns,
    rotatedPages: entry.rotatedPages,
  });
  return parseIlAprilCountyScanLines(lines, entry);
}

export type IlSecondProofRecord = {
  readonly sourceKind: IlSecondProofKind;
  readonly countySlug: string;
  readonly contestOrOffice: string;
  readonly personName: string;
  readonly sourceUrl: string;
};

export type IlCorroboratedWinner = IlAprilWinnerCandidate & {
  readonly corroboratedBy: IlSecondProofRecord | null;
};

function normalizeProofName(name: string): string | null {
  const parts = name
    .trim()
    .replace(/[.,]/gu, ' ')
    .split(/\s+/u)
    .filter((p) => p !== '');
  if (parts.length < 2) return null;
  const first = parts[0] ?? '';
  const last = parts.at(-1) ?? '';
  return nameKey(first, last);
}

function normalizeContestMatchTokens(text: string): ReadonlySet<string> {
  const stop = new Set(['of', 'the', 'for', 'and', 'county', 'illinois', 'il', 'vote', 'term']);
  return new Set(
    text
      .toLowerCase()
      .replace(/\btwp\.?\b/gu, 'township')
      .replace(/[^a-z0-9]+/gu, ' ')
      .split(/\s+/u)
      .filter((t) => t.length >= 2 && !stop.has(t)),
  );
}

function contestsMatchForProof(scanContest: string, proofOffice: string): boolean {
  const a = normalizeContestMatchTokens(scanContest);
  const b = normalizeContestMatchTokens(proofOffice);
  if (a.size === 0 || b.size === 0) return false;
  let overlap = 0;
  for (const tok of a) {
    if (b.has(tok)) overlap += 1;
  }
  return overlap >= Math.min(2, Math.min(a.size, b.size));
}

/**
 * Enforces the direct-load vs second-proof corroboration gate for April 2025 Illinois county scans:
 * - Official signed canvasses (`directLoad: true`, e.g. Crawford County): winners are admitted
 *   directly into `seated` without requiring a second proof.
 * - Unofficial election-night prints (`requiresSecondProof: true`, e.g. Saline, Clay, Lawrence,
 *   Massac, Pope): winners are admitted into `seated` ONLY when an allowed second official proof
 *   names the same person for the same county and office; all uncorroborated winners remain in
 *   `heldAwaitingSecondProof`.
 */
export function corroborateUnofficialIlWinners(
  scanResult: IlAprilScanParseResult,
  secondProofs: readonly IlSecondProofRecord[],
): {
  readonly seated: readonly IlCorroboratedWinner[];
  readonly heldAwaitingSecondProof: readonly IlAprilWinnerCandidate[];
} {
  if (scanResult.directLoad) {
    return {
      seated: scanResult.winners.map((w) => ({ ...w, corroboratedBy: null })),
      heldAwaitingSecondProof: [],
    };
  }
  const allowedSources = new Set<IlSecondProofKind>(
    scanResult.entry.secondProofSources ?? DEFAULT_SECOND_PROOF_SOURCES,
  );
  const seated: IlCorroboratedWinner[] = [];
  const heldAwaitingSecondProof: IlAprilWinnerCandidate[] = [];

  for (const winner of scanResult.winners) {
    const winnerKey = normalizeProofName(winner.winnerName);
    const match =
      winnerKey === null
        ? undefined
        : secondProofs.find(
            (proof) =>
              allowedSources.has(proof.sourceKind) &&
              proof.countySlug.toLowerCase() === winner.countySlug.toLowerCase() &&
              normalizeProofName(proof.personName) === winnerKey &&
              contestsMatchForProof(winner.contestName, proof.contestOrOffice),
          );
    if (match !== undefined) {
      seated.push({ ...winner, corroboratedBy: match });
    } else {
      heldAwaitingSecondProof.push(winner);
    }
  }
  return { seated, heldAwaitingSecondProof };
}

/** Parses one verified official Illinois county abstract PDF into `CountyCanvassParseResult`. */
export async function parseIlCountyAbstractPdf(
  raw: Uint8Array,
  entry: Pick<IlCountyPdfEntry, 'county' | 'date'> &
    Partial<Pick<IlCountyPdfEntry, 'vendor' | 'columns' | 'rotatedPages'>>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  if (entry.vendor === 'crawford_sovc') {
    const lines = await extractCanvassPdfLines(raw, {
      sourceId: SOURCE_ID,
      columns: entry.columns,
      rotatedPages: entry.rotatedPages,
    });
    return parseCrawfordOneContestPerPageLines(lines, {
      sourceId: SOURCE_ID,
      jurisdictionText: entry.county,
      electionLabel: `${year} Consolidated Election`,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
  }
  return parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Consolidated Election`,
    columns: entry.columns,
    rotatedPages: entry.rotatedPages,
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
}

export const ilCountyPdfResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return ilCountyPdfEntriesForDate(date).map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = ilCountyPdfEntriesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const stored = await downloadExport(ctx, ilCountyPdfResults, {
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

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = assertAllowedIlCountyPdfUrl(stored.url);
    const parsed = await parseIlCountyAbstractPdf(raw, entry);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parseIlCountyAbstractPdf(raw, { county: 'St. Clair County', date });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const entry = assertAllowedIlCountyPdfUrl(stored.url);
      if (!entry.officialAbstract || entry.requiresSecondProof === true) {
        return false;
      }
      const parsed = await parseIlCountyAbstractPdf(raw, entry);
      if (parsed.tallies.length === 0 || !parsed.certification.accepted) {
        return false;
      }
      return parsed.certification.certified || entry.officialAbstract;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = ilCountyPdfResults;

// Universal county canvass PDF parser for ES&S Electionware and Dominion/Hart summary reports.
// Extracts contests, vote-for counts (digits and English words), term/special flags, candidate
// tallies, party codes, write-in totals, and printed total votes cast. Enforces an election-night
// certification guard, a self-verifying arithmetic gate, and cross-county district aggregation.
import { getDocumentProxy } from 'unpdf';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  isPageFurnitureName,
  normalizeWinnerKey,
  repeatedFileWinners,
  suspiciousWinnerReason,
} from './winner-guard.ts';

export const SOURCE_IDS = ['county-canvass-pdf'] as const;

const DEFAULT_SOURCE = 'county-canvass-pdf';

export type CanvassVendor = 'electionware' | 'dominion' | 'hart' | 'unknown';

export type CanvassVerificationStatus =
  | 'verified'
  | 'unverified_no_total'
  | 'withheld_arithmetic_mismatch'
  | 'withheld_no_total'
  | 'withheld_suspicious_winner';

export type CanvassContestFlags = {
  readonly unexpired: boolean;
  readonly shortTerm: boolean;
  readonly special: boolean;
};

export type CanvassCertificationCheck = {
  readonly accepted: boolean;
  readonly certified: boolean;
  readonly reason:
    | 'certified_official'
    | 'unmarked_post_canvass'
    | 'rejected_unofficial'
    | 'rejected_preliminary'
    | 'rejected_election_night'
    | 'rejected_unmarked';
};

export type CanvassContestRecord = {
  readonly tally: ContestTally;
  readonly flags: CanvassContestFlags;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly verification: CanvassVerificationStatus;
};

export type WithheldCanvassContest = {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly partyText: string | null;
  readonly flags: CanvassContestFlags;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly delta: number | null;
  readonly verification:
    'withheld_arithmetic_mismatch' | 'withheld_no_total' | 'withheld_suspicious_winner';
  readonly tally: ContestTally;
};

export type CountyCanvassParseResult = {
  readonly vendor: CanvassVendor;
  readonly certification: CanvassCertificationCheck;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly skippedBallotQuestions: number;
};

export type CanvassParseOptions = {
  readonly sourceId?: string | undefined;
  readonly jurisdictionText?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  /** Optional x-coordinate column boundaries for multi-column PDF statements. */
  readonly columns?: readonly number[] | undefined;
  /** When true, reject PDFs that lack an explicit official/certified banner. Defaults to false. */
  readonly requireExplicitCertification?: boolean | undefined;
  /** When true, withhold contests that do not print a verifiable total votes cast line. Defaults to false. */
  readonly requirePrintedTotal?: boolean | undefined;
  /** When true, skip ballot questions (Yes/No, For/Against, Retain). Defaults to true. */
  readonly skipBallotQuestions?: boolean | undefined;
};

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

/**
 * Extracts reading-order text lines from a county canvass PDF using `unpdf`.
 * Supports optional x-coordinate column splits for multi-column canvass reports.
 */
export async function extractCanvassPdfLines(
  raw: Uint8Array,
  options?: {
    readonly sourceId?: string | undefined;
    readonly columns?: readonly number[] | undefined;
  },
): Promise<readonly string[]> {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(sourceId, 'the export is not a readable PDF');
  }
  const starts =
    options?.columns !== undefined && options.columns.length > 0
      ? [...options.columns].sort((a, b) => a - b)
      : [0];
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      items.push({ x, y, text });
    }
    const buckets: PdfGlyph[][] = starts.map(() => []);
    for (const item of items) {
      let col = 0;
      for (let i = 0; i < starts.length; i += 1) {
        const boundary = starts[i];
        if (boundary !== undefined && item.x >= boundary) {
          col = i;
        }
      }
      buckets[col]?.push(item);
    }
    for (const bucket of buckets) {
      lines.push(...groupColumnLines(bucket));
    }
  }
  return lines;
}

function groupColumnLines(items: readonly PdfGlyph[]): readonly string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((line) => line !== '');
}

// --- Election-Night Guard ------------------------------------------------------------------------

const UNOFFICIAL_BANNER =
  /\b(?:unofficial|semi-?official|incomplete|test\s+deck|sample\s+ballot)\b/iu;
const PRELIMINARY_BANNER = /\b(?:preliminary|draft\s+results?|unverified)\b/iu;
const ELECTION_NIGHT_BANNER = /\belection\s+night\b/iu;
const EXPLICIT_CERTIFIED_BANNER =
  /\b(?:official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?)|certified\s+(?:official|final|canvass|results?|statement|abstract|election)|final\s+official|official\s+final)\b/iu;
const POST_CANVASS_OVERRIDE =
  /\b(?:official\s+canvass|certified\s+(?:official|final|canvass|results?)|official\s+final\s+results?|final\s+certified|official\s+certified)\b/iu;

/**
 * Evaluates whether a canvass PDF's header/text passes the election-night guard.
 * Rejects `UNOFFICIAL`, `PRELIMINARY`, and `ELECTION NIGHT` reports unless explicitly marked
 * certified/official post-canvass (and never accepts any document labeled `UNOFFICIAL` or
 * `PRELIMINARY`).
 */
export function evaluateCanvassCertification(
  text: string,
  options?: { readonly requireExplicitCertification?: boolean | undefined },
): CanvassCertificationCheck {
  const sample = text.slice(0, 6000);
  const hasUnofficial = UNOFFICIAL_BANNER.test(sample);
  const hasPreliminary = PRELIMINARY_BANNER.test(sample);
  const hasElectionNight = ELECTION_NIGHT_BANNER.test(sample);
  const hasExplicitCertified = EXPLICIT_CERTIFIED_BANNER.test(sample);
  const hasPostCanvassOverride = POST_CANVASS_OVERRIDE.test(sample);

  if (hasUnofficial) {
    return { accepted: false, certified: false, reason: 'rejected_unofficial' };
  }
  if (hasPreliminary) {
    return { accepted: false, certified: false, reason: 'rejected_preliminary' };
  }
  if (hasElectionNight && !hasPostCanvassOverride) {
    return { accepted: false, certified: false, reason: 'rejected_election_night' };
  }
  if (hasExplicitCertified || hasPostCanvassOverride) {
    return { accepted: true, certified: true, reason: 'certified_official' };
  }
  if (options?.requireExplicitCertification === true) {
    return { accepted: false, certified: false, reason: 'rejected_unmarked' };
  }
  return { accepted: true, certified: false, reason: 'unmarked_post_canvass' };
}

// --- Vendor Detection ----------------------------------------------------------------------------

/** Identifies whether a canvass PDF text stream matches ES&S Electionware, Dominion, or Hart. */
export function detectCanvassVendor(lines: readonly string[]): CanvassVendor {
  const joined = lines.slice(0, 200).join('\n');
  if (
    /\belectionware\b/iu.test(joined) ||
    (/\bSummary Results Report\b/iu.test(joined) &&
      (/\bContest Totals\b/iu.test(joined) || /\bWrite-In Totals\b/iu.test(joined))) ||
    /\bContest Totals\b/iu.test(joined)
  ) {
    return 'electionware';
  }
  if (
    /\bhart\s+intercivic\b/iu.test(joined) ||
    /\bverity\b/iu.test(joined) ||
    (/\bCast Votes\b/iu.test(joined) && /\bChoice\b/iu.test(joined))
  ) {
    return 'hart';
  }
  if (
    /\bdominion\b/iu.test(joined) ||
    /\bStatement of Votes Cast\b/iu.test(joined) ||
    /\bPrecincts Reported:\s*\d+\s+of\s+\d+/iu.test(joined) ||
    /\bTimes Cast:\s*[\d,]+/iu.test(joined)
  ) {
    return 'dominion';
  }
  if (/\bWrite-In Totals\b/iu.test(joined) || /\bTotal Votes Cast\b/iu.test(joined)) {
    return 'electionware';
  }
  return 'unknown';
}

// --- Vote-For & Contest Metadata -----------------------------------------------------------------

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
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

const VOTE_FOR_REGEX =
  /\b(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|at\s+most))?|elect(?:\s+up\s+to)?|choose(?:\s+up\s+to)?)\s+(?<count>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/iu;

/**
 * Extracts a positive "Vote for N" seat count from a contest title or subheading, supporting both
 * Arabic numerals (`Vote For 3`, `(Vote for 1)`) and English number words (`Vote for Two`).
 */
export function parseVoteFor(text: string): number | null {
  const match = VOTE_FOR_REGEX.exec(text);
  const raw = match?.groups?.['count']?.toLowerCase();
  if (raw === undefined) return null;
  if (/^\d+$/u.test(raw)) {
    const parsed = Number(raw);
    return parsed > 0 ? parsed : null;
  }
  return NUMBER_WORDS[raw] ?? null;
}

/** Strips inline `(Vote for N)` or trailing `Vote For N` clauses from a contest title. */
export function stripVoteForClause(title: string): string {
  return title
    .replace(
      /\s*\(\s*(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|at\s+most))?|elect|choose)\s+(?:\d{1,2}|[a-z]+)\s*\)/giu,
      '',
    )
    .replace(
      /\s*[-–—,:]?\s*\b(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|at\s+most))?)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b.*$/iu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

const UNEXPIRED_RE = /\b(?:unexpired|to\s+fill\s+(?:a\s+)?vacancy|partial\s+term)\b/iu;
const SHORT_TERM_RE = /\b(?:short\s+term|2[- ]?year\s+term|two[- ]?year\s+term)\b/iu;
const SPECIAL_RE = /\b(?:special(?:\s+election)?|recall)\b/iu;

/** Extracts unexpired, short-term, and special-election flags from a contest title. */
export function extractContestFlags(title: string): CanvassContestFlags {
  return {
    unexpired: UNEXPIRED_RE.test(title),
    shortTerm: SHORT_TERM_RE.test(title),
    special: SPECIAL_RE.test(title),
  };
}

// --- Party Code Parsing --------------------------------------------------------------------------

const PARTY_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  REP: 'REP',
  R: 'REP',
  REPUBLICAN: 'REP',
  'REPUBLICAN PARTY': 'REP',
  DEM: 'DEM',
  D: 'DEM',
  DEMOCRAT: 'DEM',
  DEMOCRATIC: 'DEM',
  'DEMOCRATIC PARTY': 'DEM',
  LIB: 'LIB',
  LBT: 'LIB',
  L: 'LIB',
  LIBERTARIAN: 'LIB',
  'LIBERTARIAN PARTY': 'LIB',
  IND: 'IND',
  I: 'IND',
  INDEPENDENT: 'IND',
  UNA: 'IND',
  UNAFFILIATED: 'IND',
  NP: 'NP',
  NON: 'NP',
  NOP: 'NP',
  NONPARTISAN: 'NP',
  'NON-PARTISAN': 'NP',
  'NON PARTISAN': 'NP',
  GRN: 'GRN',
  GREEN: 'GRN',
  'GREEN PARTY': 'GRN',
  CON: 'CON',
  CONSTITUTION: 'CON',
  'CONSTITUTION PARTY': 'CON',
});

/** Normalizes a party token into CitizenRun's canonical short code (`REP`, `DEM`, `LIB`, `IND`, `NP`, etc.). */
export function normalizePartyCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (cleaned === '') return null;
  return PARTY_CANONICAL[cleaned] ?? null;
}

const PREFIX_PARTY_RE = /^(?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA)\s+(?<rest>.+)$/u;
const PAREN_PARTY_RE =
  /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic|Democrat|Libertarian|Independent|Non-?Partisan|Green|Constitution)\)$/iu;
const TRAILING_PARTY_RE =
  /^(?<rest>.+?)\s+(?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic|Libertarian|Independent|Non-?Partisan)$/iu;

function extractCandidateParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const trimmed = rawLabel.replace(/\s+/gu, ' ').trim();
  const prefix = PREFIX_PARTY_RE.exec(trimmed);
  if (prefix?.groups?.['party'] !== undefined && prefix.groups['rest'] !== undefined) {
    const party = normalizePartyCode(prefix.groups['party']);
    if (party !== null) {
      return { name: prefix.groups['rest'].trim(), partyText: party };
    }
  }
  const paren = PAREN_PARTY_RE.exec(trimmed);
  if (paren?.groups?.['party'] !== undefined && paren.groups['rest'] !== undefined) {
    const party = normalizePartyCode(paren.groups['party']);
    if (party !== null) {
      return { name: paren.groups['rest'].trim(), partyText: party };
    }
  }
  const trailing = TRAILING_PARTY_RE.exec(trimmed);
  if (trailing?.groups?.['party'] !== undefined && trailing.groups['rest'] !== undefined) {
    const party = normalizePartyCode(trailing.groups['party']);
    if (party !== null) {
      return { name: trailing.groups['rest'].trim(), partyText: party };
    }
  }
  return { name: trimmed, partyText: null };
}

function extractContestPrimaryParty(title: string): {
  readonly contestName: string;
  readonly partyText: string | null;
} {
  const prefixMatch = /^(?<party>REP|DEM|LIB|GRN|CON)\s+(?<rest>.+)$/u.exec(title);
  if (prefixMatch?.groups?.['party'] !== undefined && prefixMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(prefixMatch.groups['party']);
    if (party !== null) {
      return { contestName: prefixMatch.groups['rest'].trim(), partyText: party };
    }
  }
  const suffixMatch =
    /^(?<rest>.+?)\s*[-–—]\s*(?<party>Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?$/iu.exec(
      title,
    );
  if (suffixMatch?.groups?.['party'] !== undefined && suffixMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(suffixMatch.groups['party']);
    if (party !== null) {
      return { contestName: suffixMatch.groups['rest'].trim(), partyText: party };
    }
  }
  const parenMatch =
    /^(?<rest>.+?)\s*\((?<party>Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?\)$/iu.exec(
      title,
    );
  if (parenMatch?.groups?.['party'] !== undefined && parenMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(parenMatch.groups['party']);
    if (party !== null) {
      return { contestName: parenMatch.groups['rest'].trim(), partyText: party };
    }
  }
  return { contestName: title, partyText: null };
}

// --- Line Parsing Helpers ------------------------------------------------------------------------

const VOTE_INT_TOKEN = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PERCENT_TOKEN = /^\d{1,3}(?:\.\d+)?%$/u;

function parseIntCount(token: string): number {
  return Number(token.replaceAll(',', ''));
}

const REPORT_BOILERPLATE_RE =
  /^(?:Summary\s+Results\s+Report|Election\s+Summary(?:\s+Report)?|Statement\s+of\s+Votes\s+Cast|Official\s+(?:Results|Summary|Canvass|Final|Election\s+Results)|Certified\s+(?:Official|Final|Canvass|Results)|Final\s+Official|Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time|Run\s+Date|Report\s+generated|Printed\s+on|Canvass\s+Date|Registered\s+Voters|Ballots\s+Cast|Voter\s+Turnout|Turnout|Precincts\s+Reporting|Precincts\s+Reported|Precincts\s+Counted|Times\s+Cast|Times\s+Counted|Times\s+Blanked|Number\s+of\s+Precincts|Total\s+Ballots|Total\s+Number\s+of\s+Voters|Electionware|Dominion\s+Voting|Hart\s+InterCivic|Verity\b|Statistics\b|STATISTICS\b)/iu;

const COUNTY_LOCATION_HEADER_RE =
  /^[A-Z][A-Za-z .'-]+\s+(?:County|Parish|Borough),\s+[A-Z][A-Za-z .]+$/u;

const HEADING_TRAILING_NUMBER_RE =
  /\b(?:District|Dist\.?|Subdistrict|Subdist\.?|Sub-?Dist\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Position|Pos\.?|Seat|Zone|Area|Unit|Circuit|Judicial|School\s+District|SD|ESU|NRD|PPD|No\.?|#|Term|Year|Class|Group|Place|Office|Section|Court|Trustee\s+Area|Board\s+Member)\s+\d{1,4}$/iu;

const DATE_LINE_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}$/iu;

const ELECTION_HEADER_LINE_RE =
  /^(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election(?:\s+(?:20\d{2}|Results|Summary|Canvass|Abstract))?(?:\s*[-–—]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})?|(?:Official|Certified)\s+(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated)\s+Election.*)$/iu;

const COLUMN_HEADER_RE =
  /^(?:(?:Candidate|Choice)\s+)?(?:Party\s+)?(?:(?:TOTAL|Total|VOTE\s*%|Vote\s*%|Pct\.?|%|Election\s+Day|Early\s+Voting|Absentee|Mail(?:-In)?|Provisional|In-Person|Advance|Polls)(?:\s+|$))+$/iu;

const TOTAL_VOTES_LABEL_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|Total)$/iu;
const CONTEST_TOTALS_LABEL_RE = /^Contest\s+Totals?$/iu;
const OVERVOTES_LABEL_RE = /^Over\s*votes?:?$/iu;
const UNDERVOTES_LABEL_RE = /^Under\s*votes?:?$/iu;
const WRITEIN_TOTALS_LABEL_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Scattered|Scattering|All\s+Others)$/iu;
const UNRESOLVED_WRITEIN_LABEL_RE =
  /^(?:Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Write-?In\s*\(Unqualified\)|Write-?In\s*\(Miscellaneous\)|Miscellaneous\s*\(Write-?In\))$/iu;
const NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\(Write-?In\)|W\/I\s*[:–—-]?\s*(?<nameC>.+))$/iu;
const SKIP_NON_CANDIDATE_LABEL_RE =
  /^(?:Blank(?:s|\s+Votes|\s+Ballots)?|Blank\/Void|Spoiled|Void(?:s)?|No\s+Candidate|None\s+of\s+These\s+Candidates|Times\s+Cast|Times\s+Counted|Ballots\s+Cast|Registered\s+Voters|Residual\s+Votes|Unassigned)$/iu;
const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'APPROVE',
  'REJECT',
  'REPEAL',
  'IN FAVOR',
  'OPPOSED',
]);
const BALLOT_MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|proposition\s+\d+|referendum|bond\s+issue|tax\s+levy|initiative\s+\d+)\b/iu;

type NumericRow = {
  readonly label: string;
  readonly counts: readonly number[];
  readonly totalVote: number;
};

/**
 * Parses a line ending in one or more vote count / percentage columns.
 * Resolves which integer column is the row total using `totalPos` (derived from the table's column
 * header or percentage placement).
 */
function parseNumericRow(
  line: string,
  totalPos: 'first' | 'last' | 'auto',
  vendor: CanvassVendor,
): NumericRow | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 2) return null;

  // Walk backwards over trailing numeric / percentage tokens to locate where the label ends.
  let idx = tokens.length - 1;
  const trailing: { readonly kind: 'int' | 'pct'; readonly value: number }[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PERCENT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'pct', value: Number(tok.slice(0, -1)) });
      idx -= 1;
      continue;
    }
    if (VOTE_INT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'int', value: parseIntCount(tok) });
      idx -= 1;
      continue;
    }
    break;
  }

  const counts = trailing.filter((t) => t.kind === 'int').map((t) => t.value);
  if (counts.length === 0) return null;

  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || /^\d+$/u.test(label)) return null;

  let totalVote: number;
  if (counts.length === 1) {
    totalVote = counts[0] ?? 0;
  } else if (totalPos === 'first') {
    totalVote = counts[0] ?? 0;
  } else if (totalPos === 'last') {
    totalVote = counts.at(-1) ?? 0;
  } else {
    // Auto-detect based on percentage position or additive column check.
    const firstIsFollowedByPct =
      trailing[0]?.kind === 'int' && trailing[1]?.kind === 'pct' && counts.length >= 2;
    const lastIsFollowedByPct =
      trailing.at(-1)?.kind === 'pct' && trailing.at(-2)?.kind === 'int' && !firstIsFollowedByPct;
    if (firstIsFollowedByPct) {
      totalVote = counts[0] ?? 0;
    } else if (lastIsFollowedByPct) {
      totalVote = counts.at(-1) ?? 0;
    } else {
      const first = counts[0] ?? 0;
      const last = counts.at(-1) ?? 0;
      const sumAfterFirst = counts.slice(1).reduce((a, b) => a + b, 0);
      const sumBeforeLast = counts.slice(0, -1).reduce((a, b) => a + b, 0);
      if (counts.length >= 3 && first === sumAfterFirst && last !== sumBeforeLast) {
        totalVote = first;
      } else if (counts.length >= 3 && last === sumBeforeLast && first !== sumAfterFirst) {
        totalVote = last;
      } else if (vendor === 'dominion' || vendor === 'hart') {
        totalVote = last;
      } else {
        totalVote = first;
      }
    }
  }

  return { label, counts, totalVote };
}

function detectTotalColumnPosition(headerLine: string): 'first' | 'last' | null {
  const lower = headerLine.toLowerCase();
  const totalIdx = lower.indexOf('total');
  if (totalIdx === -1) return null;
  const modeIndices = [
    'election day',
    'early',
    'absentee',
    'mail',
    'provisional',
    'advance',
    'polls',
    'in-person',
  ]
    .map((kw) => lower.indexOf(kw))
    .filter((i) => i !== -1);
  if (modeIndices.length === 0) return null;
  const firstMode = Math.min(...modeIndices);
  const lastMode = Math.max(...modeIndices);
  if (totalIdx < firstMode) return 'first';
  if (totalIdx > lastMode) return 'last';
  return null;
}

function detectElectionLabel(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 20)) {
    const match =
      /\b((?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election(?:\s+20\d{2})?)\b/iu.exec(
        line,
      );
    if (match?.[1] !== undefined) return match[1].trim();
  }
  return null;
}

function isContestMetadataLine(line: string): boolean {
  if (
    /^(?:Precincts\s+(?:Reported|Reporting|Counted)|Times\s+(?:Cast|Counted|Blanked))\s*:/iu.test(
      line,
    )
  ) {
    return true;
  }
  if (/^(?:Number\s+of\s+Precincts|Total\s+Voters|Turnout|Registered\s+Voters)\s*:/iu.test(line)) {
    return true;
  }
  if (/^\d+\s+of\s+\d+\s+precincts/iu.test(line)) {
    return true;
  }
  return false;
}

const PRECINCT_MATRIX_HEADER_RE =
  /^(?:Precinct|Jurisdiction|District)\b.*\b(?:Reg\.?\s*Voters|Registered\s+Voters|Times\s+Counted|Total\s+Voters|Ballots\s+Cast|Turnout|Total)\b/iu;
const CANDIDATE_COLUMN_HEADER_RE = /^(?:Candidate|Choice)\b/iu;

function tallyWinnerNames(tally: ContestTally): readonly string[] {
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  return ranked.slice(0, seats).map((c) => c.name);
}

function contestMergeKey(record: CanvassContestRecord): string {
  return [
    record.tally.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    record.tally.partyText ?? '',
    record.flags.unexpired ? 'u' : '',
    record.flags.shortTerm ? 's' : '',
    record.flags.special ? 'x' : '',
  ].join('\u0000');
}

function mergePrecinctContests(
  sourceId: string,
  jurisdictionText: string | null,
  records: readonly CanvassContestRecord[],
): CanvassContestRecord[] {
  const byKey = new Map<string, CanvassContestRecord[]>();
  const order: string[] = [];
  for (const record of records) {
    const key = contestMergeKey(record);
    let group = byKey.get(key);
    if (group === undefined) {
      group = [];
      byKey.set(key, group);
      order.push(key);
    }
    group.push(record);
  }
  const merged: CanvassContestRecord[] = [];
  for (const key of order) {
    const group = byKey.get(key) ?? [];
    const [first] = group;
    if (first === undefined) continue;
    if (group.length === 1) {
      merged.push(first);
      continue;
    }
    const acc = new ContestAccumulator(first.tally.contestName, {
      districtText: first.tally.districtText,
      partyText: first.tally.partyText,
      electionLabel: first.tally.electionLabel,
    });
    let printedSum = 0;
    let allPrinted = true;
    for (const part of group) {
      for (const candidate of part.tally.candidates) {
        acc.add({
          choice: candidate.name,
          namedWriteIn: candidate.writeIn ? candidate.name : null,
          partyText: candidate.partyText,
          votes: candidate.votes,
          place: jurisdictionText,
          magnitude: part.tally.magnitude,
        });
      }
      acc.writeInTotal += part.tally.writeInTotal;
      if (part.printedTotalVotes === null) allPrinted = false;
      else printedSum += part.printedTotalVotes;
    }
    const tally = acc.tally(sourceId, jurisdictionText);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    merged.push({
      tally,
      flags: first.flags,
      printedTotalVotes: allPrinted ? printedSum : null,
      computedTotalVotes,
      verification:
        allPrinted && computedTotalVotes === printedSum ? 'verified' : 'unverified_no_total',
    });
  }
  return merged;
}
type OpenContest = {
  readonly rawTitle: string;
  magnitude: number | null;
  readonly candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  writeInTotalsLine: number;
  unresolvedWriteIn: number;
  overvotes: number;
  undervotes: number;
  sawOverUnder: boolean;
  printedTotalVotes: number | null;
  contestTotals: number | null;
};

/**
 * Parses extracted lines from an ES&S Electionware or Dominion/Hart county canvass PDF into
 * CitizenRun `ContestTally` records with arithmetic self-verification and election-night guards.
 */
export function parseCountyCanvassLines(
  rawLines: readonly string[],
  options?: CanvassParseOptions,
): CountyCanvassParseResult {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  if (lines.length === 0) {
    throw new ResultsFormatError(sourceId, 'the canvass PDF contains no extractable text');
  }

  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: options?.requireExplicitCertification,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `canvass PDF rejected by election-night guard: ${certification.reason}`,
    );
  }

  const vendor = detectCanvassVendor(lines);
  const electionLabel = options?.electionLabel ?? detectElectionLabel(lines);
  const jurisdictionText = options?.jurisdictionText ?? null;
  const skipQuestions = options?.skipBallotQuestions !== false;

  let totalColPos: 'first' | 'last' | 'auto' =
    vendor === 'electionware'
      ? 'first'
      : vendor === 'dominion' || vendor === 'hart'
        ? 'last'
        : 'auto';

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;
  const hasSovcHeader = /\bStatement\s+of\s+Votes\s+Cast\b/iu.test(lines.slice(0, 60).join('\n'));
  let sawCandidateColumnHeader = false;
  let sawPrecinctMatrixHeader = false;

  let pendingHeading: string[] = [];
  let pendingMagnitude: number | null = null;
  const state: { open: OpenContest | null } = { open: null };

  const ensureOpen = (): OpenContest | null => {
    if (state.open !== null) return state.open;
    if (pendingHeading.length === 0) return null;
    const rawTitle = pendingHeading.join(' ').replace(/\s+/gu, ' ').trim();
    const titleMagnitude = parseVoteFor(rawTitle);
    state.open = {
      rawTitle,
      magnitude: pendingMagnitude ?? titleMagnitude,
      candidates: [],
      writeInTotalsLine: 0,
      unresolvedWriteIn: 0,
      overvotes: 0,
      undervotes: 0,
      sawOverUnder: false,
      printedTotalVotes: null,
      contestTotals: null,
    };
    pendingHeading = [];
    pendingMagnitude = null;
    return state.open;
  };

  const closeContest = (): void => {
    if (state.open === null) return;
    const current = state.open;
    state.open = null;

    if (
      current.candidates.length === 0 &&
      current.writeInTotalsLine === 0 &&
      current.unresolvedWriteIn === 0
    ) {
      return;
    }

    const cleanedTitle = stripVoteForClause(current.rawTitle);
    const { contestName, partyText: contestParty } = extractContestPrimaryParty(cleanedTitle);
    const flags = extractContestFlags(current.rawTitle);

    if (skipQuestions) {
      const ballotNames = current.candidates
        .filter((c) => !c.writeIn)
        .map((c) => c.name.toUpperCase());
      if (
        BALLOT_MEASURE_TITLE_RE.test(contestName) ||
        (ballotNames.length > 0 && ballotNames.every((name) => QUESTION_CHOICES.has(name)))
      ) {
        skippedBallotQuestions += 1;
        return;
      }
    }

    // Resolve printed total votes cast (preferring explicit Total Votes Cast over Contest Totals).
    let printedTotalVotes = current.printedTotalVotes;
    if (printedTotalVotes === null && current.contestTotals !== null) {
      printedTotalVotes = current.sawOverUnder
        ? current.contestTotals - current.overvotes - current.undervotes
        : current.contestTotals;
    }

    // Reconcile named write-in rows against Electionware subtotal `Write-In Totals` lines.
    const ballotCandSum = current.candidates
      .filter((c) => !c.writeIn)
      .reduce((sum, c) => sum + c.votes, 0);
    const namedWriteInSum = current.candidates
      .filter((c) => c.writeIn)
      .reduce((sum, c) => sum + c.votes, 0);

    let writeInTotal: number;
    if (namedWriteInSum > 0 && current.writeInTotalsLine > 0) {
      if (
        printedTotalVotes !== null &&
        ballotCandSum + namedWriteInSum + current.unresolvedWriteIn === printedTotalVotes &&
        namedWriteInSum + current.unresolvedWriteIn === current.writeInTotalsLine
      ) {
        // `Write-In Totals` is the subtotal of named + unassigned write-ins.
        writeInTotal = current.unresolvedWriteIn;
      } else if (
        printedTotalVotes !== null &&
        ballotCandSum + current.writeInTotalsLine === printedTotalVotes &&
        namedWriteInSum <= current.writeInTotalsLine
      ) {
        // `Write-In Totals` includes named write-ins plus unassigned remainder.
        writeInTotal = current.writeInTotalsLine - namedWriteInSum;
      } else if (
        printedTotalVotes === null &&
        current.unresolvedWriteIn > 0 &&
        namedWriteInSum + current.unresolvedWriteIn === current.writeInTotalsLine
      ) {
        writeInTotal = current.unresolvedWriteIn;
      } else {
        writeInTotal = current.writeInTotalsLine + current.unresolvedWriteIn;
      }
    } else if (current.writeInTotalsLine > 0) {
      writeInTotal = current.writeInTotalsLine;
    } else {
      writeInTotal = current.unresolvedWriteIn;
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: contestParty,
      electionLabel,
    });
    for (const candidate of current.candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: jurisdictionText,
        magnitude: current.magnitude,
      });
    }
    acc.writeInTotal += writeInTotal;

    const tally = acc.tally(sourceId, jurisdictionText);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (printedTotalVotes !== null) {
      if (computedTotalVotes === printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          delta: computedTotalVotes - printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
    } else if (options?.requirePrintedTotal === true) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
    } else {
      contests.push({
        tally,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        verification: 'unverified_no_total',
      });
    }
  };

  for (const line of lines) {
    if (
      REPORT_BOILERPLATE_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      (state.open === null && pendingHeading.length === 0 && COUNTY_LOCATION_HEADER_RE.test(line))
    ) {
      continue;
    }
    if (isContestMetadataLine(line)) {
      continue;
    }
    if (PRECINCT_MATRIX_HEADER_RE.test(line)) {
      sawPrecinctMatrixHeader = true;
      continue;
    }
    if (COLUMN_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      const detected = detectTotalColumnPosition(line);
      if (detected !== null) totalColPos = detected;
      continue;
    }

    // Standalone "Vote For N" / "Vote for Two" subheading line.
    const standaloneVoteFor = parseVoteFor(line);
    if (standaloneVoteFor !== null && stripVoteForClause(line) === '') {
      if (state.open !== null && state.open.candidates.length === 0) {
        state.open.magnitude = standaloneVoteFor;
      } else if (state.open !== null && state.open.candidates.length > 0) {
        closeContest();
        pendingMagnitude = standaloneVoteFor;
      } else {
        pendingMagnitude = standaloneVoteFor;
      }
      continue;
    }

    // Colon-prefixed Dominion metadata lines like "Undervotes: 120" / "Overvotes: 5".
    const colonUnder = /^Under\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonUnder?.[1] !== undefined) {
      const target = state.open ?? ensureOpen();
      if (target !== null) {
        target.undervotes += parseIntCount(colonUnder[1]);
        target.sawOverUnder = true;
      }
      continue;
    }
    const colonOver = /^Over\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonOver?.[1] !== undefined) {
      const target = state.open ?? ensureOpen();
      if (target !== null) {
        target.overvotes += parseIntCount(colonOver[1]);
        target.sawOverUnder = true;
      }
      continue;
    }

    // A contest heading ending in a district/ward/seat number (with no percentage and only one
    // trailing number) must never be misread as a candidate vote row.
    const isLikelyNumberedHeading =
      !PERCENT_TOKEN.test(line.split(/\s+/u).at(-1) ?? '') && HEADING_TRAILING_NUMBER_RE.test(line);

    const numeric =
      isLikelyNumberedHeading || (state.open === null && pendingHeading.length === 0)
        ? null
        : parseNumericRow(line, totalColPos, vendor);
    if (numeric !== null) {
      const label = numeric.label;

      if (TOTAL_VOTES_LABEL_RE.test(label)) {
        const target = state.open ?? ensureOpen();
        if (target !== null) {
          target.printedTotalVotes = numeric.totalVote;
          if (vendor !== 'electionware') {
            closeContest();
          }
        }
        continue;
      }

      if (CONTEST_TOTALS_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.contestTotals = numeric.totalVote;
          closeContest();
        }
        continue;
      }

      if (OVERVOTES_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.overvotes += numeric.totalVote;
          state.open.sawOverUnder = true;
        }
        continue;
      }

      if (UNDERVOTES_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.undervotes += numeric.totalVote;
          state.open.sawOverUnder = true;
        }
        continue;
      }

      if (SKIP_NON_CANDIDATE_LABEL_RE.test(label)) {
        continue;
      }

      // If `open` already received its Total Votes Cast line (Electionware without Contest Totals),
      // a new candidate row belongs to a new contest (if pendingHeading exists).
      if (
        state.open !== null &&
        state.open.printedTotalVotes !== null &&
        pendingHeading.length > 0
      ) {
        closeContest();
      }

      const target = ensureOpen();
      if (target === null) {
        continue;
      }

      if (WRITEIN_TOTALS_LABEL_RE.test(label)) {
        target.writeInTotalsLine += numeric.totalVote;
        continue;
      }

      if (UNRESOLVED_WRITEIN_LABEL_RE.test(label)) {
        target.unresolvedWriteIn += numeric.totalVote;
        continue;
      }

      const namedWi = NAMED_WRITEIN_RE.exec(label);
      const namedWiRaw =
        namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'] ?? namedWi?.groups?.['nameC'];
      if (namedWiRaw !== undefined) {
        const { name, partyText } = extractCandidateParty(namedWiRaw);
        if (name !== '') {
          target.candidates.push({
            name,
            partyText,
            votes: numeric.totalVote,
            writeIn: true,
          });
        }
        continue;
      }

      const { name, partyText } = extractCandidateParty(label);
      if (name !== '' && !isPageFurnitureName(name)) {
        target.candidates.push({
          name,
          partyText,
          votes: numeric.totalVote,
          writeIn: false,
        });
      }
      continue;
    }

    // Non-numeric line: closes any already-populated contest and starts/extends a contest heading.
    if (state.open !== null) {
      closeContest();
    }
    const inlineVoteFor = parseVoteFor(line);
    if (inlineVoteFor !== null) {
      pendingMagnitude = inlineVoteFor;
    }
    pendingHeading.push(line);
  }

  closeContest();

  const mergedContests = mergePrecinctContests(sourceId, jurisdictionText, contests);
  const isPrecinctMatrixSovc =
    hasSovcHeader && (!sawCandidateColumnHeader || sawPrecinctMatrixHeader);
  const repeatedWinners = repeatedFileWinners(
    mergedContests.map((record) => ({
      contestKey: record.tally.contestName,
      winners: tallyWinnerNames(record.tally),
    })),
  );
  const acceptedContests: CanvassContestRecord[] = [];
  for (const record of mergedContests) {
    const winners = tallyWinnerNames(record.tally);
    const hasBadWinner =
      isPrecinctMatrixSovc ||
      winners.some(
        (name) =>
          suspiciousWinnerReason(name) !== null || repeatedWinners.has(normalizeWinnerKey(name)),
      );
    if (hasBadWinner) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_suspicious_winner',
        tally: record.tally,
      });
      continue;
    }
    acceptedContests.push(record);
  }

  return {
    vendor,
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
  };
}

/**
 * Extracts text from a county canvass PDF buffer and parses all contests with election-night
 * guarding and arithmetic verification.
 */
export async function parseCountyCanvassPdf(
  raw: Uint8Array,
  options?: CanvassParseOptions,
): Promise<CountyCanvassParseResult> {
  const lines = await extractCanvassPdfLines(raw, {
    sourceId: options?.sourceId,
    columns: options?.columns,
  });
  return parseCountyCanvassLines(lines, options);
}

// --- Cross-County District Aggregation -----------------------------------------------------------

export type CrossCountyRegistration = {
  readonly contestKey: string;
  readonly electionDate: string;
  readonly expectedCounties: readonly string[];
  readonly canonicalContestName?: string | undefined;
  readonly districtText?: string | null | undefined;
};

export type CrossCountyContestStatus =
  | {
      readonly status: 'pending_counties';
      readonly contestKey: string;
      readonly electionDate: string;
      readonly reportedCounties: readonly string[];
      readonly missingCounties: readonly string[];
    }
  | {
      readonly status: 'complete';
      readonly contestKey: string;
      readonly electionDate: string;
      readonly reportedCounties: readonly string[];
      readonly missingCounties: readonly [];
      readonly tally: ContestTally;
    };

function normalizeCountyKey(county: string): string {
  return county
    .trim()
    .toLowerCase()
    .replace(/\s+county$/iu, '')
    .replace(/\s+/gu, ' ');
}

/**
 * Canonical candidate matching key across counties: folds case, strips punctuation noise such as
 * periods after middle initials, and collapses whitespace so `"DENNIS CRAFT"` (Madison) and
 * `"Dennis Craft"` (St. Clair) sum together instead of splitting votes.
 */
function normalizeCandidateMatchKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.'",]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isMixedCaseName(name: string): boolean {
  return /[A-Z]/u.test(name) && /[a-z]/u.test(name);
}

/** Prefers mixed-case display names over ALL-CAPS or all-lowercase variants, then longer/first. */
function choosePreferredCandidateName(current: string, incoming: string): string {
  const curMixed = isMixedCaseName(current);
  const incMixed = isMixedCaseName(incoming);
  if (incMixed && !curMixed) return incoming;
  if (curMixed && !incMixed) return current;
  if (incoming.length !== current.length) {
    return incoming.length > current.length ? incoming : current;
  }
  return incoming < current ? incoming : current;
}

/**
 * Holds multi-county district contest tallies until every participating county for an election
 * date has reported, then sums candidate votes and write-in totals into one complete tally.
 * Rejects duplicate county submissions for the same contest to prevent double counting.
 */
export class CrossCountyContestAggregator {
  private readonly entries = new Map<
    string,
    {
      readonly contestKey: string;
      readonly electionDate: string;
      readonly expectedMap: ReadonlyMap<string, string>; // normalized -> display name
      readonly canonicalContestName: string | null;
      readonly districtText: string | null;
      readonly reported: Map<string, ContestTally>;
    }
  >();

  private keyOf(electionDate: string, contestKey: string): string {
    return `${electionDate}\u0000${contestKey}`;
  }

  /** Registers a multi-county contest and the full list of counties required before release. */
  register(spec: CrossCountyRegistration): void {
    const expectedMap = new Map<string, string>();
    for (const county of spec.expectedCounties) {
      const norm = normalizeCountyKey(county);
      if (norm !== '') expectedMap.set(norm, county.trim());
    }
    if (expectedMap.size < 2) {
      throw new Error(
        `cross-county contest "${spec.contestKey}" requires at least 2 expected counties`,
      );
    }
    this.entries.set(this.keyOf(spec.electionDate, spec.contestKey), {
      contestKey: spec.contestKey,
      electionDate: spec.electionDate,
      expectedMap,
      canonicalContestName: spec.canonicalContestName ?? null,
      districtText: spec.districtText ?? null,
      reported: new Map(),
    });
  }

  /**
   * Records one county's partial tally for a registered cross-county contest.
   * Throws if the contest is unregistered, the county is unexpected, or the county already reported.
   */
  addCountyTally(input: {
    readonly electionDate: string;
    readonly contestKey: string;
    readonly county: string;
    readonly tally: ContestTally;
  }): void {
    const entry = this.entries.get(this.keyOf(input.electionDate, input.contestKey));
    if (entry === undefined) {
      throw new Error(
        `unregistered cross-county contest "${input.contestKey}" for ${input.electionDate}`,
      );
    }
    const normCounty = normalizeCountyKey(input.county);
    if (!entry.expectedMap.has(normCounty)) {
      throw new Error(
        `county "${input.county}" is not registered for cross-county contest "${input.contestKey}"`,
      );
    }
    if (entry.reported.has(normCounty)) {
      throw new Error(
        `county "${input.county}" already reported for cross-county contest "${input.contestKey}"`,
      );
    }
    entry.reported.set(normCounty, input.tally);
  }

  /**
   * Evaluates one registered cross-county contest: returns `pending_counties` while any county is
   * still missing, or `complete` with the summed `ContestTally` once every county has reported.
   */
  resolve(electionDate: string, contestKey: string): CrossCountyContestStatus {
    const entry = this.entries.get(this.keyOf(electionDate, contestKey));
    if (entry === undefined) {
      throw new Error(`unregistered cross-county contest "${contestKey}" for ${electionDate}`);
    }
    const reportedCounties: string[] = [];
    const missingCounties: string[] = [];
    for (const [norm, display] of entry.expectedMap) {
      if (entry.reported.has(norm)) reportedCounties.push(display);
      else missingCounties.push(display);
    }
    reportedCounties.sort();
    missingCounties.sort();

    if (missingCounties.length > 0) {
      return {
        status: 'pending_counties',
        contestKey: entry.contestKey,
        electionDate: entry.electionDate,
        reportedCounties,
        missingCounties,
      };
    }

    const parts = [...entry.reported.values()];
    const first = parts[0];
    if (first === undefined) {
      throw new Error(`cross-county contest "${contestKey}" has no county parts`);
    }
    const canonicalNames = new Map<string, string>();
    for (const part of parts) {
      for (const candidate of part.candidates) {
        const cleaned = cleanCell(candidate.name);
        if (cleaned === '') continue;
        const matchKey = normalizeCandidateMatchKey(cleaned);
        if (matchKey === '') continue;
        const existing = canonicalNames.get(matchKey);
        canonicalNames.set(
          matchKey,
          existing === undefined ? cleaned : choosePreferredCandidateName(existing, cleaned),
        );
      }
    }

    const acc = new ContestAccumulator(entry.canonicalContestName ?? first.contestName, {
      districtText: entry.districtText ?? first.districtText,
      partyText: first.partyText,
      electionLabel: first.electionLabel,
    });
    for (const part of parts) {
      for (const candidate of part.candidates) {
        const cleaned = cleanCell(candidate.name);
        const matchKey = normalizeCandidateMatchKey(cleaned);
        const canonical = canonicalNames.get(matchKey) ?? cleaned;
        acc.add({
          choice: canonical,
          namedWriteIn: candidate.writeIn ? canonical : null,
          partyText: candidate.partyText,
          votes: candidate.votes,
          place: null,
          magnitude: part.magnitude,
        });
      }
      acc.writeInTotal += part.writeInTotal;
    }

    return {
      status: 'complete',
      contestKey: entry.contestKey,
      electionDate: entry.electionDate,
      reportedCounties,
      missingCounties: [],
      tally: acc.tally(DEFAULT_SOURCE, null),
    };
  }

  /** Returns only the fully completed multi-county `ContestTally` objects ready for publishing. */
  completedTallies(): readonly ContestTally[] {
    const ready: ContestTally[] = [];
    for (const entry of this.entries.values()) {
      const status = this.resolve(entry.electionDate, entry.contestKey);
      if (status.status === 'complete') {
        ready.push(status.tally);
      }
    }
    return sortTallies(ready);
  }
}

/**
 * Computes a deterministic non-write-in candidate signature so multi-county contest parts with
 * inconsistent county-specific titles or candidate casing can be matched across county files
 * before summing.
 */
export function contestCandidateSignature(tally: ContestTally): string {
  return tally.candidates
    .filter((c) => !c.writeIn)
    .map((c) => normalizeCandidateMatchKey(c.name))
    .filter((k) => k !== '')
    .sort()
    .join('\n');
}

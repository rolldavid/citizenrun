// Shared result-file contest accounting and per-state local contest match-rate reporting.
//
// Enforces two operational invariants on election result files across all states and layouts:
// 1. File-level accounting: every contest printed in a result file (lines with `Vote for` —
//    including next-line `Vote for` — or structured feed contests) must equal `read + held`
//    (plus skipped ballot questions). Any discrepancy flags a repair-queue entry listing the
//    exact unaccounted contest titles.
// 2. State-level local match rate: computes `matched / localTotal` strictly over local office
//    contests (excluding ballot questions, judicial retention contests, and state/federal
//    contests), warns when below 90%, and reports the top 20 most frequent unmatched local
//    contest titles.
// 3. Nightly canary selection: chooses one newest file per `(state, layout)` pair so reader
//    regressions are caught even outside election windows.
import {
  parseVoteFor,
  stripTrailingVotingModeHeaders,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type { CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { cleanCell } from './read.ts';

/** Default minimum local-contest match share (90%) before a state triggers a warning. */
export const LOCAL_MATCH_WARN_THRESHOLD = 0.9;

/** Maximum number of top unmatched local contest titles reported per state. */
export const TOP_UNMATCHED_LIMIT = 20;

export type PrintedVoteForContest = {
  readonly title: string;
  readonly normalizedTitle: string;
  readonly voteFor: number;
  readonly lineIndex: number;
};

export type PrintedContestsScan = {
  readonly contests: readonly PrintedVoteForContest[];
  readonly totalPrinted: number;
  readonly ballotQuestions: number;
};

export type ResultFileRepairQueueEntry = {
  readonly state: string;
  readonly county: string | null;
  readonly sourceId: string;
  readonly fileUrl: string | null;
  readonly layout: string;
  readonly printed: number;
  readonly read: number;
  readonly held: number;
  readonly skippedBallotQuestions: number;
  readonly missingCount: number;
  readonly missingTitles: readonly string[];
};

export type ResultFileAccounting = {
  readonly state: string;
  readonly county: string | null;
  readonly sourceId: string;
  readonly fileUrl: string | null;
  readonly layout: string;
  readonly printed: number;
  readonly read: number;
  readonly held: number;
  readonly skippedBallotQuestions: number;
  readonly accounted: number;
  readonly missingCount: number;
  readonly missingTitles: readonly string[];
  readonly status: 'ok' | 'repair_queue';
  readonly needsRepair: boolean;
  readonly repairQueueEntry: ResultFileRepairQueueEntry | null;
};

export type UnmatchedLocalTitleSummary = {
  readonly title: string;
  readonly normalizedTitle: string;
  readonly count: number;
};

export type LocalMatchContestInput = {
  readonly contestName: string;
  readonly choices?: readonly string[] | undefined;
  readonly matchedOfficeKey: string | null;
};

export type StateLocalMatchReport = {
  readonly state: string;
  readonly printed: number;
  readonly read: number;
  readonly held: number;
  readonly localTotal: number;
  readonly matched: number;
  readonly unmatched: number;
  readonly excludedNonLocal: number;
  readonly matchRate: number;
  readonly matchPercent: number;
  readonly warnBelowThreshold: boolean;
  readonly topUnmatchedTitles: readonly UnmatchedLocalTitleSummary[];
  readonly repairQueue: readonly ResultFileRepairQueueEntry[];
};

export type ResultCanaryCandidate = {
  readonly state: string;
  readonly layout: string;
  readonly sourceId: string;
  readonly electionDate: string;
  readonly url: string;
};

const BOILERPLATE_SCAN_LINE_RE =
  /^(?:Summary\s+Results\s+Report|Cumulative\s+Results(?:\s+Report)?|Election\s+Summary(?:\s+Report)?|Statement\s+of\s+Votes\s+Cast|Official\s+(?:Results|Summary|Canvass|Final|Election\s+Results)|Certified\s+(?:Official|Final|Canvass|Results)|Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time.*|Run\s+Date.*|Last\s+Updated:.*|Registered\s+Voters.*|Ballots\s+Cast.*|Voter\s+Turnout.*|Turnout.*|Precincts\s+(?:Reporting|Reported|Counted).*|Times\s+(?:Cast|Counted|Blanked).*|Number\s+of\s+Precincts.*|Total\s+Ballots.*|Electionware|Dominion\s+Voting.*|Hart\s+InterCivic.*|Verity\b.*|Statistics\b.*|STATISTICS\b.*|Choice\b.*Total$|Candidate\b.*Total$|Precinct\b.*Total$|Under\s*votes?.*|Over\s*votes?.*|Total\s+Votes.*|Cast\s+Votes.*|Contest\s+Totals?.*|Write-?In\s+Totals?.*|County\s*(?:[-–—]\s*)?Total.*|Cumulative\s*(?:[-–—]\s*)?Total.*|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}|\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}|[\d,]+\s+of\s+[\d,]+.*|[A-Z][A-Za-z .'-]+\s+(?:County|Parish|Borough),\s+[A-Z][A-Za-z .]+)$/iu;

const SUBTITLE_ONLY_RE =
  /^(?:non-?partisan|partisan|\d+\s*-?\s*year\s+term|full\s+term|partial\s+term|unexpired\s+term|term\s+ending\s+\S+|to\s+fill\s+(?:a\s+)?vacancy|precincts\s+reporting.*|times\s+cast.*|total\s+precincts.*)$/iu;

const NUMERIC_VOTE_LINE_RE = /(?:\s+\d{1,3}(?:,\d{3})*|\s+\d{1,3}(?:\.\d+)?%){2,}$/u;

const BALLOT_QUESTION_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue|proposal)|proposition\s+[a-z0-9]+|proposal\s+[a-z0-9-]+|referendum|bond\s+(?:issue|proposal|question)|millage(?:\s+(?:renewal|proposal|increase|levy))?|tax\s+(?:levy|increase|renewal)|charter\s+amendment|initiative\s+[a-z0-9]+|measure\s+[a-z0-9]+|public\s+question|local\s+option|ordinance\s+(?:no\.?\s*)?\d+|sales\s+tax|sinking\s+fund|operating\s+millage|headlee\s+override)\b/iu;

const QUESTION_CHOICE_TOKENS: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'APPROVE',
  'REJECT',
  'REPEAL',
  'IN FAVOR',
  'OPPOSED',
]);

const JUDICIAL_RETENTION_RE =
  /\b(?:judicial\s+retention|retention\s+of\s+(?:judge|justice)|retain\s+(?:judge|justice|circuit|district|supreme|appellate|court)|shall\s+(?:judge|justice)\b.*\bretain|be\s+retained\s+in\s+office|for\s+retention|against\s+retention|do\s+not\s+retain)\b/iu;

const STATE_OR_FEDERAL_CONTEST_RE =
  /\b(?:president(?:\s+and\s+vice\s+president)?\s+of\s+the\s+united\s+states|presidential\s+electors|u\.?\s*s\.?\s+(?:president|senat(?:or|e)|rep(?:resentative)?|congress)|united\s+states\s+(?:president|senat(?:or|e)|rep(?:resentative)?)|representative\s+in\s+congress|member\s+of\s+congress|congressional\s+district|\bgovernor\b|lieutenant\s+governor|lt\.?\s+governor|secretary\s+of\s+state|attorney\s+general|state\s+(?:senat(?:or|e)|rep(?:resentative)?|assembly|legislature|treasurer|auditor|comptroller|controller|superintendent\s+of\s+(?:public\s+instruction|education)|board\s+of\s+education|mine\s+inspector|commissioner\s+of\s+(?:agriculture|insurance|labor|public\s+lands))|general\s+assembly|house\s+of\s+delegates|representative\s+in\s+state\s+legislature|member\s+of\s+(?:the\s+)?(?:state\s+)?(?:assembly|general\s+assembly|state\s+board\s+of\s+education)|regent\s+of\s+the\s+university|board\s+of\s+regents|trustee\s+of\s+michigan\s+state|governor\s+of\s+wayne\s+state|public\s+service\s+commission(?:er)?|railroad\s+commission(?:er)?|corporation\s+commission(?:er)?|justice\s+of\s+the\s+supreme\s+court|supreme\s+court\s+justice|judge\s+of\s+(?:the\s+)?court\s+of\s+(?:appeals|criminal\s+appeals)|straight\s+party(?:\s+ticket)?)\b/iu;

/** Normalizes a contest title for set comparison and frequency aggregation. */
export function normalizeContestAccountingTitle(raw: string): string {
  return stripTrailingVotingModeHeaders(stripVoteForClause(cleanCell(raw)))
    .replace(
      /\b(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|no\s+more\s+than|not\s+to\s+exceed|at\s+most))?)\s*\(?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\)?/giu,
      '',
    )
    .replace(/^(?:REP|DEM|LIB|GRN|CON)\s+/u, '')
    .replace(/\s*[-–—]\s*(?:Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?$/iu, '')
    .replace(/\s*\((?:Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?\)$/iu, '')
    .replace(
      /\b(?:\d+\s*-?\s*year\s+term|full\s+term|partial\s+term|unexpired\s+term|non-?partisan|partisan)\b/giu,
      '',
    )
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function isBallotQuestionTitle(title: string): boolean {
  return BALLOT_QUESTION_TITLE_RE.test(title);
}

/**
 * True when a contest MUST be excluded from the per-state local contest match-rate denominator:
 * ballot questions/proposals, judicial retention contests, and state/federal contests.
 */
export function isExcludedFromLocalMatchRate(title: string, choices?: readonly string[]): boolean {
  const cleaned = cleanCell(title).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  if (BALLOT_QUESTION_TITLE_RE.test(cleaned)) return true;
  if (JUDICIAL_RETENTION_RE.test(cleaned)) return true;
  if (STATE_OR_FEDERAL_CONTEST_RE.test(cleaned)) return true;
  if (choices !== undefined && choices.length > 0) {
    const upper = choices.map((c) => cleanCell(c).toUpperCase()).filter(Boolean);
    if (
      upper.length > 0 &&
      (upper.every((c) => QUESTION_CHOICE_TOKENS.has(c)) ||
        upper.some((c) => c === 'RETAIN' || c === 'DO NOT RETAIN'))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Scans raw result-file lines for every printed contest carrying a `Vote for` (or `Elect` /
 * `Choose` / `(N) Positions` / `N to be elected`) directive — including when `Vote for` stands
 * on the line directly beneath the contest title (or below a term subtitle). Deduplicates
 * repeated multi-page / multi-panel continuation headers for the same contest.
 */
export function extractPrintedVoteForContests(rawLines: readonly string[]): PrintedContestsScan {
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  const contests: PrintedVoteForContest[] = [];
  const seenNormalized = new Set<string>();
  let ballotQuestions = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const voteFor = parseVoteFor(line);
    if (voteFor === null) continue;

    let rawTitle = stripTrailingVotingModeHeaders(stripVoteForClause(line));
    if (rawTitle === '' || SUBTITLE_ONLY_RE.test(rawTitle)) {
      // `Vote for N` stands on the next line (or after a term subtitle): walk back to find the
      // contest title heading above it.
      const headingParts: string[] = [];
      for (let back = i - 1; back >= 0 && back >= i - 4; back -= 1) {
        const prev = lines[back] ?? '';
        if (prev === '' || BOILERPLATE_SCAN_LINE_RE.test(prev)) break;
        if (NUMERIC_VOTE_LINE_RE.test(prev)) break;
        if (parseVoteFor(prev) !== null) break;
        if (SUBTITLE_ONLY_RE.test(prev)) {
          headingParts.unshift(prev);
          continue;
        }
        headingParts.unshift(prev);
        // Stop once we have a substantive contest heading line above any subtitle.
        if (headingParts.some((p) => !SUBTITLE_ONLY_RE.test(p))) break;
      }
      rawTitle = stripTrailingVotingModeHeaders(
        stripVoteForClause(headingParts.join(' ').replace(/\s+/gu, ' ').trim()),
      );
    }

    if (rawTitle === '') continue;

    const normalizedTitle = normalizeContestAccountingTitle(rawTitle);
    if (normalizedTitle === '') continue;
    if (seenNormalized.has(normalizedTitle)) continue;
    seenNormalized.add(normalizedTitle);

    if (isBallotQuestionTitle(rawTitle)) {
      ballotQuestions += 1;
      continue;
    }

    contests.push({
      title: rawTitle,
      normalizedTitle,
      voteFor,
      lineIndex: i,
    });
  }

  return {
    contests,
    totalPrinted: contests.length,
    ballotQuestions,
  };
}

export type AuditResultFileInput = {
  readonly state: string;
  readonly county?: string | null | undefined;
  readonly sourceId: string;
  readonly fileUrl?: string | null | undefined;
  readonly layout: string;
  /** Raw text lines of a PDF/text result file (counted via `Vote for` lines). */
  readonly lines?: readonly string[] | undefined;
  /** Structured contest titles from a JSON/XML/CSV feed (alternative to `lines`). */
  readonly feedContestTitles?: readonly string[] | undefined;
  /** Titles of contests successfully read/accepted by the parser. */
  readonly readTitles: readonly string[];
  /** Titles of contests explicitly held/withheld by the parser with a reason. */
  readonly heldTitles: readonly string[];
  /** Optional alternate normalized titles (e.g. contestName + districtText) for comparison without inflating counts. */
  readonly accountedAliases?: readonly string[] | undefined;
  /** Ballot questions skipped by the parser. */
  readonly skippedBallotQuestions?: number | undefined;
};

/**
 * Accounts for every contest printed in a result file: compares printed contest count and titles
 * against `read + held`. If any printed contest is neither read nor held, returns
 * `status: 'repair_queue'` with `needsRepair: true` and the exact `missingTitles` list.
 */
export function auditResultFileAccounting(input: AuditResultFileInput): ResultFileAccounting {
  const skippedBallotQuestions = input.skippedBallotQuestions ?? 0;

  let printedTitles: readonly { readonly title: string; readonly normalizedTitle: string }[];
  if (input.feedContestTitles !== undefined) {
    const seen = new Set<string>();
    const list: { readonly title: string; readonly normalizedTitle: string }[] = [];
    for (const raw of input.feedContestTitles) {
      const cleaned = stripTrailingVotingModeHeaders(stripVoteForClause(cleanCell(raw)));
      const norm = normalizeContestAccountingTitle(cleaned);
      if (norm === '' || seen.has(norm) || isBallotQuestionTitle(cleaned)) continue;
      seen.add(norm);
      list.push({ title: cleaned, normalizedTitle: norm });
    }
    printedTitles = list;
  } else if (input.lines !== undefined) {
    const scan = extractPrintedVoteForContests(input.lines);
    printedTitles = scan.contests.map((c) => ({
      title: c.title,
      normalizedTitle: c.normalizedTitle,
    }));
  } else {
    printedTitles = [];
  }

  const accountedSet = new Set<string>();
  for (const title of [
    ...input.readTitles,
    ...input.heldTitles,
    ...(input.accountedAliases ?? []),
  ]) {
    const norm = normalizeContestAccountingTitle(title);
    if (norm !== '') accountedSet.add(norm);
  }

  const missingTitles: string[] = [];
  for (const item of printedTitles) {
    if (!accountedSet.has(item.normalizedTitle)) {
      missingTitles.push(item.title);
    }
  }

  const printed = printedTitles.length;
  const read = input.readTitles.length;
  const held = input.heldTitles.length;
  const accounted = read + held;
  const countShortfall = Math.max(0, printed - accounted);
  const missingCount = Math.max(missingTitles.length, countShortfall);
  const needsRepair = printed > 0 && (accounted < printed || missingTitles.length > 0);
  const county = input.county ?? null;
  const fileUrl = input.fileUrl ?? null;

  const repairQueueEntry: ResultFileRepairQueueEntry | null = needsRepair
    ? {
        state: input.state,
        county,
        sourceId: input.sourceId,
        fileUrl,
        layout: input.layout,
        printed,
        read,
        held,
        skippedBallotQuestions,
        missingCount,
        missingTitles,
      }
    : null;

  return {
    state: input.state,
    county,
    sourceId: input.sourceId,
    fileUrl,
    layout: input.layout,
    printed,
    read,
    held,
    skippedBallotQuestions,
    accounted,
    missingCount,
    missingTitles,
    status: needsRepair ? 'repair_queue' : 'ok',
    needsRepair,
    repairQueueEntry,
  };
}

/**
 * Convenience wrapper that audits a `CountyCanvassParseResult` directly against the raw PDF/text
 * lines it was parsed from, including combined `contestName + districtText` aliases so split
 * district headings never trigger false alarms.
 */
export function auditCanvassParseResult(
  rawLines: readonly string[],
  result: Pick<
    CountyCanvassParseResult,
    'vendor' | 'contests' | 'withheld' | 'skippedBallotQuestions'
  >,
  meta: {
    readonly state: string;
    readonly county?: string | null | undefined;
    readonly sourceId: string;
    readonly fileUrl?: string | null | undefined;
    readonly layout?: string | undefined;
  },
): ResultFileAccounting {
  const aliases: string[] = [];
  for (const c of result.contests) {
    if (c.tally.districtText !== null && c.tally.districtText.trim() !== '') {
      aliases.push(`${c.tally.contestName} ${c.tally.districtText}`);
    }
  }
  for (const w of result.withheld) {
    if (w.districtText !== null && w.districtText.trim() !== '') {
      aliases.push(`${w.contestName} ${w.districtText}`);
    }
  }
  return auditResultFileAccounting({
    state: meta.state,
    county: meta.county,
    sourceId: meta.sourceId,
    fileUrl: meta.fileUrl,
    layout: meta.layout ?? result.vendor,
    lines: rawLines,
    readTitles: result.contests.map((c) => c.tally.contestName),
    heldTitles: result.withheld.map((w) => w.contestName),
    accountedAliases: aliases,
    skippedBallotQuestions: result.skippedBallotQuestions,
  });
}

/** Alias for `auditResultFileAccounting` for ergonomic production callers. */
export const accountContests = auditResultFileAccounting;

/**
 * Computes per-state local contest accounting and title-rule match rate (`matched / localTotal`),
 * strictly excluding ballot questions, judicial retentions, and state/federal contests, and
 * listing the top 20 most frequent unmatched local contest titles.
 */
export function computeStateLocalMatchReport(input: {
  readonly state: string;
  readonly contests: readonly LocalMatchContestInput[];
  readonly fileAccountings?: readonly ResultFileAccounting[] | undefined;
  readonly warnThreshold?: number | undefined;
  readonly topLimit?: number | undefined;
}): StateLocalMatchReport {
  const warnThreshold = input.warnThreshold ?? LOCAL_MATCH_WARN_THRESHOLD;
  const topLimit = input.topLimit ?? TOP_UNMATCHED_LIMIT;

  let localTotal = 0;
  let matched = 0;
  let excludedNonLocal = 0;
  const unmatchedCounts = new Map<string, { title: string; count: number }>();

  for (const contest of input.contests) {
    if (isExcludedFromLocalMatchRate(contest.contestName, contest.choices)) {
      excludedNonLocal += 1;
      continue;
    }
    localTotal += 1;
    if (contest.matchedOfficeKey !== null && contest.matchedOfficeKey.trim() !== '') {
      matched += 1;
      continue;
    }
    const cleanTitle = stripTrailingVotingModeHeaders(
      stripVoteForClause(cleanCell(contest.contestName)),
    );
    const norm = normalizeContestAccountingTitle(cleanTitle);
    if (norm === '') continue;
    const prev = unmatchedCounts.get(norm);
    if (prev === undefined) {
      unmatchedCounts.set(norm, { title: cleanTitle, count: 1 });
    } else {
      prev.count += 1;
    }
  }

  const unmatched = localTotal - matched;
  const matchRate = localTotal > 0 ? matched / localTotal : 1;
  const matchPercent = Math.round(matchRate * 100);

  const topUnmatchedTitles: UnmatchedLocalTitleSummary[] = [...unmatchedCounts.entries()]
    .map(([normalizedTitle, entry]) => ({
      title: entry.title,
      normalizedTitle,
      count: entry.count,
    }))
    .sort((a, b) => b.count - a.count || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
    .slice(0, topLimit);

  const files = input.fileAccountings ?? [];
  const printed = files.reduce((sum, f) => sum + f.printed, 0);
  const read = files.reduce((sum, f) => sum + f.read, 0);
  const held = files.reduce((sum, f) => sum + f.held, 0);
  const repairQueue = files
    .map((f) => f.repairQueueEntry)
    .filter((entry): entry is ResultFileRepairQueueEntry => entry !== null);

  return {
    state: input.state,
    printed,
    read,
    held,
    localTotal,
    matched,
    unmatched,
    excludedNonLocal,
    matchRate,
    matchPercent,
    warnBelowThreshold: localTotal > 0 && matchRate < warnThreshold,
    topUnmatchedTitles,
    repairQueue,
  };
}

/**
 * Selects one newest result file per `(state, layout)` pair for nightly regression checks
 * (even outside active election windows) so a broken reader is caught before the next vote.
 */
export function selectNightlyCanaryFiles(
  candidates: readonly ResultCanaryCandidate[],
): readonly ResultCanaryCandidate[] {
  const newestByKey = new Map<string, ResultCanaryCandidate>();
  for (const item of candidates) {
    const key = `${item.state.toUpperCase()}\u0000${item.layout.toLowerCase()}`;
    const existing = newestByKey.get(key);
    if (
      existing === undefined ||
      item.electionDate > existing.electionDate ||
      (item.electionDate === existing.electionDate && item.url < existing.url)
    ) {
      newestByKey.set(key, item);
    }
  }
  return [...newestByKey.values()].sort((a, b) =>
    a.state !== b.state
      ? a.state < b.state
        ? -1
        : 1
      : a.layout < b.layout
        ? -1
        : a.layout > b.layout
          ? 1
          : 0,
  );
}

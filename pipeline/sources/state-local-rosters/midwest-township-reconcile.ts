// Midwest township vote, term, and appointment reconciliation (CR-98):
// - Benton County, MN: March 10, 2026 township election winners (22 contests), yellow-highlight
//   marker & legend verification, Granite Ledge 9-9 write-in coin toss canvass note, and
//   60-position county directory reconciliation (appointment holds at Minden/Watab, past 2026
//   Glendorado terms, identity review holds without surname transplanting, separate 2029 Maywood
//   supervisor tenures).
// - Riley County, KS: November 3, 2026 official final township clerk outcomes (14 contests: 12
//   named vote leaders with printed Rep/Dem party labels beating aggregate write-ins, plus 2
//   aggregate-write-in-only races at Center and Sherman held for individual canvass/acceptance),
//   plus Harvey/Stafford township vs first-class-city write-in affidavit calendar guard.
// - Wayne County, IN: November 3, 2026 unofficial cumulative township contests (31 contests,
//   59 candidates: 15 trustees, 15 boards, 1 Wayne Township Assessor `census:164217`), wrapped
//   surname joining, voting-method & contest-total arithmetic verification, 23 equal / 3 contested /
//   2 no-candidate-filed / 3 underfilled-board classification (7 unfilled ballot opportunities),
//   strict `Greene` vs `Green` hold, and zero seated holders from unofficial returns.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
} from './batch23-shared.ts';
import {
  directoryRow,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

// --- 1. Benton County, MN Election Results & Directory Reconciliation ----------------------------

export const MN_BENTON_RESULTS_URL =
  'https://www.bentoncountymn.gov/DocumentCenter/View/10873/2026-Township-Election-Results?bidId=';

export const MN_BENTON_YELLOW_PIXEL_MIN = 270;

export type BentonResultCandidateRow = {
  readonly id: string;
  readonly page: number;
  readonly y: number;
  readonly town: string;
  readonly role: 'supervisor' | 'clerk';
  readonly slug: string;
  readonly unitKey: string;
  readonly electionDate: string;
  readonly termYears: number;
  readonly candidateName: string;
  readonly votes: number;
  readonly writeIn: boolean;
  readonly yellowPixels: number;
  /** Explicit canvass tie-breaker note (e.g. "canvass coin toss 9-9"). */
  readonly canvassNote?: string | null;
};

export type BentonEvaluatedContest = {
  readonly town: string;
  readonly role: 'supervisor' | 'clerk';
  readonly slug: string;
  readonly unitKey: string;
  readonly electionDate: string;
  readonly termYears: number;
  readonly status: 'reported_winner' | 'hold_color_unverified' | 'hold_unresolved_tie';
  readonly winner: BentonResultCandidateRow | null;
  readonly resolvedByCoinToss: boolean;
  readonly requiresServiceConfirmation: true;
};

/**
 * Evaluates Benton County MN March township results rows using verified legend/yellow-highlight
 * separation and explicit canvass tie-breaker notes (such as Granite Ledge's 9-9 coin toss in
 * favor of a write-in). Fails closed to manual review if yellow markers are absent/ambiguous or
 * if a tie lacks a canvass resolution note.
 */
export function evaluateMnBentonElectionResults(input: {
  readonly legendPresent: boolean;
  readonly candidates: readonly BentonResultCandidateRow[];
  readonly yellowPixelThreshold?: number;
}): {
  readonly contests: readonly BentonEvaluatedContest[];
  readonly reportedWinners: readonly BentonResultCandidateRow[];
  readonly heldContests: readonly BentonEvaluatedContest[];
} {
  const threshold = input.yellowPixelThreshold ?? MN_BENTON_YELLOW_PIXEL_MIN;
  const byContest = new Map<string, BentonResultCandidateRow[]>();
  for (const row of input.candidates) {
    const k = `${row.town.toLowerCase()}|${row.role}|${row.slug}`;
    const list = byContest.get(k) ?? [];
    list.push(row);
    byContest.set(k, list);
  }

  const contests: BentonEvaluatedContest[] = [];
  const reportedWinners: BentonResultCandidateRow[] = [];
  const heldContests: BentonEvaluatedContest[] = [];

  for (const list of byContest.values()) {
    const first = list[0];
    if (!first) continue;

    // Validate legend + clean marker separation (marked >= threshold, unmarked == 0).
    const marked = list.filter((c) => c.yellowPixels >= threshold);
    const ambiguousYellow = list.some((c) => c.yellowPixels > 0 && c.yellowPixels < threshold);

    if (!input.legendPresent || ambiguousYellow || marked.length !== 1) {
      const held: BentonEvaluatedContest = {
        town: first.town,
        role: first.role,
        slug: first.slug,
        unitKey: first.unitKey,
        electionDate: first.electionDate,
        termYears: first.termYears,
        status: 'hold_color_unverified',
        winner: null,
        resolvedByCoinToss: false,
        requiresServiceConfirmation: true,
      };
      contests.push(held);
      heldContests.push(held);
      continue;
    }

    const winner = marked[0];
    if (!winner) continue;
    const maxVotes = Math.max(...list.map((c) => c.votes));
    const tiedAtTop = list.filter((c) => c.votes === maxVotes);
    const hasCoinTossNote =
      typeof winner.canvassNote === 'string' &&
      /\b(?:coin\s*toss|lot|tie\s*broken|canvass)\b/iu.test(winner.canvassNote);

    if (tiedAtTop.length > 1 && !hasCoinTossNote) {
      const held: BentonEvaluatedContest = {
        town: first.town,
        role: first.role,
        slug: first.slug,
        unitKey: first.unitKey,
        electionDate: first.electionDate,
        termYears: first.termYears,
        status: 'hold_unresolved_tie',
        winner: null,
        resolvedByCoinToss: false,
        requiresServiceConfirmation: true,
      };
      contests.push(held);
      heldContests.push(held);
      continue;
    }

    const ok: BentonEvaluatedContest = {
      town: first.town,
      role: first.role,
      slug: first.slug,
      unitKey: first.unitKey,
      electionDate: first.electionDate,
      termYears: first.termYears,
      status: 'reported_winner',
      winner,
      resolvedByCoinToss: tiedAtTop.length > 1 && hasCoinTossNote,
      requiresServiceConfirmation: true,
    };
    contests.push(ok);
    reportedWinners.push(winner);
  }

  return { contests, reportedWinners, heldContests };
}

export type BentonDirectoryPosition = {
  readonly id: string;
  readonly town: string;
  readonly role: 'supervisor' | 'clerk' | 'treasurer';
  readonly slug: string;
  readonly unitKey: string;
  readonly holderName: string | null;
  readonly termEndYear: number | null;
  readonly appointed: boolean;
  readonly splitHeading?: boolean;
};

export type BentonReconciliationResult = {
  readonly corroboratedCurrent: readonly {
    readonly winnerId: string;
    readonly directoryId: string;
    readonly town: string;
    readonly role: 'supervisor' | 'clerk';
    readonly termEndYear: number;
  }[];
  readonly pastPrintedTermMatches: readonly {
    readonly winnerId: string;
    readonly directoryId: string;
    readonly town: string;
    readonly role: 'supervisor' | 'clerk';
    readonly termEndYear: number;
  }[];
  readonly identityReviews: readonly {
    readonly winnerId: string;
    readonly town: string;
    readonly role: 'supervisor' | 'clerk';
    readonly reason: 'no_first_last_match_do_not_transplant_surname';
  }[];
  readonly appointmentHolds: readonly BentonDirectoryPosition[];
  readonly unresolvedDirectoryNames: readonly BentonDirectoryPosition[];
  readonly termWatches2027: readonly BentonDirectoryPosition[];
};

function normFirstLast(raw: string | null): string | null {
  if (!raw) return null;
  const h = cleanHolderWithNameFallback(raw);
  if (!h?.first || !h.last) return null;
  return nameKey(h.first, h.last);
}

/**
 * Reconciles Benton County March election winners against the 60-position county directory:
 * - Matches strictly on `(town, role, exact first+last name)` — NEVER transplants by surname!
 * - Separates corroborated future-term rows from past-printed-term rows (e.g. Glendorado 2026).
 * - Preserves `appointed` clerk/treasurer positions (Minden, Watab) as appointment holds rather
 *   than abolishing them or defaulting them to elected.
 * - Flags unresolved names (Langola treasurer) and 2027 term watches (not filed contests).
 */
export function reconcileBentonResultsWithDirectory(input: {
  readonly winners: readonly BentonResultCandidateRow[];
  readonly directory: readonly BentonDirectoryPosition[];
  readonly electionYear?: number;
}): BentonReconciliationResult {
  const electionYear = input.electionYear ?? 2026;
  const corroboratedCurrent: BentonReconciliationResult['corroboratedCurrent'][number][] = [];
  const pastPrintedTermMatches: BentonReconciliationResult['pastPrintedTermMatches'][number][] = [];
  const identityReviews: BentonReconciliationResult['identityReviews'][number][] = [];

  const appointmentHolds = input.directory.filter((d) => d.appointed);
  const unresolvedDirectoryNames = input.directory.filter(
    (d) => !d.appointed && (d.holderName === null || normFirstLast(d.holderName) === null),
  );
  const termWatches2027 = input.directory.filter((d) => d.termEndYear === electionYear + 1);

  for (const w of input.winners) {
    const wKey = normFirstLast(w.candidateName);
    const matchingDir = input.directory.find(
      (d) =>
        !d.appointed &&
        d.town.toLowerCase() === w.town.toLowerCase() &&
        d.role === w.role &&
        wKey !== null &&
        normFirstLast(d.holderName) === wKey,
    );

    if (matchingDir === undefined) {
      identityReviews.push({
        winnerId: w.id,
        town: w.town,
        role: w.role,
        reason: 'no_first_last_match_do_not_transplant_surname',
      });
      continue;
    }

    if (matchingDir.termEndYear !== null && matchingDir.termEndYear <= electionYear) {
      pastPrintedTermMatches.push({
        winnerId: w.id,
        directoryId: matchingDir.id,
        town: w.town,
        role: w.role,
        termEndYear: matchingDir.termEndYear,
      });
    } else if (matchingDir.termEndYear !== null) {
      corroboratedCurrent.push({
        winnerId: w.id,
        directoryId: matchingDir.id,
        town: w.town,
        role: w.role,
        termEndYear: matchingDir.termEndYear,
      });
    }
  }

  return {
    corroboratedCurrent,
    pastPrintedTermMatches,
    identityReviews,
    appointmentHolds,
    unresolvedDirectoryNames,
    termWatches2027,
  };
}

// --- 2. Riley County, KS Township Clerk Official Final Results (CR-98) ---------------------------

export const KS_RILEY_RESULTS_URL =
  'https://www.rileycountyks.gov/DocumentCenter/View/27750/Official-Final-Results?bidId=';

export const KS_RILEY_TOWNSHIP_RESULTS: DirectorySource = {
  key: 'ks-riley-township-results',
  state: 'KS',
  name: 'Riley County — Official Final Township Clerk Results',
  publisher: 'Riley County Clerk / Election Office, Kansas',
  url: KS_RILEY_RESULTS_URL,
  hosts: ['www.rileycountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads Riley County KS Official Final Results PDF for township clerk contests, separating named vote leaders beating aggregate write-ins from write-in-only races (Center, Sherman) held for individual canvass and acceptance.',
};

export type KsRileyContestOutcome = {
  readonly town: string;
  readonly officeTitle: 'Clerk';
  readonly electionDate: string;
  readonly outcome:
    'named_vote_leader' | 'write_ins_only_pending_canvass' | 'write_ins_exceed_leader';
  readonly leaderName: string | null;
  readonly printedParty: 'Rep' | 'Dem' | 'Lib' | null;
  readonly candidateVotes: number;
  readonly aggregateWriteIns: number;
  readonly totalVotes: number;
  /** Aggregate write-in lines NEVER seat a person and NEVER infer a party from precinct. */
  readonly seatedImmediately: false;
};

const KS_RILEY_CONTEST_RE = /^([A-Za-z][A-Za-z .'-]+?)\s+Township\s+Clerk\b/iu;

const KS_RILEY_CANDIDATE_RE =
  /^(?:(Rep|Dem|Lib|Republican|Democratic|Libertarian)\s+)?([A-Za-z][A-Za-z .'-]+?)(?:\s*\((Rep|Dem|Lib|R|D|L)\))?\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/iu;

const KS_RILEY_WRITEIN_RE =
  /^(?:Write[-\s]*In(?:s|\s+Totals?)?|Total\s+Write[-\s]*Ins?)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/iu;

function normKsParty(raw: string | undefined): 'Rep' | 'Dem' | 'Lib' | null {
  if (!raw) return null;
  const u = raw.trim().toUpperCase();
  if (u === 'R' || u === 'REP' || u === 'REPUBLICAN') return 'Rep';
  if (u === 'D' || u === 'DEM' || u === 'DEMOCRATIC') return 'Dem';
  if (u === 'L' || u === 'LIB' || u === 'LIBERTARIAN') return 'Lib';
  return null;
}

/**
 * Parses Riley County KS Official Final Results lines for township clerk contests:
 * - Emits all 14 township clerk outcomes with exact vote totals and aggregate write-in counts.
 * - Preserves printed `Rep`/`Dem` contest party labels without inferring party from precinct.
 * - Holds write-in-only contests (e.g. Center 4, Sherman 95) as `write_ins_only_pending_canvass`
 *   with `leaderName: null` so aggregate write-in lines NEVER become a person.
 */
export function parseKsRileyTownshipResults(
  rawLines: readonly string[],
  electionDate = '2026-11-03',
): {
  readonly outcomes: readonly KsRileyContestOutcome[];
  readonly totalAggregateWriteIns: number;
  readonly namedLeaderCount: number;
  readonly writeInOnlyCount: number;
} {
  const outcomes: KsRileyContestOutcome[] = [];
  let currentTown: string | null = null;
  let candidates: { name: string; party: 'Rep' | 'Dem' | 'Lib' | null; votes: number }[] = [];
  let aggregateWriteIns = 0;

  const flush = (): void => {
    if (currentTown === null) return;
    if (candidates.length === 0 && aggregateWriteIns === 0) {
      currentTown = null;
      return;
    }
    const sorted = [...candidates].sort((a, b) => b.votes - a.votes);
    const top = sorted[0] ?? null;
    const candidateVotes = sorted.reduce((s, c) => s + c.votes, 0);
    const totalVotes = candidateVotes + aggregateWriteIns;

    let outcome: KsRileyContestOutcome['outcome'];
    if (top === null || top.votes === 0) {
      outcome = 'write_ins_only_pending_canvass';
    } else if (top.votes > aggregateWriteIns) {
      outcome = 'named_vote_leader';
    } else {
      outcome = 'write_ins_exceed_leader';
    }

    outcomes.push({
      town: currentTown,
      officeTitle: 'Clerk',
      electionDate,
      outcome,
      leaderName: outcome === 'write_ins_only_pending_canvass' ? null : (top?.name ?? null),
      printedParty: outcome === 'write_ins_only_pending_canvass' ? null : (top?.party ?? null),
      candidateVotes: top?.votes ?? 0,
      aggregateWriteIns,
      totalVotes,
      seatedImmediately: false,
    });

    currentTown = null;
    candidates = [];
    aggregateWriteIns = 0;
  };

  for (const raw of rawLines) {
    const line = words(raw);
    if (line === '') continue;
    if (
      /^(?:Total\s+Votes|Cast\s+Votes|Over\s*votes|Under\s*votes|Vote\s+For|Precincts|Official\s+Final)/iu.test(
        line,
      )
    ) {
      if (/^(?:Total\s+Votes|Cast\s+Votes)/iu.test(line) && currentTown !== null) {
        flush();
      }
      continue;
    }
    const headerMatch = KS_RILEY_CONTEST_RE.exec(line);
    if (headerMatch?.[1]) {
      flush();
      currentTown = normalizeCase(words(headerMatch[1]));
      continue;
    }
    if (currentTown === null) continue;

    const wiMatch = KS_RILEY_WRITEIN_RE.exec(line);
    if (wiMatch?.[1]) {
      aggregateWriteIns += Number(wiMatch[1].replaceAll(',', ''));
      continue;
    }

    const candMatch = KS_RILEY_CANDIDATE_RE.exec(line);
    if (candMatch?.[2] && candMatch[4]) {
      const nameCandidate = words(candMatch[2]);
      if (/^(?:write[-\s]*in|total|over|under|blank|no\s+candidate)/iu.test(nameCandidate))
        continue;
      const holder = cleanHolderWithNameFallback(nameCandidate);
      if (holder === null) continue;
      candidates.push({
        name: holder.full,
        party: normKsParty(candMatch[1] ?? candMatch[3]),
        votes: Number(candMatch[4].replaceAll(',', '')),
      });
    }
  }
  flush();

  const totalAggregateWriteIns = outcomes.reduce((s, o) => s + o.aggregateWriteIns, 0);
  const namedLeaderCount = outcomes.filter((o) => o.outcome === 'named_vote_leader').length;
  const writeInOnlyCount = outcomes.filter(
    (o) => o.outcome === 'write_ins_only_pending_canvass',
  ).length;

  return { outcomes, totalAggregateWriteIns, namedLeaderCount, writeInOnlyCount };
}

/**
 * Harvey & Stafford KS write-in affidavit predicate: Kansas townships are distinct from covered
 * county and first-class city offices; never apply first-class-city affidavit cutoffs blindly to
 * township races or recycle prior-year calendar dates.
 */
export function ksTownshipWriteInAffidavitRequired(input: {
  readonly unitKind: 'township' | 'first_class_city' | 'county';
  readonly calendarYear: number;
  readonly currentCycleYear: number;
}): {
  readonly affidavitRequired: boolean;
  readonly calendarCurrent: boolean;
  readonly requiresFinalCanvass: true;
} {
  return {
    affidavitRequired: input.unitKind !== 'township',
    calendarCurrent: input.calendarYear === input.currentCycleYear,
    requiresFinalCanvass: true,
  };
}

/**
 * Streams Riley County KS Official Final Results PDF in memory. Only emits DirectoryRows when
 * post-handover effective service is verified (`today >= '2027-01-11'`), never seating aggregate
 * write-in-only races.
 */
export async function readKsRileyTownshipResults(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamTransient(ctx, KS_RILEY_RESULTS_URL, 'KS');
  if (fetched.kind !== 'ok') return readFailure(KS_RILEY_TOWNSHIP_RESULTS.key, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: KS_RILEY_TOWNSHIP_RESULTS.key, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(fetched.bytes);
  const lines = pages.flatMap((p) => p.map((ln) => words(ln.map((it) => it.str).join(' '))));
  const parsed = parseKsRileyTownshipResults(lines);
  // Before Kansas clerk handover (2027-01-11), results are reported outcomes only, not seated holders.
  if (ctx.today < '2027-01-11') {
    return {
      kind: 'ok',
      directory: KS_RILEY_TOWNSHIP_RESULTS.key,
      rows: [],
      counts: { documents: 1, rows: 0, holders: 0, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  const rows: DirectoryRow[] = [];
  for (const outcome of parsed.outcomes) {
    if (outcome.outcome !== 'named_vote_leader' || outcome.leaderName === null) continue;
    const holder = cleanHolder(outcome.leaderName);
    if (holder === null) continue;
    const built = directoryRow({
      directory: KS_RILEY_TOWNSHIP_RESULTS.key,
      unit: { state: 'KS', county: 'Riley', kind: 'township', name: outcome.town },
      officeTitle: 'Clerk',
      bodyName: null,
      holder,
      termStart: '2027-01-11',
      termEnd: '2031-01',
      selection: 'elected',
      sourceUrl: fetched.finalUrl,
      quote: `${outcome.town} Township Clerk | ${holder.full} | ${String(outcome.candidateVotes)} votes`,
      readOn: ctx.today,
      asOf: outcome.electionDate,
    });
    if (!rowCarriesContact(built)) rows.push(built);
  }
  return finalizeDirectoryRead(KS_RILEY_TOWNSHIP_RESULTS.key, fetched.finalUrl, rows, pages.length);
}

// --- 3. Wayne County, IN Unofficial Cumulative Township Contest Parser (CR-98) -------------------

export const IN_WAYNE_CUMULATIVE_URL = 'https://www.co.wayne.in.us/clerk/election/Cumulative.pdf';
export const IN_WAYNE_TOWNSHIP_ASSESSOR_UNIT = 'census:164217';

export type InWayneCandidateRow = {
  readonly name: string;
  readonly printedParty: 'REP' | 'DEM' | 'LIB' | null;
  readonly methodSubtotals: readonly number[];
  readonly totalVotes: number;
  readonly arithmeticValid: boolean;
  readonly leaderWithinLimit: boolean;
};

export type InWayneContestCase = 'equal' | 'contested' | 'no_candidate_filed' | 'underfilled_list';

export type InWayneTownshipContest = {
  readonly township: string;
  readonly role: 'trustee' | 'board_member' | 'assessor';
  readonly maxVotes: number;
  readonly candidates: readonly InWayneCandidateRow[];
  readonly printedContestTotal: number;
  readonly computedContestTotal: number;
  readonly arithmeticValid: boolean;
  readonly contestCase: InWayneContestCase;
  readonly unfilledBallotOpportunities: number;
  readonly stage: 'unofficial';
  readonly certified: false;
  /** Unofficial returns NEVER seat a person. */
  readonly seatedHolders: readonly [];
  readonly joinDisposition:
    'county_and_township' | 'hold_green_or_greene' | 'wayne_township_assessor_census_164217';
};

const IN_WAYNE_CONTEST_HEADER_RE =
  /^([A-Za-z][A-Za-z .'-]+?)\s+Township\s+(Trustee|Board\s+Member|Township\s+Board|Assessor)\b/iu;

const IN_WAYNE_NO_CANDIDATE_RE = /^No\s+Candidate\s+Filed\b/iu;

const IN_WAYNE_PARTY_NOTE_RE = /^No\s+(?:Democrat(?:ic)?|Republican|Libertarian)\s+Filed\b/iu;

const IN_WAYNE_CANDIDATE_LINE_RE =
  /^(REP|DEM|LIB)\s+(.+?)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/iu;

const IN_WAYNE_CAST_TOTAL_RE = /^(?:Cast\s+Votes|Total\s+Votes)\s*[:–—-]?\s*(\d[\d,]*)/iu;

/**
 * Parses Wayne County, Indiana unofficial cumulative township contest lines:
 * - Preserves `stage: 'unofficial'` and `certified: false` with ZERO seated holders.
 * - Joins wrapped surnames before counting individuals.
 * - Validates each candidate total equals its 3 voting-method subtotals AND contest total equals
 *   the sum of candidate votes.
 * - Distinguishes `No Democrat Filed` (party-column note, NOT an empty race) from `No Candidate Filed`.
 * - Classifies `equal`, `contested`, `no_candidate_filed`, and `underfilled_list` with exact
 *   `unfilledBallotOpportunities`.
 * - Strictly holds `Greene Township` (`hold_green_or_greene`) without forcing a join onto `Green Township`.
 * - Binds `Wayne Township Assessor` exclusively to `census:164217` (never county assessor).
 */
export function parseInWayneCumulativeTownships(rawLines: readonly string[]): {
  readonly contests: readonly InWayneTownshipContest[];
  readonly totalCandidates: number;
  readonly totalUnfilledBallotOpportunities: number;
  readonly heldGreeneContests: readonly InWayneTownshipContest[];
  readonly arithmeticErrors: number;
} {
  const contests: InWayneTownshipContest[] = [];

  let currentTown: string | null = null;
  let currentRole: 'trustee' | 'board_member' | 'assessor' | null = null;
  let currentMaxVotes = 1;
  let rawCandidates: {
    name: string;
    party: 'REP' | 'DEM' | 'LIB';
    subtotals: [number, number, number];
    total: number;
  }[] = [];
  let sawNoCandidateFiled = false;
  let printedContestTotal: number | null = null;
  let pendingWrappedNamePrefix: { party: 'REP' | 'DEM' | 'LIB'; partialName: string } | null = null;

  const flush = (): void => {
    if (currentTown === null || currentRole === null) return;
    if (rawCandidates.length === 0 && !sawNoCandidateFiled && printedContestTotal === null) {
      currentTown = null;
      currentRole = null;
      return;
    }

    const sorted = [...rawCandidates].sort((a, b) => b.total - a.total);
    const computedContestTotal = sorted.reduce((s, c) => s + c.total, 0);
    const effectivePrintedTotal = printedContestTotal ?? computedContestTotal;
    const cutoffVotes = sorted[currentMaxVotes - 1]?.total ?? 0;

    const candidates: InWayneCandidateRow[] = sorted.map((c, idx) => {
      const sumSub = c.subtotals[0] + c.subtotals[1] + c.subtotals[2];
      const leaderWithinLimit =
        c.total > 0 &&
        (idx < currentMaxVotes || (sorted.length <= currentMaxVotes && c.total >= cutoffVotes));
      return {
        name: c.name,
        printedParty: c.party,
        methodSubtotals: c.subtotals,
        totalVotes: c.total,
        arithmeticValid: sumSub === c.total,
        leaderWithinLimit,
      };
    });

    let contestCase: InWayneContestCase;
    let unfilledBallotOpportunities = 0;
    if (candidates.length === 0) {
      contestCase = 'no_candidate_filed';
      unfilledBallotOpportunities = currentMaxVotes;
    } else if (candidates.length < currentMaxVotes) {
      contestCase = 'underfilled_list';
      unfilledBallotOpportunities = currentMaxVotes - candidates.length;
    } else if (candidates.length === currentMaxVotes) {
      contestCase = 'equal';
    } else {
      contestCase = 'contested';
    }

    const joinDisposition: InWayneTownshipContest['joinDisposition'] =
      currentRole === 'assessor' && currentTown.toLowerCase() === 'wayne'
        ? 'wayne_township_assessor_census_164217'
        : /^greene$/iu.test(currentTown)
          ? 'hold_green_or_greene'
          : 'county_and_township';

    contests.push({
      township: currentTown,
      role: currentRole,
      maxVotes: currentMaxVotes,
      candidates,
      printedContestTotal: effectivePrintedTotal,
      computedContestTotal,
      arithmeticValid:
        effectivePrintedTotal === computedContestTotal &&
        candidates.every((c) => c.arithmeticValid),
      contestCase,
      unfilledBallotOpportunities,
      stage: 'unofficial',
      certified: false,
      seatedHolders: [],
      joinDisposition,
    });

    currentTown = null;
    currentRole = null;
    currentMaxVotes = 1;
    rawCandidates = [];
    sawNoCandidateFiled = false;
    printedContestTotal = null;
    pendingWrappedNamePrefix = null;
  };

  for (const raw of rawLines) {
    const line = words(raw);
    if (line === '') continue;

    // Ignore party-column notes like "No Democrat Filed" — NOT an empty race!
    if (IN_WAYNE_PARTY_NOTE_RE.test(line)) continue;

    // Handle wrapped surname continuation line (`...LastName  100 200 300 600`)
    if (pendingWrappedNamePrefix !== null && currentTown !== null) {
      const cont =
        /^([A-Za-z.'-]+(?:\s+[A-Za-z.'-]+)?)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/u.exec(
          line,
        );
      if (cont?.[1] && cont[2] && cont[3] && cont[4] && cont[5]) {
        const joinedName = words(`${pendingWrappedNamePrefix.partialName} ${cont[1]}`);
        rawCandidates.push({
          name: joinedName,
          party: pendingWrappedNamePrefix.party,
          subtotals: [
            Number(cont[2].replaceAll(',', '')),
            Number(cont[3].replaceAll(',', '')),
            Number(cont[4].replaceAll(',', '')),
          ],
          total: Number(cont[5].replaceAll(',', '')),
        });
        pendingWrappedNamePrefix = null;
        continue;
      }
      pendingWrappedNamePrefix = null;
    }

    const headerMatch = IN_WAYNE_CONTEST_HEADER_RE.exec(line);
    if (headerMatch?.[1] && headerMatch[2]) {
      flush();
      currentTown = normalizeCase(words(headerMatch[1]));
      const roleLower = headerMatch[2].toLowerCase();
      if (roleLower.includes('assessor')) {
        currentRole = 'assessor';
        currentMaxVotes = 1;
      } else if (roleLower.includes('board')) {
        currentRole = 'board_member';
        currentMaxVotes = 3;
      } else {
        currentRole = 'trustee';
        currentMaxVotes = 1;
      }
      const vfInline = /Vote\s+For\s+(\d+)/iu.exec(line);
      if (vfInline?.[1]) currentMaxVotes = Number(vfInline[1]);
      continue;
    }

    if (currentTown === null) continue;

    const vfLine = /^Vote\s+For\s+(\d+)\b/iu.exec(line);
    if (vfLine?.[1]) {
      currentMaxVotes = Number(vfLine[1]);
      continue;
    }

    if (IN_WAYNE_NO_CANDIDATE_RE.test(line)) {
      sawNoCandidateFiled = true;
      continue;
    }

    const castTotal = IN_WAYNE_CAST_TOTAL_RE.exec(line);
    if (castTotal?.[1]) {
      printedContestTotal = Number(castTotal[1].replaceAll(',', ''));
      flush();
      continue;
    }

    const candMatch = IN_WAYNE_CANDIDATE_LINE_RE.exec(line);
    if (
      candMatch?.[1] &&
      candMatch[2] &&
      candMatch[3] &&
      candMatch[4] &&
      candMatch[5] &&
      candMatch[6]
    ) {
      rawCandidates.push({
        name: words(candMatch[2]),
        party: candMatch[1].toUpperCase() as 'REP' | 'DEM' | 'LIB',
        subtotals: [
          Number(candMatch[3].replaceAll(',', '')),
          Number(candMatch[4].replaceAll(',', '')),
          Number(candMatch[5].replaceAll(',', '')),
        ],
        total: Number(candMatch[6].replaceAll(',', '')),
      });
      continue;
    }

    // Detect start of a wrapped candidate name (e.g. `DEM Alex` with surname + votes on next line).
    const wrappedStart = /^(REP|DEM|LIB)\s+([A-Za-z][A-Za-z .'-]+)$/u.exec(line);
    if (wrappedStart?.[1] && wrappedStart[2]) {
      pendingWrappedNamePrefix = {
        party: wrappedStart[1].toUpperCase() as 'REP' | 'DEM' | 'LIB',
        partialName: words(wrappedStart[2]),
      };
    }
  }
  flush();

  const totalCandidates = contests.reduce((s, c) => s + c.candidates.length, 0);
  const totalUnfilledBallotOpportunities = contests.reduce(
    (s, c) => s + c.unfilledBallotOpportunities,
    0,
  );
  const heldGreeneContests = contests.filter((c) => c.joinDisposition === 'hold_green_or_greene');
  const arithmeticErrors = contests.filter((c) => !c.arithmeticValid).length;

  return {
    contests,
    totalCandidates,
    totalUnfilledBallotOpportunities,
    heldGreeneContests,
    arithmeticErrors,
  };
}

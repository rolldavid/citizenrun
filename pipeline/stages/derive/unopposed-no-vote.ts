// Nationwide unopposed, cancelled-election, and `results.no_vote` classification and emission
// helpers shared across Stage 7 results aggregation, Minnesota primary advancement, and Stage 10a
// officeholder derivation.
//
// Design invariants:
//   - Keeps historical results, candidate observations, and sitting officeholders strictly separate.
//   - Distinguishes statutory no-vote cancellations (`no_vote: { seats, law, law_url }`, no votes
//     cast) from on-ballot unopposed races (`contested: false` with positive ballot votes).
//   - Enforces Minnesota's nonpartisan primary advancement rule (twice the number of seats advance
//     under Minn. Stat. §§ 205.065, 205A.03, 204D.10) vs partisan primaries (1 * seats).
//   - Refuses false unopposed classifications whenever there are write-in winners or significant
//     write-in challengers (>= 10% of cast votes), unresolved cutoff ties, empty candidate lists,
//     zero ballot votes, or unofficial/partial returns.
import { classifyTurnout } from '@citizenrun/rules';
import {
  BResultNoVoteSchema,
  BResultSchema,
  PartySchema,
  SafeUrlSchema,
  UNLISTED_VOTES_IN_DOUBT_BP,
  looksPersonal,
} from '@citizenrun/shared';
import type { BResult, BResultNoVote, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import type { UnopposedRuleOfficeLevel, UnopposedRuleRow } from '../../lib/data-files.ts';
import {
  containsPii,
  officeLevelFromTypeId,
  resolveUnopposedRule,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import type { UnopposedWinnerRecord } from '../../sources/state-local-rosters/unopposed-winners.ts';
import { suspiciousWinnerReason } from '../../sources/state-results/winner-guard.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ISO_TS_NO_MS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})Z$/u;

/**
 * Returns the effective seat or primary-advancement threshold for a contest:
 * - Minnesota nonpartisan primaries (`state === 'MN' && kind === 'primary' && party === null`):
 *   twice the seat count (`magnitude * 2`), because up to 2 * seats advance to the general ballot
 *   under Minn. Stat. §§ 205.065 subd. 5, 205A.03 subd. 4, and 204D.10 subd. 3.
 * - All other contests (including Minnesota partisan primaries and general elections): `magnitude`.
 */
export function effectiveContestSeatLimit(input: {
  readonly state: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly magnitude: number;
}): number {
  if (!Number.isInteger(input.magnitude) || input.magnitude < 1) {
    throw new RangeError('contest magnitude must be a positive integer');
  }
  const isMnNonpartisanPrimary =
    input.state.trim().toUpperCase() === 'MN' &&
    input.kind === 'primary' &&
    (input.party === null || input.party.trim() === '');
  return isMnNonpartisanPrimary ? input.magnitude * 2 : input.magnitude;
}

/**
 * Computes `BResult.contested` for a ballot-voted contest while guarding against false unopposed
 * markings:
 * - `true`: more named ballot candidates than `seatLimit`, OR a write-in won/displaced a seat.
 * - `null`: indeterminate — zero named ballot candidates, zero cast votes, unresolved tie at the
 *   seat cutoff, or write-in votes reaching the doubt threshold (>= 10% of cast votes, matching
 *   `UNLISTED_VOTES_IN_DOUBT_BP`).
 * - `false`: 1..`seatLimit` named ballot candidates with positive votes, no tie, no write-in
 *   winner/displacement, and write-in share below 10%.
 */
export function computeBallotContested(input: {
  readonly namedBallotCandidateCount: number;
  readonly seatLimit: number;
  readonly totalVotes: number;
  readonly totalWriteInVotes?: number;
  readonly writeInWonOrHeldSeat?: boolean;
  readonly hasCutoffTie?: boolean;
  /** When false, skip the 10% write-in share doubt check (keeps raw ballot-count semantics when write-in lost). */
  readonly checkWriteInShare?: boolean;
}): boolean | null {
  if (!Number.isInteger(input.seatLimit) || input.seatLimit < 1) {
    return null;
  }
  if (input.namedBallotCandidateCount > input.seatLimit) {
    return true;
  }
  if (input.writeInWonOrHeldSeat === true) {
    return true;
  }
  if (input.namedBallotCandidateCount <= 0) {
    return null;
  }
  if (input.hasCutoffTie === true) {
    return null;
  }
  if (input.totalVotes <= 0) {
    return null;
  }
  if (input.checkWriteInShare !== false) {
    const writeInVotes = Math.max(0, input.totalWriteInVotes ?? 0);
    if (writeInVotes * 10_000 >= input.totalVotes * UNLISTED_VOTES_IN_DOUBT_BP) {
      return null;
    }
  }
  return false;
}

export type RaceUnopposedStatus = 'no_vote' | 'unopposed_on_ballot' | 'contested' | 'indeterminate';

export type RaceUnopposedReason =
  | 'statutory_no_vote'
  | 'ballot_unopposed'
  | 'candidates_exceed_limit'
  | 'writein_winner_or_displacement'
  | 'writein_challenger_doubt'
  | 'missing_candidates'
  | 'unresolved_tie'
  | 'unofficial_or_partial'
  | 'zero_ballot_votes'
  | 'invalid_seat_limit'
  | 'retention_contest'
  | 'invalid_no_vote_proof';

export type RaceUnopposedClassification = {
  readonly status: RaceUnopposedStatus;
  /** True ONLY when certified and strictly proven unopposed (either `no_vote` or `unopposed_on_ballot`). */
  readonly unopposed: boolean;
  /** True ONLY when certified statutory `no_vote` proof confirms no ballot vote was held. */
  readonly noVoteHeld: boolean;
  readonly seatLimit: number | null;
  readonly reason: RaceUnopposedReason;
};

/**
 * Strict derivation-level classifier distinguishing certified cancelled/no-vote races, certified
 * unopposed-on-ballot races, contested races, and indeterminate races. Never marks a race
 * unopposed when returns are unofficial/partial, tied, missing candidates, zero-vote ballot
 * rows, or challenged/defeated by write-ins.
 */
export function classifyRaceUnopposed(input: {
  readonly state: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly seats: number | null;
  readonly candidates: readonly {
    readonly name: string;
    readonly votes: number;
    readonly winner: boolean;
    readonly writeIn?: boolean;
  }[];
  readonly totalVotes: number | null;
  readonly aggregateWriteInVotes?: number;
  readonly certified: boolean;
  readonly partialReturns?: boolean;
  readonly hasCutoffTie?: boolean;
  readonly writeInHeldSeat?: boolean;
  readonly noVote?: BResultNoVote | null;
  readonly sourceUrl?: string | null;
}): RaceUnopposedClassification {
  if (input.kind === 'retention') {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit: null,
      reason: 'retention_contest',
    };
  }
  if (input.seats === null || !Number.isInteger(input.seats) || input.seats < 1) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit: null,
      reason: 'invalid_seat_limit',
    };
  }

  const seatLimit = effectiveContestSeatLimit({
    state: input.state,
    kind: input.kind,
    party: input.party,
    magnitude: input.seats,
  });

  if (!input.certified || input.partialReturns === true) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'unofficial_or_partial',
    };
  }

  if (input.hasCutoffTie === true) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'unresolved_tie',
    };
  }

  // Statutory no-vote cancellation path (race cancelled / appointed in lieu without ballot votes).
  if (input.noVote !== undefined && input.noVote !== null) {
    const validProof = BResultNoVoteSchema.safeParse(input.noVote);
    const hasSafeSource =
      input.sourceUrl !== undefined &&
      input.sourceUrl !== null &&
      SafeUrlSchema.safeParse(input.sourceUrl).success;
    const aggregateWriteIn = input.aggregateWriteInVotes ?? 0;
    const validNoVote =
      validProof.success &&
      hasSafeSource &&
      (input.totalVotes === null || input.totalVotes === 0) &&
      aggregateWriteIn === 0 &&
      input.candidates.length >= 1 &&
      input.candidates.length <= validProof.data.seats &&
      input.candidates.every((c) => c.winner && c.votes === 0 && c.writeIn !== true);

    if (!validNoVote) {
      return {
        status: 'indeterminate',
        unopposed: false,
        noVoteHeld: false,
        seatLimit,
        reason: 'invalid_no_vote_proof',
      };
    }
    return {
      status: 'no_vote',
      unopposed: true,
      noVoteHeld: true,
      seatLimit,
      reason: 'statutory_no_vote',
    };
  }

  const ballotCandidates = input.candidates.filter((c) => c.writeIn !== true);
  const namedWriteIns = input.candidates.filter((c) => c.writeIn === true);
  const writeInWonOrHeld = input.writeInHeldSeat === true || namedWriteIns.some((c) => c.winner);

  if (ballotCandidates.length > seatLimit) {
    return {
      status: 'contested',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'candidates_exceed_limit',
    };
  }

  if (writeInWonOrHeld) {
    return {
      status: 'contested',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'writein_winner_or_displacement',
    };
  }

  if (ballotCandidates.length === 0) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'missing_candidates',
    };
  }

  const candidateSum = input.candidates.reduce((sum, c) => sum + c.votes, 0);
  const totalVotes = input.totalVotes ?? candidateSum + (input.aggregateWriteInVotes ?? 0);
  if (totalVotes <= 0) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'zero_ballot_votes',
    };
  }

  const namedWriteInVotes = namedWriteIns.reduce((sum, c) => sum + c.votes, 0);
  const inferredUnlistedVotes = Math.max(0, totalVotes - candidateSum);
  const totalWriteInVotes =
    namedWriteInVotes + Math.max(input.aggregateWriteInVotes ?? 0, inferredUnlistedVotes);

  if (totalWriteInVotes * 10_000 >= totalVotes * UNLISTED_VOTES_IN_DOUBT_BP) {
    return {
      status: 'indeterminate',
      unopposed: false,
      noVoteHeld: false,
      seatLimit,
      reason: 'writein_challenger_doubt',
    };
  }

  return {
    status: 'unopposed_on_ballot',
    unopposed: true,
    noVoteHeld: false,
    seatLimit,
    reason: 'ballot_unopposed',
  };
}

/**
 * Classifies an already-built `BResult` row using `classifyRaceUnopposed`.
 */
export function classifyBResultUnopposed(
  result: BResult,
  options?: {
    readonly state?: string;
    readonly seats?: number | null;
    readonly partialReturns?: boolean;
    readonly hasCutoffTie?: boolean;
  },
): RaceUnopposedClassification {
  const state = options?.state ?? result.office_key.slice(0, 2).toUpperCase();
  const candidates = result.candidates ?? [];
  const inferredSeats =
    options?.seats ??
    result.no_vote?.seats ??
    Math.max(1, candidates.filter((c) => c.winner).length);
  return classifyRaceUnopposed({
    state,
    kind: result.kind,
    party: result.party,
    seats: inferredSeats,
    candidates,
    totalVotes: result.total_votes,
    certified: result.certified,
    ...(options?.partialReturns === undefined ? {} : { partialReturns: options.partialReturns }),
    ...(options?.hasCutoffTie === undefined ? {} : { hasCutoffTie: options.hasCutoffTie }),
    ...(result.no_vote === undefined ? {} : { noVote: result.no_vote }),
    sourceUrl: result.source_url,
  });
}

// --- Structured `no_vote` Proof & BResult Emission Helpers --------------------------------------

function normalizeCheckedAt(raw: string): string {
  const trimmed = raw.trim();
  const m = ISO_TS_NO_MS_RE.exec(trimmed);
  return m?.[1] !== undefined ? `${m[1]}.000Z` : trimmed;
}

function normalizePartyKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === '' || cleaned === 'nonpartisan' || cleaned === 'np' || cleaned === 'none') {
    return null;
  }
  const map: Readonly<Record<string, string>> = {
    d: 'democratic',
    dem: 'democratic',
    democrat: 'democratic',
    democratic: 'democratic',
    r: 'republican',
    rep: 'republican',
    republican: 'republican',
    l: 'libertarian',
    lib: 'libertarian',
    libertarian: 'libertarian',
    g: 'green',
    grn: 'green',
    green: 'green',
    i: 'independent',
    ind: 'independent',
    independent: 'independent',
    npa: 'independent',
    unaffiliated: 'independent',
  };
  const candidate = map[cleaned] ?? cleaned.replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
  const parsed = PartySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function safeTurnoutClass(
  date: string,
  state: string,
  kind: ElectionKind,
  party: string | null,
): TurnoutClass {
  try {
    return classifyTurnout({
      date,
      state,
      kind,
      party,
      concurrentTopOffice: 'local',
    });
  } catch {
    if (kind === 'primary' || kind === 'primary_runoff') return 'primary';
    const month = Number(date.slice(5, 7));
    const year = Number(date.slice(0, 4));
    if (month === 11) {
      if (year % 4 === 0) return 'presidential_general';
      if (year % 2 === 0) return 'midterm_general';
      return 'odd_year_general';
    }
    return month >= 2 && month <= 6 ? 'spring_local' : 'standalone_local';
  }
}

/**
 * Validates and constructs a `BResultNoVote` object (`{ seats, law, law_url }`) when a statutory
 * citation is present. Returns `null` when the citation or seat count is missing/invalid.
 */
export function buildNoVoteProof(input: {
  readonly seats: number;
  readonly law: string | null | undefined;
  readonly lawUrl?: string | null | undefined;
}): BResultNoVote | null {
  const law = input.law?.replace(/\s+/gu, ' ').trim() ?? '';
  if (law === '' || !Number.isInteger(input.seats) || input.seats < 1) {
    return null;
  }
  const rawUrl = input.lawUrl?.trim() ?? '';
  const lawUrl = rawUrl !== '' && SafeUrlSchema.safeParse(rawUrl).success ? rawUrl : null;
  const parsed = BResultNoVoteSchema.safeParse({
    seats: input.seats,
    law: law.slice(0, 300),
    law_url: lawUrl,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Resolves the canonical statutory citation and statute URL from `data/unopposed-rules.csv` for
 * an off-ballot / cancelled-election race, falling back to an explicit `statutoryBasis` carried on
 * the notice when present. Returns `null` for Class C / D `writein_can_beat` offices unless an
 * explicit municipal-charter cancellation notice supplies its own verified charter citation.
 */
export function resolveNoVoteLawFromRules(
  rules: readonly UnopposedRuleRow[],
  input: {
    readonly state: string;
    readonly officeTypeId?: string | null;
    readonly officeTitle: string;
    readonly officeLevel?: UnopposedRuleOfficeLevel;
    readonly partisan?: boolean;
    readonly statutoryBasis?: string | null;
    readonly statutoryUrl?: string | null;
    readonly allowExplicitCharterOverride?: boolean;
  },
): { readonly law: string; readonly lawUrl: string | null } | null {
  const level =
    input.officeLevel ?? officeLevelFromTypeId(input.officeTypeId ?? '', input.officeTitle);
  const resolved = resolveUnopposedRule(rules, {
    state: input.state,
    officeLevel: level,
    ...(input.officeTypeId === undefined || input.officeTypeId === null
      ? {}
      : { officeTypeId: input.officeTypeId }),
    officeTitle: input.officeTitle,
    ...(input.partisan === undefined ? {} : { partisan: input.partisan }),
  });

  const explicitLaw = input.statutoryBasis?.replace(/\s+/gu, ' ').trim() ?? '';
  const explicitUrl =
    input.statutoryUrl !== undefined &&
    input.statutoryUrl !== null &&
    SafeUrlSchema.safeParse(input.statutoryUrl).success
      ? input.statutoryUrl
      : null;

  if (resolved.policy === 'off_ballot_declared' || resolved.policy === 'off_ballot_if_local_vote') {
    const law = explicitLaw !== '' ? explicitLaw : (resolved.statute ?? '');
    if (law.trim() === '') return null;
    const rawRuleUrl = resolved.matchedRule?.statute_url.trim() ?? '';
    const ruleUrl =
      rawRuleUrl !== '' && SafeUrlSchema.safeParse(rawRuleUrl).success ? rawRuleUrl : null;
    return { law, lawUrl: explicitUrl ?? ruleUrl };
  }

  if (input.allowExplicitCharterOverride === true && explicitLaw !== '') {
    return { law: explicitLaw, lawUrl: explicitUrl };
  }

  return null;
}

export type EmitNoVoteResultInput = {
  readonly state: string;
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly kind?: Exclude<ElectionKind, 'retention'>;
  readonly party?: string | null;
  readonly seats: number;
  readonly winners: readonly {
    readonly name: string;
    readonly party?: string | null;
  }[];
  readonly law: string;
  readonly lawUrl?: string | null;
  readonly sourceUrl: string;
  readonly checkedAt: string;
  readonly certified?: boolean;
  readonly sourceKey?: string;
};

export type EmitNoVoteResultOutcome =
  | { readonly ok: true; readonly row: BResult }
  | {
      readonly ok: false;
      readonly reason:
        | 'not_certified'
        | 'invalid_election_date'
        | 'invalid_source_url'
        | 'missing_law_proof'
        | 'no_winners'
        | 'exceeds_seats'
        | 'pii_or_suspicious_name'
        | 'schema_invalid';
    };

/**
 * Structured `no_vote` BResult emission helper for cancelled-election and appointment-in-lieu
 * readers (CA CFMR009 / Elec. Code 10515 / Educ. Code 5328, TX Form 13 cancellation orders, CO
 * cancelled-election notices, OK unopposed certificates, MD cancelled municipal notices, AZ
 * cancellation resolutions, etc.).
 *
 * Guarantees:
 * - Refuses uncertified rows, missing statutory citations, invalid source URLs, empty winner
 *   lists, winner counts exceeding open seats, or PII/suspicious winner names.
 * - Never fabricates vote counts (`total_votes: null`, `winner_votes: null`, `margin_votes: null`,
 *   candidate `votes: 0`, `winner: true`).
 * - Attaches validated `no_vote: { seats, law, law_url }` matching `results.no_vote`.
 */
export function buildNoVoteResult(input: EmitNoVoteResultInput): EmitNoVoteResultOutcome {
  if (input.certified === false) {
    return { ok: false, reason: 'not_certified' };
  }
  if (!ISO_DATE_RE.test(input.electionDate)) {
    return { ok: false, reason: 'invalid_election_date' };
  }
  if (!SafeUrlSchema.safeParse(input.sourceUrl).success) {
    return { ok: false, reason: 'invalid_source_url' };
  }
  const noVote = buildNoVoteProof({
    seats: input.seats,
    law: input.law,
    lawUrl: input.lawUrl ?? null,
  });
  if (noVote === null) {
    return { ok: false, reason: 'missing_law_proof' };
  }

  // Deduplicate winners deterministically by lowercased trimmed name.
  const deduped = new Map<string, { readonly name: string; readonly party: string | null }>();
  for (const w of input.winners) {
    const cleanName = w.name.replace(/\s+/gu, ' ').trim();
    if (
      cleanName === '' ||
      looksPersonal(cleanName) ||
      containsPii(cleanName) ||
      suspiciousWinnerReason(cleanName) !== null
    ) {
      return { ok: false, reason: 'pii_or_suspicious_name' };
    }
    const key = cleanName.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, { name: cleanName, party: normalizePartyKey(w.party) });
    }
  }

  if (deduped.size === 0) {
    return { ok: false, reason: 'no_winners' };
  }
  if (deduped.size > noVote.seats) {
    return { ok: false, reason: 'exceeds_seats' };
  }

  const kind: Exclude<ElectionKind, 'retention'> = input.kind ?? 'general';
  const party =
    kind === 'primary' || kind === 'primary_runoff' ? normalizePartyKey(input.party) : null;
  const sourceKey =
    input.sourceKey ?? `${input.officeSlug}|${input.electionDate}|${kind}|${party ?? ''}`;
  const candidates = [...deduped.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((c) => ({
      name: c.name,
      party: c.party,
      votes: 0,
      winner: true,
    }));

  const parsed = BResultSchema.safeParse({
    source_key: sourceKey,
    office_key: input.officeSlug,
    election_key: null,
    election_date: input.electionDate,
    kind,
    party,
    turnout_class: safeTurnoutClass(input.electionDate, input.state, kind, party),
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    contested: false,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates,
    certified: true,
    source_url: input.sourceUrl,
    checked_at: normalizeCheckedAt(input.checkedAt),
    no_vote: noVote,
  });
  if (!parsed.success) {
    return { ok: false, reason: 'schema_invalid' };
  }
  return { ok: true, row: parsed.data };
}

/**
 * Converts a batch of office-matched `UnopposedWinnerRecord` items from any unopposed /
 * cancelled-election reader into structured `no_vote` `BResult` rows grouped by
 * `(officeSlug, electionDate, kind, party)`.
 */
export function emitNoVoteResultsFromWinners(input: {
  readonly state: string;
  readonly entries: readonly {
    readonly officeSlug: string;
    readonly seats: number;
    readonly winner: UnopposedWinnerRecord;
    readonly kind?: Exclude<ElectionKind, 'retention'>;
    readonly lawUrl?: string | null;
  }[];
  readonly checkedAt: string;
  readonly rules?: readonly UnopposedRuleRow[];
}): {
  readonly results: readonly BResult[];
  readonly skipped: readonly { readonly officeSlug: string; readonly reason: string }[];
} {
  type Group = {
    readonly officeSlug: string;
    readonly electionDate: string;
    readonly kind: Exclude<ElectionKind, 'retention'>;
    readonly party: string | null;
    readonly seats: number;
    readonly sourceUrl: string;
    readonly law: string;
    readonly lawUrl: string | null;
    readonly winners: { readonly name: string; readonly party: string | null }[];
  };

  const groups = new Map<string, Group>();
  const skipped: { readonly officeSlug: string; readonly reason: string }[] = [];

  for (const entry of input.entries) {
    const { winner } = entry;
    if (winner.electionDate === null || !ISO_DATE_RE.test(winner.electionDate)) {
      skipped.push({ officeSlug: entry.officeSlug, reason: 'invalid_election_date' });
      continue;
    }
    const kind: Exclude<ElectionKind, 'retention'> = entry.kind ?? 'general';
    const party =
      kind === 'primary' || kind === 'primary_runoff' ? normalizePartyKey(winner.party) : null;

    let law = winner.statutoryBasis?.trim() ?? '';
    let lawUrl: string | null = entry.lawUrl ?? null;
    if ((law === '' || lawUrl === null) && input.rules !== undefined) {
      const fromRules = resolveNoVoteLawFromRules(input.rules, {
        state: input.state,
        officeTitle: winner.officeTitle,
        statutoryBasis: winner.statutoryBasis,
        statutoryUrl: lawUrl,
        allowExplicitCharterOverride: winner.sourceFormat === 'md-municipal-cancellation',
      });
      if (fromRules !== null) {
        if (law === '') law = fromRules.law;
        lawUrl ??= fromRules.lawUrl;
      }
    }

    const groupKey = `${entry.officeSlug}|${winner.electionDate}|${kind}|${party ?? ''}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = {
        officeSlug: entry.officeSlug,
        electionDate: winner.electionDate,
        kind,
        party,
        seats: Math.max(1, entry.seats),
        sourceUrl: winner.sourceUrl,
        law,
        lawUrl,
        winners: [],
      };
      groups.set(groupKey, group);
    }
    group.winners.push({ name: winner.candidateName, party: winner.party });
  }

  const results: BResult[] = [];
  for (const group of groups.values()) {
    const built = buildNoVoteResult({
      state: input.state,
      officeSlug: group.officeSlug,
      electionDate: group.electionDate,
      kind: group.kind,
      party: group.party,
      seats: group.seats,
      winners: group.winners,
      law: group.law,
      lawUrl: group.lawUrl,
      sourceUrl: group.sourceUrl,
      checkedAt: input.checkedAt,
      certified: true,
    });
    if (built.ok) {
      results.push(built.row);
    } else {
      skipped.push({ officeSlug: group.officeSlug, reason: built.reason });
    }
  }

  return { results, skipped };
}

// Unified off-ballot and uncontested winner writer for Stage 10a (`s10-derive`).
//
// Converts verified unopposed/cancelled-election and NY Election Law § 6-160(2) party-position
// winners into schema-validated certified `BResult` rows that flow directly into `deriveHolders`.
// Enforces all safety rails:
//   - Unique, non-placeholder office matching (never guesses across ambiguous offices)
//   - Shared winner-guard checks (no digits, `#`, `precinct`, page furniture, or county-scoped repeats)
//   - Strict PII refusal on winner names
//   - Certified-ballot precedence (a contested `s07-results` row always overrides an off-ballot row)
//   - Never fabricates vote counts (`total_votes: null`, `winner_votes: null`, `margin_votes: null`)
import { BResultSchema, PartySchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { BOffice, BResult, ElectionKind } from '@citizenrun/shared';
import { classifyTurnout } from '@citizenrun/rules';
import {
  containsPii,
  normalizeContestKey,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import type { UnopposedWinnerRecord } from '../../sources/state-local-rosters/unopposed-winners.ts';
import { resultSourceKey } from '../../sources/state-results/aggregate.ts';
import {
  normalizeWinnerKey,
  normalizeWinnerScope,
  repeatedScopedWinners,
  suspiciousWinnerReason,
} from '../../sources/state-results/winner-guard.ts';

export type UnifiedWinnerInput = {
  /** Verified office slug when pre-resolved by an adapter; otherwise matched uniquely by title/seat. */
  readonly officeSlug?: string | null;
  readonly winner: UnopposedWinnerRecord;
  readonly kind?: ElectionKind;
  /** Whether the off-ballot source is an official certified record (defaults to `false`; must be explicitly `true`). */
  readonly certified?: boolean;
  readonly dataset?: string;
  /** Statutory basis for declaring the winner without a vote. */
  readonly noVote?: {
    readonly seats: number;
    readonly law: string;
    readonly lawUrl?: string | null;
  } | null;
};

export type WinnerWriterSkipReason =
  | 'unmatched_or_ambiguous_office'
  | 'placeholder_office'
  | 'county_mismatch'
  | 'missing_election_date'
  | 'unsafe_source_url'
  | 'pii_in_winner_name'
  | 'suspicious_winner_name'
  | 'repeated_scoped_winner'
  | 'ballot_result_precedence'
  | 'exceeds_office_seats';

export type SkippedUnifiedWinner = {
  readonly candidateName: string;
  readonly officeTitle: string;
  readonly reason: WinnerWriterSkipReason;
};

export type MergedWinnerResults = {
  /** Combined results list (original `s07-results` rows plus accepted unified off-ballot rows). */
  readonly results: readonly BResult[];
  /** Newly emitted certified `BResult` rows produced by the unified winner writer. */
  readonly added: readonly BResult[];
  /** Refused or shadowed winner inputs with explicit safety reasons. */
  readonly skipped: readonly SkippedUnifiedWinner[];
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function normalizePartyKey(raw: string | null): string | null {
  if (raw === null || raw.trim() === '') return null;
  const candidate = raw.trim().toLowerCase().replace(/\s+/gu, '-');
  const parsed = PartySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function normalizeCountyKey(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return normalizeContestKey(raw)
    .replace(/\b(?:county|parish|borough)\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function countiesConflict(
  winnerCounty: string | null | undefined,
  officeCounty: string | null | undefined,
): boolean {
  const w = normalizeCountyKey(winnerCounty);
  const o = normalizeCountyKey(officeCounty);
  return w !== '' && o !== '' && w !== o;
}

function matchUniqueOffice(
  winner: UnopposedWinnerRecord,
  offices: readonly BOffice[],
  jurisdictionNames?: ReadonlyMap<string, string>,
  jurisdictionCounties?: ReadonlyMap<string, string>,
):
  | { readonly office: BOffice }
  | { readonly reason: 'unmatched_or_ambiguous_office' | 'placeholder_office' } {
  const targetTitle = normalizeContestKey(winner.officeTitle);
  const targetSeat = winner.seat ? normalizeContestKey(winner.seat) : '';
  const targetJuris = winner.jurisdiction ? normalizeContestKey(winner.jurisdiction) : '';
  const targetCounty = normalizeCountyKey(winner.county);

  const candidates = offices.filter((office) => {
    if (targetCounty !== '') {
      const officeCounty = jurisdictionCounties?.get(office.jurisdiction_key);
      if (countiesConflict(winner.county, officeCounty)) return false;
    }
    const officeTitle = normalizeContestKey(office.title);
    const titleMatches =
      officeTitle === targetTitle ||
      (targetSeat !== '' && officeTitle.includes(targetTitle) && officeTitle.includes(targetSeat));
    if (!titleMatches) return false;
    if (targetJuris === '') return true;
    const unitName = jurisdictionNames?.get(office.jurisdiction_key);
    if (unitName !== undefined && normalizeContestKey(unitName) === targetJuris) return true;
    return officeTitle.includes(targetJuris);
  });

  if (candidates.length !== 1 || candidates[0] === undefined) {
    return { reason: 'unmatched_or_ambiguous_office' };
  }
  if (candidates[0].placeholder) {
    return { reason: 'placeholder_office' };
  }
  return { office: candidates[0] };
}

function inferKind(input: UnifiedWinnerInput): ElectionKind {
  if (input.kind !== undefined) return input.kind;
  if (input.winner.statusFlag === 'DEEMED_ELECTED_NY_6_160') return 'primary';
  return 'general';
}

function safeTurnoutClass(
  date: string,
  state: string,
  kind: ElectionKind,
  party: string | null,
): BResult['turnout_class'] {
  try {
    return classifyTurnout({
      date,
      state,
      kind,
      party,
      concurrentTopOffice: 'local',
    });
  } catch {
    return kind === 'primary' ? 'primary' : 'odd_year_general';
  }
}

/**
 * Validates and merges verified off-ballot/uncontested winners into Stage 10a's results stream
 * before `deriveHolders` executes. Guarantees ballot precedence, winner-guard checks, seat-cap
 * refusal, and zero fabricated vote totals.
 */
export function mergeUnifiedWinnersIntoResults(input: {
  readonly state: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly winners: readonly UnifiedWinnerInput[];
  readonly checkedAt: string;
  readonly jurisdictionNames?: ReadonlyMap<string, string>;
  readonly jurisdictionCounties?: ReadonlyMap<string, string>;
}): MergedWinnerResults {
  if (input.winners.length === 0) {
    return { results: input.results, added: [], skipped: [] };
  }

  const officeBySlug = new Map<string, BOffice>();
  for (const office of input.offices) {
    officeBySlug.set(office.slug, office);
  }

  // Track every existing s07-results contest (both exact key and certified office+date+kind).
  const existingKeys = new Set<string>();
  const existingOfficeDates = new Set<string>();
  for (const row of input.results) {
    existingKeys.add(row.source_key);
    existingOfficeDates.add(`${row.office_key}|${row.election_date}|${row.kind}`);
  }

  type ResolvedCandidate = {
    readonly office: BOffice;
    readonly date: string;
    readonly kind: ElectionKind;
    readonly party: string | null;
    readonly sourceKey: string;
    readonly scopeKey: string;
    readonly item: UnifiedWinnerInput;
  };

  const skipped: SkippedUnifiedWinner[] = [];
  const resolved: ResolvedCandidate[] = [];

  for (const item of input.winners) {
    const { winner } = item;
    if (winner.electionDate === null || !ISO_DATE_RE.test(winner.electionDate)) {
      skipped.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        reason: 'missing_election_date',
      });
      continue;
    }
    if (!SafeUrlSchema.safeParse(winner.sourceUrl).success) {
      skipped.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        reason: 'unsafe_source_url',
      });
      continue;
    }
    if (looksPersonal(winner.candidateName) || containsPii(winner.candidateName)) {
      skipped.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        reason: 'pii_in_winner_name',
      });
      continue;
    }
    if (suspiciousWinnerReason(winner.candidateName) !== null) {
      skipped.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        reason: 'suspicious_winner_name',
      });
      continue;
    }

    let office: BOffice | null = null;
    if (item.officeSlug !== undefined && item.officeSlug !== null && item.officeSlug !== '') {
      const direct = officeBySlug.get(item.officeSlug);
      if (direct === undefined) {
        skipped.push({
          candidateName: winner.candidateName,
          officeTitle: winner.officeTitle,
          reason: 'unmatched_or_ambiguous_office',
        });
        continue;
      }
      if (direct.placeholder) {
        skipped.push({
          candidateName: winner.candidateName,
          officeTitle: winner.officeTitle,
          reason: 'placeholder_office',
        });
        continue;
      }
      const directCounty = input.jurisdictionCounties?.get(direct.jurisdiction_key);
      if (countiesConflict(winner.county, directCounty)) {
        skipped.push({
          candidateName: winner.candidateName,
          officeTitle: winner.officeTitle,
          reason: 'county_mismatch',
        });
        continue;
      }
      office = direct;
    } else {
      const matched = matchUniqueOffice(
        winner,
        input.offices,
        input.jurisdictionNames,
        input.jurisdictionCounties,
      );
      if ('reason' in matched) {
        skipped.push({
          candidateName: winner.candidateName,
          officeTitle: winner.officeTitle,
          reason: matched.reason,
        });
        continue;
      }
      office = matched.office;
    }

    const kind = inferKind(item);
    const party =
      kind === 'primary' || kind === 'primary_runoff' ? normalizePartyKey(winner.party) : null;
    const sourceKey = resultSourceKey(office.slug, winner.electionDate, kind, party);

    // Certified/contested ballot results always take precedence over off-ballot derivations.
    if (
      existingKeys.has(sourceKey) ||
      existingOfficeDates.has(`${office.slug}|${winner.electionDate}|${kind}`)
    ) {
      skipped.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        reason: 'ballot_result_precedence',
      });
      continue;
    }

    const scopeKey =
      winner.jurisdiction !== null && winner.jurisdiction.trim() !== ''
        ? winner.jurisdiction
        : office.jurisdiction_key;

    resolved.push({
      office,
      date: winner.electionDate,
      kind,
      party,
      sourceKey,
      scopeKey,
      item,
    });
  }

  // Group by sourceKey so multi-seat uncontested contests emit one combined BResult row.
  const grouped = new Map<string, ResolvedCandidate[]>();
  for (const entry of resolved) {
    const list = grouped.get(entry.sourceKey) ?? [];
    list.push(entry);
    grouped.set(entry.sourceKey, list);
  }

  // Enforce county/jurisdiction-scoped repeated winner guard across distinct offices.
  const repeatedByScope = repeatedScopedWinners(
    [...grouped.values()].map((entries) => {
      const first = entries[0] as ResolvedCandidate;
      return {
        contestKey: first.office.slug,
        scopeKey: first.scopeKey,
        winners: entries.map((e) => e.item.winner.candidateName),
      };
    }),
  );

  const added: BResult[] = [];
  for (const entries of grouped.values()) {
    const first = entries[0];
    if (first === undefined) continue;

    // Deduplicate identical winner names within the same contest key.
    const uniqueByName = new Map<string, ResolvedCandidate>();
    for (const entry of entries) {
      uniqueByName.set(normalizeWinnerKey(entry.item.winner.candidateName), entry);
    }
    const deduped = [...uniqueByName.values()];

    // Refuse if any winner trips the county-scoped repeated-winner guard.
    const scopeFlagged = repeatedByScope.get(normalizeWinnerScope(first.scopeKey));
    if (
      scopeFlagged !== undefined &&
      deduped.some((e) => scopeFlagged.has(normalizeWinnerKey(e.item.winner.candidateName)))
    ) {
      for (const entry of deduped) {
        skipped.push({
          candidateName: entry.item.winner.candidateName,
          officeTitle: entry.item.winner.officeTitle,
          reason: 'repeated_scoped_winner',
        });
      }
      continue;
    }

    // Refuse if winner count exceeds known office seat count (preserve seat-cap safety rail).
    if (first.office.seats >= 1 && deduped.length > first.office.seats) {
      for (const entry of deduped) {
        skipped.push({
          candidateName: entry.item.winner.candidateName,
          officeTitle: entry.item.winner.officeTitle,
          reason: 'exceeds_office_seats',
        });
      }
      continue;
    }

    const noVoteLaw = (first.item.noVote?.law ?? first.item.winner.statutoryBasis ?? '').trim();
    const rawLawUrl = first.item.noVote?.lawUrl ?? null;
    const noVoteLawUrl =
      rawLawUrl !== null && SafeUrlSchema.safeParse(rawLawUrl).success ? rawLawUrl : null;
    const contestSeats = first.item.noVote?.seats ?? first.item.winner.magnitude;
    const cappedContestSeats =
      first.office.seats >= 1 ? Math.min(contestSeats, first.office.seats) : contestSeats;
    const noVoteSeats = Math.max(cappedContestSeats, deduped.length);
    const noVote =
      noVoteLaw !== ''
        ? {
            seats: noVoteSeats,
            law: noVoteLaw.slice(0, 300),
            law_url: noVoteLawUrl,
          }
        : undefined;

    const row = BResultSchema.parse({
      source_key: first.sourceKey,
      office_key: first.office.slug,
      election_key: null,
      election_date: first.date,
      kind: first.kind,
      party: first.party,
      turnout_class: safeTurnoutClass(first.date, input.state, first.kind, first.party),
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      candidates: deduped
        .sort((a, b) => a.item.winner.candidateName.localeCompare(b.item.winner.candidateName))
        .map((entry) => ({
          name: entry.item.winner.candidateName,
          party: normalizePartyKey(entry.item.winner.party),
          votes: 0,
          winner: true,
        })),
      certified: deduped.every((entry) => entry.item.certified === true),
      source_url: first.item.winner.sourceUrl,
      checked_at: input.checkedAt,
      ...(noVote === undefined ? {} : { no_vote: noVote }),
    });
    added.push(row);
  }

  return {
    results: [...input.results, ...added],
    added,
    skipped,
  };
}

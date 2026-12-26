// A state export's contest tally to one B-results row (PIPE-results-money steps 4 and 5, as
// PIPE-results-state applies them): winners by votes then name, a tie at the last winning
// place skips the contest, aggregated write-in lines count only in the total.
import { BResultSchema } from '@citizenrun/shared';
import type { BResult, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import { filingParty } from '../../filings/status-map.ts';
import { MAX_CANDIDATES, nameRole } from '../../stages/s07-results-aggregate.ts';
import { parseSeatCountFromTitle } from './read.ts';
import { isJointGovernorTicketContest, splitJointGovernorTally } from './ticket-split.ts';
import type { ContestTally, ResultsState } from './types.ts';

/** Arkansas local office types that require a strict majority (>50%) in a November general election or go to a December runoff (Ark. Code § 7-5-106). */
const AR_LOCAL_MAJORITY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-assessor',
  'county-treasurer',
  'county-commission',
  'county-row-other',
  'township-officer',
  'mayor',
  'city-council',
  'city-officer',
]);

/**
 * True when a contest requires a strict majority (>50% of votes cast) to name an outright winner
 * rather than advancing to a runoff. Currently covers Arkansas county, township, and municipal
 * November general elections (Ark. Code § 7-5-106).
 */
export function requiresMajorityWinner(
  state: ResultsState,
  electionDate: string,
  kind: ElectionKind,
  officeTypeId: string | undefined,
): boolean {
  return (
    state === 'AR' &&
    kind === 'general' &&
    electionDate.slice(5, 7) === '11' &&
    officeTypeId !== undefined &&
    AR_LOCAL_MAJORITY_OFFICE_TYPES.has(officeTypeId)
  );
}

/** Export-only non-vote lines matched as whole labels only, never substrings of candidate names. */
const EXPORT_NON_VOTE_LINE = /^(?:rejected|invalid) write[- ]?ins?$/iu;

/** A state export's own write-in lines with no person's name: `Write-In (Miscellaneous)`, `Miscellaneous (Write-In)`, `Unassigned write-ins`, `Write-in Votes`. */
const EXPORT_WRITEIN_LINE =
  /^(?:write-in \(.*\)|miscellaneous \(write-in\)|unassigned write[- ]?ins?|write[- ]?in votes?)$/iu;

/**
 * How a choice of an export is counted: a non-vote marker (never counted), an aggregated write-in
 * line (counted in the total only, never a candidate), or a candidate.
 */
export function choiceRole(choice: string): 'candidate' | 'non_vote' | 'aggregate_writein' {
  const trimmed = choice.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (EXPORT_NON_VOTE_LINE.test(trimmed)) {
    return 'non_vote';
  }
  const base = nameRole(trimmed);
  if (base !== 'candidate') {
    return base;
  }
  if (EXPORT_WRITEIN_LINE.test(trimmed)) {
    return 'aggregate_writein';
  }
  return 'candidate';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The source key of a result: `<office slug>|<YYYY-MM-DD>|<kind>|<party or empty>` (PIPE-results-state). */
export function resultSourceKey(
  officeSlug: string,
  electionDate: string,
  kind: ElectionKind,
  party: string | null,
): string {
  return `${officeSlug}|${electionDate}|${kind}|${party ?? ''}`;
}

/** The kinds whose results carry a party: a party primary and its runoff. */
const PARTY_KINDS: ReadonlySet<ElectionKind> = new Set(['primary', 'primary_runoff']);

/** Contest headings that identify one specific seat on a multi-member board (never board-wide). */
const SINGLE_SEAT_CONTEST_TITLE =
  /\b(?:term\s+commencing|unexpired\s+term|full\s+term\s+commencing)\b/iu;

export type ParsedContestTerm = {
  readonly kind: 'full' | 'short';
  readonly years: number | null;
  readonly start: string | null;
  readonly end: string | null;
};

const TERM_NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  eight: 8,
};

const BALLOT_MEASURE_TITLE_RE =
  /\b(?:tax|levy|bond|question|shall|referendum|amendment|proposition)\b/iu;
const TERM_YEARS_RE =
  /\b(\d{1,2}|one|two|three|four|five|six|eight)[- ]*(?:\(\d\)[- ]*)?(?:year|yr)s?\b/iu;
const SHORT_TERM_RE =
  /\b(?:unexp\w*|partial|short|remainder|to fill (?:a |the )?vacancy|balance of)\b|\bUTE\b/iu;
const TERM_END_DATE_RE =
  /(?:ending|expir\w*|ends|\bUTE)\s*(?:on\s*)?(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})/iu;
const TERM_START_DATE_RE =
  /(?:commencing|beginning|\bFTC)\s*(?:on\s*)?(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})/iu;
const FULL_TERM_LABEL_RE = /\bfull\s+term\b/iu;

function parseSlashIsoDate(match: RegExpExecArray | null): string | null {
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const yearRaw = Number(match[3]);
  const year = match[3].length === 2 ? 2000 + yearRaw : yearRaw;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Extracts explicit term metadata printed in a contest title (e.g. `4-YEAR TERM`, `2-YEAR
 * UNEXPIRED TERM`, `Full Term Commencing 1/1/2026`, `Partial Term Ending 1/1/2027`). Returns
 * `null` for ballot measures or titles that state no term details; never guesses.
 */
export function parseContestTermFromTitle(title: string): ParsedContestTerm | null {
  if (BALLOT_MEASURE_TITLE_RE.test(title)) return null;
  const yearsMatch = TERM_YEARS_RE.exec(title);
  let years: number | null = null;
  if (yearsMatch?.[1]) {
    const raw = yearsMatch[1].toLowerCase();
    years = TERM_NUMBER_WORDS[raw] ?? Number(raw);
    if (!Number.isInteger(years) || years < 1 || years > 15) return null;
  }
  const start = parseSlashIsoDate(TERM_START_DATE_RE.exec(title));
  const end = parseSlashIsoDate(TERM_END_DATE_RE.exec(title));
  const isShort = SHORT_TERM_RE.test(title);
  if (
    years === null &&
    start === null &&
    end === null &&
    !isShort &&
    !FULL_TERM_LABEL_RE.test(title)
  ) {
    return null;
  }
  return {
    kind: isShort ? 'short' : 'full',
    years,
    start,
    end,
  };
}

/**
 * Resolves how many seats a contest fills, without guessing on multi-seat boards:
 * 1. Positive `tally.magnitude` read from the export's vote-for field
 * 2. Seat count embedded in the contest title
 * 3. Explicit single-seat term qualifier in the contest title (`Term Commencing`, `Unexpired Term`)
 * 4. `seatsUpNext` from expanded schedule metadata
 * 5. Full office seat count ONLY when the office has exactly 1 seat
 * Otherwise returns `null` so no candidate is falsely marked as a winner.
 */
export function resolveContestMagnitude(input: {
  readonly tally: Pick<ContestTally, 'contestName' | 'magnitude'>;
  readonly seatsUpNext: number | null | undefined;
  readonly officeSeats: number | null | undefined;
}): number | null {
  if (input.tally.magnitude !== null && input.tally.magnitude >= 1) {
    return input.tally.magnitude;
  }
  const fromTitle = parseSeatCountFromTitle(input.tally.contestName);
  if (fromTitle !== null && fromTitle >= 1) {
    return fromTitle;
  }
  if (SINGLE_SEAT_CONTEST_TITLE.test(input.tally.contestName)) {
    return 1;
  }
  if (input.seatsUpNext !== null && input.seatsUpNext !== undefined && input.seatsUpNext >= 1) {
    return input.seatsUpNext;
  }
  if (input.officeSeats === 1) {
    return 1;
  }
  return null;
}

export function tallyToResult(input: {
  readonly tally: ContestTally;
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly magnitude: number | null;
  readonly electionKey: string | null;
  readonly turnoutClass: TurnoutClass;
  readonly certified: boolean;
  readonly sourceUrl: string;
  readonly checkedAt: string;
  /** When true on a single-seat contest, a winner must exceed 50% of total votes cast; otherwise no winner is marked. */
  readonly requireMajority?: boolean;
}):
  | BResult
  | {
      readonly skipped: 'too_many_candidates' | 'tie' | 'unsplit_ticket' | 'unopposed_invalid';
    } {
  let effectiveTally = input.tally;
  if (isJointGovernorTicketContest(input.tally.contestName)) {
    const split = splitJointGovernorTally(input.tally);
    if (split.status === 'refused') {
      return { skipped: 'unsplit_ticket' };
    }
    if (split.status === 'split') {
      if (input.officeSlug.includes('lieutenant-governor')) {
        if (split.lieutenantGovernorTally === null) {
          return { skipped: 'unsplit_ticket' };
        }
        effectiveTally = split.lieutenantGovernorTally;
      } else {
        effectiveTally = split.governorTally;
      }
    }
  }
  const magnitude = input.magnitude !== null && input.magnitude >= 1 ? input.magnitude : null;
  if (effectiveTally.unopposedNoVotes === true) {
    if (
      magnitude === null ||
      effectiveTally.writeInTotal > 0 ||
      effectiveTally.candidates.length === 0 ||
      effectiveTally.candidates.length > magnitude ||
      effectiveTally.candidates.length > MAX_CANDIDATES ||
      effectiveTally.candidates.some((c) => c.writeIn || c.votes !== 0 || c.isWinner !== true)
    ) {
      return { skipped: 'unopposed_invalid' };
    }
    const party = PARTY_KINDS.has(input.kind) ? input.party : null;
    const winners = effectiveTally.candidates
      .map((candidate) => ({
        name: candidate.name,
        party: filingParty(candidate.partyText),
        votes: 0,
        winner: true,
      }))
      .sort((a, b) => byteOrder(a.name, b.name));
    return BResultSchema.parse({
      source_key: resultSourceKey(input.officeSlug, input.electionDate, input.kind, party),
      office_key: input.officeSlug,
      election_key: input.electionKey,
      election_date: input.electionDate,
      kind: input.kind,
      party,
      turnout_class: input.turnoutClass,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      candidates: winners,
      certified: input.certified,
      source_url: input.sourceUrl,
      checked_at: input.checkedAt,
    });
  }
  const order = effectiveTally.candidates
    .map((candidate) => ({
      name: candidate.name,
      party: filingParty(candidate.partyText),
      votes: candidate.votes,
      writeIn: candidate.writeIn,
    }))
    .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
  const party = PARTY_KINDS.has(input.kind) ? input.party : null;
  const total =
    order.reduce((sum, candidate) => sum + candidate.votes, 0) + effectiveTally.writeInTotal;
  if (magnitude === null) {
    const listed = order
      .filter((candidate) => !candidate.writeIn)
      .map((candidate) => ({
        name: candidate.name,
        party: candidate.party,
        votes: candidate.votes,
        winner: false,
      }));
    if (listed.length > MAX_CANDIDATES) {
      return { skipped: 'too_many_candidates' };
    }
    return BResultSchema.parse({
      source_key: resultSourceKey(input.officeSlug, input.electionDate, input.kind, party),
      office_key: input.officeSlug,
      election_key: input.electionKey,
      election_date: input.electionDate,
      kind: input.kind,
      party,
      turnout_class: input.turnoutClass,
      total_votes: total,
      winner_votes: null,
      margin_votes: null,
      contested: null,
      candidates: listed,
      certified: input.certified,
      source_url: input.sourceUrl,
      checked_at: input.checkedAt,
    });
  }
  type RankedEntry =
    | {
        readonly kind: 'candidate';
        readonly votes: number;
        readonly index: number;
        readonly name: string;
      }
    | { readonly kind: 'aggregate_writein'; readonly votes: number };

  const ranked: RankedEntry[] = order.map((candidate, index) => ({
    kind: 'candidate',
    votes: candidate.votes,
    index,
    name: candidate.name,
  }));
  if (input.tally.writeInTotal > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: input.tally.writeInTotal });
  }
  ranked.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes;
    if (a.kind === 'aggregate_writein' && b.kind !== 'aggregate_writein') return -1;
    if (b.kind === 'aggregate_writein' && a.kind !== 'aggregate_writein') return 1;
    if (a.kind === 'candidate' && b.kind === 'candidate') return byteOrder(a.name, b.name);
    return 0;
  });

  // Connecticut Registrars of Voters (Conn. Gen. Stat. § 9-190): each municipality elects two
  // registrars from distinct political parties, and each major party (Democratic and Republican)
  // retains a registrar even when a minor-party candidate finishes ahead of it.
  const isCtRegistrarGeneral =
    input.officeSlug.startsWith('ct-registrar-of-voters-') &&
    input.kind === 'general' &&
    magnitude === 2;

  if (isCtRegistrarGeneral) {
    const positive = ranked.filter((entry) => entry.votes > 0);
    const partyOf = (entry: RankedEntry): string | null =>
      entry.kind === 'candidate' ? (order[entry.index]?.party ?? null) : null;
    const winningIndices = new Set<number>();
    let writeInWonSeat = false;

    const first = positive[0];
    if (first !== undefined) {
      const tiedFirst = positive.filter((e) => e.votes === first.votes);
      if (tiedFirst.length > 2) {
        return { skipped: 'tie' };
      }
      if (tiedFirst.length === 2) {
        const [firstTied, secondTied] = tiedFirst;
        if (firstTied === undefined || secondTied === undefined) {
          return { skipped: 'tie' };
        }
        const p0 = partyOf(firstTied);
        const p1 = partyOf(secondTied);
        if (p0 !== null && p0 === p1) {
          return { skipped: 'tie' };
        }
        for (const entry of tiedFirst) {
          if (entry.kind === 'aggregate_writein') writeInWonSeat = true;
          else winningIndices.add(entry.index);
        }
      } else {
        if (first.kind === 'aggregate_writein') writeInWonSeat = true;
        else winningIndices.add(first.index);
        const firstParty = partyOf(first);
        const distinctPool = positive
          .slice(1)
          .filter((entry) => firstParty === null || partyOf(entry) !== firstParty);
        const second = distinctPool[0];
        if (second !== undefined) {
          const tiedSecond = distinctPool.filter((e) => e.votes === second.votes);
          if (tiedSecond.length > 1) {
            return { skipped: 'tie' };
          }
          if (second.kind === 'aggregate_writein') writeInWonSeat = true;
          else winningIndices.add(second.index);
        }
      }

      // Conn. Gen. Stat. § 9-190 proviso: if a major party (Democratic or Republican) fielded a
      // candidate with votes and was displaced by a third-party candidate, that major party's
      // highest vote-getter is also elected.
      const electedParties = new Set<string>();
      for (const idx of winningIndices) {
        const p = order[idx]?.party;
        if (p !== null && p !== undefined) electedParties.add(p);
      }
      for (const majorParty of ['democratic', 'republican'] as const) {
        if (electedParties.has(majorParty)) continue;
        const partyCandidates = positive.filter(
          (entry): entry is Extract<RankedEntry, { kind: 'candidate' }> =>
            entry.kind === 'candidate' && order[entry.index]?.party === majorParty,
        );
        const best = partyCandidates[0];
        if (best === undefined) continue;
        if (partyCandidates.filter((c) => c.votes === best.votes).length > 1) {
          return { skipped: 'tie' };
        }
        winningIndices.add(best.index);
      }
    }

    const listed = order
      .map((candidate, i) => ({ ...candidate, winner: winningIndices.has(i) }))
      .filter((candidate) => !candidate.writeIn || candidate.winner);
    if (listed.length > MAX_CANDIDATES) {
      return { skipped: 'too_many_candidates' };
    }
    const winners = order.filter((_, i) => winningIndices.has(i));
    const losers = order.filter((_, i) => !winningIndices.has(i));
    const lowestWinner = winners[winners.length - 1];
    const highestLoser = losers[0];
    return BResultSchema.parse({
      source_key: resultSourceKey(input.officeSlug, input.electionDate, input.kind, party),
      office_key: input.officeSlug,
      election_key: input.electionKey,
      election_date: input.electionDate,
      kind: input.kind,
      party,
      turnout_class: input.turnoutClass,
      total_votes: total,
      winner_votes: lowestWinner?.votes ?? null,
      margin_votes:
        lowestWinner === undefined ||
        highestLoser === undefined ||
        writeInWonSeat ||
        lowestWinner.votes < highestLoser.votes
          ? null
          : lowestWinner.votes - highestLoser.votes,
      contested: order.filter((candidate) => !candidate.writeIn).length > magnitude,
      candidates: listed.map((candidate) => ({
        name: candidate.name,
        party: candidate.party,
        votes: candidate.votes,
        winner: candidate.winner,
      })),
      certified: input.certified,
      source_url: input.sourceUrl,
      checked_at: input.checkedAt,
    });
  }

  // In Minnesota nonpartisan primaries (Minn. Stat. 205.065, subd. 5; 205A.03, subd. 4; 204D.10,
  // subd. 3), twice the number of seats advance to the November general election.
  const isMnNonpartisanPrimary =
    input.officeSlug.startsWith('mn-') && input.kind === 'primary' && party === null;
  const winnerLimit = isMnNonpartisanPrimary ? magnitude * 2 : magnitude;

  const last = ranked[winnerLimit - 1];
  const next = ranked[winnerLimit];
  if (last !== undefined && next !== undefined && last.votes === next.votes) {
    return { skipped: 'tie' };
  }
  const topSlice = ranked.slice(0, winnerLimit);
  const needsMajority = input.requireMajority === true && magnitude === 1;
  const topEntry = topSlice[0];
  const lacksMajority =
    needsMajority && (topEntry === undefined || total <= 0 || topEntry.votes * 2 <= total);
  const winningIndices = new Set<number>();
  let writeInWonSeat = false;
  if (!lacksMajority) {
    for (const entry of topSlice) {
      if (entry.kind === 'aggregate_writein') {
        writeInWonSeat = true;
      } else if (entry.votes > 0) {
        winningIndices.add(entry.index);
      }
    }
  }
  const listed = order
    .map((candidate, i) => ({ ...candidate, winner: winningIndices.has(i) }))
    .filter((candidate) => !candidate.writeIn || candidate.winner);
  if (listed.length > MAX_CANDIDATES) {
    return { skipped: 'too_many_candidates' };
  }
  const namedWinners = lacksMajority
    ? []
    : topSlice.filter(
        (entry): entry is Extract<RankedEntry, { kind: 'candidate' }> =>
          entry.kind === 'candidate' && entry.votes > 0,
      );
  const lowestNamedWinner = namedWinners[namedWinners.length - 1];
  return BResultSchema.parse({
    source_key: resultSourceKey(input.officeSlug, input.electionDate, input.kind, party),
    office_key: input.officeSlug,
    election_key: input.electionKey,
    election_date: input.electionDate,
    kind: input.kind,
    party,
    turnout_class: input.turnoutClass,
    total_votes: total,
    winner_votes: lowestNamedWinner?.votes ?? null,
    margin_votes:
      lowestNamedWinner === undefined || next === undefined || writeInWonSeat
        ? null
        : lowestNamedWinner.votes - next.votes,
    contested: order.filter((candidate) => !candidate.writeIn).length > winnerLimit,
    candidates: listed.map((candidate) => ({
      name: candidate.name,
      party: candidate.party,
      votes: candidate.votes,
      winner: candidate.winner,
    })),
    certified: input.certified,
    source_url: input.sourceUrl,
    checked_at: input.checkedAt,
  });
}

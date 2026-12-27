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
  /\b(?:term\s+commencing|full\s+term\s+commencing|unexpired(?:\s+(?:\d{1,2}|one|two|three|four|five|six)[- ]?(?:year|yr)s?)?\s+term|partial\s+term|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\b/iu;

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
 * Resolves how many seats a contest fills, capping the result at `officeSeats` whenever the
 * office size is known so no contest can ever seat more winners than the office has:
 * 1. Positive `tally.magnitude` read from the export's vote-for field
 * 2. Seat count embedded in the contest title
 * 3. Explicit single-seat term qualifier in the contest title (`Term Commencing`, `Unexpired Term`,
 *    `Partial Term`, `To Fill a Vacancy`)
 * 4. `seatsUpNext` from expanded schedule metadata
 * 5. Full office seat count when the office has 1 seat, or when `allowOfficeSizeFallback` is set
 *    for exports that print no vote-for count
 * Otherwise returns `null` so no candidate is falsely marked as a winner.
 */
export function resolveContestMagnitude(input: {
  readonly tally: Pick<ContestTally, 'contestName' | 'magnitude'>;
  readonly seatsUpNext: number | null | undefined;
  readonly officeSeats: number | null | undefined;
  readonly allowOfficeSizeFallback?: boolean | undefined;
}): number | null {
  const officeCap =
    input.officeSeats !== null &&
    input.officeSeats !== undefined &&
    Number.isInteger(input.officeSeats) &&
    input.officeSeats >= 1
      ? input.officeSeats
      : null;
  const clamp = (n: number): number => (officeCap !== null ? Math.min(n, officeCap) : n);

  if (input.tally.magnitude !== null && input.tally.magnitude >= 1) {
    return clamp(input.tally.magnitude);
  }
  const fromTitle = parseSeatCountFromTitle(input.tally.contestName);
  if (fromTitle !== null && fromTitle >= 1) {
    return clamp(fromTitle);
  }
  if (SINGLE_SEAT_CONTEST_TITLE.test(input.tally.contestName)) {
    return 1;
  }
  if (input.seatsUpNext !== null && input.seatsUpNext !== undefined && input.seatsUpNext >= 1) {
    return clamp(input.seatsUpNext);
  }
  if (officeCap === 1) {
    return 1;
  }
  if (input.allowOfficeSizeFallback === true && officeCap !== null) {
    return officeCap;
  }
  return null;
}

/** Non-municipal South Dakota office slug markers excluded from the city runoff guard. */
const SD_NON_CITY_SLUG =
  /(?:^sd-(?:us-|gov|lt-|lieutenant-|sec|secretary-|ag|attorney-general|aud|state-auditor|treas|state-treasurer|lands|school-and-public-lands|puc|public-utilities|sen-|state-senate|house-|state-house|sc-|supreme-court|circ-|circuit-court)|school|county|township|conservation|water|fire|sanitary|ambulance)/iu;

/** South Dakota municipal office slug markers subject to the unverified city runoff guard. */
const SD_CITY_OFFICE_SLUG =
  /(?:^|-)(?:mayor|city-council|council|alderman|ward|city-commission|commissioner|trustee)(?:-|$)/iu;

function normaliseWinnerName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

/**
 * True when an office slug identifies a South Dakota city mayor or council contest (never a school
 * board, county, legislative, or statewide contest).
 */
export function isSdCityOfficeSlug(officeSlug: string): boolean {
  if (!officeSlug.startsWith('sd-')) return false;
  if (SD_NON_CITY_SLUG.test(officeSlug)) return false;
  return SD_CITY_OFFICE_SLUG.test(officeSlug);
}

/**
 * True when a South Dakota city general contest had 3 or more candidates and the leader failed to
 * win a strict majority (>50%) of votes cast, requiring a hold until the city's runoff rule is
 * verified (SDCL 9-13-25; Sioux Falls Code 38.010). School board contests need no majority.
 */
export function requiresSdCityRunoffHold(input: {
  readonly officeSlug: string;
  readonly kind: ElectionKind;
  readonly magnitude: number | null;
  readonly candidates: readonly { readonly votes: number; readonly writeIn: boolean }[];
  readonly totalVotes: number;
}): boolean {
  if (!isSdCityOfficeSlug(input.officeSlug)) return false;
  if (input.kind !== 'general') return false;
  if (input.magnitude !== null && input.magnitude !== 1) return false;
  const ballotCandidates = input.candidates.filter((candidate) => !candidate.writeIn);
  if (ballotCandidates.length < 3) return false;
  if (input.totalVotes <= 0) return true;
  const leaderVotes = ballotCandidates.reduce(
    (max, candidate) => Math.max(max, candidate.votes),
    0,
  );
  return leaderVotes * 2 <= input.totalVotes;
}

export function tallyToResult(input: {
  readonly tally: ContestTally;
  readonly officeSlug: string;
  readonly electionDate: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly magnitude: number | null;
  readonly officeSeats?: number | null | undefined;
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
  const rawMagnitude = input.magnitude !== null && input.magnitude >= 1 ? input.magnitude : null;
  const maxSeats =
    input.officeSeats !== null &&
    input.officeSeats !== undefined &&
    Number.isInteger(input.officeSeats) &&
    input.officeSeats >= 1
      ? input.officeSeats
      : null;
  const magnitude =
    rawMagnitude === null
      ? null
      : maxSeats !== null
        ? Math.min(rawMagnitude, maxSeats)
        : rawMagnitude;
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
  const holdWinner =
    effectiveTally.holdWinner === true ||
    requiresSdCityRunoffHold({
      officeSlug: input.officeSlug,
      kind: input.kind,
      magnitude,
      candidates: order,
      totalVotes: total,
    });
  if (magnitude === null || holdWinner) {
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

  // Official certified winners (such as RCV final-round winners or certified write-in winners)
  // beat the first-round vote count.
  const certifiedWinnerKeys = new Set(
    (effectiveTally.certifiedWinners ?? []).map(normaliseWinnerName).filter((k) => k !== ''),
  );
  if (certifiedWinnerKeys.size > 0) {
    const winningIndices = new Set<number>();
    for (const [index, candidate] of order.entries()) {
      if (certifiedWinnerKeys.has(normaliseWinnerName(candidate.name))) {
        winningIndices.add(index);
      }
    }
    if (winningIndices.size > 0) {
      const listed = order
        .map((candidate, i) => ({ ...candidate, winner: winningIndices.has(i) }))
        .filter((candidate) => !candidate.writeIn || candidate.winner);
      if (listed.length > MAX_CANDIDATES) {
        return { skipped: 'too_many_candidates' };
      }
      const winnerVoteCounts = listed
        .filter((candidate) => candidate.winner && candidate.votes > 0)
        .map((candidate) => candidate.votes);
      const lowestWinnerVotes = winnerVoteCounts.length > 0 ? Math.min(...winnerVoteCounts) : null;
      return BResultSchema.parse({
        source_key: resultSourceKey(input.officeSlug, input.electionDate, input.kind, party),
        office_key: input.officeSlug,
        election_key: input.electionKey,
        election_date: input.electionDate,
        kind: input.kind,
        party,
        turnout_class: input.turnoutClass,
        total_votes: total,
        winner_votes: lowestWinnerVotes,
        margin_votes: null,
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
  if (effectiveTally.writeInTotal > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: effectiveTally.writeInTotal });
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

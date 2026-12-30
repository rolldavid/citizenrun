// A state export's contest tally to one B-results row (PIPE-results-money steps 4 and 5, as
// PIPE-results-state applies them): winners by votes then name, a tie at the last winning
// place skips the contest, aggregated write-in lines count only in the total.
import { BResultSchema } from '@citizenrun/shared';
import type { BResult, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import { filingParty } from '../../filings/status-map.ts';
import {
  buildNoVoteProof,
  computeBallotContested,
  effectiveContestSeatLimit,
} from '../../stages/derive/unopposed-no-vote.ts';
import { MAX_CANDIDATES, nameRole } from '../../stages/s07-results-aggregate.ts';
import { parseContestTerm } from './contest-term.ts';
import { parseSeatCountFromTitle } from './read.ts';
import { isJointGovernorTicketContest, splitJointGovernorTally } from './ticket-split.ts';
import type { ContestTally, ResultsState } from './types.ts';

/** Arkansas county, township, and school board office types requiring a strict majority (>50%) in a November general election or advancing to a December runoff (Ark. Code § 7-5-106, § 6-14-121). */
export const AR_COUNTY_RUNOFF_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-assessor',
  'county-treasurer',
  'county-commission',
  'county-row-other',
  'township-officer',
  'school-board',
]);

/** Arkansas municipal office types subject to the strict majority (>50%) or 40%-with-20-point-lead rule in a November general election (Ark. Code § 7-5-106). */
export const AR_MUNICIPAL_RUNOFF_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'city-council',
  'city-officer',
]);

/** Statutory runoff-avoidance threshold rule for a single-seat contest. */
export type MajorityRule = 'strict_majority' | 'ar_municipal_40_20';

/** Outright-winner vote threshold rule for a single-seat general election. */
export type WinnerThresholdRule = 'majority' | 'ar_municipal';

/**
 * Returns the statutory winner threshold rule when a contest requires more than a bare plurality
 * to avoid a runoff, or `null` when plurality wins:
 * - Arkansas county and township November general elections: strict majority (`>50%`).
 * - Arkansas municipal November general elections (mayor, city-council, city-officer): strict
 *   majority (`>50%`) OR at least 40% of votes cast with at least a 20-percentage-point lead over
 *   second place (Ark. Code § 7-5-106).
 */
export function runoffThresholdRule(
  state: ResultsState,
  electionDate: string,
  kind: ElectionKind,
  officeTypeId: string | undefined,
): MajorityRule | null {
  if (
    state !== 'AR' ||
    kind !== 'general' ||
    electionDate.slice(5, 7) !== '11' ||
    officeTypeId === undefined
  ) {
    return null;
  }
  if (AR_MUNICIPAL_RUNOFF_OFFICE_TYPES.has(officeTypeId)) {
    return 'ar_municipal_40_20';
  }
  if (AR_COUNTY_RUNOFF_OFFICE_TYPES.has(officeTypeId)) {
    return 'strict_majority';
  }
  return null;
}

/**
 * True when the leading candidate meets the statutory threshold to win outright without a runoff.
 */
export function meetsRunoffThreshold(
  rule: MajorityRule,
  leaderVotes: number,
  runnerUpVotes: number,
  totalVotes: number,
): boolean {
  if (totalVotes <= 0) return false;
  if (leaderVotes * 2 > totalVotes) return true;
  if (rule === 'ar_municipal_40_20') {
    const hasFortyPercent = leaderVotes * 5 >= totalVotes * 2;
    const hasTwentyPointLead = (leaderVotes - runnerUpVotes) * 5 >= totalVotes;
    return hasFortyPercent && hasTwentyPointLead;
  }
  return false;
}

/**
 * Returns the statutory outright-winner threshold rule for an Arkansas local November general
 * election (Ark. Code § 7-5-106), or `null` when no Arkansas threshold rule applies:
 * - `'majority'`: county and township offices require a strict majority (>50% of votes cast).
 * - `'ar_municipal'`: municipal offices win outright with a strict majority (>50%) or at least
 *   40% of votes cast and at least a 20 percentage-point lead over second place.
 */
export function arkansasWinnerThreshold(
  state: string,
  electionDate: string,
  kind: ElectionKind,
  officeTypeId: string | null | undefined,
): WinnerThresholdRule | null {
  if (
    state !== 'AR' ||
    kind !== 'general' ||
    electionDate.slice(5, 7) !== '11' ||
    officeTypeId === undefined ||
    officeTypeId === null
  ) {
    return null;
  }
  if (AR_COUNTY_RUNOFF_OFFICE_TYPES.has(officeTypeId)) return 'majority';
  if (AR_MUNICIPAL_RUNOFF_OFFICE_TYPES.has(officeTypeId)) return 'ar_municipal';
  return null;
}

/**
 * True when a leading candidate satisfies the statutory threshold to win outright without a runoff
 * using exact integer arithmetic:
 * - `'majority'`: `leaderVotes * 2 > totalVotes` (>50%).
 * - `'ar_municipal'`: `leaderVotes * 2 > totalVotes` OR (`leaderVotes * 5 >= totalVotes * 2`
 *   AND `(leaderVotes - runnerUpVotes) * 5 >= totalVotes`) (>=40% and >=20 percentage-point lead).
 */
export function meetsWinnerThreshold(input: {
  readonly rule: WinnerThresholdRule;
  readonly leaderVotes: number;
  readonly runnerUpVotes: number;
  readonly totalVotes: number;
}): boolean {
  return meetsRunoffThreshold(
    input.rule === 'ar_municipal' ? 'ar_municipal_40_20' : 'strict_majority',
    input.leaderVotes,
    input.runnerUpVotes,
    input.totalVotes,
  );
}

/**
 * True when a contest requires a strict majority (>50% of votes cast) to name an outright winner
 * rather than advancing to a runoff. Covers Arkansas county and township November general
 * elections (Ark. Code § 7-5-106); Arkansas municipal elections use the 40%-with-20-point-lead
 * threshold returned by `arkansasWinnerThreshold`.
 */
export function requiresMajorityWinner(
  state: ResultsState,
  electionDate: string,
  kind: ElectionKind,
  officeTypeId: string | undefined,
): boolean {
  return arkansasWinnerThreshold(state, electionDate, kind, officeTypeId) === 'majority';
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

/**
 * The source key of a result: `<office slug>|<YYYY-MM-DD>|<kind>|<party or empty>` when no
 * sub-contest discriminator applies, or with `|<seatKey>` appended when a seat label (e.g.
 * `seat-3`, `district-2`, `ward-4`, `at-large`) or `short-term` distinguishes multiple contests
 * of one board on the same date (PIPE-results-state).
 */
export function resultSourceKey(
  officeSlug: string,
  electionDate: string,
  kind: ElectionKind,
  party: string | null,
  seatKey?: string | null,
): string {
  const base = `${officeSlug}|${electionDate}|${kind}|${party ?? ''}`;
  return seatKey !== undefined && seatKey !== null && seatKey !== '' ? `${base}|${seatKey}` : base;
}

/** The kinds whose results carry a party: a party primary and its runoff. */
const PARTY_KINDS: ReadonlySet<ElectionKind> = new Set(['primary', 'primary_runoff']);

/** Contest headings that identify one specific seat on a multi-member board (never board-wide). */
const SINGLE_SEAT_TERM_TITLE =
  /\b(?:(?:full\s+)?term\s+commencing|unexpired(?:\s+(?:\d{1,2}|one|two|three|four|five|six)[- ]?(?:year|yr)s?)?\s+term|(?:partial|short)\s+term|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\b/iu;

/** Uppercase statutory term abbreviations printed on single-seat contests (case-sensitive so place names like "Ute" never match). */
const SINGLE_SEAT_TERM_ABBREV = /\b(?:FTC|UTE|TFV)\b/u;

/** Explicit numbered-seat keys that always elect one seat when no vote-for count is printed. */
const SINGLE_SEAT_KEY_RE =
  /^(?:(?:seat|position|place|post)-[0-9a-z]+|(?:ward|district)-[0-9a-z]+-(?:position|place)-[0-9a-z]+)(?:-short-term)?$/iu;

/** Numbered or word-numbered single-seat slot labels (`Seat 1`, `Place 4`, `Pl 6`, `Position 2`, `Ward 3`, `3rd Ward`). */
const SINGLE_SEAT_SLOT_NUMBER =
  /\b(?:(?:seat|place|pl\.?|position|pos\.?|post|chair|slot|ward)\s*(?:#|no\.?\s*)?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)|\d{1,2}(?:st|nd|rd|th)\s+ward)\b/iu;

/** Lettered single-seat slot labels (`Seat A`, `Ward B`, `Position C`), requiring an uppercase letter. */
const SINGLE_SEAT_SLOT_LETTER =
  /\b(?:[Ss][Ee][Aa][Tt]|[Pp][Ll][Aa][Cc][Ee]|[Pp][Ll]\.?|[Pp][Oo][Ss][Ii][Tt][Ii][Oo][Nn]|[Pp][Oo][Ss]\.?|[Pp][Oo][Ss][Tt]|[Cc][Hh][Aa][Ii][Rr]|[Ss][Ll][Oo][Tt]|[Ww][Aa][Rr][Dd])\s+[A-Z]\b/u;

/** Maximum ratio of contest votes to the unit's busiest single-seat contest to infer a single seat. */
export const SINGLE_SEAT_VOTE_RATIO_MAX = 1.1;

/** Stagger group schedule entry from stage 4 office metadata (`(year - first) mod every === 0`). */
export type StaggerScheduleGroup = {
  readonly seats: number;
  readonly every: number;
  readonly first: number;
};

/** Municipal office types subject to city majority-runoff rules when 3+ candidates run for 1 seat. */
const CITY_RUNOFF_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'city-council',
  'city-officer',
]);

/** States where single-seat city general elections require >50% of votes when 3+ candidates run. */
export const CITY_MAJORITY_RUNOFF_STATES: ReadonlySet<string> = new Set(['TX', 'GA', 'LA', 'MS']);

/**
 * Specific municipalities outside `CITY_MAJORITY_RUNOFF_STATES` whose charters or ordinances
 * require a majority runoff in single-seat general elections (such as Idaho cities adopting a
 * majority-runoff ordinance under Idaho Code §§ 50-612 and 50-707B), keyed by state code to
 * lowercase city slug prefixes.
 */
export const CITY_MAJORITY_RUNOFF_CITIES: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    ID: ['idaho-falls', 'pocatello'],
    TN: ['collierville'],
  });

const NON_CITY_SLUG_HINT =
  /\b(?:county|state|us|federal|school|isd|usd|cisd|water|fire|hospital|park|transit|soil|port|township|parish)\b/u;
const CITY_SLUG_HINT = /\b(?:city|town|village|mayor|council|alderman|aldermen)\b/u;

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** True when a contest heading explicitly names one specific seat or single-seat term. */
export function namesSingleSeatInTitle(contestName: string): boolean {
  return (
    SINGLE_SEAT_TERM_TITLE.test(contestName) ||
    SINGLE_SEAT_TERM_ABBREV.test(contestName) ||
    SINGLE_SEAT_SLOT_NUMBER.test(contestName) ||
    SINGLE_SEAT_SLOT_LETTER.test(contestName)
  );
}

/** Total votes cast in a tally across named candidates and aggregate write-ins. */
export function tallyTotalVotes(tally: Pick<ContestTally, 'candidates' | 'writeInTotal'>): number {
  return tally.candidates.reduce((sum, candidate) => sum + candidate.votes, 0) + tally.writeInTotal;
}

/**
 * True when an office belongs to a city/municipality governed by the single-seat majority runoff
 * rule (broad state rules in TX, GA, LA, MS or listed runoff cities such as Collierville, TN).
 * Arkansas keeps its own 40%-with-20-point municipal runoff rule in holder derivation.
 */
export function isCityMajorityRunoffOffice(
  officeSlug: string,
  officeTypeId?: string | null,
): boolean {
  if (officeSlug.length < 4 || officeSlug[2] !== '-') return false;
  const state = officeSlug.slice(0, 2).toUpperCase();
  const isCityOffice =
    officeTypeId !== undefined && officeTypeId !== null
      ? CITY_RUNOFF_OFFICE_TYPES.has(officeTypeId)
      : (() => {
          const normalized = officeSlug.slice(3).replaceAll('-', ' ');
          return CITY_SLUG_HINT.test(normalized) && !NON_CITY_SLUG_HINT.test(normalized);
        })();
  if (!isCityOffice) return false;
  if (CITY_MAJORITY_RUNOFF_STATES.has(state)) return true;
  const cities = CITY_MAJORITY_RUNOFF_CITIES[state];
  if (cities === undefined || cities.length === 0) return false;
  const rest = officeSlug.slice(3).toLowerCase();
  return cities.some((city) => rest === city || rest.startsWith(`${city}-`));
}

/**
 * True when a single-seat city general contest with 3+ named candidates failed to produce a strict
 * majority (>50% of votes cast) and must wait for a runoff before any candidate is marked winner.
 */
export function requiresCityRunoffMajority(input: {
  readonly officeSlug: string;
  readonly officeTypeId?: string | null | undefined;
  readonly kind: ElectionKind;
  readonly winnerLimit: number;
  readonly namedCandidateCount: number;
  readonly leaderVotes: number | null;
  readonly totalVotes: number;
}): boolean {
  if (input.kind !== 'general' || input.winnerLimit !== 1) return false;
  if (!isCityMajorityRunoffOffice(input.officeSlug, input.officeTypeId)) return false;
  if (input.namedCandidateCount < 3) return false;
  if (input.leaderVotes === null || input.totalVotes <= 0) return true;
  return input.leaderVotes * 2 <= input.totalVotes;
}

export type ParsedContestTerm = {
  readonly kind: 'full' | 'short';
  readonly years: number | null;
  readonly start: string | null;
  readonly end: string | null;
};

/**
 * Extracts explicit term metadata printed in a contest title (e.g. `4-YEAR TERM`, `2-YEAR
 * UNEXPIRED TERM`, `Full Term Commencing 1/1/2026`, `Partial Term Ending 1/1/2027`, `Term Ending
 * 12/31/2028`). Returns `null` for ballot measures or titles that state no term details; never
 * guesses. Delegates to `parseContestTerm`.
 */
export function parseContestTermFromTitle(title: string): ParsedContestTerm | null {
  const parsed = parseContestTerm(title);
  if (parsed === null) return null;
  return {
    kind: parsed.kind,
    years: parsed.years,
    start: parsed.start,
    end: parsed.end,
  };
}

/** District qualifier in a contest title indicating a single-member district seat. */
const DISTRICT_SEAT_TITLE = /\b(?:district|dist\.?)\s*\d+\b/iu;

/**
 * Resolves how many seats a contest fills, capping the result at `officeSeats` whenever the
 * office size is known so no contest can ever seat more winners than the office has:
 * 1. Positive `tally.magnitude` read from the export's vote-for field (except Indiana non-staggered
 *    3-seat at-large township board generals where ENR erroneously emits `NumofSeats=1` while the
 *    office has all 3 seats up at once)
 * 2. Seat count embedded in the contest title
 * 3. Explicit single-seat term or slot qualifier in the contest title (`Term Commencing`,
 *    `Unexpired Term`, `Seat A`, `Place 6`, `Position 2`, `Ward 3`)
 * 4. Matching stagger group for `electionDate` (keeping `seatsUpNext` when all groups are equal,
 *    or returning `null` when groups differ and none fits `electionDate`); or `seatsUpNext` for
 *    non-staggered offices
 * 5. Full office seat count ONLY when the office has a known 1 seat (not an unsized or placeholder
 *    stand-in), or when `allowOfficeSizeFallback` is explicitly enabled for a whole-board export
 * 6. Vote ratio against the busiest known single-seat contest of the same unit on the same ballot:
 *    returns 1 when contest votes are at most 1.1x that benchmark, else `null`
 * Otherwise returns `null` so no candidate is falsely marked as a winner.
 */
export function resolveContestMagnitude(input: {
  readonly tally: Pick<ContestTally, 'contestName' | 'magnitude'> & {
    readonly candidates?: ContestTally['candidates'];
    readonly writeInTotal?: number;
  };
  readonly seatsUpNext: number | null | undefined;
  readonly officeSeats: number | null | undefined;
  readonly seatKey?: string | null | undefined;
  readonly electionDate?: string | null | undefined;
  readonly stagger?: readonly StaggerScheduleGroup[] | null | undefined;
  readonly seatCountKnown?: boolean | undefined;
  readonly officePlaceholder?: boolean | undefined;
  readonly contestTotalVotes?: number | null | undefined;
  readonly unitSingleSeatMaxVotes?: number | null | undefined;
  readonly allowOfficeSizeFallback?: boolean | undefined;
  readonly state?: string;
  readonly officeTypeId?: string;
  readonly kind?: ElectionKind;
}): number | null {
  const officeCap =
    input.seatCountKnown !== false &&
    input.officePlaceholder !== true &&
    input.officeSeats !== null &&
    input.officeSeats !== undefined &&
    Number.isInteger(input.officeSeats) &&
    input.officeSeats >= 1
      ? input.officeSeats
      : null;
  const clamp = (n: number): number => (officeCap !== null ? Math.min(n, officeCap) : n);
  const hasSeatKey = input.seatKey !== undefined && input.seatKey !== null && input.seatKey !== '';

  if (input.tally.magnitude !== null && input.tally.magnitude >= 1) {
    const isInAtLargeTownshipBoard =
      input.state === 'IN' &&
      input.officeTypeId === 'township-board' &&
      (input.kind === undefined || input.kind === 'general') &&
      input.tally.magnitude === 1 &&
      input.officeSeats === 3 &&
      input.seatsUpNext === 3 &&
      !namesSingleSeatInTitle(input.tally.contestName) &&
      parseContestTermFromTitle(input.tally.contestName)?.kind !== 'short' &&
      !DISTRICT_SEAT_TITLE.test(input.tally.contestName);
    if (isInAtLargeTownshipBoard) {
      return clamp(3);
    }
    return clamp(input.tally.magnitude);
  }
  const fromTitle = parseSeatCountFromTitle(input.tally.contestName);
  if (fromTitle !== null && fromTitle >= 1) {
    return clamp(fromTitle);
  }
  if (namesSingleSeatInTitle(input.tally.contestName)) {
    return 1;
  }
  if (hasSeatKey && SINGLE_SEAT_KEY_RE.test(input.seatKey)) {
    return 1;
  }
  const stagger = input.stagger ?? [];
  if (stagger.length > 0 && !hasSeatKey) {
    const year =
      input.electionDate !== undefined && input.electionDate !== null
        ? Number(input.electionDate.slice(0, 4))
        : NaN;
    if (Number.isInteger(year)) {
      const matching = stagger.filter((g) => g.every >= 1 && mod(year - g.first, g.every) === 0);
      if (matching.length > 0) {
        const sum = matching.reduce((total, g) => total + g.seats, 0);
        if (sum >= 1) return sum;
      }
    }
    const firstSeats = stagger[0]?.seats;
    const allEqual = firstSeats !== undefined && stagger.every((g) => g.seats === firstSeats);
    if (allEqual) {
      if (input.seatsUpNext !== null && input.seatsUpNext !== undefined && input.seatsUpNext >= 1) {
        return input.seatsUpNext;
      }
      if (firstSeats >= 1) {
        return firstSeats;
      }
    }
    return null;
  }
  if (input.seatsUpNext !== null && input.seatsUpNext !== undefined && input.seatsUpNext >= 1) {
    if (!hasSeatKey || input.seatsUpNext === 1) {
      return clamp(input.seatsUpNext);
    }
  }
  if (officeCap === 1 && input.seatCountKnown !== false && input.officePlaceholder !== true) {
    return 1;
  }
  const contestVotes =
    input.contestTotalVotes !== undefined && input.contestTotalVotes !== null
      ? input.contestTotalVotes
      : input.tally.candidates !== undefined && input.tally.writeInTotal !== undefined
        ? tallyTotalVotes({
            candidates: input.tally.candidates,
            writeInTotal: input.tally.writeInTotal,
          })
        : null;
  const unitRefVotes = input.unitSingleSeatMaxVotes ?? null;
  if (
    contestVotes !== null &&
    contestVotes > 0 &&
    unitRefVotes !== null &&
    unitRefVotes > 0 &&
    contestVotes * 10 <= unitRefVotes * 11
  ) {
    return 1;
  }
  if (
    input.allowOfficeSizeFallback === true &&
    officeCap !== null &&
    (!hasSeatKey || officeCap === 1)
  ) {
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
  readonly officeTypeId?: string | null | undefined;
  readonly electionDate: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly seatKey?: string | null | undefined;
  readonly magnitude: number | null;
  readonly officeSeats?: number | null | undefined;
  readonly electionKey: string | null;
  readonly turnoutClass: TurnoutClass;
  readonly certified: boolean;
  readonly sourceUrl: string;
  readonly checkedAt: string;
  /** Statutory winner threshold rule for a single-seat contest (`'majority'` or `'ar_municipal'`). */
  readonly winnerThreshold?: WinnerThresholdRule | null;
  /**
   * Statutory winner threshold on a single-seat contest: `'strict_majority'` (>50%),
   * `'ar_municipal_40_20'` (>50% or >=40% with >=20-pt lead over second place), or `true`
   * (resolves `'ar_municipal_40_20'` for Arkansas municipal offices when `officeTypeId` is
   * provided, otherwise `'strict_majority'`).
   */
  readonly requireMajority?: boolean | MajorityRule | null;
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
  const officeState = /^([a-z]{2})-/u.exec(input.officeSlug)?.[1]?.toUpperCase();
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
        party: filingParty(candidate.partyText, officeState),
        votes: 0,
        winner: true,
      }))
      .sort((a, b) => byteOrder(a.name, b.name));
    const noVote =
      input.certified && effectiveTally.noVote !== undefined && effectiveTally.noVote !== null
        ? buildNoVoteProof({
            seats: Math.max(effectiveTally.noVote.seats, winners.length),
            law: effectiveTally.noVote.law,
            lawUrl: effectiveTally.noVote.law_url,
          })
        : null;
    return BResultSchema.parse({
      source_key: resultSourceKey(
        input.officeSlug,
        input.electionDate,
        input.kind,
        party,
        input.seatKey,
      ),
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
      ...(noVote !== null ? { no_vote: noVote } : {}),
    });
  }
  const order = effectiveTally.candidates
    .map((candidate) => ({
      name: candidate.name,
      party: filingParty(candidate.partyText, officeState),
      votes: candidate.votes,
      writeIn: candidate.writeIn,
      isWinner: candidate.isWinner,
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
  const withholdWinnersResult = (): BResult | { readonly skipped: 'too_many_candidates' } => {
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
      source_key: resultSourceKey(
        input.officeSlug,
        input.electionDate,
        input.kind,
        party,
        input.seatKey,
      ),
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
  };
  if (magnitude === null || holdWinner) {
    return withholdWinnersResult();
  }

  // In Minnesota nonpartisan primaries (Minn. Stat. 205.065, subd. 5; 205A.03, subd. 4; 204D.10,
  // subd. 3), twice the number of seats advance to the November general election.
  const stateCode = input.officeSlug.slice(0, 2).toUpperCase();
  const winnerLimit = effectiveContestSeatLimit({
    state: stateCode,
    kind: input.kind,
    party,
    magnitude,
  });
  const namedCandidateCount = order.filter((candidate) => !candidate.writeIn).length;
  const namedWriteInVotes = order
    .filter((candidate) => candidate.writeIn)
    .reduce((sum, candidate) => sum + candidate.votes, 0);
  const totalWriteInVotes = namedWriteInVotes + effectiveTally.writeInTotal;

  // Unified explicit winner-mark rule (RCV final-round winners, certified write-ins, or state
  // winner marks via `certifiedWinners` or candidate `isWinner`): when a contest has at least one
  // winner mark and not more marks than seats, take ONLY the marked winners without falling through
  // to raw vote ranking or tie detection on unmarked losers. When `certifiedWinners` is explicitly
  // provided (`!== undefined`) as empty, unmatched, or exceeding seats, withhold winners instead of
  // falling through to vote ranking.
  const hasExplicitCertifiedList = effectiveTally.certifiedWinners !== undefined;
  const hasCandidateWinnerMarks =
    !hasExplicitCertifiedList && order.some((candidate) => candidate.isWinner === true);
  if (hasExplicitCertifiedList || hasCandidateWinnerMarks) {
    const winningIndices = new Set<number>();
    if (hasExplicitCertifiedList) {
      const certifiedWinnerKeys = new Set(
        (effectiveTally.certifiedWinners ?? []).map(normaliseWinnerName).filter((k) => k !== ''),
      );
      for (const [index, candidate] of order.entries()) {
        if (certifiedWinnerKeys.has(normaliseWinnerName(candidate.name))) {
          winningIndices.add(index);
        }
      }
    } else {
      for (const [index, candidate] of order.entries()) {
        if (candidate.isWinner === true) {
          winningIndices.add(index);
        }
      }
    }
    if (winningIndices.size === 0 || winningIndices.size > winnerLimit) {
      return withholdWinnersResult();
    }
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
    const loserVoteCounts = listed
      .filter((candidate) => !candidate.winner && !candidate.writeIn)
      .map((candidate) => candidate.votes);
    if (effectiveTally.writeInTotal > 0) {
      loserVoteCounts.push(effectiveTally.writeInTotal);
    }
    const highestLoserVotes = loserVoteCounts.length > 0 ? Math.max(...loserVoteCounts) : null;
    const marginVotes =
      hasCandidateWinnerMarks &&
      lowestWinnerVotes !== null &&
      highestLoserVotes !== null &&
      lowestWinnerVotes >= highestLoserVotes
        ? lowestWinnerVotes - highestLoserVotes
        : null;
    const explicitWriteInWinner = order.some(
      (candidate, idx) => candidate.writeIn && winningIndices.has(idx),
    );
    return BResultSchema.parse({
      source_key: resultSourceKey(
        input.officeSlug,
        input.electionDate,
        input.kind,
        party,
        input.seatKey,
      ),
      office_key: input.officeSlug,
      election_key: input.electionKey,
      election_date: input.electionDate,
      kind: input.kind,
      party,
      turnout_class: input.turnoutClass,
      total_votes: total,
      winner_votes: lowestWinnerVotes,
      margin_votes: marginVotes,
      contested: computeBallotContested({
        namedBallotCandidateCount: namedCandidateCount,
        seatLimit: winnerLimit,
        totalVotes: total,
        totalWriteInVotes,
        writeInWonOrHeldSeat: explicitWriteInWinner,
      }),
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

  // City majority-runoff guard: in runoff states (TX, GA, LA, MS) and listed runoff cities
  // (e.g. Collierville, TN), a single-seat city general with 3+ candidates whose leader failed to
  // clear 50% waits for the runoff before any candidate is marked winner.
  if (
    requiresCityRunoffMajority({
      officeSlug: input.officeSlug,
      officeTypeId: input.officeTypeId,
      kind: input.kind,
      winnerLimit,
      namedCandidateCount,
      leaderVotes: order[0]?.votes ?? null,
      totalVotes: total,
    })
  ) {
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
      source_key: resultSourceKey(
        input.officeSlug,
        input.electionDate,
        input.kind,
        party,
        input.seatKey,
      ),
      office_key: input.officeSlug,
      election_key: input.electionKey,
      election_date: input.electionDate,
      kind: input.kind,
      party,
      turnout_class: input.turnoutClass,
      total_votes: total,
      winner_votes: null,
      margin_votes: null,
      contested: namedCandidateCount > magnitude,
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
  const writeInTotal = effectiveTally.writeInTotal;
  if (writeInTotal > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: writeInTotal });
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
    const ctWriteInWinner =
      writeInWonSeat ||
      order.some((candidate, idx) => candidate.writeIn && winningIndices.has(idx));
    return BResultSchema.parse({
      source_key: resultSourceKey(
        input.officeSlug,
        input.electionDate,
        input.kind,
        party,
        input.seatKey,
      ),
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
      contested: computeBallotContested({
        namedBallotCandidateCount: namedCandidateCount,
        seatLimit: magnitude,
        totalVotes: total,
        totalWriteInVotes,
        writeInWonOrHeldSeat: ctWriteInWinner,
      }),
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

  const last = ranked[winnerLimit - 1];
  const next = ranked[winnerLimit];
  const hasCutoffTie = last !== undefined && next !== undefined && last.votes === next.votes;
  const topSlice = hasCutoffTie
    ? ranked.slice(0, winnerLimit).filter((entry) => entry.votes > last.votes)
    : ranked.slice(0, winnerLimit);
  if (hasCutoffTie && topSlice.length === 0) {
    return { skipped: 'tie' };
  }

  const inferredArThreshold =
    input.officeSlug.length >= 3 && input.officeSlug.slice(0, 3).toLowerCase() === 'ar-'
      ? arkansasWinnerThreshold('AR', input.electionDate, input.kind, input.officeTypeId)
      : null;
  const explicitMajorityRule: WinnerThresholdRule | null =
    input.requireMajority === 'ar_municipal_40_20'
      ? 'ar_municipal'
      : input.requireMajority === 'strict_majority' || input.requireMajority === true
        ? 'majority'
        : null;
  const thresholdRule: WinnerThresholdRule | null =
    magnitude !== 1
      ? null
      : input.winnerThreshold !== undefined && input.winnerThreshold !== null
        ? input.winnerThreshold
        : explicitMajorityRule !== null
          ? explicitMajorityRule
          : input.winnerThreshold === null
            ? null
            : inferredArThreshold;
  const topEntry = topSlice[0];
  const runnerUpVotes = ranked[1]?.votes ?? 0;
  const lacksThreshold =
    thresholdRule !== null &&
    (topEntry === undefined ||
      !meetsWinnerThreshold({
        rule: thresholdRule,
        leaderVotes: topEntry.votes,
        runnerUpVotes,
        totalVotes: total,
      }));
  const winningIndices = new Set<number>();
  let writeInHeldSeat = false;
  if (!lacksThreshold) {
    let namedRank = 0;
    for (const entry of topSlice) {
      if (entry.kind === 'aggregate_writein') {
        writeInHeldSeat = true;
        continue;
      }
      const displacedByWriteIns =
        writeInTotal > 0 &&
        (entry.votes <= 0 || namedRank + Math.floor(writeInTotal / entry.votes) >= winnerLimit);
      namedRank += 1;
      if (displacedByWriteIns) {
        writeInHeldSeat = true;
      } else if (entry.votes > 0) {
        winningIndices.add(entry.index);
      }
    }
  }
  if (hasCutoffTie && !lacksThreshold && winningIndices.size === 0) {
    return { skipped: 'tie' };
  }
  const listed = order
    .map((candidate, i) => ({ ...candidate, winner: winningIndices.has(i) }))
    .filter((candidate) => !candidate.writeIn || candidate.winner);
  if (listed.length > MAX_CANDIDATES) {
    return { skipped: 'too_many_candidates' };
  }
  const namedWinners = topSlice.filter(
    (entry): entry is Extract<RankedEntry, { kind: 'candidate' }> =>
      entry.kind === 'candidate' && winningIndices.has(entry.index),
  );
  const lowestNamedWinner = namedWinners[namedWinners.length - 1];
  const hasNamedWriteInWinner = order.some(
    (candidate, idx) => candidate.writeIn && winningIndices.has(idx),
  );
  return BResultSchema.parse({
    source_key: resultSourceKey(
      input.officeSlug,
      input.electionDate,
      input.kind,
      party,
      input.seatKey,
    ),
    office_key: input.officeSlug,
    election_key: input.electionKey,
    election_date: input.electionDate,
    kind: input.kind,
    party,
    turnout_class: input.turnoutClass,
    total_votes: total,
    winner_votes: lowestNamedWinner?.votes ?? null,
    margin_votes:
      lowestNamedWinner === undefined || next === undefined || writeInHeldSeat || hasCutoffTie
        ? null
        : lowestNamedWinner.votes - next.votes,
    contested: computeBallotContested({
      namedBallotCandidateCount: namedCandidateCount,
      seatLimit: winnerLimit,
      totalVotes: total,
      totalWriteInVotes,
      writeInWonOrHeldSeat: writeInHeldSeat || hasNamedWriteInWinner,
      hasCutoffTie,
      checkWriteInShare: false,
    }),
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

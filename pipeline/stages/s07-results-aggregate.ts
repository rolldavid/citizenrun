// Stage 7's aggregation (PIPE-results-money): each contest's votes summed over
// precincts and modes, then one B-results row with its winners, margin and contested flag.
import { BResultSchema, looksPersonal } from '@citizenrun/shared';
import type { BResult, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import type { MedslRow } from '../sources/medsl.ts';

/**
 * Under and over votes, blanks, totals and ballot-type counts: never a candidate, never counted
 * (D-922). Besides the codebooks' markers, the state files write these as candidate rows: Maine
 * TOTAL BALLOTS CAST, New Jersey CONTEST TOTAL, Utah CONTEST TOTALS and NOT ASSIGNED, Oregon CAST
 * VOTES, Illinois BLANK BALLOTS and NO CANDIDATE, Nevada NONE OF THESE CANDIDATES, and New York its
 * ballot types (PUBLIC COUNTER, ABSENTEE / MILITARY, AFFIDAVIT, FEDERAL, SPECIAL VOTES, MANUALLY
 * COUNTED EMERGENCY) with BLANK/VOID and UNDERVOTES-VOIDS.
 */
export const NON_CANDIDATE_NAMES: ReadonlySet<string> = new Set([
  'UNDERVOTES',
  'UNDERVOTE',
  'UNDER VOTES',
  'OVERVOTES',
  'OVERVOTE',
  'OVER VOTES',
  'BLANK',
  'BLANKS',
  'BLANK VOTES',
  'TOTAL VOTES',
  'TOTAL VOTES CAST',
  'SPOILED',
  'VOID',
  'TOTAL BALLOTS CAST',
  'CONTEST TOTAL',
  'CONTEST TOTALS',
  'CAST VOTES',
  'NOT ASSIGNED',
  'BLANK BALLOTS',
  'BLANK/VOID',
  'UNDERVOTES-VOIDS',
  'NO CANDIDATE',
  'NONE OF THESE CANDIDATES',
  'PUBLIC COUNTER',
  'ABSENTEE / MILITARY',
  'AFFIDAVIT',
  'FEDERAL',
  'SPECIAL VOTES',
  'MANUALLY COUNTED EMERGENCY',
  'NONE OF THE ABOVE',
  'NO VOTE',
  'NO VOTES',
  'NO PREFERENCE',
  'NO NOMINATION',
  'NO NOMINATION MADE',
  'NO NOMINATIONS MADE',
  'NO NOMINEE',
  'NO NOMINEES',
  'NO CANDIDATES',
  'NO CANDIDATE FILED',
  'NO CANDIDATES FILED',
  'NO CANDIDATE HAS FILED',
  'NO CANDIDATES HAVE FILED',
  'NO CANDIDATE NOMINATED',
  'NO CANDIDATES NOMINATED',
  'NO ONE FILED',
  'NO VALID PETITIONS FILED',
  'NO OTHER VALID CANDIDATES FILED',
  'UNDER VOTE COUNT',
  'UNDER VOTE COUNTS',
  'UNDERVOTE COUNT',
  'UNDERVOTE COUNTS',
  'OVER VOTE COUNT',
  'OVER VOTE COUNTS',
  'OVERVOTE COUNT',
  'OVERVOTE COUNTS',
  'VACANT',
  'UNCOMMITTED',
  'WITHDRAWN',
  'DISQUALIFIED',
  'UNKNOWN CANDIDATE',
  'UNRESOLVED',
  'POLLING PLACE TOTAL',
  'MACHINE/POLLING PLACE TOTAL',
  'TOTAL',
  'TOTALS',
  'SAME DAY REGISTRATION',
  'SAME DAY REGISTRATION (SDR)',
  'REJECTED WRITE-IN',
  'REJECTED WRITE-INS',
  'INVALID WRITE-IN',
  'INVALID WRITE-INS',
  'UNQUALIFIED WRITE-IN',
  'UNQUALIFIED WRITE-INS',
  'UNCERTIFIED WRITE-IN',
  'UNCERTIFIED WRITE-INS',
]);

/**
 * Write-ins reported as one row: counted in total_votes, never a candidate. Virginia writes WRITE IN
 * VOTES, Maine OTHERS, Massachusetts ALL OTHERS and New York MISC.
 */
export const AGGREGATE_WRITEIN_NAMES: ReadonlySet<string> = new Set([
  'WRITEIN',
  'WRITE-IN',
  'WRITE IN',
  'WRITE-INS',
  'SCATTERING',
  'WRITE IN VOTES',
  'OTHERS',
  'ALL OTHERS',
  'MISC',
  'SCATTER',
  'SCATTERED',
  'SCATTERINGS',
  'MISCELLANEOUS',
  'OTHER',
  'WRITE-IN VOTES',
  'WRITE-IN TOTALS',
  'TOTAL WRITE-INS',
  'UNASSIGNED WRITE-IN',
  'UNASSIGNED WRITE-INS',
  'UNRESOLVED WRITE-IN',
  'UNRESOLVED WRITE-INS',
]);

/**
 * Whole-label write-in vote lines (never loose substring matches so real surnames are unaffected).
 * Qualified/unassigned/aggregate write-in lines map to `aggregate_writein`; rejected, invalid,
 * unqualified, uncertified, blank, nonsense, and "no write-in" lines map to `non_vote`.
 */
const WRITEIN_VOTE_LABEL =
  /^[\W_]*(?:(?:no|other|all|total|rejected|unassigned|unresolved|unqualified|qualified|certified|uncertified|invalid|official|misc\.?|miscellaneous|named|unnamed)[ -]+)*(?:write[ -]?ins?)(?:[\W_]*(?:totals?|votes?|candidates?|names?|lines?|scatter(?:ed|ing)?|blank|rejected|unqualified|uncertified|invalid(?:\/fict?i[ct]ious)?|nonsense|not assigned|(?:non)?partisan|winner|w|\d{1,2}))*[\W_]*$/iu;

/** Disqualifying tokens inside a matched write-in vote line that count for nobody. */
const NON_VOTE_WRITEIN_TOKEN =
  /\b(?:rejected|invalid(?:\/fict?i[ct]ious)?|nonsense|blank|unqualified|uncertified)\b|^[\W_]*no[ -]+/iu;

/** Whole-label non-vote tally/status lines (blanks, over/undervotes, spoiled/void, totals, no-candidate notices). */
const NON_VOTE_OTHER_LABEL =
  /^[\W_]*(?:(?:over|under)[ -]?votes?(?: counts?)?|blanks?(?: votes?| ballots?)?|none of (?:the|these) (?:above|candidates)|no (?:vote|preference|nomination|nominee|candidate)s?(?: (?:made|filed|nominated|has filed|have filed))?|no one filed|no (?:other )?(?:valid )?(?:petitions?|candidates?|filings?)(?: filed)?|vacant|(?:not )?(?:in)?valid ?\d?|not qualified ?\d*|not assigned|uncommitted|withdrawn|disqualified|(?:unknown )?candidate|unresolved|spoiled|void|(?:machine\/)?polling place total|total(?:s| votes?(?: cast)?)?|same day registration(?: \(sdr\))?)[\W_]*$/iu;

/** Leading or trailing bracketed party tag on a marker line (e.g. `(NON) NO CANDIDATE FILED`). */
const LEADING_PARTY_TAG = /^(?:\([A-Za-z]{1,6}\)|\[[A-Za-z]{1,6}\])\s+/u;
const TRAILING_PARTY_TAG = /\s+(?:\([A-Za-z]{1,6}\)|\[[A-Za-z]{1,6}\])$/u;

/** Whole-label scattering/miscellaneous/other aggregate buckets. */
const AGGREGATE_OTHER_VOTE_LABEL =
  /^[\W_]*(?:scatter(?:ed|ings?)?|misc\.?|miscellaneous|all others?|others?)[\W_]*$/iu;

/** Words no person's name holds and every count line does: a name with one is a marker the lists miss. */
const MARKER_WORDS: ReadonlySet<string> = new Set([
  'TOTAL',
  'TOTALS',
  'BALLOT',
  'BALLOTS',
  'COUNTER',
  'UNDERVOTE',
  'UNDERVOTES',
  'OVERVOTE',
  'OVERVOTES',
  'VOTES',
  'VOIDS',
  'ABSENTEE',
  'AFFIDAVIT',
  'PROVISIONAL',
]);

/** True when a name left as a candidate holds a word of a count line (TOTAL, BALLOTS, VOTES...). */
export function looksLikeMarker(name: string): boolean {
  return name
    .toUpperCase()
    .split(/[^A-Z]+/)
    .some((word) => MARKER_WORDS.has(word));
}

/** The most candidates a result lists (B-results). */
export const MAX_CANDIDATES = 200;

/** special -> 'special'; GEN -> general; PRI -> primary; RUNOFF -> general_runoff; else null. */
export function medslKind(stage: string, special: boolean): ElectionKind | null {
  if (special) {
    return 'special';
  }
  switch (stage) {
    case 'GEN':
      return 'general';
    case 'PRI':
      return 'primary';
    case 'RUNOFF':
      return 'general_runoff';
    default:
      return null;
  }
}

/** How a candidate name is treated: a candidate, a non-vote marker, or an aggregate write-in total. */
export function nameRole(name: string): 'candidate' | 'non_vote' | 'aggregate_writein' {
  const normalized = name.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  const unprefixed = normalized
    .replace(LEADING_PARTY_TAG, '')
    .replace(TRAILING_PARTY_TAG, '')
    .trim();
  const upper = normalized.toUpperCase();
  const unprefixedUpper = unprefixed.toUpperCase();
  // A row with no name (Utah's 2024 file writes some) names nobody, so its votes are no one's.
  if (upper === '' || NON_CANDIDATE_NAMES.has(upper) || NON_CANDIDATE_NAMES.has(unprefixedUpper)) {
    return 'non_vote';
  }
  if (AGGREGATE_WRITEIN_NAMES.has(upper) || AGGREGATE_WRITEIN_NAMES.has(unprefixedUpper)) {
    return 'aggregate_writein';
  }
  for (const candidate of unprefixed !== normalized && unprefixed !== ''
    ? [normalized, unprefixed]
    : [normalized]) {
    if (WRITEIN_VOTE_LABEL.test(candidate)) {
      return NON_VOTE_WRITEIN_TOKEN.test(candidate) ? 'non_vote' : 'aggregate_writein';
    }
    if (NON_VOTE_OTHER_LABEL.test(candidate)) {
      return 'non_vote';
    }
    if (AGGREGATE_OTHER_VOTE_LABEL.test(candidate)) {
      return 'aggregate_writein';
    }
  }
  return 'candidate';
}

export type ContestInput = {
  slug: string;
  date: string;
  kind: ElectionKind;
  party: string | null;
  magnitudes: readonly (number | null)[];
  candidates: ReadonlyMap<string, { votes: number; party: string | null; writein: boolean }>;
  aggregateWriteinVotes: number;
};

export type ResultBuild =
  | { row: BResult }
  | { skip: 'magnitude' | 'tie' | 'personal_pattern' | 'marker' | 'retention_shape' };

/** A built row with the MEDSL strings of its contest, for the unmapped file. */
export type BuiltContest = {
  row: BResult;
  origin: { year: number; dataverse: string; office: string; district: string; rows: number };
};

/** The `party_simplified` value that names no party (PIPE-results-money step 5). */
const NO_PARTY = 'OTHER';

/**
 * A MEDSL candidate's party key (PIPE-results-money step 5, D-944): `party_detailed` normalised when
 * the column holds a value, else `party_simplified` normalised. `OTHER` names no party and gives
 * null, and so does a fusion label of several lines (`DEMOCRAT / WORKING FAMILIES`): a result lists
 * one party per candidate, and fusion lines come from candidacies, never from a result.
 */
export function medslCandidateParty(
  row: Pick<MedslRow, 'partyDetailed' | 'partySimplified'>,
  parties: PartiesFile,
): string | null {
  const detailed = (row.partyDetailed ?? '').trim();
  const label = detailed !== '' ? detailed : row.partySimplified.trim();
  if (label === '' || label.toUpperCase() === NO_PARTY) {
    return null;
  }
  const lines = label.split('/').map((line) => line.trim());
  if (lines.filter((line) => line !== '').length > 1) {
    return null;
  }
  return normaliseParty(label, parties);
}

/** One row's part in a contest, its party already a party key. */
export type TallyRow = {
  candidate: string;
  votes: number;
  writein: boolean;
  magnitude: number | null;
  party: string | null;
};

/**
 * A contest's votes summed over precincts and modes: non-vote markers are never counted, an
 * aggregate write-in row counts only towards total_votes, every row's magnitude is kept.
 */
export class ContestTally {
  readonly magnitudes = new Set<number | null>();
  readonly candidates = new Map<
    string,
    { votes: number; parties: Set<string>; writein: boolean }
  >();
  aggregateWriteinVotes = 0;
  rows = 0;
  readonly slug: string;
  readonly date: string;
  readonly kind: ElectionKind;
  readonly party: string | null;

  constructor(slug: string, date: string, kind: ElectionKind, party: string | null) {
    this.slug = slug;
    this.date = date;
    this.kind = kind;
    this.party = party;
  }

  add(row: TallyRow): void {
    this.rows += 1;
    this.magnitudes.add(row.magnitude);
    const role = nameRole(row.candidate);
    if (role === 'non_vote') {
      return;
    }
    if (role === 'aggregate_writein') {
      this.aggregateWriteinVotes += row.votes;
      return;
    }
    const known = this.candidates.get(row.candidate) ?? {
      votes: 0,
      parties: new Set<string>(),
      writein: true,
    };
    known.votes += row.votes;
    known.writein = known.writein && row.writein;
    if (row.party !== null) {
      known.parties.add(row.party);
    }
    this.candidates.set(row.candidate, known);
  }

  /** The contest as buildResult takes it; a candidate whose rows carry two parties gets none. */
  input(): ContestInput {
    const candidates = new Map<string, { votes: number; party: string | null; writein: boolean }>();
    for (const [name, value] of this.candidates) {
      const [only] = value.parties;
      candidates.set(name, {
        votes: value.votes,
        party: only !== undefined && value.parties.size === 1 ? only : null,
        writein: value.writein,
      });
    }
    return {
      slug: this.slug,
      date: this.date,
      kind: this.kind,
      party: this.party,
      magnitudes: [...this.magnitudes],
      candidates,
      aggregateWriteinVotes: this.aggregateWriteinVotes,
    };
  }
}

// --- modes (PIPE-results-money step 4) ---

/** The mode a file writes a precinct's whole count under. */
export const TOTAL_MODE = 'TOTAL';

/** One candidate's votes in one precinct of one contest: its TOTAL rows and its rows of every other mode. */
export type ModeSums = { total: number | null; other: number | null };

/**
 * How a precinct's modes stand: `one_mode` when it has TOTAL rows or other rows but not both;
 * `mode_partial` when the other modes sum to at most the TOTAL, so they are a breakdown of it and
 * the TOTAL alone is counted; `mode_conflict` when they sum to more, so the contest is skipped.
 */
export type ModeOutcome = 'one_mode' | 'mode_partial' | 'mode_conflict';

export function modeOutcome(sums: ModeSums): ModeOutcome {
  if (sums.total === null || sums.other === null) {
    return 'one_mode';
  }
  return sums.other <= sums.total ? 'mode_partial' : 'mode_conflict';
}

/** The votes a precinct's candidate is counted with: the TOTAL where there is one. */
export function countedVotes(sums: ModeSums | undefined): number {
  return sums === undefined ? 0 : (sums.total ?? sums.other ?? 0);
}

/** A precinct whose other modes sum to more than its TOTAL: the contest, the precinct and both sums. */
export type ModeConflict = {
  readonly contest: string;
  readonly precinct: string;
  readonly total: number;
  readonly modes: number;
};

/**
 * The mode rule over one file: every precinct and candidate with a TOTAL row and rows of other modes
 * is judged once. A partial breakdown is counted (`partial`); a breakdown above the TOTAL is listed
 * (`conflicts`) and its contest skipped, the other contests of the file kept.
 */
export class ModeCheck {
  partial = 0;
  readonly conflicts: ModeConflict[] = [];
  private readonly conflicting = new Set<string>();

  /** Judges one precinct's candidate; the outcome as modeOutcome gives it. */
  judge(contest: string, precinct: string, sums: ModeSums): ModeOutcome {
    const outcome = modeOutcome(sums);
    if (outcome === 'mode_partial') {
      this.partial += 1;
    } else if (outcome === 'mode_conflict') {
      this.conflicting.add(contest);
      this.conflicts.push({
        contest,
        precinct,
        total: sums.total ?? 0,
        modes: sums.other ?? 0,
      });
    }
    return outcome;
  }

  /** True when a precinct of the contest has modes above its TOTAL. */
  skips(contest: string): boolean {
    return this.conflicting.has(contest);
  }

  /** How many contests are skipped. */
  get skippedContests(): number {
    return this.conflicting.size;
  }
}

type Ranked = { name: string; votes: number; party: string | null; writein: boolean };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Candidates by votes descending, then name in byte order. */
function ranked(c: ContestInput): Ranked[] {
  return [...c.candidates.entries()]
    .map(([name, value]) => ({ name, ...value }))
    .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
}

/** The contest's one magnitude, or null when its rows disagree or carry none. */
export function contestMagnitude(c: ContestInput): number | null {
  const [first] = c.magnitudes;
  if (first === undefined || first === null) {
    return null;
  }
  return c.magnitudes.every((value) => value === first) ? first : null;
}

/** The source key of a result: `<slug>|<date>|<kind>|<party or empty>`. */
export function resultKey(c: Pick<ContestInput, 'slug' | 'date' | 'kind' | 'party'>): string {
  return `${c.slug}|${c.date}|${c.kind}|${c.party ?? ''}`;
}

/** True when the contest lists more candidates than a result holds, so the list is cut. */
export function candidatesCut(c: ContestInput): boolean {
  const magnitude = contestMagnitude(c) ?? 0;
  const listed = ranked(c).filter((candidate, i) => !candidate.writein || i < magnitude);
  return listed.length > MAX_CANDIDATES;
}

/**
 * One contest's B-results row: winners are the first `magnitude` candidates by votes, then name;
 * a tie at the last winning place, magnitudes that disagree, a name that looks like personal
 * data, or a candidate name that reads as a count line no list names (`marker`) skip the contest.
 */
export function buildResult(
  c: ContestInput,
  x: {
    turnoutClass: TurnoutClass;
    sourceUrl: string;
    checkedAt: string;
    electionKeys: ReadonlySet<string>;
  },
): ResultBuild {
  const magnitude = contestMagnitude(c);
  if (magnitude === null) {
    return { skip: 'magnitude' };
  }
  const order = ranked(c);
  if (order.some((candidate) => looksPersonal(candidate.name))) {
    return { skip: 'personal_pattern' };
  }
  if (order.some((candidate) => looksLikeMarker(candidate.name))) {
    return { skip: 'marker' };
  }
  const last = order[magnitude - 1];
  const next = order[magnitude];
  if (last !== undefined && next !== undefined && last.votes === next.votes) {
    return { skip: 'tie' };
  }
  const winners = order.slice(0, magnitude);
  const lowestWinner = winners[winners.length - 1];
  const total =
    order.reduce((sum, candidate) => sum + candidate.votes, 0) + c.aggregateWriteinVotes;
  const listed = order
    .map((candidate, i) => ({ ...candidate, winner: i < magnitude }))
    .filter((candidate) => !candidate.writein || candidate.winner)
    .slice(0, MAX_CANDIDATES);
  const sourceKey = resultKey(c);
  const row = BResultSchema.parse({
    source_key: sourceKey,
    office_key: c.slug,
    election_key: x.electionKeys.has(sourceKey) ? sourceKey : null,
    election_date: c.date,
    kind: c.kind,
    party: c.party,
    turnout_class: x.turnoutClass,
    total_votes: total,
    winner_votes: lowestWinner?.votes ?? null,
    margin_votes:
      lowestWinner === undefined || next === undefined ? null : lowestWinner.votes - next.votes,
    contested: order.filter((candidate) => !candidate.writein).length > magnitude,
    candidates: listed.map((candidate) => ({
      name: candidate.name,
      party: candidate.party,
      votes: candidate.votes,
      winner: candidate.winner,
    })),
    certified: true,
    source_url: x.sourceUrl,
    checked_at: x.checkedAt,
    yes_votes: null,
    no_votes: null,
    retained: null,
  });
  return { row };
}

/** The yes share a retention rule asks for: a share of the yes and no votes (O-E). */
export type RetentionRule = {
  readonly threshold_pct: number;
  readonly comparison: 'more_than' | 'at_least';
};

/** With no template rule, a judge is retained by more than half of the yes and no votes. */
const DEFAULT_RETENTION: RetentionRule = { threshold_pct: 50, comparison: 'more_than' };

/** The candidate labels of a retention question's yes side, upper-cased (PIPE-results-money). */
export const RETENTION_YES_LABELS: ReadonlySet<string> = new Set(['YES', 'FOR', 'RETAIN']);
/** The candidate labels of a retention question's no side, upper-cased (PIPE-results-money). */
export const RETENTION_NO_LABELS: ReadonlySet<string> = new Set(['NO', 'AGAINST', 'NOT RETAIN']);

function retentionLabel(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toUpperCase();
}

type ResultContext = {
  turnoutClass: TurnoutClass;
  sourceUrl: string;
  checkedAt: string;
  electionKeys: ReadonlySet<string>;
};

/**
 * PIPE-results-money step 5: a retention contest's B-results row. Its candidates, after the marker
 * rules, are exactly one yes label and one no label (YES/NO, FOR/AGAINST, RETAIN/NOT RETAIN, any
 * case); any other list is `retention_shape`. `total_votes` is yes plus no, `retained` whether the
 * yes share meets the rule (`at_least`: at or above the threshold; `more_than`: above it; no rule:
 * more than 50), null when nobody voted; winners, margin, candidates and contested are null.
 */
export function retentionResult(
  c: ContestInput,
  retention: RetentionRule | null,
  x: ResultContext,
): ResultBuild {
  const names = [...c.candidates.keys()];
  const [yesName] = names.filter((name) => RETENTION_YES_LABELS.has(retentionLabel(name)));
  const [noName] = names.filter((name) => RETENTION_NO_LABELS.has(retentionLabel(name)));
  if (names.length !== 2 || yesName === undefined || noName === undefined) {
    return { skip: 'retention_shape' };
  }
  const yesVotes = c.candidates.get(yesName)?.votes ?? 0;
  const noVotes = c.candidates.get(noName)?.votes ?? 0;
  const total = yesVotes + noVotes;
  const rule = retention ?? DEFAULT_RETENTION;
  // The yes share against the threshold, both sides multiplied by the total.
  const yesShare = yesVotes * 100;
  const needed = rule.threshold_pct * total;
  const retained =
    total === 0 ? null : rule.comparison === 'at_least' ? yesShare >= needed : yesShare > needed;
  const sourceKey = resultKey({ slug: c.slug, date: c.date, kind: 'retention', party: null });
  const row = BResultSchema.parse({
    source_key: sourceKey,
    office_key: c.slug,
    election_key: x.electionKeys.has(sourceKey) ? sourceKey : null,
    election_date: c.date,
    kind: 'retention',
    party: null,
    turnout_class: x.turnoutClass,
    total_votes: total,
    winner_votes: null,
    margin_votes: null,
    contested: null,
    candidates: null,
    certified: true,
    source_url: x.sourceUrl,
    checked_at: x.checkedAt,
    yes_votes: yesVotes,
    no_votes: noVotes,
    retained,
  });
  return { row };
}

/**
 * A contest's row: a `retention` contest through retentionResult with its office's rule, any other
 * through buildResult.
 */
export function buildContestResult(
  c: ContestInput,
  retention: RetentionRule | null,
  x: ResultContext,
): ResultBuild {
  return c.kind === 'retention' ? retentionResult(c, retention, x) : buildResult(c, x);
}

function winnerNames(row: BResult): readonly string[] {
  return (row.candidates ?? []).filter((candidate) => candidate.winner).map((c) => c.name);
}

/**
 * PIPE-results-money: a special Senate contest whose winner also won the state's regular Senate
 * contest on the same date is senate_special_ambiguous. Names are compared byte for byte.
 */
export function dropSpecialsWonByRegularWinner(
  built: readonly BuiltContest[],
  senateSlugs: ReadonlySet<string>,
): { kept: readonly BuiltContest[]; unmatched: readonly BuiltContest[] } {
  const regularWinners = new Map<string, Set<string>>();
  for (const { row } of built) {
    if (row.kind === 'special' || !senateSlugs.has(row.office_key)) {
      continue;
    }
    const names = regularWinners.get(row.election_date) ?? new Set<string>();
    for (const name of winnerNames(row)) {
      names.add(name);
    }
    regularWinners.set(row.election_date, names);
  }
  const kept: BuiltContest[] = [];
  const unmatched: BuiltContest[] = [];
  for (const contest of built) {
    const { row } = contest;
    const regular = regularWinners.get(row.election_date);
    const isSpecialSenate = row.kind === 'special' && senateSlugs.has(row.office_key);
    if (isSpecialSenate && regular !== undefined && winnerNames(row).some((n) => regular.has(n))) {
      unmatched.push(contest);
    } else {
      kept.push(contest);
    }
  }
  return { kept, unmatched };
}

/** Two contests that build the same source key (two office strings mapped to one office): both are dropped. */
export function dropDuplicateContests(built: readonly BuiltContest[]): {
  kept: readonly BuiltContest[];
  dropped: number;
} {
  const perKey = new Map<string, number>();
  for (const { row } of built) {
    perKey.set(row.source_key, (perKey.get(row.source_key) ?? 0) + 1);
  }
  const kept = built.filter(({ row }) => perKey.get(row.source_key) === 1);
  return { kept, dropped: built.length - kept.length };
}

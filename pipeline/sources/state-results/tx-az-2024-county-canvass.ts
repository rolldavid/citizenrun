// 2024 Texas contested county posts and Arizona school board county-canvass reconciliation helpers.
//
// Texas contested county posts:
//   - Extracts contested county races (>= 2 qualified candidates, or 1 ballot + >= 1 declared
//     write-in) from the Texas Secretary of State qualified candidate list, strictly excluding
//     single-name unopposed races so single-name winners from `tx-sos-unopposed.ts` are never
//     duplicated.
//   - Matches official county canvass tallies against those contested state races and accepts a
//     county winner ONLY when the candidate name agrees with the state candidate list (guarding
//     against scanned-PDF OCR garble, misaligned rows, ties, zero-vote rows, and unofficial files).
//
// Arizona 2024 school board county canvass:
//   - Separates side-by-side 4-year (full term) and 2-year (short/unexpired term) school board
//     contests carrying district numbers (`USD #27`, `SD #10`, `No. 3`).
//   - Enforces official county canvass primacy: requires official/certified county canvass files
//     (or explicit County Board of Supervisors canvass-adoption proof for counties whose canvass
//     packet prints `UNOFFICIAL` on each page despite formal board certification).
//   - Treats volunteer/OpenElections copies strictly as cross-check corroboration, NEVER as sole
//     primary proof to seat a winner.
import { looksPersonal } from '@citizenrun/shared';
import { containsPii } from '../state-local-rosters/unopposed-winners.ts';
import { sortTallies } from './read.ts';
import type { TxQualifiedCandidate } from './tx-sos-unopposed.ts';
import type { ContestTally } from './types.ts';
import { suspiciousWinnerReason } from './winner-guard.ts';

// --- Shared Name & Contest Normalization --------------------------------------------------------

const NAME_SUFFIX_RE = /\b(?:jr|sr|ii|iii|iv|v)\b\.?/gu;
const QUOTED_NICKNAME_RE = /["'\u201c\u201d][^"'\u201c\u201d]{1,30}["'\u201c\u201d]/gu;
const PAREN_TAG_RE = /\([^)]{1,30}\)/gu;
const UNEXPIRED_RE =
  /\b(?:unexpired(?:\s+term)?|partial\s+term|short\s+term|2[- ]?yr|2[- ]?year)\b/iu;

function cleanSpaces(raw: string): string {
  return raw.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function flipLastFirst(raw: string): string {
  const cleaned = cleanSpaces(raw);
  const comma = cleaned.indexOf(',');
  if (comma === -1) return cleaned;
  const last = cleaned.slice(0, comma).trim();
  const rest = cleaned.slice(comma + 1).trim();
  // Keep `First Last, Jr.` untouched; only flip `Last, First ...`.
  if (/^(?:jr|sr|ii|iii|iv|v)\.?$/iu.test(rest)) {
    return `${last} ${rest}`.trim();
  }
  return `${rest} ${last}`.trim();
}

function tokenizePersonName(raw: string): readonly string[] {
  const flipped = flipLastFirst(raw)
    .replace(QUOTED_NICKNAME_RE, ' ')
    .replace(PAREN_TAG_RE, ' ')
    .toLowerCase()
    .replace(NAME_SUFFIX_RE, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  if (flipped === '') return [];
  return flipped.split(' ').filter((token) => token.length > 0);
}

/**
 * Deterministic candidate-name agreement between an official Texas Secretary of State candidate
 * list entry and a county canvass (or OCR'd scan) entry:
 * - Exact token equality (ignoring case, punctuation, quoted nicknames, and suffixes)
 * - Same surname + same first name (allowing an extra or missing middle name/initial)
 * - Never guesses on surname-only or single-token OCR fragments.
 */
export function txCandidateNamesMatch(stateName: string, countyName: string): boolean {
  const a = tokenizePersonName(stateName);
  const b = tokenizePersonName(countyName);
  if (a.length < 2 || b.length < 2) return false;
  if (a.length === b.length && a.every((tok, idx) => tok === b[idx])) {
    return true;
  }
  const aFirst = a[0];
  const bFirst = b[0];
  const aLast = a[a.length - 1];
  const bLast = b[b.length - 1];
  if (aFirst === undefined || bFirst === undefined || aLast === undefined || bLast === undefined) {
    return false;
  }
  if (aLast !== bLast) return false;
  if (aFirst === bFirst) {
    // Check middle tokens do not actively contradict each other (e.g. `Jane A Doe` vs `Jane B Doe`).
    const aMid = a.slice(1, -1);
    const bMid = b.slice(1, -1);
    if (aMid.length === 0 || bMid.length === 0) return true;
    const am = aMid[0] ?? '';
    const bm = bMid[0] ?? '';
    return am === bm || am.startsWith(bm) || bm.startsWith(am);
  }
  return false;
}

function normalizeTxCountyKey(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return cleanSpaces(raw)
    .toUpperCase()
    .replace(/^COUNTY\s*[:=-]\s*/u, '')
    .replace(/\s+COUNTY$/u, '')
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
}

/** Canonicalizes a Texas county contest heading into a stable `(officeKey, unexpired)` pair. */
export function normalizeTxCountyContestKey(
  office: string,
  districtText?: string | null,
): {
  readonly key: string;
  readonly unexpired: boolean;
} {
  const unexpired = UNEXPIRED_RE.test(office);
  let folded = cleanSpaces(office)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .replace(/\b(?:DEM|REP|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|LIB|GRN)\b/gu, ' ')
    .replace(/\b(?:UNEXPIRED|FULL|SHORT|PARTIAL|4 YEAR|2 YEAR|4YR|2YR)(?: TERM)?\b/gu, ' ')
    .replace(/\bVOTE FOR 1\b/gu, ' ')
    .replace(/\b(?:PCT|PREC)\b/gu, 'PRECINCT')
    .replace(/\bPRECINCT NO 0*(\d+)\b/gu, 'PRECINCT $1')
    .replace(/\bPRECINCT 0*(\d+)\b/gu, 'PRECINCT $1')
    .replace(/\bCO COMM\b/gu, 'COUNTY COMMISSIONER')
    .replace(/\bCOUNTY COMM\b/gu, 'COUNTY COMMISSIONER')
    .replace(/\bCO JUDGE\b/gu, 'COUNTY JUDGE')
    .replace(/\bCO CLERK\b/gu, 'COUNTY CLERK')
    .replace(/\bDIST CLERK\b/gu, 'DISTRICT CLERK')
    .replace(/\bCO SHERIFF\b/gu, 'COUNTY SHERIFF')
    .replace(/\bCO TREASURER\b/gu, 'COUNTY TREASURER')
    .replace(/\bCO ATTY\b/gu, 'COUNTY ATTORNEY')
    .replace(/\bTAX ASSESSOR(?:\s+AND)?\s+COLLECTOR\b/gu, 'TAX ASSESSOR COLLECTOR')
    .replace(/\s+/gu, ' ')
    .trim();

  if (folded === 'COUNTY SHERIFF') folded = 'SHERIFF';
  if (folded === 'COUNTY DISTRICT CLERK') folded = 'DISTRICT CLERK';
  if (folded === 'COUNTY TAX ASSESSOR COLLECTOR') folded = 'TAX ASSESSOR COLLECTOR';

  // Rewrite precinct-first commissioner forms (`PRECINCT 1 COUNTY COMMISSIONER`, `PRECINCT 3 COMMISSIONER`).
  const pctFirst =
    /^PRECINCT 0*([1-4]) (?:COUNTY )?COMMISSIONER$/u.exec(folded) ??
    /^(?:COUNTY )?COMMISSIONER 0*([1-4])$/u.exec(folded);
  if (pctFirst?.[1] !== undefined) {
    folded = `COUNTY COMMISSIONER PRECINCT ${pctFirst[1]}`;
  } else if (/^COMMISSIONER PRECINCT ([1-4])$/u.test(folded)) {
    folded = `COUNTY ${folded}`;
  } else if (
    folded === 'COUNTY COMMISSIONER' &&
    districtText !== null &&
    districtText !== undefined
  ) {
    const dist = cleanSpaces(districtText)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/gu, ' ')
      .trim();
    const num = /^(?:(?:PCT|PREC|PRECINCT|DIST|DISTRICT)(?: NO)? )?0*([1-4])$/u.exec(dist)?.[1];
    if (num !== undefined) {
      folded = `COUNTY COMMISSIONER PRECINCT ${num}`;
    }
  }

  return { key: `${folded}|${unexpired ? 'unexpired' : 'regular'}`, unexpired };
}

// --- Texas 2024 Contested County Posts Reconciliation -------------------------------------------

export type TxContestedStateRace = {
  readonly county: string;
  readonly countyKey: string;
  readonly office: string;
  readonly contestKey: string;
  readonly unexpired: boolean;
  readonly candidates: readonly TxQualifiedCandidate[];
};

/**
 * Extracts ONLY contested Texas county races from parsed Texas Secretary of State qualified
 * candidates (`parseTxQualifiedCandidates`), strictly leaving out single-name unopposed races so
 * `tx-sos-unopposed.ts` single-name winners are never duplicated.
 */
export function extractTxContestedStateRaces(candidates: readonly TxQualifiedCandidate[]): {
  readonly contested: readonly TxContestedStateRace[];
  readonly skippedSingleNameUnopposed: number;
} {
  type Group = {
    readonly county: string;
    readonly countyKey: string;
    readonly office: string;
    readonly contestKey: string;
    readonly unexpired: boolean;
    readonly members: Map<string, TxQualifiedCandidate>;
  };

  const groups = new Map<string, Group>();
  for (const candidate of candidates) {
    if (!candidate.active) continue;
    const county = cleanSpaces(candidate.county);
    const countyKey = normalizeTxCountyKey(county);
    const office = cleanSpaces(candidate.office);
    const name = cleanSpaces(candidate.name);
    if (countyKey === '' || office === '' || name === '') continue;

    const { key, unexpired } = normalizeTxCountyContestKey(office);
    const groupKey = `${countyKey}|${key}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = { county, countyKey, office, contestKey: key, unexpired, members: new Map() };
      groups.set(groupKey, group);
    }
    const memberKey = `${name.toUpperCase()}|${candidate.writeIn ? 'W' : 'B'}`;
    if (!group.members.has(memberKey)) {
      group.members.set(memberKey, { ...candidate, county, office, name });
    }
  }

  const contested: TxContestedStateRace[] = [];
  let skippedSingleNameUnopposed = 0;

  for (const group of groups.values()) {
    const activeList = [...group.members.values()];
    if (activeList.length === 1 && activeList[0]?.writeIn === false) {
      skippedSingleNameUnopposed += 1;
      continue;
    }
    if (activeList.length < 2) continue;
    contested.push({
      county: group.county,
      countyKey: group.countyKey,
      office: group.office,
      contestKey: group.contestKey,
      unexpired: group.unexpired,
      candidates: activeList,
    });
  }

  return { contested, skippedSingleNameUnopposed };
}

export type TxCountyCanvassRejectionReason =
  | 'unofficial_canvass'
  | 'single_name_unopposed_excluded'
  | 'no_matching_contested_state_race'
  | 'winner_not_on_state_list'
  | 'ambiguous_state_name_match'
  | 'tie_or_zero_votes'
  | 'writein_led_not_in_state_list'
  | 'unsafe_candidate_name';

export type TxCountyCanvassReconciliation = {
  readonly tallies: readonly ContestTally[];
  readonly skippedSingleNameUnopposed: number;
  readonly rejected: readonly {
    readonly county: string | null;
    readonly contestName: string;
    readonly reason: TxCountyCanvassRejectionReason;
  }[];
};

function isSafePersonName(name: string): boolean {
  const cleaned = cleanSpaces(name);
  if (cleaned === '') return false;
  if (looksPersonal(cleaned) || containsPii(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;
  return true;
}

/**
 * Reconciles official Texas county canvass tallies against contested 2024 county races from the
 * Texas Secretary of State qualified candidate list:
 * - Strictly skips single-name unopposed races (handled separately by `tx-sos-unopposed.ts`).
 * - Refuses unofficial county files (`certified: false`).
 * - Enforces the two-source agreement rule: accepts a county winner ONLY when the winning name
 *   uniquely matches a qualified candidate on the state list for that county and contest.
 * - Replaces OCR-noisy county strings with the state list's canonical name and party while
 *   preserving official county canvass vote totals.
 */
export function reconcileTxContestedCountyCanvass(input: {
  readonly stateCandidates: readonly TxQualifiedCandidate[];
  readonly countyTallies: readonly ContestTally[];
  readonly countyName?: string | null;
  readonly certified: boolean;
  readonly electionLabel?: string | null;
}): TxCountyCanvassReconciliation {
  const { contested, skippedSingleNameUnopposed } = extractTxContestedStateRaces(
    input.stateCandidates,
  );
  const rejected: {
    readonly county: string | null;
    readonly contestName: string;
    readonly reason: TxCountyCanvassRejectionReason;
  }[] = [];

  if (!input.certified) {
    for (const tally of input.countyTallies) {
      rejected.push({
        county: tally.jurisdictionText ?? input.countyName ?? null,
        contestName: tally.contestName,
        reason: 'unofficial_canvass',
      });
    }
    return { tallies: [], skippedSingleNameUnopposed, rejected };
  }

  // Track single-name unopposed race keys so we explicitly categorize them as excluded.
  const singleNameKeys = new Set<string>();
  {
    const counts = new Map<string, { count: number; writeIn: boolean }>();
    for (const c of input.stateCandidates) {
      if (!c.active) continue;
      const ck = normalizeTxCountyKey(c.county);
      const { key } = normalizeTxCountyContestKey(c.office);
      const fullKey = `${ck}|${key}`;
      const prev = counts.get(fullKey) ?? { count: 0, writeIn: false };
      counts.set(fullKey, { count: prev.count + 1, writeIn: prev.writeIn || c.writeIn });
    }
    for (const [k, info] of counts) {
      if (info.count === 1 && !info.writeIn) singleNameKeys.add(k);
    }
  }

  const contestedByKey = new Map<string, TxContestedStateRace>();
  for (const race of contested) {
    contestedByKey.set(`${race.countyKey}|${race.contestKey}`, race);
  }

  const accepted: ContestTally[] = [];
  const emittedKeys = new Set<string>();

  for (const tally of input.countyTallies) {
    const countyRaw = tally.jurisdictionText ?? input.countyName ?? null;
    const countyKey = normalizeTxCountyKey(countyRaw);
    const { key: contestKey } = normalizeTxCountyContestKey(tally.contestName, tally.districtText);
    const lookupKey = `${countyKey}|${contestKey}`;

    if (singleNameKeys.has(lookupKey)) {
      rejected.push({
        county: countyRaw,
        contestName: tally.contestName,
        reason: 'single_name_unopposed_excluded',
      });
      continue;
    }

    const stateRace = contestedByKey.get(lookupKey);
    if (stateRace === undefined) {
      rejected.push({
        county: countyRaw,
        contestName: tally.contestName,
        reason: 'no_matching_contested_state_race',
      });
      continue;
    }
    if (emittedKeys.has(lookupKey)) continue;

    // Determine county canvass leader (single-seat county posts).
    const positive = tally.candidates
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    const leader = positive[0];
    const runnerUp = positive[1];
    if (leader === undefined || (runnerUp !== undefined && leader.votes === runnerUp.votes)) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'tie_or_zero_votes',
      });
      continue;
    }
    if (tally.writeInTotal >= leader.votes) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'writein_led_not_in_state_list',
      });
      continue;
    }

    const leaderMatches = stateRace.candidates.filter((sc) =>
      txCandidateNamesMatch(sc.name, leader.name),
    );
    if (leaderMatches.length === 0) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'winner_not_on_state_list',
      });
      continue;
    }
    if (leaderMatches.length > 1) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'ambiguous_state_name_match',
      });
      continue;
    }
    const matchedWinner = leaderMatches[0];
    if (matchedWinner === undefined || !isSafePersonName(matchedWinner.name)) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'unsafe_candidate_name',
      });
      continue;
    }

    // Canonicalize every matched candidate from the county canvass against the state list.
    const mergedCandidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
      readonly isWinner: boolean;
    }[] = [];
    const seenStateNames = new Set<string>();

    for (const c of positive) {
      const hits = stateRace.candidates.filter((sc) => txCandidateNamesMatch(sc.name, c.name));
      const canonical = hits.length === 1 ? hits[0] : undefined;
      if (canonical === undefined) continue;
      const key = canonical.name.toUpperCase();
      if (seenStateNames.has(key)) continue;
      if (!isSafePersonName(canonical.name)) continue;
      seenStateNames.add(key);
      mergedCandidates.push({
        name: canonical.name,
        partyText: canonical.party ?? c.partyText,
        votes: c.votes,
        writeIn: canonical.writeIn,
        isWinner: canonical.name === matchedWinner.name,
      });
    }

    if (mergedCandidates.length === 0) {
      rejected.push({
        county: stateRace.county,
        contestName: tally.contestName,
        reason: 'winner_not_on_state_list',
      });
      continue;
    }

    emittedKeys.add(lookupKey);
    accepted.push({
      contestName: stateRace.office,
      jurisdictionText: stateRace.county,
      districtText: null,
      partyText: null,
      electionLabel: input.electionLabel ?? tally.electionLabel ?? '2024 General Election',
      magnitude: 1,
      candidates: mergedCandidates,
      writeInTotal: tally.writeInTotal,
      certifiedWinners: [matchedWinner.name],
    });
  }

  return {
    tallies: sortTallies(accepted),
    skippedSingleNameUnopposed,
    rejected,
  };
}

// --- Arizona 2024 School Board Canvass & OpenElections Corroboration ----------------------------

export type AzSchoolTermKind = 'full_4yr' | 'short_2yr' | 'unspecified';

export type AzSchoolContestMetadata = {
  readonly districtKey: string;
  readonly districtNumber: string | null;
  readonly termKind: AzSchoolTermKind;
  readonly termYears: 4 | 2 | null;
  /** True when a 2024 two-year / short-term seat expired at the end of 2026. */
  readonly endedBy2026: boolean;
};

const AZ_SHORT_2YR_RE =
  /\b(?:(?:2[- ]?year|2[- ]?yr|two[- ]?year|short|unexpired|partial)(?:\s+term)?|to\s+fill\s+(?:a\s+)?vacancy)\b/iu;
const AZ_FULL_4YR_RE = /\b(?:4[- ]?year|4[- ]?yr|four[- ]?year|full)(?:\s+term)?\b/iu;

/**
 * Extracts district identity, district number (`#27`, `No. 27`, `USD 1`, `SD #10`), and 4-year vs
 * 2-year term classification from an Arizona school board contest heading so side-by-side 4-year
 * and 2-year contests for the same district never collide.
 */
export function parseAzSchoolContestTerm(
  contestName: string,
  electionYear = 2024,
): AzSchoolContestMetadata {
  const norm = cleanSpaces(contestName);
  const termKind: AzSchoolTermKind = AZ_SHORT_2YR_RE.test(norm)
    ? 'short_2yr'
    : AZ_FULL_4YR_RE.test(norm)
      ? 'full_4yr'
      : 'unspecified';
  const termYears: 4 | 2 | null = termKind === 'short_2yr' ? 2 : termKind === 'full_4yr' ? 4 : null;

  const folded = norm
    .toLowerCase()
    .replace(/\bu\.?\s*s\.?\s*d\.?\b/gu, 'unified school district')
    .replace(/\be\.?\s*s\.?\s*d\.?\b/gu, 'elementary school district')
    .replace(/\bu\.?\s*h\.?\s*s\.?\s*d\.?\b/gu, 'union high school district')
    .replace(/\bh\.?\s*s\.?\s*d\.?\b/gu, 'high school district')
    .replace(/\bs\.?\s*d\.?\b/gu, 'school district')
    .replace(/#\s*(\d{1,3})\b/gu, 'no $1')
    .replace(/\bno\.?\s*0*(\d{1,3})\b/gu, 'no $1');

  const numMatch =
    /(?:\bno\s+|(?:school district|unified|elementary|union high|high school)\s+)0*(\d{1,3})\b/u.exec(
      folded,
    );
  const districtNumber = numMatch?.[1] ?? null;

  const districtKey = folded
    .replace(/\b(?:governing|school)?\s*board(?:\s+member)?\b/gu, ' ')
    .replace(/\b(?:member\s+of\s+the|trustee)\b/gu, ' ')
    .replace(AZ_SHORT_2YR_RE, ' ')
    .replace(AZ_FULL_4YR_RE, ' ')
    .replace(/\b(?:vote\s+for|elect)(?:\s+up\s+to)?\s+\d{1,2}\b/gu, ' ')
    .replace(/\b(?:unified|elementary|union\s+high|high|school|district|no)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

  return {
    districtKey,
    districtNumber,
    termKind,
    termYears,
    endedBy2026: electionYear === 2024 && termKind === 'short_2yr',
  };
}

export type AzCanvassAuthorityProof =
  | { readonly kind: 'official_canvass' }
  | {
      /**
       * Used when a county's canvass packet PDF prints `UNOFFICIAL` on each page (for example
       * Navajo County 2024) even though the County Board of Supervisors formally voted to adopt
       * the canvass: certification rests on the board adoption record, never on the raw page text.
       */
      readonly kind: 'board_of_supervisors_adoption';
      readonly adoptedOn: string;
      readonly minutesOrResolutionUrl: string;
    }
  | { readonly kind: 'unofficial_only' };

export type AzCorroborationStatus = 'corroborated' | 'primary_only' | 'discrepancy';

export type AzReconciledSchoolContest = {
  readonly tally: ContestTally;
  readonly metadata: AzSchoolContestMetadata;
  readonly certified: boolean;
  readonly corroboration: AzCorroborationStatus;
  readonly winners: readonly string[];
  readonly tieAtCutoff: boolean;
  readonly writeInDisplacedSeat: boolean;
  readonly discrepancyDetail: string | null;
};

export type AzSchoolCanvassReconciliation = {
  readonly contests: readonly AzReconciledSchoolContest[];
  /** Contests present ONLY in an OpenElections copy are strictly rejected — copies never seat anyone. */
  readonly rejectedCopyOnly: readonly {
    readonly contestName: string;
    readonly reason: 'copy_only_not_primary';
  }[];
  readonly rejectedUnofficialPrimary: boolean;
};

function azContestMatchKey(meta: AzSchoolContestMetadata): string {
  const numPart = meta.districtNumber ?? '';
  return `${meta.districtKey}|${numPart}|${meta.termKind}`;
}

function selectAzMultiSeatWinners(tally: ContestTally): {
  readonly winners: readonly string[];
  readonly tieAtCutoff: boolean;
  readonly writeInDisplacedSeat: boolean;
} {
  const seats = tally.magnitude ?? 1;
  type Entry =
    | { readonly kind: 'candidate'; readonly name: string; readonly votes: number }
    | { readonly kind: 'writein'; readonly votes: number };

  const ranked: Entry[] = tally.candidates
    .filter((c) => c.votes > 0 && isSafePersonName(c.name))
    .map((c) => ({ kind: 'candidate' as const, name: c.name, votes: c.votes }));
  if (tally.writeInTotal > 0) {
    ranked.push({ kind: 'writein', votes: tally.writeInTotal });
  }
  ranked.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes;
    if (a.kind === 'writein' && b.kind !== 'writein') return -1;
    if (b.kind === 'writein' && a.kind !== 'writein') return 1;
    if (a.kind === 'candidate' && b.kind === 'candidate') return a.name.localeCompare(b.name);
    return 0;
  });

  const cutoff = ranked[seats - 1];
  const next = ranked[seats];
  const tieAtCutoff = cutoff !== undefined && next !== undefined && cutoff.votes === next.votes;
  const eligible = tieAtCutoff
    ? ranked.filter((entry) => entry.votes > cutoff.votes)
    : ranked.slice(0, seats);

  const winners: string[] = [];
  let writeInDisplacedSeat = false;
  for (const entry of eligible) {
    if (entry.kind === 'writein') {
      writeInDisplacedSeat = true;
    } else {
      winners.push(entry.name);
    }
  }
  return { winners, tieAtCutoff, writeInDisplacedSeat };
}

/**
 * Reconciles official Arizona county canvass school board tallies with optional OpenElections copy
 * tallies used strictly for cross-check corroboration:
 * - Official county canvass (or explicit Board of Supervisors canvass adoption proof) is ALWAYS
 *   required as primary proof; uncertified `unofficial_only` packets are rejected.
 * - Any contest found ONLY in OpenElections copy tallies is rejected (`copy_only_not_primary`)
 *   and NEVER emitted as a certified result or winner.
 * - Preserves separate entries for side-by-side 4-year and 2-year seats of the same school board.
 */
export function reconcileAzSchoolCanvassWithCopy(input: {
  readonly officialCanvassTallies: readonly ContestTally[];
  readonly authorityProof: AzCanvassAuthorityProof;
  readonly openElectionsCopyTallies?: readonly ContestTally[];
  readonly electionYear?: number;
}): AzSchoolCanvassReconciliation {
  const electionYear = input.electionYear ?? 2024;
  const isCertifiedPrimary =
    input.authorityProof.kind === 'official_canvass' ||
    (input.authorityProof.kind === 'board_of_supervisors_adoption' &&
      /^\d{4}-\d{2}-\d{2}$/u.test(input.authorityProof.adoptedOn) &&
      /^https:\/\//iu.test(input.authorityProof.minutesOrResolutionUrl));

  const copyList = input.openElectionsCopyTallies ?? [];

  if (!isCertifiedPrimary) {
    return {
      contests: [],
      rejectedCopyOnly: copyList.map((t) => ({
        contestName: t.contestName,
        reason: 'copy_only_not_primary' as const,
      })),
      rejectedUnofficialPrimary: true,
    };
  }

  // Index OpenElections copy tallies by `(districtKey, districtNumber, termKind)` for cross-check only.
  const copyByKey = new Map<string, ContestTally>();
  for (const copyTally of copyList) {
    const meta = parseAzSchoolContestTerm(copyTally.contestName, electionYear);
    copyByKey.set(azContestMatchKey(meta), copyTally);
  }

  const matchedCopyKeys = new Set<string>();
  const contests: AzReconciledSchoolContest[] = [];

  for (const primary of input.officialCanvassTallies) {
    const metadata = parseAzSchoolContestTerm(primary.contestName, electionYear);
    const key = azContestMatchKey(metadata);
    const { winners, tieAtCutoff, writeInDisplacedSeat } = selectAzMultiSeatWinners(primary);

    const copy = copyByKey.get(key);
    let corroboration: AzCorroborationStatus = 'primary_only';
    let discrepancyDetail: string | null = null;

    if (copy !== undefined) {
      matchedCopyKeys.add(key);
      const copyOutcome = selectAzMultiSeatWinners(copy);
      const sameWinnerCount = winners.length === copyOutcome.winners.length;
      const allWinnersMatch =
        sameWinnerCount &&
        winners.every((w) => copyOutcome.winners.some((cw) => txCandidateNamesMatch(w, cw)));

      if (allWinnersMatch && tieAtCutoff === copyOutcome.tieAtCutoff) {
        corroboration = 'corroborated';
      } else {
        corroboration = 'discrepancy';
        discrepancyDetail = `Official canvass winners [${winners.join(', ')}] differ from OpenElections copy [${copyOutcome.winners.join(', ')}]`;
      }
    }

    contests.push({
      tally: primary,
      metadata,
      certified: true,
      corroboration,
      winners,
      tieAtCutoff,
      writeInDisplacedSeat,
      discrepancyDetail,
    });
  }

  // Any contest present ONLY in the OpenElections copy is strictly refused — never promoted.
  const rejectedCopyOnly: {
    readonly contestName: string;
    readonly reason: 'copy_only_not_primary';
  }[] = [];
  for (const [key, copyTally] of copyByKey) {
    if (!matchedCopyKeys.has(key)) {
      rejectedCopyOnly.push({
        contestName: copyTally.contestName,
        reason: 'copy_only_not_primary',
      });
    }
  }

  return {
    contests,
    rejectedCopyOnly,
    rejectedUnofficialPrimary: false,
  };
}

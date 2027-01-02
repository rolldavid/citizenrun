// Shared winner-name and cross-contest sanity guards for results parsers and the results stage.
// Blocks precinct rows, numeric labels, page furniture, and repeated non-candidate strings from
// being published or certified as election winners.

/** Default minimum number of distinct contests in one file before a repeated winner is refused. */
export const REPEATED_WINNER_THRESHOLD = 3;

const DIGIT_RE = /\d/u;
const LETTER_RE = /\p{L}/u;
const HASH_RE = /#/u;
const PRECINCT_WORD_RE = /\bprecincts?\b/iu;
const DECLINED_OR_RESIGNED_RE = /\b(?:declined|resigned)\b/iu;

const PAGE_FURNITURE_RE =
  /^(?:contest\s+totals?|total\s+votes(?:\s+cast)?|cast\s+votes|voters?\s+cast|total\s+voters?\s+cast|continuing\s+ballots?|exhausted(?:\s+ballots?)?|summary\s+results?\s+report|election\s+summary(?:\s+report)?|official\s+(?:results?|canvass|summary|final|election\s+results?)|certified\s+(?:official|final|canvass|results?)|statement\s+of\s+votes\s+cast|page\s+\d+(?:\s+of\s+\d+)?|run\s+(?:date|time).*|printed\s+on.*|report\s+generated.*|registered\s+voters|ballots?\s+cast|times\s+(?:cast|counted|blanked)|voter\s+turnout|turnout|precincts?\s+(?:reported|reporting|counted)|electionware|dominion\s+voting.*|hart\s+intercivic.*|verity\b.*|statistics\b.*)$/iu;

export type SuspiciousWinnerReason =
  'digit' | 'hash' | 'precinct' | 'page_furniture' | 'declined_or_resigned' | 'no_letters';

/** Normalizes a candidate name for cross-contest repetition checks within one file. */
export function normalizeWinnerKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/gu, ' ');
}

/** True when a parsed label looks like report headers, footers, or summary totals rather than a person. */
export function isPageFurnitureName(name: string): boolean {
  const cleaned = name.trim().replace(/\s+/gu, ' ');
  return cleaned !== '' && PAGE_FURNITURE_RE.test(cleaned);
}

/**
 * Returns why a winning candidate name must be refused, or `null` when it passes name-level checks.
 * Refuses any name containing a digit, `#`, the word `precinct` (case-insensitive), `declined` or
 * `resigned` status markers, report furniture, or zero letters.
 */
export function suspiciousWinnerReason(name: string): SuspiciousWinnerReason | null {
  const cleaned = name.trim().replace(/\s+/gu, ' ');
  if (cleaned === '') return null;
  if (HASH_RE.test(cleaned)) return 'hash';
  if (PRECINCT_WORD_RE.test(cleaned)) return 'precinct';
  if (DIGIT_RE.test(cleaned)) return 'digit';
  if (DECLINED_OR_RESIGNED_RE.test(cleaned)) return 'declined_or_resigned';
  if (PAGE_FURNITURE_RE.test(cleaned)) return 'page_furniture';
  if (!LETTER_RE.test(cleaned)) return 'no_letters';
  return null;
}

export type RepeatedWinnerContest = {
  readonly contestKey: string;
  readonly winners: readonly string[];
  /**
   * Optional county/jurisdiction scope (for example a county FIPS or jurisdiction key).
   * Scoping prevents distinct people who share a common name in different counties of a statewide
   * export file from being falsely flagged, while still catching precinct-row matrix errors within
   * a single county or jurisdiction.
   */
  readonly scopeKey?: string | null;
};

const DEFAULT_SCOPE_KEY = '__file__';

/** Normalizes a county/jurisdiction scope key for per-scope repetition checks. */
export function normalizeWinnerScope(scopeKey: string | null | undefined): string {
  const cleaned = (scopeKey ?? '').trim().toLowerCase().replace(/\s+/gu, ' ');
  return cleaned === '' ? DEFAULT_SCOPE_KEY : cleaned;
}

/**
 * Returns per-scope sets of normalized winner names that win `threshold` (default 3) or more
 * distinct contests within the same county/jurisdiction scope of an export file.
 */
export function repeatedScopedWinners(
  contests: readonly RepeatedWinnerContest[],
  threshold = REPEATED_WINNER_THRESHOLD,
): ReadonlyMap<string, ReadonlySet<string>> {
  const contestsByScopeWinner = new Map<string, Map<string, Set<string>>>();
  for (const contest of contests) {
    const key = contest.contestKey.trim().toLowerCase().replace(/\s+/gu, ' ');
    if (key === '') continue;
    const scope = normalizeWinnerScope(contest.scopeKey);
    let byWinner = contestsByScopeWinner.get(scope);
    if (byWinner === undefined) {
      byWinner = new Map<string, Set<string>>();
      contestsByScopeWinner.set(scope, byWinner);
    }
    for (const winner of contest.winners) {
      const norm = normalizeWinnerKey(winner);
      if (norm === '') continue;
      let seen = byWinner.get(norm);
      if (seen === undefined) {
        seen = new Set<string>();
        byWinner.set(norm, seen);
      }
      seen.add(key);
    }
  }
  const flaggedByScope = new Map<string, Set<string>>();
  for (const [scope, byWinner] of contestsByScopeWinner) {
    const flagged = new Set<string>();
    for (const [norm, seen] of byWinner) {
      if (seen.size >= threshold) {
        flagged.add(norm);
      }
    }
    if (flagged.size > 0) {
      flaggedByScope.set(scope, flagged);
    }
  }
  return flaggedByScope;
}

/**
 * Returns normalized winner names that win `threshold` (default 3) or more distinct contests
 * within a single county/jurisdiction scope of an export file, catching precinct-row matrix tables
 * whose labels lack digits without flagging distinct people who share a name across counties.
 */
export function repeatedFileWinners(
  contests: readonly RepeatedWinnerContest[],
  threshold = REPEATED_WINNER_THRESHOLD,
): ReadonlySet<string> {
  const flagged = new Set<string>();
  for (const scopeFlagged of repeatedScopedWinners(contests, threshold).values()) {
    for (const name of scopeFlagged) {
      flagged.add(name);
    }
  }
  return flagged;
}

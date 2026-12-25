// Shared winner-name and cross-contest sanity guards for results parsers and the results stage.
// Blocks precinct rows, numeric labels, page furniture, and repeated non-candidate strings from
// being published or certified as election winners.

/** Default minimum number of distinct contests in one file before a repeated winner is refused. */
export const REPEATED_WINNER_THRESHOLD = 3;

const DIGIT_RE = /\d/u;
const HASH_RE = /#/u;
const PRECINCT_WORD_RE = /\bprecincts?\b/iu;

const PAGE_FURNITURE_RE =
  /^(?:contest\s+totals?|total\s+votes(?:\s+cast)?|cast\s+votes|summary\s+results?\s+report|election\s+summary(?:\s+report)?|official\s+(?:results?|canvass|summary|final|election\s+results?)|certified\s+(?:official|final|canvass|results?)|statement\s+of\s+votes\s+cast|page\s+\d+(?:\s+of\s+\d+)?|run\s+(?:date|time).*|printed\s+on.*|report\s+generated.*|registered\s+voters|ballots?\s+cast|times\s+(?:cast|counted|blanked)|voter\s+turnout|turnout|precincts?\s+(?:reported|reporting|counted)|electionware|dominion\s+voting.*|hart\s+intercivic.*|verity\b.*|statistics\b.*)$/iu;

export type SuspiciousWinnerReason = 'digit' | 'hash' | 'precinct' | 'page_furniture';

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
 * Refuses any name containing a digit, `#`, the word `precinct` (case-insensitive), or report furniture.
 */
export function suspiciousWinnerReason(name: string): SuspiciousWinnerReason | null {
  const cleaned = name.trim().replace(/\s+/gu, ' ');
  if (cleaned === '') return null;
  if (HASH_RE.test(cleaned)) return 'hash';
  if (PRECINCT_WORD_RE.test(cleaned)) return 'precinct';
  if (DIGIT_RE.test(cleaned)) return 'digit';
  if (PAGE_FURNITURE_RE.test(cleaned)) return 'page_furniture';
  return null;
}

/**
 * Returns normalized winner names that win `threshold` (default 3) or more distinct contests
 * within a single export file, catching precinct-row matrix tables whose labels lack digits.
 */
export function repeatedFileWinners(
  contests: readonly { readonly contestKey: string; readonly winners: readonly string[] }[],
  threshold = REPEATED_WINNER_THRESHOLD,
): ReadonlySet<string> {
  const contestsByWinner = new Map<string, Set<string>>();
  for (const contest of contests) {
    const key = contest.contestKey.trim().toLowerCase().replace(/\s+/gu, ' ');
    if (key === '') continue;
    for (const winner of contest.winners) {
      const norm = normalizeWinnerKey(winner);
      if (norm === '') continue;
      let seen = contestsByWinner.get(norm);
      if (seen === undefined) {
        seen = new Set<string>();
        contestsByWinner.set(norm, seen);
      }
      seen.add(key);
    }
  }
  const flagged = new Set<string>();
  for (const [norm, seen] of contestsByWinner) {
    if (seen.size >= threshold) {
      flagged.add(norm);
    }
  }
  return flagged;
}

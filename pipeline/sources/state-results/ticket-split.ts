// Shared joint-ticket splitter for Governor / Lieutenant Governor election results.
// Splits combined candidate cells (`Governor / Lieutenant Governor`, `and`, `&`, or two-line pairs)
// into separate single-person tallies before result aggregation, and refuses any ticket cell that
// cannot be cleanly separated into two full personal names.
import type { ContestTally } from './types.ts';
import { suspiciousWinnerReason } from './winner-guard.ts';

const EXCLUDED_GOVERNOR_CONTEST_RE =
  /\b(?:governor'?s\s+council|board\s+of\s+governors|vice\s+governor|lieutenant\s+governor\s+only)\b/iu;

const LIEUTENANT_GOVERNOR_PHRASE_RE = /\b(?:lieutenant|lt\.?)\s+governor\b/giu;
const GOVERNOR_WORD_RE = /\bgovernor\b/iu;

const TICKET_SEPARATOR_RE = /(?:\s*\/\s*|\s*&\s*|\s+\band\b\s+)/iu;
const HAS_TICKET_SEPARATOR_RE = /(?:\/|&|\s+\band\b\s+|\r?\n)/iu;

const LEADING_ROLE_RE =
  /^(?:for\s+)?(?:(?:lieutenant|lt\.?)\s*gov(?:ernor)?\.?|gov(?:ernor)?\.?)\s*[:\-–—]?\s+/iu;
const TRAILING_ROLE_RE =
  /\s*[-–—(]?\s*(?:for\s+)?(?:(?:lieutenant|lt\.?)\s*gov(?:ernor)?\.?|gov(?:ernor)?\.?)\)?$/iu;
const LEADING_PARTY_TAG_RE =
  /^\((?:D|R|I|L|G|C|W|DEM|REP|IND|LIB|GRN|CON|WOR|WFP|NP|NPA|UNA)\)\s+/iu;
const TRAILING_PARTY_TAG_RE =
  /\s+\((?:D|R|I|L|G|C|W|DEM|REP|IND|LIB|GRN|CON|WOR|WFP|NP|NPA|UNA)\)$/iu;

const NON_PERSON_RE =
  /^(?:write[- ]?ins?|scattering|scattered|blank|blanks|void|undervotes?|overvotes?|no\s+candidate|none\s+of\s+(?:the\s+above|these\s+candidates)|unopposed|other|miscellaneous)$/iu;

const NAME_SUFFIXES: ReadonlySet<string> = new Set([
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'md',
  'phd',
  'esq',
  'dr',
  'gov',
  'lt',
  'mr',
  'mrs',
  'ms',
  'hon',
]);

function cleanWhitespace(text: string): string {
  return text
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function stripNameFurniture(raw: string): string {
  return cleanWhitespace(raw)
    .replace(LEADING_PARTY_TAG_RE, '')
    .replace(TRAILING_PARTY_TAG_RE, '')
    .replace(LEADING_ROLE_RE, '')
    .replace(TRAILING_ROLE_RE, '')
    .replace(LEADING_PARTY_TAG_RE, '')
    .replace(TRAILING_PARTY_TAG_RE, '')
    .trim();
}

/** True when a contest heading is a Governor contest (including joint Governor/Lt. Governor tickets). */
export function isJointGovernorTicketContest(contestName: string): boolean {
  const cleaned = cleanWhitespace(contestName);
  if (cleaned === '' || EXCLUDED_GOVERNOR_CONTEST_RE.test(cleaned)) return false;
  const withoutLtGov = cleaned.replace(LIEUTENANT_GOVERNOR_PHRASE_RE, ' ');
  return GOVERNOR_WORD_RE.test(withoutLtGov);
}

/** True when a contest heading is a standalone Lieutenant Governor contest (not a joint Governor ticket). */
export function isStandaloneLieutenantGovernorContest(contestName: string): boolean {
  const cleaned = cleanWhitespace(contestName);
  if (cleaned === '' || EXCLUDED_GOVERNOR_CONTEST_RE.test(cleaned)) return false;
  return LIEUTENANT_GOVERNOR_PHRASE_RE.test(cleaned) && !isJointGovernorTicketContest(cleaned);
}

/** True when a raw candidate cell contains a joint-ticket separator (`/`, `&`, `and`, or a line break). */
export function hasTicketSeparator(rawName: string): boolean {
  return HAS_TICKET_SEPARATOR_RE.test(rawName.replace(/\u00a0/gu, ' ').trim());
}

/**
 * True when `rawName` looks like a single complete person name (at least two non-suffix alphabetic
 * tokens, at least one token with two or more letters, and no digits, `#`, precinct, or furniture).
 */
export function isCleanPersonName(rawName: string): boolean {
  const cleaned = cleanWhitespace(rawName);
  if (cleaned === '') return false;
  if (/[/&;|]/u.test(cleaned)) return false;
  if (NON_PERSON_RE.test(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;

  const rawTokens = cleaned.split(/[\s,]+/u);
  const coreTokens: string[] = [];
  for (const rawToken of rawTokens) {
    const stripped = rawToken.replace(/^['"“”‘’().,-]+|['"“”‘’().,-]+$/gu, '');
    if (stripped === '') continue;
    const lowered = stripped.replace(/\./gu, '').toLowerCase();
    if (NAME_SUFFIXES.has(lowered)) continue;
    if (!/\p{L}/u.test(stripped)) continue;
    coreTokens.push(stripped);
  }
  if (coreTokens.length < 2) return false;
  const hasFullWord = coreTokens.some((token) => (token.match(/\p{L}/gu)?.length ?? 0) >= 2);
  return hasFullWord;
}

export type SplitTicketPair = {
  readonly governor: string;
  readonly lieutenantGovernor: string;
};

/**
 * Splits a joint Governor + Lieutenant Governor ticket cell into two validated personal names.
 * Returns `null` for lone surnames, missing halves, three-way splits, or any ambiguous cell.
 */
export function splitTicketName(rawName: string): SplitTicketPair | null {
  const normalized = rawName.replace(/\u00a0/gu, ' ').trim();
  if (normalized === '') return null;

  let parts: string[];
  const collapsed = normalized.replace(/\r?\n/gu, ' ');
  if (TICKET_SEPARATOR_RE.test(collapsed)) {
    parts = collapsed.split(TICKET_SEPARATOR_RE);
  } else if (/\r?\n/u.test(normalized)) {
    parts = normalized
      .split(/\r?\n+/u)
      .map((line) => line.trim())
      .filter((line) => line !== '');
  } else {
    return null;
  }

  if (parts.length !== 2) return null;
  const governor = stripNameFurniture(parts[0] ?? '');
  const lieutenantGovernor = stripNameFurniture(parts[1] ?? '');
  if (!isCleanPersonName(governor) || !isCleanPersonName(lieutenantGovernor)) {
    return null;
  }
  return { governor, lieutenantGovernor };
}

export type SplitJointGovernorResult =
  | { readonly status: 'not_governor'; readonly tally: ContestTally }
  | { readonly status: 'single'; readonly tally: ContestTally }
  | {
      readonly status: 'split';
      readonly governorTally: ContestTally;
      readonly lieutenantGovernorTally: ContestTally | null;
    }
  | {
      readonly status: 'refused';
      readonly reason: 'unsplit_ticket_cell' | 'invalid_ticket_candidate';
    };

/**
 * Inspects a single contest tally. If it is a Governor contest carrying joint-ticket candidate
 * cells, splits every candidate into separate Governor (first name) and Lieutenant Governor
 * (second name) tallies with identical vote counts. Refuses the entire tally if any ticket cell
 * cannot be cleanly split into two full personal names.
 */
export function splitJointGovernorTally(tally: ContestTally): SplitJointGovernorResult {
  if (!isJointGovernorTicketContest(tally.contestName)) {
    return { status: 'not_governor', tally };
  }
  const hasAnySeparator = tally.candidates.some((candidate) => hasTicketSeparator(candidate.name));
  if (!hasAnySeparator) {
    return { status: 'single', tally };
  }

  const governorCandidates: ContestTally['candidates'][number][] = [];
  const ltGovCandidates: ContestTally['candidates'][number][] = [];

  for (const candidate of tally.candidates) {
    if (hasTicketSeparator(candidate.name)) {
      const pair = splitTicketName(candidate.name);
      if (pair === null) {
        return { status: 'refused', reason: 'unsplit_ticket_cell' };
      }
      governorCandidates.push({ ...candidate, name: pair.governor });
      ltGovCandidates.push({ ...candidate, name: pair.lieutenantGovernor });
      continue;
    }
    if (candidate.writeIn) {
      governorCandidates.push(candidate);
      continue;
    }
    if (!isCleanPersonName(candidate.name)) {
      return { status: 'refused', reason: 'invalid_ticket_candidate' };
    }
    governorCandidates.push(candidate);
  }

  const governorTally: ContestTally = {
    ...tally,
    candidates: governorCandidates,
  };
  const lieutenantGovernorTally: ContestTally | null =
    ltGovCandidates.length > 0
      ? {
          ...tally,
          contestName: 'Lieutenant Governor',
          candidates: ltGovCandidates,
        }
      : null;

  return { status: 'split', governorTally, lieutenantGovernorTally };
}

function ltGovScopeKey(tally: Pick<ContestTally, 'jurisdictionText' | 'partyText'>): string {
  return `${(tally.jurisdictionText ?? '').trim().toLowerCase()}|${(tally.partyText ?? '').trim().toLowerCase()}`;
}

/**
 * Expands joint Governor/Lieutenant Governor ticket tallies across one export before contest
 * placement and result aggregation. Emits separate Governor and Lieutenant Governor tallies when
 * cleanly splittable (avoiding duplicates if a separate Lieutenant Governor tally already exists),
 * and drops any joint Governor tally whose ticket cells cannot be cleanly split.
 */
export function expandJointGovernorTallies(tallies: readonly ContestTally[]): {
  readonly tallies: readonly ContestTally[];
  readonly refused: number;
} {
  const existingLtGovScopes = new Set<string>();
  for (const tally of tallies) {
    if (isStandaloneLieutenantGovernorContest(tally.contestName)) {
      existingLtGovScopes.add(ltGovScopeKey(tally));
    }
  }

  const expanded: ContestTally[] = [];
  let refused = 0;

  for (const tally of tallies) {
    const split = splitJointGovernorTally(tally);
    switch (split.status) {
      case 'not_governor':
      case 'single':
        expanded.push(split.tally);
        break;
      case 'refused':
        refused += 1;
        break;
      case 'split': {
        expanded.push(split.governorTally);
        if (split.lieutenantGovernorTally !== null) {
          const scope = ltGovScopeKey(split.lieutenantGovernorTally);
          if (!existingLtGovScopes.has(scope)) {
            existingLtGovScopes.add(scope);
            expanded.push(split.lieutenantGovernorTally);
          }
        }
        break;
      }
    }
  }

  return { tallies: expanded, refused };
}

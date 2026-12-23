import type { LinearModelFile } from '../model-file.ts';
import { middleConflict, suffixConflict } from './conflicts.ts';
import { decideFilingMatch } from './match.ts';
import type { MatchCandidate } from './match.ts';
import { nameKey } from './name-key.ts';
import { parseName } from './parse.ts';
import { trigramSimilarity } from './trigram.ts';

// The replay floor of the filing matcher: a model that sends to review what the launch rules match
// on their own is worse than the rules, however many decisions it was trained on.

/** The name pairs L-filing-match-decision auto-matches: a filing, and a person of the same office. */
export const MATCHER_FLOOR_PAIRS: readonly { readonly filing: string; readonly person: string }[] =
  [
    { filing: 'Smith, John', person: 'John Smith' },
    { filing: 'John A. Smith', person: 'John Smith' },
    { filing: 'John Smith Jr.', person: 'John Smith' },
    { filing: 'Mary Jo Kopechne', person: 'Mary Kopechne' },
    { filing: 'John Allen Smith', person: 'John Smith' },
    { filing: 'Jose Hernandez', person: 'José Hernández' },
  ];

const FLOOR_PERSON = 'floor-person';

/** How many of the pairs were matched without review, of how many. */
export type MatcherFloor = { readonly matched: number; readonly needed: number };

// The candidate the pool gives for a pair: no alias, no known party and no nickname.
function candidateOf(pair: { filing: string; person: string }): MatchCandidate {
  const filing = parseName(pair.filing);
  const person = parseName(pair.person);
  const keys = (n: { first: string | null; last: string | null }) => ({
    full: nameKey(n.first, n.last) ?? '',
    first: nameKey(n.first, null) ?? '',
    last: nameKey(null, n.last) ?? '',
  });
  const f = keys(filing);
  const p = keys(person);
  return {
    personId: FLOOR_PERSON,
    sameOffice: true,
    sameJurisdiction: true,
    nameSim: trigramSimilarity(f.full, p.full),
    lastSim: trigramSimilarity(f.last, p.last),
    firstSim: trigramSimilarity(f.first, p.first),
    sameLast: f.last !== '' && f.last === p.last,
    sameFirstInitial: f.first !== '' && f.first.charAt(0) === p.first.charAt(0),
    nicknameHit: false,
    suffixConflict: suffixConflict(filing.suffix, person.suffix),
    middleConflict: middleConflict(filing.middle, person.middle),
    aliasHit: false,
    partyMatch: null,
    notSamePerson: false,
  };
}

/** Replays the pairs through the decision with `matcher`; null replays the launch rules, which match every one. */
export function matcherFloorOf(matcher: LinearModelFile | null): MatcherFloor {
  const matched = MATCHER_FLOOR_PAIRS.filter(
    (pair) => decideFilingMatch([candidateOf(pair)], matcher).decision === 'match',
  ).length;
  return { matched, needed: MATCHER_FLOOR_PAIRS.length };
}

/** Whether the matcher matches on its own at least what the launch rules match. */
export function matcherFloorMet(floor: MatcherFloor): boolean {
  return floor.matched >= floor.needed;
}

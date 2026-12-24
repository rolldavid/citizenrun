import { describe, expect, it } from 'vitest';
import * as root from '../index.ts';
import type { LinearModelFile } from '../model-file.ts';
import { NAME_PAIRS } from './__fixtures__/name-pairs.fixtures.ts';
import { AUTO_MATCH_MIN } from './match.ts';
import { MATCHER_FLOOR_PAIRS, matcherFloorMet, matcherFloorOf } from './matcher-floor.ts';

// The replay floor: what a filing matcher has to match on its own before it can be active.

/** A matcher whose probability is `p` for an identical name in the same office and place. */
function matcherAt(p: number, partyCoef = 0): LinearModelFile {
  const zero = { coef: 0, mean: 0, scale: 1, sign: 0 } as const;
  return {
    format: 'linear-v1',
    name: 'filing_matcher',
    version: '20270401-abcdef0',
    link: 'logit',
    intercept: Math.log(p / (1 - p)) - 10,
    features: [
      { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
      { name: 'same_office', ...zero },
      { name: 'same_place', ...zero },
      { name: 'alias_hit', ...zero },
      { name: 'party_match', ...zero, coef: partyCoef },
    ],
    metrics: {},
  };
}

describe('the matcher replay floor', () => {
  it('holds exactly the fixture pairs the name rules match', () => {
    expect(MATCHER_FLOOR_PAIRS).toEqual(
      NAME_PAIRS.filter((pair) => pair.expected === 'match').map(({ filing, person }) => ({
        filing,
        person,
      })),
    );
  });

  it('the launch rules match every pair', () => {
    const rules = matcherFloorOf(null);
    expect(rules).toEqual({ matched: 6, needed: 6 });
    expect(matcherFloorMet(rules)).toBe(true);
  });

  it('a matcher that sends an identical name to review does not meet it', () => {
    // The probability a trained matcher gave an identical name in the same office.
    const floor = matcherFloorOf(matcherAt(0.868903853060367));
    expect(floor).toEqual({ matched: 0, needed: 6 });
    expect(matcherFloorMet(floor)).toBe(false);
  });

  it('turns at the auto-match threshold', () => {
    expect(matcherFloorOf(matcherAt(AUTO_MATCH_MIN + 1e-6)).matched).toBe(6);
    expect(matcherFloorOf(matcherAt(AUTO_MATCH_MIN - 1e-6)).matched).toBe(0);
  });

  it('a party nobody knows adds nothing', () => {
    expect(matcherFloorOf(matcherAt(0.9, 5)).matched).toBe(0);
  });

  it('one pair short is not enough', () => {
    expect(matcherFloorMet({ matched: 5, needed: 6 })).toBe(false);
    expect(matcherFloorMet({ matched: 6, needed: 6 })).toBe(true);
  });

  it('is exported from the root entry', () => {
    expect(root.matcherFloorOf).toBe(matcherFloorOf);
  });
});

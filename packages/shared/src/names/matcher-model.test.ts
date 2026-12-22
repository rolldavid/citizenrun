import { describe, expect, it } from 'vitest';
import tiny from '../gbdt/__fixtures__/tiny.json' with { type: 'json' };
import { expectedModel, GbdtModelFileSchema, type LinearModelFile } from '../model-file.ts';
import specs from '../model-specs.json' with { type: 'json' };
import { matchFeatures, type MatchCandidate } from './match.ts';
import {
  MATCHER_FEATURES,
  MATCHER_MODEL_NAME,
  matcherInputs,
  matcherProbability,
  parseFilingMatcher,
} from './matcher-model.ts';

// L-matcher-model: the inputs, the probability and the parser of the filing matcher.

const TOLERANCE = 1e-12;

// p = 1 / (1 + e^-(10 * name_sim - 5)).
const TEST_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -5,
  features: [
    { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

// As TEST_MATCHER, and an alias hit adds 3 to the raw score.
const ALIAS_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -5,
  features: [
    { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 3, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

// An unknown party adds nothing: it counts as the mean.
const PARTY_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: 0.5,
  features: [
    { name: 'name_sim', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 2, mean: 0.6, scale: 0.4, sign: 0 },
  ],
  metrics: {},
};

const BASE: MatchCandidate = {
  personId: '00000000-0000-7000-8000-00000000000a',
  sameOffice: true,
  sameJurisdiction: true,
  nameSim: 0.5,
  lastSim: 0.5,
  firstSim: 0.5,
  sameLast: false,
  sameFirstInitial: false,
  nicknameHit: false,
  suffixConflict: false,
  middleConflict: false,
  aliasHit: false,
  partyMatch: null,
  notSamePerson: false,
};

function expectClose(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(TOLERANCE);
}

describe('the filing matcher model', () => {
  it('the five features in model order', () => {
    expect(MATCHER_FEATURES).toEqual([
      'name_sim',
      'same_office',
      'same_place',
      'alias_hit',
      'party_match',
    ]);
    expect(expectedModel('filing_matcher')?.featureNames).toEqual(MATCHER_FEATURES);
    expect(specs.models.filing_matcher.feature_names).toEqual(MATCHER_FEATURES);
    expect(MATCHER_MODEL_NAME).toBe('filing_matcher');
  });

  it('inputs are the stored features', () => {
    const candidates: MatchCandidate[] = [
      { ...BASE, nameSim: 0.652173913, partyMatch: true },
      { ...BASE, nameSim: 1, sameOffice: false, aliasHit: true, partyMatch: null },
      { ...BASE, nameSim: 0.45, sameJurisdiction: false, partyMatch: false },
    ];
    for (const c of candidates) {
      const stored = matchFeatures(c);
      const inputs = matcherInputs(c);
      expect(Object.keys(inputs)).toEqual(MATCHER_FEATURES);
      expect(inputs).toEqual(Object.fromEntries(MATCHER_FEATURES.map((key) => [key, stored[key]])));
    }
    const [first, second] = candidates.map(matcherInputs);
    expect(first?.name_sim).toBe(0.6522);
    expect(second?.party_match).toBeNull();
  });

  it("the probability is the linear evaluator's", () => {
    expectClose(matcherProbability(TEST_MATCHER, { ...BASE, nameSim: 0.75 }), 0.9241418199787566);
    expectClose(matcherProbability(TEST_MATCHER, { ...BASE, nameSim: 1 }), 0.9933071490757153);
    expectClose(
      matcherProbability(ALIAS_MATCHER, { ...BASE, nameSim: 0.7, aliasHit: true }),
      0.9933071490757153,
    );
  });

  it('an unknown party adds nothing', () => {
    expectClose(
      matcherProbability(PARTY_MATCHER, { ...BASE, partyMatch: null }),
      0.6224593312018546,
    );
    expectClose(
      matcherProbability(PARTY_MATCHER, { ...BASE, partyMatch: true }),
      0.9241418199787566,
    );
    expectClose(
      matcherProbability(PARTY_MATCHER, { ...BASE, partyMatch: false }),
      0.07585818002124355,
    );
  });

  it('only a filing matcher parses', () => {
    expect(parseFilingMatcher(TEST_MATCHER)).toEqual(TEST_MATCHER);

    const [nameSim, sameOffice, ...rest] = TEST_MATCHER.features;
    // The tree fixture is a file its own format accepts, so only the format refuses it here.
    expect(GbdtModelFileSchema.safeParse(tiny).success).toBe(true);
    const refused: [string, unknown][] = [
      ['another model name', { ...TEST_MATCHER, name: 'ease_calibration' }],
      ['two features swapped', { ...TEST_MATCHER, features: [sameOffice, nameSim, ...rest] }],
      ['four features', { ...TEST_MATCHER, features: TEST_MATCHER.features.slice(0, 4) }],
      [
        'a sixth feature',
        { ...TEST_MATCHER, features: [...TEST_MATCHER.features, { ...nameSim, name: 'last_sim' }] },
      ],
      [
        'a scale of 0',
        { ...TEST_MATCHER, features: [{ ...nameSim, scale: 0 }, sameOffice, ...rest] },
      ],
      ['another link', { ...TEST_MATCHER, link: 'identity' }],
      ['a tree model', tiny],
      ['null', null],
      ['a string', 'x'],
      ['a number', 42],
    ];
    for (const [label, value] of refused) {
      expect(parseFilingMatcher(value), label).toBeNull();
    }
  });
});

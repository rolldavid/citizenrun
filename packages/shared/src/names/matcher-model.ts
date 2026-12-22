import { LinearModelFileSchema, type LinearModelFile } from '../model-file.ts';
import { linearPredict } from '../linear-model.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';

// L-matcher-model: the learned filing matcher. match.ts imports this file, never the reverse.

/** The five inputs of the filing matcher, in model order (L-matcher-model). */
export const MATCHER_FEATURES = [
  'name_sim',
  'same_office',
  'same_place',
  'alias_hit',
  'party_match',
] as const;
export type MatcherFeature = (typeof MATCHER_FEATURES)[number];

/** model_versions.name of the filing matcher (L-matcher-model). */
export const MATCHER_MODEL_NAME = 'filing_matcher';

export type MatcherInputs = { readonly [K in MatcherFeature]: number | boolean | null };

/** The fields of a pool candidate the model reads; MatchCandidate satisfies it. */
export type MatcherInputSource = {
  readonly nameSim: number;
  readonly sameOffice: boolean;
  readonly sameJurisdiction: boolean;
  readonly aliasHit: boolean;
  readonly partyMatch: boolean | null;
};

const NAME_SIM_DIGITS = 4; // L-filing-match-decision

/** The five model inputs as matchFeatures stores them: name_sim rounded to 4 decimals, party_match null when unknown. */
export function matcherInputs(c: MatcherInputSource): MatcherInputs {
  return {
    name_sim: roundHalfAwayFromZero(c.nameSim, NAME_SIM_DIGITS),
    same_office: c.sameOffice,
    same_place: c.sameJurisdiction,
    alias_hit: c.aliasHit,
    party_match: c.partyMatch,
  };
}

/** The model's probability, between 0 and 1, that the candidate is the filing's person (L-linear-eval). */
export function matcherProbability(model: LinearModelFile, c: MatcherInputSource): number {
  return linearPredict(model, matcherInputs(c));
}

/** The model when the value is a linear-v1 filing_matcher file with the five features in order; null otherwise. */
export function parseFilingMatcher(value: unknown): LinearModelFile | null {
  const parsed = LinearModelFileSchema.safeParse(value);
  if (!parsed.success || parsed.data.name !== MATCHER_MODEL_NAME) {
    return null;
  }
  const { features } = parsed.data;
  const inOrder =
    features.length === MATCHER_FEATURES.length &&
    features.every((feature, i) => feature.name === MATCHER_FEATURES[i]);
  return inOrder ? parsed.data : null;
}

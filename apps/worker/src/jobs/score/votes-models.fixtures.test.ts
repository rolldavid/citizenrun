import { compileVotesModels, featureVector, predict } from '@citizenrun/shared';
import type { CompiledGbdt } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { votesFixtureModelFiles } from './votes-models.fixtures.ts';

function shareAt(model: CompiledGbdt, log10Electorate: number): number {
  return predict(
    model,
    featureVector(model, {
      office_type: null,
      state: null,
      turnout_class: null,
      log10_electorate: log10Electorate,
      contested_last: null,
    }),
  );
}

describe('the fixture votes models', () => {
  it('the three files compile and split at 10,000 people', () => {
    const models = compileVotesModels(votesFixtureModelFiles());
    expect([3, 4, 4.01].map((size) => shareAt(models.point, size))).toEqual([0.3, 0.3, 0.12]);
    expect([3, 4, 4.01].map((size) => shareAt(models.q10, size))).toEqual([0.2, 0.2, 0.08]);
    expect([3, 4, 4.01].map((size) => shareAt(models.q90, size))).toEqual([0.45, 0.45, 0.21]);
  });

  it('each call returns fresh files', () => {
    const first = votesFixtureModelFiles();
    first.point.feature_names.pop();
    expect(votesFixtureModelFiles().point.feature_names).toHaveLength(5);
  });
});

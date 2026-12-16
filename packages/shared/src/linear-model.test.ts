import { describe, expect, it } from 'vitest';
import { linearPredict, linearRaw } from './linear-model.ts';
import type { LinearModelFile } from './model-file.ts';

const TOLERANCE = 1e-12;

// L-linear-eval's fixture, kept in this file so it never collides with a trained file of the same name.
const FIXTURE_LINEAR: LinearModelFile = {
  format: 'linear-v1',
  name: 'fixture_linear',
  version: '20270101-0000000',
  link: 'logit',
  intercept: -1.0,
  features: [
    { name: 'name_sim', coef: 4.0, mean: 0.5, scale: 0.25, sign: 1 },
    { name: 'same_office', coef: 1.5, mean: 0.3, scale: 0.45, sign: 1 },
    { name: 'suffix_conflict', coef: -2.0, mean: 0.05, scale: 0.2, sign: -1 },
  ],
  metrics: {},
};

describe('the linear evaluator', () => {
  it('row 1', () => {
    const values = { name_sim: 0.92, same_office: 1, suffix_conflict: 0 };
    expect(Math.abs(linearRaw(FIXTURE_LINEAR, values) - 8.553333333333335)).toBeLessThanOrEqual(
      TOLERANCE,
    );
    expect(
      Math.abs(linearPredict(FIXTURE_LINEAR, values) - 0.9998071361803451),
    ).toBeLessThanOrEqual(TOLERANCE);
  });

  it('row 2', () => {
    const values = { name_sim: 0.45, same_office: null, suffix_conflict: 1 };
    expect(Math.abs(linearRaw(FIXTURE_LINEAR, values) - -11.299999999999997)).toBeLessThanOrEqual(
      TOLERANCE,
    );
    expect(
      Math.abs(linearPredict(FIXTURE_LINEAR, values) - 1.2372771174427615e-5),
    ).toBeLessThanOrEqual(TOLERANCE);
  });

  it('a missing feature adds 0', () => {
    const atMean = linearRaw(FIXTURE_LINEAR, {
      name_sim: 0.92,
      same_office: 0.3,
      suffix_conflict: 0,
    });
    const absent = linearRaw(FIXTURE_LINEAR, { name_sim: 0.92, suffix_conflict: 0 });
    const nulled = linearRaw(FIXTURE_LINEAR, {
      name_sim: 0.92,
      same_office: null,
      suffix_conflict: 0,
    });
    const notANumber = linearRaw(FIXTURE_LINEAR, {
      name_sim: 0.92,
      same_office: Number.NaN,
      suffix_conflict: 0,
    });
    expect(absent).toBe(atMean);
    expect(nulled).toBe(atMean);
    expect(notANumber).toBe(atMean);
    expect(linearRaw(FIXTURE_LINEAR, {})).toBe(-1);
  });

  it('booleans are 1 and 0', () => {
    expect(
      linearRaw(FIXTURE_LINEAR, { name_sim: 0.92, same_office: true, suffix_conflict: false }),
    ).toBe(linearRaw(FIXTURE_LINEAR, { name_sim: 0.92, same_office: 1, suffix_conflict: 0 }));
  });
});

import type { LinearModelFile } from './model-file.ts';

/** z = intercept + Σ coef × (x − mean) / scale over known features (a missing feature adds 0) (L-linear-eval). */
export function linearRaw(
  model: LinearModelFile,
  values: Readonly<Record<string, number | boolean | null>>,
): number {
  let z = model.intercept;
  for (const feature of model.features) {
    const value: unknown = Object.hasOwn(values, feature.name) ? values[feature.name] : undefined;
    let x: number;
    if (typeof value === 'boolean') {
      x = value ? 1 : 0;
    } else if (typeof value === 'number' && !Number.isNaN(value)) {
      x = value;
    } else {
      continue;
    }
    z += (feature.coef * (x - feature.mean)) / feature.scale;
  }
  return z;
}

/** 1 / (1 + exp(−z)) for link 'logit' (L-linear-eval). */
export function linearPredict(
  model: LinearModelFile,
  values: Readonly<Record<string, number | boolean | null>>,
): number {
  return 1 / (1 + Math.exp(-linearRaw(model, values)));
}

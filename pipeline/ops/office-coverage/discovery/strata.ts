// The strata the reconciliation and its samples are cut by: size by population and density by
// population over land area. The band edges are sampling design parameters, not facts about any
// place; a unit whose population or area is not known falls in its own `unknown` band.

/** Population edges: under 1,000, under 10,000, under 100,000, then larger. */
export const SIZE_EDGES = [1_000, 10_000, 100_000] as const;
/** People per square kilometre: low below the first edge, high at or above the second. */
export const DENSITY_EDGES = [40, 400] as const;

export type SizeBand = 'unknown' | 'lt1k' | '1k-10k' | '10k-100k' | '100k+';
export type DensityBand = 'unknown' | 'low' | 'medium' | 'high';

export function sizeBand(population: number | null): SizeBand {
  if (population === null) {
    return 'unknown';
  }
  const [small, medium, large] = SIZE_EDGES;
  if (population < small) {
    return 'lt1k';
  }
  if (population < medium) {
    return '1k-10k';
  }
  return population < large ? '10k-100k' : '100k+';
}

export function densityBand(
  population: number | null,
  areaSqKm: number | null | undefined,
  edges: readonly [number, number] = DENSITY_EDGES,
): DensityBand {
  if (population === null || areaSqKm === null || areaSqKm === undefined || areaSqKm <= 0) {
    return 'unknown';
  }
  const density = population / areaSqKm;
  if (density < edges[0]) {
    return 'low';
  }
  return density < edges[1] ? 'medium' : 'high';
}

// L-map-legend: the legend thresholds and the bucket rules the tile SQL applies, as pure functions so
// the SQL, the pre-warm, the scripts and the client agree on one set of numbers (PB-19).

/** Four ascending (Opportunity, Ease, pay) or descending (deadline) thresholds. */
export type LegendThresholds = readonly [number, number, number, number];

export type MapLegend = {
  readonly opportunity: LegendThresholds;
  readonly ease: LegendThresholds;
  readonly payBandsCents: LegendThresholds;
  readonly deadlineDays: LegendThresholds;
};

/** The legend thresholds of L-map-legend, bound into the tile SQL and served by E-TILE-05. */
export const MAP_LEGEND: MapLegend = {
  opportunity: [5, 15, 30, 50],
  ease: [20, 40, 60, 80],
  payBandsCents: [1, 1_000_000, 4_000_000, 8_000_000],
  deadlineDays: [60, 30, 14, 7],
};

export type LegendBucket = 0 | 1 | 2 | 3 | 4;

/** Number of thresholds the value is at or above (0 to 4); null for a null value. */
export function legendBucket(
  value: number | null,
  thresholds: LegendThresholds,
): LegendBucket | null {
  if (value === null) return null;
  if (value >= thresholds[3]) return 4;
  if (value >= thresholds[2]) return 3;
  if (value >= thresholds[1]) return 2;
  if (value >= thresholds[0]) return 1;
  return 0;
}

/** The pay band of one office from its annual cents: 0 for no annual figure with pay kind 'none', null for no annual figure otherwise. */
export function tilePayBand(
  payAnnualCents: number | null,
  payKind: string | null,
  thresholds: LegendThresholds = MAP_LEGEND.payBandsCents,
): LegendBucket | null {
  if (payAnnualCents === null) return payKind === 'none' ? 0 : null;
  return legendBucket(payAnnualCents, thresholds);
}

/** Number of deadline thresholds the days left are at or below (0 = more than 60 days, 4 = 7 or fewer); null for null or a passed deadline. */
export function tileDeadlineBucket(
  daysLeft: number | null,
  thresholds: LegendThresholds = MAP_LEGEND.deadlineDays,
): LegendBucket | null {
  if (daysLeft === null || daysLeft < 0) return null;
  if (daysLeft <= thresholds[3]) return 4;
  if (daysLeft <= thresholds[2]) return 3;
  if (daysLeft <= thresholds[1]) return 2;
  if (daysLeft <= thresholds[0]) return 1;
  return 0;
}

/** The relevance weight of tile Opportunity (L-map-legend: a = 0.9). */
export const TILE_RELEVANCE_WEIGHT = 0.9;

/** Tile Opportunity, 0 to 100: least(100, 100 * (0.9 * relevance / 3) * spt) * ease / 100; null when spt or ease is null. */
export function tileOpportunity(input: {
  relevance: number;
  spt: number | null;
  ease: number | null;
}): number | null {
  const { relevance, spt, ease } = input;
  if (spt === null || ease === null) return null;
  return (Math.min(100, 100 * ((TILE_RELEVANCE_WEIGHT * relevance) / 3) * spt) * ease) / 100;
}

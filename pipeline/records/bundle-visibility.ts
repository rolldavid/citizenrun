// No direction before its audit (INV-79): the `records` bundle carries a label's `yes_means`, and
// claims and the composition line, only for a body at `directed`. Every other direction stays in
// the stage output and under `labels/findings/`, where the audit reads it. Pure.
import type {
  BMeasure,
  BMeasureLabel,
  BPositionClaim,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';

type BodyRow = BRecordBody;
type LabelRow = BMeasureLabel;

export type VisibilityRows = {
  readonly record_bodies: readonly BodyRow[];
  readonly measures: readonly BMeasure[];
  readonly measure_labels: readonly LabelRow[];
  readonly roll_calls: readonly BRollCall[];
  readonly position_claims: readonly BPositionClaim[];
};

/**
 * The measures whose labels may carry a direction: those a `directed` body has a roll call on,
 * and those of a `directed` body itself (the measures its sponsorship claims cite).
 */
export function directedMeasures(rows: VisibilityRows): Set<string> {
  const directed = new Set(
    rows.record_bodies.filter((body) => body.stage === 'directed').map((body) => body.source_key),
  );
  const out = new Set<string>();
  for (const rollCall of rows.roll_calls) {
    if (directed.has(rollCall.body_key)) {
      out.add(rollCall.measure_key);
    }
  }
  for (const measure of rows.measures) {
    if (measure.body_key !== null && directed.has(measure.body_key)) {
      out.add(measure.source_key);
    }
  }
  return out;
}

/**
 * The rows as the bundle publishes them: a label keeps `yes_means` only on a measure of
 * `directedMeasures`; a body that is not `directed` has `composition: null` and no claim.
 */
export function applyVisibility(rows: VisibilityRows): {
  record_bodies: BodyRow[];
  measure_labels: LabelRow[];
  position_claims: BPositionClaim[];
} {
  const visible = directedMeasures(rows);
  const directed = new Set(
    rows.record_bodies.filter((body) => body.stage === 'directed').map((body) => body.source_key),
  );
  return {
    record_bodies: rows.record_bodies.map((body) =>
      body.stage === 'directed' || body.composition === null
        ? body
        : { ...body, composition: null },
    ),
    measure_labels: rows.measure_labels.map((label) =>
      label.yes_means === null || visible.has(label.measure_key)
        ? label
        : { ...label, yes_means: null },
    ),
    position_claims: rows.position_claims.filter((claim) => directed.has(claim.body_key)),
  };
}

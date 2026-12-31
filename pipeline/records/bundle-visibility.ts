// No direction before its audit (INV-79): the `records` bundle carries a label's `yes_means`, and
// claims and the composition line, only for a body at `directed`. Every other direction stays in
// the stage output and under `labels/findings/`, where the audit reads it. No topic before the
// recall check either (D-1238): the bundle carries a legislature's labels only once every chamber
// it shows has a passed agent's run. Pure.
import { hostMatchesPattern } from '@citizenrun/shared/kinds';
import type {
  BMeasure,
  BMeasureLabel,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type { RecordsAuditsFile } from '../lib/data-files-records.ts';
import { recallState } from './bodies.ts';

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

/** The bodies whose latest agent's recall check passed (D-579). */
export function recalledBodies(audits: ReadonlyMap<string, RecordsAuditsFile>): Set<string> {
  return new Set(
    [...audits].flatMap(([key, file]) => {
      const recall = recallState(file);
      return recall.kind === 'agent_run' && recall.passed ? [key] : [];
    }),
  );
}

/**
 * The legislatures whose topics may show: at least one body with a passed recall check, and no
 * shown body without one. The chambers of a legislature vote on the same bills, so they open
 * together, by scope; a local body stands alone, by its own key.
 */
function openLegislatures(
  bodies: readonly BodyRow[],
  recalled: ReadonlySet<string>,
): { readonly has: (body: BodyRow) => boolean; readonly hasMeasure: (m: BMeasure) => boolean } {
  const local = new Set(bodies.filter((b) => b.tier === 'local').map((b) => b.source_key));
  const placeOf = (bodyKey: string | null, scope: string) =>
    bodyKey !== null && local.has(bodyKey) ? bodyKey : scope;
  const open = new Set<string>();
  const shut = new Set<string>();
  for (const body of bodies) {
    const place = placeOf(body.source_key, body.scope);
    if (recalled.has(body.source_key)) open.add(place);
    else if (body.stage !== 'off') shut.add(place);
  }
  const isOpen = (place: string) => open.has(place) && !shut.has(place);
  return {
    has: (body) => isOpen(placeOf(body.source_key, body.scope)),
    hasMeasure: (measure) => isOpen(placeOf(measure.body_key, measure.scope)),
  };
}

/**
 * The rows without a vote whose link is on none of its body's official hosts (D-1238), and the
 * keys left out. The build already leaves these out for a legislature; this holds for every body.
 */
export function officialVotes<
  T extends {
    readonly record_bodies: readonly BodyRow[];
    readonly roll_calls: readonly BRollCall[];
    readonly member_votes: readonly BMemberVote[];
  },
>(rows: T): { readonly rows: T; readonly left: string[] } {
  const hosts = new Map(rows.record_bodies.map((body) => [body.source_key, body.official_hosts]));
  const left = new Set(
    rows.roll_calls
      .filter((call) => {
        const host = new URL(call.source_url).hostname;
        return !(hosts.get(call.body_key) ?? []).some((h) => hostMatchesPattern(h, host));
      })
      .map((call) => call.source_key),
  );
  if (left.size === 0) return { rows, left: [] };
  return {
    rows: {
      ...rows,
      roll_calls: rows.roll_calls.filter((call) => !left.has(call.source_key)),
      member_votes: rows.member_votes.filter((vote) => !left.has(vote.roll_call_key)),
    },
    left: [...left],
  };
}

/**
 * The rows as the bundle publishes them: no label, no numbers over labels and no claim of a
 * legislature whose topics are not open; a label keeps `yes_means` only on a measure of
 * `directedMeasures`; a body that is not `directed` has `composition: null` and no claim.
 */
export function applyVisibility(
  rows: VisibilityRows,
  recalled: ReadonlySet<string>,
): {
  record_bodies: BodyRow[];
  measure_labels: LabelRow[];
  position_claims: BPositionClaim[];
} {
  const visible = directedMeasures(rows);
  const open = openLegislatures(rows.record_bodies, recalled);
  const tagged = new Set(rows.measures.filter(open.hasMeasure).map((row) => row.source_key));
  const directed = new Set(
    rows.record_bodies
      .filter((body) => body.stage === 'directed' && open.has(body))
      .map((body) => body.source_key),
  );
  return {
    record_bodies: rows.record_bodies.map((body) => ({
      ...body,
      composition: directed.has(body.source_key) ? body.composition : null,
      asymmetry: open.has(body) ? body.asymmetry : null,
    })),
    measure_labels: rows.measure_labels
      .filter((label) => tagged.has(label.measure_key))
      .map((label) =>
        label.yes_means === null || visible.has(label.measure_key)
          ? label
          : { ...label, yes_means: null },
      ),
    position_claims: rows.position_claims.filter((claim) => directed.has(claim.body_key)),
  };
}

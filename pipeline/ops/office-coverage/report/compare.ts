// Two reports compared seat by seat and counter by counter, under the same reader, catalog, horizon
// and scope. A seat present on one side only is added or retired, never a gain or loss; a counter
// absent on one side is unmeasured, never a change from 0. Pure.
import { GAP_KEYS_MAX } from './schema.ts';
import type {
  Comparison,
  CounterRow,
  SeatChange,
  SeatCode,
  StateReport,
  Summary,
} from './schema.ts';
import { SEAT_CHANGES } from './schema.ts';

const OPPORTUNITY: ReadonlySet<SeatCode> = new Set(['supported', 'unsupported', 'no_route']);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Why two summaries do not compare; empty when they do. */
export function incomparable(before: Summary, after: Summary): string[] {
  const reasons: string[] = [];
  const a = before.edition;
  const b = after.edition;
  if (a.reader_version !== b.reader_version) reasons.push('reader_version');
  if (a.catalog_revision !== b.catalog_revision || a.catalog_sha256 !== b.catalog_sha256) {
    reasons.push('catalog');
  }
  if (a.requirements.join(',') !== b.requirements.join(',')) reasons.push('requirements');
  if (a.horizon_days !== b.horizon_days) reasons.push('horizon_days');
  if (
    (a.scope.jurisdictions ?? []).join(',') !== (b.scope.jurisdictions ?? []).join(',') ||
    (a.scope.jurisdictions === null) !== (b.scope.jurisdictions === null)
  ) {
    reasons.push('scope');
  }
  return reasons;
}

/** One seat's change between two reports. */
export function seatChange(before: SeatCode | undefined, after: SeatCode | undefined): SeatChange {
  if (before === undefined && after === undefined) return 'unmeasured';
  if (after === undefined) return 'retired';
  if (before === undefined) return 'added';
  if (before === 'supported' && after !== 'supported') {
    return OPPORTUNITY.has(after) ? 'lost' : 'no_longer_applicable';
  }
  if (before !== 'supported' && after === 'supported') {
    return OPPORTUNITY.has(before) ? 'gained' : 'newly_applicable';
  }
  if (!OPPORTUNITY.has(before) && OPPORTUNITY.has(after)) return 'newly_applicable';
  if (OPPORTUNITY.has(before) && !OPPORTUNITY.has(after)) return 'no_longer_applicable';
  return 'unchanged';
}

/** Every integer leaf of a value by its dotted path. Nulls and lists are not counters. */
function counters(value: unknown, path: string, out: Map<string, number>): void {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && path !== '') out.set(path, value);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    // The intersections list: one counter per requirement it runs through.
    for (const item of value) {
      if (item !== null && typeof item === 'object' && 'through' in item && 'usable' in item) {
        const { through, usable } = item as { through: unknown; usable: unknown };
        if (typeof through === 'string' && typeof usable === 'number') {
          out.set(`${path}.${through}`, usable);
        }
      }
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    counters(child, path === '' ? key : `${path}.${key}`, out);
  }
}

function counterRows(before: StateReport['ledger'], after: StateReport['ledger']): CounterRow[] {
  const a = new Map<string, number>();
  const b = new Map<string, number>();
  if (before !== null) counters(before, '', a);
  if (after !== null) counters(after, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort(byteOrder);
  return paths.map((path): CounterRow => {
    const was = a.get(path);
    const now = b.get(path);
    if (was === undefined || now === undefined) {
      return { status: 'unmeasured', path, before: was ?? null, after: now ?? null };
    }
    return { status: 'measured', path, before: was, after: now, delta: now - was };
  });
}

function zeroChanges(): Record<SeatChange, number> {
  return Object.fromEntries(SEAT_CHANGES.map((change) => [change, 0])) as Record<
    SeatChange,
    number
  >;
}

/**
 * The comparison of `after` with `before`, state by state over the union of their states. A state
 * incomplete or missing on either side is unmeasured: its seats all count as unmeasured.
 */
export function compareReports(
  before: { readonly summary: Summary; readonly states: ReadonlyMap<string, StateReport> },
  after: { readonly summary: Summary; readonly states: ReadonlyMap<string, StateReport> },
): Comparison {
  const reasons = incomparable(before.summary, after.summary);
  const comparable = reasons.length === 0;
  const codes = [...new Set([...before.states.keys(), ...after.states.keys()])].sort(byteOrder);
  return {
    version: 1,
    before: before.summary.report_id,
    after: after.summary.report_id,
    comparable,
    reasons,
    states: codes.map((state) => {
      const left = before.states.get(state);
      const right = after.states.get(state);
      const seats = zeroChanges();
      const measured =
        comparable &&
        left?.status === 'complete' &&
        right?.status === 'complete' &&
        left.seats !== null &&
        right.seats !== null;
      if (!measured) {
        const slugs = new Set([
          ...Object.keys(left?.seats ?? {}),
          ...Object.keys(right?.seats ?? {}),
        ]);
        seats.unmeasured = slugs.size;
        return {
          state,
          status: 'unmeasured' as const,
          seats,
          lost: [],
          counters: comparable ? counterRows(null, null) : [],
        };
      }
      const leftSeats = left.seats ?? {};
      const rightSeats = right.seats ?? {};
      const lost: string[] = [];
      for (const slug of [...new Set([...Object.keys(leftSeats), ...Object.keys(rightSeats)])].sort(
        byteOrder,
      )) {
        const change = seatChange(leftSeats[slug], rightSeats[slug]);
        seats[change] += 1;
        if (change === 'lost' && lost.length < GAP_KEYS_MAX) lost.push(slug);
      }
      return {
        state,
        status: 'compared' as const,
        seats,
        lost,
        counters: counterRows(left.ledger, right.ledger),
      };
    }),
  };
}

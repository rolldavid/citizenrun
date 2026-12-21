// Automated gap-closure priority diagnostics (ENG-09).
// Strict D-116 privacy compliance: emits only state codes, field names, office_type_id tokens,
// action classifications, and aggregate counts — never person names, office slugs, or URLs.
import type { Dispatch } from './dispatch.ts';
import type { Plan } from './engine.ts';

export type GapClosureAction = 'run-or-fix-reader' | 'build-reader' | 'mixed';

export type GapBottleneck = {
  readonly state: string;
  readonly field: string;
  readonly topOfficeType: string | null;
  readonly missing: number;
  readonly deficit: number;
  readonly overdue: number;
  readonly lost: number;
  readonly readerMissing: number;
  readonly noReaderMissing: number;
  readonly action: GapClosureAction;
};

export type FieldNoReaderGap = {
  readonly field: string;
  readonly states: number;
  readonly noReaderMissing: number;
  readonly noReaderDue: number;
  readonly noReaderOverdue: number;
  readonly readerMissing: number;
  readonly readerDue: number;
  readonly readerOverdue: number;
};

export type GapDiagnostics = {
  readonly totalMissing: number;
  readonly totalOverdue: number;
  readonly totalLost: number;
  readonly readerMissing: number;
  readonly noReaderMissing: number;
  readonly topBottlenecks: readonly GapBottleneck[];
  readonly noReaderByField: readonly FieldNoReaderGap[];
};

export type StateGapInput = {
  readonly dispatch: Dispatch;
  readonly plan?: Pick<Plan, 'state' | 'metrics'>;
};

export type GapDiagnosticsOptions = {
  readonly topBottlenecks?: number;
  readonly topNoReaderFields?: number;
};

type StateFieldCounts = {
  missing: number;
  overdue: number;
  due: number;
  lost: number;
  readerMissing: number;
  noReaderMissing: number;
  readerOverdue: number;
  noReaderOverdue: number;
};

type NationalFieldCounts = {
  states: Set<string>;
  noReaderMissing: number;
  noReaderDue: number;
  noReaderOverdue: number;
  readerMissing: number;
  readerDue: number;
  readerOverdue: number;
};

type PlanFieldMeta = {
  deficit: number;
  topOfficeType: string | null;
  topMissing: number;
  topDeficit: number;
};

/**
 * Streaming accumulator so `publishPriorities()` can fold one state ledger/plan at a time
 * without retaining full per-state ledgers or metric arrays in memory.
 */
export function createGapDiagnosticsAccumulator() {
  let totalMissing = 0;
  let totalOverdue = 0;
  let totalLost = 0;
  let readerMissing = 0;
  let noReaderMissing = 0;
  const bottlenecks: GapBottleneck[] = [];
  const byField = new Map<string, NationalFieldCounts>();

  function add(dispatch: Dispatch, plan?: Pick<Plan, 'state' | 'metrics'>): void {
    const state = dispatch.state;
    const planMeta = new Map<string, PlanFieldMeta>();
    if (plan) {
      for (const m of plan.metrics) {
        const missing = Math.max(0, m.n - m.observed);
        const cur = planMeta.get(m.field) ?? {
          deficit: 0,
          topOfficeType: null,
          topMissing: 0,
          topDeficit: 0,
        };
        cur.deficit += m.deficit;
        if (
          missing > 0 &&
          (cur.topOfficeType === null ||
            missing > cur.topMissing ||
            (missing === cur.topMissing && m.deficit > cur.topDeficit) ||
            (missing === cur.topMissing &&
              m.deficit === cur.topDeficit &&
              m.type.localeCompare(cur.topOfficeType) < 0))
        ) {
          cur.topOfficeType = m.type;
          cur.topMissing = missing;
          cur.topDeficit = m.deficit;
        }
        planMeta.set(m.field, cur);
      }
    }

    const perField = new Map<string, StateFieldCounts>();
    for (const route of dispatch.routes) {
      const noReader = route.lane === 'source-review';
      for (const f of route.fields) {
        const cur = perField.get(f.field) ?? {
          missing: 0,
          overdue: 0,
          due: 0,
          lost: 0,
          readerMissing: 0,
          noReaderMissing: 0,
          readerOverdue: 0,
          noReaderOverdue: 0,
        };
        cur.missing += f.missing;
        cur.overdue += f.overdue;
        cur.due += f.due;
        cur.lost += f.lost;
        if (noReader) {
          cur.noReaderMissing += f.missing;
          cur.noReaderOverdue += f.overdue;
        } else {
          cur.readerMissing += f.missing;
          cur.readerOverdue += f.overdue;
        }
        perField.set(f.field, cur);

        const nat = byField.get(f.field) ?? {
          states: new Set<string>(),
          noReaderMissing: 0,
          noReaderDue: 0,
          noReaderOverdue: 0,
          readerMissing: 0,
          readerDue: 0,
          readerOverdue: 0,
        };
        if (noReader) {
          nat.noReaderMissing += f.missing;
          nat.noReaderDue += f.due;
          nat.noReaderOverdue += f.overdue;
          if (f.missing > 0 || f.due > 0 || f.overdue > 0) nat.states.add(state);
        } else {
          nat.readerMissing += f.missing;
          nat.readerDue += f.due;
          nat.readerOverdue += f.overdue;
        }
        byField.set(f.field, nat);
      }
    }

    for (const [field, counts] of perField) {
      totalMissing += counts.missing;
      totalOverdue += counts.overdue;
      totalLost += counts.lost;
      readerMissing += counts.readerMissing;
      noReaderMissing += counts.noReaderMissing;
      if (counts.missing === 0 && counts.overdue === 0) continue;

      const meta = planMeta.get(field);
      const noReaderSignal = counts.missing > 0 ? counts.noReaderMissing : counts.noReaderOverdue;
      const readerSignal = counts.missing > 0 ? counts.readerMissing : counts.readerOverdue;
      const action: GapClosureAction =
        noReaderSignal > 0 && readerSignal > 0
          ? 'mixed'
          : noReaderSignal > 0
            ? 'build-reader'
            : 'run-or-fix-reader';

      bottlenecks.push({
        state,
        field,
        topOfficeType: meta?.topOfficeType ?? null,
        missing: counts.missing,
        deficit: meta?.deficit ?? 0,
        overdue: counts.overdue,
        lost: counts.lost,
        readerMissing: counts.readerMissing,
        noReaderMissing: counts.noReaderMissing,
        action,
      });
    }
  }

  function finish(opts: GapDiagnosticsOptions = {}): GapDiagnostics {
    const topBottlenecksLimit = Math.max(0, Math.floor(opts.topBottlenecks ?? 15));
    const topNoReaderLimit = Math.max(0, Math.floor(opts.topNoReaderFields ?? 15));

    const topBottlenecks = [...bottlenecks]
      .sort(
        (a, b) =>
          b.deficit - a.deficit ||
          b.missing - a.missing ||
          b.overdue - a.overdue ||
          b.lost - a.lost ||
          a.state.localeCompare(b.state) ||
          a.field.localeCompare(b.field),
      )
      .slice(0, topBottlenecksLimit);

    const noReaderByField: FieldNoReaderGap[] = [...byField.entries()]
      .filter(([, v]) => v.noReaderMissing > 0 || v.noReaderDue > 0 || v.noReaderOverdue > 0)
      .map(([field, v]) => ({
        field,
        states: v.states.size,
        noReaderMissing: v.noReaderMissing,
        noReaderDue: v.noReaderDue,
        noReaderOverdue: v.noReaderOverdue,
        readerMissing: v.readerMissing,
        readerDue: v.readerDue,
        readerOverdue: v.readerOverdue,
      }))
      .sort(
        (a, b) =>
          b.noReaderMissing - a.noReaderMissing ||
          b.noReaderOverdue - a.noReaderOverdue ||
          b.noReaderDue - a.noReaderDue ||
          a.field.localeCompare(b.field),
      )
      .slice(0, topNoReaderLimit);

    return {
      totalMissing,
      totalOverdue,
      totalLost,
      readerMissing,
      noReaderMissing,
      topBottlenecks,
      noReaderByField,
    };
  }

  return { add, finish };
}

export function computeGapDiagnostics(
  inputs: readonly StateGapInput[],
  opts: GapDiagnosticsOptions = {},
): GapDiagnostics {
  const acc = createGapDiagnosticsAccumulator();
  for (const input of inputs) acc.add(input.dispatch, input.plan);
  return acc.finish(opts);
}

/**
 * Renders compact, privacy-safe markdown tables for the daily ops summary under
 * `### Engine health and starvation`.
 */
export function renderGapDiagnosticsMarkdown(report: GapDiagnostics): string[] {
  const lines: string[] = [];
  if (report.topBottlenecks.length) {
    lines.push(
      '',
      '#### Automated gap-closure repair queue',
      '',
      '| State | Field | Leading office type | Missing | Overdue | With reader | No reader | Action |',
      '|---|---|---|---:|---:|---:|---:|---|',
      ...report.topBottlenecks.map(
        (b) =>
          `| ${b.state} | ${b.field} | ${b.topOfficeType ?? '—'} | ${String(b.missing)} | ${String(b.overdue)} | ${String(b.readerMissing)} | ${String(b.noReaderMissing)} | ${b.action} |`,
      ),
    );
  }
  if (report.noReaderByField.length) {
    lines.push(
      '',
      '#### Coverage gaps without automated reader',
      '',
      '| Field | States | No-reader missing | No-reader overdue | With-reader missing | With-reader overdue |',
      '|---|---:|---:|---:|---:|---:|',
      ...report.noReaderByField.map(
        (f) =>
          `| ${f.field} | ${String(f.states)} | ${String(f.noReaderMissing)} | ${String(f.noReaderOverdue)} | ${String(f.readerMissing)} | ${String(f.readerOverdue)} |`,
      ),
    );
  }
  return lines;
}

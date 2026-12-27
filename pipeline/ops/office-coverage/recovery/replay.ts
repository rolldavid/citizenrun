// The opportunity delta of cited cycle rows, replayed through the existing stage 4 path: the page
// cycles of the rows (pageCycles), merged with any result cycles (mergeCycles), then the elections
// the rules make from them (buildElections), over a fixed set of office references. Running it
// before and after a change gives the offices that gain an election and proves that nothing else
// moved: no office is created or removed and no other office's elections change.
import type { StateRules } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import type { ConflictRow } from '../../../lib/conflicts.ts';
import { buildElections } from '../../../stages/expand/elections.ts';
import { mergeCycles, pageCycles } from '../../../stages/expand/local-cycles.ts';
import type {
  CycleMergeCounts,
  LocalCycleChecksFile,
  LocalCycleRow,
  PageCycleCounts,
} from '../../../stages/expand/local-cycles.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../../../stages/shared/office-ref.ts';

export type ProjectionInput = {
  readonly state: string;
  readonly refs: readonly OfficeRefRow[];
  readonly rows: readonly LocalCycleRow[];
  readonly checks: LocalCycleChecksFile | null;
  /** Result-derived cycles by office slug, as stage 4 derives them; none by default. */
  readonly resultCycles?: ReadonlyMap<string, DerivedCycleRow>;
  readonly rules: StateRules | null;
  readonly today: string;
  readonly now: Date;
};

export type Projection = {
  readonly offices: readonly string[];
  /** Each office's election source keys, sorted; an office with none is absent. */
  readonly elections: ReadonlyMap<string, readonly string[]>;
  readonly electionRows: readonly BElection[];
  /** The office slugs whose cycle comes from a page row. */
  readonly pageCycleOffices: readonly string[];
  readonly counts: PageCycleCounts & CycleMergeCounts;
  readonly pageCycleElections: number;
  readonly yearsUnknown: number;
  readonly conflicts: readonly ConflictRow[];
};

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Stage 4's cycle and election steps over `refs` with the given rows and grounding marks. */
export function projectCycles(input: ProjectionInput): Projection {
  const pages = pageCycles({ refs: input.refs, rows: input.rows, checks: input.checks });
  const merged = mergeCycles({
    refs: input.refs,
    results: input.resultCycles ?? new Map(),
    pages: pages.cycles,
    held: new Map(),
    now: input.now,
  });
  const refs = input.refs.map((ref) => ({
    ref: { ...ref, derived_cycle: merged.cycles.get(ref.slug) ?? null },
    statewide: ref.jurisdiction_key === `state:${input.state}`,
  }));
  const built = buildElections({
    refs,
    rules: input.rules,
    state: input.state,
    today: input.today,
    now: input.now,
    newestRetrievedOn: null,
    heldCycles: new Map(),
  });
  const elections = new Map<string, string[]>();
  for (const row of built.elections) {
    const list = elections.get(row.office_key) ?? [];
    list.push(row.source_key);
    elections.set(row.office_key, list);
  }
  for (const list of elections.values()) {
    list.sort(byCodeUnit);
  }
  const pageCycleOffices = [...merged.cycles.entries()]
    .filter(([, cycle]) => cycle.basis === 'page')
    .map(([slug]) => slug)
    .sort(byCodeUnit);
  return {
    offices: [...new Set(input.refs.map((ref) => ref.slug))].sort(byCodeUnit),
    elections,
    electionRows: built.elections,
    pageCycleOffices,
    counts: { ...pages.counts, ...merged.counts },
    pageCycleElections: built.pageCycleElections,
    yearsUnknown: built.yearsUnknown,
    conflicts: merged.conflicts,
  };
}

export type OpportunityDelta = {
  readonly offices_before: number;
  readonly offices_after: number;
  readonly offices_added: readonly string[];
  readonly offices_removed: readonly string[];
  readonly elections_before: number;
  readonly elections_after: number;
  readonly page_cycle_offices_before: number;
  readonly page_cycle_offices_after: number;
  readonly years_unknown_before: number;
  readonly years_unknown_after: number;
  /** Offices with no election before and at least one after. */
  readonly offices_gaining: readonly string[];
  /** Offices whose elections changed in any other way (lost, or another set). */
  readonly offices_changed: readonly string[];
  /** The elections each gaining office now has: date and kind. */
  readonly new_elections: readonly {
    readonly office: string;
    readonly date: string;
    readonly kind: string;
  }[];
  readonly conflicts_after: number;
};

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((item, i) => item === right[i]);
}

/** What changed from `before` to `after`, both projected over the same office references. */
export function opportunityDelta(before: Projection, after: Projection): OpportunityDelta {
  const beforeSet = new Set(before.offices);
  const afterSet = new Set(after.offices);
  const gaining: string[] = [];
  const changed: string[] = [];
  for (const slug of after.offices) {
    const old = before.elections.get(slug);
    const now = after.elections.get(slug);
    if (sameList(old, now)) {
      continue;
    }
    if ((old ?? []).length === 0) {
      gaining.push(slug);
    } else {
      changed.push(slug);
    }
  }
  for (const slug of before.offices) {
    if (!afterSet.has(slug) && (before.elections.get(slug) ?? []).length > 0) {
      changed.push(slug);
    }
  }
  const gainingSet = new Set(gaining);
  const sum = (p: Projection) => [...p.elections.values()].reduce((n, l) => n + l.length, 0);
  return {
    offices_before: before.offices.length,
    offices_after: after.offices.length,
    offices_added: after.offices.filter((slug) => !beforeSet.has(slug)),
    offices_removed: before.offices.filter((slug) => !afterSet.has(slug)),
    elections_before: sum(before),
    elections_after: sum(after),
    page_cycle_offices_before: before.pageCycleOffices.length,
    page_cycle_offices_after: after.pageCycleOffices.length,
    years_unknown_before: before.yearsUnknown,
    years_unknown_after: after.yearsUnknown,
    offices_gaining: gaining,
    offices_changed: changed.sort(byCodeUnit),
    new_elections: after.electionRows
      .filter((row) => gainingSet.has(row.office_key))
      .map((row) => ({ office: row.office_key, date: row.election_date, kind: row.kind }))
      .sort((a, b) =>
        a.office === b.office ? byCodeUnit(a.date, b.date) : byCodeUnit(a.office, b.office),
      ),
    conflicts_after: after.conflicts.length,
  };
}

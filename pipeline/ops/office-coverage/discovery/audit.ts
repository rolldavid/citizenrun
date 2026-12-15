// The template's selectors read without any unit: classifiers an earlier one always takes first,
// two entries that give the same seats, population ranges that leave a gap, and special-district
// blocks whose seats point at statewide entries the template does not hold. With unit traces it
// also finds the selectors no unit ever reaches. Findings are leads for review; none of them
// changes a template.
import type {
  GovernmentType,
  OfficeEntry,
  SpecialDistrictBlock,
  StateTemplate,
} from '../../../templates/schema.ts';
import { districtLabels } from './trace.ts';
import type { UnitTrace } from './trace.ts';

export type TemplateFindingCode =
  | 'duplicate_selector'
  | 'shadowed_selector'
  | 'duplicate_rule'
  | 'population_gap'
  | 'redirect_unresolved'
  | 'redirect_with_offices'
  | 'unused_selector'
  | 'unused_rule';

export type TemplateFinding = {
  readonly code: TemplateFindingCode;
  readonly state: string;
  /** The template path of the selector or entry the finding is about. */
  readonly path: string;
  readonly ruleKey: string;
  /** The earlier selector or entry it collides with, when there is one. */
  readonly relatedPath: string | null;
  /** A short machine-readable qualifier: a population range, an office type or a missing key. */
  readonly detail: string | null;
};

/** Collisions are kept apart from the other findings in the report. */
export const COLLISION_CODES: ReadonlySet<TemplateFindingCode> = new Set([
  'duplicate_selector',
  'shadowed_selector',
  'duplicate_rule',
]);

function sameSet<T>(a: readonly T[], b: readonly T[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((item) => right.has(item));
}

function subset<T>(inner: readonly T[], outer: readonly T[]): boolean {
  const set = new Set(outer);
  return inner.every((item) => set.has(item));
}

/** A null list takes every value; `outer` covers `inner` when it takes every value `inner` takes. */
function covers<T>(outer: readonly T[] | null, inner: readonly T[] | null): boolean {
  if (outer === null) {
    return true;
  }
  return inner !== null && subset(inner, outer);
}

function sameList<T>(a: readonly T[] | null, b: readonly T[] | null): boolean {
  return a === null || b === null ? a === b : sameSet(a, b);
}

function typeFindings(state: string, types: readonly GovernmentType[]): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  types.forEach((later, j) => {
    const earlier = types.slice(0, j).map((type, i) => ({ type, i }));
    const covering = earlier.filter(
      ({ type }) =>
        type.kind === later.kind &&
        covers(type.unit_type_codes, later.unit_type_codes) &&
        covers(type.school_levels, later.school_levels),
    );
    const same = covering.find(
      ({ type }) =>
        sameList(type.unit_type_codes, later.unit_type_codes) &&
        sameList(type.school_levels, later.school_levels),
    );
    const hit = same ?? covering[0];
    if (hit !== undefined) {
      out.push({
        code: same === undefined ? 'shadowed_selector' : 'duplicate_selector',
        state,
        path: `government_types.${String(j)}`,
        ruleKey: later.key,
        relatedPath: `government_types.${String(hit.i)}`,
        detail: later.kind,
      });
    }
  });
  return out;
}

function blockFindings(state: string, blocks: readonly SpecialDistrictBlock[]): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  blocks.forEach((later, j) => {
    const laterPatterns = later.classifier.name_patterns;
    const covering = blocks.slice(0, j).flatMap((block, i) => {
      const patterns = block.classifier.name_patterns;
      const takes =
        subset(later.classifier.function_names, block.classifier.function_names) &&
        (patterns.length === 0 || (laterPatterns.length > 0 && subset(laterPatterns, patterns)));
      return takes ? [{ block, i }] : [];
    });
    const same = covering.find(
      ({ block }) =>
        sameSet(later.classifier.function_names, block.classifier.function_names) &&
        sameSet(laterPatterns, block.classifier.name_patterns),
    );
    const hit = same ?? covering[0];
    if (hit !== undefined) {
      out.push({
        code: same === undefined ? 'shadowed_selector' : 'duplicate_selector',
        state,
        path: `special_districts.${String(j)}`,
        ruleKey: later.key,
        relatedPath: `special_districts.${String(hit.i)}`,
        detail: null,
      });
    }
  });
  return out;
}

type Range = { readonly min: number; readonly max: number };

function rangeOf(entry: OfficeEntry): Range {
  return {
    min: entry.applies_to?.population_min ?? 0,
    max: entry.applies_to?.population_max ?? Number.POSITIVE_INFINITY,
  };
}

function overlaps(a: Range, b: Range): boolean {
  return a.min <= b.max && b.min <= a.max;
}

/**
 * True when two entries of one office type give a seat in common: at large under the same title,
 * or by district under a label both give.
 */
function shareSeat(a: OfficeEntry, b: OfficeEntry): boolean {
  const atLarge = (entry: OfficeEntry) => entry.seats.arrangement !== 'by_district';
  if (atLarge(a) && atLarge(b) && a.title === b.title) {
    return true;
  }
  const labels = new Set(districtLabels(a));
  return districtLabels(b).some((label) => labels.has(label));
}

/**
 * Two non-placeholder entries of one owner that would give the same seats to one unit: the same
 * office type, a seat in common, the same name narrowing (or one with none) and population ranges
 * that meet. Entries of one type under different titles or labels are separate positions and add
 * seats. Entries narrowed by two different name patterns cannot be judged without units.
 */
function ruleFindings(
  state: string,
  prefix: string,
  entries: readonly OfficeEntry[],
): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  entries.forEach((later, j) => {
    if (later.placeholder === true) {
      return;
    }
    for (let i = 0; i < j; i += 1) {
      const earlier = entries[i];
      if (
        earlier === undefined ||
        earlier.placeholder === true ||
        earlier.office_type !== later.office_type
      ) {
        continue;
      }
      const a = earlier.applies_to?.name_pattern ?? null;
      const b = later.applies_to?.name_pattern ?? null;
      const names = a === null || b === null || a === b;
      if (names && shareSeat(earlier, later) && overlaps(rangeOf(earlier), rangeOf(later))) {
        out.push({
          code: 'duplicate_rule',
          state,
          path: `${prefix}.${String(j)}`,
          ruleKey: later.key,
          relatedPath: `${prefix}.${String(i)}`,
          detail: later.office_type,
        });
        break;
      }
    }
  });
  return out;
}

function rangeText(min: number, max: number): string {
  return `${String(min)}-${Number.isFinite(max) ? String(max) : ''}`;
}

/**
 * Population ranges of one office type that leave a population no entry takes, among entries
 * without a name narrowing, where at least one entry is narrowed by population.
 */
function gapFindings(
  state: string,
  prefix: string,
  entries: readonly OfficeEntry[],
): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  const byType = new Map<string, { index: number; entry: OfficeEntry }[]>();
  entries.forEach((entry, index) => {
    if (entry.applies_to?.name_pattern !== null && entry.applies_to?.name_pattern !== undefined) {
      return;
    }
    const list = byType.get(entry.office_type) ?? [];
    list.push({ index, entry });
    byType.set(entry.office_type, list);
  });
  for (const [officeType, list] of byType) {
    const bounded = list.filter(
      ({ entry }) =>
        entry.applies_to !== null &&
        (entry.applies_to.population_min !== null || entry.applies_to.population_max !== null),
    );
    const first = bounded[0];
    if (first === undefined) {
      continue;
    }
    const ranges = list.map(({ entry }) => rangeOf(entry)).sort((x, y) => x.min - y.min);
    let next = 0;
    for (const range of ranges) {
      if (range.min > next) {
        out.push({
          code: 'population_gap',
          state,
          path: `${prefix}.${String(first.index)}`,
          ruleKey: first.entry.key,
          relatedPath: null,
          detail: `${officeType}:${rangeText(next, range.min - 1)}`,
        });
      }
      next = Math.max(next, range.max + 1);
    }
    if (Number.isFinite(next)) {
      out.push({
        code: 'population_gap',
        state,
        path: `${prefix}.${String(first.index)}`,
        ruleKey: first.entry.key,
        relatedPath: null,
        detail: `${officeType}:${rangeText(next, Number.POSITIVE_INFINITY)}`,
      });
    }
  }
  return out;
}

function redirectFindings(state: string, template: StateTemplate): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  const statewide = new Set(template.statewide.map((entry) => entry.key));
  template.special_districts.forEach((block, i) => {
    const seats = block.statewide_seats;
    if (seats === undefined) {
      return;
    }
    const path = `special_districts.${String(i)}`;
    for (const key of seats) {
      if (!statewide.has(key)) {
        out.push({
          code: 'redirect_unresolved',
          state,
          path,
          ruleKey: block.key,
          relatedPath: null,
          detail: key,
        });
      }
    }
    if (block.offices.length > 0 && block.elected.value) {
      out.push({
        code: 'redirect_with_offices',
        state,
        path,
        ruleKey: block.key,
        relatedPath: null,
        detail: String(block.offices.length),
      });
    }
  });
  return out;
}

/**
 * Every finding the template gives without units, in template order by kind of finding. Statewide
 * entries are enumerated seats, not selectors, so they are not compared here.
 */
export function auditTemplate(state: string, template: StateTemplate): readonly TemplateFinding[] {
  const out: TemplateFinding[] = [
    ...typeFindings(state, template.government_types),
    ...blockFindings(state, template.special_districts),
  ];
  const owners: { prefix: string; entries: readonly OfficeEntry[] }[] = [
    ...template.government_types.map((type, i) => ({
      prefix: `government_types.${String(i)}.offices`,
      entries: type.offices,
    })),
    ...template.special_districts.map((block, i) => ({
      prefix: `special_districts.${String(i)}.offices`,
      entries: block.offices,
    })),
  ];
  for (const owner of owners) {
    out.push(...ruleFindings(state, owner.prefix, owner.entries));
  }
  for (const owner of owners) {
    out.push(...gapFindings(state, owner.prefix, owner.entries));
  }
  out.push(...redirectFindings(state, template));
  return out;
}

/**
 * Selectors that no traced unit of the state reaches: a classifier no unit is placed by, and an
 * entry of a chosen owner that applies to none of its units. Says nothing without traces.
 */
export function unusedSelectors(
  state: string,
  template: StateTemplate,
  traces: readonly UnitTrace[],
): readonly TemplateFinding[] {
  const mine = traces.filter((trace) => trace.state === state);
  if (mine.length === 0) {
    return [];
  }
  const chosen = new Set<string>();
  const applied = new Set<string>();
  const examined = new Set<string>();
  for (const trace of mine) {
    if (trace.owner !== null) {
      chosen.add(trace.owner.path);
    }
    for (const selector of trace.selectors) {
      examined.add(selector.path);
      if (selector.applies) {
        applied.add(selector.path);
      }
    }
  }
  const out: TemplateFinding[] = [];
  const kinds = new Set(mine.map((trace) => trace.kind));
  template.government_types.forEach((type, i) => {
    const path = `government_types.${String(i)}`;
    if (kinds.has(type.kind) && !chosen.has(path)) {
      out.push({
        code: 'unused_selector',
        state,
        path,
        ruleKey: type.key,
        relatedPath: null,
        detail: type.kind,
      });
    }
  });
  if (kinds.has('special_district')) {
    template.special_districts.forEach((block, i) => {
      const path = `special_districts.${String(i)}`;
      if (!chosen.has(path)) {
        out.push({
          code: 'unused_selector',
          state,
          path,
          ruleKey: block.key,
          relatedPath: null,
          detail: null,
        });
      }
    });
  }
  const entryPaths = [
    ...template.government_types.flatMap((type, i) =>
      type.offices.map((entry, j) => ({
        entry,
        path: `government_types.${String(i)}.offices.${String(j)}`,
      })),
    ),
    ...template.special_districts.flatMap((block, i) =>
      block.offices.map((entry, j) => ({
        entry,
        path: `special_districts.${String(i)}.offices.${String(j)}`,
      })),
    ),
  ];
  for (const { entry, path } of entryPaths) {
    if (examined.has(path) && !applied.has(path)) {
      out.push({
        code: 'unused_rule',
        state,
        path,
        ruleKey: entry.key,
        relatedPath: null,
        detail: entry.office_type,
      });
    }
  }
  return out;
}

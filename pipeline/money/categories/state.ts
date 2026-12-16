// PIPE-money-categories, the state pass (D-946): a state person window's rows as the cells of
// L-money-category-shares, the breakdown rows they publish, and the scope's split by method. The
// individuals' cells come from the adapters' totals per filer, class and category; a cell's bound is
// the largest capped count of any one filer's total in it, because the contributors of a union are
// at least those of any one of its parts. The committees' cells come from every organisation row of
// the window, read before the row floor, each by its reviewed donor's category (R3); organisations
// are not subject to the five rule. Pure but for `openLookupClassifier`, which reads the cache.
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { SMALL_GROUP_MIN, publishBreakdown, shareBp } from '@citizenrun/shared/funding';
import type { CategoryCell, CategoryCells } from '@citizenrun/shared/funding';
import { categoryBreakdownKey } from '@citizenrun/shared/kinds';
import type {
  BMoneyCategoryBreakdown,
  CategoryGivers,
  CategorySplit,
} from '@citizenrun/shared/kinds';
import type { CategoryFiles, DonorCategoryKind } from '../../lib/data-files-categories.ts';
import type { RunContext } from '../../lib/runner.ts';
import { contributorHasher } from '../state/rows-individuals.ts';
import type {
  CategoryCents,
  ContributorCategory,
  StateClassifier,
  StateContributionRow,
} from '../state/types.ts';
import { categoryInputHash, isCachedCode, readCategoryCache } from './cache.ts';
import { classifyWithLookup } from './classify.ts';
import type { ClassifierLookup } from './classify.ts';
import { normaliseText } from './employer-key.ts';

/** Each published code of the scheme with its sort and kind. */
export type SchemeIndex = ReadonlyMap<
  string,
  { readonly sort: number; readonly kind: DonorCategoryKind }
>;

export function schemeIndex(files: Pick<CategoryFiles, 'scheme'>): SchemeIndex {
  return new Map(files.scheme.categories.map((c) => [c.code, { sort: c.sort, kind: c.kind }]));
}

/** A row of a person window as the cells read it: its filed category and the classifier's fields. */
export type StateCellRow = Pick<
  StateContributionRow,
  'amountCents' | 'industryKey' | 'contributorsCapped'
> & { readonly category: ContributorCategory };

/** The individuals' cells; `no_count` when no total of the window could count its contributors. */
export type IndividualsCells =
  | { readonly kind: 'cells'; readonly cells: CategoryCells }
  | { readonly kind: 'no_count' }
  | { readonly kind: 'negative' };

/** The committees' cents by method: a reviewed donor's category, or none. */
export type CommitteeCents = { readonly review: number; readonly none: number };

export type StateCells = {
  /** Null when the window holds no individual's total. */
  readonly individuals: IndividualsCells | null;
  /** Null when the window holds no organisation's row; `negative` when a cell sums below zero. */
  readonly committees: CategoryCells | 'negative' | null;
  readonly committeeCents: CommitteeCents;
  /** Rows whose code is not a published code of the scheme (counted as not classified). */
  readonly unknownCodes: number;
};

const ORGANISATIONS: ReadonlySet<ContributorCategory> = new Set(['organisation', 'party_caucus']);

type Tally = { cents: number; bound: number };

function cellsOf(
  byCode: ReadonlyMap<string, Tally>,
  none: Tally,
  scheme: SchemeIndex,
  subjectBound: number,
): CategoryCells | null {
  const cells: CategoryCell[] = [];
  let base = none.cents;
  for (const [code, tally] of byCode) {
    const entry = scheme.get(code);
    if (entry === undefined) continue;
    if (tally.cents < 0) return null;
    cells.push({ code, sort: entry.sort, cents: tally.cents, bound: tally.bound });
    base += tally.cents;
  }
  if (none.cents < 0) return null;
  cells.sort((a, b) => a.sort - b.sort);
  return {
    subjectBound,
    cells,
    notClassified: { cents: none.cents, bound: none.bound },
    baseCents: base,
  };
}

/** The committees' cents of `rows` by method (category_split), each code checked against the scheme. */
export function committeeCentsOf(
  rows: readonly StateCellRow[],
  scheme: SchemeIndex,
): CommitteeCents {
  let review = 0;
  let none = 0;
  for (const row of rows) {
    if (!ORGANISATIONS.has(row.category)) continue;
    const entry = row.industryKey === null ? undefined : scheme.get(row.industryKey);
    if (entry !== undefined && entry.kind !== 'status') review += row.amountCents;
    else none += row.amountCents;
  }
  return { review, none };
}

/**
 * The cells of one person window's rows. Individuals: one cell per published code of the totals'
 * `industryKey`, its bound the largest `contributorsCapped` of any one total in it, the subject's
 * bound the largest of any total; a code the scheme does not publish counts as not classified.
 * The candidate's own money (`self`) is in neither breakdown. Committees: every organisation and
 * party or caucus row by its reviewed category (a status is never an organisation's), each bound
 * SMALL_GROUP_MIN.
 */
export function stateCells(rows: readonly StateCellRow[], scheme: SchemeIndex): StateCells {
  let unknownCodes = 0;
  const individual = rows.filter((row) => row.category === 'individual');
  let individuals: IndividualsCells | null = null;
  if (individual.length > 0) {
    if (individual.every((row) => row.contributorsCapped === null)) {
      individuals = { kind: 'no_count' };
    } else {
      const byCode = new Map<string, Tally>();
      const none: Tally = { cents: 0, bound: 0 };
      let subjectBound = 0;
      for (const row of individual) {
        const bound = Math.min(row.contributorsCapped ?? 0, SMALL_GROUP_MIN);
        subjectBound = Math.max(subjectBound, bound);
        let target = none;
        if (row.industryKey !== null && scheme.has(row.industryKey)) {
          target = byCode.get(row.industryKey) ?? { cents: 0, bound: 0 };
          byCode.set(row.industryKey, target);
        } else if (row.industryKey !== null) {
          unknownCodes += 1;
        }
        target.cents += row.amountCents;
        target.bound = Math.max(target.bound, bound);
      }
      const cells = cellsOf(byCode, none, scheme, subjectBound);
      individuals = cells === null ? { kind: 'negative' } : { kind: 'cells', cells };
    }
  }
  const organisation = rows.filter((row) => ORGANISATIONS.has(row.category));
  let committees: CategoryCells | 'negative' | null = null;
  if (organisation.length > 0) {
    const byCode = new Map<string, Tally>();
    const none: Tally = { cents: 0, bound: SMALL_GROUP_MIN };
    for (const row of organisation) {
      const code = row.industryKey;
      const entry = code === null ? undefined : scheme.get(code);
      if (code !== null && entry === undefined) unknownCodes += 1;
      if (code === null || entry === undefined || entry.kind === 'status') {
        none.cents += row.amountCents;
        continue;
      }
      const tally = byCode.get(code) ?? { cents: 0, bound: SMALL_GROUP_MIN };
      tally.cents += row.amountCents;
      byCode.set(code, tally);
    }
    committees = cellsOf(byCode, none, scheme, SMALL_GROUP_MIN) ?? 'negative';
  }
  return {
    individuals,
    committees,
    committeeCents: committeeCentsOf(rows, scheme),
    unknownCodes,
  };
}

export type StateBreakdownInput = {
  readonly scope: string;
  readonly cycle: number;
  readonly personKey: string;
  readonly cells: StateCells;
  readonly schemeVersion: string;
  /** Each giver kind's receipt: the report of its latest dated row, or the state's search page. */
  readonly sourceUrl: Readonly<Record<CategoryGivers, string>>;
  readonly checkedAt: string;
};

function breakdownRow(
  input: StateBreakdownInput,
  givers: CategoryGivers,
  published: ReturnType<typeof publishBreakdown> | { readonly withheld: 'no_count' },
): BMoneyCategoryBreakdown {
  const head = {
    source_key: categoryBreakdownKey(input.scope, input.cycle, 'person', input.personKey, givers),
    scope: input.scope,
    cycle: input.cycle,
    subject_kind: 'person' as const,
    person_key: input.personKey,
    entity_key: null,
    givers,
  };
  // The summary figure is the same rows, so a state breakdown has no second source.
  const tail = {
    agreement: 'no_second_source' as const,
    second_source_cents: null,
    scheme_version: input.schemeVersion,
    source_url: input.sourceUrl[givers],
    checked_at: input.checkedAt,
  };
  if (published.withheld !== null) {
    return {
      ...head,
      withheld: published.withheld,
      base_cents: null,
      lines: [],
      smaller_cents: null,
      smaller_includes_not_classified: false,
      not_classified_cents: null,
      ...tail,
    };
  }
  return {
    ...head,
    withheld: null,
    base_cents: published.baseCents,
    lines: published.lines.map((line) => ({ code: line.code, cents: line.cents })),
    smaller_cents: published.smallerCents,
    smaller_includes_not_classified: published.smallerIncludesNotClassified,
    not_classified_cents: published.notClassifiedCents,
    ...tail,
  };
}

/**
 * The person window's breakdown rows: individuals (published under the five rule, withheld
 * `few_contributors`, or withheld `no_count` when the source allows no count) and committees
 * (published whole). A giver kind with no row, or whose cells sum below zero, gets no row.
 */
export function stateBreakdownRows(input: StateBreakdownInput): BMoneyCategoryBreakdown[] {
  const out: BMoneyCategoryBreakdown[] = [];
  const { individuals, committees } = input.cells;
  if (individuals?.kind === 'no_count') {
    out.push(breakdownRow(input, 'individuals', { withheld: 'no_count' }));
  } else if (individuals?.kind === 'cells') {
    out.push(breakdownRow(input, 'individuals', publishBreakdown(individuals.cells)));
  }
  if (committees !== null && committees !== 'negative') {
    out.push(breakdownRow(input, 'committees', publishBreakdown(committees)));
  }
  return out;
}

/** One cycle's cents by method: the individuals' from the adapter, the committees' from the rows. */
export type CycleMethodCents = {
  readonly cycle: number;
  readonly individuals: CategoryCents;
  readonly committees: CommitteeCents;
};

/**
 * The scope's `category_split` (12a section 4): per cycle and giver kind with money, each method's
 * share of the base in basis points (L-rounding). A state files no FEC code, so `filed_code_bp` is
 * 0; individuals have no review and committees no rule or model. A cycle whose parts sum below
 * zero, or to nothing, has no entry.
 */
export function stateCategorySplit(perCycle: readonly CycleMethodCents[]): CategorySplit {
  const out: CategorySplit = [];
  for (const entry of [...perCycle].sort((a, b) => a.cycle - b.cycle)) {
    const ind = entry.individuals;
    const indBase = ind.rule + ind.model + ind.none;
    if (indBase > 0 && ind.rule >= 0 && ind.model >= 0 && ind.none >= 0) {
      out.push({
        cycle: entry.cycle,
        givers: 'individuals',
        rule_bp: shareBp(ind.rule, indBase),
        model_bp: shareBp(ind.model, indBase),
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: shareBp(ind.none, indBase),
      });
    }
    const com = entry.committees;
    const comBase = com.review + com.none;
    if (comBase > 0 && com.review >= 0 && com.none >= 0) {
      out.push({
        cycle: entry.cycle,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: shareBp(com.review, comBase),
        filed_code_bp: 0,
        not_classified_bp: shareBp(com.none, comBase),
      });
    }
  }
  return out;
}

/** The classifier's proposal for an organisation's filed name and the words of it that show it. */
export type OrganisationProposal = { readonly code: string; readonly quote: string };

/**
 * A classifier over the rules and the cache with no queue and no review sample, for the draft,
 * which writes nothing to the bucket: a miss is not queued. `proposal` gives the cached code of an
 * organisation's filed name with its grounded quote, or null.
 */
export async function openLookupClassifier(
  ctx: RunContext,
  files: CategoryFiles,
): Promise<StateClassifier & { proposal(name: string): OrganisationProposal | null }> {
  const lookup: ClassifierLookup = {
    files,
    cache: await readCategoryCache(ctx.bucket),
    schemeVersion: files.scheme.scheme_version,
    promptVersion: DONOR_PROMPT_VERSION,
  };
  const hash = contributorHasher();
  return {
    classify: (text) => classifyWithLookup(text, lookup),
    hash,
    proposal(name) {
      const key = normaliseText(name);
      if (key === '') return null;
      const entry = lookup.cache.get(
        categoryInputHash(lookup.schemeVersion, lookup.promptVersion, 'organisation', key),
      );
      if (entry === undefined || !isCachedCode(entry)) return null;
      if (entry.quote_start === null || entry.quote_end === null) return null;
      const quote = key.slice(entry.quote_start, entry.quote_end);
      return quote === '' ? null : { code: entry.code, quote };
    },
  };
}

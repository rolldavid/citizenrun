// PIPE-money-bundle (D-946): the donor categories of the `money` bundle. The newest complete
// `s07-money-categories` output gives the published scheme (`donor_categories`), the federal
// `money_category_breakdowns` and the federal scope's `category_split`; each carried state's
// `s07-money-state` output gives its own breakdowns. Before a bundle is published the
// pipeline-side copy of money_gate_16 checks both files, and the five rule is checked again from
// the private partials, where the contributor bounds are (L-money-category-shares; F3, INV-75): a
// published line, the smaller categories and a not-classified amount shown alone each rest on five
// or more contributors, or the row is withheld. Details name a file's line and a clause, never a
// key, because a `filing:` person key holds a name as filed.
import { looksPersonal } from '@citizenrun/shared';
import { SMALL_GROUP_MIN, agreementOf } from '@citizenrun/shared/funding';
import type { CategoryCells } from '@citizenrun/shared/funding';
import {
  BDonorCategorySchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyPersonCycleSchema,
  CategorySplitSchema,
  categoryBreakdownKey,
} from '@citizenrun/shared/kinds';
import type {
  BDonorCategory,
  BMoneyCategoryBreakdown,
  CategorySplit,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { BundleRowInvalid, gzipFixed, sha256Hex } from '../bundle/files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { CategoryFiles } from '../lib/data-files-categories.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageRows,
  stageFileObjectName,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import {
  CATEGORIES_STAGE,
  CATEGORY_OUTPUT,
  campaignCommittees,
  sumCommitteeCells,
} from './categories/build.ts';
import { federalCells } from './categories/federal.ts';
import { EMPTY_GIFT_FIGURES, GiftFiguresSchema } from './categories/gift-figures.ts';
import type { GiftFigures } from './categories/gift-figures.ts';
import { CATEGORY_REPORT_FILES } from './categories/reports.ts';
import type { MoneyRows } from './bundle-rows.ts';
import type { GateResult } from './gates.ts';

/** The scope folder of the categories output: the federal scope runs as US. */
export const CATEGORIES_SCOPE = 'US';
/** The pipeline-side copy of the loader's category gate (12a 7.9). */
export const CATEGORY_GATE = 'money_gate_16';
/** The five rule, checked again from the partials (L-money-category-shares). */
export const FIVE_RULE_CHECK = 'category_five_rule';
/** The bundle's two category files, in the kind's file order. */
export const CATEGORY_FILES = ['donor_categories', 'money_category_breakdowns'] as const;

/** At most this many failing lines are named in a check's detail. */
const FAILURES_KEPT = 20;
const DETAIL_MAX = 2000;
/** The report path prefix the categories output's reports are copied under. */
const REPORTS_FOLDER = 'categories/';

type LooseRow = Record<string, unknown>;
const LooseRowSchema = z.record(z.string(), z.unknown());

/** The category rows of one bundle, as objects: the gate parses them. */
export type CategoryRows = {
  readonly donor_categories: readonly LooseRow[];
  readonly money_category_breakdowns: readonly LooseRow[];
};

/** The newest complete `s07-money-categories` output, read against its `_meta.json`. */
export type CategoriesOutput = {
  readonly meta: StageMeta;
  readonly categories: readonly LooseRow[];
  readonly breakdowns: readonly LooseRow[];
  /** The federal scope's split; null when the output lists no split file. */
  readonly split: CategorySplit | null;
  /** Optional per-person-cycle federal gift figures keyed by `<person_key>|federal|<cycle>`. */
  readonly giftFigures?: ReadonlyMap<string, GiftFigures> | null;
  /** The run reports as written, by file name. */
  readonly reports: readonly { readonly name: string; readonly bytes: Uint8Array }[];
};

/** A categories output whose files are missing or do not match its `_meta.json`. */
export class CategoriesOutputInvalid extends Error {
  override readonly name = 'CategoriesOutputInvalid';

  constructor(file: string) {
    super(`the ${CATEGORIES_STAGE} output lacks ${file} or it does not match`);
  }
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function clip(text: string): string {
  return text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 3)}...`;
}

async function verifiedBytes(
  ctx: RunContext,
  meta: StageMeta,
  name: string,
): Promise<Uint8Array | null> {
  const entry = meta.files.find((file) => file.name === name);
  if (entry === undefined) {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.stageOut(CATEGORIES_STAGE, CATEGORIES_SCOPE, stageFileObjectName(name)),
  );
  if (bytes === null || sha256Hex(bytes) !== entry.sha256) {
    throw new CategoriesOutputInvalid(name);
  }
  return bytes;
}

async function looseRows(ctx: RunContext, name: string): Promise<LooseRow[]> {
  const out: LooseRow[] = [];
  try {
    for await (const row of readStageRows(
      ctx.bucket,
      CATEGORIES_STAGE,
      CATEGORIES_SCOPE,
      name,
      LooseRowSchema,
    )) {
      out.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError ||
      error instanceof z.ZodError
    ) {
      throw new CategoriesOutputInvalid(name);
    }
    throw error;
  }
  return out;
}

/**
 * The categories output `meta` names, or null when there is none (no build has finished yet).
 * Throws CategoriesOutputInvalid naming the first file that is absent or does not match.
 */
export async function readCategoriesOutput(
  ctx: RunContext,
  meta: StageMeta | null,
): Promise<CategoriesOutput | null> {
  if (meta === null) {
    return null;
  }
  const names = new Set(meta.files.map((file) => file.name));
  for (const name of [CATEGORY_OUTPUT.categories, CATEGORY_OUTPUT.breakdowns]) {
    if (!names.has(name)) {
      throw new CategoriesOutputInvalid(name);
    }
  }
  const categories = await looseRows(ctx, CATEGORY_OUTPUT.categories);
  const breakdowns = await looseRows(ctx, CATEGORY_OUTPUT.breakdowns);
  let split: CategorySplit | null = null;
  const splitBytes = await verifiedBytes(ctx, meta, CATEGORY_OUTPUT.split);
  if (splitBytes !== null) {
    try {
      split = CategorySplitSchema.parse(JSON.parse(Buffer.from(splitBytes).toString('utf8')));
    } catch {
      throw new CategoriesOutputInvalid(CATEGORY_OUTPUT.split);
    }
  }
  let giftFigures: ReadonlyMap<string, GiftFigures> | null = null;
  const giftBytes = await verifiedBytes(ctx, meta, CATEGORY_OUTPUT.giftFigures);
  if (giftBytes !== null) {
    try {
      const parsed = z
        .record(z.string(), GiftFiguresSchema)
        .parse(JSON.parse(Buffer.from(giftBytes).toString('utf8')));
      giftFigures = new Map(Object.entries(parsed));
    } catch {
      throw new CategoriesOutputInvalid(CATEGORY_OUTPUT.giftFigures);
    }
  }
  const reports: { name: string; bytes: Uint8Array }[] = [];
  for (const name of Object.values(CATEGORY_REPORT_FILES)) {
    const bytes = await verifiedBytes(ctx, meta, name);
    if (bytes !== null) {
      reports.push({ name, bytes });
    }
  }
  return { meta, categories, breakdowns, split, giftFigures, reports };
}

/**
 * The last-bundle input names of the output's data files, `s07-money-categories/US/<file>`: the
 * scheme, the breakdowns and the split. The run reports are left out, so a report that changed
 * alone publishes nothing new.
 */
export function categoryInputHashes(meta: StageMeta | null): Record<string, string> {
  const data: ReadonlySet<string> = new Set(Object.values(CATEGORY_OUTPUT));
  const out: Record<string, string> = {};
  for (const file of meta?.files ?? []) {
    if (data.has(file.name)) {
      out[`${CATEGORIES_STAGE}/${CATEGORIES_SCOPE}/${file.name}`] = file.sha256;
    }
  }
  return out;
}

/**
 * The rows with the federal scope's `category_split` from the categories output: the entries of
 * the scope's own cycles, null when none is left. Rows are returned as they are when `split` is
 * null (no output): the scope then loads its split as null.
 */
export function withCategorySplit(rows: MoneyRows, split: CategorySplit | null): MoneyRows {
  if (split === null) {
    return rows;
  }
  return {
    ...rows,
    money_scopes: rows.money_scopes.map((scope) => {
      if (scope.scope !== 'federal') {
        return scope;
      }
      const cycles = new Set(scope.cycles);
      const entries = split.filter((entry) => cycles.has(entry.cycle));
      return { ...scope, category_split: entries.length > 0 ? entries : null };
    }),
  };
}

/**
 * Attaches validated per-person-cycle federal gift figures onto covered federal `money_person_cycles`
 * rows (`small_donor_cents` always stays null for federal). Returns `rows` unchanged when absent.
 */
export function withGiftFigures(
  rows: MoneyRows,
  giftFigures: ReadonlyMap<string, GiftFigures> | null | undefined,
): MoneyRows {
  if (giftFigures === null || giftFigures === undefined || giftFigures.size === 0) {
    return rows;
  }
  return {
    ...rows,
    money_person_cycles: rows.money_person_cycles.map((row) => {
      if (row.scope !== 'federal' || row.coverage !== 'covered') {
        return row;
      }
      const found = giftFigures.get(row.source_key);
      if (found === undefined) {
        return row;
      }
      const parsed = GiftFiguresSchema.safeParse(found);
      const safe = parsed.success ? parsed.data : EMPTY_GIFT_FIGURES;
      return {
        ...row,
        ...safe,
        small_donor_cents: null,
      };
    }),
  };
}

/** Copies the output's run reports to `reports/funding/<version>/categories/`, as written. */
export async function copyCategoryReports(
  ctx: RunContext,
  version: string,
  output: CategoriesOutput | null,
): Promise<number> {
  let written = 0;
  for (const report of output?.reports ?? []) {
    await ctx.bucket.putBytes(
      bucketKeys.fundingReportKey(version, `${REPORTS_FOLDER}${report.name}`),
      report.bytes,
      'application/json',
    );
    written += 1;
  }
  return written;
}

/** The donor categories in the scheme's sort order (the file has no source_key). */
export function sortCategories(rows: readonly LooseRow[]): LooseRow[] {
  const sortOf = (row: LooseRow): number =>
    typeof row['sort'] === 'number' ? row['sort'] : Number.MAX_SAFE_INTEGER;
  const codeOf = (row: LooseRow): string => (typeof row['code'] === 'string' ? row['code'] : '');
  return [...rows].sort((a, b) => sortOf(a) - sortOf(b) || byteOrder(codeOf(a), codeOf(b)));
}

/** The breakdowns in the order the bundle writes them: by source_key in byte order. */
export function sortBreakdowns(rows: readonly LooseRow[]): LooseRow[] {
  const keyOf = (row: LooseRow): string =>
    typeof row['source_key'] === 'string' ? row['source_key'] : '';
  return [...rows].sort((a, b) => byteOrder(keyOf(a), keyOf(b)));
}

const CATEGORY_KEYS = Object.keys(BDonorCategorySchema.shape);

/**
 * `donor_categories.ndjson.gz`: every row checked with its schema, in sort order, keys in the
 * schema's order, gzipped as every bundle file is. Throws BundleRowInvalid naming the code.
 */
export function encodeDonorCategories(rows: readonly LooseRow[]): {
  bytes: Uint8Array;
  sha256: string;
  rows: number;
} {
  let text = '';
  for (const row of sortCategories(rows)) {
    const parsed = BDonorCategorySchema.safeParse(row);
    if (!parsed.success) {
      const code = row['code'];
      throw new BundleRowInvalid('donor_categories', typeof code === 'string' ? code : '(no key)');
    }
    const value = parsed.data as Record<string, unknown>;
    text += `${JSON.stringify(Object.fromEntries(CATEGORY_KEYS.map((key) => [key, value[key]])))}\n`;
  }
  const bytes = gzipFixed(text);
  return { bytes, sha256: sha256Hex(bytes), rows: rows.length };
}

/** `<person key>|<scope>|<cycle>` of a person cycle or a person breakdown row. */
export function personCycleKey(personKey: string, scope: string, cycle: number): string {
  return `${personKey}|${scope}|${String(cycle)}`;
}

/** The person cycle keys of money_person_cycles rows. */
export function personCycleKeys(rows: readonly unknown[]): Set<string> {
  const out = new Set<string>();
  for (const row of rows) {
    const r = row as { person_key?: unknown; scope?: unknown; cycle?: unknown };
    if (
      typeof r.person_key === 'string' &&
      typeof r.scope === 'string' &&
      typeof r.cycle === 'number'
    ) {
      out.add(personCycleKey(r.person_key, r.scope, r.cycle));
    }
  }
  return out;
}

function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') {
    yield value;
  } else if (Array.isArray(value)) {
    for (const item of value) yield* strings(item);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) yield* strings(item);
  }
}

const personalIn = (row: unknown): boolean => [...strings(row)].some((s) => looksPersonal(s));

type Failures = { total: number; named: string[] };

function failed(name: string, checked: number, failures: Failures): GateResult {
  return {
    name,
    passed: false,
    detail: clip(
      `${String(failures.total)} failing of ${String(checked)}: ${failures.named.join(', ')}`,
    ),
  };
}

function record(failures: Failures, file: string, line: number, clause: string): void {
  failures.total += 1;
  if (failures.named.length < FAILURES_KEPT) {
    failures.named.push(`${file}:${String(line)} ${clause}`);
  }
}

/** The staged scheme the breakdowns' lines are checked against. */
type Scheme = {
  readonly categories: ReadonlyMap<string, { readonly sort: number; readonly kind: string }>;
  /** The one scheme version of every category, or null when they differ or there is none. */
  readonly version: string | null;
};

/** The clause of money_gate_16 a category breakdown fails first, or null. */
export function breakdownClause(
  data: unknown,
  scheme: Scheme,
  personCycles: ReadonlySet<string>,
  entities: ReadonlySet<string>,
): string | null {
  const parsed = BMoneyCategoryBreakdownSchema.safeParse(data);
  if (!parsed.success) {
    return 'row does not parse';
  }
  const row: BMoneyCategoryBreakdown = parsed.data;
  let key: string | null;
  try {
    key = categoryBreakdownKey(
      row.scope,
      row.cycle,
      row.subject_kind,
      (row.subject_kind === 'person' ? row.person_key : row.entity_key) ?? '',
      row.givers,
    );
  } catch {
    key = null;
  }
  if (key !== row.source_key) {
    return 'source_key is not categoryBreakdownKey of the row';
  }
  if (
    row.person_key !== null &&
    !personCycles.has(personCycleKey(row.person_key, row.scope, row.cycle))
  ) {
    return 'person_key names no money_person_cycles row of its scope and cycle';
  }
  if (row.entity_key !== null && !entities.has(row.entity_key)) {
    return 'entity_key names no donor_entities row of the bundle';
  }
  let previous = Number.NEGATIVE_INFINITY;
  for (const line of row.lines) {
    const category = scheme.categories.get(line.code);
    if (category === undefined) {
      return 'a line code is not a donor category of the bundle';
    }
    if (category.sort <= previous) {
      return 'lines are not in sort order, each code once';
    }
    previous = category.sort;
    if (row.givers === 'committees' && category.kind === 'status') {
      return 'a committees row has a status code';
    }
  }
  if (row.withheld === null) {
    const sum =
      row.lines.reduce((total, line) => total + line.cents, 0) +
      (row.smaller_cents ?? 0) +
      (row.not_classified_cents ?? 0);
    if (sum !== row.base_cents) {
      return 'lines, smaller and not classified do not sum to base_cents';
    }
  }
  if (row.agreement !== agreementOf(row.base_cents, row.second_source_cents)) {
    return 'agreement is not what base_cents and second_source_cents give';
  }
  if (scheme.version === null || row.scheme_version !== scheme.version) {
    return 'scheme_version is not the one version of the donor categories';
  }
  if (personalIn(row)) {
    return 'a string field looks personal';
  }
  return null;
}

export type CategoryGateInput = {
  /** The bundle's donor categories, in sort order. */
  readonly categories: readonly unknown[];
  /** The bundle's breakdowns, in source_key byte order. */
  readonly breakdowns: readonly unknown[];
  /** `personCycleKey` of every money_person_cycles row of the bundle. */
  readonly personCycles: ReadonlySet<string>;
  /** The source_key of every donor_entities row of the bundle. */
  readonly entities: ReadonlySet<string>;
};

/**
 * money_gate_16 `category_breakdowns`, pipeline side (12a 7.9): every row of both files parses;
 * the categories' sorts are unique and they state one scheme version; a breakdown's source_key is
 * unique and is categoryBreakdownKey of its fields; its person_key names a person cycle of the
 * bundle in its scope and cycle (the loader resolves it, F9) and its entity_key a donor entity of
 * the bundle; every line code is a category of the bundle, in sort order, once; a breakdown that
 * is not withheld sums exactly to base_cents; a committees row has no status code; agreement is
 * agreementOf(base_cents, second_source_cents); the breakdown states the categories' version; no
 * string field looks personal.
 */
export function categoryGate(input: CategoryGateInput): GateResult {
  const failures: Failures = { total: 0, named: [] };
  const categories = new Map<string, { sort: number; kind: string }>();
  const sorts = new Set<number>();
  const versions = new Set<string>();
  input.categories.forEach((data, index) => {
    const line = index + 1;
    const parsed = BDonorCategorySchema.safeParse(data);
    if (!parsed.success) {
      record(failures, 'donor_categories', line, 'row does not parse');
      return;
    }
    const category: BDonorCategory = parsed.data;
    if (sorts.has(category.sort) || categories.has(category.code)) {
      record(failures, 'donor_categories', line, 'code or sort is not unique');
    } else if (versions.size > 0 && !versions.has(category.scheme_version)) {
      record(failures, 'donor_categories', line, 'scheme_version differs from the first category');
    } else if (personalIn(category)) {
      record(failures, 'donor_categories', line, 'a string field looks personal');
    }
    sorts.add(category.sort);
    versions.add(category.scheme_version);
    categories.set(category.code, { sort: category.sort, kind: category.kind });
  });
  const [only] = versions;
  const scheme: Scheme = {
    categories,
    version: versions.size === 1 && only !== undefined ? only : null,
  };
  const seen = new Set<string>();
  input.breakdowns.forEach((data, index) => {
    const key = (data as { source_key?: unknown }).source_key;
    const clause =
      typeof key === 'string' && seen.has(key)
        ? 'source_key is not unique'
        : breakdownClause(data, scheme, input.personCycles, input.entities);
    if (typeof key === 'string') seen.add(key);
    if (clause !== null) {
      record(failures, 'money_category_breakdowns', index + 1, clause);
    }
  });
  const checked = input.categories.length + input.breakdowns.length;
  if (failures.total > 0) {
    return failed(CATEGORY_GATE, checked, failures);
  }
  return { name: CATEGORY_GATE, passed: true, detail: `checked ${String(checked)} rows` };
}

/**
 * The five rule's clause a published individuals breakdown fails against its cells from the
 * partials, or null: the subject's bound, each line's bound, the smaller categories' bound (the
 * largest bound of the categories with money that are not lines, with not classified when it is
 * inside them) and a not-classified amount shown on its own each at least SMALL_GROUP_MIN. A
 * withheld row and a committees row pass. `cells` null: no partial holds the row's subject.
 */
export function fiveRuleClause(
  row: BMoneyCategoryBreakdown,
  cells: CategoryCells | null,
): string | null {
  if (row.givers !== 'individuals' || row.withheld !== null) {
    return null;
  }
  if (cells === null) {
    return 'no partial holds the subject';
  }
  if (cells.subjectBound < SMALL_GROUP_MIN) {
    return 'the subject rests on fewer than five contributors';
  }
  const byCode = new Map(cells.cells.map((cell) => [cell.code, cell]));
  const shown = new Set<string>();
  for (const line of row.lines) {
    const cell = byCode.get(line.code);
    if (cell === undefined || cell.bound < SMALL_GROUP_MIN) {
      return 'a line rests on fewer than five contributors';
    }
    shown.add(line.code);
  }
  if (row.smaller_cents !== null) {
    let bound = 0;
    for (const cell of cells.cells) {
      if (cell.cents > 0 && !shown.has(cell.code)) bound = Math.max(bound, cell.bound);
    }
    if (row.smaller_includes_not_classified) {
      bound = Math.max(bound, cells.notClassified.bound);
    }
    if (bound < SMALL_GROUP_MIN) {
      return 'the smaller categories rest on fewer than five contributors';
    }
  }
  if (
    row.not_classified_cents !== null &&
    row.not_classified_cents > 0 &&
    cells.notClassified.bound < SMALL_GROUP_MIN
  ) {
    return 'not classified rests on fewer than five contributors';
  }
  return null;
}

/** The cells of one federal cycle's committees, by committee id. */
export type CellsByCommittee = ReadonlyMap<string, CategoryCells>;

export type FiveRuleInput = {
  /** The bundle's breakdowns, in source_key byte order. */
  readonly breakdowns: readonly unknown[];
  /** The bundle's money_person_cycles rows. */
  readonly personCycles: readonly unknown[];
  /** The bundle's donor_entities rows. */
  readonly entities: readonly unknown[];
  /** A federal cycle's cells from the partials, read once per cycle. */
  readonly cellsOf: (cycle: number) => Promise<CellsByCommittee>;
};

/**
 * The five rule, checked again from the partials for every published federal individuals row: a
 * person's cells are its campaign committees' summed (the larger bound), a committee's its own
 * (as PIPE-money-categories builds them). A state row's bounds exist only inside its state run,
 * which applies the same rule; such rows are counted in the detail.
 */
export async function fiveRuleCheck(input: FiveRuleInput): Promise<GateResult> {
  const persons = new Map<string, z.infer<typeof BMoneyPersonCycleSchema>>();
  for (const row of input.personCycles) {
    const parsed = BMoneyPersonCycleSchema.safeParse(row);
    if (parsed.success) {
      persons.set(
        personCycleKey(parsed.data.person_key, parsed.data.scope, parsed.data.cycle),
        parsed.data,
      );
    }
  }
  const committeeOf = new Map<string, string>();
  for (const row of input.entities) {
    const r = row as { source_key?: unknown; fec_committee_id?: unknown };
    if (typeof r.source_key === 'string' && typeof r.fec_committee_id === 'string') {
      committeeOf.set(r.source_key, r.fec_committee_id);
    }
  }
  const byCycle = new Map<number, CellsByCommittee>();
  const cycleCells = async (cycle: number): Promise<CellsByCommittee> => {
    let found = byCycle.get(cycle);
    if (found === undefined) {
      found = await input.cellsOf(cycle);
      byCycle.set(cycle, found);
    }
    return found;
  };
  const failures: Failures = { total: 0, named: [] };
  let federal = 0;
  let state = 0;
  for (const [index, data] of input.breakdowns.entries()) {
    const parsed = BMoneyCategoryBreakdownSchema.safeParse(data);
    // A row that does not parse fails money_gate_16.
    if (!parsed.success) continue;
    const row = parsed.data;
    if (row.givers !== 'individuals' || row.withheld !== null) continue;
    if (row.scope !== 'federal') {
      state += 1;
      continue;
    }
    federal += 1;
    const committees = await cycleCells(row.cycle);
    let cells: CategoryCells | null = null;
    if (row.subject_kind === 'person' && row.person_key !== null) {
      const person = persons.get(personCycleKey(row.person_key, row.scope, row.cycle));
      cells =
        person === undefined
          ? null
          : sumCommitteeCells(
              campaignCommittees(person)
                .map((id) => committees.get(id))
                .filter((found) => found !== undefined),
            );
    } else if (row.entity_key !== null) {
      const id = committeeOf.get(row.entity_key);
      cells = id === undefined ? null : (committees.get(id) ?? null);
    }
    const clause = fiveRuleClause(row, cells);
    if (clause !== null) {
      record(failures, 'money_category_breakdowns', index + 1, clause);
    }
  }
  if (failures.total > 0) {
    return failed(FIVE_RULE_CHECK, federal, failures);
  }
  return {
    name: FIVE_RULE_CHECK,
    passed: true,
    detail: `checked ${String(federal)} federal rows from the partials; ${String(state)} state rows rest on their state run's bounds`,
  };
}

/** A federal cycle's cells from the partials, memoized per cycle across checks in one run. */
export function partialsCells(
  ctx: RunContext,
  files: CategoryFiles,
): (cycle: number) => Promise<CellsByCommittee> {
  const byCycle = new Map<number, Promise<CellsByCommittee>>();
  return (cycle) => {
    let pending = byCycle.get(cycle);
    if (pending === undefined) {
      pending = federalCells(ctx, cycle, { files }).then((loaded) => loaded.committees);
      byCycle.set(cycle, pending);
    }
    return pending;
  };
}

export type CategoryAssembly = {
  /** The two files' rows, or null when the bundle lists neither. */
  readonly rows: CategoryRows | null;
  /** Person rows left out because an override withdrew or the accepted directory excluded their person cycle. */
  readonly leftOut: number;
  /** Subset of `leftOut` excluded because their `person_key` is absent from the accepted directory. */
  readonly leftOutByAccepted?: number;
};

/**
 * The bundle's category rows: the categories output's scheme (else the repository's, when only a
 * state has breakdowns) and breakdowns, with each carried state's breakdowns after them. The files
 * are listed when an output exists, a carried state has breakdowns or the last bundle listed them,
 * so a bundle never drops them silently. A person row whose person cycle the build had and an
 * override withdrew, or whose person_key is absent from `acceptedPeople`, is left out and counted.
 */
export function assembleCategoryRows(input: {
  readonly output: CategoriesOutput | null;
  readonly stateBreakdowns: readonly LooseRow[];
  readonly previousListed: boolean;
  /** The repository's scheme rows, for a bundle with no categories output. */
  readonly schemeRows: () => readonly LooseRow[];
  /** The person cycles before and after the overrides. */
  readonly builtPersonCycles: ReadonlySet<string>;
  readonly finalPersonCycles: ReadonlySet<string>;
  /** Accepted full-edition person keys; null or omitted passes through without filtering. */
  readonly acceptedPeople?: ReadonlySet<string> | null;
}): CategoryAssembly {
  const accepted = input.acceptedPeople ?? null;
  const listed = input.output !== null || input.stateBreakdowns.length > 0 || input.previousListed;
  if (!listed) {
    return accepted === null
      ? { rows: null, leftOut: 0 }
      : { rows: null, leftOut: 0, leftOutByAccepted: 0 };
  }
  let leftOut = 0;
  let leftOutByAccepted = 0;
  const breakdowns = [...(input.output?.breakdowns ?? []), ...input.stateBreakdowns].filter(
    (row) => {
      const r = row as { person_key?: unknown; scope?: unknown; cycle?: unknown };
      if (
        typeof r.person_key !== 'string' ||
        typeof r.scope !== 'string' ||
        typeof r.cycle !== 'number'
      ) {
        return true;
      }
      if (accepted !== null && !r.person_key.startsWith('filing:') && !accepted.has(r.person_key)) {
        leftOut += 1;
        leftOutByAccepted += 1;
        return false;
      }
      const key = personCycleKey(r.person_key, r.scope, r.cycle);
      if (input.builtPersonCycles.has(key) && !input.finalPersonCycles.has(key)) {
        leftOut += 1;
        return false;
      }
      return true;
    },
  );
  return {
    rows: {
      donor_categories: sortCategories(input.output?.categories ?? input.schemeRows()),
      money_category_breakdowns: sortBreakdowns(breakdowns),
    },
    leftOut,
    ...(accepted === null ? {} : { leftOutByAccepted }),
  };
}

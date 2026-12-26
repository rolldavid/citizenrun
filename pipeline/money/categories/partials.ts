// PIPE-money-categories: the private per-committee partials of the contributor classifier and the
// cursor of its federal passes (D-946). A partial line holds a committee's itemised individual
// receipts of one filing in one category: cents, the cents the rules and the model decided, and the
// distinct contributors capped at SMALL_GROUP_MIN (the bound). Its source is one pass: a bulk stream
// of `indiv` (`bulk:<edition>`) or one electronic filing (`efile:<file number>`). The salt of a pass
// lives for that pass only, so bounds never add across passes: a cell's bound is the largest any
// one pass saw. No line holds a name, an employer, an occupation, a date or an uncapped count.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { SMALL_GROUP_MIN } from '@citizenrun/shared/funding';
import type { CategoryCell, CategoryCells } from '@citizenrun/shared/funding';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { DONOR_CATEGORY_CODE } from '../../lib/data-files-categories.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';

const NDJSON_GZ_TYPE = 'application/gzip';

/** `funding-private/categories/partials/`: private; kept while its cycle is loaded (PIPE-housekeeping). */
export const CATEGORY_PARTIALS_PREFIX = 'funding-private/categories/partials/';

/** `pipeline-state/funding/categories/cursor.json`: not private. */
export const CATEGORY_CURSOR_KEY = 'pipeline-state/funding/categories/cursor.json';

const COMMITTEE_ID = /^C\d{8}$/;

function assertCycle(cycle: number): void {
  if (!Number.isInteger(cycle) || cycle < 1976 || cycle > 2100 || cycle % 2 !== 0) {
    throw new RangeError('not a two-year period');
  }
}

/** The prefix of one cycle's partials. */
export function categoryPartialsCyclePrefix(cycle: number): string {
  assertCycle(cycle);
  return `${CATEGORY_PARTIALS_PREFIX}${String(cycle)}/`;
}

/** `funding-private/categories/partials/<cycle>/<committee id>.ndjson.gz`. */
export function categoryPartialsKey(cycle: number, committeeId: string): string {
  if (!COMMITTEE_ID.test(committeeId)) {
    throw new RangeError('not an FEC committee id');
  }
  return `${categoryPartialsCyclePrefix(cycle)}${committeeId}.ndjson.gz`;
}

// --- Lines ---

const BULK_SOURCE = /^bulk:(\d{4}-\d{2}-\d{2})$/;
const EFILE_SOURCE = /^efile:([1-9]\d{0,9})$/;

const BulkSourceSchema = z.string().regex(BULK_SOURCE);
const SourceSchema = z.union([BulkSourceSchema, z.string().regex(EFILE_SOURCE)]);
const CodeSchema = z.string().max(40).regex(DONOR_CATEGORY_CODE);
const BoundSchema = z.int().min(0).max(SMALL_GROUP_MIN);
const CentsSchema = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
/** A file number; 0 for a bulk row that names none. */
const FileNumSchema = z.int().min(0).max(9_999_999_999);

export function bulkSource(edition: string): string {
  return BulkSourceSchema.parse(`bulk:${edition}`);
}

export function efileSource(fileNumber: number): string {
  return SourceSchema.parse(`efile:${String(fileNumber)}`);
}

export const PartialLineSchema = z.discriminatedUnion('kind', [
  /** One filing's receipts in one category (`code` null: not classified). */
  z.strictObject({
    kind: z.literal('cell'),
    source: SourceSchema,
    file_num: FileNumSchema,
    code: CodeSchema.nullable(),
    cents: CentsSchema,
    rule_cents: CentsSchema,
    model_cents: CentsSchema,
    bound: BoundSchema,
  }),
  /** One filing's distinct contributors over every category, and what the filing says it amends. */
  z.strictObject({
    kind: z.literal('filing'),
    source: SourceSchema,
    file_num: FileNumSchema,
    bound: BoundSchema,
    amends: z.int().min(1).max(9_999_999_999).nullable(),
    coverage_from: IsoDateSchema.nullable(),
    coverage_through: IsoDateSchema.nullable(),
  }),
  /** A bulk stream's distinct contributors in one category over the whole cycle. */
  z.strictObject({
    kind: z.literal('cycle'),
    source: BulkSourceSchema,
    code: CodeSchema.nullable(),
    bound: BoundSchema,
  }),
  /** A bulk stream's distinct contributors over the whole cycle and every category. */
  z.strictObject({
    kind: z.literal('subject'),
    source: BulkSourceSchema,
    bound: BoundSchema,
  }),
]);
export type PartialLine = z.infer<typeof PartialLineSchema>;

const KIND_ORDER: Readonly<Record<PartialLine['kind'], number>> = {
  subject: 0,
  cycle: 1,
  filing: 2,
  cell: 3,
};

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A stable order: kind, source, file number, code (not classified first). */
export function comparePartialLines(a: PartialLine, b: PartialLine): number {
  const fileOf = (line: PartialLine): number => ('file_num' in line ? line.file_num : -1);
  const codeOf = (line: PartialLine): string => ('code' in line ? (line.code ?? '') : '');
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    byText(a.source, b.source) ||
    fileOf(a) - fileOf(b) ||
    byText(codeOf(a), codeOf(b))
  );
}

/** A committee's partials for a cycle; [] when it has none. */
export async function readPartials(
  bucket: DataBucket,
  cycle: number,
  committeeId: string,
): Promise<PartialLine[]> {
  const found = await bucket.getStream(categoryPartialsKey(cycle, committeeId));
  if (found === null) {
    return [];
  }
  const lines: PartialLine[] = [];
  for await (const line of readNdjsonGz(found.body, PartialLineSchema)) {
    lines.push(line);
  }
  return lines;
}

/** Rewrites a committee's partials whole, in a stable order; deletes the object when none is left. */
export async function writePartials(
  bucket: DataBucket,
  cycle: number,
  committeeId: string,
  lines: readonly PartialLine[],
): Promise<void> {
  const key = categoryPartialsKey(cycle, committeeId);
  if (lines.length === 0) {
    await bucket.delete([key]);
    return;
  }
  const rows = lines.map((line) => PartialLineSchema.parse(line)).sort(comparePartialLines);
  await bucket.putBytes(key, encodeNdjsonGz(rows), NDJSON_GZ_TYPE);
}

/** The committees with partials for a cycle, sorted. */
export async function listPartialCommittees(bucket: DataBucket, cycle: number): Promise<string[]> {
  const prefix = categoryPartialsCyclePrefix(cycle);
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) {
    const name = info.key.slice(prefix.length);
    const id = name.endsWith('.ndjson.gz') ? name.slice(0, -'.ndjson.gz'.length) : '';
    if (COMMITTEE_ID.test(id)) {
      out.push(id);
    }
  }
  return out.sort(byText);
}

// --- One pass's cells, in memory ---

/** A contributor's number inside one pass: the first 48 bits of its keyed hash. Never written. */
export function contributorNumber(hash: string): number {
  return Number.parseInt(hash.slice(0, 12), 16);
}

/** Distinct contributors up to SMALL_GROUP_MIN; past that only "five or more" is kept. */
class Capped {
  #ids: number[] = [];
  #full = false;

  add(id: number): void {
    if (this.#full || this.#ids.includes(id)) return;
    this.#ids.push(id);
    if (this.#ids.length >= SMALL_GROUP_MIN) {
      this.#full = true;
      this.#ids = [];
    }
  }

  get bound(): number {
    return this.#full ? SMALL_GROUP_MIN : this.#ids.length;
  }
}

type CellAcc = { cents: number; rule: number; model: number; ids: Capped };
type FileAcc = { readonly subject: Capped; readonly codes: Map<string | null, CellAcc> };
type CommitteeAcc = {
  readonly files: Map<number, FileAcc>;
  readonly cycle: Map<string | null, Capped>;
  readonly subject: Capped;
};

/** What a filing says of itself, for its `filing` line. */
export type FilingFacts = {
  readonly amends: number | null;
  readonly coverageFrom: string | null;
  readonly coverageThrough: string | null;
};

/**
 * One pass's classified receipts per committee, filing and category: cents, the rule and model
 * cents and the capped distinct contributors, kept in memory until the pass ends. Contributors are
 * pass-local numbers, dropped with this object.
 */
export class PassCells {
  readonly source: string;
  readonly #committees = new Map<string, CommitteeAcc>();

  constructor(source: string) {
    this.source = SourceSchema.parse(source);
  }

  add(
    committeeId: string,
    fileNum: number,
    code: string | null,
    method: 'rule' | 'model' | null,
    cents: number,
    contributor: number,
  ): void {
    let committee = this.#committees.get(committeeId);
    if (committee === undefined) {
      committee = { files: new Map(), cycle: new Map(), subject: new Capped() };
      this.#committees.set(committeeId, committee);
    }
    let file = committee.files.get(fileNum);
    if (file === undefined) {
      file = { subject: new Capped(), codes: new Map() };
      committee.files.set(fileNum, file);
    }
    let cell = file.codes.get(code);
    if (cell === undefined) {
      cell = { cents: 0, rule: 0, model: 0, ids: new Capped() };
      file.codes.set(code, cell);
    }
    cell.cents += cents;
    if (method === 'rule') cell.rule += cents;
    if (method === 'model') cell.model += cents;
    cell.ids.add(contributor);
    file.subject.add(contributor);
    committee.subject.add(contributor);
    let cycle = committee.cycle.get(code);
    if (cycle === undefined) {
      cycle = new Capped();
      committee.cycle.set(code, cycle);
    }
    cycle.add(contributor);
  }

  /** The committees the pass saw, sorted. */
  committees(): string[] {
    return [...this.#committees.keys()].sort(byText);
  }

  /** Every file number the pass saw, for any committee. */
  fileNumbers(): Set<number> {
    const out = new Set<number>();
    for (const committee of this.#committees.values()) {
      for (const n of committee.files.keys()) out.add(n);
    }
    return out;
  }

  /**
   * A committee's partial lines: a `cell` per filing and category, a `filing` per filing and, for a
   * bulk pass, the cycle-wide `cycle` and `subject` bounds. `facts` gives a filing's own header.
   */
  linesFor(
    committeeId: string,
    facts: ReadonlyMap<number, FilingFacts> = new Map(),
  ): PartialLine[] {
    const committee = this.#committees.get(committeeId);
    if (committee === undefined) return [];
    const source = this.source;
    const lines: PartialLine[] = [];
    for (const [fileNum, file] of committee.files) {
      const fact = facts.get(fileNum);
      lines.push({
        kind: 'filing',
        source,
        file_num: fileNum,
        bound: file.subject.bound,
        amends: fact?.amends ?? null,
        coverage_from: fact?.coverageFrom ?? null,
        coverage_through: fact?.coverageThrough ?? null,
      });
      for (const [code, cell] of file.codes) {
        lines.push({
          kind: 'cell',
          source,
          file_num: fileNum,
          code,
          cents: cell.cents,
          rule_cents: cell.rule,
          model_cents: cell.model,
          bound: cell.ids.bound,
        });
      }
    }
    if (BULK_SOURCE.test(source)) {
      lines.push({ kind: 'subject', source, bound: committee.subject.bound });
      for (const [code, ids] of committee.cycle) {
        lines.push({ kind: 'cycle', source, code, bound: ids.bound });
      }
    }
    return lines.sort(comparePartialLines);
  }

  /** Drops what the pass holds. */
  clear(): void {
    this.#committees.clear();
  }
}

// --- The cursor ---

const PendingFilingSchema = z.strictObject({
  committee_id: z.string().regex(COMMITTEE_ID),
  file_number: z.int().min(1).max(9_999_999_999),
  form: z.string().regex(/^F3[XP]?[NAT]?$/),
  filed_on: IsoDateSchema.nullable(),
  coverage_from: IsoDateSchema.nullable(),
  coverage_through: IsoDateSchema.nullable(),
  /** Fetches that failed for another reason than the day's cap. */
  attempts: z.int().min(0).max(100),
});
export type PendingFiling = z.infer<typeof PendingFilingSchema>;

const IndivEditionSchema = z.strictObject({
  /** The `Last-Modified` header of `indiv<yy>.zip` when it was streamed. */
  last_modified: z.string().min(1).max(100),
  edition: IsoDateSchema,
  streamed_at: IsoInstantSchema,
  /** The file numbers the edition's rows carry, sorted. */
  file_numbers: z.array(FileNumSchema).max(2_000_000),
  /** The `Content-Length` of `indiv<yy>.zip` in bytes when streamed, if known. */
  content_length: z.int().min(0).nullable().optional(),
  /** Deterministic fingerprint of the category scheme, rules and employers used for this pass. */
  rule_version: z.string().min(1).max(64).optional(),
  /** Version of the donor-count rule (five-donor floor) used when streaming partials. */
  donor_count_version: z.int().min(1).optional(),
});
export type IndivEdition = z.infer<typeof IndivEditionSchema>;

export const CategoryCursorSchema = z.strictObject({
  version: z.literal(1),
  rss: z.strictObject({
    /** The highest file number of the `fec-rss` feed read so far. */
    last_file_number: z.int().min(0).max(9_999_999_999).nullable(),
    read_at: IsoInstantSchema.nullable(),
  }),
  /** Filings taken from the feed and not yet read (the byte budget, a cap or a refusal). */
  pending: z.array(PendingFilingSchema).max(100_000),
  /** Per cycle (`"2026"`), the `indiv` edition the partials hold. */
  indiv: z.record(z.string().regex(/^\d{4}$/), IndivEditionSchema),
});
export type CategoryCursor = z.infer<typeof CategoryCursorSchema>;

export function emptyCategoryCursor(): CategoryCursor {
  return { version: 1, rss: { last_file_number: null, read_at: null }, pending: [], indiv: {} };
}

export async function readCategoryCursor(bucket: DataBucket): Promise<CategoryCursor> {
  return (await bucket.getJson(CATEGORY_CURSOR_KEY, CategoryCursorSchema)) ?? emptyCategoryCursor();
}

export async function writeCategoryCursor(
  bucket: DataBucket,
  cursor: CategoryCursor,
): Promise<void> {
  await bucket.putJson(CATEGORY_CURSOR_KEY, cursor, CategoryCursorSchema);
}

/** Every file number an `indiv` edition of the cursor covers. */
export function bulkCoveredFiles(cursor: CategoryCursor): Set<number> {
  const out = new Set<number>();
  for (const edition of Object.values(cursor.indiv)) {
    for (const n of edition.file_numbers) out.add(n);
  }
  return out;
}

// --- Merging ---

/** The cents of a scope by how they were classified (12a `money_scopes.category_split`). */
export type MethodCents = { rule: number; model: number; none: number };

export type CommitteeMerge = {
  readonly cells: CategoryCells;
  readonly methodCents: MethodCents;
  /** Lines whose code is not in the scheme loaded now: counted as not classified. */
  readonly unknownCodeLines: number;
  /** Categories whose live cents summed below zero (refunds read before their receipts): shown as zero. */
  readonly flooredCells: number;
};

/**
 * The filings the committee's own electronic filings supersede: every file an amendment names, and
 * of the filings sharing one coverage period the lower numbers (PIPE-money-raw rule 4).
 */
export function supersededFiles(lines: readonly PartialLine[]): Set<number> {
  const out = new Set<number>();
  const byPeriod = new Map<string, number[]>();
  for (const line of lines) {
    if (line.kind !== 'filing' || !EFILE_SOURCE.test(line.source)) continue;
    if (line.amends !== null) out.add(line.amends);
    if (line.coverage_from !== null && line.coverage_through !== null) {
      const key = `${line.coverage_from}|${line.coverage_through}`;
      const list = byPeriod.get(key) ?? [];
      list.push(line.file_num);
      byPeriod.set(key, list);
    }
  }
  for (const list of byPeriod.values()) {
    const newest = Math.max(...list);
    for (const n of list) if (n !== newest) out.add(n);
  }
  return out;
}

/** The newest bulk edition among the lines' sources; null when no bulk line exists. */
function newestBulk(lines: readonly PartialLine[]): string | null {
  let newest: string | null = null;
  for (const line of lines) {
    if (BULK_SOURCE.test(line.source) && (newest === null || line.source > newest)) {
      newest = line.source;
    }
  }
  return newest;
}

type Acc = { cents: number; rule: number; model: number; bound: number };

/**
 * Merges one committee's partials into `CategoryCells` (PIPE-money-categories step 5). Cents are
 * summed over the live filings: the newest bulk edition's lines for the files it covers, the
 * electronic filing's own lines for every other file, and nothing of a superseded file (`superseded`
 * from the filings log, with what the partials' own filings amend). A cell's bound is the largest
 * bound of any single source; the bulk stream's cycle-wide bounds count only while every file it
 * covered is still live, otherwise the per-filing bounds alone. Pure.
 */
export function mergePartials(
  lines: readonly PartialLine[],
  opts: {
    /** Each scheme code's `sort`; a code outside it counts as not classified. */
    readonly sorts: ReadonlyMap<string, number>;
    /** Files superseded by amendments the caller knows of (the filings log). */
    readonly superseded?: ReadonlySet<number>;
  },
): CommitteeMerge {
  const superseded = supersededFiles(lines);
  for (const n of opts.superseded ?? []) superseded.add(n);
  const bulk = newestBulk(lines);
  const covered = new Set<number>();
  for (const line of lines) {
    if (line.source === bulk && (line.kind === 'cell' || line.kind === 'filing')) {
      covered.add(line.file_num);
    }
  }
  const counts = (line: PartialLine & { file_num: number }): boolean => {
    if (superseded.has(line.file_num) && line.file_num !== 0) return false;
    if (covered.has(line.file_num)) return line.source === bulk;
    return line.source === `efile:${String(line.file_num)}`;
  };
  const byCode = new Map<string | null, Acc>();
  const accOf = (code: string | null): Acc => {
    let acc = byCode.get(code);
    if (acc === undefined) {
      acc = { cents: 0, rule: 0, model: 0, bound: 0 };
      byCode.set(code, acc);
    }
    return acc;
  };
  let subjectBound = 0;
  for (const line of lines) {
    if (line.kind === 'cell' && counts(line)) {
      const acc = accOf(line.code);
      acc.cents += line.cents;
      acc.rule += line.rule_cents;
      acc.model += line.model_cents;
      acc.bound = Math.max(acc.bound, line.bound);
    } else if (line.kind === 'filing' && counts(line)) {
      subjectBound = Math.max(subjectBound, line.bound);
    }
  }
  const bulkWhole =
    bulk !== null && covered.size > 0 && [...covered].every((n) => n === 0 || !superseded.has(n));
  if (bulkWhole) {
    for (const line of lines) {
      if (line.source !== bulk) continue;
      if (line.kind === 'cycle') {
        const acc = accOf(line.code);
        acc.bound = Math.max(acc.bound, line.bound);
      } else if (line.kind === 'subject') {
        subjectBound = Math.max(subjectBound, line.bound);
      }
    }
  }

  const cells: CategoryCell[] = [];
  const notClassified = { cents: 0, bound: 0 };
  const methodCents: MethodCents = { rule: 0, model: 0, none: 0 };
  let unknownCodeLines = 0;
  let flooredCells = 0;
  for (const [code, acc] of byCode) {
    const sort = code === null ? undefined : opts.sorts.get(code);
    if (code !== null && sort === undefined) {
      unknownCodeLines += 1;
    }
    const cents = Math.max(0, acc.cents);
    if (acc.cents < 0) flooredCells += 1;
    if (sort === undefined) {
      notClassified.cents += cents;
      notClassified.bound = Math.max(notClassified.bound, acc.bound);
      methodCents.none += cents;
      continue;
    }
    cells.push({ code: code ?? '', sort, cents, bound: Math.min(acc.bound, SMALL_GROUP_MIN) });
    const rule = Math.min(cents, Math.max(0, acc.rule));
    const model = Math.min(cents - rule, Math.max(0, acc.model));
    methodCents.rule += rule;
    methodCents.model += model;
    methodCents.none += cents - rule - model;
  }
  cells.sort((a, b) => a.sort - b.sort);
  const baseCents = cells.reduce((sum, cell) => sum + cell.cents, notClassified.cents);
  return {
    cells: {
      subjectBound: Math.min(subjectBound, SMALL_GROUP_MIN),
      cells,
      notClassified: {
        cents: notClassified.cents,
        bound: Math.min(notClassified.bound, SMALL_GROUP_MIN),
      },
      baseCents,
    },
    methodCents,
    unknownCodeLines,
    flooredCells,
  };
}

// PIPE-money-categories: the bulk pass, `money-categories --bulk [--if-changed] [--cycle <yyyy>]`
// (D-946, D-945). One stream of the cycle's `indiv<yy>.zip`, never stored, with the classifier's
// hook: every itemised individual receipt of a type the rules file includes is classified inside
// the line function, and per committee, filing and category its cents and capped distinct
// contributors are added up in memory. The per-committee partials and the cursor's edition are
// written at the end. With `--if-changed` one HEAD request decides whether the FEC rebuilt the file
// since the edition the partials hold. Logs and reports carry counts only.
import { createHash } from 'node:crypto';
import { BucketJsonError } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  checkClosedCycleIndivUnchanged,
  indivSource,
  indivUrl,
  streamIndiv,
} from '../../sources/fec/indiv-stream.ts';
import type { IndivLine } from '../../sources/fec/indiv-stream.ts';
import { cycleOfDate, isClosedCycle } from '../period.ts';
import { openClassifier } from './classify.ts';
import type { ClassifierPassReport, OpenClassifierOptions } from './classify.ts';
import { FederalGiftFiguresAccumulator } from './gift-figures.ts';
import type { GiftFigures } from './gift-figures.ts';
import {
  PassCells,
  bulkSource,
  contributorNumber,
  listPartialCommittees,
  readCategoryCursor,
  readPartials,
  writeCategoryCursor,
  writePartials,
} from './partials.ts';
import type { CategoryCursor } from './partials.ts';
import { readBulkGiftFigures } from './reports.ts';

const COMMITTEE_ID = /^C\d{8}$/;

/**
 * Version of the individual donor-count rule (five-donor floor) written into partials.
 * 1: legacy normalised name + 5-digit ZIP; 2: normalised name alone.
 */
export const DONOR_COUNT_RULE_VERSION = 2;

/** Unknown transaction types above this share of the pass's cents, in thousandths, fail it. */
export const UNKNOWN_TYPES_MAX_PER_MILLE = 1;
/** Bumped whenever the bulk categories or indiv-stream reader logic changes so closed cycles re-read. */
export const CATEGORY_READER_VERSION = 1;

/** The pass read rows of types the rules file does not list, above 0.1% of its cents. */
export class UnknownTransactionTypesError extends Error {
  override readonly name = 'UnknownTransactionTypesError';
  readonly reason = 'unknown_transaction_types';
  readonly unknownCents: number;
  readonly totalCents: number;

  constructor(unknownCents: number, totalCents: number) {
    super('unknown_transaction_types: rows of unlisted transaction types exceed 0.1% of cents');
    this.unknownCents = unknownCents;
    this.totalCents = totalCents;
  }
}

/** The HEAD request for `indiv<yy>.zip` did not answer. */
export class IndivHeadError extends Error {
  override readonly name = 'IndivHeadError';
  readonly reason: string;

  constructor(reason: string) {
    super(`the indiv file's headers could not be read: ${reason}`);
    this.reason = reason;
  }
}

export type BulkPassOptions = {
  readonly cycle: number;
  readonly ifChanged: boolean;
  /** Reads and classifies, and writes nothing: no partial, no cursor, no queue. */
  readonly dryRun: boolean;
  readonly files?: CategoryFiles;
  readonly classifier?: OpenClassifierOptions;
  /** Optional mapping from committee ID to campaign-cycle key for in-memory gift figures; null skips the row. */
  readonly campaignKeyOf?: (cmteId: string) => string | null;
  /** Optional superseded filing numbers per grouping key to omit from gift figures. */
  readonly supersededFiles?: ReadonlyMap<string, ReadonlySet<number>>;
  /** Override for CATEGORY_READER_VERSION (for testing reader-version bumps). */
  readonly readerVersion?: number;
};

export type BulkPassCounts = {
  /** Individuals' rows (`ENTITY_TP` IND) the hook received. */
  rows: number;
  memoSkipped: number;
  noCommittee: number;
  excludedRows: number;
  unknownRows: number;
  unknownCents: number;
  keptRows: number;
  keptCents: number;
};

export type BulkPassReport = {
  readonly cycle: number;
  readonly changed: boolean;
  readonly edition: string | null;
  readonly dryRun: boolean;
  readonly counts: BulkPassCounts | null;
  readonly committees: number;
  readonly files: number;
  readonly classifier: ClassifierPassReport | null;
  /** In-memory per-campaign-cycle gift figures from this bulk pass (never persisted to partials). */
  readonly giftFigures?: ReadonlyMap<string, GiftFigures> | null;
};

/** `YYYY-MM-DD` of an HTTP date; null when it is not one. */
export function editionOf(lastModified: string | null): string | null {
  if (lastModified === null) return null;
  const at = new Date(lastModified);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** Deterministic key-sorted JSON serialization for rule-version hashing. */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

/**
 * Deterministic fingerprint of the bulk reader code version and the category scheme, rules and
 * employers that drive the bulk individual classifier. Any change invalidates closed-cycle skip
 * and forces a full re-read.
 */
export function categoryRuleVersion(
  files: CategoryFiles,
  readerVersion: number = CATEGORY_READER_VERSION,
): string {
  return createHash('sha256')
    .update(
      stableJson({
        readerVersion,
        scheme: files.scheme,
        rules: files.rules,
        employers: files.employers,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

/**
 * Checks the `Last-Modified` and `Content-Length` headers of the cycle's `indiv` file. A 404 on a
 * future cycle not yet published by the FEC (`cycle > currentYear`) returns `not_published` instead
 * of throwing.
 */
async function indivHead(
  ctx: RunContext,
  cycle: number,
): Promise<
  | {
      readonly kind: 'ok';
      readonly lastModified: string | null;
      readonly contentLength: number | null;
    }
  | { readonly kind: 'not_published' }
> {
  const source = await indivSource();
  const head = await ctx.fetcher.fetch({
    url: indivUrl(source.url, cycle),
    class: 'dataset',
    method: 'HEAD',
  });
  if (head.kind !== 'ok') {
    const currentYear = Number(ctx.today.slice(0, 4));
    if (head.kind === 'error' && head.status === 404 && cycle > currentYear) {
      return { kind: 'not_published' };
    }
    throw new IndivHeadError(
      head.kind === 'disallowed' || head.kind === 'error' ? head.reason : head.kind,
    );
  }
  return {
    kind: 'ok',
    lastModified: head.lastModified,
    contentLength: head.contentLength ?? null,
  };
}

/** The `Last-Modified` of the cycle's `indiv` file, by one HEAD request through the fetcher. */
export async function indivLastModified(ctx: RunContext, cycle: number): Promise<string | null> {
  const source = await indivSource();
  const head = await ctx.fetcher.fetch({
    url: indivUrl(source.url, cycle),
    class: 'dataset',
    method: 'HEAD',
  });
  if (head.kind !== 'ok') {
    throw new IndivHeadError(
      head.kind === 'disallowed' || head.kind === 'error' ? head.reason : head.kind,
    );
  }
  return head.lastModified;
}

/** Folds the hook's rows: the type table's include and exclude lists, then the classifier. */
class BulkFold {
  readonly counts: BulkPassCounts = {
    rows: 0,
    memoSkipped: 0,
    noCommittee: 0,
    excludedRows: 0,
    unknownRows: 0,
    unknownCents: 0,
    keptRows: 0,
    keptCents: 0,
  };
  readonly #include: ReadonlySet<string>;
  readonly #exclude: ReadonlySet<string>;
  readonly #cells: PassCells;
  readonly #classifier: Awaited<ReturnType<typeof openClassifier>>;
  readonly #gifts: FederalGiftFiguresAccumulator;
  readonly #campaignKeyOf: (cmteId: string) => string | null;

  constructor(
    files: CategoryFiles,
    cells: PassCells,
    classifier: Awaited<ReturnType<typeof openClassifier>>,
    gifts: FederalGiftFiguresAccumulator,
    campaignKeyOf: (cmteId: string) => string | null = (cmteId) => cmteId,
  ) {
    const types = files.rules.indiv_transaction_types;
    this.#include = new Set(types.include.map((type) => type.code));
    this.#exclude = new Set(types.exclude.map((type) => type.code));
    this.#cells = cells;
    this.#classifier = classifier;
    this.#gifts = gifts;
    this.#campaignKeyOf = campaignKeyOf;
  }

  take(line: IndivLine): void {
    const counts = this.counts;
    counts.rows += 1;
    if (line.memo) {
      counts.memoSkipped += 1;
      return;
    }
    if (!COMMITTEE_ID.test(line.cmteId)) {
      // A cell that names no committee in the FEC's form has no recipient to file it under.
      counts.noCommittee += 1;
      return;
    }
    const type = line.transactionType.toUpperCase();
    if (this.#exclude.has(type)) {
      counts.excludedRows += 1;
      return;
    }
    if (!this.#include.has(type)) {
      counts.unknownRows += 1;
      counts.unknownCents += Math.abs(line.amountCents);
      return;
    }
    counts.keptRows += 1;
    counts.keptCents += Math.abs(line.amountCents);
    const contributor = this.#classifier.hash(line.name, line.zip);
    const result = this.#classifier.classify(
      { kind: 'individual', employer: line.employer, occupation: line.occupation },
      contributor,
      line.amountCents,
    );
    this.#cells.add(
      line.cmteId,
      line.fileNum ?? 0,
      result.code,
      result.method,
      line.amountCents,
      contributorNumber(contributor),
    );
    const giftKey = this.#campaignKeyOf(line.cmteId);
    if (giftKey !== null) {
      this.#gifts.add({
        key: giftKey,
        name: line.name,
        zip: line.zip,
        amountCents: line.amountCents,
        date: line.date,
        memo: line.memo,
        transactionType: type,
        fileNum: line.fileNum,
      });
    }
  }

  /** True when the unknown types' cents pass 0.1% of every cent the type table was asked about. */
  tooManyUnknown(): boolean {
    const total = this.counts.keptCents + this.counts.unknownCents;
    return this.counts.unknownCents * 1000 > total * UNKNOWN_TYPES_MAX_PER_MILLE;
  }
}

/**
 * Rewrites each committee's partials for the cycle: the new edition's lines in place of every bulk
 * line, and the electronic filings' lines kept for the files the new edition does not cover.
 */
async function writeBulkPartials(
  ctx: RunContext,
  cycle: number,
  cells: PassCells,
  covered: ReadonlySet<number>,
): Promise<void> {
  const seen = new Set(cells.committees());
  const existing = await listPartialCommittees(ctx.bucket, cycle);
  for (const committeeId of [...new Set([...seen, ...existing])].sort()) {
    const kept = existing.includes(committeeId)
      ? (await readPartials(ctx.bucket, cycle, committeeId)).filter(
          (line) =>
            line.source.startsWith('efile:') && !('file_num' in line && covered.has(line.file_num)),
        )
      : [];
    await writePartials(ctx.bucket, cycle, committeeId, [...kept, ...cells.linesFor(committeeId)]);
  }
}

async function hasBulkGiftFigures(bucket: DataBucket, cycle: number): Promise<boolean> {
  try {
    return (await readBulkGiftFigures(bucket, cycle)) !== null;
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return false;
    }
    throw error;
  }
}

/**
 * The bulk pass for one cycle (PIPE-money-categories step 2). With `ifChanged`, returns
 * `changed: false` without streaming when the file's `Last-Modified` equals the cursor's, the
 * partials carry the current donor-count rule version, and (for closed cycles) the stored
 * gift-figures file exists. A pass whose unknown transaction types pass 0.1% of cents throws
 * UnknownTransactionTypesError and writes nothing.
 */
export async function runBulkPass(ctx: RunContext, opts: BulkPassOptions): Promise<BulkPassReport> {
  const { cycle } = opts;
  const cursor: CategoryCursor = await readCategoryCursor(ctx.bucket);
  const held = cursor.indiv[String(cycle)];
  const head = await indivHead(ctx, cycle);
  if (head.kind === 'not_published') {
    ctx.log.info('categories.bulk_not_published', { cycle, edition: held?.edition ?? null });
    return {
      cycle,
      changed: false,
      edition: held?.edition ?? null,
      dryRun: opts.dryRun,
      counts: null,
      committees: 0,
      files: 0,
      classifier: null,
    };
  }
  const lastModified = head.lastModified;
  const files = opts.files ?? (await loadCategoryFiles());
  const ruleVersion = categoryRuleVersion(files, opts.readerVersion ?? CATEGORY_READER_VERSION);
  const currentCycle = cycleOfDate(ctx.today);
  const closed = isClosedCycle(cycle, currentCycle);
  if (opts.ifChanged && held !== undefined) {
    const ruleMatches = held.rule_version === ruleVersion;
    const hasCurrentDonorCount = held.donor_count_version === DONOR_COUNT_RULE_VERSION;
    const hasGiftFigures = !closed || (await hasBulkGiftFigures(ctx.bucket, cycle));
    if (lastModified === held.last_modified) {
      if (ruleMatches && hasCurrentDonorCount && hasGiftFigures) {
        ctx.log.info('categories.bulk_unchanged', { cycle, edition: held.edition });
        return {
          cycle,
          changed: false,
          edition: held.edition,
          dryRun: opts.dryRun,
          counts: null,
          committees: 0,
          files: 0,
          classifier: null,
        };
      }
      ctx.log.info('categories.bulk_reread_required', {
        cycle,
        edition: held.edition,
        closed,
        ruleMatches,
        hasCurrentDonorCount,
        hasGiftFigures,
      });
    } else if (closed && hasCurrentDonorCount && hasGiftFigures) {
      const hasPartials = (await listPartialCommittees(ctx.bucket, cycle)).length > 0;
      const check = await checkClosedCycleIndivUnchanged(ctx, {
        cycle,
        currentCycle,
        hasPriorOutput: hasPartials,
        storedContentLength: held.content_length ?? null,
        storedRuleVersion: held.rule_version ?? null,
        currentRuleVersion: ruleVersion,
        indivHead: { lastModified, contentLength: head.contentLength },
      });
      if (check.unchanged) {
        ctx.log.info('categories.bulk_unchanged', {
          cycle,
          edition: held.edition,
          reason: check.reason,
        });
        return {
          cycle,
          changed: false,
          edition: held.edition,
          dryRun: opts.dryRun,
          counts: null,
          committees: 0,
          files: 0,
          classifier: null,
        };
      }
    }
  }
  const edition = editionOf(lastModified) ?? ctx.today;
  const classifier = await openClassifier(
    ctx,
    { id: `bulk-${String(cycle)}-${edition}` },
    { ...opts.classifier, files },
  );
  const cells = new PassCells(bulkSource(edition));
  const gifts = new FederalGiftFiguresAccumulator(
    opts.supersededFiles === undefined ? {} : { supersededFiles: opts.supersededFiles },
  );
  const fold = new BulkFold(files, cells, classifier, gifts, opts.campaignKeyOf);
  const streamed = await streamIndiv(ctx, cycle, {
    superPacIds: new Set(),
    listedOrRuleMIds: new Set(),
    onIndividual: (line) => {
      fold.take(line);
    },
  });
  if (fold.tooManyUnknown()) {
    cells.clear();
    gifts.clear();
    ctx.log.warn('categories.bulk_failed', {
      cycle,
      reason: 'unknown_transaction_types',
      unknownRows: fold.counts.unknownRows,
      unknownCents: fold.counts.unknownCents,
      keptCents: fold.counts.keptCents,
    });
    throw new UnknownTransactionTypesError(
      fold.counts.unknownCents,
      fold.counts.keptCents + fold.counts.unknownCents,
    );
  }
  const giftFigures = gifts.finish();
  const covered = cells.fileNumbers();
  const committees = cells.committees().length;
  let report: ClassifierPassReport | null = null;
  if (!opts.dryRun) {
    report = await classifier.finish();
    await writeBulkPartials(ctx, cycle, cells, covered);
    await writeCategoryCursor(ctx.bucket, {
      ...cursor,
      indiv: {
        ...cursor.indiv,
        [String(cycle)]: {
          last_modified: lastModified ?? edition,
          edition,
          streamed_at: ctx.now.toISOString(),
          file_numbers: [...covered].sort((a, b) => a - b),
          content_length: head.contentLength ?? streamed.contentLength ?? null,
          rule_version: ruleVersion,
          donor_count_version: DONOR_COUNT_RULE_VERSION,
        },
      },
    });
  }
  cells.clear();
  ctx.log.info('categories.bulk_done', {
    cycle,
    edition,
    dryRun: opts.dryRun,
    ...fold.counts,
    committees,
    files: covered.size,
  });
  return {
    cycle,
    changed: true,
    edition,
    dryRun: opts.dryRun,
    counts: { ...fold.counts },
    committees,
    files: covered.size,
    classifier: report,
    giftFigures,
  };
}

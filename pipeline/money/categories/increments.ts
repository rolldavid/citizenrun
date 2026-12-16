// PIPE-money-categories: the daily increments, `money-categories --increments` (D-945, D-946). One
// read of the `fec-rss` feed; the new Schedule A filings (Forms 3, 3P and 3X, with their amendments)
// of the recipients the money build covers are fetched as posted files into `raw/fec-filings/`,
// scanned line by line with the classifier's hook, written as one partial line set per filing and
// deleted. Each filing is its own pass with its own salt, so its bounds are its own. A filing the
// newest bulk edition covers is skipped; an amendment replaces the partials of the filing it
// amends. A byte budget per run leaves the rest for the next, in the cursor. Logs carry committee
// ids, file numbers and counts only.
import { BDonorEntitySchema, BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readFilingsFeed } from '../../sources/fec/rss.ts';
import type { FeedFiling } from '../../sources/fec/rss.ts';
import { chunksOf, scanReceiptLines } from '../../sources/fec-raw/lines.ts';
import type { ClassifierReceipt, ReceiptScanHeader } from '../../sources/fec-raw/lines.ts';
import { loadFecMapping } from '../../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../../sources/fec-raw/mapping.ts';
import { coveredCampaignsOf } from '../conduits.ts';
import { completeStageRows } from '../links.ts';
import { cycleOfDate } from '../period.ts';
import { deletePostedFiling, fetchPostedFiling } from '../posted.ts';
import type { PostedFilingRequest } from '../posted.ts';
import { openClassifier } from './classify.ts';
import type { OpenClassifierOptions } from './classify.ts';
import {
  PassCells,
  bulkCoveredFiles,
  contributorNumber,
  efileSource,
  readCategoryCursor,
  readPartials,
  writeCategoryCursor,
  writePartials,
} from './partials.ts';
import type { CategoryCursor, PartialLine, PendingFiling } from './partials.ts';

/** The bytes of posted filings one run reads; the rest wait in the cursor for the next run. */
export const CATEGORY_INCREMENT_MAX_BYTES = 4_000_000_000;

/** A filing whose fetch failed this many times (a refusal or an error, never the day's cap) is dropped. */
export const MAX_FETCH_ATTEMPTS = 3;

/** The forms that carry Schedule A receipts of a campaign or a PAC: F3, F3P and F3X, with N, A or T. */
export const SCHEDULE_A_FORM = /^F3[XP]?[NAT]?$/;

export type IncrementsOptions = {
  /** Lists what would be read and writes nothing: no fetch of a filing, no partial, no cursor. */
  readonly dryRun: boolean;
  readonly maxBytes?: number;
  /** The recipient committees; read from the links and the committee pages when absent. */
  readonly recipients?: ReadonlySet<string>;
  readonly mapping?: FecMapping;
  readonly files?: CategoryFiles;
  readonly classifier?: OpenClassifierOptions;
};

export type IncrementsReport = {
  readonly dryRun: boolean;
  readonly feedItems: number;
  readonly taken: number;
  readonly planned: number;
  readonly read: number;
  readonly skippedBulk: number;
  readonly deferred: number;
  readonly droppedAttempts: number;
  readonly failed: number;
  readonly bytes: number;
  readonly individualRows: number;
  readonly memoRows: number;
  readonly nonIndividualRows: number;
  readonly organisationRows: number;
  readonly pending: number;
  readonly recipientsMissing: boolean;
};

/**
 * The recipients the money build covers: the campaign committees (designation P or A) of the
 * loaded cycles' links, and every federal committee with a page (`donor_entities`). Null when
 * neither output exists.
 */
export async function coveredRecipients(ctx: RunContext): Promise<Set<string> | null> {
  const links = await completeStageRows(ctx, 's07-money-links', 'links', BFinanceFilerLinkSchema);
  const entities = await completeStageRows(
    ctx,
    's07-funding',
    'donor_entities',
    BDonorEntitySchema,
  );
  if (links === null && entities === null) return null;
  const out = new Set<string>();
  for (const set of coveredCampaignsOf(links).values()) {
    for (const id of set) out.add(id);
  }
  for (const entity of entities ?? []) {
    if (entity.fec_committee_id !== null) out.add(entity.fec_committee_id);
  }
  return out;
}

function pendingOf(filing: FeedFiling): PendingFiling {
  return {
    committee_id: filing.committeeId,
    file_number: filing.fileNumber,
    form: filing.formType.toUpperCase(),
    filed_on: filing.filedOn,
    coverage_from: filing.coverageFrom,
    coverage_through: filing.coverageThrough,
    attempts: 0,
  };
}

/** The cursor's pending filings and the feed's new ones, one per file number, oldest first. */
function workList(cursor: CategoryCursor, taken: readonly PendingFiling[]): PendingFiling[] {
  const byNumber = new Map<number, PendingFiling>();
  for (const item of [...cursor.pending, ...taken]) {
    if (!byNumber.has(item.file_number)) byNumber.set(item.file_number, item);
  }
  return [...byNumber.values()].sort((a, b) => a.file_number - b.file_number);
}

/** A filing's cycle: its coverage end, else the feed's coverage end, else the day it was filed. */
function cycleOfFiling(header: ReceiptScanHeader, item: PendingFiling, today: string): number {
  return cycleOfDate(header.coverageThrough ?? item.coverage_through ?? item.filed_on ?? today);
}

type FilingCounts = {
  individual: number;
  memo: number;
  nonIndividual: number;
  organisation: number;
};

/**
 * Writes one filing's lines into its committee's partials: the lines of the same filing, of the
 * filing it amends and of any earlier electronic filing for the same coverage period are replaced.
 */
async function replaceFilingPartials(
  ctx: RunContext,
  cycle: number,
  committeeId: string,
  fileNumber: number,
  header: ReceiptScanHeader,
  lines: readonly PartialLine[],
): Promise<void> {
  const existing = await readPartials(ctx.bucket, cycle, committeeId);
  const replaced = new Set<number>([fileNumber]);
  if (header.amendsFileNumber !== null) replaced.add(header.amendsFileNumber);
  if (header.coverageFrom !== null && header.coverageThrough !== null) {
    for (const line of existing) {
      if (
        line.kind === 'filing' &&
        line.source.startsWith('efile:') &&
        line.file_num < fileNumber &&
        line.coverage_from === header.coverageFrom &&
        line.coverage_through === header.coverageThrough
      ) {
        replaced.add(line.file_num);
      }
    }
  }
  const kept = existing.filter(
    (line) =>
      !(line.source.startsWith('efile:') && 'file_num' in line && replaced.has(line.file_num)),
  );
  await writePartials(ctx.bucket, cycle, committeeId, [...kept, ...lines]);
}

/**
 * Reads one posted filing with the hook, as its own pass, and writes its partials. Returns null
 * when the scan failed; nothing is written then.
 */
async function readOneFiling(
  ctx: RunContext,
  item: PendingFiling,
  bytes: Uint8Array,
  mapping: FecMapping,
  files: CategoryFiles,
  classifierOptions: OpenClassifierOptions | undefined,
): Promise<FilingCounts | { failed: string }> {
  const fileNumber = item.file_number;
  const classifier = await openClassifier(
    ctx,
    { id: `efile-${String(fileNumber)}` },
    { ...classifierOptions, files },
  );
  const cells = new PassCells(efileSource(fileNumber));
  const counts: FilingCounts = { individual: 0, memo: 0, nonIndividual: 0, organisation: 0 };
  const scan = await scanReceiptLines(chunksOf(bytes), mapping, (receipt: ClassifierReceipt) => {
    if (receipt.kind === 'organisation') {
      // Organisations are categorised by filed code or review only (R3), never here.
      counts.organisation += 1;
      return;
    }
    if (receipt.memo) {
      counts.memo += 1;
      return;
    }
    if (receipt.entityType !== 'IND') {
      counts.nonIndividual += 1;
      return;
    }
    counts.individual += 1;
    const contributor = classifier.hash(receipt.name, receipt.zip);
    const result = classifier.classify(
      { kind: 'individual', employer: receipt.employer, occupation: receipt.occupation },
      contributor,
      receipt.amountCents,
    );
    cells.add(
      item.committee_id,
      fileNumber,
      result.code,
      result.method,
      receipt.amountCents,
      contributorNumber(contributor),
    );
  });
  if (scan.kind === 'error') {
    cells.clear();
    return { failed: scan.reason };
  }
  await classifier.finish();
  const header = scan.header;
  const cycle = cycleOfFiling(header, item, ctx.today);
  const lines = cells.linesFor(
    item.committee_id,
    new Map([
      [
        fileNumber,
        {
          amends: header.amendsFileNumber,
          coverageFrom: header.coverageFrom,
          coverageThrough: header.coverageThrough,
        },
      ],
    ]),
  );
  cells.clear();
  await replaceFilingPartials(ctx, cycle, item.committee_id, fileNumber, header, lines);
  return counts;
}

/**
 * The daily increments (PIPE-money-categories step 4). The feed is read once; the cursor records
 * the highest file number seen and every filing taken but not yet read.
 */
export async function runIncrements(
  ctx: RunContext,
  opts: IncrementsOptions,
): Promise<IncrementsReport> {
  const maxBytes = opts.maxBytes ?? CATEGORY_INCREMENT_MAX_BYTES;
  const cursor = await readCategoryCursor(ctx.bucket);
  const feed = await readFilingsFeed(ctx);
  const recipients = opts.recipients ?? (await coveredRecipients(ctx));
  const after = cursor.rss.last_file_number ?? 0;
  let highest = after;
  const taken: PendingFiling[] = [];
  for (const filing of feed.filings) {
    highest = Math.max(highest, filing.fileNumber);
    if (
      filing.fileNumber > after &&
      SCHEDULE_A_FORM.test(filing.formType.toUpperCase()) &&
      recipients?.has(filing.committeeId) === true
    ) {
      taken.push(pendingOf(filing));
    }
  }
  const work = workList(cursor, taken);
  const covered = bulkCoveredFiles(cursor);
  const files = opts.files ?? (opts.dryRun ? null : await loadCategoryFiles());
  const mapping = opts.mapping ?? (opts.dryRun ? null : loadFecMapping(repoRoot()));

  const tally = {
    planned: 0,
    read: 0,
    skippedBulk: 0,
    deferred: 0,
    droppedAttempts: 0,
    failed: 0,
    bytes: 0,
    individualRows: 0,
    memoRows: 0,
    nonIndividualRows: 0,
    organisationRows: 0,
  };
  const keep: PendingFiling[] = [];
  const save = async (rest: readonly PendingFiling[]): Promise<void> => {
    await writeCategoryCursor(ctx.bucket, {
      ...cursor,
      rss: { last_file_number: highest, read_at: ctx.now.toISOString() },
      pending: [...keep, ...rest],
    });
  };

  for (let i = 0; i < work.length; i += 1) {
    const item = work[i];
    if (item === undefined) continue;
    if (covered.has(item.file_number)) {
      tally.skippedBulk += 1;
      continue;
    }
    if (opts.dryRun || files === null || mapping === null) {
      tally.planned += 1;
      keep.push(item);
      continue;
    }
    if (tally.bytes >= maxBytes) {
      tally.deferred += 1;
      keep.push(item);
      continue;
    }
    const req: PostedFilingRequest = {
      committeeId: item.committee_id,
      fileNumber: item.file_number,
      filedOn: item.filed_on,
    };
    const fetched = await fetchPostedFiling(ctx, req);
    if (fetched.kind !== 'ok') {
      const attempts = fetched.kind === 'deferred' ? item.attempts : item.attempts + 1;
      if (attempts >= MAX_FETCH_ATTEMPTS) {
        tally.droppedAttempts += 1;
        ctx.log.warn('categories.increment_dropped', {
          committeeId: item.committee_id,
          fileNumber: item.file_number,
          outcome: fetched.kind,
        });
      } else {
        tally.deferred += 1;
        keep.push({ ...item, attempts });
      }
      continue;
    }
    tally.bytes += fetched.bytes.byteLength;
    const counts = await readOneFiling(ctx, item, fetched.bytes, mapping, files, opts.classifier);
    // The raw file names donors: it is deleted once its partials are written, or when it failed.
    await deletePostedFiling(ctx, req);
    if ('failed' in counts) {
      tally.failed += 1;
      ctx.log.warn('categories.increment_failed', {
        committeeId: item.committee_id,
        fileNumber: item.file_number,
        reason: counts.failed,
      });
    } else {
      tally.read += 1;
      tally.individualRows += counts.individual;
      tally.memoRows += counts.memo;
      tally.nonIndividualRows += counts.nonIndividual;
      tally.organisationRows += counts.organisation;
    }
    await save(work.slice(i + 1));
  }
  if (!opts.dryRun) {
    await save([]);
  }
  const report: IncrementsReport = {
    dryRun: opts.dryRun,
    feedItems: feed.filings.length,
    taken: taken.length,
    ...tally,
    pending: keep.length,
    recipientsMissing: recipients === null,
  };
  ctx.log.info('categories.increments_done', { ...report });
  return report;
}

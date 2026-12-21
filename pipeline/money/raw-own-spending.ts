// `money-raw --own-spending` (D-945: daily for new electronic filings; D-942 O-O): the SB17 lines
// of each new Form 3 report of a covered `P` or `A` campaign committee that the newest operating
// expenditures parse does not hold yet, read from the posted `.fec` file with PIPE-fec-reader's
// rules and written as text-free groups per filing and purpose to
// `stage-out/s07-money-raw/US/own_spending_<cycle>`. Every other file of the raw output is carried
// over unchanged, and each raw file is deleted once the output is written (INV-86). Logs carry ids
// and counts only.
import { SPENDING_BASES, SPENDING_PURPOSES } from '@citizenrun/shared/funding';
import type { SpendingBasis, SpendingPurpose } from '@citizenrun/shared/funding';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { CycleSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { loadSpendingPurposes } from '../lib/data-files-spending.ts';
import type { SpendingPurposeMap } from '../lib/data-files-spending.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOutput, StageResult } from '../lib/runner.ts';
import { RssUnavailableError, mergeFilingsLog, readFilingsFeed } from '../sources/fec/rss.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { scanOperatingExpenditures } from '../sources/fec-raw/sb17.ts';
import { OppexpFilingRowSchema } from '../sources/fec/oppexp.ts';
import type { OppexpFilingRow } from '../sources/fec/oppexp.ts';
import { BULK_STAGE, LINKS_STAGE, loadFilingsLog, stageFile } from './build-inputs.ts';
import { loadFilingHeaders } from './coverage.ts';
import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { federalCycles } from './links.ts';
import { PayeeTally, individualKey, payeeOf } from './payees.ts';
import type { PayeeRef } from './payees.ts';
import { cycleOfDate } from './period.ts';
import { deletePostedFilings, fetchPostedFiling } from './posted.ts';
import { purposeOf } from './spending-purposes.ts';
import { FilingLogEntrySchema } from './types.ts';
import type { FilingLogEntry } from './types.ts';

export const RAW_OWN_SPENDING_STAGE = 's07-money-raw' as const;
const SCOPE = 'US';

/** The raw output's own-spending file of a cycle. */
export function ownSpendingRawFile(cycle: number): string {
  return `own_spending_${String(cycle)}`;
}

const OWN_SPENDING_FILE = /^own_spending_\d{4}$/;
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const FileNumber = z.int().min(1).max(99_999_999);

const RawOrganisationSchema = z.strictObject({
  name: z.string().min(1).max(200),
  entity: z.string().regex(/^[A-Z]{3}$/),
  amountCents: Cents,
  count: z.int().min(1),
  latestDate: IsoDateSchema.nullable(),
});

const RawGroupSchema = z.strictObject({
  purpose: z.enum(SPENDING_PURPOSES),
  basis: z.enum(SPENDING_BASES),
  amountCents: Cents,
  count: z.int().min(1),
  through: IsoDateSchema.nullable(),
  organisations: z.array(RawOrganisationSchema).max(5000),
  individualCents: Cents,
  individualRows: z.int().min(0),
  /** Distinct individuals paid in the group in this filing, held up to five; no key is kept. */
  individualsSeen: z.int().min(0).max(5),
});

/** One Form 3 report's operating expenditures, by purpose and basis: no payee text but an organisation's name. */
export const OwnSpendingRawFilingSchema = z.strictObject({
  committeeId: FecCommitteeIdSchema,
  cycle: CycleSchema,
  fileNumber: FileNumber,
  form: z.string().regex(/^F3[NAT]$/),
  amends: FileNumber.nullable(),
  coverageFrom: IsoDateSchema.nullable(),
  coverageThrough: IsoDateSchema.nullable(),
  readAt: IsoInstantSchema,
  /**
   * Line 17 of the filing's own summary against its rows; `summaryCents` joins its filer's second
   * source (D-1060 item 3), and is null, with the difference, when the filing leaves it blank.
   */
  selfTest: z.strictObject({
    summaryCents: Cents.nullable(),
    rowsCents: Cents,
    differenceCents: Cents.nullable(),
  }),
  groups: z.array(RawGroupSchema).max(100),
});
export type OwnSpendingRawFiling = z.infer<typeof OwnSpendingRawFilingSchema>;

type GroupAcc = {
  purpose: SpendingPurpose;
  basis: SpendingBasis;
  amountCents: number;
  count: number;
  through: string | null;
  tally: PayeeTally;
};

/**
 * One posted Form 3 filing's SB17 lines as groups by purpose and basis: memo lines dropped; each
 * line's purpose text read by `purposeOf` and its payee by `payeeOf` (a line with a payee's first,
 * middle or last name filed is an individual whatever its entity code); nothing else of the line
 * kept. A reader fault returns its reason.
 */
export function readOwnSpendingFiling(
  bytes: Uint8Array,
  mapping: FecMapping,
  map: SpendingPurposeMap,
  req: { committeeId: string; fileNumber: number; cycle: number | null },
  readAt: string,
): OwnSpendingRawFiling | { error: string } {
  const groups = new Map<string, GroupAcc>();
  const scanned = scanOperatingExpenditures(bytes, mapping, (line) => {
    if (line.memo) {
      return;
    }
    const decided = purposeOf(line.category, line.purposeText, map);
    const payee: PayeeRef =
      line.personName !== null
        ? { kind: 'individual', key: individualKey(line.personName, line.zip) }
        : payeeOf(line.entityType, line.organisationName, line.zip);
    const key = `${decided.purpose}|${decided.basis}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        purpose: decided.purpose,
        basis: decided.basis,
        amountCents: 0,
        count: 0,
        through: null,
        tally: new PayeeTally(),
      };
      groups.set(key, group);
    }
    group.amountCents += line.amountCents;
    group.count += 1;
    if (line.date !== null && (group.through === null || line.date > group.through)) {
      group.through = line.date;
    }
    group.tally.add({
      payee,
      amountCents: line.amountCents,
      date: line.date,
      fileNumber: req.fileNumber,
    });
  });
  if (scanned.kind === 'error') {
    return { error: scanned.reason };
  }
  const cycleDate = scanned.header.coverageThrough ?? scanned.header.coverageFrom;
  const cycle = req.cycle ?? (cycleDate === null ? null : cycleOfDate(cycleDate));
  if (cycle === null) {
    return { error: 'no_cycle' };
  }
  const ordered = [...groups.values()].sort((a, b) =>
    a.purpose === b.purpose ? (a.basis < b.basis ? -1 : 1) : a.purpose < b.purpose ? -1 : 1,
  );
  return OwnSpendingRawFilingSchema.parse({
    committeeId: req.committeeId,
    cycle,
    fileNumber: req.fileNumber,
    form: scanned.header.formType,
    amends: scanned.header.amendsFileNumber,
    coverageFrom: scanned.header.coverageFrom,
    coverageThrough: scanned.header.coverageThrough,
    readAt,
    selfTest: scanned.selfTest,
    groups: ordered.map((group) => ({
      purpose: group.purpose,
      basis: group.basis,
      amountCents: group.amountCents,
      count: group.count,
      through: group.through,
      organisations: [...group.tally.organisations.values()]
        .map((organisation) => ({
          name: organisation.name,
          entity: organisation.entity,
          amountCents: organisation.amountCents,
          count: organisation.count,
          latestDate: organisation.latestDate,
        }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
      individualCents: group.tally.individualCents,
      individualRows: group.tally.individualRows,
      individualsSeen: group.tally.distinctIndividuals(),
    })),
  });
}

/** A Form 3 report of a House or Senate campaign committee, as the filings log names it. */
const FORM3 = /^F3[NAT]?$/i;

/** A report the operating expenditures file holds, with its coverage and the report it amends where known. */
export type BulkReport = {
  readonly committeeId: string;
  readonly fileNumber: number;
  readonly coverageFrom: string | null;
  readonly coverageThrough: string | null;
  readonly amends: number | null;
};

/** A Form 3 report as it is matched against the bulk file: its committee, number and coverage. */
type ReportRef = Pick<
  BulkReport,
  'committeeId' | 'fileNumber' | 'coverageFrom' | 'coverageThrough'
>;

/**
 * True when the bulk file replaces a report it does not hold (D-1060 item 3): it holds one that
 * names the report as amended, or a higher file number of the same committee for the same coverage
 * period. The bulk file drops an original once it holds its amendment, so the original read from
 * its posted file would be counted beside the amendment.
 */
export function replacedInBulk(report: ReportRef, bulk: readonly BulkReport[]): boolean {
  return bulk.some(
    (held) =>
      held.committeeId === report.committeeId &&
      held.fileNumber !== report.fileNumber &&
      (held.amends === report.fileNumber ||
        (held.fileNumber > report.fileNumber &&
          report.coverageThrough !== null &&
          held.coverageThrough === report.coverageThrough &&
          held.coverageFrom === report.coverageFrom)),
  );
}

/**
 * The logged Form 3 reports to read: covered committees, loaded cycles, neither in the bulk file
 * nor replaced there by a later report of the same period.
 */
export function wantedReports(
  log: readonly FilingLogEntry[],
  committees: ReadonlyMap<string, ReadonlySet<number>>,
  bulk: readonly BulkReport[],
): { entry: FilingLogEntry; cycle: number }[] {
  const inBulk = new Set(bulk.map((held) => held.fileNumber));
  const out: { entry: FilingLogEntry; cycle: number }[] = [];
  for (const entry of log) {
    if (!FORM3.test(entry.form) || inBulk.has(entry.fileNumber) || replacedInBulk(entry, bulk)) {
      continue;
    }
    const cycles = committees.get(entry.committeeId);
    const date = entry.coverageThrough ?? entry.filedOn;
    if (cycles === undefined || date === null) continue;
    const cycle = cycleOfDate(date);
    if (cycles.has(cycle)) out.push({ entry, cycle });
  }
  return out.sort((a, b) => a.entry.fileNumber - b.entry.fileNumber);
}

// ---------------------------------------------------------------------------------------------
// The stage output

const LooseRowSchema = z.record(z.string(), z.unknown());

/** Copies a file of the previous raw output, row for row, into this run's output. */
async function copyPrevious(
  ctx: RunContext,
  out: StageOutput,
  name: string,
): Promise<{ name: string; rows: number; sha256: string }> {
  return out.writeRows(
    name,
    readStageRows(ctx.bucket, RAW_OWN_SPENDING_STAGE, SCOPE, name, LooseRowSchema),
  );
}

/**
 * The weekly and backfill raw runs keep the previous output's own-spending files, which only
 * `money-raw --own-spending` rewrites.
 */
export async function carryOwnSpendingFiles(
  ctx: RunContext,
  out: StageOutput,
): Promise<{ name: string; rows: number; sha256: string }[]> {
  const meta = await readStageMeta(ctx.bucket, RAW_OWN_SPENDING_STAGE, SCOPE);
  const written: { name: string; rows: number; sha256: string }[] = [];
  for (const file of meta?.files ?? []) {
    if (OWN_SPENDING_FILE.test(file.name)) {
      written.push(await copyPrevious(ctx, out, file.name));
    }
  }
  return written;
}

/** Appends the feed's new filings to the filings log; false when the feed could not be read. */
async function refreshFilingsLog(ctx: RunContext): Promise<{ read: boolean; appended: number }> {
  let feed;
  try {
    feed = await readFilingsFeed(ctx);
  } catch (error) {
    if (!(error instanceof RssUnavailableError)) throw error;
    ctx.log.warn('money.own_spending_rss_unavailable', { reason: error.reason });
    return { read: false, appended: 0 };
  }
  const key = bucketKeys.fundingStateKey('filings.ndjson.gz');
  const existing: FilingLogEntry[] = [];
  const found = await ctx.bucket.getStream(key);
  if (found !== null) {
    for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) {
      existing.push(entry);
    }
  }
  const merged = mergeFilingsLog(existing, feed.filings, ctx.now.toISOString());
  if (merged.appended > 0 && !ctx.bucket.dryRun) {
    await ctx.bucket.putBytes(key, encodeNdjsonGz(merged.entries), 'application/gzip');
  }
  return { read: true, appended: merged.appended };
}

/**
 * The bulk file's reports of the covered committees with their coverage from the filings log, and,
 * for each report that could replace a logged Form 3 of its committee (a higher file number), its
 * coverage and the report it amends from the filing header cache where cached.
 */
async function bulkReports(
  ctx: RunContext,
  held: readonly OppexpFilingRow[],
  log: readonly FilingLogEntry[],
): Promise<BulkReport[]> {
  const logged = new Map<number, FilingLogEntry>();
  const lowest = new Map<string, number>();
  const inBulk = new Set(held.map((row) => row.fileNumber));
  for (const entry of log) {
    if (!logged.has(entry.fileNumber)) logged.set(entry.fileNumber, entry);
    if (FORM3.test(entry.form) && !inBulk.has(entry.fileNumber)) {
      const low = lowest.get(entry.committeeId);
      if (low === undefined || entry.fileNumber < low) {
        lowest.set(entry.committeeId, entry.fileNumber);
      }
    }
  }
  const headers = await loadFilingHeaders(
    ctx,
    held
      .filter((row) => row.fileNumber > (lowest.get(row.committeeId) ?? Number.MAX_SAFE_INTEGER))
      .map((row) => row.fileNumber),
  );
  return held.map((row) => {
    const entry = logged.get(row.fileNumber);
    const header = headers.get(row.fileNumber);
    return {
      committeeId: row.committeeId,
      fileNumber: row.fileNumber,
      coverageFrom: entry?.coverageFrom ?? header?.coverageFrom ?? null,
      coverageThrough: entry?.coverageThrough ?? header?.coverageThrough ?? null,
      amends: header?.amends ?? null,
    };
  });
}

type Counts = {
  wanted: number;
  kept: number;
  read: number;
  fetched: number;
  stored: number;
  unfetched: number;
  faults: number;
  replaced: number;
  stopped: boolean;
};

/**
 * `money-raw --own-spending`: refreshes the filings log from the feed, reads each wanted Form 3
 * report not read before (a report already in the previous output is kept, one now in the bulk
 * file is dropped), writes the raw output with every other file carried over, then deletes the raw
 * files it read.
 */
export async function runOwnSpendingRaw(ctx: RunContext): Promise<StageResult> {
  const mapping = loadFecMapping(repoRoot());
  const map = loadSpendingPurposes(dataDir());
  const cycles = federalCycles(loadFundingFiles(repoRoot())).sort((a, b) => a - b);
  const toDelete: { committeeId: string; fileNumber: number }[] = [];
  const box: { result: StageResult | null; failure: unknown } = { result: null, failure: null };

  const module: StageModule = {
    id: RAW_OWN_SPENDING_STAGE,
    milestone: 14,
    blockingChecks: ['input'],
    states: () => Promise.resolve([SCOPE]),
    async run(_ctx, _state, stageOpts) {
      try {
        box.result = await ownSpendingRaw(ctx, { mapping, map, cycles, toDelete }, stageOpts.out);
        return box.result;
      } catch (error) {
        box.failure = error;
        throw error;
      }
    },
  };
  const outcome = await runStage(module, ctx, [SCOPE], { dryRun: ctx.bucket.dryRun });
  if (box.failure !== null) {
    throw box.failure instanceof Error ? box.failure : new Error('money-raw --own-spending failed');
  }
  if (outcome.exitCode === 0 && !ctx.bucket.dryRun) {
    await deletePostedFilings(ctx, toDelete);
  }
  if (box.result === null) {
    throw new Error('money-raw --own-spending returned no result');
  }
  return box.result;
}

async function ownSpendingRaw(
  ctx: RunContext,
  inputs: {
    mapping: FecMapping;
    map: SpendingPurposeMap;
    cycles: readonly number[];
    toDelete: { committeeId: string; fileNumber: number }[];
  },
  out: StageOutput,
): Promise<StageResult> {
  const rss = await refreshFilingsLog(ctx);
  const links = await stageFile(ctx, LINKS_STAGE, 'links', BFinanceFilerLinkSchema);
  if (links === null) {
    return {
      files: [],
      checks: [
        { name: `input:${LINKS_STAGE}`, passed: false, detail: 'links has no complete output' },
      ],
      datasets: {},
    };
  }
  const loaded = new Set(inputs.cycles);
  const committees = new Map<string, Set<number>>();
  for (const link of links) {
    if (
      link.scope === 'federal' &&
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      link.link_kind === 'campaign' &&
      (link.fec_designation === 'P' || link.fec_designation === 'A') &&
      loaded.has(link.cycle)
    ) {
      const set = committees.get(link.fec_committee_id) ?? new Set<number>();
      set.add(link.cycle);
      committees.set(link.fec_committee_id, set);
    }
  }
  const held: OppexpFilingRow[] = [];
  for (const cycle of inputs.cycles) {
    const rows = await stageFile(
      ctx,
      BULK_STAGE,
      `fec_oppexp_${String(cycle)}`,
      OppexpFilingRowSchema,
      (row) => committees.has(row.committeeId),
    );
    for (const row of rows ?? []) held.push(row);
  }
  const log = await loadFilingsLog(ctx);
  const bulk = await bulkReports(ctx, held, log);
  const inBulk = new Set(bulk.map((report) => report.fileNumber));
  const previous = new Map<number, OwnSpendingRawFiling>();
  const meta = await readStageMeta(ctx.bucket, RAW_OWN_SPENDING_STAGE, SCOPE);
  for (const file of meta?.files ?? []) {
    if (!OWN_SPENDING_FILE.test(file.name)) continue;
    for await (const row of readStageRows(
      ctx.bucket,
      RAW_OWN_SPENDING_STAGE,
      SCOPE,
      file.name,
      OwnSpendingRawFilingSchema,
    )) {
      previous.set(row.fileNumber, row);
    }
  }
  const wanted = wantedReports(log, committees, bulk);
  const counts: Counts = {
    wanted: wanted.length,
    kept: 0,
    read: 0,
    fetched: 0,
    stored: 0,
    unfetched: 0,
    faults: 0,
    replaced: [...previous.values()].filter(
      (filing) => inBulk.has(filing.fileNumber) || replacedInBulk(filing, bulk),
    ).length,
    stopped: false,
  };
  const now = ctx.now.toISOString();
  const byCycle = new Map<number, OwnSpendingRawFiling[]>(inputs.cycles.map((c) => [c, []]));
  for (const { entry, cycle } of wanted) {
    const held = previous.get(entry.fileNumber);
    if (held !== undefined) {
      byCycle.get(held.cycle)?.push(held);
      counts.kept += 1;
      continue;
    }
    if (counts.stopped) continue;
    const result = await fetchPostedFiling(ctx, {
      committeeId: entry.committeeId,
      fileNumber: entry.fileNumber,
      filedOn: entry.filedOn,
    });
    if (result.kind === 'deferred') {
      counts.stopped = true;
      continue;
    }
    if (result.kind !== 'ok') {
      counts.unfetched += 1;
      continue;
    }
    if (result.via === 'stored') counts.stored += 1;
    else counts.fetched += 1;
    inputs.toDelete.push({ committeeId: entry.committeeId, fileNumber: entry.fileNumber });
    const read = readOwnSpendingFiling(
      result.bytes,
      inputs.mapping,
      inputs.map,
      { committeeId: entry.committeeId, fileNumber: entry.fileNumber, cycle },
      now,
    );
    if ('error' in read) {
      counts.faults += 1;
      ctx.log.warn('money.own_spending_reader_fault', {
        committeeId: entry.committeeId,
        fileNumber: entry.fileNumber,
        reason: read.error,
      });
      continue;
    }
    counts.read += 1;
    byCycle.get(read.cycle)?.push(read);
  }

  const files: { name: string; rows: number; sha256: string }[] = [];
  for (const file of meta?.files ?? []) {
    if (!OWN_SPENDING_FILE.test(file.name) && !file.name.endsWith('.json')) {
      files.push(await copyPrevious(ctx, out, file.name));
    }
  }
  for (const cycle of inputs.cycles) {
    const rows = (byCycle.get(cycle) ?? []).sort((a, b) => a.fileNumber - b.fileNumber);
    files.push(
      await out.writeRows(
        ownSpendingRawFile(cycle),
        rows.map((row) => OwnSpendingRawFilingSchema.parse(row)),
      ),
    );
  }
  ctx.log.info('money.own_spending_raw_done', { ...counts, rssAppended: rss.appended });
  return {
    files,
    checks: [
      {
        name: 'own_spending_rss',
        passed: rss.read,
        detail: rss.read ? `${String(rss.appended)} appended` : 'the feed could not be read',
      },
      {
        name: 'own_spending_raw',
        passed: counts.faults === 0,
        detail: JSON.stringify(counts),
      },
    ],
    datasets: {},
  };
}

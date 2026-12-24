// PIPE-money-own-spending (D-942 O-O), run inside `money-build`: what each covered person's own
// campaign committees (their `P` and `A` links) spent, per cycle and purpose, from the FEC's
// operating expenditures file and, until that file holds them, the SB17 lines of new Form 3
// reports; with the committee summary's operating expenditures beside each filer's itemised total.
// Organisation payees are kept by name (D-949); individuals only as a total shown from five distinct
// individuals up. No payee's address, no individual's name, no purpose and no memo text leaves the
// readers. Logs carry counts and ids only.
import {
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
  spendingLineKey,
} from '@citizenrun/shared/kinds';
import type { BMoneySpendingLine, BMoneySpendingPayee } from '@citizenrun/shared/kinds';
import { SPENDING_PURPOSES, spendingAgreement } from '@citizenrun/shared/funding';
import type { SpendingBasis, SpendingPurpose } from '@citizenrun/shared/funding';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { loadSpendingPurposes } from '../lib/data-files-spending.ts';
import { loadSources } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { readStageMeta } from '../lib/runner.ts';
import { bucketKeys } from '../lib/bucket.ts';
import {
  FEC_OPPEXP_DATASET,
  OppexpFilingRowSchema,
  parseOppexp,
  readStoredZipLines,
  storedOppexpKey,
} from '../sources/fec/oppexp.ts';
import type { OppexpFilingRow, OppexpRow } from '../sources/fec/oppexp.ts';
import { AmountFormatError, parseCents } from './amounts.ts';
import {
  BULK_STAGE,
  FUNDING_STAGE,
  RAW_STAGE_ID,
  loadFilingsLog,
  stageFile,
} from './build-inputs.ts';
import { bulkFileName } from './bulk.ts';
import { csvRecords, newReadCounts } from './bulk-format.ts';
import type { ReadCounts } from './bulk-format.ts';
import { loadFilingHeaders } from './coverage.ts';
import { PayeeTally, individualTotal, payeeKeyTail } from './payees.ts';
import {
  OwnSpendingRawFilingSchema,
  ownSpendingRawFile,
  replacedInBulk,
} from './raw-own-spending.ts';
import type { BulkReport, OwnSpendingRawFiling } from './raw-own-spending.ts';
import type { BFinanceFilerLink } from './types.ts';

export const SPENDING_LINES_FILE = 'money_spending_lines';
export const SPENDING_PAYEES_FILE = 'money_spending_payees';
/** Copied by money-bundle to `queues/spending-agreement.json`. */
export const SPENDING_QUEUE_FILE = 'queue_spending_agreement';
/** Copied by money-bundle to `own-spending.json`. */
export const SPENDING_REPORT_FILE = 'report_own_spending';

/** The second source's dataset and column (the operating expenditures of Form 3 line 17). */
export const SUMMARY_DATASET = 'fec-committee-summary';
export const SECOND_SOURCE_COLUMN = 'OP_EXP';

/** The most file numbers a line lists (B-money_spending_lines `source_files`); the latest are kept. */
const SOURCE_FILES_MAX = 500;

const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const Count = z.int().min(0);
const FilerKey = z.string().regex(/^fec:\d{4}:C\d{8}$/);

/** `queues/spending-agreement.json`: the filers whose itemised spending conflicts; keys and figures only. */
export const SpendingQueueSchema = z.strictObject({
  version: z.literal(1),
  items: z.array(
    z.strictObject({
      filer_key: FilerKey,
      committee_id: z.string().regex(/^C\d{8}$/),
      cycle: z.int().min(1976).max(2100),
      itemised_cents: Cents,
      second_source_cents: Cents,
    }),
  ),
});
export type SpendingQueue = z.infer<typeof SpendingQueueSchema>;

const PurposeCents = z.partialRecord(z.enum(SPENDING_PURPOSES), Cents);

/** `own-spending.json`: counts only. */
export const OwnSpendingReportSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  mode: z.enum(['full', 'own_spending_only', 'copied']),
  cycles: z.record(
    z.string().regex(/^\d{4}$/),
    z.strictObject({
      status: z.enum(['built', 'carried', 'no_input']),
      lines: Count,
      filers: Count,
    }),
  ),
  lines: Count,
  payees: Count,
  filers: Count,
  basis_cents: z.strictObject({ filed_code: Cents, purpose_map: Cents, none: Cents }),
  purpose_cents: PurposeCents,
  agreement: z.strictObject({ agrees: Count, conflict: Count, no_second_source: Count }),
  /**
   * Filer periods given no line, by reason (D-1060 item 1): `negative_group`, a purpose group that
   * nets below zero, until a rule nets corrections into the payments they correct.
   */
  filers_withheld: z.strictObject({ negative_group: Count }),
  payees_negative: Count,
  payees_withheld: Count,
  payees_without_date: Count,
  individual_totals: z.strictObject({ shown: Count, few: Count }),
  raw_filings_used: Count,
  raw_filings_replaced: Count,
  raw_lines: Count,
  superseded_files: Count,
  rows: z.strictObject({ read: Count, memo_dropped: Count, dup_sub_id: Count, bad_rows: Count }),
});
export type OwnSpendingReport = z.infer<typeof OwnSpendingReportSchema>;

export type OwnSpendingBuild = {
  readonly lines: BMoneySpendingLine[];
  readonly payees: BMoneySpendingPayee[];
  readonly queue: SpendingQueue;
  readonly report: OwnSpendingReport;
};

// ---------------------------------------------------------------------------------------------
// Pure rules

/**
 * A report's coverage, from the filings log or the filing headers cache, and the report it amends
 * where the headers cache knows it; null when nothing is known.
 */
export type CoverageOf = (
  fileNumber: number,
) => { from: string | null; through: string | null; amends?: number | null } | null;

function days(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

/** True when the two reports' row dates overlap by at least half the shorter span. */
function overlapsMostly(a: OppexpFilingRow, b: OppexpFilingRow): boolean {
  if (a.firstDate === null || a.lastDate === null || b.firstDate === null || b.lastDate === null) {
    return false;
  }
  const from = a.firstDate > b.firstDate ? a.firstDate : b.firstDate;
  const to = a.lastDate < b.lastDate ? a.lastDate : b.lastDate;
  if (from > to) {
    return false;
  }
  const shorter = Math.min(days(a.firstDate, a.lastDate), days(b.firstDate, b.lastDate));
  return days(from, to) * 2 >= shorter;
}

/**
 * The file numbers of the bulk file whose rows a later amendment supersedes: within one committee,
 * report year and report code, a lower file number is superseded by a higher one of the same
 * coverage period when both coverages are known; when either is not, by a higher one that is an
 * amendment (`A` or `T`) whose rows' dates cover at least half of the lower one's span. Distinct
 * reports of one code (two pre-election reports for two elections) are both kept.
 */
export function supersededFileNumbers(
  filings: readonly OppexpFilingRow[],
  coverage: CoverageOf,
): Set<number> {
  const groups = new Map<string, OppexpFilingRow[]>();
  for (const filing of filings) {
    const key = `${filing.committeeId}|${String(filing.reportYear ?? '')}|${filing.reportType ?? ''}`;
    const list = groups.get(key) ?? [];
    list.push(filing);
    groups.set(key, list);
  }
  const out = new Set<number>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.fileNumber - b.fileNumber);
    for (let i = 0; i < sorted.length; i += 1) {
      const low = sorted[i];
      if (low === undefined) continue;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const high = sorted[j];
        if (high === undefined || high.fileNumber === low.fileNumber) continue;
        const cl = coverage(low.fileNumber);
        const ch = coverage(high.fileNumber);
        if (cl !== null && ch !== null && cl.through !== null && ch.through !== null) {
          if (cl.from === ch.from && cl.through === ch.through) out.add(low.fileNumber);
          continue;
        }
        if ((high.amendment === 'A' || high.amendment === 'T') && overlapsMostly(low, high)) {
          out.add(low.fileNumber);
        }
      }
    }
  }
  return out;
}

/** The bulk file's reports with what the filings log and the headers cache know of them. */
function bulkReportsOf(filings: readonly OppexpFilingRow[], coverage: CoverageOf): BulkReport[] {
  return filings.map((filing) => {
    const known = coverage(filing.fileNumber);
    return {
      committeeId: filing.committeeId,
      fileNumber: filing.fileNumber,
      coverageFrom: known?.from ?? null,
      coverageThrough: known?.through ?? null,
      amends: known?.amends ?? null,
    };
  });
}

/**
 * The raw filings a line may use: neither in the bulk file nor replaced there by a report that
 * names it as amended or a later one of its coverage period (D-1060 item 3), the latest of each
 * coverage period.
 */
export function rawFilingsInUse(
  raw: readonly OwnSpendingRawFiling[],
  committees: ReadonlySet<string>,
  filings: readonly OppexpFilingRow[],
  coverage: CoverageOf,
): { used: OwnSpendingRawFiling[]; replaced: number } {
  const bulk = bulkReportsOf(filings, coverage);
  const inBulk = new Set(filings.map((filing) => filing.fileNumber));
  const latest = new Map<string, OwnSpendingRawFiling>();
  let replaced = 0;
  for (const filing of raw) {
    if (!committees.has(filing.committeeId)) continue;
    if (inBulk.has(filing.fileNumber) || replacedInBulk(filing, bulk)) {
      replaced += 1;
      continue;
    }
    const period =
      filing.coverageFrom === null && filing.coverageThrough === null
        ? `#${String(filing.fileNumber)}`
        : `${filing.coverageFrom ?? ''}|${filing.coverageThrough ?? ''}`;
    const key = `${filing.committeeId}|${period}`;
    const held = latest.get(key);
    if (held === undefined || filing.fileNumber > held.fileNumber) {
      latest.set(key, filing);
    }
  }
  return {
    used: [...latest.values()].sort((a, b) => a.fileNumber - b.fileNumber),
    replaced,
  };
}

/** The bulk reports a raw amendment replaces: the file it names as amended, or one of its period. */
function supersededByRaw(
  used: readonly OwnSpendingRawFiling[],
  filings: readonly OppexpFilingRow[],
  coverage: CoverageOf,
): Set<number> {
  const out = new Set<number>();
  for (const filing of used) {
    for (const bulk of filings) {
      if (bulk.committeeId !== filing.committeeId || bulk.fileNumber >= filing.fileNumber) continue;
      const known = coverage(bulk.fileNumber);
      if (
        bulk.fileNumber === filing.amends ||
        (known !== null &&
          known.through !== null &&
          known.from === filing.coverageFrom &&
          known.through === filing.coverageThrough)
      ) {
        out.add(bulk.fileNumber);
      }
    }
  }
  return out;
}

/**
 * A filer's second source (D-1060 item 3): the committee summary's operating expenditures, which
 * only the weekly bulk file refreshes, plus each used raw filing's own line 17. None when the
 * summary has no figure, when a used raw filing has no line 17, or when a used raw filing amends a
 * report the summary already counts (its figure would be counted twice).
 */
export function filerSecondSource(
  summaryCents: number | null,
  used: readonly OwnSpendingRawFiling[],
  amendsBulk: boolean,
): number | null {
  if (summaryCents === null || used.length === 0) {
    return summaryCents;
  }
  if (amendsBulk) {
    return null;
  }
  let cents = summaryCents;
  for (const filing of used) {
    if (filing.selfTest.summaryCents === null) {
      return null;
    }
    cents += filing.selfTest.summaryCents;
  }
  return cents;
}

/** One committee's rows of one purpose, as they are summed. */
type Group = {
  committeeId: string;
  purpose: SpendingPurpose;
  amountCents: number;
  count: number;
  through: string | null;
  files: Set<number>;
  anyRaw: boolean;
  allFiled: boolean;
  basisCents: Record<SpendingBasis, number>;
  tally: PayeeTally;
};

function groupOf(groups: Map<string, Group>, committeeId: string, purpose: SpendingPurpose): Group {
  const key = `${committeeId}|${purpose}`;
  let group = groups.get(key);
  if (group === undefined) {
    group = {
      committeeId,
      purpose,
      amountCents: 0,
      count: 0,
      through: null,
      files: new Set(),
      anyRaw: false,
      allFiled: true,
      basisCents: { filed_code: 0, purpose_map: 0, none: 0 },
      tally: new PayeeTally(),
    };
    groups.set(key, group);
  }
  return group;
}

function laterDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

export type CycleInput = {
  readonly cycle: number;
  /** The `P` and `A` campaign committees linked to a covered person in the cycle. */
  readonly committees: ReadonlySet<string>;
  /** The bulk file's reports of those committees. */
  readonly filings: readonly OppexpFilingRow[];
  /** The bulk file's payments; rows of other committees are skipped. */
  readonly rows: AsyncIterable<OppexpRow> | Iterable<OppexpRow>;
  /** The raw filings `money-raw --own-spending` read for the cycle. */
  readonly raw: readonly OwnSpendingRawFiling[];
  /** Each committee's summary operating expenditures for the cycle; absent or null when none. */
  readonly secondSource: ReadonlyMap<string, number | null>;
  readonly coverage: CoverageOf;
  readonly checkedAt: string;
};

export type CycleBuild = {
  lines: BMoneySpendingLine[];
  payees: BMoneySpendingPayee[];
  counts: {
    basisCents: Record<SpendingBasis, number>;
    purposeCents: Partial<Record<SpendingPurpose, number>>;
    /** Filer periods given no line because a purpose group nets below zero (D-1060 item 1). */
    negativeGroup: number;
    payeesNegative: number;
    payeesWithheld: number;
    payeesWithoutDate: number;
    individualShown: number;
    individualFew: number;
    rawUsed: number;
    rawReplaced: number;
    supersededFiles: number;
  };
};

function disbursementsUrl(committeeId: string, cycle: number): string {
  return `https://www.fec.gov/data/disbursements/?committee_id=${committeeId}&two_year_transaction_period=${String(cycle)}`;
}

function committeeUrl(committeeId: string, cycle: number): string {
  return `https://www.fec.gov/data/committee/${committeeId}/?cycle=${String(cycle)}`;
}

function reportUrl(committeeId: string, fileNumber: number): string {
  return `https://docquery.fec.gov/cgi-bin/forms/${committeeId}/${String(fileNumber)}/`;
}

/**
 * PIPE-money-own-spending steps 1 to 6 for one cycle: the rows of the committees' kept reports
 * (memo rows out, each SUB_ID once, superseded amendments out) and of the raw filings the bulk
 * file neither holds nor replaces, grouped by committee and purpose into lines; a committee with a
 * group summing below zero gets no line and is counted (D-1060 item 1), nothing clamped; each
 * filer's itemised total beside its summary figure with its raw filings' own line 17 added,
 * agreeing unless the itemised total is above it by more than 0.1%; each line's organisation
 * payees and its individual total from five distinct individuals up.
 */
export async function buildOwnSpendingCycle(input: CycleInput): Promise<CycleBuild> {
  const { cycle, committees, coverage, checkedAt } = input;
  const filings = input.filings.filter((filing) => committees.has(filing.committeeId));
  const raw = rawFilingsInUse(input.raw, committees, filings, coverage);
  const superseded = supersededFileNumbers(filings, coverage);
  const supersededByRawFiling = supersededByRaw(raw.used, filings, coverage);
  for (const n of supersededByRawFiling) superseded.add(n);
  const basisCents: Record<SpendingBasis, number> = { filed_code: 0, purpose_map: 0, none: 0 };
  const groups = new Map<string, Group>();

  for await (const row of input.rows) {
    if (!committees.has(row.committeeId) || superseded.has(row.fileNumber)) continue;
    const group = groupOf(groups, row.committeeId, row.purpose);
    group.amountCents += row.amountCents;
    group.count += 1;
    group.through = laterDate(group.through, row.date);
    group.files.add(row.fileNumber);
    group.allFiled &&= row.basis === 'filed_code';
    group.tally.add({
      payee: row.payee,
      amountCents: row.amountCents,
      date: row.date,
      fileNumber: row.fileNumber,
    });
    group.basisCents[row.basis] += row.amountCents;
  }
  for (const filing of raw.used) {
    for (const part of filing.groups) {
      const group = groupOf(groups, filing.committeeId, part.purpose);
      group.amountCents += part.amountCents;
      group.count += part.count;
      group.through = laterDate(group.through, part.through);
      group.files.add(filing.fileNumber);
      group.anyRaw = true;
      group.allFiled &&= part.basis === 'filed_code';
      for (const organisation of part.organisations) {
        group.tally.addOrganisation({ ...organisation, latestFileNumber: filing.fileNumber });
      }
      group.tally.addIndividuals(part.individualCents, part.individualRows, part.individualsSeen);
      group.basisCents[part.basis] += part.amountCents;
    }
  }

  const counts: CycleBuild['counts'] = {
    basisCents,
    purposeCents: {},
    negativeGroup: 0,
    payeesNegative: 0,
    payeesWithheld: 0,
    payeesWithoutDate: 0,
    individualShown: 0,
    individualFew: 0,
    rawUsed: raw.used.length,
    rawReplaced: raw.replaced,
    supersededFiles: superseded.size,
  };
  const byCommittee = new Map<string, Group[]>();
  for (const group of groups.values()) {
    const list = byCommittee.get(group.committeeId) ?? [];
    list.push(group);
    byCommittee.set(group.committeeId, list);
  }
  const lines: BMoneySpendingLine[] = [];
  const payees: BMoneySpendingPayee[] = [];
  for (const committeeId of [...byCommittee.keys()].sort()) {
    const list = (byCommittee.get(committeeId) ?? []).filter((group) => group.count > 0);
    if (list.some((group) => group.amountCents < 0)) {
      counts.negativeGroup += 1;
      continue;
    }
    for (const group of list) {
      for (const basis of ['filed_code', 'purpose_map', 'none'] as const) {
        basisCents[basis] += group.basisCents[basis];
      }
    }
    const itemised = list.reduce((sum, group) => sum + group.amountCents, 0);
    const second = filerSecondSource(
      input.secondSource.get(committeeId) ?? null,
      raw.used.filter((filing) => filing.committeeId === committeeId),
      filings.some(
        (filing) =>
          filing.committeeId === committeeId && supersededByRawFiling.has(filing.fileNumber),
      ),
    );
    const agreement = spendingAgreement(itemised, second);
    for (const group of list) {
      const amount = group.amountCents;
      const lineKey = spendingLineKey({
        scope: 'federal',
        cycle,
        filerId: committeeId,
        purpose: group.purpose,
      });
      const individuals = individualTotal(
        group.tally.distinctIndividuals(),
        group.tally.individualCents,
      );
      if (individuals.cents !== null) counts.individualShown += 1;
      if (individuals.few) counts.individualFew += 1;
      counts.purposeCents[group.purpose] = (counts.purposeCents[group.purpose] ?? 0) + amount;
      const files = [...group.files].sort((a, b) => a - b).slice(-SOURCE_FILES_MAX);
      lines.push(
        BMoneySpendingLineSchema.parse({
          source_key: lineKey,
          scope: 'federal',
          cycle,
          filer_kind: 'fec_committee',
          fec_committee_id: committeeId,
          state_filer_id: null,
          purpose: group.purpose,
          basis:
            group.purpose === 'not_categorised'
              ? 'none'
              : group.allFiled
                ? 'filed_code'
                : 'purpose_map',
          amount_cents: amount,
          count: group.count,
          filer_itemised_cents: itemised,
          second_source_cents: second,
          second_source_url: second === null ? null : committeeUrl(committeeId, cycle),
          totals_agreement: agreement,
          built_from: group.anyRaw ? 'raw_filing' : 'bulk_oppexp',
          through: group.through,
          source_url: disbursementsUrl(committeeId, cycle),
          source_files: files,
          checked_at: checkedAt,
          individual_payees_cents: individuals.cents,
          individual_payees_few: individuals.few,
        }),
      );
      const own: BMoneySpendingPayee[] = [];
      for (const organisation of group.tally.organisations.values()) {
        if (organisation.latestDate === null) {
          counts.payeesWithoutDate += 1;
          continue;
        }
        if (organisation.amountCents < 0) counts.payeesNegative += 1;
        const parsed = BMoneySpendingPayeeSchema.safeParse({
          source_key: `${lineKey}:payee:${payeeKeyTail(organisation.name)}`,
          line_source_key: lineKey,
          scope: 'federal',
          cycle,
          purpose: group.purpose,
          payee_name: organisation.name,
          payee_entity: organisation.entity,
          amount_cents: Math.max(0, organisation.amountCents),
          count: organisation.count,
          latest_date: organisation.latestDate,
          source_url: reportUrl(committeeId, organisation.latestFileNumber),
          checked_at: checkedAt,
        });
        if (parsed.success) {
          own.push(parsed.data);
        } else {
          counts.payeesWithheld += 1;
        }
      }
      // The payees of a line never sum above it (money_gate_18): a line whose negative rows bring
      // it below its organisations' totals keeps its figure and names none of them.
      if (own.reduce((sum, payee) => sum + payee.amount_cents, 0) > amount) {
        counts.payeesWithheld += own.length;
        continue;
      }
      for (const payee of own) payees.push(payee);
    }
  }
  return { lines, payees, counts };
}

/** The conflicts of a set of lines, one item per filer and cycle. */
export function spendingQueue(lines: readonly BMoneySpendingLine[]): SpendingQueue {
  const items = new Map<string, SpendingQueue['items'][number]>();
  for (const line of lines) {
    if (
      line.totals_agreement !== 'conflict' ||
      line.fec_committee_id === null ||
      line.second_source_cents === null
    ) {
      continue;
    }
    const key = `fec:${String(line.cycle)}:${line.fec_committee_id}`;
    items.set(key, {
      filer_key: key,
      committee_id: line.fec_committee_id,
      cycle: line.cycle,
      itemised_cents: line.filer_itemised_cents,
      second_source_cents: line.second_source_cents,
    });
  }
  return {
    version: 1,
    items: [...items.values()].sort((a, b) => (a.filer_key < b.filer_key ? -1 : 1)),
  };
}

/** The `P` and `A` campaign committees of covered persons, by cycle. */
export function campaignCommittees(links: readonly BFinanceFilerLink[]): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const link of links) {
    if (
      link.scope !== 'federal' ||
      link.filer_kind !== 'fec_committee' ||
      link.fec_committee_id === null ||
      link.link_kind !== 'campaign' ||
      (link.fec_designation !== 'P' && link.fec_designation !== 'A')
    ) {
      continue;
    }
    const set = out.get(link.cycle) ?? new Set<string>();
    set.add(link.fec_committee_id);
    out.set(link.cycle, set);
  }
  return out;
}

function bySourceKey<T extends { source_key: string }>(rows: T[]): T[] {
  return rows.sort((a, b) =>
    a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
  );
}

function emptyReport(generatedAt: string, mode: OwnSpendingReport['mode']): OwnSpendingReport {
  return {
    version: 1,
    generated_at: generatedAt,
    mode,
    cycles: {},
    lines: 0,
    payees: 0,
    filers: 0,
    basis_cents: { filed_code: 0, purpose_map: 0, none: 0 },
    purpose_cents: {},
    agreement: { agrees: 0, conflict: 0, no_second_source: 0 },
    filers_withheld: { negative_group: 0 },
    payees_negative: 0,
    payees_withheld: 0,
    payees_without_date: 0,
    individual_totals: { shown: 0, few: 0 },
    raw_filings_used: 0,
    raw_filings_replaced: 0,
    raw_lines: 0,
    superseded_files: 0,
    rows: { read: 0, memo_dropped: 0, dup_sub_id: 0, bad_rows: 0 },
  };
}

/** The report's totals over the final lines and payees, with the per-cycle counts already in it. */
function finishReport(
  report: OwnSpendingReport,
  lines: readonly BMoneySpendingLine[],
  payees: readonly BMoneySpendingPayee[],
): OwnSpendingReport {
  const filers = new Map<string, BMoneySpendingLine['totals_agreement']>();
  for (const line of lines) {
    filers.set(`${String(line.cycle)}|${line.fec_committee_id ?? ''}`, line.totals_agreement);
  }
  const agreement = { agrees: 0, conflict: 0, no_second_source: 0 };
  for (const value of filers.values()) agreement[value] += 1;
  return {
    ...report,
    lines: lines.length,
    payees: payees.length,
    filers: filers.size,
    agreement,
    raw_lines: lines.filter((line) => line.built_from === 'raw_filing').length,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading the inputs

/** A stored committee summary file's OP_EXP for the given committees; null when not read. */
async function secondSourceOf(
  ctx: RunContext,
  cycle: number,
  committees: ReadonlySet<string>,
  fields: readonly string[] | undefined,
): Promise<Map<string, number | null> | null> {
  const meta = await readStageMeta(ctx.bucket, BULK_STAGE, 'US');
  const entry = meta?.datasets[`${SUMMARY_DATASET}@${String(cycle)}`];
  if (entry === undefined || fields === undefined || !fields.includes(SECOND_SOURCE_COLUMN)) {
    return null;
  }
  const found = await ctx.bucket.getStream(
    bucketKeys.dataset(SUMMARY_DATASET, entry.edition, `committee_summary_${String(cycle)}.csv`),
  );
  if (found === null) {
    return null;
  }
  const out = new Map<string, number | null>();
  try {
    for await (const record of csvRecords(found.body, fields)) {
      const committeeId = (record.CMTE_ID ?? '').trim();
      if (!committees.has(committeeId)) continue;
      const raw = (record[SECOND_SOURCE_COLUMN] ?? '').trim();
      let cents: number | null = null;
      if (raw !== '') {
        try {
          cents = parseCents(raw);
        } catch (error) {
          if (!(error instanceof AmountFormatError)) throw error;
        }
      }
      out.set(committeeId, cents);
    }
  } finally {
    found.body.destroy();
  }
  return out;
}

/**
 * Coverage of the reports that share a report key, from the filings log and the headers cache; and,
 * for each report that could replace a raw filing of its committee (a higher file number), the
 * report it amends, from the headers cache (D-1060 item 3).
 */
async function coverageFor(
  ctx: RunContext,
  filings: readonly OppexpFilingRow[],
  raw: readonly OwnSpendingRawFiling[],
): Promise<CoverageOf> {
  const log = await loadFilingsLog(ctx);
  const known = new Map<number, { from: string | null; through: string | null }>();
  for (const entry of log) {
    if (!known.has(entry.fileNumber)) {
      known.set(entry.fileNumber, { from: entry.coverageFrom, through: entry.coverageThrough });
    }
  }
  const keys = new Map<string, number>();
  for (const filing of filings) {
    const key = `${filing.committeeId}|${String(filing.reportYear ?? '')}|${filing.reportType ?? ''}`;
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  const lowestRaw = new Map<string, number>();
  for (const filing of raw) {
    const low = lowestRaw.get(filing.committeeId);
    if (low === undefined || filing.fileNumber < low) {
      lowestRaw.set(filing.committeeId, filing.fileNumber);
    }
  }
  const wanted = filings
    .filter((filing) => {
      const key = `${filing.committeeId}|${String(filing.reportYear ?? '')}|${filing.reportType ?? ''}`;
      return (
        ((keys.get(key) ?? 0) > 1 && !known.has(filing.fileNumber)) ||
        filing.fileNumber > (lowestRaw.get(filing.committeeId) ?? Number.MAX_SAFE_INTEGER)
      );
    })
    .map((filing) => filing.fileNumber);
  const amends = new Map<number, number>();
  if (wanted.length > 0) {
    for (const [n, header] of await loadFilingHeaders(ctx, wanted)) {
      if (!known.has(n)) {
        known.set(n, { from: header.coverageFrom, through: header.coverageThrough });
      }
      if (header.amends !== null) amends.set(n, header.amends);
    }
  }
  return (n) => {
    const coverage = known.get(n);
    const amended = amends.get(n) ?? null;
    if (coverage === undefined) {
      return amended === null ? null : { from: null, through: null, amends: amended };
    }
    return { ...coverage, amends: amended };
  };
}

/**
 * The federal lines of a filer period whose committee is one of its cycle's current `P` and `A`
 * committees, and those lines' payees: what an output built with other links may carry.
 */
export function ownLinesOf(
  own: {
    readonly lines: readonly BMoneySpendingLine[];
    readonly payees: readonly BMoneySpendingPayee[];
  },
  committees: ReadonlyMap<number, ReadonlySet<string>>,
): { lines: BMoneySpendingLine[]; payees: BMoneySpendingPayee[] } {
  const lines = own.lines.filter(
    (line) =>
      line.scope === 'federal' &&
      line.fec_committee_id !== null &&
      committees.get(line.cycle)?.has(line.fec_committee_id) === true,
  );
  const keys = new Set(lines.map((line) => line.source_key));
  return { lines, payees: own.payees.filter((payee) => keys.has(payee.line_source_key)) };
}

/** The previous output's lines and payees, for a cycle this run could not build. */
async function previousOwn(
  ctx: RunContext,
): Promise<{ lines: BMoneySpendingLine[]; payees: BMoneySpendingPayee[] }> {
  return {
    lines:
      (await stageFile(ctx, FUNDING_STAGE, SPENDING_LINES_FILE, BMoneySpendingLineSchema)) ?? [],
    payees:
      (await stageFile(ctx, FUNDING_STAGE, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema)) ?? [],
  };
}

export type OwnSpendingRunOptions = {
  readonly links: readonly BFinanceFilerLink[];
  readonly cycles: readonly number[];
  readonly mode: 'full' | 'own_spending_only';
  /** Brand-new current cycles whose FEC bulk files are not published yet. */
  readonly emptyCycles?: ReadonlySet<number>;
};

/**
 * Builds every loaded cycle's lines. A cycle whose bulk output has no `fec-oppexp` parse keeps the
 * previous output's lines and payees (`carried`), or has none (`no_input`); the returned checks say
 * which, and never block the build.
 */
export async function runOwnSpending(
  ctx: RunContext,
  opts: OwnSpendingRunOptions,
): Promise<{
  build: OwnSpendingBuild;
  checks: { name: string; passed: boolean; detail: string }[];
}> {
  const now = ctx.now.toISOString();
  const map = loadSpendingPurposes(dataDir());
  const sources = new Map((await loadSources()).map((entry) => [entry.id, entry] as const));
  const oppexpFields = sources.get(FEC_OPPEXP_DATASET)?.fields;
  const summaryFields = sources.get(SUMMARY_DATASET)?.fields;
  const byCycle = campaignCommittees(opts.links);
  const report = emptyReport(now, opts.mode);
  const lines: BMoneySpendingLine[] = [];
  const payees: BMoneySpendingPayee[] = [];
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  let previous: { lines: BMoneySpendingLine[]; payees: BMoneySpendingPayee[] } | null = null;
  const counts: ReadCounts = newReadCounts();

  for (const cycle of [...opts.cycles].sort((a, b) => a - b)) {
    const committees = byCycle.get(cycle) ?? new Set<string>();
    const key = await storedOppexpKey(ctx, cycle);
    const filings = await stageFile(
      ctx,
      BULK_STAGE,
      bulkFileName(FEC_OPPEXP_DATASET, cycle),
      OppexpFilingRowSchema,
      (row) => committees.has(row.committeeId),
    );
    let built: CycleBuild | null = null;
    if (key !== null && filings !== null && oppexpFields !== undefined) {
      const raw =
        (await stageFile(
          ctx,
          RAW_STAGE_ID,
          ownSpendingRawFile(cycle),
          OwnSpendingRawFilingSchema,
        )) ?? [];
      const secondSource =
        (await secondSourceOf(ctx, cycle, committees, summaryFields)) ?? new Map<string, null>();
      const coverage = await coverageFor(ctx, filings, raw);
      const before = counts.lines;
      const read = await readStoredZipLines(ctx, key, async (text) => {
        built = await buildOwnSpendingCycle({
          cycle,
          committees,
          filings,
          rows: parseOppexp(text, cycle, oppexpFields, { map, committees, counts }),
          raw,
          secondSource,
          coverage,
          checkedAt: now,
        });
      });
      report.rows.read += counts.lines - before;
      if (!read) built = null;
    }
    const done = built as CycleBuild | null;
    if (done === null) {
      if (opts.emptyCycles?.has(cycle) === true) {
        report.cycles[String(cycle)] = { status: 'no_input', lines: 0, filers: 0 };
        checks.push({
          name: `own_spending:${String(cycle)}`,
          passed: true,
          detail: `no fec-oppexp parse for ${String(cycle)} yet`,
        });
        continue;
      }
      previous ??= await previousOwn(ctx);
      // Only the lines of the cycle's current P and A committees are carried: a line whose link
      // has gone would fail money_gate_18 and hold back the whole bundle.
      const carried = ownLinesOf(previous, byCycle);
      const kept = carried.lines.filter((line) => line.cycle === cycle);
      const keptKeys = new Set(kept.map((line) => line.source_key));
      for (const line of kept) lines.push(line);
      for (const payee of carried.payees) {
        if (keptKeys.has(payee.line_source_key)) payees.push(payee);
      }
      const status = kept.length > 0 ? 'carried' : 'no_input';
      report.cycles[String(cycle)] = {
        status,
        lines: kept.length,
        filers: new Set(kept.map((line) => line.fec_committee_id)).size,
      };
      checks.push({
        name: `own_spending:${String(cycle)}`,
        passed: false,
        detail: `no fec-oppexp parse for ${String(cycle)}; ${status} ${String(kept.length)} lines`,
      });
      ctx.log.warn('money.own_spending_cycle_missing', { cycle, status, lines: kept.length });
      continue;
    }
    for (const line of done.lines) lines.push(line);
    for (const payee of done.payees) payees.push(payee);
    for (const basis of ['filed_code', 'purpose_map', 'none'] as const) {
      report.basis_cents[basis] += done.counts.basisCents[basis];
    }
    for (const [purpose, cents] of Object.entries(done.counts.purposeCents) as [
      SpendingPurpose,
      number,
    ][]) {
      report.purpose_cents[purpose] = (report.purpose_cents[purpose] ?? 0) + cents;
    }
    report.filers_withheld.negative_group += done.counts.negativeGroup;
    report.payees_negative += done.counts.payeesNegative;
    report.payees_withheld += done.counts.payeesWithheld;
    report.payees_without_date += done.counts.payeesWithoutDate;
    report.individual_totals.shown += done.counts.individualShown;
    report.individual_totals.few += done.counts.individualFew;
    report.raw_filings_used += done.counts.rawUsed;
    report.raw_filings_replaced += done.counts.rawReplaced;
    report.superseded_files += done.counts.supersededFiles;
    report.cycles[String(cycle)] = {
      status: 'built',
      lines: done.lines.length,
      filers: new Set(done.lines.map((line) => line.fec_committee_id)).size,
    };
    checks.push({
      name: `own_spending:${String(cycle)}`,
      passed: true,
      detail: `${String(done.lines.length)} lines`,
    });
  }
  report.rows.memo_dropped = counts.memoDropped;
  report.rows.dup_sub_id = counts.dupSubId;
  report.rows.bad_rows = counts.badRows;
  const sortedLines = bySourceKey(lines);
  const sortedPayees = bySourceKey(payees);
  ctx.log.info('money.own_spending_built', {
    lines: sortedLines.length,
    payees: sortedPayees.length,
    negativeGroup: report.filers_withheld.negative_group,
  });
  return {
    build: {
      lines: sortedLines,
      payees: sortedPayees,
      queue: spendingQueue(sortedLines),
      report: OwnSpendingReportSchema.parse(finishReport(report, sortedLines, sortedPayees)),
    },
    checks,
  };
}

/**
 * The last good output's own-spending files, copied by a run that does not rebuild them: only the
 * lines of the build's current `P` and `A` committee links and their payees, so a line whose link
 * has gone never reaches money_gate_18; the queue and the report's totals follow the lines kept.
 */
export async function previousOwnSpending(
  ctx: RunContext,
  links: readonly BFinanceFilerLink[],
): Promise<OwnSpendingBuild | null> {
  const stored = await stageFile(ctx, FUNDING_STAGE, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
  if (stored === null) {
    return null;
  }
  const { lines, payees } = ownLinesOf(
    {
      lines: stored,
      payees:
        (await stageFile(ctx, FUNDING_STAGE, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema)) ??
        [],
    },
    campaignCommittees(links),
  );
  const report = (
    await stageFile(ctx, FUNDING_STAGE, SPENDING_REPORT_FILE, OwnSpendingReportSchema)
  )?.[0];
  return {
    lines,
    payees,
    queue: spendingQueue(lines),
    report: finishReport(report ?? emptyReport(ctx.now.toISOString(), 'copied'), lines, payees),
  };
}

// The FEC's committee summary file, one per two-year cycle (12b 1.8): each committee's line 23
// total (FED_CAND_CMTE_CONTB) and its coverage end, for the spike's over-itemised pick. Only the
// columns of CommitteeSummary are kept; names, addresses and the treasurer are dropped as each
// line is read.
import type { Readable } from 'node:stream';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  centsOrNull,
  compactDateOrNull,
  dateOrNull,
  isAmountError,
  newReadCounts,
  requireColumns,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CandidateSummaryRowSchema, CommitteeSummaryRowSchema } from '../../money/types.ts';
import type { CandidateSummaryRow, CommitteeSummaryRow } from '../../money/types.ts';
import { openDatasetFile, requireDatasetFile } from '../dataset.ts';
import { bulkCents, fecBulkUrl } from './common.ts';

export const SOURCE_IDS = ['fec-committee-summary', 'fec-candidate-summary'] as const;

export const FEC_COMMITTEE_SUMMARY_DATASET = 'fec-committee-summary';

/** The columns a file must have; a file without one fails. */
export const SUMMARY_REQUIRED_COLUMNS = ['CMTE_ID', 'FED_CAND_CMTE_CONTB', 'CVG_END_DT'] as const;
/** Read when the header has them (the verified header has both). */
export const SUMMARY_OPTIONAL_COLUMNS = ['CMTE_TP', 'CMTE_DSGN'] as const;

export type CommitteeSummary = {
  committeeId: string;
  committeeType: string | null;
  designation: string | null;
  line23Cents: number | null;
  coverageThrough: string | null;
};

/** A committee summary file whose header lacks a required column. */
export class SummaryHeaderError extends Error {
  override readonly name = 'SummaryHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`the committee summary file has no ${column} column`);
    this.column = column;
  }
}

const SUMMARY_MAX_BYTES = 100_000_000;

/** A coverage date as the file writes it (`YYYYMMDD`, `MM/DD/YYYY` or `YYYY-MM-DD`) to ISO, else null. */
export function summaryDate(raw: string): string | null {
  const value = raw.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  const slashed = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const iso =
    compact !== null
      ? `${compact[1] ?? ''}-${compact[2] ?? ''}-${compact[3] ?? ''}`
      : slashed !== null
        ? `${slashed[3] ?? ''}-${slashed[1] ?? ''}-${slashed[2] ?? ''}`
        : value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return null;
  }
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Amounts in the summary file are dollars with up to two decimals. */
function summaryCents(raw: string): number | null {
  const value = raw.trim();
  if (value === '') {
    return null;
  }
  const match = /^(-?\d+)(?:\.(\d{1,2}))?$/.exec(value);
  return match === null ? null : bulkCents(`${match[1] ?? ''}.${(match[2] ?? '').padEnd(2, '0')}`);
}

/** Every committee's row of a summary file's body, by committee id. */
export async function parseCommitteeSummaries(
  body: Readable,
): Promise<ReadonlyMap<string, CommitteeSummary>> {
  const out = new Map<string, CommitteeSummary>();
  let header: readonly string[] | null = null;
  const at = new Map<string, number>();
  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (header === null) {
      header = record.map((name) => name.trim());
      header.forEach((name, index) => at.set(name, index));
      for (const column of SUMMARY_REQUIRED_COLUMNS) {
        if (!at.has(column)) {
          throw new SummaryHeaderError(column);
        }
      }
      continue;
    }
    const get = (column: string): string | null => {
      const index = at.get(column);
      if (index === undefined) return null;
      const value = (record[index] ?? '').trim();
      return value === '' ? null : value;
    };
    const committeeId = get('CMTE_ID');
    if (committeeId === null) {
      continue;
    }
    out.set(committeeId, {
      committeeId,
      committeeType: get('CMTE_TP'),
      designation: get('CMTE_DSGN'),
      line23Cents: summaryCents(get('FED_CAND_CMTE_CONTB') ?? ''),
      coverageThrough: summaryDate(get('CVG_END_DT') ?? ''),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The money pipeline's readers of the two summary files (PIPE-money-bulk). The records come from
// `csvRecords`, which has checked the header against the dataset's verified field list.

/** The committee summary columns the money pipeline reads (the names verified in the file). */
export const COMMITTEE_SUMMARY_COLUMNS = [
  'CMTE_ID',
  'FED_CAND_CMTE_CONTB',
  'CVG_END_DT',
  'TTL_RECEIPTS',
  'INDV_CONTB',
  'OTH_CMTE_CONTB',
  'PTY_CMTE_CONTB',
  'TTL_DISB',
] as const;

/** The candidate summary columns the money pipeline reads. */
export const CANDIDATE_SUMMARY_COLUMNS = [
  'Cand_Id',
  'Total_Receipt',
  'Other_Committee_Contribution',
  'Party_Committee_Contribution',
  'Other_Committee_Refund',
  'Individual_Itemized_Contribution',
  'Individual_Unitemized_Contribution',
  'Cand_Contribution',
  'Cand_Loan',
  'Coverage_End_Date',
] as const;

type Cents<K extends string> = Record<K, number | null>;

/** Each named amount, or null for the whole row when one is not a decimal amount. */
function amountsOf<K extends string>(
  row: Readonly<Record<string, string>>,
  columns: Readonly<Record<K, string>>,
): Cents<K> | null {
  const out = {} as Cents<K>;
  try {
    for (const [key, column] of Object.entries(columns) as [K, string][]) {
      out[key] = centsOrNull(row[column]);
    }
  } catch (error) {
    if (isAmountError(error)) return null;
    throw error;
  }
  return out;
}

/** The text-free rows of a committee summary file. CVG_END_DT is `YYYYMMDD`. */
export async function* parseCommitteeSummary(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CommitteeSummaryRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, COMMITTEE_SUMMARY_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const amounts = amountsOf(row, {
      line23Cents: 'FED_CAND_CMTE_CONTB',
      totalReceiptsCents: 'TTL_RECEIPTS',
      individualContributionsCents: 'INDV_CONTB',
      otherCommitteeContributionsCents: 'OTH_CMTE_CONTB',
      partyContributionsCents: 'PTY_CMTE_CONTB',
      totalDisbursementsCents: 'TTL_DISB',
    });
    const parsed =
      amounts === null
        ? null
        : CommitteeSummaryRowSchema.safeParse({
            cycle,
            committeeId: (row['CMTE_ID'] ?? '').trim(),
            line23Cents: amounts.line23Cents,
            coverageEnd: compactDateOrNull(row['CVG_END_DT'], counts),
            totalReceiptsCents: amounts.totalReceiptsCents,
            individualContributionsCents: amounts.individualContributionsCents,
            otherCommitteeContributionsCents: amounts.otherCommitteeContributionsCents,
            partyContributionsCents: amounts.partyContributionsCents,
            totalDisbursementsCents: amounts.totalDisbursementsCents,
          });
    if (parsed?.success !== true) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

/**
 * The text-free rows of a candidate summary file. The file names its committee refunds by kind;
 * `committeeRefundsCents` is Other_Committee_Refund, the refunds of other political committees'
 * contributions. Cand_Contribution and Cand_Loan are the candidate's own contributions and the
 * loans received from the candidate, as the FEC's description of the file names them (D-943).
 * Coverage_End_Date is MM/DD/YYYY. The address columns are never read.
 */
export async function* parseCandidateSummary(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CandidateSummaryRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, CANDIDATE_SUMMARY_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const amounts = amountsOf(row, {
      totalReceiptsCents: 'Total_Receipt',
      otherCommitteeContributionsCents: 'Other_Committee_Contribution',
      partyContributionsCents: 'Party_Committee_Contribution',
      committeeRefundsCents: 'Other_Committee_Refund',
      individualItemisedCents: 'Individual_Itemized_Contribution',
      individualUnitemisedCents: 'Individual_Unitemized_Contribution',
      candidateContributionsCents: 'Cand_Contribution',
      candidateLoansCents: 'Cand_Loan',
    });
    const parsed =
      amounts === null
        ? null
        : CandidateSummaryRowSchema.safeParse({
            cycle,
            candidateId: (row['Cand_Id'] ?? '').trim(),
            ...amounts,
            coverageEnd: dateOrNull(row['Coverage_End_Date'], 'MM/DD/YYYY', counts),
          });
    if (parsed?.success !== true) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

/** A cycle's `committee_summary_<yyyy>.csv`, downloaded when needed, by committee id. */
export async function loadCommitteeSummaries(
  ctx: RunContext,
  cycle: number,
): Promise<ReadonlyMap<string, CommitteeSummary>> {
  const file = `committee_summary_${String(cycle)}.csv`;
  const key = await requireDatasetFile(ctx, {
    dataset: FEC_COMMITTEE_SUMMARY_DATASET,
    edition: `${String(cycle)}-${ctx.today}`,
    file,
    url: fecBulkUrl(cycle, file),
    maxBytes: SUMMARY_MAX_BYTES,
  });
  return parseCommitteeSummaries(await openDatasetFile(ctx, key));
}

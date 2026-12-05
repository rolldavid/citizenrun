// The FEC's "any transaction from one committee to another" file, one per two-year cycle (12b 1.8):
// the spike's filing lists and the over-itemised pick read it. Only the columns of OthRow are
// kept; NAME, CITY, STATE, ZIP_CODE, EMPLOYER, OCCUPATION, MEMO_TEXT and TRAN_ID are dropped as
// each line is read (INV-75).
import { isEarmarkText } from '@citizenrun/shared/funding';
import type { RunContext } from '../../lib/runner.ts';
import {
  candidateIdOrNull,
  centsOrNull,
  columnsOf,
  dateOrNull,
  fileNumberOrNull,
  isAmountError,
  newReadCounts,
  pipeRecords,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CommitteeTxnRowSchema } from '../../money/types.ts';
import type { CommitteeTxnRow } from '../../money/types.ts';
import {
  bulkCents,
  cycleSuffix,
  fecDate,
  fileNumberOf,
  readBulkLines,
  streamBulkZip,
} from './common.ts';

export const SOURCE_IDS = ['fec-oth'] as const;

export const FEC_OTH_DATASET = 'fec-oth';

/** The 21 columns of the FEC's description page, in order (verified against the file). */
export const OTH_FIELDS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_TP',
  'TRANSACTION_PGI',
  'IMAGE_NUM',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'CITY',
  'STATE',
  'ZIP_CODE',
  'EMPLOYER',
  'OCCUPATION',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
] as const;

export type OthRow = {
  filer: string;
  amendment: string;
  reportType: string;
  transactionType: string;
  entityType: string;
  otherId: string | null;
  date: string | null;
  cents: number;
  memo: boolean;
  fileNumber: number | null;
  subId: string;
};

/** The zip of a cycle can be about 220 MB. */
const OTH_MAX_BYTES = 400_000_000;

/** The kept columns of a row, read by their positions in `columns`; null when the amount or the SUB_ID is unreadable. */
export function othRowOf(
  fields: readonly string[],
  columns: readonly string[] = OTH_FIELDS,
): OthRow | null {
  const get = (name: string): string => (fields[columns.indexOf(name)] ?? '').trim();
  const cents = bulkCents(get('TRANSACTION_AMT'));
  const subId = get('SUB_ID');
  if (cents === null || subId === '') {
    return null;
  }
  const otherId = get('OTHER_ID');
  return {
    filer: get('CMTE_ID'),
    amendment: get('AMNDT_IND'),
    reportType: get('RPT_TP'),
    transactionType: get('TRANSACTION_TP'),
    entityType: get('ENTITY_TP'),
    otherId: otherId === '' ? null : otherId,
    date: fecDate(get('TRANSACTION_DT')),
    cents,
    memo: get('MEMO_CD') === 'X',
    fileNumber: fileNumberOf(get('FILE_NUM')),
    subId,
  };
}

/** The rows of an `oth` text, line by line; for tests and the streamed reader alike. */
export function readOthLines(
  lines: AsyncIterable<string> | Iterable<string>,
  onRow: (row: OthRow) => void,
): Promise<{ rows: number; badRows: number }> {
  return readBulkLines(FEC_OTH_DATASET, lines, OTH_FIELDS.length, othRowOf, onRow);
}

/** Streams a cycle's `oth<yy>.zip` from the bucket (downloading it first when needed), row by row. */
export function streamOth(
  ctx: RunContext,
  cycle: number,
  onRow: (row: OthRow) => void,
): Promise<{ rows: number; badRows: number }> {
  return streamBulkZip(ctx, {
    dataset: FEC_OTH_DATASET,
    cycle,
    file: `oth${cycleSuffix(cycle)}.zip`,
    maxBytes: OTH_MAX_BYTES,
    expected: OTH_FIELDS.length,
    toRow: othRowOf,
    onRow,
  });
}

// ---------------------------------------------------------------------------------------------
// The money pipeline's reader of `pas2` and `oth` (PIPE-money-bulk)

/** Kept only on rows that are not earmarked and whose type is one of these (INV-75). */
const TRANSACTION_ID_TYPES: ReadonlySet<string> = new Set(['24E', '24A', '24F', '24N']);

/** The one memo type kept: the 18J memo receipt that replaces the 18G transfer. */
const KEPT_MEMO_TYPE = '18J';

const TXN_COLUMNS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_TP',
  'TRANSACTION_PGI',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
] as const;

const AMENDMENTS: ReadonlySet<string> = new Set(['N', 'A', 'T']);

export type CommitteeTxnOptions = {
  /** Counts of what was read and dropped; never a value. */
  readonly counts?: ReadCounts;
  /** Called with the SUB_ID of every row emitted (the `pas2` pass of a cycle). */
  readonly onSubId?: (subId: string) => void;
  /** Rows whose SUB_ID is here are dropped and counted as `dupSubId` (the `oth` pass). */
  readonly skipSubIds?: ReadonlySet<string>;
};

/**
 * The text-free rows of a `pas2` or `oth` text. NAME, CITY, STATE, ZIP_CODE, EMPLOYER and
 * OCCUPATION are never assigned; MEMO_TEXT is passed to the earmark test and dropped; SUB_ID is
 * read for the de-duplication of `oth` against `pas2` and never emitted. Memo rows are dropped
 * except 18J. A row with no readable committee, type, amount or file number is dropped and counted.
 */
export async function* parseCommitteeTxns(
  lines: AsyncIterable<string>,
  source: 'pas2' | 'oth',
  cycle: number,
  fields: readonly string[],
  opts: CommitteeTxnOptions = {},
): AsyncIterable<CommitteeTxnRow> {
  const counts = opts.counts ?? newReadCounts();
  const at = columnsOf(fields, TXN_COLUMNS);
  const candidateAt = fields.indexOf('CAND_ID');
  for await (const values of pipeRecords(lines, fields, counts)) {
    const type = (values[at.TRANSACTION_TP] ?? '').trim();
    const memo = (values[at.MEMO_CD] ?? '').trim() === 'X';
    if (memo && type !== KEPT_MEMO_TYPE) {
      counts.memoDropped += 1;
      continue;
    }
    const subId = (values[at.SUB_ID] ?? '').trim();
    if (subId !== '' && opts.skipSubIds?.has(subId) === true) {
      counts.dupSubId += 1;
      continue;
    }
    let amountCents: number | null;
    try {
      amountCents = centsOrNull(values[at.TRANSACTION_AMT]);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      amountCents = null;
    }
    const fileNumber = fileNumberOrNull(values[at.FILE_NUM]);
    if (amountCents === null || fileNumber === null) {
      counts.badRows += 1;
      continue;
    }
    // The memo text is read here, by the earmark test, and goes no further.
    const earmark = isEarmarkText(textOrNull(values[at.MEMO_TEXT]), null);
    const amendment = textOrNull(values[at.AMNDT_IND]);
    const otherId = textOrNull(values[at.OTHER_ID]);
    const tranId = textOrNull(values[at.TRAN_ID]);
    const parsed = CommitteeTxnRowSchema.safeParse({
      source,
      cycle,
      committeeId: (values[at.CMTE_ID] ?? '').trim(),
      reportType: textOrNull(values[at.RPT_TP]),
      amendment: amendment !== null && AMENDMENTS.has(amendment) ? amendment : null,
      electionCode: textOrNull(values[at.TRANSACTION_PGI]),
      transactionType: type,
      entityType: textOrNull(values[at.ENTITY_TP]),
      date: dateOrNull(values[at.TRANSACTION_DT], 'MMDDYYYY', counts),
      amountCents,
      otherId: otherId !== null && /^[A-Z0-9]{9}$/.test(otherId) ? otherId : null,
      candidateId: candidateAt < 0 ? null : candidateIdOrNull(values[candidateAt]),
      fileNumber,
      memo,
      earmark,
      transactionId:
        !earmark && TRANSACTION_ID_TYPES.has(type) && tranId !== null && tranId.length <= 40
          ? tranId
          : null,
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    if (subId !== '') {
      opts.onSubId?.(subId);
    }
    yield parsed.data;
  }
}

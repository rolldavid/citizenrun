// The FEC's operating expenditures file, one per two-year cycle (`fec-oppexp`; D-942 O-O). Pipe
// delimited, no header, 26 fields a line (the last empty). The readers keep ids, codes, amounts and
// dates: PURPOSE is read only by `purposeOf` in the line's own iteration; ENTITY_TP and NAME only by
// `payeeOf`, which keeps the name of an organisation alone; ZIP_CODE only for the in-memory hash
// that counts distinct individuals; CITY, STATE and MEMO_TEXT are never read (INV-75).
import { createInterface } from 'node:readline';
import { IsoDateSchema } from '@citizenrun/shared';
import { CycleSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import type { SpendingBasis, SpendingPurpose } from '@citizenrun/shared/funding';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { SpendingPurposeMap } from '../../lib/data-files-spending.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { ZipStreamError, readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import {
  columnsOf,
  committeeIdOrNull,
  dateOrNull,
  fileNumberOrNull,
  newReadCounts,
  pipeRecords,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { payeeOf } from '../../money/payees.ts';
import type { PayeeRef } from '../../money/payees.ts';
import { purposeOf } from '../../money/spending-purposes.ts';

export const SOURCE_IDS = ['fec-oppexp'] as const;

export const FEC_OPPEXP_DATASET = 'fec-oppexp';

/** The 25 columns of the FEC's description page and the empty field after the last delimiter. */
export const OPPEXP_FIELDS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_YR',
  'RPT_TP',
  'IMAGE_NUM',
  'LINE_NUM',
  'FORM_TP_CD',
  'SCHED_TP_CD',
  'NAME',
  'CITY',
  'STATE',
  'ZIP_CODE',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'TRANSACTION_PGI',
  'PURPOSE',
  'CATEGORY',
  'CATEGORY_DESC',
  'MEMO_CD',
  'MEMO_TEXT',
  'ENTITY_TP',
  'SUB_ID',
  'FILE_NUM',
  'TRAN_ID',
  'BACK_REF_TRAN_ID',
  'TRAILING_EMPTY',
] as const;

/** The zip of a cycle: `oppexp26.zip` for 2025-26. */
export function oppexpFileName(cycle: number): string {
  return `oppexp${String(cycle % 100).padStart(2, '0')}.zip`;
}

/**
 * Cents of an amount as filed: dollars with no, one or two decimals, and a leading point written
 * without its zero (`.8`, `-.5`), which gains the zero before `parseCents` reads it.
 */
export function oppexpCents(raw: string): number {
  const value = raw.trim();
  return parseCents(value.replace(/^([+-]?)\./, '$10.'));
}

const AMENDMENTS: ReadonlySet<string> = new Set(['N', 'A', 'T']);
const Code = z.string().min(1).max(20);
const Count = z.int().min(0);

/**
 * One report of the file as the bulk parse writes it (`fec_oppexp_<cycle>`): its committee, file
 * number, report year and code, amendment indicator, form and the span of its rows' dates, with
 * counts. Text-free; the raw path reads which reports the file holds, the build which ones an
 * amendment supersedes.
 */
export const OppexpFilingRowSchema = z.strictObject({
  cycle: CycleSchema,
  committeeId: FecCommitteeIdSchema,
  fileNumber: z.int().min(1).max(99_999_999),
  reportYear: z.int().min(1976).max(2100).nullable(),
  reportType: Code.nullable(),
  amendment: z.enum(['N', 'A', 'T']).nullable(),
  form: Code.nullable(),
  firstDate: IsoDateSchema.nullable(),
  lastDate: IsoDateSchema.nullable(),
  rows: Count,
  memoRows: Count,
});
export type OppexpFilingRow = z.infer<typeof OppexpFilingRowSchema>;

const FILING_COLUMNS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_YR',
  'RPT_TP',
  'FORM_TP_CD',
  'TRANSACTION_DT',
  'MEMO_CD',
  'SUB_ID',
  'FILE_NUM',
] as const;

function yearOf(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  return /^\d{4}$/.test(value) ? Number(value) : null;
}

/**
 * The reports of a cycle's file (the bulk parse, PIPE-money-bulk step 3): one row per committee and
 * file number, in file number order. A line of another field count fails the file; a line with no
 * committee id, file number or SUB_ID is a bad row; a SUB_ID seen before is counted and skipped.
 */
export async function* parseOppexpFilings(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<OppexpFilingRow> {
  const at = columnsOf(fields, FILING_COLUMNS);
  const filings = new Map<string, OppexpFilingRow>();
  const subIds = new Set<string>();
  for await (const values of pipeRecords(lines, fields, counts)) {
    const committeeId = committeeIdOrNull(values[at.CMTE_ID]);
    const fileNumber = fileNumberOrNull(values[at.FILE_NUM]);
    const subId = (values[at.SUB_ID] ?? '').trim();
    if (committeeId === null || fileNumber === null || subId === '') {
      counts.badRows += 1;
      continue;
    }
    if (subIds.has(subId)) {
      counts.dupSubId += 1;
      continue;
    }
    subIds.add(subId);
    const key = `${committeeId}|${String(fileNumber)}`;
    let filing = filings.get(key);
    if (filing === undefined) {
      const amendment = textOrNull(values[at.AMNDT_IND]);
      filing = {
        cycle,
        committeeId,
        fileNumber,
        reportYear: yearOf(values[at.RPT_YR]),
        reportType: textOrNull(values[at.RPT_TP])?.slice(0, 20) ?? null,
        amendment:
          amendment !== null && AMENDMENTS.has(amendment) ? (amendment as 'N' | 'A' | 'T') : null,
        form: textOrNull(values[at.FORM_TP_CD])?.slice(0, 20) ?? null,
        firstDate: null,
        lastDate: null,
        rows: 0,
        memoRows: 0,
      };
      filings.set(key, filing);
    }
    if ((values[at.MEMO_CD] ?? '').trim() === 'X') {
      filing.memoRows += 1;
      counts.memoDropped += 1;
      continue;
    }
    filing.rows += 1;
    const date = dateOrNull(values[at.TRANSACTION_DT], 'MM/DD/YYYY', counts);
    if (date !== null) {
      if (filing.firstDate === null || date < filing.firstDate) filing.firstDate = date;
      if (filing.lastDate === null || date > filing.lastDate) filing.lastDate = date;
    }
  }
  const sorted = [...filings.values()].sort((a, b) =>
    a.fileNumber !== b.fileNumber
      ? a.fileNumber - b.fileNumber
      : a.committeeId < b.committeeId
        ? -1
        : 1,
  );
  yield* sorted;
}

/** One payment of the file as the build reads it, in memory: no text but an organisation's name. */
export type OppexpRow = {
  readonly cycle: number;
  readonly committeeId: string;
  readonly fileNumber: number;
  readonly reportYear: number | null;
  readonly reportType: string | null;
  readonly amendment: 'N' | 'A' | 'T' | null;
  readonly date: string | null;
  readonly amountCents: number;
  /** The filed category code, or null. */
  readonly category: string | null;
  readonly purpose: SpendingPurpose;
  readonly basis: SpendingBasis;
  /** An organisation by its name as filed, or an individual's in-memory hash. */
  readonly payee: PayeeRef;
};

const ROW_COLUMNS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_YR',
  'RPT_TP',
  'NAME',
  'ZIP_CODE',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'PURPOSE',
  'CATEGORY',
  'MEMO_CD',
  'ENTITY_TP',
  'SUB_ID',
  'FILE_NUM',
] as const;

export type OppexpReadOptions = {
  /** The reviewed purpose map. */
  readonly map: SpendingPurposeMap;
  /** Only these committees' rows are read further than their committee id; all when absent. */
  readonly committees?: ReadonlySet<string>;
  readonly counts?: ReadCounts;
};

/**
 * `parseOppexp(lines, cycle, fields)`: the payments of a cycle's file. Memo rows (`MEMO_CD = X`)
 * are dropped and counted; each SUB_ID once; a line of another field count fails the file; a row
 * with no committee id, file number or readable amount is a bad row. Each row's purpose text goes
 * to `purposeOf` and its payee's name, entity code and ZIP code to `payeeOf` in its own iteration;
 * neither is yielded.
 */
export async function* parseOppexp(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  opts: OppexpReadOptions,
): AsyncIterable<OppexpRow> {
  const counts = opts.counts ?? newReadCounts();
  const at = columnsOf(fields, ROW_COLUMNS);
  const subIds = new Set<string>();
  for await (const values of pipeRecords(lines, fields, counts)) {
    const committeeId = committeeIdOrNull(values[at.CMTE_ID]);
    if (committeeId === null) {
      counts.badRows += 1;
      continue;
    }
    if (opts.committees !== undefined && !opts.committees.has(committeeId)) {
      continue;
    }
    if ((values[at.MEMO_CD] ?? '').trim() === 'X') {
      counts.memoDropped += 1;
      continue;
    }
    const subId = (values[at.SUB_ID] ?? '').trim();
    const fileNumber = fileNumberOrNull(values[at.FILE_NUM]);
    let amountCents: number | null = null;
    try {
      amountCents = oppexpCents(values[at.TRANSACTION_AMT] ?? '');
    } catch (error) {
      if (!(error instanceof AmountFormatError)) throw error;
    }
    if (subId === '' || fileNumber === null || amountCents === null) {
      counts.badRows += 1;
      continue;
    }
    if (subIds.has(subId)) {
      counts.dupSubId += 1;
      continue;
    }
    subIds.add(subId);
    const category = textOrNull(values[at.CATEGORY]);
    // The purpose text is read here, by purposeOf, and goes no further.
    const decided = purposeOf(category, textOrNull(values[at.PURPOSE]), opts.map);
    // The name, entity code and ZIP code are read here, by payeeOf, and go no further.
    const payee = payeeOf(
      textOrNull(values[at.ENTITY_TP]),
      textOrNull(values[at.NAME]),
      textOrNull(values[at.ZIP_CODE]),
    );
    const amendment = textOrNull(values[at.AMNDT_IND]);
    yield {
      cycle,
      committeeId,
      fileNumber,
      reportYear: yearOf(values[at.RPT_YR]),
      reportType: textOrNull(values[at.RPT_TP])?.slice(0, 20) ?? null,
      amendment:
        amendment !== null && AMENDMENTS.has(amendment) ? (amendment as 'N' | 'A' | 'T') : null,
      date: dateOrNull(values[at.TRANSACTION_DT], 'MM/DD/YYYY', counts),
      amountCents,
      category,
      purpose: decided.purpose,
      basis: decided.basis,
      payee,
    };
  }
}

const PURPOSE_COLUMNS = [
  'CMTE_ID',
  'TRANSACTION_AMT',
  'PURPOSE',
  'CATEGORY',
  'MEMO_CD',
  'SUB_ID',
] as const;

/**
 * Every payment's committee, category code, purpose text and amount, handed to `onRow` inside the
 * line's iteration and kept nowhere here: the draft of the purpose map tallies them in memory.
 * Memo rows are dropped and each SUB_ID is read once.
 */
export async function scanOppexpPurposes(
  lines: AsyncIterable<string>,
  fields: readonly string[],
  onRow: (row: {
    committeeId: string;
    category: string | null;
    purposeText: string | null;
    amountCents: number;
  }) => void,
  counts: ReadCounts = newReadCounts(),
): Promise<void> {
  const at = columnsOf(fields, PURPOSE_COLUMNS);
  const subIds = new Set<string>();
  for await (const values of pipeRecords(lines, fields, counts)) {
    const committeeId = committeeIdOrNull(values[at.CMTE_ID]);
    if (committeeId === null || (values[at.MEMO_CD] ?? '').trim() === 'X') {
      continue;
    }
    const subId = (values[at.SUB_ID] ?? '').trim();
    if (subId === '' || subIds.has(subId)) {
      continue;
    }
    subIds.add(subId);
    let amountCents: number;
    try {
      amountCents = oppexpCents(values[at.TRANSACTION_AMT] ?? '');
    } catch (error) {
      if (!(error instanceof AmountFormatError)) throw error;
      counts.badRows += 1;
      continue;
    }
    onRow({
      committeeId,
      category: textOrNull(values[at.CATEGORY]),
      purposeText: textOrNull(values[at.PURPOSE]),
      amountCents,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// The stored file of a cycle, as the bulk parse accepted it

const BULK_STAGE = 's07-money-bulk' as const;

/** The bucket key of the cycle's file the newest bulk output was parsed from; null when none. */
export async function storedOppexpKey(ctx: RunContext, cycle: number): Promise<string | null> {
  const meta = await readStageMeta(ctx.bucket, BULK_STAGE, 'US');
  const entry = meta?.datasets[`${FEC_OPPEXP_DATASET}@${String(cycle)}`];
  if (entry === undefined) {
    return null;
  }
  return bucketKeys.dataset(FEC_OPPEXP_DATASET, entry.edition, oppexpFileName(cycle));
}

/** Streams the lines of a stored zip's one `.txt` member to `each`; false when the object is missing. */
export async function readStoredZipLines(
  ctx: RunContext,
  key: string,
  each: (lines: AsyncIterable<string>) => Promise<void>,
): Promise<boolean> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return false;
  }
  const seen = { read: false };
  try {
    await readZipSequential(found.body, async (name, open) => {
      if (seen.read || !name.toLowerCase().endsWith('.txt')) {
        return 'skip';
      }
      seen.read = true;
      const lines = createInterface({ input: open(), crlfDelay: Infinity });
      try {
        await each(lines);
      } finally {
        lines.close();
      }
      return 'consume';
    });
  } finally {
    found.body.destroy();
  }
  if (!seen.read) {
    throw new ZipStreamError('zip_bad_signature');
  }
  return true;
}

// The FEC's electioneering-communication file (Form 9), one per two-year cycle (PIPE-money-bulk):
// each filer's calculated share of a communication's cost per candidate. The payee's name and
// address and the description are never read. The file has no file-number and no election column:
// a row carries its disbursement's image number (SB_IMAGE_NUM), `fileNumber` is null and
// `electionCode` is null; the rows are keyed by file number when present, else by image number.
import { z } from 'zod';
import {
  candidateIdOrNull,
  centsOrNull,
  committeeIdOrNull,
  dateOrNull,
  isAmountError,
  newReadCounts,
  requireColumns,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { EcRowSchema } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-ec'] as const;

export const FEC_EC_DATASET = 'fec-ec';

/**
 * An electioneering row as this file gives it: EcRowSchema with `fileNumber` nullable and the
 * disbursement's `imageNumber`, the shape the ruling on the 2026 file sets for EcRow.
 */
export const EcParsedRowSchema = EcRowSchema.extend({
  fileNumber: EcRowSchema.shape.fileNumber.nullable(),
  imageNumber: z.string().regex(/^\d{1,20}$/),
});
export type EcParsedRow = z.infer<typeof EcParsedRowSchema>;

/** The columns read. COMMUNICATION_DATE is DD-MON-YY. */
export const EC_COLUMNS = [
  'CANDIDATE_ID',
  'COMMITTEE_ID',
  'SB_IMAGE_NUM',
  'COMMUNICATION_DATE',
  'CALCULATED_CANDIDATE_SHARE',
] as const;

/** The text-free rows of an electioneering-communication file. */
export async function* parseElectioneering(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<EcParsedRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, EC_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    let amountCents: number | null;
    try {
      amountCents = centsOrNull(row['CALCULATED_CANDIDATE_SHARE']);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      amountCents = null;
    }
    const parsed = EcParsedRowSchema.safeParse({
      cycle,
      committeeId: committeeIdOrNull(row['COMMITTEE_ID']),
      candidateId: candidateIdOrNull(row['CANDIDATE_ID']),
      amountCents,
      date: dateOrNull(row['COMMUNICATION_DATE'], 'DD-MON-YY', counts),
      fileNumber: null,
      electionCode: null,
      imageNumber: (row['SB_IMAGE_NUM'] ?? '').trim(),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

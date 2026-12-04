// The FEC's candidate master file, one per two-year cycle (PIPE-money-bulk). CAND_NAME is kept on
// the row for link matching only and never reaches a bundle file; the address fields are read
// only to be dropped (INV-75).
import {
  columnsOf,
  committeeIdOrNull,
  newReadCounts,
  pipeRecords,
  textOrNull,
  yearOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CnRowSchema } from '../../money/types.ts';
import type { CnRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-cn'] as const;

export const FEC_CN_DATASET = 'fec-cn';

const COLUMNS = [
  'CAND_ID',
  'CAND_NAME',
  'CAND_ELECTION_YR',
  'CAND_OFFICE_ST',
  'CAND_OFFICE',
  'CAND_OFFICE_DISTRICT',
  'CAND_ICI',
  'CAND_STATUS',
  'CAND_PCC',
] as const;

/** A two-letter state, or null (a presidential candidate's office state is not one). */
function stateOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return /^[A-Z]{2}$/.test(value) ? value : null;
}

/** A two-digit district as filed, or null. */
function districtOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return /^\d{2}$/.test(value) ? value : null;
}

/** The rows of a `cn` text; `fields` is the dataset's verified field list. */
export async function* parseCn(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CnRow> {
  const at = columnsOf(fields, COLUMNS);
  for await (const values of pipeRecords(lines, fields, counts)) {
    const parsed = CnRowSchema.safeParse({
      cycle,
      candidateId: (values[at.CAND_ID] ?? '').trim(),
      name: (values[at.CAND_NAME] ?? '').trim(),
      electionYear: yearOrNull(values[at.CAND_ELECTION_YR]),
      officeState: stateOrNull(values[at.CAND_OFFICE_ST]),
      office: (values[at.CAND_OFFICE] ?? '').trim(),
      district: districtOrNull(values[at.CAND_OFFICE_DISTRICT]),
      incumbentChallenger: textOrNull(values[at.CAND_ICI]),
      status: textOrNull(values[at.CAND_STATUS]),
      principalCommitteeId: committeeIdOrNull(values[at.CAND_PCC]),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

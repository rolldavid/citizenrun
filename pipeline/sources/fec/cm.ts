// The FEC's committee master file, one per two-year cycle (PIPE-money-bulk): each committee's
// name as filed, designation, type, filing frequency, organisation type, connected organisation
// and candidate. The treasurer's name and the address fields are read only to be dropped (INV-75).
import {
  candidateIdOrNull,
  columnsOf,
  newReadCounts,
  pipeRecords,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CmRowSchema } from '../../money/types.ts';
import type { CmRow } from '../../money/types.ts';

export { FieldCountError } from '../../money/bulk-format.ts';

export const SOURCE_IDS = ['fec-cm'] as const;

export const FEC_CM_DATASET = 'fec-cm';

const COLUMNS = [
  'CMTE_ID',
  'CMTE_NM',
  'CMTE_DSGN',
  'CMTE_TP',
  'CMTE_FILING_FREQ',
  'ORG_TP',
  'CONNECTED_ORG_NM',
  'CAND_ID',
] as const;

const DESIGNATIONS: ReadonlySet<string> = new Set(['A', 'B', 'D', 'J', 'P', 'U']);

function designationOf(raw: string | undefined): CmRow['designation'] {
  const value = textOrNull(raw);
  return value !== null && DESIGNATIONS.has(value) ? (value as CmRow['designation']) : null;
}

/** The rows of a `cm` text; `fields` is the dataset's verified field list. */
export async function* parseCm(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CmRow> {
  const at = columnsOf(fields, COLUMNS);
  for await (const values of pipeRecords(lines, fields, counts)) {
    const parsed = CmRowSchema.safeParse({
      cycle,
      committeeId: (values[at.CMTE_ID] ?? '').trim(),
      name: (values[at.CMTE_NM] ?? '').trim(),
      designation: designationOf(values[at.CMTE_DSGN]),
      type: textOrNull(values[at.CMTE_TP]),
      filingFrequency: textOrNull(values[at.CMTE_FILING_FREQ]),
      orgType: textOrNull(values[at.ORG_TP]),
      connectedOrgName: textOrNull(values[at.CONNECTED_ORG_NM]),
      candidateId: candidateIdOrNull(values[at.CAND_ID]),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

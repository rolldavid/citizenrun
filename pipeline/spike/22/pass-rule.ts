// The machine half of spike 22's pass rule (TEST-spike-22; D-578 item 4). Pure: it parses the
// three result texts it is given. The owner's half (the 100 labels and 30 lines) is not computed.
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { WALKED } from './walk-expected.ts';

export type Verdict = { readonly result: 'pass' | 'fail' | 'pending'; readonly detail: string };
export type MachineHalf = {
  readonly agreement: Verdict;
  readonly walk: Verdict;
  readonly filings: Verdict;
};

export const AGREEMENT_MIN_PERCENT = 70; // D-100

const AgreementSchema = z.looseObject({
  label_run: z.enum(['made', 'pending']),
  two_pass_agreement: z
    .looseObject({
      measures_with_direction: z.int().min(0),
      agreeing: z.int().min(0),
    })
    .nullable(),
});

function rows(text: string): Record<string, string>[] {
  return parse<Record<string, string>>(text, { columns: true, skip_empty_lines: true });
}

function agreementVerdict(measuresJson: string | null): Verdict {
  if (measuresJson === null) return { result: 'pending', detail: 'no measures.json' };
  const parsed = AgreementSchema.parse(JSON.parse(measuresJson));
  const agreement = parsed.two_pass_agreement;
  if (
    parsed.label_run === 'pending' ||
    agreement === null ||
    agreement.measures_with_direction === 0
  ) {
    return { result: 'pending', detail: 'the label run has not been made' };
  }
  const detail = `${String(agreement.agreeing)}/${String(agreement.measures_with_direction)}`;
  return agreement.agreeing * 100 >= AGREEMENT_MIN_PERCENT * agreement.measures_with_direction
    ? { result: 'pass', detail }
    : { result: 'fail', detail };
}

function walkVerdict(walkCsv: string | null): Verdict {
  if (walkCsv === null) return { result: 'pending', detail: 'no walk.csv' };
  const walked = rows(walkCsv).filter((row) => (row['walked'] ?? '') !== '');
  const ids = walked.map((row) => row['walked'] ?? '');
  const expected = WALKED.map((row) => row.id);
  const missing = expected.filter((id) => !ids.includes(id));
  const extra = ids.filter((id, i) => !expected.includes(id) || ids.indexOf(id) !== i);
  if (missing.length > 0 || extra.length > 0) {
    return {
      result: 'fail',
      detail: [...missing.map((id) => `missing ${id}`), ...extra.map((id) => `extra ${id}`)].join(
        '; ',
      ),
    };
  }
  const mismatched = walked.filter((row) => row['result'] === 'mismatch').map((r) => r['walked']);
  if (mismatched.length > 0) return { result: 'fail', detail: mismatched.join(', ') };
  const pending = walked.filter((row) => row['result'] === 'pending').map((r) => r['walked']);
  if (pending.length > 0) return { result: 'pending', detail: pending.join(', ') };
  return { result: 'pass', detail: `${String(walked.length)} rows match` };
}

function filingsVerdict(filingsCsv: string | null): Verdict {
  if (filingsCsv === null) return { result: 'pending', detail: 'no filings.csv' };
  // The over-itemised committee's rows are recorded, never judged (`judged` false).
  const judged = rows(filingsCsv).filter((row) => row['judged'] === 'true');
  if (judged.length === 0) return { result: 'pending', detail: 'no judged filing' };
  const label = (row: Record<string, string>) =>
    `${row['committee_id'] ?? ''}/${row['file_number'] ?? ''}${row['line'] ? ` line ${row['line']}` : ''}`;
  const failed = judged.filter(
    (row) => row['result'] === 'differs' || (row['result'] ?? '').startsWith('parser_error'),
  );
  if (failed.length > 0) return { result: 'fail', detail: failed.map(label).join(', ') };
  const open = judged.filter(
    (row) => row['result'] === 'refused' || row['result'] === 'not_fetched',
  );
  if (open.length > 0) return { result: 'pending', detail: open.map(label).join(', ') };
  return { result: 'pass', detail: `${String(judged.length)} judged rows equal` };
}

export function machineHalf(input: {
  readonly measuresJson: string | null;
  readonly walkCsv: string | null;
  readonly filingsCsv: string | null;
}): MachineHalf {
  return {
    agreement: agreementVerdict(input.measuresJson),
    walk: walkVerdict(input.walkCsv),
    filings: filingsVerdict(input.filingsCsv),
  };
}

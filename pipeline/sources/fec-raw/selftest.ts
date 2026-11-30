// The reader's self-test (PIPE-fec-reader rule 7): the non-memo rows of each line type read sum, to
// the cent, to the filing's own summary line in column A.
import type { FecLineType } from './kept-fields.ts';
import type { F3XSummary, FecRow, SelfTest } from './reader.ts';

const CHECKS: readonly {
  readonly type: 'SB23' | 'SE' | 'SA11AI' | 'SA16';
  readonly line: SelfTest['line'];
  readonly summary: keyof F3XSummary;
}[] = [
  { type: 'SB23', line: '23', summary: 'line23Cents' },
  { type: 'SE', line: '24', summary: 'line24Cents' },
  { type: 'SA11AI', line: '11ai', summary: 'line11aiCents' },
  { type: 'SA16', line: '16', summary: 'line16Cents' },
];

/**
 * One check for each of SB23 (line 23), SE (24), SA11AI (11ai) and SA16 (16) that `lines` holds.
 * `noRows` is the first check whose summary is not zero and whose type has no row at all.
 */
export function selfTest(
  summary: F3XSummary,
  rows: readonly FecRow[],
  lines: readonly FecLineType[],
): { readonly checks: readonly SelfTest[]; readonly noRows: SelfTest | null } {
  const checks: SelfTest[] = [];
  let noRows: SelfTest | null = null;
  for (const check of CHECKS) {
    if (!lines.includes(check.type)) {
      continue;
    }
    const ofType = rows.filter((row) => row.type === check.type);
    let rowsCents = 0;
    for (const row of ofType) {
      if ('memo' in row && !row.memo && 'cents' in row) {
        rowsCents += row.cents;
      }
    }
    const summaryCents = summary[check.summary];
    const result: SelfTest = {
      line: check.line,
      summaryCents,
      rowsCents,
      differenceCents: rowsCents - summaryCents,
    };
    checks.push(result);
    if (noRows === null && summaryCents !== 0 && ofType.length === 0) {
      noRows = result;
    }
  }
  return { checks, noRows };
}

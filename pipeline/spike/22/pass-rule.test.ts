// TEST-spike-22: the machine half of the pass rule on fixture result files; no key and no fetch.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGREEMENT_MIN_PERCENT, machineHalf } from './pass-rule.ts';
import { WALKED } from './walk-expected.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'pass-rule');

function fixture(set: string) {
  // Made-up result files: the `zz-` prefix marks a fixture with no saved source.
  const read = (file: string) => readFileSync(join(DIR, set, `zz-${file}`), 'utf8');
  return {
    measuresJson: read('measures.json'),
    walkCsv: read('walk.csv'),
    filingsCsv: read('filings.csv'),
  };
}

function measures(agreeing: number, total: number): string {
  return JSON.stringify({
    label_run: 'made',
    two_pass_agreement: { measures_with_direction: total, agreeing, rate_bp: null },
  });
}

describe('machineHalf', () => {
  it('pass/ gives three pass', () => {
    const half = machineHalf(fixture('pass'));
    expect(half.agreement).toEqual({ result: 'pass', detail: '71/100' });
    expect(half.walk.result).toBe('pass');
    expect(half.filings.result).toBe('pass');
  });

  it('agreement-69/ fails the agreement only', () => {
    const half = machineHalf(fixture('agreement-69'));
    expect(half.agreement).toEqual({ result: 'fail', detail: '69/100' });
    expect(half.walk.result).toBe('pass');
    expect(half.filings.result).toBe('pass');
  });

  it('walk-off/ fails the walk on the row whose code value differs from its expected value', () => {
    const files = fixture('walk-off');
    expect(files.walkCsv).toContain('kind=off');
    const half = machineHalf(files);
    expect(half.walk).toEqual({ result: 'fail', detail: 'sjres41' });
    expect(half.agreement.result).toBe('pass');
    expect(half.filings.result).toBe('pass');
  });

  it('filing-cent/ fails the filings on a difference of one cent', () => {
    const half = machineHalf(fixture('filing-cent'));
    expect(half.filings.result).toBe('fail');
    expect(half.filings.detail).toContain('9000002');
    expect(half.agreement.result).toBe('pass');
    expect(half.walk.result).toBe('pass');
  });

  it('70 of 100 passes', () => {
    expect(AGREEMENT_MIN_PERCENT).toBe(70);
    const files = fixture('pass');
    expect(machineHalf({ ...files, measuresJson: measures(70, 100) }).agreement.result).toBe(
      'pass',
    );
    expect(machineHalf({ ...files, measuresJson: measures(7, 10) }).agreement.result).toBe('pass');
    expect(machineHalf({ ...files, measuresJson: measures(6, 9) }).agreement.result).toBe('fail');
  });

  it('an over-itemised row that differs is not judged', () => {
    const files = fixture('pass');
    // The pass set holds a `judged` false row that differs by $1,000.
    expect(files.filingsCsv).toMatch(/differs,false/);
    expect(machineHalf(files).filings.result).toBe('pass');
    const onlyUnjudged = files.filingsCsv
      .split('\n')
      .filter((line, i) => i === 0 || line.endsWith(',false'))
      .join('\n');
    expect(machineHalf({ ...files, filingsCsv: onlyUnjudged }).filings.result).toBe('pending');
  });

  it('missing files are pending', () => {
    const half = machineHalf({ measuresJson: null, walkCsv: null, filingsCsv: null });
    expect(half.agreement.result).toBe('pending');
    expect(half.walk.result).toBe('pending');
    expect(half.filings.result).toBe('pending');
    const pendingRun = JSON.stringify({ label_run: 'pending', two_pass_agreement: null });
    expect(machineHalf({ ...fixture('pass'), measuresJson: pendingRun }).agreement.result).toBe(
      'pending',
    );
    expect(machineHalf({ ...fixture('pass'), measuresJson: measures(0, 0) }).agreement.result).toBe(
      'pending',
    );
  });

  it('eleven walked rows fail', () => {
    const files = fixture('pass');
    const lines = files.walkCsv.split('\n');
    const eleven = lines.filter((line) => !line.startsWith(`${WALKED[0]?.id ?? ''},`)).join('\n');
    const half = machineHalf({ ...files, walkCsv: eleven });
    expect(half.walk.result).toBe('fail');
    expect(half.walk.detail).toContain('missing hr6126');
  });

  it('a pending walk row keeps the walk pending, and a refused judged filing the filings', () => {
    const files = fixture('pass');
    const pendingWalk = files.walkCsv.replace(/,match\n/, ',pending\n');
    expect(machineHalf({ ...files, walkCsv: pendingWalk }).walk.result).toBe('pending');
    const refused = files.filingsCsv.replace('100000,100000,0,4,equal,true', ',,,,refused,true');
    expect(machineHalf({ ...files, filingsCsv: refused }).filings.result).toBe('pending');
    const parserError = files.filingsCsv.replace(
      '100000,100000,0,4,equal,true',
      '100000,0,100000,0,parser_error:reader_no_rows,true',
    );
    expect(machineHalf({ ...files, filingsCsv: parserError }).filings.result).toBe('fail');
  });
});

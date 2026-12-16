import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { toCents, toIsoDate } from './amounts.ts';
import {
  FIELD_SEPARATOR,
  chunksOf,
  recordTypeOf,
  scanReceiptLines,
  splitFields,
  splitLines,
} from './lines.ts';
import type { ClassifierReceipt } from './lines.ts';
import { fieldsFor, loadFecMapping } from './mapping.ts';
import { readFiling } from './reader.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('splitLines', () => {
  it('splits on \\r\\n and \\n, keeps a final line without a newline and skips empty lines', () => {
    expect(splitLines(bytes('HDR\r\nA\n\nB\r\n\r\nC'))).toEqual([
      { n: 1, text: 'HDR' },
      { n: 2, text: 'A' },
      { n: 4, text: 'B' },
      { n: 6, text: 'C' },
    ]);
  });

  it('never splits on ASCII 28, 29 or 30, U+0085, U+2028, a form feed or a vertical tab', () => {
    const line = `A${FIELD_SEPARATOR}B\u001dC\u001eD\u0085E\u2028F\fG\vH`;
    expect(splitLines(bytes(`${line}\n`))).toEqual([{ n: 1, text: line }]);
  });

  it('removes one trailing \\r only', () => {
    expect(splitLines(bytes('A\r\r\n'))).toEqual([{ n: 1, text: 'A\r' }]);
  });
});

describe('splitFields and recordTypeOf', () => {
  it('splits on ASCII 28 only', () => {
    expect(splitFields(`SB23${FIELD_SEPARATOR}x|y,z\u001dw${FIELD_SEPARATOR}`)).toEqual([
      'SB23',
      'x|y,z\u001dw',
      '',
    ]);
  });

  it('knows the seven line types and HDR, case-insensitively', () => {
    expect(recordTypeOf(['hdr'])).toBe('HDR');
    expect(recordTypeOf(['F3XN'])).toBe('F3X');
    expect(recordTypeOf(['f3xa'])).toBe('F3X');
    expect(recordTypeOf(['F3XT'])).toBe('F3X');
    expect(recordTypeOf(['SB23'])).toBe('SB23');
    expect(recordTypeOf(['SA11AI'])).toBe('SA11AI');
    expect(recordTypeOf(['SA16'])).toBe('SA16');
    expect(recordTypeOf(['SE'])).toBe('SE');
    expect(recordTypeOf(['SA3L'])).toBe('SA3L');
    expect(recordTypeOf(['F1N'])).toBe('F1');
    expect(recordTypeOf(['F1A'])).toBe('F1');
    for (const other of ['SB21B', 'SA11C', 'SA15', 'F3LA', 'TEXT', 'F1S', '']) {
      expect(recordTypeOf([other])).toBeNull();
    }
  });
});

describe('toCents and toIsoDate', () => {
  it('parses exact cents without a float', () => {
    expect(toCents('53289529.53')).toEqual({ ok: true, cents: 5_328_952_953 });
    expect(toCents('-50')).toEqual({ ok: true, cents: -5_000 });
    expect(toCents('4.02')).toEqual({ ok: true, cents: 402 });
    expect(toCents('0.1')).toEqual({ ok: true, cents: 10 });
    expect(toCents('-0.00')).toEqual({ ok: true, cents: 0 });
    for (const bad of [
      '1,000.00',
      '10.005',
      '',
      ' 1.00',
      '1.',
      '.5',
      '1e3',
      'NaN',
      '99999999999999999999',
    ]) {
      expect(toCents(bad), bad).toEqual({ ok: false });
    }
  });

  it('reads YYYYMMDD real dates only', () => {
    expect(toIsoDate('20261020')).toBe('2026-10-20');
    expect(toIsoDate('20240229')).toBe('2024-02-29');
    expect(toIsoDate('20260231')).toBeNull();
    expect(toIsoDate('2026-10-20')).toBeNull();
    expect(toIsoDate('')).toBeNull();
  });
});

// --- The classifier hook (PIPE-money-categories): synthetic rows only (12b section 9) ---

const MAPPING = loadFecMapping(repoRoot());
const VERSION = '8.3';

function line(recordType: string, values: Readonly<Record<string, string>>): string {
  const names = fieldsFor(MAPPING, recordType, VERSION) ?? [];
  const fields = names.map((name) => values[name] ?? '');
  fields[0] = recordType;
  return fields.join(FIELD_SEPARATOR);
}

function person(n: number, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    filer_committee_id_number: 'C99999001',
    transaction_id: `FIXTURE-${String(n)}`,
    entity_type: 'IND',
    contributor_last_name: 'Person',
    contributor_first_name: `Fixture ${String(n)}`,
    contributor_city: 'Testville',
    contributor_state: 'ZZ',
    contributor_zip_code: '00000',
    contributor_employer: `FIXTURE EMPLOYER ${String(n)}`,
    contributor_occupation: `FIXTURE OCCUPATION ${String(n)}`,
    contribution_date: '20260915',
    contribution_amount: '250.00',
    ...extra,
  };
}

/** An F3X amendment with line 11(a)(i) at the rows' sum: two individuals, a memo row, a PAC's row. */
function fixtureFiling(): string {
  return [
    ['HDR', 'FEC', VERSION, 'FIXTURE', '1.0', 'FEC-1900001', '', ''].join(FIELD_SEPARATOR),
    line('F3XA', {
      filer_committee_id_number: 'C99999001',
      report_code: 'Q3',
      coverage_from_date: '20260701',
      coverage_through_date: '20260930',
      col_a_individuals_itemized: '500.00',
    }),
    line('SA11AI', person(1)),
    line('SA11AI', person(2)),
    line('SA11AI', person(3, { memo_code: 'X', contribution_amount: '10.00' })),
    line('SA11C', {
      filer_committee_id_number: 'C99999001',
      entity_type: 'PAC',
      contributor_organization_name: 'FIXTURE PAC',
      donor_committee_fec_id: 'C99999002',
      contribution_date: '20260915',
      contribution_amount: '1000.00',
    }),
    line('SB23', { filer_committee_id_number: 'C99999001', expenditure_amount: '5.00' }),
  ].join('\n');
}

const TEXTS = ['Fixture', 'FIXTURE EMPLOYER', 'FIXTURE OCCUPATION', '00000', 'FIXTURE PAC'];

describe('scanReceiptLines', () => {
  it('the hook sees the texts and the kept rows do not', async () => {
    const seen: ClassifierReceipt[] = [];
    const scan = await scanReceiptLines([bytes(fixtureFiling())], MAPPING, (receipt) => {
      seen.push(receipt);
    });
    expect(scan).toEqual({
      kind: 'ok',
      header: {
        version: VERSION,
        formType: 'F3XA',
        amendment: 'A',
        amendsFileNumber: 1_900_001,
        coverageFrom: '2026-07-01',
        coverageThrough: '2026-09-30',
      },
      counts: { lines: 7, individual: 3, organisation: 1 },
    });
    expect(seen).toEqual([
      {
        kind: 'individual',
        recordType: 'SA11AI',
        entityType: 'IND',
        memo: false,
        amountCents: 25_000,
        date: '2026-09-15',
        name: 'Person Fixture 1',
        zip: '00000',
        employer: 'FIXTURE EMPLOYER 1',
        occupation: 'FIXTURE OCCUPATION 1',
      },
      expect.objectContaining({ kind: 'individual', name: 'Person Fixture 2' }),
      expect.objectContaining({ kind: 'individual', memo: true, amountCents: 1_000 }),
      {
        kind: 'organisation',
        recordType: 'SA11C',
        memo: false,
        amountCents: 100_000,
        date: '2026-09-15',
        committeeId: 'C99999002',
      },
    ]);
    // The scan's own result and the reader's kept rows hold none of the texts.
    const kept = readFiling(bytes(fixtureFiling()), MAPPING, {
      fileNumber: 1_900_002,
      lines: ['SA11AI'],
    });
    expect(kept.kind).toBe('ok');
    for (const serialised of [JSON.stringify(scan), JSON.stringify(kept)]) {
      for (const text of TEXTS) expect(serialised).not.toContain(text);
    }
  });

  it('a line split across chunks is read as one line', async () => {
    const whole: ClassifierReceipt[] = [];
    const pieces: ClassifierReceipt[] = [];
    const filing = bytes(fixtureFiling());
    await scanReceiptLines([filing], MAPPING, (receipt) => whole.push(receipt));
    const result = await scanReceiptLines(chunksOf(filing, 7), MAPPING, (receipt) =>
      pieces.push(receipt),
    );
    expect(result.kind).toBe('ok');
    expect(whole).toHaveLength(4);
    expect(pieces).toEqual(whole);
  });

  it('an amount with three decimals stops the scan with amount_format', async () => {
    const text = fixtureFiling().replace('250.00', '250.005');
    expect(await scanReceiptLines([bytes(text)], MAPPING, () => undefined)).toEqual({
      kind: 'error',
      reason: 'amount_format',
      line: 3,
    });
  });

  it('a header of an unsupported version stops the scan', async () => {
    const text = fixtureFiling().replace(`FEC${FIELD_SEPARATOR}8.3`, `FEC${FIELD_SEPARATOR}7.0`);
    expect(await scanReceiptLines([bytes(text)], MAPPING, () => undefined)).toEqual({
      kind: 'error',
      reason: 'version_unsupported',
      line: 1,
    });
  });
});

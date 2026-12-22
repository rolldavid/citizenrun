import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { f3xLine, filingBytes, hdrLine } from './__fixtures__/zz-build-filing.ts';
import { f3Line, form3Filing, sb17Line } from './__fixtures__/zz-form3-sb17.ts';
import { loadFecMapping } from './mapping.ts';
import { scanOperatingExpenditures } from './sb17.ts';
import type { OperatingExpenditureLine } from './sb17.ts';

const MAPPING = loadFecMapping(repoRoot());

function scan(bytes: Uint8Array) {
  const lines: OperatingExpenditureLine[] = [];
  const result = scanOperatingExpenditures(bytes, MAPPING, (line) => lines.push(line));
  return { result, lines };
}

describe('the SB17 scan of a Form 3 filing', () => {
  it('hands every SB17 line to the callback and self-tests line 17 to the cent', () => {
    const { result, lines } = scan(form3Filing(MAPPING, 2_000_001));
    expect(result).toEqual({
      kind: 'ok',
      header: {
        version: '8.5',
        formType: 'F3N',
        amendment: 'N',
        reportType: 'Q3',
        coverageFrom: '2026-07-01',
        coverageThrough: '2026-09-30',
        amendsFileNumber: 2_000_001,
      },
      rows: 11,
      selfTest: { summaryCents: 692_550, rowsCents: 692_550, differenceCents: 0 },
    });
    expect(lines).toHaveLength(11);
    expect(lines[0]).toMatchObject({
      memo: false,
      amountCents: 120_000,
      date: '2026-08-01',
      category: '004',
      entityType: 'ORG',
      organisationName: 'Fixture  Media   LLC',
      personName: null,
    });
    expect(lines.filter((line) => line.memo)).toHaveLength(1);
    expect(lines.find((line) => line.personName === 'Fixture Person')?.zip).toBe('00010');
  });

  it('returns nothing of a row: the result holds no payee, purpose or memo text', () => {
    const { result } = scan(form3Filing(MAPPING));
    const text = JSON.stringify(result);
    for (const marker of ['Fixture', 'FIXTURE', 'Testville', '00001', '123 Fixture St']) {
      expect(text).not.toContain(marker);
    }
  });

  it('refuses a filing that is not a Form 3', () => {
    const bytes = filingBytes([hdrLine(), f3xLine(MAPPING)]);
    expect(scan(bytes).result).toMatchObject({ kind: 'error', reason: 'not_form3' });
  });

  it('stops at an amount with more than two decimals and at an unsupported version', () => {
    const bad = filingBytes([
      hdrLine(),
      f3Line(MAPPING),
      sb17Line(MAPPING, { expenditure_amount: '10.005', entity_type: 'ORG' }),
    ]);
    expect(scan(bad).result).toEqual({ kind: 'error', reason: 'amount_format', line: 3 });
    const old = filingBytes([hdrLine('7.0'), f3Line(MAPPING)]);
    expect(scan(old).result).toMatchObject({ kind: 'error', reason: 'version_unsupported' });
  });

  it('a filing whose rows miss line 17 reports the difference', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3Line(MAPPING, { col_a_operating_expenditures: '100.00' }),
      sb17Line(MAPPING, { expenditure_amount: '99.99', entity_type: 'ORG' }),
    ]);
    const { result } = scan(bytes);
    expect(result.kind === 'ok' ? result.selfTest.differenceCents : null).toBe(-1);
  });

  it('a blank line 17 is no figure, never zero', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3Line(MAPPING, { col_a_operating_expenditures: '' }),
      sb17Line(MAPPING, { expenditure_amount: '99.99', entity_type: 'ORG' }),
    ]);
    const { result } = scan(bytes);
    expect(result.kind === 'ok' ? result.selfTest : null).toEqual({
      summaryCents: null,
      rowsCents: 9_999,
      differenceCents: null,
    });
  });
});

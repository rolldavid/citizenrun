import { describe, expect, it } from 'vitest';
import { failureDetail } from './load-money-stage.ts';

describe('failureDetail', () => {
  it('formats line references alone when no summary is passed', () => {
    expect(
      failureDetail(2, [
        { file: 'money_receipts', line: 1 },
        { file: 'money_receipts', line: 2 },
      ]),
    ).toBe('2 failing rows: money_receipts:1, money_receipts:2');
  });

  it('formats per-file and scope/namespace counts before line references', () => {
    const detail = failureDetail(
      103,
      [
        { file: 'finance_filer_links', line: 2338 },
        { file: 'finance_filer_links', line: 2339 },
      ],
      {
        byFile: [
          { file: 'finance_filer_links', count: 60 },
          { file: 'money_person_cycles', count: 43 },
        ],
        byScopeNamespace: [
          { scope: 'CA-LAC', namespace: 'roster', count: 52 },
          { scope: 'federal', namespace: 'bioguide', count: 51 },
        ],
      },
    );
    expect(detail).toBe(
      '103 failing rows: finance_filer_links=60 money_person_cycles=43 | CA-LAC/roster=52 federal/bioguide=51 | finance_filer_links:2338, finance_filer_links:2339',
    );
  });

  it('sanitizes unexpected scope or namespace strings so person keys never leak', () => {
    const detail = failureDetail(1, [{ file: 'finance_filer_links', line: 7 }], {
      byFile: [{ file: 'finance_filer_links', count: 1 }],
      byScopeNamespace: [{ scope: 'bad scope', namespace: 'roster:jane doe', count: 1 }],
    });
    expect(detail).toBe(
      '1 failing rows: finance_filer_links=1 | unknown/other=1 | finance_filer_links:7',
    );
    expect(detail).not.toContain('jane');
    expect(detail).not.toContain('roster:');
  });
});

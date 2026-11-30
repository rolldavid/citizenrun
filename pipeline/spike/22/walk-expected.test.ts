import { describe, expect, it } from 'vitest';
import { WALKED } from './walk-expected.ts';

describe('WALKED', () => {
  it('holds the twelve walked rows, each once', () => {
    expect(WALKED.map((row) => row.id)).toEqual([
      'hr6126',
      'hres771',
      'sjres41',
      'hconres64',
      'hr1834',
      'hr1',
      'hjres35',
      'hr6500-sep',
      'hr6500-jan',
      'sjres98-discharge',
      'sjres98-point-of-order',
      'e2shb1110',
    ]);
    for (const row of WALKED) {
      expect((row.date === null) !== (row.datePrefix === null), row.id).toBe(true);
    }
  });

  it("the rows the rules decide on the saved records hold the rules' values", () => {
    const byId = new Map(WALKED.map((row) => [row.id, row]));
    for (const id of ['hconres64', 'e2shb1110']) {
      expect(byId.get(id)).toMatchObject({ storedReason: 'no_version', counted: false });
    }
    // H.R. 1's later concurrence changes no asserted field.
    expect(byId.get('hr1')).toMatchObject({ storedReason: 'not_asserted', counted: false });
  });
});

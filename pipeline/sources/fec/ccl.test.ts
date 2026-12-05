import { describe, expect, it } from 'vitest';
import { FieldCountError, newReadCounts } from '../../money/bulk-format.ts';
import {
  collect,
  fieldsOf,
  fixtureText,
  linesOf,
  streetAddressesIn,
  withShortFirstLine,
} from '../../money/bulk-test-support.ts';
import { parseCcl } from './ccl.ts';

describe('the ccl reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseCcl(linesOf(await fixtureText('ccl26.txt')), 2026, await fieldsOf('fec-ccl'), counts),
    );
    // Two lines carry a committee id where the candidate id belongs; they are dropped and counted.
    expect(rows).toHaveLength(20);
    expect(counts).toMatchObject({ lines: 22, badRows: 2 });
    // H6NJ05171|2026|2026|C00573949|H|P|259427
    expect(rows.find((row) => row.committeeId === 'C00573949')).toEqual({
      cycle: 2026,
      candidateId: 'H6NJ05171',
      candidateElectionYear: 2026,
      fecElectionYear: 2026,
      committeeId: 'C00573949',
      committeeType: 'H',
      designation: 'P',
      linkageId: '259427',
    });
    // H0AL02087|2020|2026|C00493783|H|J|259175: a joint fundraising link.
    expect(rows.find((row) => row.linkageId === '259175')).toMatchObject({
      candidateId: 'H0AL02087',
      candidateElectionYear: 2020,
      committeeId: 'C00493783',
      designation: 'J',
    });
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('ccl26.txt'));
    const error = await collect(parseCcl(linesOf(text), 2026, await fieldsOf('fec-ccl'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 7, found: 6 });
  });

  it('no street-address pattern appears in any output row', async () => {
    const rows = await collect(
      parseCcl(linesOf(await fixtureText('ccl26.txt')), 2026, await fieldsOf('fec-ccl')),
    );
    expect(streetAddressesIn(rows)).toEqual([]);
  });
});

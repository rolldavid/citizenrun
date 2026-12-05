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
import { parseWebk } from './webk.ts';

describe('the webk reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseWebk(linesOf(await fixtureText('webk26.txt')), 2026, await fieldsOf('fec-webk'), counts),
    );
    expect(rows).toHaveLength(26);
    expect(counts).toMatchObject({ lines: 26, badRows: 0, badDates: 0 });
    // C00710848|DMFI PAC|W|U|M|...|IND_EXP 10708279.13|0|0|11/23/2026
    expect(rows.find((row) => row.committeeId === 'C00710848')).toEqual({
      cycle: 2026,
      committeeId: 'C00710848',
      independentExpendituresCents: 1_070_827_913,
      coverageEnd: '2026-11-23',
    });
    // C00000935|DCCC|Y|U|M|...|IND_EXP 0|...|10/14/2026
    expect(rows.find((row) => row.committeeId === 'C00000935')).toEqual({
      cycle: 2026,
      committeeId: 'C00000935',
      independentExpendituresCents: 0,
      coverageEnd: '2026-10-14',
    });
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('webk26.txt'));
    const error = await collect(parseWebk(linesOf(text), 2026, await fieldsOf('fec-webk'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 27, found: 26 });
    expect((error as Error).message).not.toContain('HALLMARK');
  });

  it('no street-address pattern appears in any output row', async () => {
    const rows = await collect(
      parseWebk(linesOf(await fixtureText('webk26.txt')), 2026, await fieldsOf('fec-webk')),
    );
    expect(streetAddressesIn(rows)).toEqual([]);
  });
});

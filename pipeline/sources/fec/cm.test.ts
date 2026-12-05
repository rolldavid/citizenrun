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
import { parseCm } from './cm.ts';

describe('the cm reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseCm(linesOf(await fixtureText('cm26.txt')), 2026, await fieldsOf('fec-cm'), counts),
    );
    expect(rows).toHaveLength(32);
    expect(counts).toMatchObject({ lines: 32, badRows: 0 });
    // By hand from the excerpt: C00797670|...|B|Q||M|M|| (no connected organisation, no candidate).
    expect(rows.find((row) => row.committeeId === 'C00797670')).toEqual({
      cycle: 2026,
      committeeId: 'C00797670',
      name: 'AMERICAN ISRAEL PUBLIC AFFAIRS COMMITTEE POLITICAL ACTION COMMITTEE',
      designation: 'B',
      type: 'Q',
      filingFrequency: 'M',
      orgType: 'M',
      connectedOrgName: null,
      candidateId: null,
    });
    // C00573949|JOSH FOR JERSEY|...|P|H|DEM|Q||BLUE DOG VICTORY FUND|H6NJ05171
    expect(rows.find((row) => row.committeeId === 'C00573949')).toEqual({
      cycle: 2026,
      committeeId: 'C00573949',
      name: 'JOSH FOR JERSEY',
      designation: 'P',
      type: 'H',
      filingFrequency: 'Q',
      orgType: null,
      connectedOrgName: 'BLUE DOG VICTORY FUND',
      candidateId: 'H6NJ05171',
    });
    for (const id of ['C00441949', 'C00247403', 'C00799031', 'C00710848']) {
      expect(rows.some((row) => row.committeeId === id)).toBe(true);
    }
    expect(rows.filter((row) => row.designation === 'J')).toHaveLength(3);
    expect(rows.some((row) => row.type === 'Y')).toBe(true);
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('cm26.txt'));
    const error = await collect(parseCm(linesOf(text), 2026, await fieldsOf('fec-cm'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 15, found: 14 });
    expect((error as Error).message).not.toContain('HALLMARK');
    expect((error as Error).message).not.toContain('C00000059');
  });

  it('no street-address pattern appears in any output row', async () => {
    const rows = await collect(
      parseCm(linesOf(await fixtureText('cm26.txt')), 2026, await fieldsOf('fec-cm')),
    );
    expect(streetAddressesIn(rows)).toEqual([]);
    // The excerpt itself holds committee addresses: the reader drops them.
    expect(streetAddressesIn([{ text: await fixtureText('cm26.txt') }])).not.toEqual([]);
  });
});

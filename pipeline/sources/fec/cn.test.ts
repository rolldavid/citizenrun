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
import { parseCn } from './cn.ts';

describe('the cn reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseCn(linesOf(await fixtureText('cn26.txt')), 2026, await fieldsOf('fec-cn'), counts),
    );
    expect(rows).toHaveLength(26);
    expect(counts).toMatchObject({ lines: 26, badRows: 0 });
    // H6NJ05171|GOTTHEIMER, JOSH|DEM|2026|NJ|H|05|I|C|C00573949|<address>
    expect(rows.find((row) => row.candidateId === 'H6NJ05171')).toEqual({
      cycle: 2026,
      candidateId: 'H6NJ05171',
      name: 'GOTTHEIMER, JOSH',
      electionYear: 2026,
      officeState: 'NJ',
      office: 'H',
      district: '05',
      incumbentChallenger: 'I',
      status: 'C',
      principalCommitteeId: 'C00573949',
    });
    // P00001099|MARCINEK, ALOYSIUS R|IND|2028|US|P|||N| : a presidential row with no district,
    // no incumbency code and no principal committee.
    expect(rows.find((row) => row.candidateId === 'P00001099')).toMatchObject({
      officeState: 'US',
      office: 'P',
      district: null,
      incumbentChallenger: null,
      status: 'N',
      principalCommitteeId: null,
    });
    expect(rows.filter((row) => row.office === 'S').length).toBeGreaterThanOrEqual(3);
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('cn26.txt'));
    const error = await collect(parseCn(linesOf(text), 2026, await fieldsOf('fec-cn'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 15, found: 14 });
    expect((error as Error).message).not.toContain('CARL');
  });

  it('no street-address pattern appears in any output row', async () => {
    const text = await fixtureText('cn26.txt');
    const rows = await collect(parseCn(linesOf(text), 2026, await fieldsOf('fec-cn')));
    expect(streetAddressesIn(rows)).toEqual([]);
    expect(rows.some((row) => JSON.stringify(row).includes('Fixture St'))).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { HeaderMismatchError, csvRecords, newReadCounts } from '../../money/bulk-format.ts';
import {
  bodyOf,
  collect,
  fieldsOf,
  fixtureText,
  streetAddressesIn,
  withRenamedColumn,
} from '../../money/bulk-test-support.ts';
import { lobbyistFlag, parseLobbyist } from './lobbyist.ts';

async function rows(text: string, counts = newReadCounts()) {
  return collect(parseLobbyist(csvRecords(bodyOf(text), await fieldsOf('fec-lobbyist')), counts));
}

describe('the lobbyist committee reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const committees = await rows(await fixtureText('lobbyist.csv'), counts);
    expect(committees).toHaveLength(10);
    expect(counts).toMatchObject({ lines: 10, badRows: 0 });
    // ...,"C00358903","03-DEC-26","Y" and ...,"C00407080","03-DEC-26",""
    expect(committees[0]).toEqual({ committeeId: 'C00358903', isLobbyist: true });
    expect(committees.find((row) => row.committeeId === 'C00407080')).toEqual({
      committeeId: 'C00407080',
      isLobbyist: false,
    });
    expect(committees.filter((row) => row.isLobbyist)).toHaveLength(5);
  });

  it('a flag the file does not use fails the row and is counted', async () => {
    expect(lobbyistFlag('Y')).toBe(true);
    expect(lobbyistFlag('')).toBe(false);
    expect(lobbyistFlag('maybe')).toBeNull();
    const text = (await fixtureText('lobbyist.csv')).replace('"03-DEC-26","Y"', '"03-DEC-26","Q"');
    const counts = newReadCounts();
    expect(await rows(text, counts)).toHaveLength(9);
    expect(counts.badRows).toBe(1);
  });

  it('a renamed column fails the file', async () => {
    const text = withRenamedColumn(await fixtureText('lobbyist.csv'), 'Is_Lobbyist', 'Lobbyist');
    await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
    await expect(rows(text)).rejects.toMatchObject({ column: 'Is_Lobbyist' });
  });

  it('no street-address pattern appears in any output row', async () => {
    const committees = await rows(await fixtureText('lobbyist.csv'));
    expect(streetAddressesIn(committees)).toEqual([]);
    expect(JSON.stringify(committees)).not.toContain('NURSE');
  });
});

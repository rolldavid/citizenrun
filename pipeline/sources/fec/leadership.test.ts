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
import { parseLeadership } from './leadership.ts';

async function rows(text: string, counts = newReadCounts()) {
  return collect(
    parseLeadership(csvRecords(bodyOf(text), await fieldsOf('fec-leadership')), 2026, counts),
  );
}

describe('the leadership PAC reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const pacs = await rows(await fixtureText('leadership-26.csv'), counts);
    expect(pacs).toHaveLength(15);
    expect(counts).toMatchObject({ lines: 15, badRows: 0 });
    // "C00799809","1890 PAC",...: the committee id only.
    expect(pacs[0]).toEqual({ cycle: 2026, committeeId: 'C00799809' });
    for (const pac of pacs) {
      expect(Object.keys(pac)).toEqual(['cycle', 'committeeId']);
    }
  });

  it('a renamed column fails the file', async () => {
    const text = withRenamedColumn(
      await fixtureText('leadership-26.csv'),
      'Committee_Id',
      'Committee_ID',
    );
    await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
    await expect(rows(text)).rejects.toMatchObject({ column: 'Committee_Id' });
  });

  it('no street-address pattern appears in any output row', async () => {
    const pacs = await rows(await fixtureText('leadership-26.csv'));
    expect(streetAddressesIn(pacs)).toEqual([]);
    expect(JSON.stringify(pacs)).not.toContain('Fixture Person');
  });
});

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
    expect(pacs).toHaveLength(20);
    expect(counts).toMatchObject({ lines: 20, badRows: 0 });
    // "C00572123","EAGLE PAC",...,"DOLD, ROBERT",...: the committee id and the sponsor's name.
    expect(pacs[0]).toEqual({
      cycle: 2026,
      committeeId: 'C00572123',
      sponsorName: 'DOLD, ROBERT',
      sponsorCandidateId: null,
    });
    for (const pac of pacs) {
      expect(Object.keys(pac)).toEqual([
        'cycle',
        'committeeId',
        'sponsorName',
        'sponsorCandidateId',
      ]);
    }
  });

  it('the sponsor name column is read into sponsorName and an empty value is null', async () => {
    const text = await fixtureText('leadership-26.csv');
    const pacs = await rows(text);
    expect(pacs.every((pac) => pac.sponsorName !== null)).toBe(true);
    expect(pacs.find((pac) => pac.committeeId === 'C00410308')?.sponsorName).toBe('PALLONE, FRANK');
    // The same row with its sponsor emptied, and with only spaces in it.
    const emptied = text.replace('"PALLONE, FRANK"', '""').replace('"DOLD, ROBERT"', '"   "');
    const read = await rows(emptied);
    expect(read.find((pac) => pac.committeeId === 'C00410308')?.sponsorName).toBeNull();
    expect(read.find((pac) => pac.committeeId === 'C00572123')?.sponsorName).toBeNull();
    // The file has no sponsor candidate id column, so the id is always null.
    expect(read.every((pac) => pac.sponsorCandidateId === null)).toBe(true);
  });

  it('a renamed column fails the file', async () => {
    for (const column of ['Committee_Id', 'Sponsor_Name']) {
      const text = withRenamedColumn(
        await fixtureText('leadership-26.csv'),
        column,
        `${column}_Renamed`,
      );
      await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
      await expect(rows(text)).rejects.toMatchObject({ column });
    }
  });

  it('no street-address pattern appears in any output row', async () => {
    const pacs = await rows(await fixtureText('leadership-26.csv'));
    expect(streetAddressesIn(pacs)).toEqual([]);
    // Nothing but the four fields: no money column, no image link.
    expect(JSON.stringify(pacs)).not.toContain('docquery');
  });
});

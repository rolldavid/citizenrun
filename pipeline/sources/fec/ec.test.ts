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
import { EcParsedRowSchema, parseElectioneering } from './ec.ts';

async function rows(text: string, counts = newReadCounts()) {
  return collect(
    parseElectioneering(csvRecords(bodyOf(text), await fieldsOf('fec-ec')), 2026, counts),
  );
}

describe('the electioneering-communication reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const communications = await rows(await fixtureText('ec-26.csv'), counts);
    expect(communications).toHaveLength(15);
    expect(counts).toMatchObject({ lines: 15, badRows: 0, badDates: 0 });
    // "S6IA00314",...,"C30003628",...,"202609189904413874",...,"19-SEP-26",...,"833.33"
    expect(communications[0]).toEqual({
      cycle: 2026,
      committeeId: 'C30003628',
      candidateId: 'S6IA00314',
      amountCents: 83_333,
      date: '2026-09-19',
      fileNumber: null,
      electionCode: null,
      imageNumber: '202609189904413874',
    });
    // The file has no file number: every row is keyed by its image number instead.
    expect(communications.every((row) => row.fileNumber === null && row.imageNumber !== '')).toBe(
      true,
    );
  });

  it('the row schema stays strict', () => {
    expect(
      EcParsedRowSchema.safeParse({
        cycle: 2026,
        committeeId: 'C30003628',
        candidateId: 'S6IA00314',
        amountCents: 1,
        date: null,
        fileNumber: null,
        electionCode: null,
        imageNumber: '1',
        payee: 'x',
      }).success,
    ).toBe(false);
  });

  it('a renamed column fails the file', async () => {
    const text = withRenamedColumn(
      await fixtureText('ec-26.csv'),
      'CALCULATED_CANDIDATE_SHARE',
      'CANDIDATE_SHARE',
    );
    await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
    await expect(rows(text)).rejects.toMatchObject({ column: 'CALCULATED_CANDIDATE_SHARE' });
  });

  it('no street-address pattern appears in any output row', async () => {
    const text = await fixtureText('ec-26.csv');
    // The excerpt holds payee addresses; the reader drops them.
    expect(streetAddressesIn([{ text }])).not.toEqual([]);
    expect(streetAddressesIn(await rows(text))).toEqual([]);
  });
});

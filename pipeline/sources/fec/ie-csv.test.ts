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
import { parseIeNotices } from './ie-csv.ts';

async function rows(text: string, counts = newReadCounts()) {
  return collect(parseIeNotices(csvRecords(bodyOf(text), await fieldsOf('fec-ie')), 2026, counts));
}

describe('the independent-expenditure reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const notices = await rows(await fixtureText('ie-26.csv'), counts);
    expect(notices).toHaveLength(14);
    expect(counts).toMatchObject({ lines: 14, badRows: 0, badPosition: 0 });
    // United Democracy Project's first row naming H4MO01134: sup_opp S, exp_amo 12832, exp_date
    // empty, dissem_dt 02-JUL-26, file_num 1987985, amndt_ind N, tran_id EDBA80741DFD546ACB92,
    // prev_file_num empty, ele_type P.
    const udp = notices.filter((notice) => notice.spenderId === 'C00799031');
    expect(udp).toHaveLength(7);
    expect(new Set(udp.map((notice) => notice.candidateId))).toEqual(new Set(['H4MO01134']));
    expect(udp[0]).toEqual({
      cycle: 2026,
      candidateId: 'H4MO01134',
      spenderId: 'C00799031',
      position: 'support',
      amountCents: 1_283_200,
      expenditureDate: null,
      disseminationDate: '2026-07-02',
      fileNumber: 1_987_985,
      amendment: 'N',
      transactionId: 'EDBA80741DFD546ACB92',
      previousFileNumber: null,
      electionCode: 'P',
    });
    expect(notices.filter((notice) => notice.position === 'oppose')).toHaveLength(3);
  });

  it('a side other than S or O fails the row and is counted', async () => {
    const text = await fixtureText('ie-26.csv');
    const [header = '', first = '', ...rest] = text.split('\n');
    const changed = first.replace('"S","Digital', '"X","Digital');
    expect(changed).not.toBe(first);
    const counts = newReadCounts();
    const notices = await rows([header, changed, ...rest].join('\n'), counts);
    expect(notices).toHaveLength(13);
    expect(counts.badPosition).toBe(1);
  });

  it('a renamed column fails the file', async () => {
    const text = withRenamedColumn(await fixtureText('ie-26.csv'), 'sup_opp', 'support_oppose');
    await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
    await expect(rows(text)).rejects.toMatchObject({ column: 'sup_opp' });
  });

  it('no street-address pattern appears in any output row', async () => {
    const notices = await rows(await fixtureText('ie-26.csv'));
    expect(streetAddressesIn(notices)).toEqual([]);
    expect(JSON.stringify(notices)).not.toMatch(/Meta|SKDKNICKERBOCKER|Digital Advertising/);
  });
});

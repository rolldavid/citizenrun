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
import { parseCommCosts } from './comm-costs.ts';

async function rows(text: string, counts = newReadCounts()) {
  return collect(
    parseCommCosts(csvRecords(bodyOf(text), await fieldsOf('fec-comm-costs')), 2026, counts),
  );
}

describe('the communication-cost reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const costs = await rows(await fixtureText('comm-costs-26.csv'), counts);
    expect(costs).toHaveLength(15);
    expect(counts).toMatchObject({ lines: 15, badRows: 0, badDates: 0, badPosition: 0 });
    // "C70004874","AFSCME COUNCIL 13","H8PA05071",...,"20260930","0","24N",...,"O",...,
    // "F76.4135",...,"2020684": TRANSACTION_DT is YYYYMMDD in the file.
    expect(costs.find((cost) => cost.candidateId === 'H8PA05071')).toEqual({
      cycle: 2026,
      committeeId: 'C70004874',
      candidateId: 'H8PA05071',
      position: 'oppose',
      amountCents: 0,
      date: '2026-09-30',
      fileNumber: 2_020_684,
      transactionId: 'F76.4135',
      electionCode: null,
    });
    expect(costs.filter((cost) => cost.position === 'support')).toHaveLength(14);
  });

  it('a renamed column fails the file', async () => {
    const text = withRenamedColumn(
      await fixtureText('comm-costs-26.csv'),
      'SUPPORT_OPPOSE_IND',
      'SUP_OPP',
    );
    await expect(rows(text)).rejects.toBeInstanceOf(HeaderMismatchError);
    await expect(rows(text)).rejects.toMatchObject({ column: 'SUPPORT_OPPOSE_IND' });
  });

  it('no street-address pattern appears in any output row', async () => {
    const costs = await rows(await fixtureText('comm-costs-26.csv'));
    expect(streetAddressesIn(costs)).toEqual([]);
    expect(JSON.stringify(costs)).not.toMatch(/AFSCME|BOYLE|THOMPSON/);
  });
});

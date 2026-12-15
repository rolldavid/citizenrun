import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { SOURCE, SOURCE_IDS } from './dc.ts';
import { ResultsFormatError } from './types.ts';

describe('dc-boe-certified-results', () => {
  it('a terms source makes no request', async () => {
    expect(SOURCE_IDS).toEqual(['dc-boe-certified-results']);
    expect(SOURCE).toMatchObject({
      id: 'dc-boe-certified-results',
      state: 'DC',
      status: 'terms',
      resolver: 'inventory',
      certifiedLabel: null,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('no layout is known, so every file is refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\n1,2\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

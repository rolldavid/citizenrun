import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { SOURCE, SOURCE_IDS } from './ia.ts';
import { ResultsFormatError } from './types.ts';

describe('ia-sos-results', () => {
  it('a robots source makes no request', async () => {
    expect(SOURCE_IDS).toEqual(['ia-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'ia-sos-results',
      state: 'IA',
      status: 'robots',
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

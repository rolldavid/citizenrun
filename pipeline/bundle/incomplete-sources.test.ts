import { filingsReadOf } from '@citizenrun/shared';
import type { FilingsRead } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { incompleteSources } from './incomplete-sources.ts';

const WHOLE: FilingsRead = { complete: true, incomplete: null, unstated: ['0123456789abcdef'] };
const NOTHING: FilingsRead = { complete: false, incomplete: null, unstated: [] };
const LONG_AGO = '2027-01-02T05:00:00.000Z';

describe('what an edition says of the read of a source', () => {
  const said = async (
    snapshot: 'full' | 'none',
    read: { proven: FilingsRead; cut: number },
  ): Promise<FilingsRead> => {
    const ctx = { bucket: createMemoryBucket(), log: captureLogger().log, today: '2027-01-09' };
    const written = { source: 'zz-list', state: 'ZZ', snapshot };
    const { checks } = await incompleteSources(ctx, [written], [read]);
    return filingsReadOf(checks, 'zz-list', 'ZZ');
  };
  const partly: FilingsRead = { ...NOTHING, incomplete: { since: LONG_AGO, bad_rows: 20 } };

  it('is what the read proves for a complete list', async () => {
    expect(await said('full', { proven: WHOLE, cut: 0 })).toEqual(WHOLE);
    expect(await said('full', { proven: partly, cut: 0 })).toEqual(partly);
  });

  it('is only since when it lasts for one with rows left out, and how many rows that is', async () => {
    expect(await said('none', { proven: WHOLE, cut: 2 })).toEqual({
      ...NOTHING,
      incomplete: { since: '2027-01-09T00:00:00.000Z', bad_rows: 2 },
    });
    // The rows that could not be read count too, from the day that began.
    expect(await said('none', { proven: partly, cut: 2 })).toEqual({
      ...NOTHING,
      incomplete: { since: LONG_AGO, bad_rows: 22 },
    });
  });

  it('is nothing for the older rows of a state that fell back', async () => {
    expect(await said('none', { proven: WHOLE, cut: 0 })).toEqual(NOTHING);
  });
});

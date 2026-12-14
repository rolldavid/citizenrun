import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { SOURCE, SOURCE_IDS } from './ar.ts';
import { ResultsFormatError } from './types.ts';

describe('ar-sos-results', () => {
  it('a host the fetcher cannot read is robots, read through the inventory', () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'ar-sos-results',
      state: 'AR',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
  });

  it('a robots source makes no request', async () => {
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
    await expect(SOURCE.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('every export is refused until a layout is known', async () => {
    // zz: a made-up header row; no layout of the host's files is known.
    const raw = new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n');
    await expect(SOURCE.parse(raw, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});

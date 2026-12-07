import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { ResultsFormatError } from './types.ts';
import { SOURCE, SOURCE_IDS } from './wi.ts';

describe('wi-wec-results', () => {
  it('follows the register: a challenged host is robots, read through the inventory', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    const entry = (await loadSources()).find((e) => e.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'WI', results_host: true, election_night_reads: false });
    expect(entry?.notes ?? '').toMatch(/^Host challenged the check/u);
    expect(entry?.certified_label).toBeUndefined();
    expect(SOURCE).toMatchObject({
      state: 'WI',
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
    await expect(SOURCE.fetchDate(ctx, '2025-04-01', null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('an unknown header throws ResultsFormatError', async () => {
    // zz: a made-up header row; no layout of the host's spreadsheets is known.
    const raw = new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n');
    await expect(SOURCE.parse(raw, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});

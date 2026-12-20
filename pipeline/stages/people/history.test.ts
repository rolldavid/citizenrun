import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it, describe, expect } from 'vitest';
import { s09Context, scriptFetcher, zzStatewideRef } from '../../__fixtures__/s09/zz-s09.ts';
import {
  CONGRESS_HISTORY_DATASET,
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_HISTORICAL_URL,
  LEGISLATORS_YAML_URL,
} from '../../sources/congress-terms.ts';
import { readEditionRecord } from '../../sources/dataset.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { serviceHistory } from './history.ts';

const refs = [
  {
    ...zzStatewideRef('senate-class-1', 'us-senate'),
    origin: 's02-known' as const,
    jurisdiction_key: 'state:FL',
  },
];

describe('dated Congress input to the people stage', () => {
  it('reads both files just once, retaining the records lookup path, credits and the same identities on rerun', async () => {
    const bucket = createMemoryBucket();
    const fixture = async (name: string) =>
      (
        await readFile(
          join(import.meta.dirname, '__fixtures__', 'history', 'zz-legislators-' + name + '.yaml'),
          'utf8',
        )
      ).replaceAll('state: ZZ', 'state: FL');
    const current = await fixture('current'),
      historical = await fixture('historical');
    const fetcher = scriptFetcher(bucket, (req) => ({
      body: req.url === LEGISLATORS_YAML_URL ? current : historical,
      contentType: 'text/yaml',
    }));
    const ctx = s09Context(bucket, fetcher),
      datasets = {};
    const first = await serviceHistory(ctx, 'FL', refs, [], datasets);
    expect(first?.pastMembers.map((m) => m.bioguide)).toContain('Z000103');
    expect(first?.overlap.size).toBe(0);
    expect(await serviceHistory(ctx, 'FL', refs, [], datasets)).toEqual(first);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([
      LEGISLATORS_YAML_URL,
      LEGISLATORS_HISTORICAL_URL,
    ]);
    expect(datasets).toMatchObject({
      [CONGRESS_HISTORY_DATASET]: { source_url: LEGISLATORS_HISTORICAL_URL },
      [CONGRESS_TERMS_DATASET]: { source_url: LEGISLATORS_YAML_URL },
    });
    expect(
      (await readEditionRecord(ctx, CONGRESS_TERMS_DATASET, ctx.today))?.files.map((f) => f.name),
    ).toEqual(['legislators-current.yaml', 'legislators-historical.yaml']);
  });
  it('does not retry a refused first load for each state or require a network request for local-only inventory', async () => {
    const bucket = createMemoryBucket(),
      fetcher = scriptFetcher(bucket, () => ({ kind: 'disallowed', reason: 'blocked_host' })),
      ctx = s09Context(bucket, fetcher);
    expect(await serviceHistory(ctx, 'FL', [], [], {})).toBeUndefined();
    expect(fetcher.requests).toHaveLength(0);
    for (let n = 0; n < 2; n++)
      expect((await serviceHistory(ctx, 'FL', refs, [], {}))?.pastMembers).toEqual([]);
    expect(fetcher.requests).toHaveLength(1);
  });
});

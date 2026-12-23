import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NV_SCHOOL_WEBSITES,
  NV_SCHOOL_WEBSITES_URL,
  officialNvSchoolUrl,
  parseNvSchoolWebsites,
  readNvSchoolWebsites,
} from './nv-school-websites.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="col">
  <div class="header">County School Districts Websites</div>
  <div class="list">
    <ul>
      <li><a href="http://www.meadowschools.org/home">Meadow County School District (external link)</a></li>
      <li><a href="https://www.pinecrestsd.net/">Pinecrest County School District (external link)</a></li>
      <li><a href="https://facebook.com/bad">Oakridge County School District (external link)</a></li>
    </ul>
  </div>
</div>
</body></html>`;

describe('Nevada DOE county school district websites', () => {
  it('parses district names and root https websites while rejecting social and state hosts', () => {
    const res = parseNvSchoolWebsites(SAMPLE_HTML, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      ['Meadow County School District', 'Meadow County', 'https://www.meadowschools.org/'],
      ['Pinecrest County School District', 'Pinecrest County', 'https://www.pinecrestsd.net/'],
    ]);
    expect(officialNvSchoolUrl('https://doe.nv.gov/other')).toBeNull();
  });

  it('fetches via RunContext and returns format when heading is missing', async () => {
    expect(parseNvSchoolWebsites('<html><body>Empty</body></html>', '2026-12-22')).toEqual({
      kind: 'format',
      directory: NV_SCHOOL_WEBSITES.key,
      url: NV_SCHOOL_WEBSITES_URL,
    });
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [NV_SCHOOL_WEBSITES_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-22T12:00:00Z'),
    });
    const res = await readNvSchoolWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') expect(res.rows).toHaveLength(2);
  });
});

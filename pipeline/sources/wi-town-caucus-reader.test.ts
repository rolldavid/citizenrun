import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readWiTownCaucus, WI_TOWN_CAUCUS_KEY } from './wi-town-caucus.ts';

const TEST_PAGE = {
  url: 'https://tn.siren.wi.gov/elections/',
  expectedUnit: { kind: 'town' as const, name: 'Siren', county: 'Burnett' },
};

describe('readWiTownCaucus live directory reader', () => {
  it('reads caucus notices and minutes in January without seating nominees as incumbents', async () => {
    const html = `
      <html><body>
        <h1>Town of Siren, Burnett County - Notice of 2027 Town Caucus</h1>
        <p>The annual Town Caucus will be held on January 14, 2027 at 6:00 p.m. at Siren Town Hall.</p>
        <p>Offices to be nominated: Town Board Chairperson, Town Supervisor 1, Town Clerk.</p>
        <h2>Caucus Minutes</h2>
        <p>Alex Fixture was nominated for Town Board Chairperson</p>
        <p>Jordan Sample was nominated for Town Supervisor 1</p>
      </body></html>
    `;
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [TEST_PAGE.url]: { body: html, contentType: 'text/html' },
      }),
      now: new Date('2027-01-15T12:00:00Z'),
    });

    const read = await readWiTownCaucus(ctx, { pages: [TEST_PAGE], targetYear: 2027 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(WI_TOWN_CAUCUS_KEY);
    // Caucus nominees are filed candidates for April, NEVER seated incumbents.
    expect(read.rows).toEqual([]);
    expect(read.counts.documents).toBe(1);
    expect(read.unreadLines[0]).toContain('caucus notice 2027-01-14');
    expect(read.unreadLines[0]).toContain('2 filed nominees');
  });

  it('holds April canvassed winners before the third Tuesday in April and seats them on term start', async () => {
    const html = `
      <html><body>
        <h1>Town of Siren, Burnett County - Official Canvass Spring Election Results 2027</h1>
        <p>Town Board Chairperson</p>
        <p>Alex Fixture - 214 votes (Elected)</p>
        <p>Morgan Example - 180 votes</p>
      </body></html>
    `;
    // 2027 third Tuesday in April is 2027-04-20.
    const bucket1 = createMemoryBucket();
    const beforeTermStart = fixtureContext({
      bucket: bucket1,
      fetcher: fakeFetcher(bucket1, {
        [TEST_PAGE.url]: { body: html, contentType: 'text/html' },
      }),
      now: new Date('2027-04-12T12:00:00Z'),
    });
    const earlyRead = await readWiTownCaucus(beforeTermStart, {
      pages: [TEST_PAGE],
      targetYear: 2027,
    });
    expect(earlyRead.kind).toBe('ok');
    if (earlyRead.kind === 'ok') {
      expect(earlyRead.rows).toEqual([]);
    }

    const bucket2 = createMemoryBucket();
    const onTermStart = fixtureContext({
      bucket: bucket2,
      fetcher: fakeFetcher(bucket2, {
        [TEST_PAGE.url]: { body: html, contentType: 'text/html' },
      }),
      now: new Date('2027-04-20T12:00:00Z'),
    });
    const seatedRead = await readWiTownCaucus(onTermStart, {
      pages: [TEST_PAGE],
      targetYear: 2027,
    });
    expect(seatedRead.kind).toBe('ok');
    if (seatedRead.kind !== 'ok') return;
    expect(seatedRead.rows).toHaveLength(1);
    expect(seatedRead.rows[0]?.holder?.full).toBe('Alex Fixture');
    expect(seatedRead.rows[0]?.officeTitle).toBe('Town Board Chairperson');
    expect(seatedRead.rows[0]?.termStart).toBe('2027-04-20');
  });

  it('returns an empty ok read without fetching outside caucus and spring result windows', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2027-08-15T12:00:00Z'),
    });
    const read = await readWiTownCaucus(ctx, { pages: [TEST_PAGE], targetYear: 2027 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toEqual([]);
    expect(read.counts.documents).toBe(0);
  });
});

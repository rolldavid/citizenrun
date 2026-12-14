import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { OH_DIRECTORY_PAGE, fetchOrMirror, parseBoardsDirectory, readOhioBoards } from './oh.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'oh');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const STAMP = '20260224161453';
const CAPTURE = `https://web.archive.org/web/${STAMP}id_/${OH_DIRECTORY_PAGE}`;
const AVAILABLE = `https://archive.org/wayback/available?${new URLSearchParams({ url: OH_DIRECTORY_PAGE }).toString()}`;
const availableBody = JSON.stringify({
  url: OH_DIRECTORY_PAGE,
  archived_snapshots: {
    closest: {
      status: '200',
      available: true,
      url: `http://web.archive.org/web/${STAMP}/${OH_DIRECTORY_PAGE}`,
      timestamp: STAMP,
    },
  },
});

async function savedPage(): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, 'county-boards-of-elections-directory.html'))).bytes;
}

describe('parseBoardsDirectory', () => {
  it('reads each county board with the link to its own site', async () => {
    const { rows, unread } = parseBoardsDirectory(Buffer.from(await savedPage()).toString('utf8'), {
      sourceUrl: CAPTURE,
      readOn: '2026-12-14',
      asOf: '2026-02-24',
    });
    expect(rows.map((row) => [row.unit.name, row.officeTitle, row.officePage])).toEqual([
      ['Adams', 'Board of Elections', 'https://www.boe.ohio.gov/adams/'],
      ['Allen', 'Board of Elections', 'https://www.allen.boe.ohio.gov/'],
      ['Butler', 'Board of Elections', 'https://elections.bcohio.gov/'],
      ['Cuyahoga', 'Board of Elections', 'https://boe.cuyahogacounty.gov'],
    ]);
    expect(unread).toEqual([]);
    expect(rows[0]).toMatchObject({
      directory: 'oh-sos-county-boards-of-elections',
      unit: { state: 'OH', name: 'Adams', kind: 'county', county: null },
      holder: null,
      quote: 'Adams County Website: www.boe.ohio.gov/adams',
      sourceUrl: CAPTURE,
      asOf: '2026-02-24',
    });
  });

  it('never lets an address, phone, fax or email into a row', async () => {
    const html = Buffer.from(await savedPage()).toString('utf8');
    expect(html).toMatch(/1 Example St\./u);
    const text = JSON.stringify(
      parseBoardsDirectory(html, { sourceUrl: CAPTURE, readOn: '2026-12-14', asOf: null }),
    );
    expect(text).not.toMatch(/Example St|555|Office Hours|E-mail|google\.com|sosforms/u);
  });
});

describe('readOhioBoards', () => {
  it('reads the live page when the host answers', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [OH_DIRECTORY_PAGE]: { body: await savedPage(), contentType: 'text/html' },
    });
    const read = await readOhioBoards(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => req.url)).toEqual([OH_DIRECTORY_PAGE]);
    expect(read).toMatchObject({ kind: 'ok', counts: { documents: 1, rows: 4, holders: 0 } });
    if (read.kind !== 'ok') return;
    expect(read.rows[0]).toMatchObject({ sourceUrl: OH_DIRECTORY_PAGE, asOf: null });
  });

  it("reads the archive's latest capture when the host challenges, citing the capture", async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [OH_DIRECTORY_PAGE]: { kind: 'challenge', status: 403 },
      [AVAILABLE]: { body: availableBody, contentType: 'application/json' },
      // The archive stores some text captures gzip-encoded with no header.
      [CAPTURE]: { body: gzipSync(await savedPage()), contentType: 'text/html' },
    });
    const read = await readOhioBoards(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class])).toEqual([
      [OH_DIRECTORY_PAGE, 'adapter'],
      [AVAILABLE, 'api'],
      [CAPTURE, 'adapter'],
    ]);
    expect(read).toMatchObject({ kind: 'ok', counts: { rows: 4 } });
    if (read.kind !== 'ok') return;
    expect(read.rows.every((row) => row.sourceUrl === CAPTURE && row.asOf === '2026-02-24')).toBe(
      true,
    );
  });

  it('keeps the refusal when the archive has no capture', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [OH_DIRECTORY_PAGE]: { kind: 'challenge', status: 403 },
      [AVAILABLE]: {
        body: JSON.stringify({ url: OH_DIRECTORY_PAGE, archived_snapshots: {} }),
        contentType: 'application/json',
      },
    });
    expect(await readOhioBoards(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'refused',
      directory: 'oh-sos-county-boards-of-elections',
      url: OH_DIRECTORY_PAGE,
      status: 403,
    });
  });

  it('asks the archive only for a refusal, not for a network error', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {});
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const mirrored = await fetchOrMirror(ctx, OH_DIRECTORY_PAGE, {
      class: 'adapter',
      maxBytes: 1000,
      state: 'OH',
    });
    expect(mirrored).toEqual({
      body: { kind: 'fetch_error', url: OH_DIRECTORY_PAGE },
      capture: null,
    });
    expect(fetcher.requests).toHaveLength(1);
  });
});

import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AR_ADE_DISTRICTS_URL,
  AR_ADE_SCHOOL_BOARDS,
  buildArDetailUrl,
  parseArDistrictIndex,
  parseArSchoolBoardDetail,
  readArAdeSchoolBoards,
} from './ar-ade-school-boards.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<
    Record<string, { readonly status?: number; readonly body: string } | 'challenge'>
  >,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const ans = responses[req.url];
      if (ans === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if (ans === 'challenge') return { kind: 'challenge', status: 403 };
      const status = ans.status ?? 200;
      const bytes = new TextEncoder().encode(ans.body);
      const result = await consumer(Readable.from([bytes]), {
        status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

const SAMPLE_INDEX_HTML = `<!doctype html>
<html>
<body>
  <a href="/Districts/Detail/0401000?FY=36">BENTONVILLE SCHOOL DISTRICT</a>
  <a href="/Districts/Detail/4702000?FY=36">BLYTHEVILLE SCHOOL DISTRICT</a>
  <a href="/Districts/Detail/6040700?FY=36">LISA ACADEMY PUBLIC CHARTER</a>
  <a href="/Districts/Detail/7203000?FY=36">FAYETTEVILLE SCHOOL DISTRICT</a>
</body>
</html>`;

const BENTONVILLE_DETAIL_HTML = `<!doctype html>
<html>
<body>
  <h1>Bentonville School District</h1>
  <table>
    <tr><th>County</th><td>Benton County</td></tr>
    <tr><th>Zoned Status</th><td>Zoned</td></tr>
    <tr><th>School Board Members</th><td>
      <ul>
        <li>Eric White - President - Zone 1 (eric@bentonvillek12.org, 479-555-0101)</li>
        <li>Kelly Carlson - Vice President - Zone 2</li>
        <li>Jennifer Faddis - Secretary - Zone 3</li>
        <li>Joe Quinn - Zone 4</li>
        <li>Tatum Harris - Zone 5</li>
        <li>Willie Cowgur - Zone 6</li>
        <li>Matthew Burgess - At-Large</li>
        <li>Debbie Jones - Superintendent</li>
      </ul>
    </td></tr>
  </table>
</body>
</html>`;

const OVERSIZED_DETAIL_HTML = `<!doctype html>
<html>
<body>
  <h1>Fayetteville School District</h1>
  <table>
    <tr><th>County</th><td>Washington</td></tr>
    <tr><th>Zoned Status</th><td>Mixed</td></tr>
    <tr><th>School Board Members</th><td>
      Alice Alpha<br/>Bob Bravo<br/>Carol Charlie<br/>Dan Delta<br/>Eve Echo<br/>
      Frank Foxtrot<br/>Grace Golf<br/>Henry Hotel<br/>Irene India<br/>Jack Juliet
    </td></tr>
  </table>
</body>
</html>`;

describe('Arkansas ADE My School Info school boards reader', () => {
  it('discovers public school districts from index HTML and excludes charter schools', () => {
    const targets = parseArDistrictIndex(SAMPLE_INDEX_HTML);
    expect(targets).toEqual([
      { lea: '0401000', name: 'Bentonville School District' },
      { lea: '4702000', name: 'Blytheville School District' },
      { lea: '7203000', name: 'Fayetteville School District' },
    ]);
  });

  it('parses board members, roles, zones, and statutory odd board size while stripping staff and PII', () => {
    const parsed = parseArSchoolBoardDetail(BENTONVILLE_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('0401000', 36),
      readOn: '2026-12-24',
      fiscalYear: 36,
    });

    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows[0]?.bodySize).toBe(7);
    expect(parsed.rows[0]?.electedFrom).toBe('Zoned');
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'AR',
      name: 'Bentonville School District',
      kind: 'school_district',
      county: 'Benton',
    });
    expect(parsed.rows[0]?.asOf).toBe('2026-06-30');

    const eric = parsed.rows.find((r) => r.holder?.full === 'Eric White');
    expect(eric?.role).toBe('President');
    expect(eric?.seat).toBe('Zone 1');

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Debbie Jones');
    expect(serialized).not.toContain('bentonvillek12.org');
    expect(serialized).not.toContain('555-0101');
  });

  it('holds oversized boards above nine members and districts under state control', () => {
    const oversized = parseArSchoolBoardDetail(OVERSIZED_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('7203000', 36),
      readOn: '2026-12-24',
      fiscalYear: 36,
    });
    expect(oversized.rows).toEqual([]);
    expect(oversized.unread[0]).toContain('oversized board');

    const stateControlled = parseArSchoolBoardDetail(BENTONVILLE_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('4702000', 36),
      readOn: '2026-12-24',
      fiscalYear: 36,
      districtName: 'Blytheville School District',
    });
    expect(stateControlled.rows).toEqual([]);
    expect(stateControlled.unread[0]).toContain('state control');
  });

  it('streams index and detail pages strictly in memory without bucket writes', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [AR_ADE_DISTRICTS_URL]: { body: SAMPLE_INDEX_HTML },
      [buildArDetailUrl('0401000', 36)]: { body: BENTONVILLE_DETAIL_HTML },
      [buildArDetailUrl('7203000', 36)]: { body: OVERSIZED_DETAIL_HTML },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const result = await readArAdeSchoolBoards(ctx, { fiscalYear: 36 });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(AR_ADE_SCHOOL_BOARDS.key);
    expect(result.rows).toHaveLength(7);
    expect(result.counts.documents).toBe(3);
    expect(result.unreadLines.some((l) => l.includes('Blytheville'))).toBe(true);
    expect(result.unreadLines.some((l) => l.includes('Fayetteville'))).toBe(true);
    // Blytheville detail page must never be fetched because it is held at index stage.
    expect(fetcher.streamRequests.map((r) => r.url)).not.toContain(buildArDetailUrl('4702000', 36));
    expect(fetcher.streamRequests.every((r) => r.transientStream === true)).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });
});

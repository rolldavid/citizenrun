import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { AR_SCHOOL_DISTRICTS } from './ar-school-districts.ts';
import {
  AR_ADE_DISTRICTS_URL,
  AR_ADE_SCHOOL_BOARDS,
  AR_DISTRICT_TARGETS,
  PRIMARY_FY_PROBE_LIMIT,
  arCurrentFiscalYear,
  arFiscalYearAsOf,
  buildArDetailUrl,
  parseArDistrictIndex,
  parseArSchoolBoardDetail,
  readArAdeSchoolBoards,
} from './ar-ade-school-boards.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ar-ade-school-boards');

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), 'utf8');
}

const BENTONVILLE_FY36_HTML = readFixture('0401000-fy36.html');
const BENTONVILLE_FY37_HTML = readFixture('0401000-fy37.html');
const HOT_SPRINGS_FY36_HTML = readFixture('2603000-fy36.html');
const HARMONY_GROVE_FY36_HTML = readFixture('5205000-fy36.html');

type FakeResponse =
  { readonly status?: number; readonly body: string } | 'challenge' | 'daily_cap' | 'error';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, FakeResponse>>,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const ans = responses[req.url];
      if (ans === undefined || ans === 'error') {
        return { kind: 'error', status: 500, reason: 'http_status' };
      }
      if (ans === 'challenge') return { kind: 'challenge', status: 403 };
      if (ans === 'daily_cap') return { kind: 'disallowed', reason: 'daily_cap' };
      const status = ans.status ?? 200;
      const bytes = new TextEncoder().encode(ans.body);
      const result = await consumer(Readable.from([bytes]), {
        status,
        contentType: 'text/html; charset=utf-8',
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

const ROLES_AND_PII_DETAIL_HTML = `<!doctype html>
<html>
<body>
  <h1>Bentonville School District</h1>
  <table>
    <tr><th>County</th><td>Benton County</td></tr>
    <tr><th>Zoned Status</th><td>Zoned</td></tr>
    <tr><th>School Board Members</th><td>
      <ul>
        <li>Eric White - President - Zone 1 (eric@bentonvillek12.org, 479-555-0101, 500 Tiger Blvd)</li>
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

const NINE_MEMBER_DETAIL_HTML = `<!doctype html>
<html>
<body>
  <h1 class="text-blue">Little Rock School District</h1>
  <table>
    <tr><td class="cell-cat">County</td><td class="cell-var">Pulaski</td></tr>
    <tr><td class="cell-cat">School Board Members</td><td class="cell-var">
      <span>Greg Adams</span><br />
      <span>Osyrus Bolly</span><br />
      <span>Evelyn Callaway</span><br />
      <span>Vicki Hatter</span><br />
      <span>Norma Johnson</span><br />
      <span>Michael Mason</span><br />
      <span>Tony Rose</span><br />
      <span>Anna Strong</span><br />
      <span>Joyce Wesley</span><br />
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
  it('grounds all 233 operating regular Arkansas public school district LEA codes', () => {
    expect(AR_SCHOOL_DISTRICTS).toHaveLength(233);
    expect(AR_DISTRICT_TARGETS).toHaveLength(233);
    const leas = new Set(AR_SCHOOL_DISTRICTS.map((d) => d.lea));
    expect(leas.size).toBe(233);
    for (const d of AR_SCHOOL_DISTRICTS) {
      expect(d.lea).toMatch(/^\d{7}$/);
      expect(d.ncesId).toMatch(/^05\d{5}$/);
      expect(d.name).toMatch(/School District/i);
    }
    expect(leas.has('0401000')).toBe(true);
    expect(leas.has('6001000')).toBe(true);
    expect(leas.has('5205000')).toBe(true);
  });

  it('ships valid zero-PII official HTML fixtures matching their .meta.json sidecars', () => {
    const names = [
      '0401000-fy36.html',
      '0401000-fy37.html',
      '2603000-fy36.html',
      '5205000-fy36.html',
    ];
    for (const name of names) {
      const htmlPath = join(FIXTURES_DIR, name);
      const bytes = readFileSync(htmlPath);
      const text = bytes.toString('utf8');
      const meta = JSON.parse(readFileSync(`${htmlPath}.meta.json`, 'utf8')) as {
        url: string;
        fetchedAt: string;
        sha256: string;
        originalSha256: string;
        contentType: string;
        transformations: string[];
      };
      expect(meta.url).toMatch(
        /^https:\/\/myschoolinfo\.arkansas\.gov\/Districts\/Detail\/\d{7}\?FY=3[67]$/,
      );
      expect(meta.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(meta.transformations.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      expect(text).not.toMatch(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/);
      expect(text).not.toMatch(/\bP\.?\s*O\.?\s*Box\s+\d+\b/i);
    }
  });

  it('maps Arkansas fiscal years to school-year dates accurately', () => {
    expect(arCurrentFiscalYear('2026-06-30')).toBe(36);
    expect(arCurrentFiscalYear('2026-07-01')).toBe(37);
    expect(arCurrentFiscalYear('2026-12-27')).toBe(37);
    expect(arCurrentFiscalYear('2027-03-15')).toBe(37);
    expect(arFiscalYearAsOf(36)).toBe('2026-06-30');
    expect(arFiscalYearAsOf(37)).toBe('2027-06-30');
    expect(arFiscalYearAsOf(36, '2026-12-27')).toBe('2026-06-30');
    expect(arFiscalYearAsOf(37, '2026-12-27')).toBeNull();
  });

  it('parses real official Bentonville FY=36 HTML, ignoring login h1 and COMPARING badge', () => {
    const parsed = parseArSchoolBoardDetail(BENTONVILLE_FY36_HTML, {
      sourceUrl: buildArDetailUrl('0401000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });

    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'AR',
      name: 'Bentonville School District',
      kind: 'school_district',
      county: 'Benton',
    });
    expect(parsed.rows[0]?.bodySize).toBe(7);
    expect(parsed.rows[0]?.electedFrom).toBeNull();
    expect(parsed.rows[0]?.asOf).toBe('2026-06-30');
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Becky Guthrie',
      'Jennifer Faddis',
      'Jeremy Farmer',
      'Joel Dunning',
      'Kelly Carlson',
      'Tatum Aicklen',
      'Willie Cowgur',
    ]);
  });

  it('parses real official Hot Springs FY=36 six-member board with bodySize null', () => {
    const parsed = parseArSchoolBoardDetail(HOT_SPRINGS_FY36_HTML, {
      sourceUrl: buildArDetailUrl('2603000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });

    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'AR',
      name: 'Hot Springs School District',
      kind: 'school_district',
      county: 'Garland',
    });
    expect(parsed.rows[0]?.bodySize).toBeNull();
    expect(parsed.rows[0]?.asOf).toBe('2026-06-30');
    expect(parsed.rows.map((r) => r.holder?.full)).toContain('Barbara Ellis-Erby');
  });

  it('disambiguates real official Harmony Grove (Ouachita) HTML into canonical name + county', () => {
    const parsed = parseArSchoolBoardDetail(HARMONY_GROVE_FY36_HTML, {
      sourceUrl: buildArDetailUrl('5205000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });

    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'AR',
      name: 'Harmony Grove School District',
      kind: 'school_district',
      county: 'Ouachita',
    });
    expect(parsed.rows[0]?.bodySize).toBe(7);
  });

  it('returns zero rows on real official FY=37 No data page', () => {
    const parsed = parseArSchoolBoardDetail(BENTONVILLE_FY37_HTML, {
      sourceUrl: buildArDetailUrl('0401000', 37),
      readOn: '2026-12-27',
      fiscalYear: 37,
    });
    expect(parsed.rows).toEqual([]);
    expect(parsed.unread).toEqual([]);
  });

  it('discovers public school districts from index HTML and excludes charter schools', () => {
    const targets = parseArDistrictIndex(SAMPLE_INDEX_HTML);
    expect(targets).toEqual([
      { lea: '0401000', name: 'Bentonville School District' },
      { lea: '4702000', name: 'Blytheville School District' },
      { lea: '7203000', name: 'Fayetteville School District' },
    ]);
  });

  it('parses roles, zones, and statutory odd board size while stripping staff and PII', () => {
    const parsed = parseArSchoolBoardDetail(ROLES_AND_PII_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('0401000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });

    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows[0]?.bodySize).toBe(7);
    expect(parsed.rows[0]?.electedFrom).toBe('Zoned');

    const eric = parsed.rows.find((r) => r.holder?.full === 'Eric White');
    expect(eric?.role).toBe('President');
    expect(eric?.seat).toBe('Zone 1');

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Debbie Jones');
    expect(serialized).not.toContain('bentonvillek12.org');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('Tiger Blvd');
  });

  it('keeps 9-member boards with bodySize null and holds oversized or state-controlled districts', () => {
    const nine = parseArSchoolBoardDetail(NINE_MEMBER_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('6001000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });
    expect(nine.rows).toHaveLength(9);
    expect(nine.rows[0]?.bodySize).toBeNull();

    const oversized = parseArSchoolBoardDetail(OVERSIZED_DETAIL_HTML, {
      sourceUrl: buildArDetailUrl('7203000', 36),
      readOn: '2026-12-27',
      fiscalYear: 36,
    });
    expect(oversized.rows).toEqual([]);
    expect(oversized.unread[0]).toContain('oversized board');

    for (const controlled of [
      'Blytheville School District',
      'Helena West Helena School District',
      'Helena-West Helena School District',
      'Lee County School District',
      'Marvell Elaine School District',
    ]) {
      const held = parseArSchoolBoardDetail(BENTONVILLE_FY36_HTML, {
        sourceUrl: buildArDetailUrl('4702000', 36),
        readOn: '2026-12-27',
        fiscalYear: 36,
        districtName: controlled,
      });
      expect(held.rows).toEqual([]);
      expect(held.unread[0]).toContain('state control');
    }
  });

  it('tries FY=37 first, falls back to FY=36 with asOf 2026-06-30, and never hits the broken index page', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [buildArDetailUrl('0401000', 37)]: { body: BENTONVILLE_FY37_HTML },
      [buildArDetailUrl('0401000', 36)]: { body: BENTONVILLE_FY36_HTML },
      [buildArDetailUrl('2603000', 37)]: { body: BENTONVILLE_FY37_HTML },
      [buildArDetailUrl('2603000', 36)]: { body: HOT_SPRINGS_FY36_HTML },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });

    const result = await readArAdeSchoolBoards(ctx, {
      districts: [
        { lea: '0401000', name: 'Bentonville School District' },
        { lea: '4702000', name: 'Blytheville School District' },
        { lea: '2603000', name: 'Hot Springs School District' },
      ],
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(13);
    expect(result.rows.every((r) => r.asOf === '2026-06-30')).toBe(true);
    expect(result.unreadLines).toEqual([
      'AR ADE Blytheville School District: held district under state control/action',
    ]);
    expect(fetcher.streamRequests.map((r) => r.url)).toEqual([
      buildArDetailUrl('0401000', 37),
      buildArDetailUrl('0401000', 36),
      buildArDetailUrl('2603000', 37),
      buildArDetailUrl('2603000', 36),
    ]);
    expect(fetcher.streamRequests.every((r) => r.transientStream === true)).toBe(true);
    expect(fetcher.streamRequests.some((r) => r.url === AR_ADE_DISTRICTS_URL)).toBe(false);
  });

  it('uses FY=37 with null asOf while FY=37 is active and falls back per-district if needed', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [buildArDetailUrl('0401000', 37)]: { body: BENTONVILLE_FY36_HTML },
      [buildArDetailUrl('2603000', 37)]: { body: BENTONVILLE_FY37_HTML },
      [buildArDetailUrl('2603000', 36)]: { body: HOT_SPRINGS_FY36_HTML },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });

    const result = await readArAdeSchoolBoards(ctx, {
      districts: [
        { lea: '0401000', name: 'Bentonville School District' },
        { lea: '2603000', name: 'Hot Springs School District' },
      ],
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(13);
    const bentonville = result.rows.filter((r) => r.unit.name === 'Bentonville School District');
    const hotSprings = result.rows.filter((r) => r.unit.name === 'Hot Springs School District');
    expect(bentonville).toHaveLength(7);
    expect(bentonville.every((r) => r.asOf === null)).toBe(true);
    expect(hotSprings).toHaveLength(6);
    expect(hotSprings.every((r) => r.asOf === '2026-06-30')).toBe(true);
    expect(fetcher.streamRequests.map((r) => r.url)).toEqual([
      buildArDetailUrl('0401000', 37),
      buildArDetailUrl('2603000', 37),
      buildArDetailUrl('2603000', 36),
    ]);
  });

  it('switches straight to FY=36 after PRIMARY_FY_PROBE_LIMIT empty FY=37 probes', async () => {
    const districts = AR_DISTRICT_TARGETS.slice(0, PRIMARY_FY_PROBE_LIMIT + 2);
    const responses: Record<string, FakeResponse> = {};
    for (const d of districts) {
      responses[buildArDetailUrl(d.lea, 37)] = { body: BENTONVILLE_FY37_HTML };
      responses[buildArDetailUrl(d.lea, 36)] = { body: BENTONVILLE_FY36_HTML };
    }
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, responses);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });

    const result = await readArAdeSchoolBoards(ctx, { districts });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    const fy37Reqs = fetcher.streamRequests.filter((r) => r.url.endsWith('?FY=37'));
    const fy36Reqs = fetcher.streamRequests.filter((r) => r.url.endsWith('?FY=36'));
    expect(fy37Reqs).toHaveLength(PRIMARY_FY_PROBE_LIMIT);
    expect(fy36Reqs).toHaveLength(districts.length);
  });

  it('fails closed (never returns empty ok) when both FY=37 and FY=36 answer No data or fail', async () => {
    const bucket = createMemoryBucket();
    const noDataFetcher = streamFetcher(bucket, {
      [buildArDetailUrl('0401000', 37)]: { body: BENTONVILLE_FY37_HTML },
      [buildArDetailUrl('0401000', 36)]: { body: BENTONVILLE_FY37_HTML },
    });
    const ctx1 = fixtureContext({
      bucket,
      fetcher: noDataFetcher,
      now: new Date('2026-12-27T12:00:00Z'),
    });
    const noDataResult = await readArAdeSchoolBoards(ctx1, {
      districts: [{ lea: '0401000', name: 'Bentonville School District' }],
    });
    expect(noDataResult).toEqual({
      kind: 'format',
      directory: AR_ADE_SCHOOL_BOARDS.key,
      url: AR_ADE_DISTRICTS_URL,
    });

    const errFetcher = streamFetcher(bucket, {
      [buildArDetailUrl('0401000', 37)]: 'error',
    });
    const ctx2 = fixtureContext({
      bucket,
      fetcher: errFetcher,
      now: new Date('2026-12-27T12:00:00Z'),
    });
    const errResult = await readArAdeSchoolBoards(ctx2, {
      districts: [{ lea: '0401000', name: 'Bentonville School District' }],
    });
    expect(errResult.kind).toBe('fetch_error');

    const capFetcher = streamFetcher(bucket, {
      [buildArDetailUrl('0401000', 37)]: 'daily_cap',
    });
    const ctx3 = fixtureContext({
      bucket,
      fetcher: capFetcher,
      now: new Date('2026-12-27T12:00:00Z'),
    });
    const capResult = await readArAdeSchoolBoards(ctx3, {
      districts: [{ lea: '0401000', name: 'Bentonville School District' }],
    });
    expect(capResult).toEqual({ kind: 'deferred', directory: AR_ADE_SCHOOL_BOARDS.key });
  });

  it('fails closed on mid-run refusal so a partial outage cannot truncate a full roster', async () => {
    const districts = AR_DISTRICT_TARGETS.slice(0, 12);
    const responses: Record<string, FakeResponse> = {};
    for (const [idx, d] of districts.entries()) {
      if (idx < 2) {
        responses[buildArDetailUrl(d.lea, 37)] = { body: BENTONVILLE_FY37_HTML };
        responses[buildArDetailUrl(d.lea, 36)] = { body: BENTONVILLE_FY36_HTML };
      } else {
        responses[buildArDetailUrl(d.lea, 37)] = 'challenge';
      }
    }
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, responses);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });

    const result = await readArAdeSchoolBoards(ctx, { districts });
    expect(result.kind).toBe('refused');
  });
});

import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { SourceEntrySchema, sourceHostRules } from '../lib/data-files.ts';
import {
  FakeTransport,
  TestClock,
  makeFetcher,
  quietLogger,
  removeStateDirs,
} from '../lib/fetch/test-fakes.ts';
import type { Handler, Scripted } from '../lib/fetch/test-fakes.ts';
import type { SourceHostRules } from '../lib/fetch/hosts.ts';
import type { TransportRequest, TransportResponse } from '../lib/fetch/transport.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  csvHeader,
  isPersonalElement,
  jsonKeyPaths,
  pageRefusal,
  parseProbeArgs,
  probe,
} from './source-probe.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** A fake transport that also counts the body bytes the fetcher pulled. */
class CountingTransport extends FakeTransport {
  pulled = 0;

  override async send(req: TransportRequest): Promise<TransportResponse> {
    const answer = await super.send(req);
    const source = answer.body;
    if (source === null) {
      return answer;
    }
    const counted = async function* (this: CountingTransport): AsyncGenerator<Uint8Array> {
      for await (const chunk of source) {
        this.pulled += chunk.byteLength;
        yield chunk;
      }
    }.call(this);
    return { ...answer, body: counted };
  }
}

async function setup(
  handler: Handler,
  hostRules?: SourceHostRules,
): Promise<{ ctx: RunContext; transport: CountingTransport; clock: TestClock }> {
  const clock = new TestClock('2026-12-10T15:00:00.000Z');
  const transport = new CountingTransport(clock, handler);
  const { fetcher, bucket } = await makeFetcher({
    handler,
    clock,
    transport,
    ...(hostRules === undefined ? {} : { hostRules }),
  });
  const ctx = createRunContext({
    env: ENV,
    now: new Date(clock.now()),
    bucket,
    fetcher,
    log: quietLogger(),
  });
  return { ctx, transport, clock };
}

const NO_ROBOTS: Scripted = { status: 404, body: 'not found' };

/** A stored (method 0) zip entry's local header and data. */
function storedEntry(name: string, data: string): Buffer {
  const body = Buffer.from(data, 'utf8');
  const nameBytes = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt32LE(crc32(body), 14);
  header.writeUInt32LE(body.length, 18);
  header.writeUInt32LE(body.length, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBytes, body]);
}

/**
 * A deflate (method 8) entry whose size is given only in a data descriptor and whose data is not
 * deflate at all: a reader that tried to inflate or pass over it would fail.
 */
function brokenDeflateEntry(name: string): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0008, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(nameBytes.length, 26);
  return Buffer.concat([header, nameBytes, Buffer.alloc(4096, 0xff)]);
}

afterEach(async () => {
  await removeStateDirs();
});

describe('the pure helpers', () => {
  it('csvHeader unquotes fields and drops a byte order mark', () => {
    expect(csvHeader('\uFEFF"Committee_Id",Report_Type,"Quarterly, ""A"""\r')).toEqual([
      'Committee_Id',
      'Report_Type',
      'Quarterly, "A"',
    ]);
  });

  it('jsonKeyPaths walks objects and first array members to the given depth', () => {
    expect(jsonKeyPaths({ a: 1, b: { c: { d: { e: 1 } } }, f: [{ g: 1 }], h: [] }, 3)).toEqual([
      'a',
      'b',
      'b.c',
      'b.c.d',
      'f[]',
      'f[].g',
      'h[]',
    ]);
  });

  it('isPersonalElement matches the personal parts in any case', () => {
    for (const name of ['lobbyistName', 'contactPhone', 'street1', 'ZIP', 'Employer', 'cityName']) {
      expect(isPersonalElement(name), name).toBe(true);
    }
    for (const name of ['senateRegID', 'houseRegID', 'filerType', 'filingId']) {
      expect(isPersonalElement(name), name).toBe(false);
    }
  });

  it('pageRefusal lets a Socrata metadata URL through and refuses data endpoints', () => {
    expect(pageRefusal(new URL('https://data.example.test/api/views/abcd-1234.json'))).toBeNull();
    expect(pageRefusal(new URL('https://a.example.test/terms'))).toBeNull();
    for (const path of ['/api/v1/x', '/x/Export', '/Pub/DataDownload/', '/a.zip', '/a.json']) {
      expect(pageRefusal(new URL(`https://a.example.test${path}`)), path).toBe('data_endpoint');
    }
  });

  it('the command line takes a mode, a URL, a class and lists', () => {
    expect(
      parseProbeArgs([
        'zip',
        '--url',
        'https://a.example.test/x.zip',
        '--class',
        'dataset',
        '--header-of',
        'filers.csv,contribs_01.csv',
      ]),
    ).toEqual({
      mode: 'zip',
      req: {
        url: 'https://a.example.test/x.zip',
        fetchClass: 'dataset',
        headerOf: ['filers.csv', 'contribs_01.csv'],
      },
    });
    expect(() =>
      parseProbeArgs(['rows', '--url', 'https://a.example.test/', '--class', 'api']),
    ).toThrow();
    expect(() =>
      parseProbeArgs(['head', '--url', 'https://a.example.test/', '--class', 'x']),
    ).toThrow();
  });
});

describe('probe', () => {
  it('head reports status, robots decision and redirect hosts and reads no body', async () => {
    const body = new Uint8Array(1_000_000).fill(0x41);
    const { ctx, transport } = await setup((_req, url) => {
      if (url.pathname === '/robots.txt') {
        return url.hostname === 'a.example.test'
          ? { status: 200, body: 'User-agent: *\nDisallow: /private/\n' }
          : NO_ROBOTS;
      }
      if (url.hostname === 'a.example.test') {
        return { status: 302, headers: { location: 'https://b.example.test/file.zip' } };
      }
      return {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-length': String(body.byteLength),
          etag: '"fixture"',
          'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
        },
        body,
        chunkSize: 1024,
      };
    });
    const result = await probe(ctx, 'head', {
      url: 'https://a.example.test/private/file.zip',
      fetchClass: 'dataset',
    });
    expect(result).toMatchObject({
      finalUrl: 'https://b.example.test/file.zip',
      status: 200,
      contentType: 'application/zip',
      contentLength: 1_000_000,
      etag: true,
      lastModified: 'Tue, 01 Dec 2026 00:00:00 GMT',
      robots: 'disallowed',
      hostsSeen: ['a.example.test', 'b.example.test'],
    });
    expect(result.refused).toBeUndefined();
    expect(transport.pulled).toBeLessThan(body.byteLength / 10);
  });

  it('header returns CSV column names and, for a pipe-delimited line, the field count only', async () => {
    const { ctx } = await setup((_req, url) => {
      if (url.pathname === '/robots.txt') {
        return NO_ROBOTS;
      }
      return url.pathname === '/a.csv'
        ? { status: 200, body: '"Committee_Id",Report_Type,Link_Image\nC00000000,Q1,x\n' }
        : { status: 200, body: 'Fixture|Person|ZZ\nFixture|Other|YY\n' };
    });
    const csv = await probe(ctx, 'header', {
      url: 'https://a.example.test/a.csv',
      fetchClass: 'dataset',
    });
    expect(csv.header).toEqual(['Committee_Id', 'Report_Type', 'Link_Image']);
    expect(csv.fieldCount).toBeUndefined();
    expect(csv.robots).toBe('absent');
    const piped = await probe(ctx, 'header', {
      url: 'https://a.example.test/b.txt',
      fetchClass: 'dataset',
    });
    expect(piped.fieldCount).toBe(3);
    expect(piped.header).toBeUndefined();
    expect(JSON.stringify(piped)).not.toContain('Fixture');
    expect(JSON.stringify(csv)).not.toContain('C00000000');
  });

  it('header gives one value of a requested column of the first record and refuses a personal one', async () => {
    const { ctx, transport } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            body: 'Committee_Id,Committee_Name,Coverage_End_Date\nC00000001,FIXTURE-MARKER,31-DEC-25\nC00000002,x,y\n',
            chunkSize: 7,
          },
    );
    const result = await probe(ctx, 'header', {
      url: 'https://a.example.test/a.csv',
      fetchClass: 'dataset',
      exampleOf: ['Coverage_End_Date'],
    });
    expect(result.elements).toEqual([{ path: 'Coverage_End_Date', example: '31-DEC-25' }]);
    const text = JSON.stringify(result);
    for (const value of ['FIXTURE-MARKER', 'C00000001', 'C00000002']) {
      expect(text, value).not.toContain(value);
    }
    const before = transport.requests.length;
    const refused = await probe(ctx, 'header', {
      url: 'https://a.example.test/a.csv',
      fetchClass: 'dataset',
      exampleOf: ['Committee_Name'],
    });
    expect(refused.refused).toBe('personal_element');
    expect(transport.requests.length).toBe(before);
  });

  it('json-keys returns key paths of the first record and no value', async () => {
    const { ctx } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify([
              { id: 'FIXTURE-MARKER', amount: 5, nested: { a: { b: { c: 'FIXTURE-MARKER' } } } },
              { second: 'FIXTURE-MARKER' },
            ]),
          },
    );
    const result = await probe(ctx, 'json-keys', {
      url: 'https://data.example.test/resource/abcd-1234.json?$limit=1',
      fetchClass: 'api',
    });
    expect(result.keys).toEqual(['id', 'amount', 'nested', 'nested.a', 'nested.a.b']);
    expect(JSON.stringify(result)).not.toContain('FIXTURE-MARKER');
  });

  it('json-keys gives an example only for a requested key that is not personal', async () => {
    const { ctx, transport } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            body: JSON.stringify([{ url: '/data/x.zip', ownerName: 'FIXTURE-MARKER' }]),
          },
    );
    const result = await probe(ctx, 'json-keys', {
      url: 'https://a.example.test/list.json',
      fetchClass: 'dataset',
      exampleOf: ['url'],
    });
    expect(result.elements).toEqual([{ path: 'url', example: '/data/x.zip' }]);
    expect(JSON.stringify(result)).not.toContain('FIXTURE-MARKER');
    const before = transport.requests.length;
    const refused = await probe(ctx, 'json-keys', {
      url: 'https://a.example.test/list.json',
      fetchClass: 'dataset',
      exampleOf: ['ownerName'],
    });
    expect(refused.refused).toBe('personal_element');
    expect(transport.requests.length).toBe(before);
  });

  it('json-keys lists a file list key for every record and refuses a personal key', async () => {
    const { ctx, transport } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            body: JSON.stringify([
              { name: 'FIXTURE-MARKER', file: 'data/LC/2026_MidYear_XML.zip' },
              { name: 'FIXTURE-MARKER', file: 'data/LC/2025_YearEnd_XML.zip' },
            ]),
          },
    );
    const result = await probe(ctx, 'json-keys', {
      url: 'https://a.example.test/LcSearchPastFilings.json',
      fetchClass: 'dataset',
      allOf: ['file'],
    });
    expect(result.keys).toEqual(['name', 'file']);
    expect(result.values).toEqual([
      { path: 'file', values: ['data/LC/2026_MidYear_XML.zip', 'data/LC/2025_YearEnd_XML.zip'] },
    ]);
    expect(JSON.stringify(result)).not.toContain('FIXTURE-MARKER');
    const before = transport.requests.length;
    const refused = await probe(ctx, 'json-keys', {
      url: 'https://a.example.test/LcSearchPastFilings.json',
      fetchClass: 'dataset',
      allOf: ['name'],
    });
    expect(refused.refused).toBe('personal_element');
    expect(transport.requests.length).toBe(before);
  });

  it("zip stops once the named entries' headers are read", async () => {
    const zip = Buffer.concat([
      storedEntry('filers.csv', 'filerIdent,filerTypeCd\nFIXTURE-MARKER,COH\n'),
      storedEntry('contribs_01.csv', 'reportInfoIdent,contributionAmount\n1,FIXTURE-MARKER\n'),
      brokenDeflateEntry('contribs_02.csv'),
      Buffer.alloc(200_000, 0x20),
    ]);
    const { ctx, transport } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            headers: { 'content-type': 'application/zip' },
            body: zip,
            chunkSize: 1024,
          },
    );
    const result = await probe(ctx, 'zip', {
      url: 'https://a.example.test/TEC.zip',
      fetchClass: 'dataset',
      headerOf: ['filers.csv', 'contribs_01.csv'],
    });
    expect(result.refused).toBeUndefined();
    expect(result.entries).toEqual([
      { name: 'filers.csv', header: ['filerIdent', 'filerTypeCd'] },
      { name: 'contribs_01.csv', header: ['reportInfoIdent', 'contributionAmount'] },
    ]);
    expect(JSON.stringify(result)).not.toContain('FIXTURE-MARKER');
    expect(transport.pulled).toBeLessThan(zip.length / 2);
  });

  describe('xml-elements', () => {
    const xml =
      '<?xml version="1.0"?><LOBBYINGDISCLOSURE2><filerType>L</filerType>' +
      '<lobbyistName>Fixture Person</lobbyistName><contactPhone>000-000-0000</contactPhone>' +
      '<address><street1>1 Fixture Way</street1></address>' +
      '<senateRegID>400000001</senateRegID><houseRegID>300000001</houseRegID>' +
      '<pacs><pac>FIXTURE PAC</pac></pacs></LOBBYINGDISCLOSURE2>';
    const zip = Buffer.concat([storedEntry('100.xml', xml), storedEntry('101.xml', xml)]);
    const handler: Handler = (_req, url) =>
      url.pathname === '/robots.txt' ? NO_ROBOTS : { status: 200, body: zip };

    it('refuses an element named lobbyistName, contactPhone or street1', async () => {
      const { ctx, transport } = await setup(handler);
      for (const element of ['lobbyistName', 'contactPhone', 'street1']) {
        const result = await probe(ctx, 'xml-elements', {
          url: 'https://a.example.test/2026_MidYear_XML.zip',
          fetchClass: 'dataset',
          exampleOf: ['senateRegID', element],
        });
        expect(result.refused, element).toBe('personal_element');
        expect(result.elements).toBeUndefined();
      }
      expect(transport.requests).toEqual([]);
    });

    it('prints an example only for a requested id element', async () => {
      const { ctx } = await setup(handler);
      const result = await probe(ctx, 'xml-elements', {
        url: 'https://a.example.test/2026_MidYear_XML.zip',
        fetchClass: 'dataset',
        entries: 1,
        exampleOf: ['senateRegID'],
      });
      expect(result.elements).toEqual([
        { path: 'LOBBYINGDISCLOSURE2', example: null },
        { path: 'LOBBYINGDISCLOSURE2/filerType', example: null },
        { path: 'LOBBYINGDISCLOSURE2/lobbyistName', example: null },
        { path: 'LOBBYINGDISCLOSURE2/contactPhone', example: null },
        { path: 'LOBBYINGDISCLOSURE2/address', example: null },
        { path: 'LOBBYINGDISCLOSURE2/address/street1', example: null },
        { path: 'LOBBYINGDISCLOSURE2/senateRegID', example: '400000001' },
        { path: 'LOBBYINGDISCLOSURE2/houseRegID', example: null },
        { path: 'LOBBYINGDISCLOSURE2/pacs', example: null },
        { path: 'LOBBYINGDISCLOSURE2/pacs/pac', example: null },
      ]);
      const text = JSON.stringify(result);
      for (const value of [
        'Fixture Person',
        '000-000-0000',
        '1 Fixture Way',
        'FIXTURE PAC',
        '300000001',
      ]) {
        expect(text, value).not.toContain(value);
      }
    });
  });

  it('page refuses a /resource/ URL and a .csv URL', async () => {
    const { ctx, transport } = await setup(() => ({ status: 200, body: 'x' }));
    for (const url of [
      'https://data.example.test/resource/abcd-1234.json',
      'https://a.example.test/files/Contributions_2024_to_2027.csv',
    ]) {
      const result = await probe(ctx, 'page', { url, fetchClass: 'crawl' });
      expect(result.refused, url).toBe('data_endpoint');
      expect(result.text).toBeUndefined();
    }
    expect(transport.requests).toEqual([]);
  });

  it('page on a /api/views/<id>.json metadata URL returns only the license object and the attribution field', async () => {
    const { ctx } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: 'abcd-1234',
              name: 'Fixture dataset',
              attribution: 'City of Fixture',
              license: { name: 'Public Domain' },
              description: 'FIXTURE-MARKER',
              columns: [{ fieldName: 'FIXTURE-MARKER' }],
            }),
          },
    );
    const result = await probe(ctx, 'page', {
      url: 'https://data.example.test/api/views/abcd-1234.json',
      fetchClass: 'api',
    });
    expect(result.licence).toEqual({
      license: { name: 'Public Domain' },
      attribution: 'City of Fixture',
    });
    expect(result.text).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('FIXTURE-MARKER');
  });

  it('page returns the extracted text of an HTML page', async () => {
    const { ctx } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : {
            status: 200,
            headers: { 'content-type': 'text/html' },
            body:
              '<html><body><nav>Menu</nav><main><h1>Terms of Use</h1><p>No warranty.</p></main>' +
              '<footer><a href="/terms#top">Terms</a><a href="https://other.example.org/x">Away</a></footer></body></html>',
          },
    );
    const result = await probe(ctx, 'page', {
      url: 'https://a.example.test/terms',
      fetchClass: 'crawl',
    });
    expect(result.text).toBe('Terms of Use\nNo warranty.');
    expect(result.links).toEqual([{ url: 'https://a.example.test/terms', anchor: 'Terms' }]);
  });

  it('two probes to one host start at least 2,000 ms apart under the fake clock', async () => {
    const { ctx, transport } = await setup((_req, url) =>
      url.pathname === '/robots.txt' ? NO_ROBOTS : { status: 200, body: 'a,b\n1,2\n' },
    );
    await probe(ctx, 'head', { url: 'https://a.example.test/one.csv', fetchClass: 'dataset' });
    await probe(ctx, 'header', { url: 'https://a.example.test/two.csv', fetchClass: 'dataset' });
    const starts = transport.requests
      .filter((req) => req.host === 'a.example.test')
      .map((req) => req.startedAt);
    expect(starts.length).toBe(3);
    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(2000);
    }
  });

  it('a host with forbidden: true is refused', async () => {
    const entry = SourceEntrySchema.parse({
      id: 'fixture-forbidden',
      kind: 'crawl_host',
      name: 'Fixture forbidden host',
      publisher: 'Fixture',
      url: 'https://forbidden.example.test/',
      terms_url: null,
      terms_read_on: null,
      basis: 'Never fetched.',
      licence_spdx: null,
      attribution: null,
      robots_checked_on: null,
      ci_status: 'unknown',
      notes: null,
      forbidden: true,
    });
    const { ctx, transport } = await setup(
      () => ({ status: 200, body: 'x' }),
      sourceHostRules([entry]),
    );
    for (const url of [
      'https://forbidden.example.test/x',
      'https://www.forbidden.example.test/x',
    ]) {
      const result = await probe(ctx, 'head', { url, fetchClass: 'crawl' });
      expect(result.refused, url).toBe('forbidden_host');
      expect(result.status).toBeNull();
    }
    expect(transport.requests).toEqual([]);
  });

  it('a challenge is reported, never passed', async () => {
    const { ctx } = await setup((_req, url) =>
      url.pathname === '/robots.txt'
        ? NO_ROBOTS
        : { status: 403, body: '<html><title>Just a moment...</title>cf-chl</html>' },
    );
    const result = await probe(ctx, 'head', {
      url: 'https://a.example.test/x',
      fetchClass: 'dataset',
    });
    expect(result.refused).toBe('challenge');
    expect(result.status).toBe(403);
  });
});

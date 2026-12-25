import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  ODW_ATTRIBUTION,
  ODW_LICENSE_SPDX,
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
  OPEN_DATA_WORKS_OFFICIALS,
  isElectedGoverningBody,
  normalizeOdwGovernmentName,
  parseCsvRecords,
  parseOdwGovernments,
  parseOdwManifest,
  parseOdwOfficials,
  parseOdwTermDate,
  readOpenDataWorksOfficials,
} from './open-data-works.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

/** Builds a valid uncompressed (method 0) ZIP archive buffer for unit testing. */
function makeZip(files: Readonly<Record<string, string>>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const checksum = crc32(dataBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { readonly status: number; readonly body: Buffer }>>,
  requestedUrls: string[],
): Fetcher {
  return {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      requestedUrls.push(req.url);
      const reply = responses[req.url];
      if (reply === undefined) {
        return { kind: 'error', status: 500, retryable: true, error: 'missing fixture' };
      }
      if (reply.status === 403) {
        return { kind: 'challenge', status: 403 };
      }
      if (reply.status !== 200) {
        return { kind: 'error', status: reply.status, retryable: true, error: 'http error' };
      }
      await consume(Readable.from([reply.body]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: reply.body.length,
      });
      return {
        kind: 'streamed',
        bytes: reply.body.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
}

describe('Open Data Works council & county board officials reader', () => {
  it('filters strictly to elected councils and county boards while rejecting planning/zoning/committees', () => {
    for (const accepted of [
      'City Council',
      'Common Council',
      'Board of County Commissioners',
      'Board of Supervisors',
      'County Board',
      'Commissioners Court',
      'Township Committee',
      'Board of Aldermen',
      'Village Board of Trustees',
      'Metro Council',
      'Town Council',
      'Parish Council',
      'Council',
    ]) {
      expect(isElectedGoverningBody(accepted, 'governing'), accepted).toBe(true);
      expect(isElectedGoverningBody(accepted, ''), accepted).toBe(true);
    }

    for (const rejected of [
      'Planning Commission',
      'Planning and Zoning Board',
      'Board of Zoning Appeals',
      'Board of Adjustment',
      'City Plan Commission',
      'City Council Finance Committee',
      'Committee of the Whole',
      'Parks and Recreation Advisory Board',
      'Library Board of Trustees',
      'Historic Preservation Commission',
      'Design Review Board',
      'Housing Authority Board of Commissioners',
      'Council of Governments',
      'Metropolitan Planning Organization',
      'Ethics Board',
      'Board of Health',
    ]) {
      expect(isElectedGoverningBody(rejected, 'governing'), rejected).toBe(false);
      expect(isElectedGoverningBody(rejected, ''), rejected).toBe(false);
    }

    expect(isElectedGoverningBody('City Council', 'appointed')).toBe(false);
    expect(isElectedGoverningBody('City Council', 'planning')).toBe(false);
  });

  it('normalizes Census government names and drops bogus sentinel term end years', () => {
    expect(normalizeOdwGovernmentName('CITY OF MILWAUKEE', 'municipal')).toEqual({
      name: 'Milwaukee',
      kind: 'city',
    });
    expect(normalizeOdwGovernmentName('COUNTY OF DUPAGE', 'county')).toEqual({
      name: 'Dupage County',
      kind: 'county',
    });
    expect(normalizeOdwGovernmentName('TOWN OF BROOKHAVEN', 'township')).toEqual({
      name: 'Brookhaven',
      kind: 'township',
    });
    expect(normalizeOdwGovernmentName('CITY AND COUNTY OF DENVER', 'municipal')).toEqual({
      name: 'Denver',
      kind: 'city',
    });

    expect(parseOdwTermDate('2028-12-31', true)).toBe('2028-12-31');
    expect(parseOdwTermDate('2099-12-31', true)).toBeNull();
    expect(parseOdwTermDate('9999-12-31', true)).toBeNull();
    expect(parseOdwTermDate('2025-01-01', false)).toBe('2025-01-01');
  });

  it('joins governments, officials, and terms while stripping contacts and non-governing boards', async () => {
    const govCsv = [
      'government_id,state,gov_type,name,is_active,website_url,website_status',
      '136562,WI,municipal,CITY OF MILWAUKEE,1,https://city.milwaukee.gov,found',
      '201614,IL,county,COUNTY OF DUPAGE,1,https://www.dupagecounty.gov,found',
      '999001,WI,municipal,CITY OF INACTIVE,0,https://inactive.example.gov,found',
    ].join('\n');

    const officialsCsv = [
      'official_id,government_id,full_name,email,phone,address,source_url',
      'off-1,136562,Councilmember Elena Alvarez,elena@private.example,(414) 555-0101,100 Main St,https://city.milwaukee.gov/council',
      'off-2,136562,"Bennett, Marcus",marcus@private.example,(414) 555-0102,200 Oak Ave,https://city.milwaukee.gov/council',
      'off-3,201614,Clara Ortiz,clara@private.example,(630) 555-0103,300 Elm Rd,https://www.dupagecounty.gov/board',
      'off-4,136562,Planner Pat Jones,pat@private.example,(414) 555-0104,400 Pine St,https://city.milwaukee.gov/plan',
      'off-5,136562,Former Member Sam Lee,,, ,https://city.milwaukee.gov/council',
    ].join('\n');

    const termsCsv = [
      'official_id,government_id,body_name,body_kind,office_title,district,role,start_date,end_date,is_current',
      'off-1,136562,Common Council,governing,Alderperson,District 1,President,2024-04-16,2028-04-17,1',
      'off-2,136562,Common Council,governing,Alderperson,District 2,,2024-04-16,2099-12-31,1',
      'off-3,201614,County Board,governing,County Board Member,District 3,Chair,2024-12-02,2028-12-04,1',
      'off-4,136562,City Plan Commission,appointed,Plan Commissioner,,,2024-01-01,2028-01-01,1',
      'off-5,136562,Common Council,governing,Alderperson,District 5,,2020-04-16,2024-04-15,1',
    ].join('\n');

    const governments = parseOdwGovernments(await parseCsvRecords(govCsv));
    expect(governments.size).toBe(2);

    const parsed = parseOdwOfficials({
      governments,
      officials: await parseCsvRecords(officialsCsv),
      terms: await parseCsvRecords(termsCsv),
      readOn: '2026-12-24',
      asOf: '2026-12-04',
    });

    expect(parsed.skippedNonGoverning).toBe(1);
    expect(parsed.skippedExpired).toBe(1);
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(
      /private\.example|555-010|Main St|Oak Ave|Elm Rd|Pat Jones|Sam Lee/u,
    );
    expect(serialized).toContain(ODW_ATTRIBUTION);

    expect(
      parsed.rows.map((r) => [
        r.unit.state,
        r.unit.name,
        r.bodyName,
        r.seat,
        r.holder?.full,
        r.role,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      [
        'IL',
        'Dupage County',
        'County Board',
        'District 3',
        'Clara Ortiz',
        'Chair',
        '2024-12-02',
        '2028-12-04',
      ],
      [
        'WI',
        'Milwaukee',
        'Common Council',
        'District 1',
        'Elena Alvarez',
        'President',
        '2024-04-16',
        '2028-04-17',
      ],
      [
        'WI',
        'Milwaukee',
        'Common Council',
        'District 2',
        'Marcus Bennett',
        null,
        '2024-04-16',
        null,
      ],
    ]);
  });

  it('downloads packs only when content_sha256 changes and preserves last good rows on fetch failure', async () => {
    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,gov_type,name,is_active,website_url',
        '136562,WI,municipal,CITY OF MILWAUKEE,1,https://city.milwaukee.gov',
      ].join('\n'),
    });
    const offZip = makeZip({
      'odw-officials.csv': [
        'official_id,government_id,full_name,email,source_url',
        'off-1,136562,Elena Alvarez,elena@private.example,https://city.milwaukee.gov/council',
      ].join('\n'),
      'odw-official-terms.csv': [
        'official_id,government_id,body_name,body_kind,office_title,district,start_date,end_date,is_current',
        'off-1,136562,Common Council,governing,Alderperson,District 1,2024-04-16,2028-04-17,1',
      ].join('\n'),
    });

    const dirContentSha = 'a'.repeat(64);
    const offContentSha = 'b'.repeat(64);
    const manifestJson = JSON.stringify({
      schema_version: '1',
      build_date: '2026-12-24',
      built_at: '2026-12-24T04:45:05.000Z',
      files: [
        {
          name: 'odw-directory-csv.zip',
          pack: 'directory',
          format: 'csv',
          rows: 1,
          bytes: dirZip.length,
          sha256: sha256Hex(dirZip),
          content_sha256: dirContentSha,
        },
        {
          name: 'odw-officials-csv.zip',
          pack: 'officials',
          format: 'csv',
          rows: 1,
          bytes: offZip.length,
          sha256: sha256Hex(offZip),
          content_sha256: offContentSha,
        },
      ],
    });
    expect(parseOdwManifest(manifestJson)?.build_date).toBe('2026-12-24');

    const bucket = createMemoryBucket();
    const firstUrls: string[] = [];
    const firstFetcher = makeStreamingFetcher(
      bucket,
      {
        [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifestJson, 'utf8') },
        [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: { status: 200, body: dirZip },
        [`${ODW_PACK_BASE_URL}odw-officials-csv.zip`]: { status: 200, body: offZip },
      },
      firstUrls,
    );
    const ctx = fixtureContext({
      bucket,
      fetcher: firstFetcher,
      now: new Date('2026-12-24T10:00:00Z'),
    });

    // 1. Initial download fetches manifest + both packs
    const first = await readOpenDataWorksOfficials(ctx);
    expect(first.read.kind).toBe('ok');
    expect(first.unchanged).toBe(false);
    expect(first.preservedLastGood).toBe(false);
    expect(first.licenseSpdx).toBe(ODW_LICENSE_SPDX);
    expect(first.attribution).toBe(ODW_ATTRIBUTION);
    expect(first.state).toEqual({
      officialsContentSha256: offContentSha,
      directoryContentSha256: dirContentSha,
      lastBuildDate: '2026-12-24',
    });
    expect(firstUrls).toEqual([
      ODW_MANIFEST_URL,
      `${ODW_PACK_BASE_URL}odw-directory-csv.zip`,
      `${ODW_PACK_BASE_URL}odw-officials-csv.zip`,
    ]);
    if (first.read.kind !== 'ok') return;
    const savedRows = first.read.rows;
    expect(savedRows).toHaveLength(1);

    // 2. Unchanged content_sha256 skips downloading both zip packs
    const secondUrls: string[] = [];
    const secondFetcher = makeStreamingFetcher(
      bucket,
      { [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifestJson, 'utf8') } },
      secondUrls,
    );
    const second = await readOpenDataWorksOfficials(
      fixtureContext({ bucket, fetcher: secondFetcher, now: new Date('2026-12-25T10:00:00Z') }),
      { previousState: first.state, lastGoodRows: savedRows },
    );
    expect(second.unchanged).toBe(true);
    expect(second.preservedLastGood).toBe(false);
    expect(secondUrls).toEqual([ODW_MANIFEST_URL]);
    expect(second.read.kind).toBe('ok');
    if (second.read.kind === 'ok') {
      expect(second.read.rows).toEqual(savedRows);
      expect(second.read.rows[0]?.readOn).toBe('2026-12-24');
    }

    // 3. Fetch failure preserves last good rows without re-dating them
    const failUrls: string[] = [];
    const failFetcher = makeStreamingFetcher(
      bucket,
      { [ODW_MANIFEST_URL]: { status: 503, body: Buffer.from('') } },
      failUrls,
    );
    const preserved = await readOpenDataWorksOfficials(
      fixtureContext({ bucket, fetcher: failFetcher, now: new Date('2026-12-26T10:00:00Z') }),
      { previousState: first.state, lastGoodRows: savedRows },
    );
    expect(preserved.preservedLastGood).toBe(true);
    expect(preserved.read.kind).toBe('ok');
    if (preserved.read.kind === 'ok') {
      expect(preserved.read.rows).toEqual(savedRows);
      expect(preserved.read.rows[0]?.readOn).toBe('2026-12-24');
      expect(preserved.read.failed).toEqual([ODW_MANIFEST_URL]);
    }

    // 4. Without lastGoodRows, a fetch error returns fetch_error cleanly
    const coldFail = await readOpenDataWorksOfficials(
      fixtureContext({ bucket, fetcher: failFetcher, now: new Date('2026-12-26T10:00:00Z') }),
    );
    expect(coldFail.preservedLastGood).toBe(false);
    expect(coldFail.read).toEqual({
      kind: 'fetch_error',
      directory: OPEN_DATA_WORKS_OFFICIALS.key,
      url: ODW_MANIFEST_URL,
    });
  });
});

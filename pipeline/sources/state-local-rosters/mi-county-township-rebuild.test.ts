import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MI_COUNTY_DIRECTORY_CONFIGS,
  MI_GIS_COMMISSIONERS_URL,
  MI_TOWNSHIP_REBUILD_READERS,
  MI_TOWNSHIP_REBUILD_SOURCES,
  SOURCE_IDS,
  parseMiCountyDirectoryPdf,
  parseMiGisCommissionersJson,
  readMiCountyDirectory,
  readMiGisCountyCommissioners,
} from './mi-county-township-rebuild.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('mi-county-township-rebuild', () => {
  it('declares all 18 Michigan rebuild SOURCE_IDS with matching sources and readers', () => {
    expect(SOURCE_IDS).toHaveLength(18);
    expect(MI_TOWNSHIP_REBUILD_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(MI_TOWNSHIP_REBUILD_READERS.map(([key]) => key)).toEqual([...SOURCE_IDS]);
    expect(MI_COUNTY_DIRECTORY_CONFIGS).toHaveLength(17);
    for (const source of MI_TOWNSHIP_REBUILD_SOURCES) {
      expect(source.state).toBe('MI');
      expect(source.url.startsWith('https://')).toBe(true);
    }
  });

  it('parses Michigan Open Data ArcGIS county commissioners JSON cleanly', () => {
    const payload = {
      features: [
        {
          attributes: {
            County: 'ALCONA',
            CountyFIPS: '26001',
            DistrictCode: '01',
            DistrictName: 'District 1',
            Commissioner: 'MORGAN HARPER',
            Party: 'R',
          },
        },
        {
          attributes: {
            County: 'Kent County',
            CountyFIPS: '26081',
            DistrictCode: '12',
            DistrictName: 'District 12',
            Commissioner: 'Elena Alvarez',
            Party: 'D',
          },
        },
        {
          attributes: {
            County: 'Marquette',
            CountyFIPS: '26103',
            DistrictCode: '03',
            DistrictName: 'District 3',
            Commissioner: 'Jordan Blake',
            Party: 'NPA',
          },
        },
        {
          attributes: {
            County: 'Schoolcraft',
            CountyFIPS: '26153',
            DistrictCode: '04',
            DistrictName: 'District 4',
            Commissioner: 'Vacant',
            Party: '',
          },
        },
      ],
    };

    const read = parseMiGisCommissionersJson(payload, {
      sourceUrl: MI_GIS_COMMISSIONERS_URL,
      readOn: '2026-12-24',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.party])).toEqual([
      ['Alcona', 'District 1', 'Morgan Harper', 'Republican'],
      ['Kent', 'District 12', 'Elena Alvarez', 'Democratic'],
      ['Marquette', 'District 3', 'Jordan Blake', null],
    ]);
    expect(read.unreadLines).toEqual(['Schoolcraft County | District 4 | Vacant']);
  });

  it('rejects empty or malformed ArcGIS payloads as format', () => {
    expect(
      parseMiGisCommissionersJson(
        { features: [] },
        { sourceUrl: MI_GIS_COMMISSIONERS_URL, readOn: '2026-12-24' },
      ).kind,
    ).toBe('format');
    expect(
      parseMiGisCommissionersJson(
        { error: { code: 500 } },
        { sourceUrl: MI_GIS_COMMISSIONERS_URL, readOn: '2026-12-24' },
      ).kind,
    ).toBe('format');
  });

  it('parses tabular township spreadsheets (Wexford layout) while stripping addresses, phones, and emails', () => {
    const wexford = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-wexford-townships');
    if (!wexford) throw new Error('missing Wexford config');

    const page: PdfItem[] = [
      item(30, 740, 'Township'),
      item(150, 740, 'Office'),
      item(250, 740, 'Name'),
      item(390, 740, 'Address'),
      item(520, 740, 'Phone'),
      item(620, 740, 'Email'),
      item(30, 710, 'Antioch Township'),
      item(150, 710, 'Supervisor'),
      item(250, 710, 'Samuel Reed'),
      item(390, 710, '104 Pine Rd, Mesick MI 49668'),
      item(520, 710, '231-555-0142'),
      item(620, 710, 'supervisor@example.gov'),
      item(150, 690, 'Clerk'),
      item(250, 690, 'Nora Patel'),
      item(390, 690, 'PO Box 99, Mesick MI 49668'),
      item(520, 690, '(231) 555-0199'),
      item(150, 670, 'Treasurer'),
      item(250, 670, 'Marcus Chen'),
      item(150, 650, 'Trustee'),
      item(250, 650, 'Hannah Diaz'),
      item(150, 630, 'Trustee'),
      item(250, 630, 'David Morales'),
      item(150, 610, 'Assessor'),
      item(250, 610, 'Ignored Staff'),
    ];

    const read = parseMiCountyDirectoryPdf([page], wexford, {
      sourceUrl: wexford.url,
      readOn: '2026-12-24',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(5);
    expect(
      read.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.bodyName, r.holder?.full]),
    ).toEqual([
      ['Antioch', 'township', 'Clerk', null, 'Nora Patel'],
      ['Antioch', 'township', 'Supervisor', null, 'Samuel Reed'],
      ['Antioch', 'township', 'Treasurer', null, 'Marcus Chen'],
      ['Antioch', 'township', 'Trustee', 'Township Board', 'David Morales'],
      ['Antioch', 'township', 'Trustee', 'Township Board', 'Hannah Diaz'],
    ]);
    const serialized = JSON.stringify(read);
    expect(serialized).not.toMatch(/Pine Rd|PO Box|555-0142|555-0199|example\.gov/u);
  });

  it('parses labeled county directories across townships, cities, and villages with party, term filtering, and PII stripping', () => {
    const oakland = MI_COUNTY_DIRECTORY_CONFIGS.find(
      (c) => c.key === 'mi-oakland-county-directory',
    );
    if (!oakland) throw new Error('missing Oakland config');

    const page: PdfItem[] = [
      item(60, 740, 'CHARTER TOWNSHIP OF BLOOMFIELD'),
      item(60, 720, 'Supervisor: Claire Brooks (R) 248-555-0101 cbrooks@example.gov'),
      item(60, 700, 'Clerk: Victor Alvarez (D) term ending 2028'),
      item(60, 680, 'Treasurer: Riley Park (R) 1200 Civic Dr, Bloomfield MI 48302'),
      item(60, 660, 'Trustees:'),
      item(80, 640, 'Avery Collins (R) term ending 2028'),
      item(80, 620, 'Taylor Morgan (D) Appt 03/2026'),
      item(80, 600, 'Expired Member term ending 2024'),
      item(60, 580, 'Zoning Administrator: Ignored Staff'),
      item(60, 540, 'CITY OF ROYAL OAK'),
      item(60, 520, 'Mayor: Owen Carter 248-555-0190'),
      item(60, 500, 'City Commissioners: Maya Bennett; Lucas Foster'),
      item(60, 460, 'VILLAGE OF ORTONVILLE'),
      item(60, 440, 'President: Grace Kim'),
      item(60, 420, 'Trustees: Ethan Ross / Chloe Price'),
    ];

    const read = parseMiCountyDirectoryPdf([page], oakland, {
      sourceUrl: oakland.url,
      readOn: '2026-12-24',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(
      read.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.selection,
      ]),
    ).toEqual([
      ['city', 'Royal Oak', 'Commissioner', 'Lucas Foster', null, 'elected'],
      ['city', 'Royal Oak', 'Commissioner', 'Maya Bennett', null, 'elected'],
      ['city', 'Royal Oak', 'Mayor', 'Owen Carter', null, 'elected'],
      ['township', 'Bloomfield', 'Clerk', 'Victor Alvarez', 'Democratic', 'elected'],
      ['township', 'Bloomfield', 'Supervisor', 'Claire Brooks', 'Republican', 'elected'],
      ['township', 'Bloomfield', 'Treasurer', 'Riley Park', 'Republican', 'elected'],
      ['township', 'Bloomfield', 'Trustee', 'Avery Collins', 'Republican', 'elected'],
      ['township', 'Bloomfield', 'Trustee', 'Taylor Morgan', 'Democratic', 'appointed'],
      ['village', 'Ortonville', 'President', 'Grace Kim', null, 'elected'],
      ['village', 'Ortonville', 'Trustee', 'Chloe Price', null, 'elected'],
      ['village', 'Ortonville', 'Trustee', 'Ethan Ross', null, 'elected'],
    ]);
    const serialized = JSON.stringify(read);
    expect(serialized).not.toMatch(/555-0101|555-0190|example\.gov|Civic Dr|Expired Member/u);
  });

  it('streams ArcGIS JSON with transientStream enabled and handles HTTP refusals', async () => {
    const bucket = createMemoryBucket();
    const jsonBody = Buffer.from(
      JSON.stringify({
        features: [
          {
            attributes: {
              County: 'Ingham',
              CountyFIPS: '26065',
              DistrictCode: '05',
              DistrictName: 'District 5',
              Commissioner: 'Jordan Rivera',
              Party: 'D',
            },
          },
        ],
      }),
    );
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.url).toBe(MI_GIS_COMMISSIONERS_URL);
        const verdict = await consume(Readable.from([jsonBody]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: jsonBody.length,
        });
        return {
          kind: 'streamed',
          bytes: jsonBody.length,
          finalUrl: req.url,
          status: 200,
          aborted: verdict === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') });
    const ok = await readMiGisCountyCommissioners(ctx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.rows).toHaveLength(1);
      expect(ok.rows[0]?.holder?.full).toBe('Jordan Rivera');
    }

    const refusingFetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream() {
        return Promise.resolve({
          kind: 'error',
          reason: 'http_status',
          status: 403,
        });
      },
    };
    const refusedCtx = fixtureContext({
      bucket,
      fetcher: refusingFetcher,
      now: new Date('2026-12-24T12:00:00.000Z'),
    });
    const eaton = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-eaton-directory');
    if (!eaton) throw new Error('missing Eaton config');
    const refused = await readMiCountyDirectory(refusedCtx, eaton);
    expect(refused.kind).toBe('refused');
  });

  it('parses MM/YYYY term ends (11/2024) and drops expired rows on Benzie directory pages', () => {
    const benzie = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-benzie-directory');
    if (!benzie) throw new Error('missing Benzie config');

    const page: PdfItem[] = [
      item(40, 720, 'Almira Township'),
      item(40, 700, 'Supervisor: Mark Expired 11/2024'),
      item(40, 680, 'Clerk: Nora Active 11/2028'),
    ];

    const read = parseMiCountyDirectoryPdf([page], benzie, {
      sourceUrl: benzie.url,
      readOn: '2026-12-26',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Clerk', 'Nora Active', '2028-11'],
    ]);
  });
});

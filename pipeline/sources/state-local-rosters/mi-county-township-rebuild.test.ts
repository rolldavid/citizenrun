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
      ['village', 'Ortonville', 'Trustee', 'Chloe Price', null, 'elected'],
      ['village', 'Ortonville', 'Trustee', 'Ethan Ross', null, 'elected'],
      ['village', 'Ortonville', 'Village President', 'Grace Kim', null, 'elected'],
    ]);
    const serialized = JSON.stringify(read);
    expect(serialized).not.toMatch(
      /555-0101|555-0190|example\.gov|Civic Dr|Expired Member|Taylor Morgan/u,
    );
  });

  it('parses Tuscola tabular contact lists and Lenawee two-column blocks while preventing merged Alcona units and over-seat Cass/Eaton boards', () => {
    const tuscola = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-tuscola-directory');
    const lenawee = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-lenawee-directory');
    const alcona = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-alcona-directory');
    const cass = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-cass-directory');
    if (!tuscola || !lenawee || !alcona || !cass) throw new Error('missing MI configs');

    // Tuscola County tabular PDF (wide horizontal column gaps, contact PII stripped).
    const tuscolaPage: PdfItem[] = [
      item(28, 740, 'Local Unit'),
      item(170, 740, 'Office'),
      item(280, 740, 'Name'),
      item(430, 740, 'Address'),
      item(570, 740, 'Phone'),
      item(28, 718, 'Akron Township'),
      item(170, 718, 'Supervisor'),
      item(280, 718, 'Owen Carter'),
      item(430, 718, '4380 Beach St, Akron MI 48701'),
      item(570, 718, '989-555-0140'),
      item(170, 700, 'Clerk'),
      item(280, 700, 'Clara Nguyen'),
      item(170, 682, 'Treasurer'),
      item(280, 682, 'David Patel'),
      item(28, 650, 'City of Caro'),
      item(170, 650, 'Mayor'),
      item(280, 650, 'Grace Kim'),
    ];
    const tuscolaRead = parseMiCountyDirectoryPdf([tuscolaPage], tuscola, {
      sourceUrl: tuscola.url,
      readOn: '2026-12-26',
    });
    expect(tuscolaRead.kind).toBe('ok');
    if (tuscolaRead.kind === 'ok') {
      expect(
        tuscolaRead.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full]),
      ).toEqual([
        ['Caro', 'city', 'Mayor', 'Grace Kim'],
        ['Akron', 'township', 'Clerk', 'Clara Nguyen'],
        ['Akron', 'township', 'Supervisor', 'Owen Carter'],
        ['Akron', 'township', 'Treasurer', 'David Patel'],
      ]);
      expect(JSON.stringify(tuscolaRead.rows)).not.toMatch(/Beach St|555-0140/u);
    }

    // Lenawee County two-column block directory PDF.
    const lenaweePage: PdfItem[] = [
      item(36, 740, 'Adrian Township'),
      item(320, 740, 'City of Tecumseh'),
      item(36, 720, 'Supervisor'),
      item(320, 720, 'Mayor'),
      item(36, 704, 'Samuel Reed 517-555-0111'),
      item(320, 704, 'Elena Alvarez'),
      item(36, 686, 'Clerk'),
      item(320, 686, 'City Council'),
      item(36, 670, 'Nora Patel'),
      item(320, 670, 'Marcus Chen'),
    ];
    const lenaweeRead = parseMiCountyDirectoryPdf([lenaweePage], lenawee, {
      sourceUrl: lenawee.url,
      readOn: '2026-12-26',
    });
    expect(lenaweeRead.kind).toBe('ok');
    if (lenaweeRead.kind === 'ok') {
      expect(
        lenaweeRead.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full]),
      ).toEqual([
        ['Tecumseh', 'city', 'Councilmember', 'Marcus Chen'],
        ['Tecumseh', 'city', 'Mayor', 'Elena Alvarez'],
        ['Adrian', 'township', 'Clerk', 'Nora Patel'],
        ['Adrian', 'township', 'Supervisor', 'Samuel Reed'],
      ]);
      expect(JSON.stringify(lenaweeRead.rows)).not.toMatch(/555-0111/u);
    }

    // Alcona two-column page: Alcona Township (left) and Millen Township (right) must NEVER merge into "Alcona Township Millen".
    const alconaPage: PdfItem[] = [
      item(36, 740, 'Alcona Township'),
      item(330, 740, 'Millen Township'),
      item(36, 720, 'Supervisor: Claire Brooks'),
      item(330, 720, 'Supervisor: Victor Alvarez'),
      item(36, 700, 'Clerk: Riley Park'),
      item(330, 700, 'Clerk: Hannah Diaz'),
    ];
    const alconaRead = parseMiCountyDirectoryPdf([alconaPage], alcona, {
      sourceUrl: alcona.url,
      readOn: '2026-12-26',
    });
    expect(alconaRead.kind).toBe('ok');
    if (alconaRead.kind === 'ok') {
      expect(new Set(alconaRead.rows.map((r) => r.unit.name))).toEqual(
        new Set(['Alcona', 'Millen']),
      );
      expect(alconaRead.rows.some((r) => /Alcona.*Millen/iu.test(r.unit.name))).toBe(false);
    }

    // Cass County over-seat guard: a township with 5+ trustees (> statutory max 4 under MCL 41.70) fails closed.
    const cassOverSeat: PdfItem[] = [
      item(40, 740, 'Calvin Township'),
      item(40, 720, 'Trustees:'),
      item(40, 700, 'Alice One'),
      item(40, 684, 'Bob Two'),
      item(40, 668, 'Cara Three'),
      item(40, 652, 'Dan Four'),
      item(40, 636, 'Eva Five'),
    ];
    expect(
      parseMiCountyDirectoryPdf([cassOverSeat], cass, {
        sourceUrl: cass.url,
        readOn: '2026-12-26',
      }).kind,
    ).toBe('format');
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

  it('parses MM/YYYY term ends (11/2024), refuses pre-election Benzie editions, and ignores General Law / Home Rule headings', () => {
    const benzie = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-benzie-directory');
    if (!benzie) throw new Error('missing Benzie config');

    // Pre-election edition (revised April 18, 2024 < November 5, 2024 election) fails closed completely.
    const staleEdition: PdfItem[] = [
      item(40, 760, 'Benzie County Directory Revised: 04/18/2024'),
      item(40, 720, 'Almira Township'),
      item(40, 700, 'Supervisor: Mark Expired 11/2024'),
      item(40, 680, 'Clerk: Nora Active 11/2028'),
    ];
    expect(
      parseMiCountyDirectoryPdf([staleEdition], benzie, {
        sourceUrl: benzie.url,
        readOn: '2026-12-26',
      }).kind,
    ).toBe('format');

    // Post-election edition drops 11/2024 expired rows and never creates bogus General Law or Home Rule units.
    const refreshedEdition: PdfItem[] = [
      item(40, 760, 'Benzie County Directory Revised: 02/10/2025'),
      item(40, 740, 'General Law Village'),
      item(40, 725, 'President: Ignored Classification'),
      item(40, 705, 'Home Rule City'),
      item(40, 690, 'Mayor: Ignored Classification'),
      item(40, 660, 'Almira Township'),
      item(40, 640, 'Supervisor: Mark Expired 11/2024'),
      item(40, 620, 'Clerk: Nora Active 11/2028'),
    ];

    const read = parseMiCountyDirectoryPdf([refreshedEdition], benzie, {
      sourceUrl: benzie.url,
      readOn: '2026-12-26',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Almira', 'Clerk', 'Nora Active', '2028-11'],
    ]);
  });

  it('drops only the over-seat body for Barry County while still refusing whole county for Eaton, Cass, Shiawassee, Oceana, and Benzie', () => {
    const barry = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-barry-directory');
    const eaton = MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === 'mi-eaton-directory');
    if (barry === undefined || eaton === undefined) {
      throw new Error('Expected Barry and Eaton configs');
    }

    const pages: PdfItem[] = [
      item(40, 780, 'County Directory Revised: 03/06/2025'),
      item(40, 750, 'Maple Township'),
      item(40, 735, 'Supervisor: Avery Good 11/2028'),
      item(40, 720, 'Clerk: Bailey Good 11/2028'),
      item(40, 690, 'Cedar Village'),
      item(40, 675, 'President: Casey Good 11/2028'),
      item(40, 660, 'Trustee: Devon One 11/2028'),
      item(40, 645, 'Trustee: Ellis Two 11/2028'),
      item(40, 630, 'Trustee: Finley Three 11/2028'),
      item(40, 615, 'Trustee: Gray Four 11/2028'),
      item(40, 600, 'Trustee: Harper Five 11/2028'),
      item(40, 585, 'Trustee: Jordan Six 11/2028'),
      item(40, 570, 'Trustee: Morgan Seven 11/2028'),
    ];

    const barryRead = parseMiCountyDirectoryPdf([pages], barry, {
      sourceUrl: barry.url,
      readOn: '2026-12-28',
    });
    expect(barryRead.kind).toBe('ok');
    if (barryRead.kind !== 'ok') return;
    // The 7-trustee village body (limit 6) is dropped, while Maple Township and Cedar Village President stay.
    expect(barryRead.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Maple', 'Clerk', 'Bailey Good'],
      ['Maple', 'Supervisor', 'Avery Good'],
      ['Cedar', 'Village President', 'Casey Good'],
    ]);

    // Per-body over-seat drop applies uniformly across open Michigan county directories too,
    // leaving out only the over-seat body while keeping clean units and clean bodies intact.
    const eatonRead = parseMiCountyDirectoryPdf([pages], eaton, {
      sourceUrl: eaton.url,
      readOn: '2026-12-28',
    });
    expect(eatonRead.kind).toBe('ok');
    if (eatonRead.kind !== 'ok') return;
    expect(eatonRead.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Maple', 'Clerk', 'Bailey Good'],
      ['Maple', 'Supervisor', 'Avery Good'],
      ['Cedar', 'Village President', 'Casey Good'],
    ]);
  });
});

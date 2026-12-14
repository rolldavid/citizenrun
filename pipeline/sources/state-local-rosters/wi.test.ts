import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { PdfItem } from './va.ts';
import {
  WI_DIRECTORY_PAGE,
  findClerkReports,
  parseClerkReport,
  readWisconsinClerks,
} from './wi.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'wi');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const DOCS = 'https://elections.wi.gov/sites/default/files/documents/';
const COUNTY_REPORT = `${DOCS}WI%20County%20Clerks%20Updated%2012-9-2026.pdf`;
const MUNICIPAL_REPORT = `${DOCS}WI%20Municipal%20Clerks%20Updated%2012-9-2026.pdf`;
const SOURCE = { sourceUrl: COUNTY_REPORT, readOn: '2026-12-14', asOf: null };

async function saved(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, name))).bytes;
}
async function savedItems(name: string): Promise<PdfItem[][]> {
  return (JSON.parse(Buffer.from(await saved(name)).toString('utf8')) as { pages: PdfItem[][] })
    .pages;
}

function available(url: string, stamp: string | null): string {
  return JSON.stringify({
    url,
    archived_snapshots:
      stamp === null
        ? {}
        : {
            closest: {
              status: '200',
              available: true,
              url: `http://web.archive.org/web/${stamp}/${url}`,
              timestamp: stamp,
            },
          },
  });
}
const availableUrl = (url: string): string =>
  `https://archive.org/wayback/available?${new URLSearchParams({ url }).toString()}`;
const captureUrl = (stamp: string, url: string): string =>
  `https://web.archive.org/web/${stamp}id_/${url}`;

describe('findClerkReports', () => {
  it('finds both reports on the directory page, resolved on its own address', async () => {
    expect(findClerkReports(Buffer.from(await saved('directory.html')).toString('utf8'))).toEqual([
      { kind: 'county', url: COUNTY_REPORT },
      { kind: 'municipal', url: MUNICIPAL_REPORT },
    ]);
    expect(findClerkReports('<p>none</p>')).toEqual([]);
  });
});

describe('parseClerkReport', () => {
  it('reads each county clerk with the county site and the last update', async () => {
    const { rows, unread } = parseClerkReport(
      await savedItems('county-clerks.pdf.items.json'),
      'county',
      SOURCE,
    );
    expect(unread).toEqual([]);
    expect(rows.map((row) => [row.unit.name, row.holder?.full, row.unitSite, row.asOf])).toEqual([
      ['ADAMS', 'LIANA GLAVIN', 'https://www.co.adams.wi.us/', '2022-10-03'],
      ['ASHLAND', 'HEATHER SCHUTTE', 'https://ashlandcountywi.gov/', '2025-06-10'],
      ['BARRON', 'JESSICA HODEK', 'https://www.barroncountywi.gov/', '2025-10-17'],
      ['BAYFIELD', 'LYNN M DIVINE', 'https://www.bayfieldcounty.org/', '2023-09-21'],
      ['BROWN', 'PATRICK W MOYNIHAN', 'https://www.browncountywi.gov/', '2024-01-10'],
    ]);
    expect(rows[0]).toMatchObject({
      directory: 'wi-wec-clerks',
      unit: { state: 'WI', name: 'ADAMS', kind: 'county', county: null },
      officeTitle: 'COUNTY CLERK',
      holder: { first: 'LIANA', last: 'GLAVIN' },
      quote: 'ADAMS COUNTY - 01 COUNTY CLERK: LIANA GLAVIN https://www.co.adams.wi.us/',
    });
  });

  it('reads each municipal clerk, joining a wrapped name or web site', async () => {
    const { rows, unread } = parseClerkReport(
      await savedItems('municipal-clerks.pdf.items.json'),
      'municipal',
      { ...SOURCE, sourceUrl: MUNICIPAL_REPORT },
    );
    expect(unread).toEqual([]);
    expect(
      rows.map((row) => [row.unit.name, row.unit.kind, row.unit.county, row.holder?.full]),
    ).toEqual([
      ['ADAMS', 'town', 'ADAMS', 'MIRANDA CHRISTENSEN'],
      ['BIG FLATS', 'town', 'ADAMS', 'TERRI L HORACEK'],
      ['COLBURN', 'town', 'ADAMS', 'TERRI L HORACEK'],
      ['DELL PRAIRIE', 'town', 'ADAMS', 'JONI GEHRKE'],
      ['EASTON', 'town', 'ADAMS', 'CHERIE BARNIER'],
    ]);
    expect(rows[1]).toMatchObject({
      officeTitle: 'CLERK',
      unitSite: 'https://bigflatswi.com/',
      asOf: '2024-01-16',
    });
    expect(rows[3]?.unitSite).toBeNull();
    expect(rows[4]?.unitSite).toBe('https://www.co.adams.wi.us/government/municipalities');
  });

  it('never lets a deputy, an address, a phone or a fax into a row', async () => {
    const pages = [
      ...(await savedItems('county-clerks.pdf.items.json')),
      ...(await savedItems('municipal-clerks.pdf.items.json')),
    ];
    expect(JSON.stringify(pages)).toMatch(/EXAMPLE ST/u);
    const text = JSON.stringify([
      parseClerkReport(pages, 'county', SOURCE),
      parseClerkReport(pages, 'municipal', SOURCE),
    ]);
    expect(text).not.toMatch(/DEPUTY|EXAMPLE|555|00000|Phone|Fax/u);
  });
});

describe('readWisconsinClerks', () => {
  const items = (bytes: Uint8Array): Promise<PdfItem[][]> =>
    Promise.resolve(
      (JSON.parse(Buffer.from(bytes).toString('utf8')) as { pages: PdfItem[][] }).pages,
    );

  it('reads the directory and the reports from their captures when the host challenges', async () => {
    const bucket = createMemoryBucket();
    const pageStamp = '20261211170253';
    const countyStamp = '20261210000000';
    const json = 'application/json';
    const fetcher = fakeFetcher(bucket, {
      [WI_DIRECTORY_PAGE]: { kind: 'challenge', status: 403 },
      [availableUrl(WI_DIRECTORY_PAGE)]: {
        body: available(WI_DIRECTORY_PAGE, pageStamp),
        contentType: json,
      },
      [captureUrl(pageStamp, WI_DIRECTORY_PAGE)]: {
        body: await saved('directory.html'),
        contentType: 'text/html',
      },
      [COUNTY_REPORT]: { kind: 'challenge', status: 403 },
      [availableUrl(COUNTY_REPORT)]: {
        body: available(COUNTY_REPORT, countyStamp),
        contentType: json,
      },
      [captureUrl(countyStamp, COUNTY_REPORT)]: {
        body: await saved('county-clerks.pdf.items.json'),
        contentType: 'application/pdf',
      },
      [MUNICIPAL_REPORT]: { kind: 'challenge', status: 403 },
      [availableUrl(MUNICIPAL_REPORT)]: {
        body: available(MUNICIPAL_REPORT, null),
        contentType: json,
      },
    });
    const read = await readWisconsinClerks(fixtureContext({ bucket, fetcher, now: NOW }), {
      pdfItems: items,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    // The municipal report has no capture: it waits for the owner's local fetch.
    expect(read.refused).toEqual([MUNICIPAL_REPORT]);
    expect(read.counts).toMatchObject({ documents: 2, rows: 5, holders: 5, droppedContact: 0 });
    expect(read.rows[0]).toMatchObject({
      sourceUrl: captureUrl(countyStamp, COUNTY_REPORT),
      // The report's own last-update date wins over the capture's date.
      asOf: '2022-10-03',
    });
  });

  it('reports a directory page with no capture as refused, and one with no reports as not found', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answers: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answers), now: NOW });
    expect(
      await readWisconsinClerks(
        ctx({
          [WI_DIRECTORY_PAGE]: { kind: 'challenge', status: 403 },
          [availableUrl(WI_DIRECTORY_PAGE)]: {
            body: available(WI_DIRECTORY_PAGE, null),
            contentType: 'application/json',
          },
        }),
      ),
    ).toEqual({ kind: 'refused', directory: 'wi-wec-clerks', url: WI_DIRECTORY_PAGE, status: 403 });
    expect(
      await readWisconsinClerks(
        ctx({ [WI_DIRECTORY_PAGE]: { body: '<p>Moved</p>', contentType: 'text/html' } }),
      ),
    ).toEqual({ kind: 'not_found', directory: 'wi-wec-clerks', url: WI_DIRECTORY_PAGE });
  });
});

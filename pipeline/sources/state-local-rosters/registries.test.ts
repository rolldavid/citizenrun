import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCrawlRegistries } from '../../crawl/registry-schema.ts';
import type { CrawlRegistries } from '../../crawl/registry-schema.ts';
import { loadRegistries } from '../../lib/data-files.ts';
import type { RegistryEntry } from '../../lib/data-files.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  SC_SPD_DIRECTORY,
  SC_SPD_DIRECTORY_URL,
  parseScSpdDirectory,
  parseScSpdDistricts,
  planRosters,
  readRegistryRosters,
  readScSpdDirectory,
  rosterEntries,
  selectionOf,
} from './registries.ts';
import type { PdfItem } from './va.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'registries');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const SOURCE = { sourceUrl: SC_SPD_DIRECTORY_URL, readOn: '2026-12-14' };
const FIXTURE = 'sc-spd-directory-2024.pdf.items.json';

async function saved(): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, FIXTURE))).bytes;
}
const itemsOf = (bytes: Uint8Array): Promise<PdfItem[][]> =>
  Promise.resolve(
    (JSON.parse(Buffer.from(bytes).toString('utf8')) as { pages: PdfItem[][] }).pages,
  );

describe('parseScSpdDirectory', () => {
  it('reads each board member with the district, county, selection, term end and title', async () => {
    const { rows, unread } = parseScSpdDirectory(await itemsOf(await saved()), SOURCE);
    expect(unread).toEqual([]);
    expect(rows.map((row) => [row.unit.name, row.holder?.full, row.termEnd, row.role])).toEqual([
      [
        'Donalds - Due West Water and Sewer Authority',
        'Hartwell Anthony Williamson',
        '2026-06-30',
        'Member',
      ],
      [
        'Donalds - Due West Water and Sewer Authority',
        'Ralph Dee McDill Jr.',
        '2026-06-30',
        'Secretary-Treasurer',
      ],
      ['Donalds - Due West Water and Sewer Authority', 'Steven D. Dunlap', '2025-06-30', 'Member'],
      ['Donalds - Due West Water and Sewer Authority', 'Wayne E. Hannah', '2026-06-30', 'Member'],
      [
        'Donalds - Due West Water and Sewer Authority',
        'Ernest T. Campbell',
        '2026-06-30',
        'Member',
      ],
      ['Donalds - Due West Water and Sewer Authority', 'Katie U. Parnell', '2027-06-30', 'Chair'],
      ['Donalds - Due West Water and Sewer Authority', 'Eric Gray', '2025-06-30', 'Vice Chair'],
      ['Starr - Iva Water and Sewer District', 'Billy Peele', '2027-03-01', 'Member'],
      // The table carries on over the page break.
      ['Starr - Iva Water and Sewer District', 'John R. Hawkins', '2024-03-01', 'Vice-Chairman'],
      ['Starr - Iva Water and Sewer District', 'Robert Stan Adams', '2022-03-01', 'Member'],
      ['Starr - Iva Water and Sewer District', 'John Michael Thomas', '2026-03-01', 'Chairman'],
      ['Starr - Iva Water and Sewer District', 'Thomas C. Dickerson', '2026-03-01', 'Member'],
      ['Starr - Iva Water and Sewer District', 'James Levis Herron', '2028-03-01', 'Member'],
      ['Bath Water and Sewer District', 'Billy L. Kight', '2030-06-30', 'Chairman'],
      ['Bath Water and Sewer District', 'Russell Whitaker', '2028-11-01', 'Commissioner'],
      ['Bath Water and Sewer District', 'Jerry Cromer', '2026-06-30', 'Commissioner'],
    ]);
    expect(rows[0]).toMatchObject({
      directory: 'sc-sos-spd-directory',
      unit: {
        state: 'SC',
        name: 'Donalds - Due West Water and Sewer Authority',
        kind: 'special_district',
        county: 'Abbeville',
      },
      officeTitle: 'Board of Directors',
      bodyName: 'Board of Directors',
      selection: 'appointed',
      quote:
        'Donalds - Due West Water and Sewer Authority, SPD # 42 | Selection Method: Appointed by Governor | Hartwell Anthony Williamson | 06/30/2026 | Member',
    });
    expect(rows.at(-1)).toMatchObject({
      unit: { county: 'Aiken' },
      selection: 'elected',
      bodySize: 3,
    });
    expect(rows[0]?.bodySize).toBeNull();

    // Board-level summaries carry selection method and only store odd sizes (3, 5, 7, 9) for elected boards.
    const { districts } = parseScSpdDistricts(await itemsOf(await saved()), SOURCE);
    expect(districts.map((d) => [d.name, d.selection, d.memberCount, d.verifiedBoardSize])).toEqual(
      [
        ['Donalds - Due West Water and Sewer Authority', 'appointed', 7, null],
        ['Starr - Iva Water and Sewer District', 'appointed', 6, null],
        ['Bath Water and Sewer District', 'elected', 3, 3],
        ['Beech Island Rural Community Water and Sewer District', null, 0, null],
      ],
    );
  });

  it('never lets a contact name, address, phone or email into a row', async () => {
    const pages = await itemsOf(await saved());
    expect(JSON.stringify(pages)).toMatch(/office@example\.test/u);
    const text = JSON.stringify(parseScSpdDirectory(pages, SOURCE));
    expect(text).not.toMatch(/Example|555|@|Phone|Email|Boundaries|Revenue/u);
  });
});

describe('selectionOf', () => {
  it('reads only plain statements of election or appointment', () => {
    expect(selectionOf('Appointed by legislative delegation')).toBe('appointed');
    expect(selectionOf('Elected by Residents')).toBe('elected');
    expect(selectionOf('General Election')).toBe('elected');
    expect(selectionOf("Elected by Special Purpose District's Board")).toBeNull();
    expect(selectionOf('6 elected, 1 at large')).toBeNull();
    expect(selectionOf('')).toBeNull();
  });
});

describe('readScSpdDirectory', () => {
  it('reads the PDF through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SC_SPD_DIRECTORY_URL]: { body: await saved(), contentType: 'application/pdf' },
    });
    const read = await readScSpdDirectory(fixtureContext({ bucket, fetcher, now: NOW }), {
      pdfItems: itemsOf,
    });
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [SC_SPD_DIRECTORY_URL, 'adapter', 'SC'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      counts: { documents: 1, rows: 16, holders: 16, droppedContact: 0, unread: 0 },
    });
  });

  it('reports a refusal and a file with no districts', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answers: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answers), now: NOW });
    expect(
      await readScSpdDirectory(ctx({ [SC_SPD_DIRECTORY_URL]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: SC_SPD_DIRECTORY.key,
      url: SC_SPD_DIRECTORY_URL,
      status: 403,
    });
    expect(
      await readScSpdDirectory(
        ctx({ [SC_SPD_DIRECTORY_URL]: { body: '{"pages":[[]]}', contentType: 'application/pdf' } }),
        {
          pdfItems: itemsOf,
        },
      ),
    ).toEqual({ kind: 'not_found', directory: SC_SPD_DIRECTORY.key, url: SC_SPD_DIRECTORY_URL });
  });
});

describe('the register rosters', () => {
  it('has a reader for every roster the registers list', async () => {
    const plan = planRosters(rosterEntries(await loadRegistries(), await loadCrawlRegistries()));
    expect(plan.noReader).toEqual([]);
    expect(plan.here.map(({ entry }) => entry.url)).toEqual([SC_SPD_DIRECTORY_URL]);
    expect(plan.elsewhere.map(({ entry, reader }) => [entry.state, reader])).toEqual([
      ['TX', 'the Texas Comptroller special-district reader'],
      ['MD', 'md-manual'],
      ['MD', 'md-manual'],
    ]);
  });

  it('reads only the states in scope and reports a roster no reader reads', async () => {
    const registries: RegistryEntry[] = [
      {
        state: 'SC',
        name: 'South Carolina Special Purpose Districts 2024 Biennial Directory',
        url: SC_SPD_DIRECTORY_URL,
        publisher: 'South Carolina Secretary of State',
        licence_text: 'No licence stated',
        retrieved_on: '2026-12-14',
        provides: ['district_list', 'rosters'],
      },
      {
        state: 'ZZ',
        name: 'A test roster',
        url: 'https://example.test/roster.pdf',
        publisher: 'Test',
        licence_text: 'None',
        retrieved_on: '2026-12-14',
        provides: ['rosters'],
      },
    ];
    const crawl: CrawlRegistries = { entries: [], termsDecisions: [] };
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SC_SPD_DIRECTORY_URL]: { body: await saved(), contentType: 'application/pdf' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const none = await readRegistryRosters(ctx, {
      states: ['TX'],
      registries,
      crawl,
      pdfItems: itemsOf,
    });
    expect(none).toEqual({ reads: [], elsewhere: [], noReader: [] });
    expect(fetcher.requests).toEqual([]);
    const all = await readRegistryRosters(ctx, {
      states: 'all',
      registries,
      crawl,
      pdfItems: itemsOf,
    });
    expect(all.reads.map((read) => [read.kind, read.directory])).toEqual([
      ['ok', 'sc-sos-spd-directory'],
    ]);
    expect(all.noReader.map((entry) => entry.url)).toEqual(['https://example.test/roster.pdf']);
  });
});

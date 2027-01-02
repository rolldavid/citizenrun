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
  normalizeScSpdDistrictName,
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
  it('emits only active elected board members by default while preserving full district summaries', async () => {
    const { rows, unread, districts } = parseScSpdDistricts(await itemsOf(await saved()), SOURCE);
    expect(unread).toEqual([]);
    // Appointed boards are filtered out by default; elected members within the 1-year reader floor
    // are kept so stage 9 decides past-term holds.
    expect(rows.map((row) => [row.unit.name, row.holder?.full, row.termEnd, row.role])).toEqual([
      ['Bath Water and Sewer District', 'Billy L. Kight', '2030-06-30', 'Chairman'],
      ['Bath Water and Sewer District', 'Russell Whitaker', '2028-11-01', 'Commissioner'],
      ['Bath Water and Sewer District', 'Jerry Cromer', '2026-06-30', 'Commissioner'],
    ]);
    // Past the 1-year reader floor (`2027-12-14`), expired 2026-06-30 members are filtered out.
    const pastFloor = parseScSpdDistricts(await itemsOf(await saved()), {
      ...SOURCE,
      readOn: '2027-12-14',
    });
    expect(
      pastFloor.rows.map((row) => [row.unit.name, row.holder?.full, row.termEnd, row.role]),
    ).toEqual([
      ['Bath Water and Sewer District', 'Billy L. Kight', '2030-06-30', 'Chairman'],
      ['Bath Water and Sewer District', 'Russell Whitaker', '2028-11-01', 'Commissioner'],
    ]);
    expect(rows[0]).toMatchObject({
      directory: 'sc-sos-spd-directory',
      unit: {
        state: 'SC',
        name: 'Bath Water and Sewer District',
        kind: 'special_district',
        county: 'Aiken',
      },
      officeTitle: 'Board of Directors',
      bodyName: 'Board of Directors',
      selection: 'elected',
      bodySize: 3,
    });

    // Board-level summaries still carry every district's selection method and verified odd size.
    expect(districts.map((d) => [d.name, d.selection, d.memberCount, d.verifiedBoardSize])).toEqual(
      [
        ['Donalds - Due West Water and Sewer Authority', 'appointed', 7, null],
        ['Starr - Iva Water and Sewer District', 'appointed', 6, null],
        ['Bath Water and Sewer District', 'elected', 3, 3],
        ['Beech Island Rural Community Water and Sewer District', null, 0, null],
      ],
    );

    // Full unfiltered inspection remains available when requested explicitly.
    const all = parseScSpdDirectory(await itemsOf(await saved()), {
      ...SOURCE,
      includeAppointedAndExpired: true,
    });
    expect(all.rows).toHaveLength(16);
    expect(all.rows[0]).toMatchObject({
      unit: { name: 'Donalds - Due West Water and Sewer Authority', county: 'Abbeville' },
      selection: 'appointed',
      bodySize: null,
    });
  });

  it('normalizes verified South Carolina SPD alternate spellings and Greenville/rural-water canonical names', () => {
    expect(normalizeScSpdDistrictName('Hilton Head No. 1 Public Service District')).toBe(
      'Hilton Head Public Service District 1',
    );
    expect(normalizeScSpdDistrictName('St. Andrew Public Service District')).toBe(
      'St. Andrews Public Service District',
    );
    expect(normalizeScSpdDistrictName('Dalzell Rural Community Water District')).toBe(
      'Dalzell Water District',
    );
    expect(normalizeScSpdDistrictName('Bethlehem - Roanoke Rural Community Water District')).toBe(
      'Bethlehem-Roanoke Rural Community Water District',
    );
    expect(normalizeScSpdDistrictName('Santuck-Carlisle Fire District')).toBe(
      'Santuck Fire District',
    );
    expect(normalizeScSpdDistrictName('Piedmont Public Service District')).toBe(
      'Piedmont Public Service District',
    );
    expect(normalizeScSpdDistrictName('Piedmont Public Service Area Commission')).toBe(
      'Piedmont Public Service District',
    );
    expect(normalizeScSpdDistrictName('Parker Sewer and Fire Sub-District')).toBe(
      'Parker Sewer and Fire Subdistrict',
    );
    expect(normalizeScSpdDistrictName('Gowensville Fire Department')).toBe(
      'Gowensville Fire District',
    );
    expect(normalizeScSpdDistrictName('Dunklin Fire District')).toBe('Dunklin Fire District');
    expect(normalizeScSpdDistrictName('North Greenville Fire District')).toBe(
      'North Greenville Fire District',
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
      counts: { documents: 1, rows: 3, holders: 3, droppedContact: 0, unread: 0 },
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

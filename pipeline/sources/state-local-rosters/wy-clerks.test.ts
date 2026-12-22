import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  WY_CLERKS_URL,
  WY_COUNTY_CLERKS,
  officialWyCountyUrl,
  parseWyomingClerkItems,
  readWyomingCountyClerks,
  wyomingClerkTitle,
  type WyPdfItem,
} from './wy-clerks.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

describe('wyomingClerkTitle and officialWyCountyUrl', () => {
  it('maps Wyoming counties to canonical county clerk titles', () => {
    expect(wyomingClerkTitle('Albany County', 'County Clerk')).toBe('Albany County Clerk');
    expect(wyomingClerkTitle('Big Horn County', 'County Clerk')).toBe('Big Horn County Clerk');
    expect(wyomingClerkTitle('Albany County', 'Sheriff')).toBeNull();
  });

  it('normalizes official county URLs and rejects state or social hosts', () => {
    expect(officialWyCountyUrl('www.albanycountywy.gov/clerk')).toBe(
      'https://www.albanycountywy.gov/',
    );
    expect(officialWyCountyUrl('https://sos.wyo.gov/')).toBeNull();
    expect(officialWyCountyUrl('https://www.facebook.com/wyoming')).toBeNull();
  });
});

describe('parseWyomingClerkItems', () => {
  it('reconstructs two-column county clerk cards including split glyphs and version tags while dropping PII', () => {
    const page1: WyPdfItem[] = [
      { x: 200, y: 740, str: 'Wyoming County Clerks' },
      // Left column: Albany County
      { x: 111, y: 641, str: 'Albany County Clerk' },
      { x: 145, y: 616, str: 'Alex Fixture' },
      { x: 100, y: 590, str: '525 Grand Ave, Laramie, WY 82070' },
      { x: 100, y: 570, str: 'Ph. 307.555.0100' },
      { x: 100, y: 550, str: 'Email: clerk@albanycountywy.gov' },
      { x: 92, y: 527, str: 'Website: ' },
      { x: 139, y: 527, str: 'www.albanycountywy.gov' },
      // Right column: Sublette County with split name glyphs and Version footer on same y-line
      { x: 382, y: 641, str: 'Sublette County Clerk' },
      { x: 541, y: 642, str: 'Version 1.' },
      { x: 577, y: 642, str: '8' },
      { x: 420, y: 615, str: 'Blai' },
      { x: 445, y: 615, str: 'r' },
      { x: 452, y: 615, str: ' ' },
      { x: 456, y: 615, str: 'Fixture' },
      { x: 362, y: 526, str: 'Website: www.sublettecountywy.gov' },
      // Left column second card: Vacant seat ignored
      { x: 103, y: 460, str: 'Carbon County Clerk' },
      { x: 135, y: 430, str: 'Vacant' },
      { x: 85, y: 388, str: 'Website: www.carboncountywy.gov' },
    ];

    const parsed = parseWyomingClerkItems([page1], TODAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.counts).toEqual({
      documents: 1,
      rows: 2,
      holders: 2,
      droppedContact: 0,
      unread: 1,
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.unitSite])).toEqual([
      ['Albany County', 'Alex Fixture', 'https://www.albanycountywy.gov/'],
      ['Sublette County', 'Blair Fixture', 'https://www.sublettecountywy.gov/'],
    ]);
    for (const row of parsed.rows) {
      expect(row.quote).not.toContain('307');
      expect(row.quote).not.toContain('Grand Ave');
      expect(row.quote).not.toContain('@');
    }
  });

  it('returns format when the PDF lacks the expected title', () => {
    expect(
      parseWyomingClerkItems([[{ x: 100, y: 700, str: 'Unrelated Document' }]], TODAY),
    ).toEqual({
      kind: 'format',
      directory: WY_COUNTY_CLERKS.key,
      url: WY_CLERKS_URL,
    });
  });

  it('places Wyoming County Clerks and registers unit sites via placeDirectoryRows', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: WY_COUNTY_CLERKS.key,
          unit_name: 'Albany County',
          unit_kind: 'county',
          county: null,
          office_title: 'County Clerk',
          body_name: null,
          seat: null,
          name: 'Alex Fixture',
          first: 'Alex',
          last: 'Fixture',
          suffix: null,
          role: null,
          term_start: null,
          term_end: null,
          term_years: null,
          body_size: null,
          meeting_schedule: null,
          unit_site: 'https://www.albanycountywy.gov/',
          body_page: null,
          source_url: WY_CLERKS_URL,
          quote: 'Albany County Clerk — Alex Fixture',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:560001',
          kind: 'county',
          name: 'Albany County',
          state: 'WY',
          website: null,
        } as never,
      ],
      offices: [
        {
          slug: 'wy-albany-clerk',
          jurisdictionKey: 'census:560001',
          officeTypeId: 'county-clerk',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([['wy-albany-clerk', { title: 'Albany County Clerk', placeholder: false }]]),
      outcomes: { [WY_COUNTY_CLERKS.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['wy-albany-clerk', 'Alex Fixture'],
    ]);
    expect(placed.candidates['census:560001']).toEqual([
      { url: 'https://www.albanycountywy.gov/', found_via: 'state_directory' },
    ]);
  });
});

describe('readWyomingCountyClerks', () => {
  it('returns format when the fetched response is not a PDF', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WY_CLERKS_URL]: {
        body: Buffer.from('<html>Not a PDF</html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    const read = await readWyomingCountyClerks(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [WY_CLERKS_URL, 'adapter', 'WY'],
    ]);
    expect(read).toEqual({
      kind: 'format',
      directory: WY_COUNTY_CLERKS.key,
      url: WY_CLERKS_URL,
    });
  });
});

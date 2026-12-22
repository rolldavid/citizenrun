import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MT_DISTRICT_CLERKS,
  MT_LOCATOR_URL,
  montanaDistrictClerkTitle,
  parseMontanaDistrictPage,
  parseMontanaLocatorIndex,
  readMontanaDistrictClerks,
} from './mt-clerks.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

describe('montanaDistrictClerkTitle', () => {
  it('maps standard Montana counties and excludes consolidated city-counties', () => {
    expect(montanaDistrictClerkTitle('Gallatin County', 'Clerk of the District Court')).toBe(
      'Gallatin County Clerk of the District Court',
    );
    expect(montanaDistrictClerkTitle('Lewis and Clark County', 'Clerk of the District Court')).toBe(
      'Lewis and Clark County Clerk of the District Court',
    );
    expect(
      montanaDistrictClerkTitle('Silver Bow County', 'Clerk of the District Court'),
    ).toBeNull();
    expect(
      montanaDistrictClerkTitle('Deer Lodge County', 'Clerk of the District Court'),
    ).toBeNull();
    expect(montanaDistrictClerkTitle('Gallatin County', 'Sheriff')).toBeNull();
  });
});

describe('parseMontanaLocatorIndex and parseMontanaDistrictPage', () => {
  it('extracts sorted judicial district URLs and county lists from the locator index', () => {
    const html = `
      <select id="byCounty-1234">
        <option value="">Select a County</option>
        <option value="13thJudicialDistrict">Yellowstone County</option>
        <option value="1stJudicialDistrict">Broadwater County</option>
        <option value="1stJudicialDistrict">Lewis and Clark County</option>
      </select>
    `;
    expect(parseMontanaLocatorIndex(html)).toEqual([
      {
        slug: '1stJudicialDistrict',
        url: 'https://courts.mt.gov/CourtLocator/1stJudicialDistrict',
        counties: ['Broadwater County', 'Lewis and Clark County'],
      },
      {
        slug: '13thJudicialDistrict',
        url: 'https://courts.mt.gov/CourtLocator/13thJudicialDistrict',
        counties: ['Yellowstone County'],
      },
    ]);
  });

  it('parses multi-county and single-county clerk cards while dropping addresses, phones, and non-incumbents', () => {
    const dist1Html = `
      <div class="card">
        <div class="card-header">District Court Clerk and Location</div>
        <div class="card-body">
          <h5>CLERK OF BROADWATER DISTRICT COURT</h5>
          <p><strong>Alex Fixture</strong></p>
          <p><a href="https://maps.example.test">515 Broadway St.</a><br /><a href="tel:14065550100">(406) 555-0100</a></p>
          <h5>CLERK OF LEWIS &amp; CLARK DISTRICT COURT</h5>
          <p>&#8203;<strong>Blair Fixture</strong></p>
        </div>
      </div>
    `;
    const dist1 = parseMontanaDistrictPage(
      dist1Html,
      ['Broadwater County', 'Lewis and Clark County'],
      'https://courts.mt.gov/CourtLocator/1stJudicialDistrict',
      TODAY,
    );
    expect(dist1?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Broadwater County', 'Alex Fixture'],
      ['Lewis and Clark County', 'Blair Fixture'],
    ]);
    for (const row of dist1?.rows ?? []) {
      expect(row.quote).not.toContain('Broadway');
      expect(row.quote).not.toContain('406');
    }

    const dist13Html = `
      <div class="card">
        <div class="card-header">Clerk of District Court</div>
        <div class="card-body">
          <p><a href="https://maps.example.test">217 N. 27th St., Billings, MT 59107</a></p>
          <address><p><strong>Casey Fixture</strong><br /><a href="tel:14065550101">(406) 555-0101</a></p></address>
        </div>
      </div>
    `;
    const dist13 = parseMontanaDistrictPage(
      dist13Html,
      ['Yellowstone County'],
      'https://courts.mt.gov/CourtLocator/13thJudicialDistrict',
      TODAY,
    );
    expect(dist13?.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Yellowstone County', 'Casey Fixture'],
    ]);
  });

  it('places Montana Clerks of the District Court via placeDirectoryRows and skips consolidated units', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: MT_DISTRICT_CLERKS.key,
          unit_name: 'Gallatin County',
          unit_kind: 'county',
          county: null,
          office_title: 'Clerk of the District Court',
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
          unit_site: null,
          body_page: null,
          source_url: 'https://courts.mt.gov/CourtLocator/18thJudicialDistrict',
          quote: 'Gallatin County — Clerk of the District Court: Alex Fixture',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:300031',
          kind: 'county',
          name: 'Gallatin County',
          state: 'MT',
          website: null,
        } as never,
      ],
      offices: [
        {
          slug: 'mt-gallatin-clerk-district-court',
          jurisdictionKey: 'census:300031',
          officeTypeId: 'county-row-other',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'mt-gallatin-clerk-district-court',
          { title: 'Gallatin County Clerk of the District Court', placeholder: false },
        ],
      ]),
      outcomes: { [MT_DISTRICT_CLERKS.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['mt-gallatin-clerk-district-court', 'Alex Fixture'],
    ]);
  });
});

describe('readMontanaDistrictClerks', () => {
  it('reads the locator index and district pages through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const indexHtml = `
      <select id="byCounty-1">
        <option value="18thJudicialDistrict">Gallatin County</option>
      </select>
    `;
    const dist18Html = `
      <div class="card">
        <div class="card-header">Clerk of District Court</div>
        <div class="card-body">
          <h4>Gallatin County District Court</h4>
          <address><p><strong>Devon Fixture</strong></p></address>
        </div>
      </div>
    `;
    const fetcher = fakeFetcher(bucket, {
      [MT_LOCATOR_URL]: { body: Buffer.from(indexHtml, 'utf8'), contentType: 'text/html' },
      'https://courts.mt.gov/CourtLocator/18thJudicialDistrict': {
        body: Buffer.from(dist18Html, 'utf8'),
        contentType: 'text/html',
      },
    });

    const read = await readMontanaDistrictClerks(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read).toMatchObject({
      kind: 'ok',
      directory: MT_DISTRICT_CLERKS.key,
      counts: { documents: 2, rows: 1, holders: 1, droppedContact: 0, unread: 0 },
    });
  });

  it('returns format when the locator dropdown is absent', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MT_LOCATOR_URL]: {
        body: Buffer.from('<html>No select</html>', 'utf8'),
        contentType: 'text/html',
      },
    });
    expect(await readMontanaDistrictClerks(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'format',
      directory: MT_DISTRICT_CLERKS.key,
      url: MT_LOCATOR_URL,
    });
  });
});

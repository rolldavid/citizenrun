import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NM_CLERKS_URL,
  NM_COUNTY_CLERKS,
  newMexicoClerkTitle,
  officialNmCountyLinks,
  parseNewMexicoClerks,
  readNewMexicoCountyClerks,
} from './nm-clerks.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

describe('newMexicoClerkTitle and officialNmCountyLinks', () => {
  it('maps New Mexico counties (including accented Doña Ana) to canonical clerk titles', () => {
    expect(newMexicoClerkTitle('Bernalillo County', 'County Clerk')).toBe(
      'Bernalillo County Clerk',
    );
    expect(newMexicoClerkTitle('Doña Ana County', 'County Clerk')).toBe('Doña Ana County Clerk');
    expect(newMexicoClerkTitle('Bernalillo County', 'Treasurer')).toBeNull();
  });

  it('separates general county portals from dedicated elections domains and blocks state/social hosts', () => {
    expect(officialNmCountyLinks('http://www.bernco.gov/clerk')).toEqual({
      unitSite: 'https://www.bernco.gov/',
      officePage: 'https://www.bernco.gov/clerk',
    });
    expect(officialNmCountyLinks('https://www.donaanacountyelections.com/')).toEqual({
      unitSite: null,
      officePage: 'https://www.donaanacountyelections.com/',
    });
    expect(officialNmCountyLinks('https://www.facebook.com/county')).toEqual({
      unitSite: null,
      officePage: null,
    });
    expect(officialNmCountyLinks('https://www.sos.nm.gov/')).toEqual({
      unitSite: null,
      officePage: null,
    });
  });
});

describe('parseNewMexicoClerks', () => {
  it('parses clerks with nested spans, parties, and official websites while dropping addresses, phones, emails, and vacancies', () => {
    const html = `
      <main>
        <h3>Bernalillo</h3>
        <div>
          <span>Clerk: Alex Fixture (D)</span><br />
          <span>100 Silver Ave SW</span><br />
          Albuquerque, NM 87102<br />
          Phone: (505) 555-0100<br />
          Fax: (505) 555-0101<br />
          Website: <a href="http://www.bernco.gov/clerk">www.bernco.gov/clerk</a><br />
          Email: <a href="mailto:clerk@bernco.gov">clerk@bernco.gov</a>
        </div>
        <hr />
        <h3>Doña Ana</h3>
        <p>
          Clerk: Blair <span>López</span> Fixture (D)<br />
          845 N. Fixture Blvd.<br />
          Website: <a href="https://www.donaanacountyelections.com/">donaanacountyelections.com</a><br />
          Email: <a href="mailto:elections@donaanacounty.org">elections@donaanacounty.org</a>
        </p>
        <hr />
        <h3>Catron</h3>
        <div>
          Clerk: <span>Vacant</span><br />
          Phone: (575) 555-0199
        </div>
      </main>
    `;

    const parsed = parseNewMexicoClerks(html, TODAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.counts).toEqual({
      documents: 1,
      rows: 2,
      holders: 2,
      droppedContact: 0,
      unread: 1,
    });
    expect(
      parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.party, r.unitSite, r.officePage]),
    ).toEqual([
      [
        'Bernalillo County',
        'Alex Fixture',
        'D',
        'https://www.bernco.gov/',
        'https://www.bernco.gov/clerk',
      ],
      [
        'Doña Ana County',
        'Blair López Fixture',
        'D',
        null,
        'https://www.donaanacountyelections.com/',
      ],
    ]);
    for (const row of parsed.rows) {
      expect(row.quote).not.toContain('505');
      expect(row.quote).not.toContain('Silver Ave');
      expect(row.quote).not.toContain('@');
    }
  });

  it('returns format on unexpected layout', () => {
    expect(parseNewMexicoClerks('<html><body><p>No clerks</p></body></html>', TODAY)).toEqual({
      kind: 'format',
      directory: NM_COUNTY_CLERKS.key,
      url: NM_CLERKS_URL,
    });
  });

  it('places New Mexico County Clerks and registers unit sites via placeDirectoryRows', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: NM_COUNTY_CLERKS.key,
          unit_name: 'Bernalillo County',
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
          unit_site: 'https://www.bernco.gov/',
          body_page: null,
          source_url: NM_CLERKS_URL,
          quote: 'Bernalillo County — Clerk: Alex Fixture (D)',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:350001',
          kind: 'county',
          name: 'Bernalillo County',
          state: 'NM',
          website: null,
        } as never,
      ],
      offices: [
        {
          slug: 'nm-bernalillo-clerk',
          jurisdictionKey: 'census:350001',
          officeTypeId: 'county-clerk',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        ['nm-bernalillo-clerk', { title: 'Bernalillo County Clerk', placeholder: false }],
      ]),
      outcomes: { [NM_COUNTY_CLERKS.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['nm-bernalillo-clerk', 'Alex Fixture'],
    ]);
    expect(placed.candidates['census:350001']).toEqual([
      { url: 'https://www.bernco.gov/', found_via: 'state_directory' },
    ]);
  });
});

describe('readNewMexicoCountyClerks', () => {
  it('fetches the directory through adapter class and returns clean rows', async () => {
    const bucket = createMemoryBucket();
    const html = `<h3>Santa Fe</h3><div>Clerk: Casey Fixture (D)<br />Website: <a href="https://www.santafecountynm.gov/clerk">santafecountynm.gov</a></div>`;
    const fetcher = fakeFetcher(bucket, {
      [NM_CLERKS_URL]: { body: Buffer.from(html, 'utf8'), contentType: 'text/html' },
    });
    const read = await readNewMexicoCountyClerks(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [NM_CLERKS_URL, 'adapter', 'NM'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: NM_COUNTY_CLERKS.key,
      counts: { documents: 1, rows: 1, holders: 1, droppedContact: 0, unread: 0 },
    });
  });
});

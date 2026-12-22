import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_GOV_WEBSITES,
  NJ_WEBSITES_URL,
  parseNjUnitLabel,
  parseNjWebsites,
  readNjWebsites,
} from './nj-websites.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const SOURCE = { sourceUrl: NJ_WEBSITES_URL, readOn: '2026-12-21' };

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <nav><a href="https://nj.gov/">NJ.gov</a></nav>
  <div id="accordion">
    <div class="card">
      <ul>
        <li><a href="http://www.aberdeennj.org/">Aberdeen Township</a></li>
        <li><a href="https://www.abseconnj.gov/">Absecon</a></li>
        <li><a href="https://www.alphaboronj.org/">Alpha Borough</a></li>
        <li><a href="https://bergencountynj.gov/">Bergen County</a></li>
        <li><a href="https://bergencountynj.gov/oem/">Bergen County Emergency Management</a></li>
        <li><a href="https://www.bcua.org/">Bergen County Utilities Authority</a></li>
        <li><a href="https://www.cityofbordentown.com/">Bordentown, City of</a></li>
        <li><a href="https://www.franklintownshipnj.org/">Franklin Township</a> (Gloucester County)</li>
        <li><a href="https://www.franklintwpnj.org/">Franklin Township</a> (Somerset County)</li>
        <li><a href="https://www.hamiltonnj.com/">Hamilton</a> (Mercer County)</li>
        <li><a href="https://www.townshipofhamilton.com/">Hamilton Township</a>(Atlantic County)</li>
        <li><a href="https://townofharrison.com/">Harrison Town</a> (Hudson County)</li>
        <li><a href="https://lakecomonj.org/">Lake Como</a> (formerly South Belmar)</li>
        <li><a href="https://oceangatenjgov.com/">Ocean Gate</a> (Borough)</li>
        <li><a href="https://www.ridgewoodnj.net/">Ridgewood Village</a></li>
        <li><a href="https://www.brickpd.com/">Brick Township Police Department</a></li>
        <li><a href="https://www.tomsriverfire.org/">Toms River Fire Department</a></li>
        <li><a href="https://www.morriscountyclerk.org/Home">Morris County&nbsp;Clerks' Office</a></li>
        <li><a href="https://sheriff.morriscountynj.gov/">Morris County Sheriff's Office</a></li>
        <li><a href="https://oceancountyclerk.com/">Ocean County Clerk</a></li>
        <li><a href="https://www.facebook.com/secaucusnj/">Secaucus</a></li>
        <li><a href="https://www.abseconnj.gov/">Absecon</a></li>
      </ul>
    </div>
  </div>
  <footer><a href="https://www.nj.gov/nj/legal.shtml">Legal Statement &amp; Disclaimers</a></footer>
</body>
</html>`;

describe('parseNjUnitLabel', () => {
  it('classifies counties, townships, boroughs, cities, towns, villages and bare municipalities', () => {
    expect(parseNjUnitLabel('Bergen County')).toEqual({
      state: 'NJ',
      name: 'Bergen',
      kind: 'county',
      county: null,
    });
    expect(parseNjUnitLabel('Aberdeen Township')).toEqual({
      state: 'NJ',
      name: 'Aberdeen',
      kind: 'township',
      county: null,
    });
    expect(parseNjUnitLabel('Alpha Borough')).toEqual({
      state: 'NJ',
      name: 'Alpha',
      kind: 'borough',
      county: null,
    });
    expect(parseNjUnitLabel('Bordentown, City of')).toEqual({
      state: 'NJ',
      name: 'Bordentown',
      kind: 'city',
      county: null,
    });
    expect(parseNjUnitLabel('Harrison Town (Hudson County)')).toEqual({
      state: 'NJ',
      name: 'Harrison',
      kind: 'town',
      county: 'Hudson',
    });
    expect(parseNjUnitLabel('Ridgewood Village')).toEqual({
      state: 'NJ',
      name: 'Ridgewood',
      kind: 'village',
      county: null,
    });
    expect(parseNjUnitLabel('Absecon')).toEqual({
      state: 'NJ',
      name: 'Absecon',
      kind: 'municipality',
      county: null,
    });
  });

  it('extracts county qualifiers without spaces, strips formerly notes, and recognizes (Borough)', () => {
    expect(parseNjUnitLabel('Hamilton Township(Atlantic County)')).toEqual({
      state: 'NJ',
      name: 'Hamilton',
      kind: 'township',
      county: 'Atlantic',
    });
    expect(parseNjUnitLabel('Lake Como (formerly South Belmar)')).toEqual({
      state: 'NJ',
      name: 'Lake Como',
      kind: 'municipality',
      county: null,
    });
    expect(parseNjUnitLabel('Ocean Gate (Borough)')).toEqual({
      state: 'NJ',
      name: 'Ocean Gate',
      kind: 'borough',
      county: null,
    });
  });

  it('rejects police, fire, utilities, clerk and sheriff entries', () => {
    expect(parseNjUnitLabel('Brick Township Police Department')).toBeNull();
    expect(parseNjUnitLabel('Toms River Fire Department')).toBeNull();
    expect(parseNjUnitLabel('Bergen County Utilities Authority')).toBeNull();
    expect(parseNjUnitLabel("Morris County Clerks' Office")).toBeNull();
    expect(parseNjUnitLabel("Morris County Sheriff's Office")).toBeNull();
    expect(parseNjUnitLabel('Ocean County Clerk')).toBeNull();
  });
});

describe('parseNjWebsites', () => {
  it('parses local units, upgrades http to https, drops departments and social links, and deduplicates', () => {
    const { rows, unread } = parseNjWebsites(SAMPLE_HTML, SOURCE);
    expect(unread).toEqual([]);
    expect(rows).toHaveLength(13);
    expect(rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.unitSite])).toEqual([
      ['Aberdeen', 'township', null, 'https://www.aberdeennj.org/'],
      ['Absecon', 'municipality', null, 'https://www.abseconnj.gov/'],
      ['Alpha', 'borough', null, 'https://www.alphaboronj.org/'],
      ['Bergen', 'county', null, 'https://bergencountynj.gov/'],
      ['Bordentown', 'city', null, 'https://www.cityofbordentown.com/'],
      ['Franklin', 'township', 'Gloucester', 'https://www.franklintownshipnj.org/'],
      ['Franklin', 'township', 'Somerset', 'https://www.franklintwpnj.org/'],
      ['Hamilton', 'municipality', 'Mercer', 'https://www.hamiltonnj.com/'],
      ['Hamilton', 'township', 'Atlantic', 'https://www.townshipofhamilton.com/'],
      ['Harrison', 'town', 'Hudson', 'https://townofharrison.com/'],
      ['Lake Como', 'municipality', null, 'https://lakecomonj.org/'],
      ['Ocean Gate', 'borough', null, 'https://oceangatenjgov.com/'],
      ['Ridgewood', 'village', null, 'https://www.ridgewoodnj.net/'],
    ]);
    for (const row of rows) {
      expect(row.directory).toBe(NJ_GOV_WEBSITES.key);
      expect(row.holder).toBeNull();
      expect(looksPersonal(JSON.stringify(row))).toBe(false);
    }
  });
});

describe('readNjWebsites', () => {
  it('fetches and parses the NJ.gov page through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [NJ_WEBSITES_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: NOW,
    });
    const result = await readNjWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.directory).toBe(NJ_GOV_WEBSITES.key);
      expect(result.counts).toEqual({
        documents: 1,
        rows: 13,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
    }
  });

  it('reports refused, deferred and not_found outcomes cleanly', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readNjWebsites(ctx({ [NJ_WEBSITES_URL]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: NJ_GOV_WEBSITES.key,
      url: NJ_WEBSITES_URL,
      status: 403,
    });
    expect(
      await readNjWebsites(ctx({ [NJ_WEBSITES_URL]: { kind: 'disallowed', reason: 'daily_cap' } })),
    ).toEqual({ kind: 'deferred', directory: NJ_GOV_WEBSITES.key });
    expect(
      await readNjWebsites(
        ctx({ [NJ_WEBSITES_URL]: { body: '<p>Empty</p>', contentType: 'text/html' } }),
      ),
    ).toEqual({ kind: 'not_found', directory: NJ_GOV_WEBSITES.key, url: NJ_WEBSITES_URL });
  });
});

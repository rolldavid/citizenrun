import { describe, expect, it } from 'vitest';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AL_CIRCUIT_URL,
  AL_COUNTY_OFFICERS,
  AL_PROBATE_URL,
  alabamaOfficerTitle,
  parseAlabamaCountyOfficers,
  readAlabamaCountyOfficers,
} from './al-officers.ts';

const NOW = new Date('2026-12-22T15:00:00.000Z');
const TODAY = '2026-12-22';

function cardHtml(county: string, label: string, name: string): string {
  return `
    <div class="official-info">
      <div class="physical-address">
        <h3><strong><em>County:</em></strong></h3>
        <h3>${county}</h3>
      </div>
      <div class="physical-address">
        <p class="label"><em><strong>${label}</strong></em></p>
        <p class="address">${name}</p>
      </div>
      <div class="physical-address">
        <p class="label"><em><strong>Physical Address:</strong></em></p>
        <p class="address">100 Courthouse Sq, Fixtureville, Alabama, 36000</p>
      </div>
      <div class="phone-1">
        <p class="label"><em><strong>Phone Number:</strong></em></p>
        <p class="address">(334) 555-0100</p>
      </div>
    </div>
  `;
}

describe('alabamaOfficerTitle', () => {
  it('maps county probate judges and circuit clerks to canonical titles', () => {
    expect(alabamaOfficerTitle('Autauga County', 'Probate Judge')).toBe(
      'Autauga County Probate Judge',
    );
    expect(alabamaOfficerTitle('St. Clair County', 'Circuit Clerk')).toBe(
      'St. Clair County Circuit Clerk',
    );
    expect(alabamaOfficerTitle('Autauga County', 'Sheriff')).toBeNull();
    expect(alabamaOfficerTitle('Autauga', 'Probate Judge')).toBeNull();
  });
});

describe('parseAlabamaCountyOfficers', () => {
  it('parses sitting probate judges and circuit clerks, deduplicates identical entries, skips multi-division counties and vacancies, and drops PII', () => {
    const probateHtml = `
      <main>
        ${cardHtml('Autauga', 'Judge of Probate', 'Alex Fixture')}
        ${cardHtml('Lee', 'Judge of Probate', 'Blair Fixture , Jr.')}
        ${cardHtml('Jefferson', 'Judge of Probate', 'Casey Fixture')}
        ${cardHtml('Jefferson', 'Judge of Probate', 'Devon Fixture')}
        ${cardHtml('Mobile', 'Judge of Probate', 'Vacant')}
      </main>
    `;
    const circuitHtml = `
      <main>
        ${cardHtml('Autauga', 'Circuit Clerk', 'Jordan Fixture')}
        ${cardHtml('St. Clair', 'Circuit Clerk', 'Morgan Fixture')}
        ${cardHtml('St. Clair', 'Circuit Clerk', 'Morgan Fixture')}
        ${cardHtml('Jefferson', 'Circuit Clerk', 'Riley Fixture')}
        ${cardHtml('Jefferson', 'Circuit Clerk', 'Taylor Fixture')}
        ${cardHtml('Baldwin', 'Circuit Clerk', 'clerk@example.org')}
      </main>
    `;

    const parsed = parseAlabamaCountyOfficers(probateHtml, circuitHtml, TODAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.counts).toEqual({
      documents: 2,
      rows: 4,
      holders: 4,
      droppedContact: 0,
      unread: 6,
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Autauga County', 'Circuit Clerk', 'Jordan Fixture'],
      ['Autauga County', 'Probate Judge', 'Alex Fixture'],
      ['Lee County', 'Probate Judge', 'Blair Fixture, Jr.'],
      ['St. Clair County', 'Circuit Clerk', 'Morgan Fixture'],
    ]);
    for (const row of parsed.rows) {
      expect(row.quote).not.toContain('Courthouse');
      expect(row.quote).not.toContain('334');
      expect(row.quote).not.toContain('@');
    }
  });

  it('returns format on unexpected HTML layout', () => {
    expect(
      parseAlabamaCountyOfficers('<html><body>Empty</body></html>', '<html></html>', TODAY),
    ).toEqual({
      kind: 'format',
      directory: AL_COUNTY_OFFICERS.key,
      url: AL_PROBATE_URL,
    });
  });

  it('places Alabama Probate Judges and Circuit Clerks through placeDirectoryRows', () => {
    const placed = placeDirectoryRows({
      rows: [
        {
          directory: AL_COUNTY_OFFICERS.key,
          unit_name: 'Autauga County',
          unit_kind: 'county',
          county: null,
          office_title: 'Probate Judge',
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
          source_url: AL_PROBATE_URL,
          quote: 'Autauga County — Probate Judge: Alex Fixture',
          read_on: TODAY,
        },
        {
          directory: AL_COUNTY_OFFICERS.key,
          unit_name: 'Autauga County',
          unit_kind: 'county',
          county: null,
          office_title: 'Circuit Clerk',
          body_name: null,
          seat: null,
          name: 'Jordan Fixture',
          first: 'Jordan',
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
          source_url: AL_CIRCUIT_URL,
          quote: 'Autauga County — Circuit Clerk: Jordan Fixture',
          read_on: TODAY,
        },
      ],
      units: [
        {
          source_key: 'census:010001',
          kind: 'county',
          name: 'Autauga County',
          state: 'AL',
          website: null,
        } as never,
      ],
      offices: [
        {
          slug: 'al-autauga-probate-judge',
          jurisdictionKey: 'census:010001',
          officeTypeId: 'trial-judge',
          seats: 1,
          label: null,
        },
        {
          slug: 'al-autauga-circuit-clerk',
          jurisdictionKey: 'census:010001',
          officeTypeId: 'county-row-other',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        ['al-autauga-probate-judge', { title: 'Autauga County Probate Judge', placeholder: false }],
        ['al-autauga-circuit-clerk', { title: 'Autauga County Circuit Clerk', placeholder: false }],
      ]),
      outcomes: { [AL_COUNTY_OFFICERS.key]: 'ok' },
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['al-autauga-probate-judge', 'Alex Fixture'],
      ['al-autauga-circuit-clerk', 'Jordan Fixture'],
    ]);
  });
});

describe('readAlabamaCountyOfficers', () => {
  it('fetches both lookup pages via adapter class and parses them cleanly', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [AL_PROBATE_URL]: {
        body: Buffer.from(cardHtml('Autauga', 'Judge of Probate', 'Alex Fixture'), 'utf8'),
        contentType: 'text/html',
      },
      [AL_CIRCUIT_URL]: {
        body: Buffer.from(cardHtml('Autauga', 'Circuit Clerk', 'Jordan Fixture'), 'utf8'),
        contentType: 'text/html',
      },
    });
    const read = await readAlabamaCountyOfficers(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((r) => [r.url, r.class, r.state])).toEqual([
      [AL_PROBATE_URL, 'adapter', 'AL'],
      [AL_CIRCUIT_URL, 'adapter', 'AL'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: AL_COUNTY_OFFICERS.key,
      counts: { documents: 2, rows: 2, holders: 2, droppedContact: 0, unread: 0 },
    });
  });

  it('returns fetch_error when a lookup page is unavailable', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {});
    const read = await readAlabamaCountyOfficers(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read).toEqual({
      kind: 'fetch_error',
      directory: AL_COUNTY_OFFICERS.key,
      url: AL_PROBATE_URL,
    });
  });
});

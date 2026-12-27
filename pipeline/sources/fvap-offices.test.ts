import { describe, expect, it } from 'vitest';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import { contactFeedSnapshotKey, createContactFeedSnapshotSchema } from '../contacts/feed-cache.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  FVAP_OFFICES_ENDPOINT,
  FvapOfficeRowSchema,
  fetchFvapElectionOffices,
  matchFvapElectionOffices,
  parseFvapJurisdictionName,
  parseFvapOfficesPage,
} from './fvap-offices.ts';
import type { FvapCensusUnit } from './fvap-offices.ts';

const CHECKED_AT = '2026-12-25';

function makeMaskedFvapPage() {
  return JSON.stringify({
    recordsTotal: 8,
    data: [
      {
        name: 'Town Clerk Elections Office',
        phoneNumber: '(608) 555-2310',
        email: 'townclerk@springdalewi.gov',
        officerName: 'Pat Person',
        effectiveDate: '2026-04-10T00:00:00Z',
        jurisdiction: {
          name: 'TOWN OF SPRINGDALE - DANE COUNTY',
          type: { name: 'Town' },
          state: { abbreviation: 'WI' },
        },
        address: {
          primaryStreetLine: 'PO Box 42',
          city: 'Springdale',
          zipcode: '53572',
        },
      },
      {
        name: 'Ada Township Clerk Elections Office',
        phoneNumber: '616-555-2411',
        email: 'clerk@adatownshipmi.gov',
        effectiveDate: '2025-11-02T00:00:00Z',
        jurisdiction: {
          name: 'Ada, Township of (Kent County)',
          type: { name: 'Township' },
          state: { abbreviation: 'MI' },
        },
        address: {
          primaryStreetLine: 'Township Hall, 7330 Thornapple River Dr',
          city: 'Ada',
          zipcode: '49301',
        },
      },
      {
        name: 'County Clerk Elections Office',
        phoneNumber: '(919) 555-2512',
        email: 'elections@wake.gov',
        effectiveDate: '2026-02-14T00:00:00Z',
        jurisdiction: {
          name: 'Wake County',
          type: { name: 'County' },
          state: { abbreviation: 'NC' },
        },
        address: {
          primaryStreetLine: '412 Maple Ln',
          city: 'Raleigh',
          zipcode: '27601',
        },
      },
      {
        // Free-mail, personal mailbox, and bare residential street must all be refused.
        name: 'Elections Office',
        phoneNumber: '(608) 555-2613',
        email: 'janedoe@gmail.com',
        effectiveDate: '2025-05-01T00:00:00Z',
        jurisdiction: {
          name: 'TOWN OF VERONA - DANE COUNTY',
          type: { name: 'Town' },
          state: { abbreviation: 'WI' },
        },
        address: {
          primaryStreetLine: '108 Oak Rd',
          city: 'Verona',
          zipcode: '53593',
        },
      },
      {
        // Pre-2021 stale row must be held as proof-only (not emitted directly in contacts).
        name: 'Town Clerk Elections Office',
        phoneNumber: '(860) 555-2714',
        email: 'jdoe@hebronct.gov',
        effectiveDate: '2019-06-15T00:00:00Z',
        jurisdiction: {
          name: 'Hebron',
          type: { name: 'Town' },
          state: { abbreviation: 'CT' },
        },
        address: {
          primaryStreetLine: 'PO Box 156',
          city: 'Hebron',
          zipcode: '06248',
        },
      },
      {
        // Excluded state DE must be skipped at parse.
        name: 'Department of Elections',
        phoneNumber: '(302) 555-2815',
        email: 'elections@delaware.gov',
        effectiveDate: '2026-01-01T00:00:00Z',
        jurisdiction: {
          name: 'Kent County',
          type: { name: 'County' },
          state: { abbreviation: 'DE' },
        },
      },
      {
        // Withheld judicial/prosecutor office must be refused.
        name: 'District Attorney Elections Office',
        phoneNumber: '(919) 555-2916',
        email: 'info@durhamnc.gov',
        effectiveDate: '2026-03-01T00:00:00Z',
        jurisdiction: {
          name: 'Durham County',
          type: { name: 'County' },
          state: { abbreviation: 'NC' },
        },
      },
      {
        // Personal home-worded office must be refused.
        name: 'Home Cell Clerk Office',
        phoneNumber: '(608) 555-2999',
        email: 'clerk2@oregonwi.gov',
        effectiveDate: '2026-03-01T00:00:00Z',
        jurisdiction: {
          name: 'TOWN OF OREGON - DANE COUNTY',
          type: { name: 'Town' },
          state: { abbreviation: 'WI' },
        },
      },
    ],
  });
}

const CENSUS_UNITS: readonly FvapCensusUnit[] = [
  {
    pid6: '501001',
    unit_name: 'Springdale town',
    kind: 'township',
    state: 'WI',
    county_name: 'Dane County',
    zip: '53572',
    website: null,
  },
  {
    pid6: '231002',
    unit_name: 'Ada township',
    kind: 'township',
    state: 'MI',
    county_name: 'Kent County',
    zip: '49301',
    website: 'https://adatownshipmi.gov/',
  },
  {
    pid6: '341003',
    unit_name: 'Wake County',
    kind: 'county',
    state: 'NC',
    county_name: 'Wake County',
    zip: '27601',
    website: 'https://www.wake.gov/',
  },
  {
    pid6: '501004',
    unit_name: 'Verona town',
    kind: 'township',
    state: 'WI',
    county_name: 'Dane County',
    zip: '53593',
    website: null,
  },
  {
    pid6: '071005',
    unit_name: 'Hebron town',
    kind: 'township',
    state: 'CT',
    county_name: 'Tolland County',
    zip: '06248',
    website: 'https://hebronct.gov/',
  },
  {
    pid6: '341006',
    unit_name: 'Durham County',
    kind: 'county',
    state: 'NC',
    county_name: 'Durham County',
    zip: '27701',
    website: 'https://durhamnc.gov/',
  },
  {
    pid6: '501007',
    unit_name: 'Oregon town',
    kind: 'township',
    state: 'WI',
    county_name: 'Dane County',
    zip: '53575',
    website: null,
  },
];

describe('fvap-offices', () => {
  it('parses Wisconsin and Michigan jurisdiction strings cleanly', () => {
    expect(parseFvapJurisdictionName('TOWN OF SPRINGDALE - DANE COUNTY', 'Town')).toEqual({
      placeName: 'town of SPRINGDALE',
      countyName: 'DANE',
      kind: 'township',
    });
    expect(parseFvapJurisdictionName('Ada, Township of (Kent County)', 'Township')).toEqual({
      placeName: 'Ada township',
      countyName: 'Kent',
      kind: 'township',
    });
  });

  it('extracts valid desks, refuses PII/free-mail/bare-streets/judges, and passes live contactPointSet with zero refusals', () => {
    const parsed = parseFvapOfficesPage(makeMaskedFvapPage());
    // DE row was dropped at parse, and officerName is never retained.
    expect(parsed.rows).toHaveLength(7);
    expect(JSON.stringify(parsed.rows)).not.toContain('Pat Person');

    const result = matchFvapElectionOffices(parsed.rows, CENSUS_UNITS, { checkedAt: CHECKED_AT });

    expect(result.matchedUnits).toBe(7);
    expect(result.refusedByReason['free_mail']).toBe(1);
    expect(result.refusedByReason['mailbox_not_official']).toBe(1); // jdoe@hebronct.gov
    expect(result.refusedByReason['no_public_building']).toBe(2); // Wake + Verona bare streets
    expect(result.refusedByReason['office_withheld']).toBe(1); // District Attorney
    expect(result.refusedByReason['home_line']).toBe(1); // Home Cell
    expect(result.refusedByReason['stale_effective_date']).toBe(1); // Hebron 2019

    // Verify stale Hebron row is NOT emitted as a phone contact, only as proof-only observation.
    expect(result.contacts.some((c) => c.owner_key === 'census:071005' && c.kind === 'phone')).toBe(
      false,
    );
    expect(
      result.phoneObservations.some(
        (obs) => obs.owner_key === 'census:071005' && obs.publish_alone === false,
      ),
    ).toBe(true);

    // Verify Springdale got a single-unit website candidate from its official mail domain.
    expect(result.websiteCandidates).toContainEqual({
      owner_key: 'census:501001',
      url: 'https://springdalewi.gov/',
      source_id: 'fvap-election-offices',
    });

    // Verify Wake County emitted a county clerk role phone observation with office-outright quote.
    expect(
      result.phoneObservations.some(
        (obs) =>
          obs.owner_key === 'census:341003' &&
          obs.official_role === 'county clerk' &&
          obs.quote.includes("County Clerk's Office"),
      ),
    ).toBe(true);

    // END-TO-END LIVE @citizenrun/shared VALIDATION: every emitted contact must pass with 0 refusals!
    const edition: ContactFilterEdition = {
      today: CHECKED_AT,
      jurisdictions: [
        ...CENSUS_UNITS.map((u) => ({
          source_key: `census:${u.pid6}`,
          name: u.unit_name,
          kind: u.kind as 'city' | 'township' | 'county',
          state: u.state ?? 'US',
          parent_key: null,
          website: u.website ?? null,
        })),
        // Add Raleigh & Springdale & Ada & Hebron towns to places set for address validation.
        {
          source_key: 'census:349999',
          name: 'Raleigh city',
          kind: 'city',
          state: 'NC',
          parent_key: null,
          website: 'https://raleighnc.gov/',
        },
      ],
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    };
    const filtered = filterContactPoints(result.contacts, edition);
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.refusedCount).toBe(0);
    expect(filtered.kept).toHaveLength(result.contacts.length);
  });

  it('paginates FVAP pages and retains last-good snapshot on row-count drop alarm', async () => {
    let failDrop = false;
    const { ctx } = scriptedRun((url) => {
      if (failDrop) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({ recordsTotal: 1, data: [] }),
        };
      }
      const parsed = new URL(url);
      const start = Number(parsed.searchParams.get('start') ?? '0');
      if (start === 0) {
        return {
          kind: 'body',
          contentType: 'application/json',
          etag: '"fvap-1"',
          body: JSON.stringify({
            recordsTotal: 3,
            data: [
              {
                name: 'Elections Office',
                phoneNumber: '608-555-2310',
                effectiveDate: '2026-01-02',
                jurisdiction: {
                  name: 'TOWN OF SPRINGDALE - DANE COUNTY',
                  type: { name: 'Town' },
                  state: { abbreviation: 'WI' },
                },
              },
              {
                name: 'Elections Office',
                phoneNumber: '608-555-2311',
                effectiveDate: '2026-01-02',
                jurisdiction: {
                  name: 'TOWN OF VERONA - DANE COUNTY',
                  type: { name: 'Town' },
                  state: { abbreviation: 'WI' },
                },
              },
            ],
          }),
        };
      }
      return {
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify({
          recordsTotal: 3,
          data: [
            {
              name: 'Elections Office',
              phoneNumber: '919-555-2512',
              effectiveDate: '2026-01-02',
              jurisdiction: {
                name: 'Wake County',
                type: { name: 'County' },
                state: { abbreviation: 'NC' },
              },
            },
          ],
        }),
      };
    }, new Date('2026-12-25T12:00:00Z'));

    const first = await fetchFvapElectionOffices(ctx, { pageSize: 2, minRows: 3 });
    expect(first.status).toBe('updated');
    expect(first.rows).toHaveLength(3);
    expect(FVAP_OFFICES_ENDPOINT).toBe('https://www.fvap.gov/api/public/search-offices');

    failDrop = true;
    const second = await fetchFvapElectionOffices(ctx, { pageSize: 2, minRows: 3 });
    expect(second.status).toBe('retained_on_alarm');
    expect(second.rows).toHaveLength(3);
  });
});

describe('the unit a directory row speaks of', () => {
  type Row = { place: string; type: string; state: string; code?: string };

  const unit = (
    pid6: string,
    unit_name: string,
    kind: string,
    state: string,
    codes: string,
    county_name?: string,
  ): FvapCensusUnit => ({
    pid6,
    unit_name,
    kind,
    state,
    county_name: county_name ?? null,
    fips_state: codes.slice(0, 2),
    fips_county: codes.slice(2, 5),
    fips_place: codes.slice(5),
  });

  const UNITS: readonly FvapCensusUnit[] = [
    unit('100001', 'Baltimore County', 'county', 'MD', '2400599005'),
    unit('100002', 'Baltimore city', 'city', 'MD', '2451004000'),
    unit('100003', 'Anaconda-Deer Lodge County', 'city', 'MT', '3002301675'),
    unit('100004', 'Deer Lodge city', 'city', 'MT', '3007719825'),
    unit('100005', 'Quitman city', 'city', 'GA', '1302763224'),
    unit('100006', 'Georgetown-Quitman County unified government', 'city', 'GA', '1323932528'),
    unit('100007', 'Delta County', 'county', 'TX', '4811999119'),
    unit('100008', 'DeWitt County', 'county', 'TX', '4812399123'),
    unit('100009', 'Woodstock village', 'city', 'VT', '5002785900'),
    unit('100010', 'Woodstock town', 'township', 'VT', '5002785975'),
    unit('100011', 'Hartford city', 'city', 'CT', '0911037000'),
    unit('100012', 'Agawam Town city', 'city', 'MA', '2501300840'),
    unit('100013', 'Danville city', 'city', 'IL', '1718318563'),
    unit('100014', 'Racine County', 'county', 'WI', '5510199101'),
    unit('100015', 'Racine city', 'city', 'WI', '5510166000', 'RACINE'),
    unit('100016', 'Pewaukee city', 'city', 'WI', '5513362240', 'WAUKESHA'),
    unit('100017', 'Pewaukee village', 'city', 'WI', '5513362250', 'WAUKESHA'),
    unit('100018', 'Quitman County', 'county', 'MS', '2811999119'),
    unit('100019', 'Quitman city', 'city', 'MS', '2802360720'),
  ];

  /** The units that the rows were given to, one row after the other, and what was refused. */
  function matched(rows: readonly Row[]): {
    units: (string | null)[];
    refused: Readonly<Record<string, number>>;
  } {
    const page = parseFvapOfficesPage(
      JSON.stringify({
        data: rows.map(({ place, type, state, code }, index) => ({
          name: 'Elections Office',
          phoneNumber: `(301) 555-200${String(index)}`,
          effectiveDate: '2026-01-02',
          jurisdiction: {
            name: place,
            type: { name: type },
            state: { abbreviation: state },
            fipsCode: code ?? '',
          },
        })),
      }),
    );
    const result = matchFvapElectionOffices(page.rows, UNITS, { checkedAt: CHECKED_AT });
    return {
      units: rows.map((_, index) => {
        const phone = `301555200${String(index)}`;
        const key = result.phoneObservations.find((seen) => seen.raw_phone === phone)?.owner_key;
        return UNITS.find((each) => `census:${each.pid6}` === key)?.unit_name ?? null;
      }),
      refused: result.refusedByReason,
    };
  }

  it('is the one its code names, whichever other unit has the same name', () => {
    const { units, refused } = matched([
      { place: 'Baltimore City', type: 'County', state: 'MD', code: '2451000000' },
      { place: 'Baltimore County', type: 'County', state: 'MD', code: '2400500000' },
      { place: 'Deer Lodge', type: 'County', state: 'MT', code: '3002300000' },
      { place: 'Quitman', type: 'County', state: 'GA', code: '1323900000' },
      { place: 'Woodstock, Town of', type: 'City', state: 'VT', code: '5002785975' },
      { place: 'Danville', type: 'City', state: 'IL', code: '1718563000' },
    ]);
    expect(units).toEqual([
      'Baltimore city',
      'Baltimore County',
      'Anaconda-Deer Lodge County',
      'Georgetown-Quitman County unified government',
      'Woodstock town',
      'Danville city',
    ]);
    expect(refused).toEqual({});
  });

  it('is nobody where the code and the name are of two units', () => {
    const { units, refused } = matched([
      { place: 'Delta', type: 'County', state: 'TX', code: '4812300000' },
      { place: 'DeWitt', type: 'County', state: 'TX', code: '4811900000' },
    ]);
    expect(units).toEqual([null, null]);
    expect(refused).toEqual({ code_disagrees: 2 });
  });

  it('is a New England city by the code of its town, in the county the code names', () => {
    const { units } = matched([
      { place: 'Hartford', type: 'City', state: 'CT', code: '0900337070' },
      { place: 'Agawam, Town of', type: 'Town', state: 'MA', code: '2501300765' },
      { place: 'Agawam, Town of', type: 'Town', state: 'MA', code: '2502700765' },
    ]);
    expect(units).toEqual(['Hartford city', 'Agawam Town city', null]);
  });

  it('without a code is never a county for a city, nor a city for a county', () => {
    const { units, refused } = matched([
      { place: 'CITY OF RACINE - RACINE COUNTY', type: 'City', state: 'WI' },
      { place: 'Baltimore City', type: 'County', state: 'MD' },
      { place: 'Quitman', type: 'County', state: 'MS' },
      { place: 'Deer Lodge', type: 'County', state: 'MT' },
    ]);
    expect(units).toEqual([null, null, null, null]);
    expect(refused).toEqual({ shared_name: 3, unmatched_unit: 1 });
  });

  it('without a code is the city or the village, as the row says', () => {
    const { units } = matched([
      { place: 'VILLAGE OF PEWAUKEE - WAUKESHA COUNTY', type: 'Village', state: 'WI' },
      { place: 'CITY OF PEWAUKEE - WAUKESHA COUNTY', type: 'City', state: 'WI' },
    ]);
    expect(units).toEqual(['Pewaukee village', 'Pewaukee city']);
  });

  it('reads the pages again where the last snapshot was written without the codes', async () => {
    const page = JSON.stringify({
      recordsTotal: 1,
      data: [
        {
          name: 'Elections Office',
          phoneNumber: '301-555-2310',
          jurisdiction: {
            name: 'Baltimore County',
            type: { name: 'County' },
            state: { abbreviation: 'MD' },
            fipsCode: '2400500000',
          },
        },
      ],
    });
    const { ctx } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/json', etag: '"fvap-1"', body: page }),
      new Date('2026-12-25T12:00:00Z'),
    );
    const first = await fetchFvapElectionOffices(ctx, { minRows: 1 });
    expect(first.rows[0]?.fips_code).toBe('2400500000');

    const key = contactFeedSnapshotKey('fvap-election-offices');
    const schema = createContactFeedSnapshotSchema(FvapOfficeRowSchema);
    const snapshot = await ctx.bucket.readIndexFile(key, schema);
    if (snapshot === null) throw new Error('no snapshot');
    const older = snapshot.rows.map((row) => {
      const copy = { ...row };
      delete copy.fips_code;
      return copy;
    });
    await ctx.bucket.putJson(key, { ...snapshot, rows: older }, schema);
    const second = await fetchFvapElectionOffices(ctx, { minRows: 1 });
    expect(second.status).toBe('updated');
    expect(second.rows[0]?.fips_code).toBe('2400500000');
    expect((await fetchFvapElectionOffices(ctx, { minRows: 1 })).status).not.toBe('updated');
  });
});

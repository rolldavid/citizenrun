import { describe, expect, it } from 'vitest';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  FVAP_OFFICES_ENDPOINT,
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

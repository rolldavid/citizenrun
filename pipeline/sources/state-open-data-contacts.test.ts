import { describe, expect, it } from 'vitest';
import { confirmPhoneContacts } from '../contacts/confirm.ts';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import {
  matchMeClerkContacts,
  matchMoFireDistrictContacts,
  matchNjMunicipalContacts,
  matchNyFireDistrictContacts,
  matchVtMunicipalContacts,
  parseMeClerkContactsCsv,
  parseMoFireDistrictsCsv,
  parseNjMunicipalContactsJson,
  parseNyFireDistrictsCsv,
  parseVtMunicipalContactsJson,
} from './state-open-data-contacts.ts';
import type { StateCensusUnit } from './state-open-data-contacts.ts';

const CHECKED_AT = '2026-12-25';

describe('state-open-data-contacts', () => {
  it('NY DHSES fire districts: matches fire special districts only, skips city departments, and passes live contactPointSet', () => {
    const csv = [
      'Fire Department Name,County,Phone Number,City,Zip Code',
      'Delmar Fire District,Albany,(518) 555-3401,Delmar,12054',
      'Albany Fire Department,Albany,(518) 555-3402,Albany,12207',
    ].join('\n');

    const units: readonly StateCensusUnit[] = [
      {
        pid6: '335001',
        unit_name: 'Delmar Fire District',
        kind: 'special_district',
        state: 'NY',
        county_name: 'Albany County',
        function_name: 'Fire protection',
      },
      {
        pid6: '332001',
        unit_name: 'Albany city',
        kind: 'city',
        state: 'NY',
        county_name: 'Albany County',
      },
    ];

    const rows = parseNyFireDistrictsCsv(csv);
    const result = matchNyFireDistrictContacts(rows, units, { checkedAt: CHECKED_AT });

    expect(result.matchedUnits).toBe(1);
    expect(result.unmatchedRows).toBe(1);
    expect(result.contacts).toHaveLength(1);
    expect(result.contacts[0]?.label).toBe('fire house');
    expect(result.contacts[0]?.value).toBe('(518) 555-3401');

    const filtered = filterContactPoints(result.contacts, {
      today: CHECKED_AT,
      jurisdictions: units.map((u) => ({
        source_key: `census:${u.pid6}`,
        name: u.unit_name,
        kind: u.kind as 'special_district' | 'city',
        state: 'NY',
        parent_key: null,
        website: null,
      })),
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    });
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.kept).toHaveLength(1);
  });

  it('MO DFS fire protection districts: drops emergency-matching business phones and personal contacts, passes live contactPointSet', () => {
    const csv = [
      'fdname,county,contact,businessphone,emergencyphone,city,zip',
      'Boone County Fire Protection District,Boone,Chief Person,573-555-3501,573-555-9999,Columbia,65201',
      'Cedar Fire Protection District,Cedar,Another Person,417-555-3502,417-555-3502,Stockton,65785',
    ].join('\n');

    const parsed = parseMoFireDistrictsCsv(csv);
    expect(parsed.droppedEmergencyMatches).toBe(1);
    expect(JSON.stringify(parsed.rows)).not.toContain('Chief Person');
    expect(JSON.stringify(parsed.rows)).not.toContain('5735559999');

    const units: readonly StateCensusUnit[] = [
      {
        pid6: '265001',
        unit_name: 'Boone County Fire Protection District',
        kind: 'special_district',
        state: 'MO',
        county_name: 'Boone County',
        function_name: 'Fire protection',
      },
      {
        pid6: '265002',
        unit_name: 'Cedar Fire Protection District',
        kind: 'special_district',
        state: 'MO',
        county_name: 'Cedar County',
        function_name: 'Fire protection',
      },
    ];

    const result = matchMoFireDistrictContacts(parsed.rows, units, { checkedAt: CHECKED_AT });
    expect(result.matchedUnits).toBe(1);
    expect(result.refusedByReason['missing_or_emergency_phone']).toBe(1);
    expect(result.contacts).toHaveLength(1);
    expect(result.contacts[0]?.label).toBe('fire protection district');

    const filtered = filterContactPoints(result.contacts, {
      today: CHECKED_AT,
      jurisdictions: units.map((u) => ({
        source_key: `census:${u.pid6}`,
        name: u.unit_name,
        kind: 'special_district',
        state: 'MO',
        parent_key: null,
        website: null,
      })),
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    });
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.kept).toHaveLength(1);
  });

  it('NJ, VT, and ME municipal contact feeds extract phones, plain hours, and PO Box / public building addresses and pass live contactPointSet', () => {
    // 1. New Jersey
    const njRows = parseNjMunicipalContactsJson(
      JSON.stringify([
        {
          muni_name: 'Princeton',
          county: 'Mercer',
          muni_phone: '(609) 555-3601',
          street_address: 'Municipal Building, 400 Witherspoon St',
          city: 'Princeton',
          zip: '08540',
          website: 'https://princetonnj.gov/',
        },
        {
          muni_name: 'Hopewell',
          county: 'Mercer',
          muni_phone: '(609) 555-3602',
          street_address: '201 Washington Crossing Rd',
          city: 'Titusville',
          zip: '08560',
        },
      ]),
    );

    // 2. Vermont
    const vtRows = parseVtMunicipalContactsJson(
      JSON.stringify([
        {
          town_name: 'Montpelier',
          county: 'Washington',
          phone: '802-555-3701',
          hours: 'Mon-Fri 8:00 AM - 4:30 PM',
          po_box: 'PO Box 55',
          city: 'Montpelier',
          zip: '05601',
          url: 'https://montpelier-vt.org/',
        },
        {
          town_name: 'Calais',
          county: 'Washington',
          phone: '802-555-3702',
          hours: 'Call Jane at home after 5pm',
          po_box: 'PO Box 2',
          city: 'Calais',
          zip: '05648',
        },
      ]),
    );

    // 3. Maine
    const meRows = parseMeClerkContactsCsv(
      [
        'Municipality,County,Clerk Name,Email,Phone,Hours,Mailing Address,Mailing City,Mailing Zip',
        'Camden,Knox,Private Clerk,pclerk@gmail.com,(207) 555-3801,"Mon-Fri 8:00 AM - 3:30 PM",PO Box 1207,Camden,04843',
      ].join('\n'),
    );
    expect(JSON.stringify(meRows)).not.toContain('Private Clerk');
    expect(JSON.stringify(meRows)).not.toContain('gmail.com');

    const units: readonly StateCensusUnit[] = [
      {
        pid6: '312001',
        unit_name: 'Princeton',
        kind: 'city',
        state: 'NJ',
        county_name: 'Mercer County',
        website: 'https://princetonnj.gov/',
      },
      {
        pid6: '313002',
        unit_name: 'Hopewell township',
        kind: 'township',
        state: 'NJ',
        county_name: 'Mercer County',
        website: null,
      },
      {
        pid6: '462001',
        unit_name: 'Montpelier city',
        kind: 'city',
        state: 'VT',
        county_name: 'Washington County',
        website: 'https://montpelier-vt.org/',
      },
      {
        pid6: '463002',
        unit_name: 'Calais town',
        kind: 'township',
        state: 'VT',
        county_name: 'Washington County',
        website: null,
      },
      {
        pid6: '203001',
        unit_name: 'Camden town',
        kind: 'township',
        state: 'ME',
        county_name: 'Knox County',
        website: 'https://camdenmaine.gov/',
      },
    ];

    const nj = matchNjMunicipalContacts(njRows, units, { checkedAt: CHECKED_AT });
    const vt = matchVtMunicipalContacts(vtRows, units, { checkedAt: CHECKED_AT });
    const me = matchMeClerkContacts(meRows, units, { checkedAt: CHECKED_AT });

    expect(nj.refusedByReason['no_public_building']).toBe(1);
    expect(vt.refusedByReason['hours_not_plain']).toBe(1);
    expect(me.contacts.map((c) => c.kind).sort()).toEqual(['hours', 'phone', 'postal_address']);

    const allContacts = [...nj.contacts, ...vt.contacts, ...me.contacts];
    const edition: ContactFilterEdition = {
      today: CHECKED_AT,
      jurisdictions: units.map((u) => ({
        source_key: `census:${u.pid6}`,
        name: u.unit_name,
        kind: u.kind as 'city' | 'township',
        state: u.state ?? 'US',
        parent_key: null,
        website: u.website ?? null,
      })),
      offices: [],
      people: [],
      officeholders: [],
      results: [],
      electorContests: [],
    };
    const filtered = filterContactPoints(allContacts, edition);
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.refusedCount).toBe(0);
    expect(filtered.kept).toHaveLength(allContacts.length);

    // Cross-source corroboration: corroborating Maine SOS phone with FVAP promotes to `confirmed`.
    const corroborated = confirmPhoneContacts([
      ...me.phoneObservations,
      {
        owner_kind: 'unit',
        owner_key: 'census:203001',
        raw_phone: '207-555-3801',
        source_id: 'fvap-election-offices',
        source_url: 'https://www.fvap.gov/api/public/search-offices',
        quote: 'Camden town, Elections Office (207) 555-3801',
        checked_at: CHECKED_AT,
        label: 'elections office',
        source_tier: 'federal_register',
        unit_name: 'Camden town',
      },
    ]);
    expect(corroborated.contacts).toHaveLength(1);
    expect(corroborated.contacts[0]?.confirmation).toBe('confirmed');
    expect(corroborated.contacts[0]?.label).toBe('office phone');
    expect(corroborated.contacts[0]?.agreeing_sources).toEqual([
      'fvap-election-offices',
      'me-sos-clerk-contacts',
    ]);
  });
});

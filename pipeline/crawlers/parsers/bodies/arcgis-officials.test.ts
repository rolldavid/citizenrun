// Synthetic unit tests for the general-purpose zero-PII ArcGIS FeatureServer & GeoJSON
// elected-official extractor: schema validation, allowlisted identity heuristics, split name
// fields, vacant/non-person filtering, deterministic deduplication, and column-level PII firewall.
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  isForbiddenArcgisField,
  normalizeArcgisFieldName,
  parseArcgisOfficials,
} from './arcgis-officials.ts';

describe('isForbiddenArcgisField & normalizeArcgisFieldName', () => {
  it('normalizes camelCase, hyphens, and punctuation cleanly', () => {
    expect(normalizeArcgisFieldName('councilMemberName')).toBe('council_member_name');
    expect(normalizeArcgisFieldName('OFFICE-PHONE#')).toBe('office_phone');
    expect(normalizeArcgisFieldName('  WebLink  ')).toBe('web_link');
  });

  it('blocks every contact, address, personal, and staff/aide column pattern while allowing official identity columns', () => {
    const blocked = [
      'EMAIL',
      'E_MAIL',
      'CouncilEmail',
      'PHONE',
      'OFFICE_PHONE',
      'TELEPHONE',
      'FAX',
      'FAX_NUM',
      'ADDRESS',
      'STREET_ADDR',
      'MAILING_ADDRESS',
      'ZIP',
      'ZIPCODE',
      'HOME_CITY',
      'PERSONAL_URL',
      'STAFF_NAME',
      'ASSISTANT',
      'ASSISTANT_NAME',
      'AIDE_NAME',
      'CHIEF_OF_STAFF',
      'CONTACT_INFO',
    ];
    for (const field of blocked) {
      expect(isForbiddenArcgisField(field), `Expected ${field} to be blocked`).toBe(true);
    }

    const allowed = [
      'COUNCILMEMBER',
      'COUNCIL_MEMBER',
      'SUPERVISOR',
      'COMMISSIONER',
      'MEMBER',
      'REPRESENTATIVE',
      'OFFICIAL',
      'NAME',
      'REP_NAME',
      'FIRST_NAME',
      'LAST_NAME',
      'DISTRICT',
      'DIST',
      'WARD',
      'PRECINCT',
      'SEAT',
      'ZONE',
      'DIVISION',
      'URL',
      'WEBSITE',
      'WEB_LINK',
    ];
    for (const field of allowed) {
      expect(isForbiddenArcgisField(field), `Expected ${field} to be allowed`).toBe(false);
    }
  });
});

describe('parseArcgisOfficials', () => {
  it('parses standard ArcGIS REST query?f=json responses, deduplicates multi-polygon districts, and sorts naturally', () => {
    const payload = {
      displayFieldName: 'DISTRICT',
      geometryType: 'esriGeometryPolygon',
      features: [
        {
          attributes: {
            OBJECTID: 1,
            DISTRICT: 10,
            COUNCILMEMBER: 'Hon. Councilmember Avery Quill',
            WEBSITE: 'https://council.fixturecity.example.gov/district-10',
            EMAIL: 'cd10@fixturecity.example.gov',
            OFFICE_PHONE: '(555) 010-1010',
            MAILING_ADDRESS: '200 Main Street, Suite 400',
            STAFF_NAME: 'Jordan Ledger',
          },
        },
        {
          attributes: {
            OBJECTID: 2,
            DISTRICT: 2,
            COUNCILMEMBER: 'Marrow, Blake',
            WEBSITE: 'http://council.fixturecity.example.gov/district-2',
            FAX: '555-010-2020',
            AIDE_NAME: 'Casey Clerk',
          },
        },
        // Duplicate polygon for District 2 (no URL on first occurrence vs same official)
        {
          attributes: {
            OBJECTID: 3,
            DISTRICT: '2',
            COUNCILMEMBER: 'Blake Marrow',
            WEBSITE: null,
          },
        },
        {
          attributes: {
            OBJECTID: 4,
            DISTRICT: 1,
            COUNCILMEMBER: 'Dana Okafor-Reyes',
            // Non-.gov website is dropped by default while keeping the official.
            WEBSITE: 'https://social.example.com/dana',
          },
        },
      ],
    };

    const result = parseArcgisOfficials(payload);
    expect(result.skippedVacant).toBe(0);
    expect(result.droppedNonPerson).toBe(0);
    expect(result.officials.map((o) => [o.district, o.name.full, o.officialUrl])).toEqual([
      ['District 1', 'Dana Okafor-Reyes', null],
      ['District 2', 'Blake Marrow', 'https://council.fixturecity.example.gov/district-2'],
      ['District 10', 'Avery Quill', 'https://council.fixturecity.example.gov/district-10'],
    ]);
    expect(result.droppedPiiFields).toEqual([
      'AIDE_NAME',
      'EMAIL',
      'FAX',
      'MAILING_ADDRESS',
      'OFFICE_PHONE',
      'STAFF_NAME',
    ]);
    for (const official of result.officials) {
      expect(looksPersonal(official.name.full)).toBe(false);
      if (official.officialUrl !== null) {
        expect(looksPersonal(official.officialUrl)).toBe(false);
      }
    }
  });

  it('parses GeoJSON FeatureCollection responses across ward/seat/division layers', () => {
    const geojson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [] },
          properties: {
            WARD: '3',
            SUPERVISOR: 'Emery Vance',
            WEB_LINK: 'https://county.example.gov/ward-3',
            HOME_ZIP: '90001',
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [] },
          properties: {
            WARD: '1',
            SUPERVISOR: 'Harper Lune, Jr.',
            WEB_LINK: 'https://county.example.gov/ward-1',
            PERSONAL_PHONE: '555-019-9999',
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [] },
          properties: {
            WARD: 'At-Large',
            SUPERVISOR: 'Kendall Ashby',
            WEB_LINK: 'https://county.example.gov/at-large',
          },
        },
      ],
    };

    const result = parseArcgisOfficials(geojson);
    expect(result.officials.map((o) => [o.district, o.name.full, o.officialUrl])).toEqual([
      ['At Large', 'Kendall Ashby', 'https://county.example.gov/at-large'],
      ['Ward 1', 'Harper Lune, Jr.', 'https://county.example.gov/ward-1'],
      ['Ward 3', 'Emery Vance', 'https://county.example.gov/ward-3'],
    ]);
    expect(result.droppedPiiFields).toEqual(['HOME_ZIP', 'PERSONAL_PHONE']);
  });

  it('supports split FIRST_NAME + LAST_NAME (+ middle/suffix) attributes cleanly', () => {
    const payload = {
      features: [
        {
          attributes: {
            PRECINCT: '4',
            FIRST_NAME: 'Logan',
            MIDDLE_INITIAL: 'R.',
            LAST_NAME: 'Reese',
            SUFFIX: 'III',
            URL: 'https://precincts.example.gov/p4',
          },
        },
        {
          attributes: {
            PRECINCT: '2',
            FIRST_NAME: 'Morgan',
            LAST_NAME: 'Ellery',
            URL: 'https://precincts.example.gov/p2',
          },
        },
        {
          attributes: {
            PRECINCT: '5',
            FIRST_NAME: '',
            LAST_NAME: '',
          },
        },
      ],
    };

    const result = parseArcgisOfficials(payload);
    expect(result.skippedVacant).toBe(1);
    expect(result.droppedNonPerson).toBe(0);
    expect(result.officials.map((o) => [o.district, o.name.full, o.sourceFields.name])).toEqual([
      ['Precinct 2', 'Morgan Ellery', ['FIRST_NAME', 'LAST_NAME']],
      ['Precinct 4', 'Logan R. Reese III', ['FIRST_NAME', 'MIDDLE_INITIAL', 'LAST_NAME', 'SUFFIX']],
    ]);
  });

  it('filters vacant seats and rejects non-person, placeholder, and PII-contaminated values', () => {
    const payload = {
      features: [
        // Valid incumbent; NAME holds "District 1" while COUNCILMEMBER holds person name -> role field wins.
        {
          attributes: {
            DIST: 1,
            NAME: 'District 1',
            COUNCILMEMBER: 'Quinn Harrow',
          },
        },
        // Vacant variants -> skippedVacant
        { attributes: { DIST: 2, NAME: 'District 2', COUNCILMEMBER: 'Vacant' } },
        { attributes: { DIST: 3, NAME: 'District 3', COUNCILMEMBER: 'Open Seat' } },
        { attributes: { DIST: 4, NAME: 'District 4', COUNCILMEMBER: 'TBD' } },
        { attributes: { DIST: 5, NAME: 'District 5', COUNCILMEMBER: null } },
        // Non-person / PII values inside a name column -> droppedNonPerson
        { attributes: { DIST: 6, COUNCILMEMBER: 'District 6' } },
        { attributes: { DIST: 7, COUNCILMEMBER: 'cd7@fixturecity.example.gov' } },
        { attributes: { DIST: 8, COUNCILMEMBER: '125 Oak Avenue' } },
        { attributes: { DIST: 9, COUNCILMEMBER: '(555) 014-8888' } },
        { attributes: { DIST: 10, COUNCILMEMBER: 'Interim Riley Mercer' } },
        { attributes: { DIST: 11, COUNCILMEMBER: 'City Council Committee' } },
      ],
    };

    const result = parseArcgisOfficials(payload);
    expect(result.officials.map((o) => [o.district, o.name.full])).toEqual([
      ['District 1', 'Quinn Harrow'],
    ]);
    expect(result.skippedVacant).toBe(4);
    expect(result.droppedNonPerson).toBe(6);
  });

  it('enforces the zero-PII column firewall BEFORE reading forbidden attribute values', () => {
    const accessedForbidden: string[] = [];
    const attrs: Record<string, unknown> = {
      DISTRICT: '1',
      COMMISSIONER: 'Sloane Calder',
      URL: 'https://county.example.gov/d1',
    };

    for (const forbiddenKey of [
      'EMAIL',
      'PHONE',
      'FAX',
      'STREET_ADDRESS',
      'HOME_ADDRESS',
      'ZIP_CODE',
      'STAFF_NAME',
      'ASSISTANT_NAME',
      'AIDE_NAME',
      'PERSONAL_EMAIL',
    ]) {
      Object.defineProperty(attrs, forbiddenKey, {
        enumerable: true,
        get() {
          accessedForbidden.push(forbiddenKey);
          throw new Error(`Forbidden column ${forbiddenKey} was read!`);
        },
      });
    }

    const result = parseArcgisOfficials({ features: [{ attributes: attrs }] });
    expect(accessedForbidden).toEqual([]);
    expect(result.officials).toHaveLength(1);
    expect(result.officials[0]?.name.full).toBe('Sloane Calder');
    expect(result.droppedPiiFields).toContain('EMAIL');
    expect(result.droppedPiiFields).toContain('STAFF_NAME');

    // Even when a caller explicitly specifies a forbidden field name, the firewall blocks it.
    const blockedOverride = parseArcgisOfficials(
      { features: [{ attributes: attrs }] },
      { nameField: 'STAFF_NAME', urlField: 'EMAIL' },
    );
    expect(accessedForbidden).toEqual([]);
    expect(blockedOverride.officials).toEqual([]);
    expect(blockedOverride.skippedVacant).toBe(1);
  });

  it('strictly rejects malformed payloads and ArcGIS error envelopes via Zod', () => {
    expect(() => parseArcgisOfficials(null)).toThrow();
    expect(() => parseArcgisOfficials('not-an-object')).toThrow();
    expect(() => parseArcgisOfficials({})).toThrow();
    expect(() =>
      parseArcgisOfficials({ error: { code: 400, message: 'Invalid query' }, features: [] }),
    ).toThrow();
    expect(() => parseArcgisOfficials({ features: [{ geometry: {} }] })).toThrow();
    expect(() => parseArcgisOfficials({ features: [{ attributes: null }] })).toThrow();
  });
});

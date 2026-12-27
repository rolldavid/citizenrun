import { describe, expect, it } from 'vitest';
import { filterContactPoints } from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  evaluateWaSaoBoardSize,
  fetchWaSaoLocalGovernments,
  matchWaSaoContacts,
  parseWaSaoLocalGovernments,
  parseWaSaoRegister,
} from './wa-sao-contacts.ts';
import type { WaCensusUnit } from './wa-sao-contacts.ts';

const CHECKED_AT = '2026-12-25';

function makeMaskedWaSaoPayload() {
  return JSON.stringify([
    {
      mcag: '0101',
      commonName: 'City of Olympia',
      govType: 'City/Town',
      county: 'Thurston',
      status: 'Active',
      website: 'https://olympiawa.gov/',
      poBox: 'PO Box 1967',
      streetAddress: '601 4th Ave E',
      city: 'Olympia',
      zip: '98507',
      governingBodySize: 7,
    },
    {
      mcag: '0102',
      commonName: 'Thurston County Fire Protection District No. 3',
      govType: 'Fire Protection District',
      county: 'Thurston',
      status: 'Active',
      website: 'https://laceyfire.com/',
      streetAddress: 'Fire Station 31, 1231 Franz St SE',
      city: 'Lacey',
      zip: '98503',
      governingBodySize: 5,
    },
    {
      // Bare street without public building must be refused (no_public_building).
      mcag: '0103',
      commonName: 'Thurston County Water District 1',
      govType: 'Water-Sewer District',
      county: 'Thurston',
      status: 'Active',
      website: 'https://thurstonwater1.example.org/',
      streetAddress: '412 Maple Ln',
      city: 'Lacey',
      zip: '98503',
    },
    // Two districts sharing one physical street must both be refused (shared_street).
    {
      mcag: '0104',
      commonName: 'Lewis County Cemetery District 1',
      govType: 'Cemetery District',
      county: 'Lewis',
      status: 'Active',
      website: 'https://lewiscemetery1.example.org/',
      streetAddress: 'Municipal Building, 200 Main St',
      city: 'Chehalis',
      zip: '98532',
    },
    {
      mcag: '0105',
      commonName: 'Lewis County Cemetery District 2',
      govType: 'Cemetery District',
      county: 'Lewis',
      status: 'Active',
      website: 'https://lewiscemetery2.example.org/',
      streetAddress: 'Municipal Building, 200 Main St',
      city: 'Chehalis',
      zip: '98532',
    },
    // Inactive body — skipped at parse.
    {
      mcag: '0106',
      commonName: 'Inactive Park District',
      govType: 'Park District',
      county: 'Thurston',
      status: 'Inactive',
    },
    // Non-taxing risk pool — skipped at parse.
    {
      mcag: '0107',
      commonName: 'Washington Cities Insurance Pool',
      govType: 'Risk Pool',
      county: 'King',
      status: 'Active',
    },
  ]);
}

const WA_UNITS: readonly WaCensusUnit[] = [
  {
    pid6: '482001',
    unit_name: 'Olympia city',
    kind: 'city',
    state: 'WA',
    county_name: 'Thurston County',
    zip: '98507',
    website: null,
  },
  {
    pid6: '485002',
    unit_name: 'Thurston County Fire Protection District 3',
    kind: 'special_district',
    state: 'WA',
    county_name: 'Thurston County',
    zip: '98503',
    website: 'https://laceyfire.com/',
  },
  {
    pid6: '485003',
    unit_name: 'Thurston County Water District 1',
    kind: 'special_district',
    state: 'WA',
    county_name: 'Thurston County',
    zip: '98503',
    website: 'https://thurstonwater1.example.org/',
  },
  {
    pid6: '485004',
    unit_name: 'Lewis County Cemetery District 1',
    kind: 'special_district',
    state: 'WA',
    county_name: 'Lewis County',
    zip: '98532',
    website: 'https://lewiscemetery1.example.org/',
  },
  {
    pid6: '485005',
    unit_name: 'Lewis County Cemetery District 2',
    kind: 'special_district',
    state: 'WA',
    county_name: 'Lewis County',
    zip: '98532',
    website: 'https://lewiscemetery2.example.org/',
  },
];

describe('wa-sao-contacts', () => {
  it('filters inactive and non-taxing agencies, validates PO Box & public building addresses, refuses bare/shared streets, and passes live contactPointSet', () => {
    const rows = parseWaSaoLocalGovernments(makeMaskedWaSaoPayload());
    expect(rows).toHaveLength(5);

    const result = matchWaSaoContacts(rows, WA_UNITS, { checkedAt: CHECKED_AT });
    expect(result.matchedUnits).toBe(5);
    expect(result.refusedByReason['no_public_building']).toBe(1);
    expect(result.refusedByReason['shared_street']).toBe(2);

    // Olympia gets PO Box + website candidate; Fire District 3 gets Fire Station street address.
    expect(result.contacts).toHaveLength(2);
    expect(result.contacts[0]?.value).toBe('PO Box 1967, Olympia, WA 98507');
    expect(result.contacts[1]?.value).toBe('1231 Franz St SE, Lacey, WA 98503');
    expect(result.websiteCandidates).toEqual([
      {
        owner_key: 'census:482001',
        url: 'https://olympiawa.gov/',
        source_id: 'wa-sao-local-governments',
      },
    ]);

    const edition: ContactFilterEdition = {
      today: CHECKED_AT,
      jurisdictions: [
        ...WA_UNITS.map((u) => ({
          source_key: `census:${u.pid6}`,
          name: u.unit_name,
          kind: u.kind as 'city' | 'special_district',
          state: 'WA',
          parent_key: null,
          website: u.website ?? null,
        })),
        {
          source_key: 'census:482099',
          name: 'Lacey city',
          kind: 'city',
          state: 'WA',
          parent_key: null,
          website: 'https://cityoflacey.org/',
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

  it('uses conditional ETag caching and retains last-good snapshot on not_modified', async () => {
    let secondCall = false;
    const { ctx } = scriptedRun((_url, req) => {
      if (secondCall) {
        expect(req.conditional?.etag).toBe('"wa-fit-1"');
        return { kind: 'not_modified', finalUrl: req.url };
      }
      return {
        kind: 'body',
        contentType: 'application/json',
        etag: '"wa-fit-1"',
        body: makeMaskedWaSaoPayload(),
      };
    }, new Date('2026-12-25T12:00:00Z'));

    const first = await fetchWaSaoLocalGovernments(ctx, { minRows: 5 });
    expect(first.status).toBe('updated');
    expect(first.rows).toHaveLength(5);

    secondCall = true;
    const second = await fetchWaSaoLocalGovernments(ctx, { minRows: 5 });
    expect(second.status).toBe('not_modified');
    expect(second.rows).toHaveLength(5);
  });

  it('parses SAO register size, origin, endDate, and entityDescription and requires number/text/ballot agreement', () => {
    const rows = parseWaSaoRegister(
      JSON.stringify([
        {
          mcag: '1258',
          commonName: 'Central Pierce Fire and Rescue',
          govType: 'Fire Protection District',
          county: 'Pierce',
          status: 'Active',
          governingBodySize: 5,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: 'Governed by a five-member elected board of fire commissioners.',
        },
        {
          mcag: '2530',
          commonName: 'King County Fire Protection District 40',
          govType: 'Fire Protection District',
          county: 'King',
          status: 'Active',
          governingBodySize: 5,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: 'The board was cut from five to three after joining Renton RFA.',
        },
        {
          mcag: '1291',
          commonName: 'Eastside Fire and Rescue',
          govType: 'Fire Protection District',
          county: 'King',
          status: 'Active',
          governingBodySize: 8,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: 'Board named by five governments under an interlocal agreement.',
        },
        {
          mcag: '2564',
          commonName: 'Pierce County Fire Protection District 18',
          govType: 'Fire Protection District',
          county: 'Pierce',
          status: 'Inactive',
          endDate: '2026-01-01T00:00:00',
          governingBodySize: 5,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: 'Merged on January 1, 2026.',
        },
        {
          mcag: '0011',
          commonName: 'City of Forks',
          govType: 'City/Town',
          county: 'Clallam',
          status: 'Active',
          governingBodySize: 6,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: null,
        },
        {
          mcag: '0012',
          commonName: 'City of Bremerton',
          govType: 'City/Town',
          county: 'Kitsap',
          status: 'Active',
          governingBodySize: 7,
          governingBodyOriginsDesc: 'Elected',
          entityDescription: null,
        },
      ]),
    );
    expect(rows).toHaveLength(6);

    const centralPierce = rows.find((r) => r.mcag === '1258');
    const king40 = rows.find((r) => r.mcag === '2530');
    const eastside = rows.find((r) => r.mcag === '1291');
    const pierce18 = rows.find((r) => r.mcag === '2564');
    const forks = rows.find((r) => r.mcag === '0011');
    const bremerton = rows.find((r) => r.mcag === '0012');
    if (!centralPierce || !king40 || !eastside || !pierce18 || !forks || !bremerton) {
      throw new Error('expected all six SAO register test rows');
    }

    expect(evaluateWaSaoBoardSize(centralPierce, { ballotHighestPosition: 5 })).toMatchObject({
      status: 'verified',
      seats: 5,
    });
    expect(evaluateWaSaoBoardSize(centralPierce, { ballotHighestPosition: 3 }).status).toBe(
      'conflict',
    );
    expect(evaluateWaSaoBoardSize(king40).status).toBe('conflict');
    expect(evaluateWaSaoBoardSize(eastside).status).toBe('not_directly_elected');
    expect(pierce18.end_date).toBe('2026-01-01');
    expect(evaluateWaSaoBoardSize(pierce18).status).toBe('ended');
    expect(evaluateWaSaoBoardSize(forks, { isCityWithMayor: true })).toMatchObject({
      status: 'verified',
      seats: 5,
    });
    expect(evaluateWaSaoBoardSize(bremerton, { isCityWithMayor: true }).status).toBe('hold');
  });
});

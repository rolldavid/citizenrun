import { describe, expect, it } from 'vitest';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { resolveOffice } from '../state-results/contest-maps/in.ts';
import {
  IN_ENR_ALL_OFFICE_RESULTS_URL,
  IN_ENR_SETTINGS_URL,
  IN_TOWN_COUNCIL_2027_FILING_CHECKS,
  IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK,
  parseInTownCouncilRosterEntries,
  readInTownCouncils,
  reconcileInTownCouncilWinners,
} from './in-town-councils.ts';
import type { RunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';

function mockRow(overrides: Partial<AllowedFilingRow>): AllowedFilingRow {
  return {
    name: 'Elena Brooks',
    first_name: 'Elena',
    middle_name: null,
    last_name: 'Brooks',
    suffix: null,
    office_text: 'Sample Town Council',
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://example.invalid/in-filings',
    ...overrides,
  };
}

describe('Indiana town council contest map, ENR reconciliation, and direct roster guards', () => {
  it('resolves Town Board wording and county-scoped unique prefixes while quarantining township collisions', () => {
    const parse: ParseContext = {
      state: 'IN',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [],
      jurisdictions: [
        {
          key: 'tiger:county:18165',
          kind: 'county',
          name: 'Vermillion County',
          parentKey: 'state:IN',
        },
        { key: 'tiger:county:18171', kind: 'county', name: 'Warren County', parentKey: 'state:IN' },
        {
          key: 'tiger:county:18153',
          kind: 'county',
          name: 'Sullivan County',
          parentKey: 'state:IN',
        },
        { key: 'tiger:county:18019', kind: 'county', name: 'Clark County', parentKey: 'state:IN' },
        {
          key: 'census:126089',
          kind: 'city',
          name: 'Fairview Park town',
          parentKey: 'tiger:county:18165',
        },
        {
          key: 'census:163691',
          kind: 'city',
          name: 'State Line City town',
          parentKey: 'tiger:county:18171',
        },
        {
          key: 'census:190115',
          kind: 'city',
          name: 'Farmersburg town',
          parentKey: 'tiger:county:18153',
        },
        {
          key: 'census:163483',
          kind: 'city',
          name: 'Borden town',
          parentKey: 'tiger:county:18019',
        },
      ],
      offices: [
        {
          slug: 'in-fairview-park-town-council',
          jurisdictionKey: 'census:126089',
          officeTypeId: 'city-council',
          title: 'Fairview Park Town Council',
          districtKey: 'tiger:place:1822576',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-state-line-city-town-council',
          jurisdictionKey: 'census:163691',
          officeTypeId: 'city-council',
          title: 'State Line City Town Council',
          districtKey: 'tiger:place:1872764',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-farmersburg-town-council',
          jurisdictionKey: 'census:190115',
          officeTypeId: 'city-council',
          title: 'Farmersburg Town Council',
          districtKey: 'tiger:place:1822738',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-borden-town-council',
          jurisdictionKey: 'census:163483',
          officeTypeId: 'city-council',
          title: 'Borden Town Council',
          districtKey: 'tiger:place:1806634',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        mockRow({ office_text: 'Fairview Town Council', jurisdiction_text: 'Vermillion County' }),
        parse,
      ),
    ).toBe('in-fairview-park-town-council');

    expect(
      resolveOffice(
        mockRow({ office_text: 'State Line Town Council', jurisdiction_text: 'Warren County' }),
        parse,
      ),
    ).toBe('in-state-line-city-town-council');

    expect(
      resolveOffice(
        mockRow({ office_text: 'Farmersburg Town Board', jurisdiction_text: 'Sullivan County' }),
        parse,
      ),
    ).toBe('in-farmersburg-town-council');

    // Borden town council title paired with Wood Township jurisdiction must be quarantined.
    expect(
      resolveOffice(
        mockRow({ office_text: 'Borden Town Council', jurisdiction_text: 'Wood Township' }),
        parse,
      ),
    ).toBeNull();
  });

  it('enforces Certified=T, deduplicates multi-county Edinburgh, and quarantines Borden/Albany/prefix holds', () => {
    const audits = reconcileInTownCouncilWinners([
      // Multi-county Edinburgh repeated across Bartholomew, Johnson, Shelby (Certified=T)
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Bartholomew',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Johnson',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2023-11-07',
        certifiedFlag: 'T',
        county: 'Shelby',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 3,
        candidateName: 'Elena Brooks',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Uncertified 2026 Edinburgh winner (Certified=F)
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Johnson',
        jurisdictionUnit: 'Edinburgh',
        officeTitle: 'Edinburgh Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Jordan Mercer',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Borden category conflict (Township Board + Wood unit)
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Clark',
        jurisdictionUnit: 'Wood',
        officeTitle: 'Borden Town Council',
        officeCategory: 'Township Board Member',
        printedSeats: 3,
        candidateName: 'Sam Rivera',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Abbreviated prefix Fairview -> Fairview Park
      {
        electionDate: '2026-11-03',
        certifiedFlag: 'F',
        county: 'Vermillion',
        jurisdictionUnit: 'Fairview',
        officeTitle: 'Fairview Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 5,
        candidateName: 'Avery Patel',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      // Contested Albany cross-county disagreement
      {
        electionDate: '2022-11-08',
        certifiedFlag: 'T',
        county: 'Delaware',
        jurisdictionUnit: 'Albany',
        officeTitle: 'Albany Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Riley Chen',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
      {
        electionDate: '2022-11-08',
        certifiedFlag: 'T',
        county: 'Randolph',
        jurisdictionUnit: 'Albany',
        officeTitle: 'Albany Town Council',
        officeCategory: 'Town Council Member',
        printedSeats: 2,
        candidateName: 'Morgan Diaz',
        won: true,
        sourceUrl: 'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv',
      },
    ]);

    const byName = new Map(audits.map((a) => [a.candidateName, a]));
    expect(byName.get('Elena Brooks')?.status).toBe('certified_winner');
    expect(byName.get('Elena Brooks')?.counties).toEqual(['Bartholomew', 'Johnson', 'Shelby']);
    expect(byName.get('Jordan Mercer')?.status).toBe('hold_uncertified');
    expect(byName.get('Sam Rivera')?.status).toBe('hold_category_conflict');
    expect(byName.get('Avery Patel')?.status).toBe('hold_abbreviated_prefix');
    expect(byName.get('Riley Chen')?.status).toBe('hold_cross_county_mismatch');
    expect(byName.get('Morgan Diaz')?.status).toBe('hold_cross_county_mismatch');
  });

  it('parses direct Indiana town rosters without inferring missing districts from emails and honors term floor', () => {
    const parsed = parseInTownCouncilRosterEntries(
      [
        {
          rawName: 'Elena Brooks, President',
          seatLabel: 'At-Large',
          termRangeText: '1/1/2024 - 12/31/2027',
        },
        { rawName: 'Jordan Mercer', seatLabel: 'At-Large', termRangeText: '1/1/2023 - 12/31/2026' },
        { rawName: 'district3@example.invalid', seatLabel: 'District 3', termRangeText: null },
        { rawName: 'Morgan Former', seatLabel: 'At-Large', termRangeText: '1/1/2020 - 12/31/2023' },
      ],
      {
        townName: 'Edinburgh',
        county: 'Johnson',
        sourceUrl: 'https://example.invalid/town_council',
        readOn: '2026-12-29',
      },
    );

    expect(parsed.rows.map((r) => [r.holder?.full, r.seat, r.termEnd])).toEqual([
      ['Elena Brooks', 'At-Large', '2027-12-31'],
      ['Jordan Mercer', 'At-Large', '2026-12-31'],
    ]);
    expect(parsed.skippedUnreadableOrContact).toBe(1);
    expect(IN_TOWN_COUNCIL_2027_FILING_CHECKS.filingOpens).toBe('2027-01-06');
    expect(IN_TOWN_COUNCIL_2027_FILING_CHECKS.primaryCloses).toBe('2027-02-05');
  });

  it('fetches /site/data/settings.json, reads real ENR columns, and accepts post-canvass Certified=F county-declared town winners while holding pre-canvass files', async () => {
    expect(IN_ENR_SETTINGS_URL).toBe('https://enr.indianavoters.in.gov/site/data/settings.json');

    const csvText = [
      'JurisdictionName,ReportingCountyName,Office,OfficeCategory,NameonBallot,PoliticalParty,Winner,NumberofOfficeSeats,TotalVotes',
      'Bargersville,Johnson,Bargersville Town Council,Town Council Member,Alex Meadow,Republican,Yes,3,1420',
      'Bargersville,Johnson,Bargersville Town Council,Town Council Member,Jordan Creek,Republican,Yes,3,1310',
      'Bargersville,Johnson,Bargersville Town Council,Town Council Member,Casey RunnerUp,Democratic,No,3,890',
      'Statewide,Marion,Secretary of State,Statewide,Morgan State,Republican,Yes,1,900000',
      'Wood,Clark,Borden Town Council,Township Board Member,Sam Conflict,Republican,Yes,3,410',
    ].join('\n');

    const runWithSettings = async (settingsJson: string) => {
      const bucket = createMemoryBucket();
      const requested: string[] = [];
      const ctx = {
        today: '2026-12-31',
        now: new Date('2026-12-31T12:00:00.000Z'),
        bucket,
        fetcher: {
          async fetch(req: { url: string }) {
            requested.push(req.url);
            const body =
              req.url === IN_ENR_SETTINGS_URL
                ? settingsJson
                : req.url === IN_ENR_ALL_OFFICE_RESULTS_URL
                  ? csvText
                  : null;
            if (body === null) {
              return { kind: 'error' as const, status: 404, reason: 'http_status' };
            }
            const cacheKey = `cache/${String(requested.length)}`;
            const bytes = Buffer.from(body, 'utf8');
            await bucket.putBytes(cacheKey, bytes, 'text/plain');
            return {
              kind: 'ok' as const,
              status: 200,
              finalUrl: req.url,
              contentType: 'text/plain',
              etag: null,
              lastModified: null,
              sha256: '0'.repeat(64),
              bytes: bytes.byteLength,
              cacheKey,
            };
          },
        },
      } as unknown as RunContext;
      const read = await readInTownCouncils(ctx);
      return { read, requested };
    };

    // Post-canvass Certified=F (WriteTime Dec 11, 2026 for Nov 3, 2026 election): accept county-declared town winners with mark.
    const postCanvass = await runWithSettings(
      JSON.stringify({
        Root: {
          CurrentElection: '11/03/2026',
          ElectionType: 'G',
          Certified: 'F',
          WriteTime: '2026-12-11T15:30:00',
        },
      }),
    );
    expect(postCanvass.requested).toEqual([IN_ENR_SETTINGS_URL, IN_ENR_ALL_OFFICE_RESULTS_URL]);
    expect(postCanvass.read.kind).toBe('ok');
    if (postCanvass.read.kind === 'ok') {
      expect(
        postCanvass.read.rows.map((r) => [r.unit.name, r.unit.county, r.holder?.full]),
      ).toEqual([
        ['Bargersville', 'Johnson', 'Alex Meadow'],
        ['Bargersville', 'Johnson', 'Jordan Creek'],
      ]);
      expect(
        postCanvass.read.rows.every((r) => r.quote.includes(IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK)),
      ).toBe(true);
      expect(postCanvass.read.fetchedBytes).toBeGreaterThan(csvText.length);
    }

    // Pre-canvass Certified=F (Nov 4, 2026 election night): still held with 0 rows.
    const preCanvass = await runWithSettings(
      JSON.stringify({
        Root: {
          CurrentElection: '11/03/2026',
          ElectionType: 'G',
          Certified: 'F',
          WriteTime: '2026-11-04T02:00:00',
        },
      }),
    );
    expect(preCanvass.requested).toEqual([IN_ENR_SETTINGS_URL]);
    expect(preCanvass.read.kind).toBe('ok');
    if (preCanvass.read.kind === 'ok') {
      expect(preCanvass.read.rows).toHaveLength(0);
    }
  });
});

import { countyUnionDistrictKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { resolveOffice as resolveNhOffice } from './contest-maps/nh.ts';
import { contestRow } from './contest.ts';
import {
  SOURCE,
  SOURCE_IDS,
  parseNhCandidateHeader,
  parseNhExport,
  parseNhWorkbook,
} from './nh.ts';
import { ResultsFormatError } from './types.ts';

const NH_PARSE_CONTEXT: ParseContext = {
  state: 'NH',
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:NH', kind: 'state', name: 'New Hampshire', parentKey: null },
    { key: 'census:330001', kind: 'county', name: 'Hillsborough County', parentKey: null },
  ],
  districts: [],
  offices: [
    {
      slug: 'nh-gov',
      title: 'Governor of New Hampshire',
      jurisdictionKey: 'state:NH',
      districtKey: 'tiger:state:33',
      officeTypeId: 'governor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-ec-4',
      title: 'Executive Councilor, District 4',
      jurisdictionKey: 'state:NH',
      districtKey: countyUnionDistrictKey('NH', 'executive-council-district-4'),
      officeTypeId: 'statewide-executive-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-rep-h12',
      title: 'State Representative, Hillsborough District 12',
      jurisdictionKey: 'state:NH',
      districtKey: 'tiger:sldl:33512',
      officeTypeId: 'state-house',
      seats: 2,
      placeholder: false,
    },
    {
      slug: 'nh-rep-h40',
      title: 'State Representative, Hillsborough District 40',
      jurisdictionKey: 'state:NH',
      districtKey: 'sldl_union:NH:hillsborough-40',
      officeTypeId: 'state-house',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-hill-sheriff',
      title: 'Hillsborough County Sheriff',
      jurisdictionKey: 'census:330001',
      districtKey: 'census:330001',
      officeTypeId: 'sheriff',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-hill-attorney',
      title: 'Hillsborough County Attorney',
      jurisdictionKey: 'census:330001',
      districtKey: 'census:330001',
      officeTypeId: 'district-attorney',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-hill-deeds',
      title: 'Hillsborough County Register of Deeds',
      jurisdictionKey: 'census:330001',
      districtKey: 'census:330001',
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'nh-hill-comm-1',
      title: 'Hillsborough County Commissioner, District 1',
      jurisdictionKey: 'census:330001',
      districtKey: 'parent_fallback:census:330001:district-1',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('nh-sos-results', () => {
  it('stays offline as robots, makes no requests, and supports multiple workbooks per date', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'nh-sos-results',
      state: 'NH',
      status: 'robots',
      resolver: 'inventory',
      severalPerDate: true,
      certifiedLabel: null,
      parserVersion: 2,
    });
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
    await expect(SOURCE.fetchDate(ctx, '2026-11-03', null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('parses candidate headers including dual-primary r&d fusion labels without dropping either party', () => {
    expect(parseNhCandidateHeader('Jane Doe, d')).toEqual({
      kind: 'candidate',
      name: 'Jane Doe',
      partyText: 'DEM',
    });
    expect(parseNhCandidateHeader('John Smith, r')).toEqual({
      kind: 'candidate',
      name: 'John Smith',
      partyText: 'REP',
    });
    expect(parseNhCandidateHeader('Pat Lee, r&d')).toEqual({
      kind: 'candidate',
      name: 'Pat Lee',
      partyText: 'REP/DEM',
    });
    expect(parseNhCandidateHeader('Robert Jones, Jr., d&r')).toEqual({
      kind: 'candidate',
      name: 'Robert Jones, Jr.',
      partyText: 'DEM/REP',
    });
    expect(parseNhCandidateHeader('Write-Ins')).toEqual({ kind: 'writein' });
  });

  it('parses State House county workbooks with multi-seat blocks, single-town districts without Totals, and r&d labels', async () => {
    const xlsx = await writeXlsx([
      {
        name: 'Hillsborough',
        rows: [
          ['2026 General Election - State Representatives'],
          ['Hillsborough County'],
          ['November 3, 2026'],
          ['District No. 12 (2)', 'Alice Carter, d', 'Bob Miller, r', 'Pat Lee, r&d', 'Write-Ins'],
          ['Merrimack', 4100, 3900, 4400, 15],
          ['Bedford', 1200, 1500, 1800, 5],
          ['Totals', 5300, 5400, 6200, 20],
          // Single-town district: no Totals row (ST-NH-05 trap).
          ['District No. 40 (1)', 'Dana Brooks, d', 'Evan Clark, r', 'Write-Ins'],
          ['Hollis', 2150, 2410, 7],
        ],
      },
    ]);

    const tallies = await parseNhWorkbook(xlsx, '2026-11-03');
    expect(tallies).toHaveLength(2);
    const d12 = tallies.find((t) => t.districtText === 'Hillsborough District 12');
    expect(d12).toEqual({
      contestName: 'State Representative',
      jurisdictionText: null,
      districtText: 'Hillsborough District 12',
      partyText: null,
      electionLabel: '2026 General Election - State Representatives - November 3, 2026',
      magnitude: 2,
      candidates: [
        { name: 'Alice Carter', partyText: 'DEM', votes: 5300, writeIn: false },
        { name: 'Bob Miller', partyText: 'REP', votes: 5400, writeIn: false },
        { name: 'Pat Lee', partyText: 'REP/DEM', votes: 6200, writeIn: false },
      ],
      writeInTotal: 20,
    });
    const d40 = tallies.find((t) => t.districtText === 'Hillsborough District 40');
    expect(d40).toMatchObject({
      contestName: 'State Representative',
      districtText: 'Hillsborough District 40',
      magnitude: 1,
      candidates: [
        { name: 'Dana Brooks', partyText: 'DEM', votes: 2150, writeIn: false },
        { name: 'Evan Clark', partyText: 'REP', votes: 2410, writeIn: false },
      ],
      writeInTotal: 7,
    });

    // End-to-end check against the NH contest map.
    if (d12 === undefined || d40 === undefined) throw new Error('expected NH House districts');
    expect(
      resolveNhOffice(
        contestRow('NH', d12, '2026-11-03', 'https://www.sos.nh.gov/2026-election-details'),
        NH_PARSE_CONTEXT,
      ),
    ).toBe('nh-rep-h12');
    expect(
      resolveNhOffice(
        contestRow('NH', d40, '2026-11-03', 'https://www.sos.nh.gov/2026-election-details'),
        NH_PARSE_CONTEXT,
      ),
    ).toBe('nh-rep-h40');
  });

  it('parses Executive Council (ending in TOTALS), Governor, and side-by-side County Offices workbooks', async () => {
    const councilXlsx = await writeXlsx([
      {
        name: 'Executive Council',
        rows: [
          ['2026 General Election - Executive Council'],
          ['Statewide'],
          ['November 3, 2026'],
          ['District No. 4 (1)', 'Morgan Ellis, d', 'Taylor Reid, r', 'Write-Ins'],
          ['Manchester Ward 1', 3100, 2900, 12],
          ['Bedford', 4200, 5100, 9],
          ['TOTALS', 7300, 8000, 21],
        ],
      },
    ]);

    const countyXlsx = await writeXlsx([
      {
        name: 'County Offices',
        rows: [
          ['2026 General Election - County Offices'],
          ['Hillsborough County'],
          ['November 3, 2026'],
          [
            null,
            'Sheriff',
            null,
            null,
            null,
            'County Attorney',
            null,
            null,
            null,
            'Register of Deeds',
            null,
            null,
            'County Commissioner Dist. 1',
            null,
            null,
          ],
          [
            null,
            'Sam Rivera, d',
            'Chris Stone, r',
            'Write-Ins',
            null,
            'Jordan Blake, d',
            'Alex Shaw, r',
            'Write-Ins',
            null,
            'Casey Grant, r&d',
            'Write-Ins',
            null,
            'Jamie Cole, d',
            'Drew Hale, r',
            'Write-Ins',
          ],
          ['Amherst', 3100, 3400, 10, null, 3200, 3300, 8, null, 6100, 14, null, 3050, 3380, 6],
          ['Totals', 3100, 3400, 10, null, 3200, 3300, 8, null, 6100, 14, null, 3050, 3380, 6],
        ],
      },
    ]);

    const govXlsx = await writeXlsx([
      {
        name: 'Governor',
        rows: [
          ['2026 General Election - Governor'],
          ['Statewide'],
          ['November 3, 2026'],
          [null, 'Gov Dem, d', 'Gov Rep, r', 'Write-Ins'],
          ['Belknap County', 15000, 21000, 120],
          ['Totals', 15000, 21000, 120],
        ],
      },
    ]);

    // Bundle all three workbooks in one zip archive as well as parsing individually.
    const bundle = storedZip([
      { name: 'nh-2026-council.xlsx', data: Buffer.from(councilXlsx) },
      { name: 'nh-2026-hillsborough-county.xlsx', data: Buffer.from(countyXlsx) },
      { name: 'nh-2026-governor.xlsx', data: Buffer.from(govXlsx) },
    ]);
    const tallies = await parseNhExport(new Uint8Array(bundle), '2026-11-03');

    const resolved = tallies.map((t) => [
      t.contestName,
      t.districtText,
      t.jurisdictionText,
      resolveNhOffice(
        contestRow('NH', t, '2026-11-03', 'https://www.sos.nh.gov/2026-election-details'),
        NH_PARSE_CONTEXT,
      ),
    ]);
    expect(resolved).toEqual([
      ['County Attorney', null, 'Hillsborough County', 'nh-hill-attorney'],
      ['County Commissioner', 'District 1', 'Hillsborough County', 'nh-hill-comm-1'],
      ['Executive Councilor', 'District 4', null, 'nh-ec-4'],
      ['Governor', null, null, 'nh-gov'],
      ['Register of Deeds', null, 'Hillsborough County', 'nh-hill-deeds'],
      ['Sheriff', null, 'Hillsborough County', 'nh-hill-sheriff'],
    ]);

    const deeds = tallies.find((t) => t.contestName === 'Register of Deeds');
    expect(deeds?.candidates).toEqual([
      { name: 'Casey Grant', partyText: 'REP/DEM', votes: 6100, writeIn: false },
    ]);
  });

  it('rejects non-workbook files and mismatched workbook dates with ResultsFormatError', async () => {
    const rawCsv = new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n');
    await expect(SOURCE.parse(rawCsv, '2026-11-03')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2026-11-03')).rejects.toThrow(ResultsFormatError);

    const wrongDate = await writeXlsx([
      {
        name: 'Governor',
        rows: [
          ['2024 General Election - Governor'],
          ['Statewide'],
          ['November 5, 2024'],
          [null, 'Gov Dem, d', 'Gov Rep, r'],
          ['Totals', 100, 200],
        ],
      },
    ]);
    await expect(SOURCE.parse(wrongDate, '2026-11-03')).rejects.toThrow(ResultsFormatError);
  });
});

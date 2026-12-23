import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  DC_CERTIFIED_LABEL,
  DC_CSV_COLUMNS,
  DC_ELECTIONS_URL,
  SOURCE,
  SOURCE_IDS,
  dcCandidateName,
  dcElectionInfoUrl,
  parseDcCsv,
  parseDcElectionInfo,
  parseDcElectionList,
} from './dc.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_LIST = JSON.stringify([
  {
    ElectionResultsId: 2001,
    ElectionName: 'General Election',
    ElectionDate: '2026-11-03T00:00:00',
    UrlText: '2026-General-Election',
  },
  {
    ElectionResultsId: 2000,
    ElectionName: 'Primary Election',
    ElectionDate: '2026-06-16T00:00:00',
    UrlText: '2026-Primary-Election',
  },
  {
    ElectionResultsId: 1001,
    ElectionName: 'General Election',
    ElectionDate: '2016-11-08T00:00:00',
    UrlText: '2016-General-Election',
  },
]);

const SYNTHETIC_INFO = JSON.stringify({
  ElectionName: 'General Election',
  ElectionDate: '2026-11-03T00:00:00',
  ElectionResultsTypeName: 'Certified Results',
  CsvLink:
    'https://electionresults.dcboe.org/Downloads/Reports/November_3_2026_General_Election_Certified_Results.csv',
});

const SYNTHETIC_GENERAL_CSV = [
  DC_CSV_COLUMNS.join(','),
  '11/3/2026 12:00:00 AM,General Election,-2,REGISTERED VOTERS - TOTAL,1,6,,CITYWIDE,7000',
  '11/3/2026 12:00:00 AM,General Election,-1,BALLOTS CAST - TOTAL,1,6,,CITYWIDE,3400',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,1,6,DEM Candidate Alpha,DEM,1200',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,2,6,DEM Candidate Alpha,DEM,800',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,1,6,IND Candidate Beta,IND,450',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,1,6,Write-in,NPN,35',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,1,6,OVER VOTES,,4',
  '11/3/2026 12:00:00 AM,General Election,5,MAYOR OF THE DISTRICT OF COLUMBIA,1,6,UNDER VOTES,,18',
  '11/3/2026 12:00:00 AM,General Election,17,WARD SIX MEMBER OF THE STATE BOARD OF EDUCATION,1,6,Candidate Gamma,NPN,910',
].join('\n');

const SYNTHETIC_PRIMARY_CSV = [
  DC_CSV_COLUMNS.join(','),
  '6/16/2026 12:00:00 AM,Primary Election,14,DEM DELEGATE TO THE U.S. HOUSE OF REPRESENTATIVES,1,6,Candidate Delta,DEM,540',
  '6/16/2026 12:00:00 AM,Primary Election,14,DEM DELEGATE TO THE U.S. HOUSE OF REPRESENTATIVES,2,6,Candidate Delta,DEM,460',
  '6/16/2026 12:00:00 AM,Primary Election,14,DEM DELEGATE TO THE U.S. HOUSE OF REPRESENTATIVES,1,6,Write-in,DEM,12',
].join('\n');

describe('dc-boe-certified-results', () => {
  it('registers as an active certified results source matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['dc-boe-certified-results']);
    const entry = (await loadSources()).find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({
      state: 'DC',
      results_host: true,
      certified_label: DC_CERTIFIED_LABEL,
    });
    expect(SOURCE).toMatchObject({
      id: 'dc-boe-certified-results',
      state: 'DC',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: DC_CERTIFIED_LABEL,
      parserVersion: 2,
    });
  });

  it('parses the election list from 2018 onward and election metadata', () => {
    const elections = parseDcElectionList(new TextEncoder().encode(SYNTHETIC_LIST));
    expect(elections.map((e) => [e.date, e.urlText])).toEqual([
      ['2026-06-16', '2026-Primary-Election'],
      ['2026-11-03', '2026-General-Election'],
    ]);
    const info = parseDcElectionInfo(new TextEncoder().encode(SYNTHETIC_INFO));
    expect(info).toEqual({
      csvUrl:
        'https://electionresults.dcboe.org/Downloads/Reports/November_3_2026_General_Election_Certified_Results.csv',
      resultsType: 'Certified Results',
    });
  });

  it('strips matching party prefixes from candidate names', () => {
    expect(dcCandidateName('DEM Candidate Alpha', 'DEM')).toBe('Candidate Alpha');
    expect(dcCandidateName('Candidate Gamma', null)).toBe('Candidate Gamma');
    expect(dcCandidateName('IND Candidate Beta', 'DEM')).toBe('IND Candidate Beta');
  });

  it('aggregates precinct rows, excludes turnout metadata, and handles primary party prefixes', () => {
    const general = parseDcCsv(SYNTHETIC_GENERAL_CSV);
    expect(general).toEqual([
      {
        contestName: 'MAYOR OF THE DISTRICT OF COLUMBIA',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [
          { name: 'Candidate Alpha', partyText: 'DEM', votes: 2000, writeIn: false },
          { name: 'Candidate Beta', partyText: 'IND', votes: 450, writeIn: false },
        ],
        writeInTotal: 35,
      },
      {
        contestName: 'WARD SIX MEMBER OF THE STATE BOARD OF EDUCATION',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [{ name: 'Candidate Gamma', partyText: null, votes: 910, writeIn: false }],
        writeInTotal: 0,
      },
    ]);

    const primary = parseDcCsv(SYNTHETIC_PRIMARY_CSV);
    expect(primary).toEqual([
      {
        contestName: 'DEM DELEGATE TO THE U.S. HOUSE OF REPRESENTATIVES',
        jurisdictionText: null,
        districtText: null,
        partyText: 'DEM',
        electionLabel: 'Primary Election',
        magnitude: null,
        candidates: [{ name: 'Candidate Delta', partyText: 'DEM', votes: 1000, writeIn: false }],
        writeInTotal: 12,
      },
    ]);
  });

  it('lists dates, fetches certified CSVs, and detects certified export URLs', async () => {
    const csvUrl =
      'https://electionresults.dcboe.org/Downloads/Reports/November_3_2026_General_Election_Certified_Results.csv';
    const { ctx } = scriptedRun((url) => {
      if (url === DC_ELECTIONS_URL) {
        return { kind: 'body', contentType: 'application/json', body: SYNTHETIC_LIST };
      }
      if (url === dcElectionInfoUrl('2026-General-Election')) {
        return { kind: 'body', contentType: 'application/json', body: SYNTHETIC_INFO };
      }
      if (url === csvUrl) {
        return { kind: 'body', contentType: 'text/csv', body: SYNTHETIC_GENERAL_CSV };
      }
      return undefined;
    });
    await expect(SOURCE.listDates(ctx)).resolves.toEqual(['2026-06-16', '2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(csvUrl);
    if (stored !== null) {
      await expect(SOURCE.certifiedStored?.(stored, new Uint8Array())).resolves.toBe(true);
    }
    await expect(SOURCE.fetchDate(ctx, '2020-11-03', null)).resolves.toBeNull();
  });

  it('rejects unknown CSV headers and invalid JSON with ResultsFormatError', async () => {
    await expect(
      SOURCE.parse(new TextEncoder().encode('a,b\n1,2\n'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
    expect(() => parseDcElectionList(new TextEncoder().encode('not-json'))).toThrow(
      ResultsFormatError,
    );
    expect(() => parseDcElectionInfo(new TextEncoder().encode('not-json'))).toThrow(
      ResultsFormatError,
    );
  });
});

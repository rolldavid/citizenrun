import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import {
  SOURCE,
  SOURCE_IDS,
  TX_SOS_DATA_BASE,
  TX_SOS_VERSION_URL,
  parseTxCountyJson,
  parseTxElectionConstants,
  parseTxElectionDate,
  parseTxVersion,
} from './tx.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_CONSTANTS = JSON.stringify({
  electionInfo: {
    '2024': {
      G: {
        '49664': {
          ID: null,
          N: '2024 NOVEMBER 5TH GENERAL ELECTION',
          O: 'Y',
          Y: '2024',
          ET: 'G',
          EC: 'SW',
        },
      },
      P: {
        '49665': {
          ID: null,
          N: '2024 MARCH 5TH DEMOCRATIC PRIMARY',
          O: 'Y',
          Y: '2024',
          ET: 'P',
          EC: 'SW',
        },
        '49666': {
          ID: null,
          N: '2024 MARCH 5TH REPUBLICAN PRIMARY',
          O: 'Y',
          Y: '2024',
          ET: 'P',
          EC: 'SW',
        },
      },
      SE: {
        '50643': {
          ID: null,
          N: '2024 SPECIAL ELECTION CONGRESSIONAL DISTRICT 18',
          O: 'Y',
          Y: '2024',
          ET: 'SE',
          EC: 'PS',
        },
      },
    },
  },
});

const SYNTHETIC_GENERAL_COUNTY_JSON = JSON.stringify({
  '48001': {
    N: 'COUNTY ALPHA',
    Races: {
      '1001': {
        OID: 1001,
        ON: 'U. S. SENATOR ',
        C: {
          '10': { N: 'FIXTURE CANDIDATE A (I)', P: 'REP', V: 1500 },
          '11': { N: 'FIXTURE CANDIDATE B', P: 'DEM', V: 1200 },
          '12': { N: 'FIXTURE WRITEIN C', P: 'W', V: 15 },
        },
      },
      '2001': {
        OID: 2001,
        ON: 'STATE REPRESENTATIVE DISTRICT 99',
        C: {
          '20': { N: 'FIXTURE LOCAL D', P: 'REP', V: 800 },
        },
      },
    },
  },
  '48003': {
    N: 'COUNTY BETA',
    Races: {
      '1001': {
        OID: 1001,
        ON: 'U. S. SENATOR ',
        C: {
          '10': { N: 'FIXTURE CANDIDATE A (I)', P: 'REP', V: 2500 },
          '11': { N: 'FIXTURE CANDIDATE B', P: 'DEM', V: 2800 },
          '12': { N: 'FIXTURE WRITEIN C', P: 'W', V: 25 },
        },
      },
    },
  },
});

const SYNTHETIC_PRIMARY_COUNTY_JSON = JSON.stringify({
  '48001': {
    N: 'COUNTY ALPHA',
    Races: {
      '1': { ON: 'RACE 1', C: { '1': { N: 'FIXTURE DEM 1', P: 'DEM', V: 100 } } },
      '2': { ON: 'RACE 2', C: { '2': { N: 'FIXTURE DEM 2', P: 'DEM', V: 200 } } },
      '3': { ON: 'RACE 3', C: { '3': { N: 'FIXTURE DEM 3', P: 'DEM', V: 300 } } },
      '4': { ON: 'RACE 4', C: { '4': { N: 'FIXTURE DEM 4', P: 'DEM', V: 400 } } },
      '5': { ON: 'RACE 5', C: { '5': { N: 'FIXTURE DEM 5', P: 'DEM', V: 500 } } },
    },
  },
});

describe('tx-sos-results', () => {
  it('registers as an active multi-export source using the contest inventory', () => {
    expect(SOURCE_IDS).toEqual(['tx-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'tx-sos-results',
      state: 'TX',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: true,
      parserVersion: 2,
    });
  });

  it('parses election dates, versions, and ElectionConstants catalogs', () => {
    expect(parseTxElectionDate('2024 NOVEMBER 5TH GENERAL ELECTION')).toBe('2024-11-05');
    expect(parseTxElectionDate('2022 MARCH 1ST REPUBLICAN PRIMARY')).toBe('2022-03-01');
    expect(parseTxElectionDate('2020 JULY 14TH DEMOCRATIC PRIMARY RUNOFF')).toBe('2020-07-14');
    expect(parseTxElectionDate('2024 SPECIAL ELECTION CONGRESSIONAL DISTRICT 18')).toBeNull();
    expect(parseTxVersion(new TextEncoder().encode('{"___versionNo":404}'))).toBe('404');

    const elections = parseTxElectionConstants(new TextEncoder().encode(SYNTHETIC_CONSTANTS));
    expect(elections).toEqual([
      {
        id: '49665',
        name: '2024 MARCH 5TH DEMOCRATIC PRIMARY',
        date: '2024-03-05',
        official: true,
        electionType: 'P',
        scope: 'SW',
      },
      {
        id: '49666',
        name: '2024 MARCH 5TH REPUBLICAN PRIMARY',
        date: '2024-03-05',
        official: true,
        electionType: 'P',
        scope: 'SW',
      },
      {
        id: '49664',
        name: '2024 NOVEMBER 5TH GENERAL ELECTION',
        date: '2024-11-05',
        official: true,
        electionType: 'G',
        scope: 'SW',
      },
    ]);
  });

  it('aggregates County.json totals, strips incumbent markers, and marks write-in candidates', () => {
    const tallies = parseTxCountyJson(new TextEncoder().encode(SYNTHETIC_GENERAL_COUNTY_JSON));
    expect(tallies).toHaveLength(2);
    expect(tallies.find((t) => t.contestName === 'U. S. SENATOR')).toEqual({
      contestName: 'U. S. SENATOR',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      candidates: [
        { name: 'FIXTURE CANDIDATE A', partyText: 'REP', votes: 4000, writeIn: false },
        { name: 'FIXTURE CANDIDATE B', partyText: 'DEM', votes: 4000, writeIn: false },
        { name: 'FIXTURE WRITEIN C', partyText: null, votes: 40, writeIn: true },
      ],
      writeInTotal: 0,
    });
    expect(tallies.find((t) => t.contestName === 'STATE REPRESENTATIVE DISTRICT 99')).toEqual({
      contestName: 'STATE REPRESENTATIVE DISTRICT 99',
      jurisdictionText: 'COUNTY ALPHA',
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      candidates: [{ name: 'FIXTURE LOCAL D', partyText: 'REP', votes: 800, writeIn: false }],
      writeInTotal: 0,
    });
  });

  it('sets contest partyText for single-party primary exports', async () => {
    const tallies = await SOURCE.parse(
      new TextEncoder().encode(SYNTHETIC_PRIMARY_COUNTY_JSON),
      '2024-03-05',
    );
    expect(tallies).toHaveLength(5);
    expect(tallies.every((t) => t.partyText === 'Democratic')).toBe(true);
    expect(tallies.every((t) => t.electionLabel === 'Democratic Primary')).toBe(true);
  });

  it('lists election dates and downloads each election County.json for a date', async () => {
    const { ctx, fetcher } = tableContext({
      [TX_SOS_VERSION_URL]: new TextEncoder().encode('{"___versionNo":404}'),
      [`${TX_SOS_DATA_BASE}/ElectionConstants_404.json`]: new TextEncoder().encode(
        SYNTHETIC_CONSTANTS,
      ),
      [`${TX_SOS_DATA_BASE}/election/49664/Version.json`]: new TextEncoder().encode(
        '{"___versionNo":1012,"elecDate":"11052024"}',
      ),
      [`${TX_SOS_DATA_BASE}/election/49664/1012/County.json`]: new TextEncoder().encode(
        SYNTHETIC_GENERAL_COUNTY_JSON,
      ),
    });

    expect(await SOURCE.listDates(ctx)).toEqual(['2024-03-05', '2024-11-05']);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      url: `${TX_SOS_DATA_BASE}/election/49664/1012/County.json`,
    });
    expect(fetcher.calls.at(-1)?.url).toBe(`${TX_SOS_DATA_BASE}/election/49664/1012/County.json`);
  });

  it('rejects malformed or empty payloads', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new TextEncoder().encode('{}'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(
      SOURCE.parse(new TextEncoder().encode('{"48001":{"N":"ALPHA","Races":{}}}'), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

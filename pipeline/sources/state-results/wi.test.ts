import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { ResultsFormatError } from './types.ts';
import { SOURCE, SOURCE_IDS, WI_ELECTION_QUERIES, parseWiArcGisJson, wiQueryUrl } from './wi.ts';

const SYNTHETIC_STATEWIDE_JSON = JSON.stringify({
  features: [
    {
      attributes: {
        PREDEM24: 1668200,
        PREREP24: 1697600,
        PRELIB24: 10500,
        PRESCT24: 4200,
        USSDEM24: 1672000,
        USSREP24: 1643000,
        USSIND124: 35000,
        USSSCT24: 1800,
      },
    },
  ],
});

const SYNTHETIC_CONGRESSIONAL_JSON = JSON.stringify({
  features: [
    {
      attributes: {
        CON2021: '1',
        USHDEM22: 145000,
        USHREP22: 168000,
        USHSCT22: 450,
      },
    },
    {
      attributes: {
        CON2021: '2',
        USHDEM22: 268000,
        USHREP22: 102000,
        USHSCT22: 310,
      },
    },
    {
      attributes: {
        CON2021: '99',
        USHDEM22: 0,
        USHREP22: 0,
        USHSCT22: 0,
      },
    },
  ],
});

describe('wi-wec-results', () => {
  it('registers as an active multi-slice export matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['wi-wec-results']);
    const entry = (await loadSources()).find((e) => e.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'WI', results_host: true });
    expect(entry?.hosts).toContain('services1.arcgis.com');
    expect(SOURCE).toMatchObject({
      id: 'wi-wec-results',
      state: 'WI',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: true,
      parserVersion: 2,
    });
  });

  it('parses statewide LTSB ArcGIS statistics JSON including write-ins (SCT)', () => {
    const tallies = parseWiArcGisJson(
      new TextEncoder().encode(SYNTHETIC_STATEWIDE_JSON),
      '2024-11-05',
    );
    expect(tallies).toEqual([
      {
        contestName: 'President of the United States',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Democratic Candidate', partyText: 'Democratic', votes: 1668200, writeIn: false },
          { name: 'Libertarian Candidate', partyText: 'Libertarian', votes: 10500, writeIn: false },
          { name: 'Republican Candidate', partyText: 'Republican', votes: 1697600, writeIn: false },
        ],
        writeInTotal: 4200,
      },
      {
        contestName: 'U.S. Senator',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Democratic Candidate', partyText: 'Democratic', votes: 1672000, writeIn: false },
          {
            name: 'Independent Candidate 1',
            partyText: 'Independent',
            votes: 35000,
            writeIn: false,
          },
          { name: 'Republican Candidate', partyText: 'Republican', votes: 1643000, writeIn: false },
        ],
        writeInTotal: 1800,
      },
    ]);
  });

  it('parses grouped district statistics JSON and omits zero-vote districts', () => {
    const tallies = parseWiArcGisJson(
      new TextEncoder().encode(SYNTHETIC_CONGRESSIONAL_JSON),
      '2022-11-08',
    );
    expect(tallies).toHaveLength(2);
    expect(tallies[0]).toMatchObject({
      contestName: 'U.S. Representative District 1',
      districtText: '1',
      writeInTotal: 450,
    });
    expect(tallies[1]).toMatchObject({
      contestName: 'U.S. Representative District 2',
      districtText: '2',
      writeInTotal: 310,
    });
  });

  it('lists all four certified general election dates and downloads each slice', async () => {
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'application/json',
      body: SYNTHETIC_STATEWIDE_JSON,
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toEqual([
      '2018-11-06',
      '2020-11-03',
      '2022-11-08',
      '2024-11-05',
    ]);
    const specs = WI_ELECTION_QUERIES['2024-11-05'] ?? [];
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored?.url).toBe(specs[0] !== undefined ? wiQueryUrl(specs[0]) : '');
    expect(fetcher.requests).toHaveLength(specs.length);
    await expect(SOURCE.fetchDate(ctx, '2025-04-01', null)).resolves.toBeNull();
  });

  it('rejects malformed or non-LTSB payloads with ResultsFormatError', async () => {
    await expect(SOURCE.parse(new TextEncoder().encode('not-json'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(
      SOURCE.parse(
        new TextEncoder().encode(JSON.stringify({ features: [{ attributes: { FOO: 1 } }] })),
        '2024-11-05',
      ),
    ).rejects.toThrow(ResultsFormatError);
  });
});

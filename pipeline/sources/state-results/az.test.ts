import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  AZ_JURISDICTION_URL,
  SOURCE,
  SOURCE_IDS,
  azDataUrl,
  parseAzData,
  parseAzJurisdiction,
} from './az.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_JURISDICTION = JSON.stringify({
  shortName: 'Arizona',
  elections: [
    {
      publicElectionId: '110326GeneralElection',
      electionDate: '2026-11-03',
      name: [{ languageId: 'en', text: '2026 General Election' }],
    },
    {
      publicElectionId: '080426PrimaryElection',
      electionDate: '2026-08-04',
      name: [{ languageId: 'en', text: '2026 Primary Election' }],
    },
  ],
});

const SYNTHETIC_DATA = JSON.stringify({
  jurisdiction: { name: [{ languageId: 'en', text: 'State of Arizona' }] },
  election: {
    name: [{ languageId: 'en', text: '2026 General Election' }],
    electionDate: '2026-11-03',
    isOfficialResults: true,
    isPrimary: false,
  },
  ballotItems: [
    {
      name: [{ languageId: 'en', text: 'U.S. Representative in Congress - District No. 1' }],
      voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
      contestType: 'Candidate',
      partyName: null,
      summaryResults: {
        ballotOptions: [
          {
            name: [{ languageId: 'en', text: 'Candidate Alpha' }],
            voteCount: 152400,
            party: { abbreviation: 'DEM' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
          {
            name: [{ languageId: 'en', text: 'Candidate Beta' }],
            voteCount: 148900,
            party: { abbreviation: 'REP' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
          {
            name: [{ languageId: 'en', text: 'Qualified Writein' }],
            voteCount: 45,
            party: null,
            isWriteIn: true,
            isQualifiedWriteIn: true,
          },
          {
            name: [{ languageId: 'en', text: 'Unofficial Write-in' }],
            voteCount: 310,
            party: null,
            isWriteIn: true,
            isQualifiedWriteIn: false,
          },
        ],
      },
    },
  ],
});

describe('az-sos-results', () => {
  it('registers as an active inventory-resolved statewide export matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['az-sos-results']);
    const entry = (await loadSources()).find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'AZ', results_host: true });
    expect(entry?.hosts).toContain('app.enhancedvoting.com');
    expect(SOURCE).toMatchObject({
      id: 'az-sos-results',
      state: 'AZ',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('parses the jurisdiction election list sorted by date', () => {
    const elections = parseAzJurisdiction(new TextEncoder().encode(SYNTHETIC_JURISDICTION));
    expect(elections).toEqual([
      { date: '2026-08-04', electionId: '080426PrimaryElection' },
      { date: '2026-11-03', electionId: '110326GeneralElection' },
    ]);
  });

  it('parses Enhanced Voting statewide data including qualified and aggregate write-ins', async () => {
    const raw = new TextEncoder().encode(SYNTHETIC_DATA);
    const tallies = parseAzData(raw);
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toEqual({
      contestName: 'U.S. Representative in Congress - District No. 1',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Candidate Alpha', partyText: 'DEM', votes: 152400, writeIn: false },
        { name: 'Candidate Beta', partyText: 'REP', votes: 148900, writeIn: false },
        { name: 'Qualified Writein', partyText: null, votes: 45, writeIn: true },
      ],
      writeInTotal: 310,
    });
    const stored = {
      date: '2026-11-03',
      objectKey: 'results/az-sos-results/20261103/2026-11-20/110326GeneralElection-data.json',
      url: azDataUrl('110326GeneralElection'),
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-20T12:00:00.000Z',
    };
    await expect(SOURCE.certifiedStored?.(stored, raw)).resolves.toBe(true);
  });

  it('lists election dates and downloads matching election data', async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === AZ_JURISDICTION_URL) {
        return { kind: 'body', contentType: 'application/json', body: SYNTHETIC_JURISDICTION };
      }
      if (url === azDataUrl('110326GeneralElection')) {
        return { kind: 'body', contentType: 'application/json', body: SYNTHETIC_DATA };
      }
      return undefined;
    });
    const dates = await SOURCE.listDates(ctx);
    expect(dates).toEqual(['2026-08-04', '2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(azDataUrl('110326GeneralElection'));
    await expect(SOURCE.fetchDate(ctx, '2020-11-03', null)).resolves.toBeNull();
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      AZ_JURISDICTION_URL,
      azDataUrl('110326GeneralElection'),
    ]);
  });

  it('rejects malformed or unrecognized exports with ResultsFormatError', async () => {
    await expect(SOURCE.parse(new TextEncoder().encode('not-json'), '2026-11-03')).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(
      SOURCE.parse(new TextEncoder().encode('{"hello":"world"}'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
    expect(() => parseAzJurisdiction(new TextEncoder().encode('bad-json'))).toThrow(
      ResultsFormatError,
    );
  });
});

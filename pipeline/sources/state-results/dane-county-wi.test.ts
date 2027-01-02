import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  DANE_ELECTIONS_LIST_URL,
  SOURCE_IDS,
  daneElectionResultsUrl,
  parseDaneElectionResults,
  parseDaneElectionsList,
  wiDaneCountyResults,
} from './dane-county-wi.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_LIST_JSON = JSON.stringify([
  {
    ElectionId: '2026-04-07-spring',
    ElectionDate: '2026-04-07',
    ElectionName: '2026 Spring Election - Official Canvass',
    FinalizedDate: '2026-04-17',
    IsOfficial: true,
  },
  {
    ElectionId: '2025-04-01-spring',
    ElectionDate: '2025-04-01',
    ElectionName: '2025 Spring Election - Official Canvass',
    FinalizedDate: '2025-04-11',
    IsOfficial: true,
  },
  {
    ElectionId: '2016-11-08-gen',
    ElectionDate: '2016-11-08',
    ElectionName: '2016 General Election',
    FinalizedDate: '2016-11-20',
    IsOfficial: true,
  },
]);

const SYNTHETIC_RESULTS_JSON = (official: boolean) =>
  JSON.stringify({
    ElectionName: official
      ? '2026 Spring Election - Official Canvass'
      : '2026 Spring Election - Unofficial Results',
    IsOfficial: official,
    FinalizedDate: official ? '2026-04-17' : null,
    Races: [
      {
        RaceName: 'Voter Turnout Statistics',
        Candidates: [
          { CandidateName: 'Ballots Cast', Votes: 142500 },
          { CandidateName: 'Registered Voters', Votes: 385000 },
        ],
      },
      {
        RaceName: 'Dane County Board of Supervisors, District 6',
        VoteFor: 1,
        Candidates: [
          { CandidateName: 'Candidate Alpha', Party: 'NP', Votes: 4820 },
          { CandidateName: 'Candidate Beta', Party: 'NP', Votes: 3910 },
          { CandidateName: 'Scattering', Party: '', Votes: 25 },
        ],
      },
      {
        RaceName: 'Madison Metropolitan School District Board Member (2)',
        Candidates: [
          { CandidateName: 'School Cand One', Votes: 41200 },
          { CandidateName: 'School Cand Two', Votes: 38900 },
          { CandidateName: 'School Cand Three', Votes: 22100 },
        ],
      },
      {
        RaceName: 'City of Madison Advisory Referendum Question 1',
        Candidates: [
          { CandidateName: 'Yes', Votes: 60000 },
          { CandidateName: 'No', Votes: 30000 },
        ],
      },
    ],
  });

describe('wi-dane-results', () => {
  it('registers in data/sources.yaml as a county-scoped Wisconsin API source', async () => {
    expect(SOURCE_IDS).toEqual(['wi-dane-results']);
    const entry = (await loadSources()).find((s) => s.id === wiDaneCountyResults.id);
    expect(entry).toMatchObject({ state: 'WI', results_host: true });
    expect(entry?.hosts).toContain('api.danecounty.gov');
    expect(wiDaneCountyResults.countyScoped).toBe(true);
  });

  it('parses Dane County election list and election results JSON with seat counts, turnout, and official gate', () => {
    const enc = new TextEncoder();
    const list = parseDaneElectionsList(enc.encode(SYNTHETIC_LIST_JSON));
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({
      id: '2026-04-07-spring',
      date: '2026-04-07',
      official: true,
      finalizedDate: '2026-04-17',
    });

    const parsed = parseDaneElectionResults(enc.encode(SYNTHETIC_RESULTS_JSON(true)));
    expect(parsed.official).toBe(true);
    expect(parsed.turnout).toEqual({ ballotsCast: 142500, registeredVoters: 385000 });
    expect(parsed.tallies).toHaveLength(2);
    expect(parsed.tallies[0]).toMatchObject({
      contestName: 'Dane County Board of Supervisors, District 6',
      jurisdictionText: 'Dane County',
      magnitude: 1,
      writeInTotal: 25,
    });
    expect(parsed.tallies[1]).toMatchObject({
      contestName: 'Madison Metropolitan School District Board Member (2)',
      jurisdictionText: 'Dane County',
      magnitude: 2,
      writeInTotal: 0,
    });

    const unofficial = parseDaneElectionResults(enc.encode(SYNTHETIC_RESULTS_JSON(false)));
    expect(unofficial.official).toBe(false);
  });

  it('lists 2018+ dates, fetches JSON results, and verifies official certification flag', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url === DANE_ELECTIONS_LIST_URL) {
        return { kind: 'body', contentType: 'application/json', body: SYNTHETIC_LIST_JSON };
      }
      if (url === daneElectionResultsUrl('2026-04-07-spring')) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: SYNTHETIC_RESULTS_JSON(true),
        };
      }
      return undefined;
    });

    await expect(wiDaneCountyResults.listDates(ctx)).resolves.toEqual(['2025-04-01', '2026-04-07']);
    const stored = await wiDaneCountyResults.fetchDate(ctx, '2026-04-07', null);
    expect(stored?.url).toBe(daneElectionResultsUrl('2026-04-07-spring'));
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await wiDaneCountyResults.parse(raw, '2026-04-07')).toHaveLength(2);
    expect(await wiDaneCountyResults.certifiedStored?.(stored, raw)).toBe(true);
    expect(
      await wiDaneCountyResults.certifiedStored?.(
        stored,
        new TextEncoder().encode(SYNTHETIC_RESULTS_JSON(false)),
      ),
    ).toBe(false);
  });

  it('rejects non-JSON or malformed payloads with ResultsFormatError', () => {
    const enc = new TextEncoder();
    expect(() => parseDaneElectionsList(enc.encode('{"unexpected": true}'))).toThrow(
      ResultsFormatError,
    );
    expect(() => parseDaneElectionResults(enc.encode('{"empty": 1}'))).toThrow(ResultsFormatError);
  });

  it('strips trailing Official Canvass and Results suffixes from Dane County race names', () => {
    const payload = JSON.stringify({
      electionName: '2026 Spring Election',
      isOfficial: true,
      ballotsCast: 12000,
      registeredVoters: 30000,
      races: [
        {
          name: 'City of Fitchburg Alderperson, District 2 - Official Canvass',
          voteFor: 1,
          candidates: [
            { name: 'Morgan Birch', votes: 1420 },
            { name: 'Casey Cedar', votes: 980 },
          ],
        },
        {
          name: 'Village of Waunakee Trustee - Official Results',
          voteFor: 3,
          candidates: [{ name: 'Riley Pine', votes: 2100 }],
        },
      ],
    });
    const parsed = parseDaneElectionResults(new TextEncoder().encode(payload));
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'City of Fitchburg Alderperson, District 2',
      'Village of Waunakee Trustee',
    ]);
  });
});

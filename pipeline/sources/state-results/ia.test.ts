import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import type { ClarityElection } from './clarity.ts';
import {
  CLARITY_SOURCE,
  IA_CLARITY_ELECTIONS,
  SOURCE,
  SOURCE_IDS,
  iaClarityElections,
} from './ia.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_IA_DETAIL_XML =
  '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
  '<ElectionResult>\r\n' +
  '<Timestamp>12/16/2024 2:19:41 PM CST</Timestamp>\r\n' +
  '<ElectionName>2024 General Election</ElectionName>\r\n' +
  '<ElectionDate>11/5/2024</ElectionDate>\r\n' +
  '<Region>IA</Region>\r\n' +
  '<ElectionVoterTurnout totalVoters="100" ballotsCast="70" voterTurnout="70.00" />\r\n' +
  '<Contest key="1" text="United States Representative District 1" voteFor="1" isQuestion="false">' +
  '<Choice key="1" text="Fixture Candidate A" party="REP" totalVotes="40">' +
  '<VoteType name="Election Day" votes="40"><County name="Johnson" votes="20" /><County name="Scott" votes="20" /></VoteType>' +
  '</Choice>' +
  '<Choice key="2" text="Fixture Candidate B" party="DEM" totalVotes="30">' +
  '<VoteType name="Election Day" votes="30"><County name="Johnson" votes="15" /><County name="Scott" votes="15" /></VoteType>' +
  '</Choice>' +
  '</Contest>\r\n' +
  '<Contest key="2" text="State Representative District 10" voteFor="1" isQuestion="false">' +
  '<Choice key="3" text="Fixture Candidate C" party="REP" totalVotes="25">' +
  '<VoteType name="Election Day" votes="25"><County name="Polk" votes="25" /></VoteType>' +
  '</Choice>' +
  '</Contest>\r\n' +
  '</ElectionResult>\r\n';

describe('ia-sos-results', () => {
  it('a robots source makes no request', async () => {
    expect(SOURCE_IDS).toEqual(['ia-sos-results', 'ia-clarity-results']);
    expect(SOURCE).toMatchObject({
      id: 'ia-sos-results',
      state: 'IA',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('no layout is known, so every file is refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\n1,2\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

describe('ia-clarity-results', () => {
  it('registers the statewide Clarity source and lists verified dates without network requests', async () => {
    expect(CLARITY_SOURCE).toMatchObject({
      id: 'ia-clarity-results',
      state: 'IA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      severalPerDate: false,
    });
    const { ctx, fetcher } = tableContext({});
    expect(await CLARITY_SOURCE.listDates(ctx)).toEqual(
      expect.arrayContaining(['2024-11-05', '2026-11-03', '2026-12-15']),
    );
    expect(fetcher.calls).toEqual([]);
    const entry = (await loadSources()).find((s) => s.id === 'ia-clarity-results');
    expect(entry).toMatchObject({ state: 'IA', results_host: true });
    expect(entry?.hosts).toContain('results.enr.clarityelections.com');
  });

  it('merges listed YAML elections ahead of built-in IA statewide elections', async () => {
    const [first] = IA_CLARITY_ELECTIONS;
    if (first === undefined) throw new Error('expected at least one IA Clarity election');
    const override: ClarityElection = { ...first, found_on_read: '2026-12-22' };
    const merged = await iaClarityElections(() => Promise.resolve([override]));
    expect(merged[0]).toEqual(override);
    expect(merged).toHaveLength(IA_CLARITY_ELECTIONS.length);
  });

  it('fetches current_ver.txt and detailxml.zip and parses statewide Clarity detail XML', async () => {
    const zip = storedZip([
      { name: 'detail.xml', data: Buffer.from(SYNTHETIC_IA_DETAIL_XML, 'utf8') },
    ]);
    const { ctx, fetcher } = tableContext({
      'https://results.enr.clarityelections.com/IA/122322/current_ver.txt': new Uint8Array(
        Buffer.from('356043\r\n', 'utf8'),
      ),
      'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip':
        new Uint8Array(zip),
    });
    const stored = await CLARITY_SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://results.enr.clarityelections.com/IA/122322/current_ver.txt',
      'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip',
    ]);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      url: 'https://results.enr.clarityelections.com/IA/122322/356043/reports/detailxml.zip',
    });
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = await CLARITY_SOURCE.parse(raw ?? new Uint8Array(), '2024-11-05');
    expect(tallies).toHaveLength(2);
    expect(tallies.find((t) => t.contestName === 'State Representative District 10')).toMatchObject(
      {
        jurisdictionText: 'Polk',
        magnitude: 1,
        electionLabel: '2024 General Election',
      },
    );
    expect(
      tallies.find((t) => t.contestName === 'United States Representative District 1'),
    ).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      candidates: [
        { name: 'Fixture Candidate A', partyText: 'REP', votes: 40, writeIn: false },
        { name: 'Fixture Candidate B', partyText: 'DEM', votes: 30, writeIn: false },
      ],
    });
  });

  it('falls back to json/en/summary.json when detailxml.zip is 404', async () => {
    const summaryJson = JSON.stringify([
      {
        C: 'United States Senator',
        VF: 1,
        CH: ['Fixture Candidate D', 'Fixture Candidate E', 'Write-in'],
        P: ['DEM', 'REP', ''],
        V: [520, 480, 12],
      },
      {
        C: 'State Senator District 5',
        VF: 1,
        CH: ['Fixture Candidate F (Write-In)', 'Fixture Candidate G'],
        P: ['', 'REP'],
        V: [15, 310],
      },
    ]);
    const { ctx, fetcher } = tableContext({
      'https://results.enr.clarityelections.com/IA/127077/current_ver.txt': new Uint8Array(
        Buffer.from('387428\r\n', 'utf8'),
      ),
      'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json':
        new Uint8Array(Buffer.from(summaryJson, 'utf8')),
    });
    const stored = await CLARITY_SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      'https://results.enr.clarityelections.com/IA/127077/current_ver.txt',
      'https://results.enr.clarityelections.com/IA/127077/387428/reports/detailxml.zip',
      'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json',
    ]);
    expect(stored).toMatchObject({
      date: '2026-11-03',
      url: 'https://results.enr.clarityelections.com/IA/127077/387428/json/en/summary.json',
    });
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = await CLARITY_SOURCE.parse(raw ?? new Uint8Array(), '2026-11-03');
    expect(tallies).toHaveLength(2);
    expect(tallies.find((t) => t.contestName === 'United States Senator')).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      writeInTotal: 12,
      candidates: [
        { name: 'Fixture Candidate D', partyText: 'DEM', votes: 520, writeIn: false },
        { name: 'Fixture Candidate E', partyText: 'REP', votes: 480, writeIn: false },
      ],
    });
    expect(tallies.find((t) => t.contestName === 'State Senator District 5')).toMatchObject({
      candidates: [
        { name: 'Fixture Candidate F', partyText: null, votes: 15, writeIn: true },
        { name: 'Fixture Candidate G', partyText: 'REP', votes: 310, writeIn: false },
      ],
    });
  });
});

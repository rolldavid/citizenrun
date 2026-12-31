import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { FL_RESULTS_HEADER, SOURCE, SOURCE_IDS, parseFlText } from './fl.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const HEADER = FL_RESULTS_HEADER.join('\t');

function tsv(rows: readonly (readonly string[])[]): string {
  return [HEADER, ...rows.map((row) => row.join('\t')), ''].join('\r\n');
}

function findContest(
  list: readonly ContestTally[],
  contestName: string,
  partyText: string | null = null,
): ContestTally {
  const found = list.find((t) => t.contestName === contestName && t.partyText === partyText);
  if (found === undefined) {
    throw new Error(`missing contest ${contestName} (${partyText ?? 'none'})`);
  }
  return found;
}

/** A fetcher that records every call and answers none. */
function recordingFetcher(): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    calls.push(req);
    return Promise.reject(new Error('a terms source makes no request'));
  };
  return { calls, fetch: refuse, download: refuse, stream: refuse };
}

describe('fl-dos-results', () => {
  it('stays disabled under terms status while listDates and fetchDate remain stubs', async () => {
    const fetcher = recordingFetcher();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-06T12:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });
    expect(SOURCE).toMatchObject({
      id: 'fl-dos-results',
      state: 'FL',
      status: 'terms',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls).toEqual([]);
  });

  it('parses primary contests by party, sums across counties, and builds district labels', async () => {
    const text = tsv([
      [
        '8/18/2026',
        'REP',
        'Republican',
        'USS',
        'United States Senator',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'Rivera',
        'Alex',
        'M.',
        '1797',
      ],
      [
        '8/18/2026',
        'REP',
        'Republican',
        'USS',
        'United States Senator',
        'BRO',
        'Broward',
        '',
        '',
        '400',
        '400',
        'Rivera',
        'Alex',
        'M.',
        '2203',
      ],
      [
        '8/18/2026',
        'REP',
        'Republican',
        'USS',
        'United States Senator',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'Patel',
        'Jordan',
        '',
        '950',
      ],
      [
        '8/18/2026',
        'DEM',
        'Democratic',
        'USS',
        'United States Senator',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'Chen',
        'Morgan',
        '',
        '3100',
      ],
      [
        '8/18/2026',
        'NOP',
        'Nonpartisan',
        'CTJ',
        'Circuit Judge',
        'ALA',
        'Alachua',
        '8',
        '12',
        '63',
        '63',
        'Brooks',
        'Taylor',
        '',
        '4210',
      ],
      [
        '8/18/2026',
        'NOP',
        'Nonpartisan',
        'CTJ',
        'Circuit Judge',
        'ALA',
        'Alachua',
        '8',
        '12',
        '63',
        '63',
        'Morales',
        'Casey',
        '',
        '3890',
      ],
    ]);

    const tallies = await SOURCE.parse(new TextEncoder().encode(text), '2026-08-18');
    expect(tallies).toHaveLength(3);

    const repSenate = findContest(tallies, 'United States Senator', 'Republican');
    expect(repSenate).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      partyText: 'Republican',
      writeInTotal: 0,
    });
    expect(repSenate.candidates).toEqual([
      { name: 'Alex M. Rivera', partyText: 'Republican', votes: 4000, writeIn: false },
      { name: 'Jordan Patel', partyText: 'Republican', votes: 950, writeIn: false },
    ]);

    const demSenate = findContest(tallies, 'United States Senator', 'Democratic');
    expect(demSenate).toMatchObject({
      jurisdictionText: 'Alachua',
      districtText: null,
      partyText: 'Democratic',
    });
    expect(demSenate.candidates).toEqual([
      { name: 'Morgan Chen', partyText: 'Democratic', votes: 3100, writeIn: false },
    ]);

    const judge = findContest(tallies, 'Circuit Judge', null);
    expect(judge).toMatchObject({
      jurisdictionText: 'Alachua',
      districtText: '8-12',
      partyText: null,
    });
    expect(judge.candidates).toEqual([
      { name: 'Casey Morales', partyText: null, votes: 3890, writeIn: false },
      { name: 'Taylor Brooks', partyText: null, votes: 4210, writeIn: false },
    ]);
  });

  it('merges general election parties into one contest, handles write-ins, and skips ballot measures', () => {
    const text = tsv([
      [
        '11/5/2024',
        'REP',
        'Republican',
        'USR',
        'Representative in Congress',
        'ALA',
        'Alachua',
        '3',
        '',
        '63',
        '63',
        'Rivera',
        'Alex',
        '',
        '5100',
      ],
      [
        '11/5/2024',
        'DEM',
        'Democratic',
        'USR',
        'Representative in Congress',
        'ALA',
        'Alachua',
        '3',
        '',
        '63',
        '63',
        'Patel',
        'Jordan',
        '',
        '4900',
      ],
      [
        '11/5/2024',
        'NPA',
        'No Party Affiliation',
        'USR',
        'Representative in Congress',
        'ALA',
        'Alachua',
        '3',
        '',
        '63',
        '63',
        'Chen',
        'Morgan',
        '',
        '320',
      ],
      [
        '11/5/2024',
        'WRI',
        'Write-In',
        'USR',
        'Representative in Congress',
        'ALA',
        'Alachua',
        '3',
        '',
        '63',
        '63',
        'Write-In',
        '',
        '',
        '45',
      ],
      [
        '11/5/2024',
        'WRI',
        'Write-In',
        'USR',
        'Representative in Congress',
        'MAR',
        'Marion',
        '3',
        '',
        '80',
        '80',
        'Writein',
        '',
        '',
        '15',
      ],
      [
        '11/5/2024',
        'WRI',
        'Write-In',
        'USR',
        'Representative in Congress',
        'MAR',
        'Marion',
        '3',
        '',
        '80',
        '80',
        'Brooks',
        'Taylor',
        '',
        '12',
      ],
      [
        '11/5/2024',
        'NOP',
        'Nonpartisan',
        'AM1',
        'Constitutional Amendment No. 1',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'Yes',
        '',
        '',
        '6000',
      ],
      [
        '11/5/2024',
        'NOP',
        'Nonpartisan',
        'AM1',
        'Constitutional Amendment No. 1',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'No',
        '',
        '',
        '4000',
      ],
      [
        '11/5/2024',
        'NOP',
        'Nonpartisan',
        'SCJ',
        'Justice of the Supreme Court',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'Yes',
        '',
        '',
        '5500',
      ],
      [
        '11/5/2024',
        'NOP',
        'Nonpartisan',
        'SCJ',
        'Justice of the Supreme Court',
        'ALA',
        'Alachua',
        '',
        '',
        '63',
        '63',
        'No',
        '',
        '',
        '4100',
      ],
    ]);

    const tallies = parseFlText(text);
    expect(tallies).toHaveLength(1);
    const house = findContest(tallies, 'Representative in Congress', null);
    expect(house).toMatchObject({
      jurisdictionText: null,
      districtText: '3',
      partyText: null,
      writeInTotal: 60,
    });
    expect(house.candidates).toEqual([
      { name: 'Alex Rivera', partyText: 'Republican', votes: 5100, writeIn: false },
      { name: 'Jordan Patel', partyText: 'Democratic', votes: 4900, writeIn: false },
      { name: 'Morgan Chen', partyText: null, votes: 320, writeIn: false },
      { name: 'Taylor Brooks', partyText: null, votes: 12, writeIn: true },
    ]);
  });

  it('rejects unknown headers, malformed rows, and invalid vote counts', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('a,b\r\n1,2\r\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
    expect(() => parseFlText('')).toThrow(ResultsFormatError);
    expect(() => parseFlText(`${HEADER}\r\nbad\trow\r\n`)).toThrow(ResultsFormatError);
    expect(() =>
      parseFlText(
        tsv([
          [
            '8/18/2026',
            'REP',
            'Republican',
            'USS',
            'United States Senator',
            'ALA',
            'Alachua',
            '',
            '',
            '63',
            '63',
            'Rivera',
            'Alex',
            '',
            'not-a-number',
          ],
        ]),
      ),
    ).toThrow(ResultsFormatError);
  });

  it('its entry records the terms note and no certified label', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'FL', results_host: true });
    expect(entry?.basis).toMatch(/Terms note:.*DOS Terms of Use/u);
    expect(entry?.certified_label ?? null).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LAYOUT } from '../../__fixtures__/state-results/mn/zz-layout.fixtures.ts';
import type { PipelineEnv } from '../../env.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { MN_RESULTS_LAYOUTS, SOURCE, SOURCE_IDS, parseMnText } from './mn.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/mn');
const TEXT = decodeText(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))));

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

function contest(list: readonly ContestTally[], name: string, place: string | null): ContestTally {
  const found = list.find((t) => t.contestName === name && t.jurisdictionText === place);
  if (found === undefined) throw new Error(`no contest ${name} in ${place ?? 'no one place'}`);
  return found;
}

/** A fetcher that counts every call and answers none. */
function countingFetcher(): Fetcher & { calls: () => number } {
  let calls = 0;
  const refuse = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('no request is expected'));
  };
  return { fetch: refuse, download: refuse, stream: refuse, calls: () => calls };
}

describe('mn-sos-results parse', () => {
  it('the fixture export parses to hand-counted tallies', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.map((t) => [t.contestName, t.jurisdictionText])).toEqual([
      ['COUNCIL MEMBER WARD 2', 'Fixtureville'],
      ['FIXTURE STATEWIDE OFFICE', null],
      ['SCHOOL BOARD MEMBER', 'Fixture ISD 1'],
      ['SCHOOL BOARD MEMBER', 'Fixture ISD 2'],
    ]);
    // Summed by hand over the three precincts: 120 + 85 + 40 and 98 + 101 + 22.
    const council = contest(list, 'COUNCIL MEMBER WARD 2', 'Fixtureville');
    expect(council).toMatchObject({ districtText: 'WARD 2', magnitude: 1, partyText: null });
    expect(council.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['Fixture Candidate A', 245, false],
      ['Fixture Candidate B', 221, false],
      ['Fixture Write-In Person', 2, true],
    ]);
    // Two counties, no unit: no one place; each candidate's party as written.
    const statewide = contest(list, 'FIXTURE STATEWIDE OFFICE', null);
    expect(statewide.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Fixture Candidate J', 'FXA', 1110],
      ['Fixture Candidate K', 'FXB', 1010],
    ]);
  });

  it('a multi-seat contest carries its number to elect', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    const board = contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 1');
    expect(board.magnitude).toBe(3);
    expect(board.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Fixture Candidate C', 340],
      ['Fixture Candidate D', 335],
      ['Fixture Candidate E', 220],
      ['Fixture Candidate F', 102],
    ]);
    expect(contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 2').magnitude).toBe(2);
  });

  it('one contest name in two units is two contests', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(
      contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 2').candidates.map((c) => [
        c.name,
        c.votes,
      ]),
    ).toEqual([
      ['Fixture Candidate G', 76],
      ['Fixture Candidate H', 67],
      ['Fixture Candidate I', 63],
    ]);
  });

  it('a write-in total is no candidate', () => {
    const list = parseMnText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.some((t) => t.candidates.some((c) => c.name === 'WRITE-IN'))).toBe(false);
    expect(contest(list, 'COUNCIL MEMBER WARD 2', 'Fixtureville').writeInTotal).toBe(4);
    expect(contest(list, 'SCHOOL BOARD MEMBER', 'Fixture ISD 1').writeInTotal).toBe(7);
  });

  it('an unknown header throws ResultsFormatError', async () => {
    const renamed = TEXT.replace('Fixture Contest', 'Fixture Race');
    expect(() => parseMnText(renamed, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
    // No layout has been read from a saved data file yet, so the source refuses every file.
    expect(MN_RESULTS_LAYOUTS).toEqual([]);
    await expect(
      SOURCE.parse(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a row with more fields than the header throws ResultsFormatError', () => {
    const extra = `${TEXT.trimEnd()},9\n`;
    expect(() => parseMnText(extra, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });

  it('a vote cell that is not a whole number throws ResultsFormatError', () => {
    const broken = TEXT.replace(',N,1,120\n', ',N,1,12O\n');
    expect(() => parseMnText(broken, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });
});

describe('mn-sos-results source', () => {
  it('a robots source makes no request', async () => {
    const fetcher = countingFetcher();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2024-11-20T15:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });
    expect(SOURCE.status).toBe('robots');
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls()).toBe(0);
  });

  it('resolves through the inventory and matches its data/sources.yaml entry', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({ state: 'MN', resolver: 'inventory', parserVersion: 1 });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MN', results_host: true });
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label ?? null);
  });
});

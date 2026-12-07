import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LAYOUT } from '../../__fixtures__/state-results/ne/zz-layout.fixtures.ts';
import type { PipelineEnv } from '../../env.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NE_RESULTS_LAYOUTS, SOURCE, SOURCE_IDS, parseNeText } from './ne.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/ne');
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

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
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

describe('ne-sos-results parse', () => {
  it('the fixture export parses to hand-counted tallies', () => {
    const list = parseNeText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['FIXTURE NATURAL RESOURCES DISTRICT DIRECTOR', null, 'SUBDISTRICT 3'],
      ['FIXTURE PUBLIC POWER DISTRICT DIRECTOR', 'Fixture County', null],
      ['FIXTURE STATEWIDE OFFICE', null, null],
      ['FIXTURE VILLAGE BOARD OF TRUSTEES', 'Fixture County', null],
    ]);
    // Summed by hand over the two counties: 1210 + 402 and 990 + 515.
    const nrd = contest(list, 'FIXTURE NATURAL RESOURCES DISTRICT DIRECTOR');
    expect(nrd.magnitude).toBe(1);
    expect(nrd.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['Fixture Candidate A', 1612, false],
      ['Fixture Candidate B', 1505, false],
      ['Fixture Write-In Person', 6, true],
    ]);
    const statewide = contest(list, 'FIXTURE STATEWIDE OFFICE');
    expect(statewide.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Fixture Candidate J', 'FXA', 4550],
      ['Fixture Candidate K', 'FXB', 4600],
    ]);
  });

  it('a multi-seat contest carries its number to elect', () => {
    const list = parseNeText(TEXT, [FIXTURE_LAYOUT]);
    const power = contest(list, 'FIXTURE PUBLIC POWER DISTRICT DIRECTOR');
    expect(power.magnitude).toBe(2);
    expect(power.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Fixture Candidate C', 820],
      ['Fixture Candidate D', 775],
      ['Fixture Candidate E', 640],
    ]);
  });

  it('a write-in total is no candidate', () => {
    const list = parseNeText(TEXT, [FIXTURE_LAYOUT]);
    expect(list.some((t) => t.candidates.some((c) => c.name === 'Write-in'))).toBe(false);
    expect(contest(list, 'FIXTURE NATURAL RESOURCES DISTRICT DIRECTOR').writeInTotal).toBe(17);
    expect(contest(list, 'FIXTURE PUBLIC POWER DISTRICT DIRECTOR').writeInTotal).toBe(9);
    expect(contest(list, 'FIXTURE VILLAGE BOARD OF TRUSTEES').writeInTotal).toBe(0);
  });

  it('an unknown header throws ResultsFormatError', async () => {
    const renamed = TEXT.replace('Fixture Vote For', 'Fixture Seats');
    expect(() => parseNeText(renamed, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
    // No layout has been read from a saved export yet, so the source refuses every file.
    expect(NE_RESULTS_LAYOUTS).toEqual([]);
    await expect(
      SOURCE.parse(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a row with fewer fields than the header throws ResultsFormatError', () => {
    const short = `${TEXT}Fixture County,FIXTURE STATEWIDE OFFICE\n`;
    expect(() => parseNeText(short, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });

  it('two vote-for counts in one contest throw ResultsFormatError', () => {
    const mixed = TEXT.replace('Fixture Candidate E,,N,2,640', 'Fixture Candidate E,,N,3,640');
    expect(() => parseNeText(mixed, [FIXTURE_LAYOUT])).toThrow(ResultsFormatError);
  });
});

describe('ne-sos-results source', () => {
  it('a terms source makes no request', async () => {
    const fetcher = countingFetcher();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2024-11-20T15:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });
    expect(SOURCE.status).toBe('terms');
    expect(await SOURCE.listDates(ctx)).toBeNull();
    expect(await SOURCE.fetchDate(ctx, '2024-11-05', null)).toBeNull();
    expect(fetcher.calls()).toBe(0);
  });

  it('resolves through the inventory and carries the certified label of its data/sources.yaml entry', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({ state: 'NE', resolver: 'inventory', parserVersion: 1 });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'NE', results_host: true });
    expect(entry?.certified_label).toBe('Official Results');
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label);
  });
});

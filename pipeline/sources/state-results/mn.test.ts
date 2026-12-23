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
    expect(MN_RESULTS_LAYOUTS).toEqual([]);
    await expect(
      SOURCE.parse(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('parses the 16-column headerless semicolon media format across statewide, county, and school races', async () => {
    const media = [
      'MN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200',
      'MN;01;;0102;U.S. Senator;;2001;Jordan Patel;Jr.;;R;10;10;950;43.18;2200',
      'MN;01;;0102;U.S. Senator;;9901;WRITE-IN**;;;WI;10;10;50;2.27;2200',
      'MN;02;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;12;12;1800;60.00;3000',
      'MN;02;;0102;U.S. Senator;;2001;Jordan Patel;Jr.;;R;12;12;1150;38.33;3000',
      'MN;02;;0102;U.S. Senator;;9901;WRITE-IN;;;WI;12;12;30;1.00;3000',
      'MN;02;;0102;U.S. Senator;;9902;Casey Morales;;;WI;12;12;20;0.67;3000',
      'MN;01;;0391;State Representative District 1A;1A;1001;Morgan Chen;;;DFL;8;8;640;55.17;1160',
      'MN;01;;0391;State Representative District 1A;1A;2001;Taylor Brooks;;;R;8;8;520;44.83;1160',
      'MN;01;;0401;County Commissioner District 1;01;1001;Samira Ortiz;;;NP;5;5;410;51.25;800',
      'MN;01;;0401;County Commissioner District 1;01;2001;Devon Kim;;;NP;5;5;390;48.75;800',
      'MN;02;;0401;County Commissioner District 1;01;1001;Riley Nguyen;;;NP;6;6;500;55.56;900',
      'MN;02;;0401;County Commissioner District 1;01;2001;Jamie Park;;;NP;6;6;400;44.44;900',
      'MN;01;0005;6003;School Board Member (ISD #1) (Elect 4);0001;1001;Avery Grant;;;NP;1;1;210;35.00;600',
      'MN;01;0010;6003;School Board Member (ISD #1) (Elect 4);0001;1001;Avery Grant;;;NP;1;1;190;31.67;600',
      'MN;01;0005;6003;School Board Member (ISD #1) (Elect 4);0001;2001;Quinn Foster;;;NP;1;1;200;33.33;600',
      'MN;01;;8100;Constitutional Amendment 1;;1001;YES;;;NP;10;10;1500;60.00;2500',
      'MN;01;;8100;Constitutional Amendment 1;;2001;NO;;;NP;10;10;1000;40.00;2500',
    ].join('\r\n');

    const list = await SOURCE.parse(new TextEncoder().encode(media), '2026-11-03');
    expect(
      list.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.magnitude]),
    ).toEqual([
      ['County Commissioner District 1', '01', '01', null],
      ['County Commissioner District 1', '02', '01', null],
      ['School Board Member (ISD #1) (Elect 4)', '01', '0001', 4],
      ['State Representative District 1A', '01', '1A', null],
      ['U.S. Senator', null, null, null],
    ]);

    const senate = contest(list, 'U.S. Senator', null);
    expect(senate.writeInTotal).toBe(80);
    expect(senate.candidates).toEqual([
      { name: 'Alex Rivera', partyText: 'DFL', votes: 3000, writeIn: false },
      { name: 'Casey Morales', partyText: null, votes: 20, writeIn: true },
      { name: 'Jordan Patel Jr.', partyText: 'R', votes: 2100, writeIn: false },
    ]);

    const c1 = contest(list, 'County Commissioner District 1', '01');
    const c2 = contest(list, 'County Commissioner District 1', '02');
    expect(c1.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Devon Kim', 390],
      ['Samira Ortiz', 410],
    ]);
    expect(c2.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jamie Park', 400],
      ['Riley Nguyen', 500],
    ]);

    const school = contest(list, 'School Board Member (ISD #1) (Elect 4)', '01');
    expect(school.magnitude).toBe(4);
    expect(school.candidates).toEqual([
      { name: 'Avery Grant', partyText: null, votes: 400, writeIn: false },
      { name: 'Quinn Foster', partyText: null, votes: 200, writeIn: false },
    ]);
  });

  it('rejects malformed semicolon media rows', () => {
    const valid = 'MN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200';
    expect(() => parseMnText(`${valid}\nMN;01;;0102;U.S. Senator\n`)).toThrow(ResultsFormatError);
    expect(() =>
      parseMnText(
        `${valid}\nWI;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;1200;54.55;2200\n`,
      ),
    ).toThrow(ResultsFormatError);
    expect(() =>
      parseMnText(
        `${valid}\nMN;01;;0102;U.S. Senator;;1001;Alex Rivera;;;DFL;10;10;abc;54.55;2200\n`,
      ),
    ).toThrow(ResultsFormatError);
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
    expect(SOURCE).toMatchObject({ state: 'MN', resolver: 'inventory', parserVersion: 2 });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MN', results_host: true });
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label ?? null);
  });
});

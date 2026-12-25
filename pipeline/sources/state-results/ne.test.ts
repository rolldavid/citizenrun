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
    expect(NE_RESULTS_LAYOUTS).toHaveLength(1);
    await expect(
      SOURCE.parse(new Uint8Array(readFileSync(join(DIR, 'zz-export.csv'))), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('parses the official MediaNebraska CSV layout with trailing commas and skips ballot questions', async () => {
    const media = [
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting',
      '13224,"For United States Senator - 6  Year Term","REP","SW","",102,,3012,"Alex Rivera ",12/22/2026 2:23:15 PM,1,382401,0.498435874776135,="1322/1322",',
      '13224,"For United States Senator - 6  Year Term","DEM","SW","",102,,3013,"Jordan Patel ",12/22/2026 2:23:15 PM,1,365100,0.475890123456789,="1322/1322",',
      '13224,"For United States Senator - 6  Year Term","","SW","",102,,3014,"Write-in",12/22/2026 2:23:15 PM,1,19700,0.025674001767076,="1322/1322",',
      '14001,"Member of the Legislature - District 2","NON","LD","02",210,,4011,"Morgan Chen",12/22/2026 2:23:15 PM,1,12450,0.520000000000000,="45/45",',
      '14001,"Member of the Legislature - District 2","NON","LD","02",210,,4012,"Taylor Brooks",12/22/2026 2:23:15 PM,1,11492,0.480000000000000,="45/45",',
      '14050,"Board of Regents - District 1","NON","RG","01",250,,4051,"Casey Morales",12/22/2026 2:23:15 PM,2,8200,0.410000000000000,="80/80",',
      '14050,"Board of Regents - District 1","NON","RG","01",250,,4052,"Avery Grant",12/22/2026 2:23:15 PM,2,7800,0.390000000000000,="80/80",',
      '14050,"Board of Regents - District 1","NON","RG","01",250,,4053,"Quinn Foster",12/22/2026 2:23:15 PM,2,4000,0.200000000000000,="80/80",',
      '15001,"Proposed Amendment No. 1","","SW","",900,,5001,"For",12/22/2026 2:23:15 PM,0,410000,0.550000000000000,="1322/1322",',
      '15001,"Proposed Amendment No. 1","","SW","",900,,5002,"Against",12/22/2026 2:23:15 PM,0,335000,0.450000000000000,="1322/1322",',
      '15002,"Retain Judge Samira Ortiz","","SW","",910,,5011,"Retain",12/22/2026 2:23:15 PM,0,390000,0.650000000000000,="1322/1322",',
      '15002,"Retain Judge Samira Ortiz","","SW","",910,,5012,"Do Not Retain",12/22/2026 2:23:15 PM,0,210000,0.350000000000000,="1322/1322",',
      '15003,"Initiative Measure 440","","SW","",920,,5021,"Yes",12/22/2026 2:23:15 PM,0,320000,0.510000000000000,="1322/1322",',
      '15003,"Initiative Measure 440","","SW","",920,,5022,"No",12/22/2026 2:23:15 PM,0,307000,0.490000000000000,="1322/1322",',
    ].join('\r\n');

    const list = await SOURCE.parse(new TextEncoder().encode(media), '2026-11-03');
    expect(list.map((t) => [t.contestName, t.districtText, t.magnitude])).toEqual([
      ['Board of Regents - District 1', '01', 2],
      ['For United States Senator - 6  Year Term', null, 1],
      ['Member of the Legislature - District 2', '02', 1],
    ]);

    const senate = contest(list, 'For United States Senator - 6  Year Term');
    expect(senate.writeInTotal).toBe(19700);
    expect(senate.candidates).toEqual([
      { name: 'Alex Rivera', partyText: 'REP', votes: 382401, writeIn: false },
      { name: 'Jordan Patel', partyText: 'DEM', votes: 365100, writeIn: false },
    ]);

    const regents = contest(list, 'Board of Regents - District 1');
    expect(regents.magnitude).toBe(2);
    expect(regents.candidates).toEqual([
      { name: 'Avery Grant', partyText: 'NON', votes: 7800, writeIn: false },
      { name: 'Casey Morales', partyText: 'NON', votes: 8200, writeIn: false },
      { name: 'Quinn Foster', partyText: 'NON', votes: 4000, writeIn: false },
    ]);
  });

  it('rejects extra non-empty trailing cells in MediaNebraska exports', () => {
    const bad = [
      'RaceID,RaceName,PartyCode,AreaType,AreaNum,OfficeSeqNo,BallotOrder,CandidateID,CandidateName,CurrentDateTime,VoteFor,CandidateVotes,CandidatePercentage,PrecinctsReporting',
      '13224,"For United States Senator","REP","SW","",102,,3012,"Alex Rivera",12/22/2026 2:23:15 PM,1,382401,0.5,="10/10",extra',
    ].join('\n');
    expect(() => parseNeText(bad)).toThrow(ResultsFormatError);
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
  it('stays disabled under terms status while listDates and fetchDate remain stubs', async () => {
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
    expect(SOURCE).toMatchObject({ state: 'NE', resolver: 'inventory', parserVersion: 2 });
    const entry = (await loadSources()).find((source) => source.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'NE', results_host: true });
    expect(entry?.certified_label).toBe('Official Results');
    expect(SOURCE.certifiedLabel).toBe(entry?.certified_label);
  });
});

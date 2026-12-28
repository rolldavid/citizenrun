import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { LA_RESULTS_HEADER, LA_RUNOFF_OVERDUE_ALARM_DAYS, laResults, laWorkbookUrl } from './la.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const TEST_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'info',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/la');
const DATE = '2026-06-27';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function find(list: readonly ContestTally[], name: string, jurisdiction: string): ContestTally {
  const found = list.find((t) => t.contestName === name && t.jurisdictionText === jurisdiction);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

describe('la-results', () => {
  it('reads the saved file', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    // The by-precinct multi-parish sheet repeats its by-parish twin and is not read again.
    expect(list).toHaveLength(134);
    // Hand-checked against the Jackson sheet's Total Votes row; (NOPTY) is no party label.
    expect(find(list, 'Sheriff', 'Jackson')).toEqual({
      contestName: 'Sheriff',
      jurisdictionText: 'Jackson',
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      candidates: [
        { name: 'Brent Barnett', partyText: 'REP', votes: 3156, writeIn: false },
        { name: 'Israel Smith', partyText: null, votes: 1202, writeIn: false },
      ],
      writeInTotal: 0,
    });
  });

  it('a municipal office takes its municipality as the jurisdiction', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    const mayor = find(list, 'Mayor', 'City of Tallulah');
    expect(mayor.districtText).toBe('City of Tallulah');
    expect(mayor.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Gloria Owens Hayden', 708],
      ['Yvonne Lewis', 768],
    ]);
  });

  it('an unknown header fails', async () => {
    // A made-up workbook whose sheets open with other rows than the Secretary of State's.
    const workbook = await writeXlsx([
      {
        name: 'Multi-Parish(Parish)',
        rows: [
          [null, 'Fixture Results'],
          [null, 'Election Results'],
          [null, `Election Date: ${DATE}`],
        ],
      },
      { name: 'Multi-Parish(Precinct)', rows: [[null, 'Fixture Results']] },
    ]);
    await expect(laResults.parse(workbook, DATE)).rejects.toThrow(ResultsFormatError);
  });

  it('a workbook of another date fails', async () => {
    await expect(
      laResults.parse(bytes('election-results-2026-06-27.xlsx'), '2026-05-16'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a workbook in the plain form reads the same way', async () => {
    // Made-up rows in the layout of the saved file, written with shared strings and no prefixes.
    const workbook = await writeXlsx([
      {
        name: 'Multi-Parish(Parish)',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${DATE}`],
          [],
          ['District Judge -- Fixture Judicial District'],
          [null, 'Alex Fixture (DEM)', 'Blair Fixture (REP)'],
          ['Total Votes', 30, 20],
          ['Fixture', 30, 20],
        ],
      },
      {
        name: 'Multi-Parish(Precinct)',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${DATE}`],
        ],
      },
    ]);
    const [judge] = await laResults.parse(workbook, DATE);
    expect(judge).toMatchObject({
      contestName: 'District Judge',
      districtText: 'Fixture Judicial District',
      jurisdictionText: 'Fixture',
    });
    expect(judge?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Alex Fixture', 'DEM', 30],
      ['Blair Fixture', 'REP', 20],
    ]);
  });

  it('malformed file', async () => {
    await expect(
      laResults.parse(bytes('election-results-2026-06-27-truncated.xlsx'), DATE),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('extracts closed-primary party from workbook qualifiers without altering open contests', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    const demSen = list.find(
      (t) => t.contestName === 'U. S. Senator' && t.districtText === 'Democratic Party',
    );
    const repSen = list.find(
      (t) => t.contestName === 'U. S. Senator' && t.districtText === 'Republican Party',
    );
    const repPsc = list.find(
      (t) => t.contestName === 'PSC' && t.districtText === 'District 1 - Republican Party',
    );
    expect(demSen?.partyText).toBe('DEM');
    expect(repSen?.partyText).toBe('REP');
    expect(repPsc?.partyText).toBe('REP');
    expect(find(list, 'Sheriff', 'Jackson').partyText).toBeNull();
  });

  it('strips seat-count notes from municipal qualifiers without adding the parish name and supports local-only parish runoff workbooks', async () => {
    const runoffDate = '2026-12-12';
    const workbook = await writeXlsx([
      {
        name: 'St. Tammany',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${runoffDate}`],
          [],
          ['Aldermen -- Town of Abita Springs (5 to be elected)'],
          [null, 'Alex Winner (REP)', 'Blair Runner (DEM)'],
          ['Total Votes', 420, 310],
          ['Precinct 1', 420, 310],
        ],
      },
    ]);
    const [contest] = await laResults.parse(workbook, runoffDate);
    expect(contest).toMatchObject({
      contestName: 'Aldermen',
      districtText: 'Town of Abita Springs',
      jurisdictionText: 'Town of Abita Springs',
      magnitude: 5,
    });
    expect(laResults.parserVersion).toBe(5);
  });

  it('the workbook URL is the one the results page builds', () => {
    expect(laWorkbookUrl(DATE)).toBe(
      'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20260627/Election+Results+(06-27-2026).xlsx',
    );
    expect(laResults.status).toBe('export');
  });

  it('reads parish-only local runoff workbooks (e.g. December 2026) and extracts vote-for magnitude', async () => {
    const runoffDate = '2026-12-12';
    const workbook = await writeXlsx([
      {
        name: 'Acadia',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${runoffDate}`],
          [],
          ['Aldermen (Vote for 2) -- Town of Iota'],
          [null, 'Alex Guide (REP)', 'Blair Guide (DEM)', 'Casey Guide (NOPTY)'],
          ['Total Votes', 410, 390, 200],
          ['Precinct 1', 410, 390, 200],
        ],
      },
    ]);
    const parsed = await laResults.parse(workbook, runoffDate);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      contestName: 'Aldermen (Vote for 2)',
      jurisdictionText: 'Town of Iota',
      magnitude: 2,
    });
  });

  it('strips "(N to be elected)" from municipal qualifiers (e.g. Abita Springs) and bumps parserVersion to 5', async () => {
    expect(laResults.parserVersion).toBe(5);
    const electionDate = '2026-11-03';
    const workbook = await writeXlsx([
      {
        name: 'St. Tammany',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${electionDate}`],
          [],
          ['Aldermen -- Town of Abita Springs (5 to be elected)'],
          [
            null,
            'Alice One (REP)',
            'Blair Two (REP)',
            'Casey Three (DEM)',
            'Devon Four (NOPTY)',
            'Ellis Five (REP)',
            'Frank Six (DEM)',
          ],
          ['Total Votes', 600, 580, 560, 540, 520, 200],
          ['Precinct 1', 600, 580, 560, 540, 520, 200],
        ],
      },
    ]);
    const parsed = await laResults.parse(workbook, electionDate);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      contestName: 'Aldermen',
      districtText: 'Town of Abita Springs',
      jurisdictionText: 'Town of Abita Springs',
      magnitude: 5,
    });
  });

  it('logs HTTP 403 as refused (not not-published), asks at most once per day, and raises an alarm after 14 days', async () => {
    expect(LA_RUNOFF_OVERDUE_ALARM_DAYS).toBe(14);
    const bucket = createMemoryBucket();
    let downloadCalls = 0;
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => {
        downloadCalls += 1;
        return Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' });
      },
      stream: () => Promise.reject(new Error('not used')),
    };

    const rawOf = (captured: ReturnType<typeof captureLogger>): string =>
      captured.lines.map((l) => l.raw).join('\n');

    // Day 16 after 2026-12-12 runoff: first call hits S3, logs refused + overdue alarm.
    const log1 = captureLogger();
    const ctx1 = createRunContext({
      env: TEST_ENV,
      now: new Date('2026-12-28T10:00:00.000Z'),
      bucket,
      fetcher,
      log: log1.log,
    });
    expect(await laResults.fetchDate(ctx1, '2026-12-12', null)).toBeNull();
    expect(downloadCalls).toBe(1);
    expect(rawOf(log1)).toContain('la_results.workbook_refused');
    expect(rawOf(log1)).toContain('la_results.runoff_overdue_alarm');
    expect(rawOf(log1)).toContain('second_vote_not_read');

    // Second call later the same UTC day: daily cooldown skips the network request.
    const log2 = captureLogger();
    const ctx2 = createRunContext({
      env: TEST_ENV,
      now: new Date('2026-12-28T18:00:00.000Z'),
      bucket,
      fetcher,
      log: log2.log,
    });
    expect(await laResults.fetchDate(ctx2, '2026-12-12', null)).toBeNull();
    expect(downloadCalls).toBe(1);
    expect(rawOf(log2)).toContain('la_results.workbook_refused_cooldown');
    expect(rawOf(log2)).toContain('la_results.runoff_overdue_alarm');

    // Next UTC day: asks once again.
    const log3 = captureLogger();
    const ctx3 = createRunContext({
      env: TEST_ENV,
      now: new Date('2026-12-29T10:00:00.000Z'),
      bucket,
      fetcher,
      log: log3.log,
    });
    expect(await laResults.fetchDate(ctx3, '2026-12-12', null)).toBeNull();
    expect(downloadCalls).toBe(2);

    // A younger refused date (< 14 days old) logs refused without raising the overdue alarm.
    const logYoung = captureLogger();
    const ctxYoung = createRunContext({
      env: TEST_ENV,
      now: new Date('2026-12-20T10:00:00.000Z'),
      bucket,
      fetcher,
      log: logYoung.log,
    });
    expect(await laResults.fetchDate(ctxYoung, '2026-12-12', null)).toBeNull();
    expect(rawOf(logYoung)).toContain('la_results.workbook_refused');
    expect(rawOf(logYoung)).not.toContain('la_results.runoff_overdue_alarm');
  });
});

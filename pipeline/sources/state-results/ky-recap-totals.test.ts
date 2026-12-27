// The totals of Kentucky's precinct recap sheets, over invented numbers in the layouts of the
// sheets of Jefferson and Fayette counties.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SOURCE, parseKyRecapLines } from './ky.ts';
import { ExportSidecarSchema, exportKey, listStoredExports, readDateTallies } from './store.ts';

const DATE = '2026-11-03';
const COLUMNS = ['TOTAL Election Mail Walk-in Walk-in Provision', 'Day Excuse Early al'];

/** One contest of a precinct sheet: the total first, then election day and early votes. */
function contest(title: string, rows: Readonly<Record<string, readonly [number, number]>>) {
  const line = (name: string, [day, early]: readonly [number, number]) =>
    `${name} ${String(day + early)} ${String(day)} 0 0 ${String(early)} 0`;
  const cast = Object.entries(rows)
    .filter(([name]) => !/^(?:Not Assigned|Write-In: )/u.test(name))
    .reduce<readonly [number, number]>(([d, e], [, [day, early]]) => [d + day, e + early], [0, 0]);
  return [
    title,
    'Vote For 1',
    ...COLUMNS,
    ...Object.entries(rows).map(([name, votes]) => line(name, votes)),
    line('Total Votes Cast', cast),
    line('Contest Totals', [cast[0] + 3, cast[1]]),
  ];
}

const page = (precinct: string, ...contests: readonly (readonly string[])[]): string[] => [
  'Precinct Summary Results Report OFFICIAL RESULTS',
  '2026 General Election',
  'November 3, 2026 Jefferson County',
  precinct,
  ...contests.flat(),
  'Precinct Summary - 11/18/2026 4:10 PM 1 of 1',
  'Report generated with Electionware Copyright © 2007-2020',
];

const clerk = (red: number, blue: number) =>
  contest('COUNTY CLERK', { 'REP Robin SAMPLE': [red, 10], 'DEM Dana EXAMPLE': [blue, 20] });
const sheriff = (votes: number) =>
  contest('SHERIFF', {
    'DEM Kim TESTER': [votes, 5],
    'Write-In Totals': [9, 1],
    'Write-In: Lee PRACTICE': [4, 0],
    'Not Assigned': [5, 1],
  });

const read = (pages: readonly (readonly string[])[], county = 'Jefferson') =>
  parseKyRecapLines(pages, { date: DATE, county }).tallies.map((tally) => ({
    contest: tally.contestName,
    votes: Object.fromEntries(tally.candidates.map((c) => [c.name, c.votes])),
    writeIns: tally.writeInTotal,
    ...(tally.totalsDisagree === true ? { leftOut: true } : {}),
  }));

describe('the totals of a Kentucky precinct sheet', () => {
  it('count the first contest of every page, whatever the precinct is called', () => {
    // The loser leads where the clerk's contest is not the first of its page.
    const pages = [
      page('A107', clerk(300, 100), sheriff(200)),
      page('B196 HCK', clerk(250, 120), sheriff(150)),
      page('C101', sheriff(100), clerk(40, 90)),
    ];
    expect(read(pages)).toEqual([
      { contest: 'COUNTY CLERK', votes: { 'Dana EXAMPLE': 370, 'Robin SAMPLE': 620 }, writeIns: 0 },
      { contest: 'SHERIFF', votes: { 'Kim TESTER': 465, 'Lee PRACTICE': 12 }, writeIns: 18 },
    ]);
  });

  it('keep the first line of a heading in a sheet for the whole county', () => {
    const summary = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 General Election',
      'November 3, 2026 Kenton County',
      ...contest('COUNTY CLERK', { 'REP Robin SAMPLE': [30, 10] }),
      'Election Summary - 11/18/2026 4:10 PM 1 of 1',
    ];
    expect(read([summary], 'Kenton')).toEqual([
      { contest: 'COUNTY CLERK', votes: { 'Robin SAMPLE': 40 }, writeIns: 0 },
    ]);
  });

  it('belong to the whole name when a sheet prints its end on the next line', () => {
    const row = (name: string, day: number, early: number) =>
      `${name} 0 0.00% 0 0.00% ${String(early)} 50.00% ${String(day)} 50.00% ${String(day + early)} 50.00%`;
    const council = [
      'GENERAL ELECTION HELD ON',
      'OFFICIAL BALLOT FOR FAYETTE COUNTY',
      '11/3/2026',
      'A101-EXAMPLE 265 ballots cast',
      'URBAN COUNTY COUNCIL AT-LARGE - (Vote for up to Three)',
      'Choice Party Absentee Mail-In Absentee Walk-in Early Voting Election Day Voting Total',
      row('Dana', 100, 20),
      'EXAMPLE',
      row('Robin Lee REP', 80, 30),
      'McSAMPLE',
      row('Kim TESTER', 10, 5),
      row('Cast Votes:', 190, 55),
      'Undervotes: 0 0 1 2 3',
      'SHERIFF - (Vote for One)',
      row('Pat PRACTICE DEM', 40, 2),
      row('Cast Votes:', 40, 2),
    ];
    expect(read([council], 'Fayette')).toEqual([
      { contest: 'SHERIFF', votes: { 'Pat PRACTICE': 42 }, writeIns: 0 },
      {
        contest: 'URBAN COUNTY COUNCIL AT-LARGE',
        votes: { 'Dana EXAMPLE': 120, 'Kim TESTER': 15, 'Robin Lee McSAMPLE': 110 },
        writeIns: 0,
      },
    ]);
  });

  it('mark a contest whose modes, sum or headings do not agree', () => {
    const wrong = (from: string, to: string) => {
      const lines = page('A107', clerk(300, 100), sheriff(200));
      expect(lines).toContain(from);
      return read([lines.map((line) => (line === from ? to : line))]);
    };
    const good = {
      contest: 'SHERIFF',
      votes: { 'Kim TESTER': 205, 'Lee PRACTICE': 4 },
      writeIns: 6,
    };
    // The total is not the sum of the modes.
    const modes = wrong('REP Robin SAMPLE 310 300 0 0 10 0', 'REP Robin SAMPLE 310 200 0 0 10 0');
    expect(modes[0]).toMatchObject({ contest: 'COUNTY CLERK', leftOut: true });
    expect(modes[1]).toEqual(good);
    // A candidate's row was not read.
    const sum = wrong('DEM Dana EXAMPLE 120 100 0 0 20 0', 'DEM Dana EXAMPLE');
    expect(sum[0]).toMatchObject({ contest: 'COUNTY CLERK', leftOut: true });
    expect(sum[1]).toEqual(good);
    // Nothing says that the page is one precinct's: the name stays in the heading of the first contest.
    const withFirst = (precinct: string) =>
      read([
        page(precinct, clerk(300, 100)).slice(1, -2),
        page('A108', sheriff(10), clerk(40, 90)),
      ]);
    const split = withFirst('ELSMERE');
    expect(split).toMatchObject([
      { contest: 'COUNTY CLERK', leftOut: true },
      { contest: 'ELSMERE COUNTY CLERK', leftOut: true },
      { contest: 'SHERIFF' },
    ]);
    expect(split[2]).not.toHaveProperty('leftOut');
    // A code is known as a precinct there too.
    expect(withFirst('A107')[0]).toEqual({
      contest: 'COUNTY CLERK',
      votes: { 'Dana EXAMPLE': 230, 'Robin SAMPLE': 360 },
      writeIns: 0,
    });
  });

  it('are left out of the results with a warning when they do not agree', async () => {
    const lines = page('A107', clerk(300, 100), sheriff(200)).map((line) =>
      line.replace('REP Robin SAMPLE 310 300', 'REP Robin SAMPLE 310 200'),
    );
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const sheet = doc.addPage([612, 792]);
    lines.forEach((text, i) => {
      sheet.drawText(text, { x: 36, y: 760 - 14 * i, size: 9, font });
    });
    const bucket = createMemoryBucket();
    const key = exportKey(SOURCE, DATE, '2026-11-25', 'recap-jefferson.pdf');
    const written = await bucket.putBytes(key, new Uint8Array(await doc.save()), 'application/pdf');
    await bucket.putJson(
      `${key}.json`,
      {
        url: 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Jefferson.pdf',
        fetched_at: '2026-11-25T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    const logger = captureLogger();
    const env: PipelineEnv = {
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'warn',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    };
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-14T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: logger.log,
    });
    // The second reading takes the tallies from the cache.
    for (let reading = 0; reading < 2; reading += 1) {
      const { read: sheets, failed } = await readDateTallies(
        ctx,
        SOURCE,
        DATE,
        await listStoredExports(ctx, SOURCE),
      );
      expect(failed).toEqual([]);
      expect(sheets.flatMap((s) => s.tallies.map((t) => t.contestName))).toEqual(['SHERIFF']);
    }
    const warnings = logger.lines.filter(({ raw }) => raw.includes('totals_disagree'));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]?.raw).toContain('COUNTY CLERK');
    expect(JSON.parse(warnings[0]?.raw ?? '{}')).toMatchObject({
      left_out: 1,
      first: {
        contest: 'COUNTY CLERK',
        row: 'REP Robin SAMPLE',
        column: 'modes',
        printed: 310,
        added: 210,
      },
    });
  });
});

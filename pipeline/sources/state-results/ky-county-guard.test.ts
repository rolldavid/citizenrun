// The county sheets of Kentucky against the state's certification, and pages whose layout splits or
// cuts what they print. Every page, name and number is invented.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SOURCE, parseKyRecapLines } from './ky.ts';
import { ExportSidecarSchema, exportKey, listStoredExports, readDateTallies } from './store.ts';

const DATE = '2026-11-03';
const printed = (votes: number): string => votes.toLocaleString('en-US');

type Text = { readonly x: number; readonly y: number; readonly text: string };
async function pdf(pages: readonly (readonly Text[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const texts of pages) {
    const page = doc.addPage([792, 612]);
    for (const { text, x, y } of texts) page.drawText(text, { x, y, size: 9, font });
  }
  return new Uint8Array(await doc.save());
}

/** One contest of the certification: a row of votes by county under the names of three columns. */
function certified(
  office: string,
  district: string | null,
  rows: Readonly<Record<string, readonly [number, number, number]>>,
): readonly (readonly Text[])[] {
  const columns = [300, 420, 540];
  const cells = (label: string, votes: readonly number[], y: number): Text[] => [
    { x: 150, y, text: label },
    ...votes.map((v, i) => ({ x: columns[i] ?? 0, y, text: printed(v) })),
  ];
  const all = Object.entries(rows);
  const sums = columns.map((_, i) => all.reduce((sum, [, votes]) => sum + (votes[i] ?? 0), 0));
  return [
    [
      { x: 268, y: 301, text: 'Official 2026 General Election Results' },
      { x: 342, y: 251, text: 'For the office of' },
      { x: 320, y: 235, text: office },
    ],
    [
      { x: 36, y: 547, text: 'Commonwealth of Kentucky' },
      { x: 584, y: 547, text: '2026 General Election Results' },
      { x: 330, y: 489, text: office },
      ...(district === null ? [] : [{ x: 330, y: 475, text: district }]),
      ...['Republican Party', 'Democratic Party', 'Write-In'].map((text, i) => ({
        x: columns[i] ?? 0,
        y: 453,
        text,
      })),
      ...['Robin SAMPLE', 'Dana EXAMPLE', 'Lee PRACTICE'].map((text, i) => ({
        x: columns[i] ?? 0,
        y: 430,
        text,
      })),
      ...all.flatMap(([county, votes], i) => cells(county, votes, 400 - 15 * i)),
      ...cells('Total Votes', sums, 400 - 15 * all.length),
    ],
  ];
}

/** One contest of a sheet for a whole county, the total first. */
const contest = (title: string, rows: Readonly<Record<string, number>>): string[] => [
  title,
  'Vote For 1',
  'TOTAL',
  ...Object.entries(rows).map(([name, votes]) => `${name} ${printed(votes)}`),
  `Total Votes Cast ${printed(Object.values(rows).reduce((sum, votes) => sum + votes, 0))}`,
];
const sheet = (county: string, ...contests: readonly (readonly string[])[]): string[] => [
  'Summary Results Report OFFICIAL RESULTS',
  '2026 General Election',
  `November 3, 2026 ${county} County`,
  ...contests.flat(),
];
const senate = (red: number, blue: number) =>
  contest('U.S. SENATOR', { 'REP Robin SAMPLE': red, 'DEM Dana EXAMPLE': blue });
const house = (red: number, blue: number) =>
  contest('U.S. REPRESENTATIVE - 3rd CD District 3', {
    'REP Robin SAMPLE': red,
    'DEM Dana EXAMPLE': blue,
  });
const clerk = contest('COUNTY CLERK', { 'REP Kim TESTER': 700, 'DEM Pat DRILL': 600 });

const ENV: PipelineEnv = {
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
};

/** Stores the files by the day of their download and reads the date twice, the second time from the cache. */
async function resultsOf(
  files: readonly {
    readonly file: string;
    readonly day: string;
    readonly pages: readonly (readonly Text[])[];
  }[],
) {
  const bucket = createMemoryBucket();
  for (const { file, day, pages } of files) {
    const key = exportKey(SOURCE, DATE, day, file);
    const written = await bucket.putBytes(key, await pdf(pages), 'application/pdf');
    const county = /^recap-(.+)$/u.exec(file)?.[1]?.replace(/^./u, (c) => c.toUpperCase());
    await bucket.putJson(
      `${key}.json`,
      {
        url: `https://elect.ky.gov/results/2020-2029/${county === undefined ? `Documents/${file}` : `GeneralRecaps/${county}`}`,
        fetched_at: `${day}T12:00:00.000Z`,
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
  }
  const logger = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date('2026-12-14T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log: logger.log,
  });
  let used: string[] = [];
  for (let reading = 0; reading < 2; reading += 1) {
    const { read, failed } = await readDateTallies(
      ctx,
      SOURCE,
      DATE,
      await listStoredExports(ctx, SOURCE),
    );
    expect(failed).toEqual([]);
    used = (SOURCE.aggregateDateExports?.(read, { log: ctx.log }) ?? []).flatMap((item) =>
      item.tallies
        .filter((tally) => tally.contestName === 'COUNTY CLERK')
        .map((tally) => tally.jurisdictionText ?? '?'),
    );
  }
  const logged = (event: string) =>
    logger.lines.filter(({ raw }) => raw.includes(event)).map(({ raw }) => raw);
  return {
    used: used.sort(),
    disagrees: logged('results_export.county_disagrees'),
    unchecked: logged('results_export.county_unchecked'),
  };
}

const lines = (texts: readonly string[]) => [
  texts.map((text, i) => ({ x: 36, y: 580 - 14 * i, text })),
];
const recap = (county: string, ...contests: readonly (readonly string[])[]) => ({
  file: `recap-${county.toLowerCase()}.pdf`,
  day: '2026-11-25',
  pages: lines(sheet(county, ...contests)),
});
const CERTIFICATION = {
  file: '2026-general-certification.pdf',
  day: '2026-11-20',
  pages: [
    ...certified('United States Senator', null, {
      Kenton: [1200, 900, 12],
      McCracken: [800, 700, 0],
      Bath: [50, 60, 1],
    }),
    ...certified('United States Representative', '3rd Congressional District', {
      Kenton: [1100, 950, 3],
      Bath: [51, 61, 0],
    }),
  ],
};

describe("a Kentucky county's sheet beside the state's certification", () => {
  it('is used when its statewide and congressional votes are the certified ones', async () => {
    const { used, disagrees, unchecked } = await resultsOf([
      CERTIFICATION,
      recap('Kenton', senate(1200, 900), house(1100, 950), clerk),
      recap('Mccracken', senate(800, 700), clerk),
      // The write-in candidate stands among the others, without a mark.
      recap(
        'Bath',
        contest('UNITED STATES SENATOR', {
          'REP Robin SAMPLE': 50,
          'DEM Dana EXAMPLE': 60,
          'Lee PRACTICE': 1,
        }),
        clerk,
      ),
    ]);
    expect(used).toEqual(['Bath', 'Kenton', 'Mccracken']);
    expect(disagrees).toEqual([]);
    expect(unchecked).toEqual([]);
  });

  it('is left out with all its races when one of them has other votes', async () => {
    const { used, disagrees } = await resultsOf([
      CERTIFICATION,
      recap('Kenton', senate(1200, 900), house(1100, 940), clerk),
      recap('Mccracken', senate(800, 700), clerk),
    ]);
    expect(used).toEqual(['Mccracken']);
    expect(disagrees).toHaveLength(2);
    expect(disagrees[1]).toContain('Kenton');
    expect(disagrees[1]).toContain('U.S. REPRESENTATIVE - 3rd CD District 3');
  });

  it('is used as before, and counted, when nothing certified is stored or nothing can be compared', async () => {
    const wrong = recap('Kenton', senate(1, 2), clerk);
    const without = await resultsOf([wrong]);
    expect(without.used).toEqual(['Kenton']);
    expect(without.disagrees).toEqual([]);
    expect(without.unchecked[0]).toMatch(/"certification":false.*"sheets":1/u);
    const nothing = await resultsOf([CERTIFICATION, recap('Kenton', clerk)]);
    expect(nothing.used).toEqual(['Kenton']);
    expect(nothing.unchecked[0]).toMatch(/"certification":true.*"sheets":1/u);
  });
});

/** One contest of a precinct sheet: the total, then election day and early votes. */
function precinctContest(title: string, rows: Readonly<Record<string, number>>, sum?: number) {
  const row = (name: string, votes: number) =>
    `${name} ${String(votes)} ${String(votes - 1)} 0 0 1 0`;
  const cast = sum ?? Object.values(rows).reduce((total, votes) => total + votes, 0);
  return [
    ...title.split('\n'),
    'Vote For 1',
    'TOTAL Election Mail Walk-in Walk-in Provision',
    'Day Excuse Early al',
    ...Object.entries(rows).map(([name, votes]) => row(name, votes)),
    ...(sum === 0 ? [] : [row('Total Votes Cast', cast)]),
  ];
}
const page = (heading: readonly string[], ...contests: readonly (readonly string[])[]) => [
  'Precinct Summary Results Report OFFICIAL RESULTS',
  '2026 General Election',
  ...heading,
  ...contests.flat(),
  'Precinct Summary - 11/18/2026 4:10 PM 1 of 1',
];
const read = (pages: readonly (readonly string[])[]) =>
  parseKyRecapLines(pages, { date: DATE, county: 'Kenton' }).tallies.map((tally) => ({
    contest: tally.contestName,
    votes: Object.fromEntries(
      tally.candidates.map((c) => [c.writeIn ? `${c.name} (write-in)` : c.name, c.votes]),
    ),
    ...(tally.totalsDisagree === true ? { leftOut: true } : {}),
  }));
const DAY = 'November 3, 2026 Kenton County';
const CLERK = 'COUNTY CLERK';

describe('the pages of a Kentucky precinct sheet', () => {
  it('keep a race whose title stands directly under the day', () => {
    const sheriff = (votes: number) => precinctContest('SHERIFF', { 'REP Lee DRILL': votes });
    expect(
      read([
        page([DAY, 'LATONIA #2'], sheriff(30), precinctContest(CLERK, { 'REP Kim TESTER': 40 })),
        page(
          [DAY],
          precinctContest('MEMBER BOARD OF EDUCATION\nDISTRICT 3', { 'Pat EXAMPLE': 20 }),
        ),
        page([DAY], precinctContest(CLERK, { 'REP Kim TESTER': 50 }), sheriff(9)),
      ]),
    ).toEqual([
      { contest: CLERK, votes: { 'Kim TESTER': 90 } },
      { contest: 'MEMBER BOARD OF EDUCATION DISTRICT 3', votes: { 'Pat EXAMPLE': 20 } },
      { contest: 'SHERIFF', votes: { 'Lee DRILL': 39 } },
    ]);
  });

  it('keep the rows of a race that go on under the day of the next page', () => {
    const [first = '', ...rest] = precinctContest(CLERK, { 'DEM Pat DRILL': 7 }, 47).slice(4);
    expect(
      read([
        page([DAY, 'A101'], precinctContest(CLERK, { 'REP Kim TESTER': 40 }, 0)),
        page([DAY], [first, ...rest]),
      ]),
    ).toEqual([{ contest: CLERK, votes: { 'Kim TESTER': 40, 'Pat DRILL': 7 } }]);
  });

  it('keep a race that prints its heading again after a page break, with one sum for both parts', () => {
    const parts = (sum: number) =>
      read([
        page([DAY, 'A101'], precinctContest(CLERK, { 'REP Kim TESTER': 40 }, 0)),
        page([DAY, 'A101'], precinctContest(CLERK, { 'DEM Pat DRILL': 7 }, sum)),
        page([DAY, 'A102'], precinctContest(CLERK, { 'REP Kim TESTER': 5, 'DEM Pat DRILL': 6 })),
      ]);
    const votes = { 'Kim TESTER': 45, 'Pat DRILL': 13 };
    expect(parts(47)).toEqual([{ contest: CLERK, votes }]);
    expect(parts(48)).toEqual([{ contest: CLERK, votes, leftOut: true }]);
  });

  it.each([
    'November 3, 2026',
    'November 3, 2026 Kenton',
    'Nov. 3, 2026 Kenton',
    'Tuesday, November 3, 2026 Kenton County',
  ])('count a precinct with a name under the day written as %s', (day) => {
    expect(
      read([
        page([day, 'LATONIA #2'], precinctContest(CLERK, { 'REP Kim TESTER': 40 })),
        page([day, 'COURT STREET'], precinctContest(CLERK, { 'REP Kim TESTER': 5 })),
      ]),
    ).toEqual([{ contest: CLERK, votes: { 'Kim TESTER': 45 } }]);
  });

  it('mark a race that a name in front of its title splits', () => {
    // The day is written in a way the reader does not know.
    const split = read([
      page(['3 Nov 26', 'LATONIA #2'], precinctContest(CLERK, { 'REP Kim TESTER': 40 })),
      page(['3 Nov 26', 'ELSMERE'], precinctContest(CLERK, { 'REP Kim TESTER': 5 })),
      page([DAY, 'A101'], precinctContest('CITY OF A MAYOR', { 'Pat DRILL': 5 })),
      page([DAY, 'A101'], precinctContest('CITY OF B MAYOR', { 'Lee EXAMPLE': 5 })),
    ]);
    const clerks = split.filter((tally) => tally.contest.includes(CLERK));
    expect(clerks).toHaveLength(2);
    expect(clerks.every((tally) => tally.leftOut)).toBe(true);
    expect(split.filter((tally) => tally.leftOut !== true)).toHaveLength(2);
  });
});

describe('the name of a write-in candidate', () => {
  const row = (name: string, votes: number) =>
    `${name} 0 0.00% 0 0.00% 0 0.00% ${String(votes)} 50.00% ${String(votes)} 50.00%`;
  const council = (...rows: readonly string[]) => [
    'GENERAL ELECTION HELD ON',
    'OFFICIAL BALLOT FOR FAYETTE COUNTY',
    '11/3/2026',
    'A101-EXAMPLE 265 ballots cast',
    'CITY COMMISSIONER - (Vote for up to Three)',
    'Choice Party Absentee Mail-In Absentee Walk-in Early Voting Election Day Voting Total',
    row('Kim TESTER', 90),
    ...rows,
    'SHERIFF - (Vote for One)',
    row('Pat DRILL DEM', 40),
    row('Cast Votes:', 40),
  ];

  it.each([
    ['before it', [row('Write-In: Dana', 30), 'EXAMPLE'], 'Dana EXAMPLE'],
    ['on its first line', [row('Robin F. (W)', 30), 'Sample'], 'Robin F. Sample'],
    ['on its second line', [row('Robin F.', 30), 'Sample (W)'], 'Robin F. Sample'],
  ])('is whole when it goes on in the next line and the mark stands %s', (_, rows, name) => {
    for (const end of [[row('Cast Votes:', 120)], []]) {
      expect(read([council(...rows, ...end)])).toEqual([
        {
          contest: 'CITY COMMISSIONER',
          votes: { 'Kim TESTER': 90, [`${name} (write-in)`]: 30 },
        },
        { contest: 'SHERIFF', votes: { 'Pat DRILL': 40 } },
      ]);
    }
  });
});

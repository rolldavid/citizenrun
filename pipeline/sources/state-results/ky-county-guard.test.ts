// The county sheets of Kentucky against the state's certification, and pages whose layout splits or
// cuts what they print. Every page, name and number is invented.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KY_LEAVES_OUT_DISAGREEING_SHEETS,
  SOURCE,
  aggregateKyDateExports,
  parseKyRecapLines,
} from './ky.ts';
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
  rows: Readonly<Record<string, readonly number[]>>,
  names: readonly string[] = ['Robin SAMPLE', 'Dana EXAMPLE', 'Lee PRACTICE'],
): readonly (readonly Text[])[] {
  const columns = [300, 420, 540].slice(0, names.length);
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
      ...columns.map((x, i) => ({
        x,
        y: 453,
        text: ['Republican Party', 'Democratic Party', 'Write-In'][i] ?? '',
      })),
      ...columns.map((x, i) => ({ x, y: 430, text: names[i] ?? '' })),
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
  leavesOut?: boolean,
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
    logger.lines.length = 0;
    const results =
      leavesOut === undefined
        ? (SOURCE.aggregateDateExports?.(read, { log: ctx.log }) ?? [])
        : aggregateKyDateExports(read, { log: ctx.log, leavesOut });
    used = results.flatMap((item) =>
      item.tallies
        .filter((tally) => tally.contestName === 'COUNTY CLERK')
        .map((tally) => tally.jurisdictionText ?? '?'),
    );
  }
  const logged = (event: string) =>
    logger.lines
      .filter(({ raw }) => raw.includes(`"${event}"`))
      .map(({ raw }) => JSON.parse(raw) as Readonly<Record<string, unknown>>);
  return {
    used: used.sort(),
    disagrees: logged('results_export.county_disagrees'),
    unchecked: logged('results_export.county_unchecked'),
    compared: logged('results_export.county_compared'),
    split: logged('results_export.certification_split'),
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

  it('is left out when it has other votes, and only reported where a caller asks for that', async () => {
    expect(KY_LEAVES_OUT_DISAGREEING_SHEETS).toBe(true);
    const files = [
      CERTIFICATION,
      recap('Kenton', senate(1200, 900), house(1100, 500), clerk),
      recap('Mccracken', senate(800, 690), clerk),
    ];
    for (const leavesOut of [undefined, false, true]) {
      const { used, disagrees, compared } = await resultsOf(files, leavesOut);
      expect(used).toEqual(leavesOut === false ? ['Kenton', 'Mccracken'] : ['Mccracken']);
      expect(disagrees).toMatchObject([
        {
          county: 'Kenton',
          contest: 'U.S. REPRESENTATIVE - 3rd CD District 3',
          certified: 2050,
          sheet: 1600,
          difference: 450,
        },
        {
          county: 'Mccracken',
          contest: 'U.S. SENATOR',
          certified: 1500,
          sheet: 1490,
          difference: 10,
        },
      ]);
      expect(compared).toMatchObject([
        {
          county: 'Kenton',
          compared: 2,
          not_compared: 1,
          over_tolerance: true,
          left_out: leavesOut !== false,
        },
        {
          county: 'Mccracken',
          compared: 1,
          not_compared: 1,
          over_tolerance: false,
          left_out: false,
        },
      ]);
    }
  });

  it.each([
    ['one race is off by 5%', senate(1095, 900), house(1100, 950), false],
    ['two races are off by more than 1% and 25 votes', senate(1170, 900), house(1100, 920), true],
    ['the second race is off by 25 votes', senate(1170, 900), house(1100, 925), false],
    ['the second race is off by less than 1%', senate(1170, 900), house(1100, 950), false],
    ['one race is off by 10%', senate(990, 900), house(1100, 950), false],
    ['one race is off by more than 10%', senate(989, 900), house(1100, 950), true],
    ['votes of one candidate stand with the other', senate(900, 1200), house(1100, 950), true],
    ['a district is printed with 0', senate(1200, 900), house(0, 0), false],
    ['a candidate who withdrew is printed with 0', senate(1200, 0), house(1100, 950), false],
  ])('over the tolerance or not: %s', async (_, first, second, leftOut) => {
    const { used, compared } = await resultsOf(
      [CERTIFICATION, recap('Kenton', first, second, clerk)],
      true,
    );
    expect(used).toEqual(leftOut ? [] : ['Kenton']);
    expect(compared).toMatchObject([{ over_tolerance: leftOut, left_out: leftOut }]);
  });

  it('does not count a few votes in a small county as far off', async () => {
    const { used, disagrees } = await resultsOf(
      [CERTIFICATION, recap('Bath', senate(50, 45), house(51, 70), clerk)],
      true,
    );
    expect(used).toEqual(['Bath']);
    expect(disagrees).toHaveLength(2);
  });

  it('is compared candidate by candidate with a table that stands on two pages by its columns', async () => {
    const [cover = [], first = []] = certified(
      'United States Senator',
      null,
      { Kenton: [1200, 900], Bath: [50, 60] },
      ['Robin SAMPLE', 'Dana EXAMPLE'],
    );
    const rest = { Kenton: [300, 200], Bath: [5, 6] };
    const names = ['Kim TESTER', 'Pat DRILL'];
    const next = certified('United States Senator', null, rest, names)[1] ?? [];
    const isTitle = ({ text }: Text) => text === 'United States Senator';
    const isTotal = ({ y }: Text) => y === 370;
    const wide = recap(
      'Kenton',
      contest('U.S. SENATOR', {
        'REP Robin SAMPLE': 1200,
        'DEM Dana EXAMPLE': 900,
        'IND Kim TESTER': 300,
        'LIB Pat DRILL': 200,
      }),
      clerk,
    );
    for (const pages of [
      [cover, first, next],
      // The sums stand under the last columns only, and the title over the first.
      [cover, first.filter((text) => !isTotal(text)), next.filter((text) => !isTitle(text))],
    ]) {
      const { used, disagrees, compared, split } = await resultsOf(
        [{ ...CERTIFICATION, pages }, wide, recap('Bath', senate(50, 60), clerk)],
        true,
      );
      expect(used).toEqual(['Bath', 'Kenton']);
      expect(disagrees).toEqual([]);
      expect(compared).toMatchObject([{ compared: 1 }, { compared: 1 }]);
      expect(split).toMatchObject([{ tables: 1 }]);
    }
    // The candidates of both pages are compared.
    const fewer = recap('Kenton', contest('U.S. SENATOR', { 'IND Kim TESTER': 30 }), clerk);
    const { used } = await resultsOf(
      [{ ...CERTIFICATION, pages: [cover, first, next] }, fewer],
      true,
    );
    expect(used).toEqual([]);
  });

  it('is used as before, and counted, when nothing certified is stored or nothing can be compared', async () => {
    const without = await resultsOf([recap('Kenton', senate(1, 2), clerk)], true);
    expect(without.used).toEqual(['Kenton']);
    expect(without.disagrees).toEqual([]);
    expect(without.unchecked).toMatchObject([{ certification: false, sheets: 1 }]);
    const nothing = await resultsOf([CERTIFICATION, recap('Kenton', clerk)], true);
    expect(nothing.used).toEqual(['Kenton']);
    expect(nothing.unchecked).toMatchObject([{ certification: true, sheets: 1 }]);
    expect(nothing.compared).toMatchObject([{ compared: 0, not_compared: 1 }]);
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

  it('mark a race when a name stands in front of its title on every page', () => {
    const split = read([
      page([DAY], precinctContest('SHERIFF', { 'REP Lee DRILL': 1 })),
      ...['LATONIA #2', 'ELSMERE'].map((name) =>
        page(['3 Nov 26', name], precinctContest(CLERK, { 'REP Kim TESTER': 40 })),
      ),
    ]).filter((tally) => tally.contest !== 'SHERIFF');
    expect(split).toHaveLength(2);
    expect(split.every((tally) => tally.leftOut)).toBe(true);
  });

  it('mark a race that a name in front of its title splits', () => {
    // The day is written in a way the reader does not know.
    const split = read([
      page(['3 Nov 26', 'LATONIA #2'], precinctContest(CLERK, { 'REP Kim TESTER': 40 })),
      page([DAY, 'A101'], precinctContest(CLERK, { 'REP Kim TESTER': 5 })),
      // One name in two races of one city.
      page([DAY, 'A101'], precinctContest('MAYOR CITY OF ELSMERE', { 'Pat DRILL': 5 })),
      page([DAY, 'A101'], precinctContest('CITY COUNCIL CITY OF ELSMERE', { 'Pat DRILL': 6 })),
    ]);
    const clerks = split.filter((tally) => tally.contest.includes(CLERK));
    expect(clerks).toHaveLength(2);
    expect(clerks.every((tally) => tally.leftOut)).toBe(true);
    expect(split.filter((tally) => tally.leftOut !== true)).toHaveLength(2);
  });
});

describe('the layouts of single counties', () => {
  /** A page without the words "Precinct Summary": the day, the precinct, then the races. */
  const plain = (...lines: readonly string[]) => [
    'OFFICIAL RESULTS',
    '2026 General Election',
    ...lines,
  ];
  const race = (title: string, rows: Readonly<Record<string, number>>, sum?: number) =>
    precinctContest(title, rows, sum);
  const CORONER = 'CORONER';
  const COUNCIL = 'CITY COUNCIL City of Elsmere\nCity of Elsmere';

  it.each([
    ['the day alone', DAY],
    ['the county before the day', 'KENTON November 3, 2026 Kenton County, Kentucky'],
  ])('count a precinct with a code and a name under %s', (_, day) => {
    const precinct = (name: string, coroner: number, council: number) =>
      plain(
        day,
        name,
        ...race(CORONER, { 'REP Kim TESTER': coroner }),
        ...race('SHERIFF', { 'DEM Pat DRILL': 9 }),
        // The next page of the precinct starts with the other race.
        day,
        name,
        ...race(COUNCIL, { 'Lee EXAMPLE': council }),
      );
    expect(
      read([
        precinct('A101 Upper Ward', 40, 7),
        precinct('A102 Court Street/Trimble Branch', 5, 8),
        precinct('D104 West Elsmere_Mayde', 6, 9),
      ]),
    ).toEqual([
      { contest: 'CITY COUNCIL City of Elsmere City of Elsmere', votes: { 'Lee EXAMPLE': 24 } },
      { contest: CORONER, votes: { 'Kim TESTER': 51 } },
      { contest: 'SHERIFF', votes: { 'Pat DRILL': 27 } },
    ]);
  });

  it('count a race whose title stands in one line with the precinct', () => {
    expect(
      read([
        plain(DAY, ...race('A101 Upper Ward CORONER', { 'REP Kim TESTER': 40 })),
        plain(DAY, ...race('A102 Lower Ward CORONER', { 'REP Kim TESTER': 5 })),
      ]),
    ).toEqual([{ contest: CORONER, votes: { 'Kim TESTER': 45 } }]);
  });

  it.each([
    ['A101 Upper Ward UNEXPIRED TERM COUNTY CLERK'],
    ['A101 Upper Ward SPECIAL COUNTY CLERK'],
    ['A101 Upper Ward Special COUNTY CLERK'],
    ['A101 SPECIAL\nCOUNTY CLERK'],
    ['A101 Upper Ward Unexpired COUNTY CLERK'],
    ['A101 Upper Ward UNEXPIRED TERM\nCOUNTY CLERK'],
  ])('never add the votes of "%s" to the race for the full term', (title) => {
    const pages = [
      plain(DAY, ...race(title, { 'REP Pat DRILL': 40 })),
      plain(DAY, 'A102 Lower Ward', ...race(CLERK, { 'REP Kim TESTER': 5 })),
    ];
    for (const sheet of [pages, [...pages].reverse()]) {
      expect(read(sheet).filter((tally) => tally.leftOut !== true)).toEqual([
        { contest: CLERK, votes: { 'Kim TESTER': 5 } },
      ]);
    }
  });

  it('never add up two races of which only the last words are known', () => {
    const town = (name: string, votes: number) =>
      race(`A101 Upper Ward ${name} CITY COUNCIL`, { [`${name} Tester`]: votes });
    const tallies = read([plain(DAY, ...town('PAINT', 40)), plain(DAY, ...town('WITT', 5))]);
    expect(tallies).toHaveLength(2);
    expect(tallies.every((tally) => tally.leftOut)).toBe(true);
    // With the whole title on another page the place in capitals belongs to it.
    const known = read([
      plain(DAY, 'A102 Lower Ward', ...race('PAINT CITY COUNCIL', { 'PAINT Tester': 3 })),
      plain(DAY, ...town('PAINT', 40)),
    ]);
    expect(known).toEqual([{ contest: 'PAINT CITY COUNCIL', votes: { 'PAINT Tester': 43 } }]);
  });

  it('never add the race of a town in small letters to a race with the same last words', () => {
    const board = 'Board of Education';
    const town = race(`Paint Independent\n${board}`, { 'Pat DRILL': 40 });
    // The race of the county is known by its own title when the page of the town comes.
    const tallies = read([
      plain(
        DAY,
        'A102 Lower Ward',
        ...race('SHERIFF', { 'Lee EXAMPLE': 8 }),
        ...race(board, { 'Kim TESTER': 5 }),
      ),
      plain(DAY, 'A101 Court Street', ...town),
    ]);
    expect(tallies.filter((tally) => tally.leftOut !== true)).toEqual([
      { contest: 'SHERIFF', votes: { 'Lee EXAMPLE': 8 } },
    ]);
    expect(tallies.find((tally) => tally.contest === board)?.votes).toEqual({ 'Kim TESTER': 5 });
  });

  it('leave out a race whose title stands over the rows without its number of seats', () => {
    const [title = '', , ...rows] = race('COUNTY CLERK', { 'REP Lee EXAMPLE': 7 });
    const [first = '', seats = '', ...others] = race(CORONER, { 'REP Kim TESTER': 5 }, 0);
    const unexpired = [first, seats, 'UNEXPIRED TERM', ...others];
    expect(
      read([plain(DAY, ...race(CORONER, { 'REP Kim TESTER': 5 }, 0), title, ...rows)]),
    ).toEqual([expect.objectContaining({ contest: CORONER, leftOut: true })]);
    expect(read([plain(DAY, ...unexpired)])).toMatchObject([{ contest: CORONER, leftOut: true }]);
  });

  it('count a precinct with its name in capitals, but not over a title that can need the name', () => {
    const pages = (title: string) => [
      plain(DAY, 'A101 UPPER WARD', ...race(title, { 'REP Kim TESTER': 40 })),
      plain(DAY, 'A102 Lower Ward', ...race(title, { 'REP Kim TESTER': 5 })),
    ];
    expect(read(pages(CLERK))).toEqual([{ contest: CLERK, votes: { 'Kim TESTER': 45 } }]);
    const council = read(pages('CITY COUNCIL'));
    expect(council.every((tally) => tally.leftOut)).toBe(true);
  });

  it('leave out a race with a line that is a heading of the columns or a candidate', () => {
    const lines = [CORONER, 'Vote For 1', 'TOTAL Election', 'Early Day 2 3', 'Kim TESTER 5 4'];
    expect(read([plain(DAY, 'A101 Upper Ward', ...lines)])).toMatchObject([
      { contest: CORONER, leftOut: true },
    ]);
  });

  it('count a candidate whose name is only words of the columns', () => {
    const rows = (...votes: readonly string[]) =>
      plain(
        DAY,
        'A101 Upper Ward',
        CORONER,
        'Vote For 1',
        'TOTAL Election Mail Walk-in Walk-in Provision',
        'Day Excuse Early al',
        ...votes,
      );
    expect(
      read([
        rows('Ed DAY 5 3 0 0 2 0', 'Al EARLY 2 1 0 0 1 0', 'Total Votes Cast 7 4 0 0 3 0'),
        rows('Al EARLY 3 3 0 0 0 0', 'Ed DAY 1 1 0 0 0 0', 'Total Votes Cast 4 4 0 0 0 0'),
      ]),
    ).toEqual([{ contest: CORONER, votes: { 'Al EARLY': 5, 'Ed DAY': 6 } }]);
  });

  it('leave out the whole race when a part of it stands under no title or under an unknown one', () => {
    const whole = plain(DAY, 'A101 Upper Ward', ...race(CORONER, { 'REP Kim TESTER': 40 }));
    const others = race('SHERIFF', { 'DEM Pat DRILL': 9 });
    const untitled = read([
      whole,
      plain(DAY, 'A102 Lower Ward', 'REP Kim TESTER 5 4 0 0 1 0', ...others),
    ]);
    expect(untitled).toEqual([
      { contest: CORONER, votes: { 'Kim TESTER': 40 }, leftOut: true },
      { contest: 'SHERIFF', votes: { 'Pat DRILL': 9 } },
    ]);
    const unknown = read([
      whole,
      plain(DAY, ...race('A102 Lower Ward Leichenbeschauer', { 'REP Kim TESTER': 5 }), ...others),
    ]);
    expect(unknown.filter((tally) => tally.leftOut).map((tally) => tally.contest)).toEqual([
      'A102 Lower Ward Leichenbeschauer',
      CORONER,
    ]);
  });

  it('take no row of a question on the ballot for a race', () => {
    const row = (name: string) => `${name} 10 83.33% 12 85.71% 93 67.88% 396 73.61% 511 72.90%`;
    const sheet = (...before: readonly string[]) =>
      read([
        [
          'GENERAL ELECTION HELD ON',
          'OFFICIAL BALLOT FOR FAYETTE COUNTY',
          '11/3/2026',
          'SHERIFF - (Vote for One)',
          row('Pat DRILL DEM'),
          ...before,
          'Are you in favor of the invented question?',
          row('YES'),
          row('NO'),
          'CORONER - (Vote for One)',
          row('Kim TESTER REP'),
        ],
      ]);
    const races = [
      { contest: CORONER, votes: { 'Kim TESTER': 511 } },
      { contest: 'SHERIFF', votes: { 'Pat DRILL': 511 } },
    ];
    expect(sheet(row('Cast Votes:'), 'CONSTITUTIONAL AMENDMENT 1 - (Vote for One)')).toEqual(races);
    expect(sheet(row('Cast Votes:'))).toEqual(races);
    expect(sheet()).toEqual(races);
  });

  it('take no line of the heading over the columns for a race or a candidate', () => {
    const head = [
      'TOTAL Election Absentee Absentee Early Early Early',
      'Excused Unexcuse Day',
      'Day d 3 Day 2',
    ];
    expect(
      read([
        plain(
          DAY,
          'A101 Upper Ward',
          ...[CORONER, 'SHERIFF'].flatMap((title) => [
            title,
            'Vote For 1',
            ...head,
            'REP Kim TESTER 21 6 5 4 3 2 1',
            'Total Votes Cast 21 6 5 4 3 2 1',
          ]),
          'JAILER',
          'Vote For 1',
          ...head,
        ),
      ]),
    ).toEqual([
      { contest: CORONER, votes: { 'Kim TESTER': 21 } },
      { contest: 'SHERIFF', votes: { 'Kim TESTER': 21 } },
    ]);
  });

  it('leave out only the race whose title comes with two numbers of seats', () => {
    const one = race('CITY COUNCIL', { 'Lee EXAMPLE': 7 });
    const two = one.map((line) => line.replace('Vote For 1', 'Vote For 2'));
    const { tallies } = parseKyRecapLines(
      [plain(DAY, ...one, ...two, ...race('SHERIFF', { 'DEM Pat DRILL': 9 }))],
      { date: DATE, county: 'Kenton' },
    );
    expect(tallies).toMatchObject([
      {
        contestName: 'CITY COUNCIL',
        totalsDisagree: true,
        disagreement: { row: 'Vote For', column: 'seats', printed: 2, added: 1 },
      },
      { contestName: 'SHERIFF' },
    ]);
    expect(tallies[1]).not.toHaveProperty('totalsDisagree');
  });

  it('name the printed sum that the candidates do not add up to', () => {
    const { tallies } = parseKyRecapLines(
      [plain(DAY, ...race(CORONER, { 'REP Kim TESTER': 40 }, 45))],
      { date: DATE, county: 'Kenton' },
    );
    expect(tallies[0]?.disagreement).toEqual({
      row: 'votes cast',
      column: 'total',
      printed: 45,
      added: 40,
    });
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
    const votes = { 'Kim TESTER': 90, [`${name} (write-in)`]: 30 };
    expect(read([council(...rows, row('Cast Votes:', 120))])).toEqual([
      { contest: 'CITY COMMISSIONER', votes },
      { contest: 'SHERIFF', votes: { 'Pat DRILL': 40 } },
    ]);
    // Directly over the next title the line can be a part of it: neither race is used, unless the
    // mark of a write-in says what it is.
    const open = read([council(...rows)]);
    expect(open[0]).toMatchObject({ contest: 'CITY COMMISSIONER', votes });
    expect(open.map((tally) => tally.leftOut === true)).toEqual(
      rows[1]?.includes('(W)') === true ? [false, false] : [true, true],
    );
  });

  it.each([
    ['CITY OF LAKEVIEW', 'MAYOR', false],
    ['LAKEVIEW', 'MAYOR', true],
    ['LAKEVIEW INDEPENDENT', 'SCHOOL BOARD', true],
    ['COUNTY CLERK', 'UNEXPIRED TERM', false],
    ['UNEXPIRED TERM', 'COUNTY CLERK', false],
  ])('never takes the title "%s" of the next race with it', (first, second, leftOut) => {
    const tallies = read([
      page(
        [DAY, 'A107'],
        ['CORONER', 'Vote For 1', 'REP Kim TESTER 90 80 0 0 10 0'],
        ['Write-In: Lee PRACTICE 95 95 0 0 0 0'],
        [first, second, 'Vote For 1', 'DEM Pat DRILL 40 39 0 0 1 0'],
      ),
    ]);
    const used = tallies.filter((tally) => tally.leftOut !== true);
    expect(used).toHaveLength(leftOut ? 0 : 2);
    if (leftOut) return;
    expect(used).toContainEqual({
      contest: 'CORONER',
      votes: { 'Kim TESTER': 90, 'Lee PRACTICE (write-in)': 95 },
    });
    expect(used).toContainEqual({ contest: `${first} ${second}`, votes: { 'Pat DRILL': 40 } });
  });

  it('leaves out a race whose name was cut because its end looks like a title', () => {
    const cut = page(
      [DAY, 'A107'],
      ['CORONER', 'Vote For 1', 'Write-In: Lee 95 95 0 0 0 0', 'MAYOR', 'Not Assigned 1 1 0 0 0 0'],
    );
    expect(read([cut])).toMatchObject([{ contest: 'CORONER', leftOut: true }]);
  });

  it('knows an end at the foot of a page from the other pages', () => {
    const rows = ['CORONER', 'Vote For 1', 'Write-In: Dana 4 4 0 0 0 0', 'EXAMPLE'];
    const foot = page([DAY, 'A107'], rows);
    const middle = page([DAY, 'A108'], [...rows, 'Not Assigned 1 1 0 0 0 0']);
    expect(read([foot, middle])).toEqual([
      { contest: 'CORONER', votes: { 'Dana EXAMPLE (write-in)': 8 } },
    ]);
    expect(read([foot])).toMatchObject([{ contest: 'CORONER', leftOut: true }]);
  });

  it('is whole in a sheet without percentages', () => {
    const sheet = (...rows: readonly string[]) =>
      page(
        [DAY, 'A107'],
        [
          'CITY COMMISSIONER',
          'Vote For 3',
          'TOTAL Election Mail Walk-in Walk-in Provision',
          'Day Excuse Early al',
          'Kim TESTER 90 80 0 0 10 0',
          ...rows,
        ],
        precinctContest('SHERIFF', { 'DEM Pat DRILL': 40 }),
        ['MEMBER BOARD OF EDUCATION', 'FIFTH DISTRICT', 'Vote For 1', 'Lee SAMPLE 7 7 0 0 0 0'],
      );
    const writeIns = [
      'Write-In Totals 9 9 0 0 0 0',
      'Write-In: Dana 4 4 0 0 0 0',
      'EXAMPLE',
      'Write-In: Robin F. 3 3 0 0 0 0',
      'Sample-Clerk',
      'Write-In: Lee PRACTICE 1 1 0 0 0 0',
      'Not Assigned 1 1 0 0 0 0',
    ];
    const votes = {
      'Kim TESTER': 90,
      'Dana EXAMPLE (write-in)': 4,
      'Robin F. Sample-Clerk (write-in)': 3,
      'Lee PRACTICE (write-in)': 1,
    };
    const others = [
      { contest: 'MEMBER BOARD OF EDUCATION FIFTH DISTRICT', votes: { 'Lee SAMPLE': 7 } },
      { contest: 'SHERIFF', votes: { 'Pat DRILL': 40 } },
    ];
    expect(read([sheet(...writeIns, 'Total Votes Cast 90 80 0 0 10 0')])).toEqual([
      { contest: 'CITY COMMISSIONER', votes },
      ...others,
    ]);
    // The next race follows the last write-in at once; its title is no name.
    const last = page(
      [DAY, 'A107'],
      ['CITY COMMISSIONER', 'Vote For 3', 'Write-In: Lee PRACTICE 1 1 0 0 0 0'],
      ['MEMBER BOARD OF EDUCATION', 'FIFTH DISTRICT', 'Vote For 1', 'Lee SAMPLE 7 7 0 0 0 0'],
    );
    expect(read([last])).toEqual([
      { contest: 'CITY COMMISSIONER', votes: { 'Lee PRACTICE (write-in)': 1 } },
      others[0],
    ]);
  });
});

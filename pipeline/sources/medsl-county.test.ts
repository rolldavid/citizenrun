import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  COUNTY_PRESIDENT_DOI,
  CountyHeaderError,
  loadCountyMargins,
  marginsFromCsv,
  splitLine,
} from './medsl-county.ts';
import { dataverseMetadataUrl } from './vest.ts';

const FIXTURE = join(
  import.meta.dirname,
  '..',
  '__fixtures__',
  's11',
  'zz-county-president.fixtures.csv',
);
const HEADER =
  'state,county_name,year,state_po,county_fips,office,candidate,party,candidatevotes,totalvotes,version,mode';
const ACCESS = 'https://dataverse.harvard.edu/api/access/datafile/13573089?format=original';

function linesOf(text: string): AsyncIterable<string> {
  return Readable.from(text.split('\n')) as AsyncIterable<string>;
}

async function fixtureText(): Promise<string> {
  return readFile(FIXTURE, 'utf8');
}

/** One row of the county returns in the column order of the header above. */
function row(
  year: number,
  state: string,
  fips: string,
  party: string,
  votes: string,
  mode = 'TOTAL',
): string {
  return `FIXTURE STATE,FIXTURE COUNTY,${String(year)},${state},${fips},US PRESIDENT,FIXTURE CANDIDATE,${party},${votes},0,20260101,${mode}`;
}

function metadata(guestbook: boolean, md5: string) {
  return JSON.stringify({
    status: 'OK',
    data: {
      ...(guestbook ? { guestbookId: 458 } : {}),
      latestVersion: {
        releaseTime: '2026-02-25T19:00:32Z',
        versionNumber: 20,
        versionMinorNumber: 0,
        files: [
          {
            dataFile: {
              id: 13573089,
              filename: 'countypres_2000-2024.tab',
              originalFileName: 'countypres_2000-2024.csv',
              md5,
            },
          },
          { dataFile: { id: 11723285, filename: 'County Presidential Returns 2000-2024.md' } },
        ],
      },
    },
  });
}

describe('marginsFromCsv', () => {
  // Hand-computed from the fixture's rows (two-party margins (D - R) / (D + R)):
  // 99001: 2020 (550 - 450) / 1000 = 0.10, 2024 (520 - 480) / 1000 = 0.04
  // 99003: 2020 (650 - 350) / 1000 = 0.30, 2024 (610 - 390) / 1000 = 0.22
  // 99005: 2020 (450 - 550) / 1000 = -0.10, 2024 (460 - 540) / 1000 = -0.08
  it('margins of the fixture counties equal the hand-computed ratios', async () => {
    const margins = await marginsFromCsv(linesOf(await fixtureText()));
    expect([...margins.byCounty.keys()]).toEqual(['99001', '99003', '99005']);
    expect(margins.byCounty.get('99001')?.m2020).toBeCloseTo(0.1, 12);
    expect(margins.byCounty.get('99001')?.m2024).toBeCloseTo(0.04, 12);
    expect(margins.byCounty.get('99003')?.m2020).toBeCloseTo(0.3, 12);
    expect(margins.byCounty.get('99003')?.m2024).toBeCloseTo(0.22, 12);
    expect(margins.byCounty.get('99005')?.m2020).toBeCloseTo(-0.1, 12);
    expect(margins.byCounty.get('99005')?.m2024).toBeCloseTo(-0.08, 12);
    expect(margins.skipped).toBe(1);
  });

  it('a county reported by mode only sums its modes', async () => {
    // 99003 has no TOTAL row in 2020: ELECTION DAY 400 + ABSENTEE 250 against 200 + 150.
    const margins = await marginsFromCsv(linesOf(await fixtureText()));
    expect(margins.byCounty.get('99003')?.m2020).toBeCloseTo((650 - 350) / 1000, 12);
  });

  it('a county with a TOTAL row uses only the TOTAL rows', async () => {
    // 99005's 2020 Democratic votes are a TOTAL row of 450 and mode rows of 300 and 150.
    const margins = await marginsFromCsv(linesOf(await fixtureText()));
    expect(margins.byCounty.get('99005')?.m2020).toBeCloseTo((450 - 550) / 1000, 12);
  });

  it('rows with no county count toward the state only', async () => {
    const margins = await marginsFromCsv(linesOf(await fixtureText()));
    // 2020: D 550 + 650 + 450 + 100, R 450 + 350 + 550 + 50; 2024: D 520 + 610 + 460 + 80, R 480 + 390 + 540 + 70.
    expect(margins.byState.get('ZZ')?.m2020).toBeCloseTo((1750 - 1400) / 3150, 12);
    expect(margins.byState.get('ZZ')?.m2024).toBeCloseTo((1670 - 1480) / 3150, 12);
    expect(margins.byCounty.has('')).toBe(false);
    expect(margins.byCounty.size).toBe(3);
  });

  it('a missing column fails the header', async () => {
    const text = (await fixtureText()).replace('candidatevotes', 'votes');
    await expect(marginsFromCsv(linesOf(text))).rejects.toEqual(
      new CountyHeaderError(['candidatevotes']),
    );
    await expect(marginsFromCsv(linesOf(''))).rejects.toBeInstanceOf(CountyHeaderError);
  });

  it('county codes are padded to five digits', async () => {
    const text = [
      HEADER,
      row(2020, 'AL', '1001', 'DEMOCRAT', '30'),
      row(2020, 'AL', '1001', 'REPUBLICAN', '70'),
      row(2024, 'AL', '1001.0', 'DEMOCRAT', '25'),
      row(2024, 'AL', '1001', 'REPUBLICAN', '75'),
      row(2020, 'MO', '2938000', 'DEMOCRAT', '10'),
      row(2020, 'MO', '2938000', 'REPUBLICAN', '0'),
      row(2024, 'MO', '2938000', 'DEMOCRAT', '10'),
      row(2024, 'MO', '2938000', 'REPUBLICAN', '0'),
    ].join('\n');
    const margins = await marginsFromCsv(linesOf(text));
    expect([...margins.byCounty.keys()]).toEqual(['01001']);
    expect(margins.byCounty.get('01001')).toEqual({ m2020: -0.4, m2024: -0.5 });
    // A code longer than a county's counts toward its state only.
    expect(margins.byState.get('MO')).toEqual({ m2020: 1, m2024: 1 });
  });

  it('a county without two-party votes in both years has no margins', async () => {
    const text = [
      HEADER,
      row(2020, 'ZZ', '99001', 'DEMOCRAT', '5'),
      row(2020, 'ZZ', '99001', 'REPUBLICAN', '5'),
      row(2024, 'ZZ', '99001', 'DEMOCRAT', '0'),
      row(2024, 'ZZ', '99001', 'REPUBLICAN', '0'),
      row(2024, 'ZZ', '99001', 'DEMOCRAT', '1.5'),
    ].join('\n');
    const margins = await marginsFromCsv(linesOf(text));
    expect(margins.byCounty.size).toBe(0);
    expect(margins.byState.size).toBe(0);
    expect(margins.skipped).toBe(1);
  });

  it('a quoted field keeps its commas and a tab-separated file is read the same way', async () => {
    expect(splitLine('a,"b, c",d', ',')).toEqual(['a', 'b, c', 'd']);
    expect(splitLine('a,"say ""hi""",', ',')).toEqual(['a', 'say "hi"', '']);
    const tabbed = (await fixtureText())
      .split('\n')
      .map((line) => splitLine(line, ',').join('\t'))
      .join('\n');
    const margins = await marginsFromCsv(linesOf(tabbed));
    expect(margins.byCounty.get('99003')?.m2024).toBeCloseTo(0.22, 12);
  });
});

describe('loadCountyMargins', () => {
  it('a file behind the guestbook is needs_seed and is never fetched past it', async () => {
    const { ctx, fetcher } = scriptedRun((url) =>
      url === dataverseMetadataUrl(COUNTY_PRESIDENT_DOI)
        ? { kind: 'body', contentType: 'application/json', body: metadata(true, 'a'.repeat(32)) }
        : url === ACCESS
          ? { kind: 'error', status: 400, reason: 'http_status' }
          : undefined,
    );
    const result = await loadCountyMargins(ctx);
    expect(result).toEqual({
      status: 'needs_seed',
      detail: `guestbook;file=countypres_2000-2024.csv;doi=${COUNTY_PRESIDENT_DOI};url=${ACCESS}`,
    });
    expect(fetcher.requests.map((request) => request.url)).toEqual([
      dataverseMetadataUrl(COUNTY_PRESIDENT_DOI),
      ACCESS,
    ]);
    // Read once per run.
    expect(await loadCountyMargins(ctx)).toBe(result);
  });

  it('a refused request on a dataset without a guestbook fails', async () => {
    const { ctx } = scriptedRun((url) =>
      url === dataverseMetadataUrl(COUNTY_PRESIDENT_DOI)
        ? { kind: 'body', contentType: 'application/json', body: metadata(false, 'a'.repeat(32)) }
        : undefined,
    );
    expect(await loadCountyMargins(ctx)).toMatchObject({
      status: 'failed',
      detail: expect.stringMatching(/^http_status;file=countypres_2000-2024\.csv;/),
    });
  });

  it('the original of the ingested table is read when its MD5 matches', async () => {
    const text = await fixtureText();
    const md5 = createHash('md5').update(text).digest('hex');
    const { ctx, bucket } = scriptedRun((url) =>
      url === dataverseMetadataUrl(COUNTY_PRESIDENT_DOI)
        ? { kind: 'body', contentType: 'application/json', body: metadata(true, md5) }
        : url === ACCESS
          ? { kind: 'body', contentType: 'text/csv', body: text }
          : undefined,
    );
    const result = await loadCountyMargins(ctx);
    if (result.status !== 'ok') throw new Error(result.detail);
    expect(result.edition).toBe('2026-02-25');
    expect(result.margins.byCounty.get('99001')?.m2020).toBeCloseTo(0.1, 12);
    expect(bucket.keys()).toContain(
      'datasets/medsl-county-president/2026-02-25/countypres_2000-2024.csv',
    );
  });

  it('a body whose MD5 differs is needs_seed, and a missing column is header', async () => {
    const text = await fixtureText();
    const wrong = scriptedRun((url) =>
      url === dataverseMetadataUrl(COUNTY_PRESIDENT_DOI)
        ? { kind: 'body', contentType: 'application/json', body: metadata(true, 'b'.repeat(32)) }
        : url === ACCESS
          ? { kind: 'body', contentType: 'text/csv', body: text }
          : undefined,
    );
    expect(await loadCountyMargins(wrong.ctx)).toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^not_the_file;/),
    });
    const renamed = text.replace(',mode', ',voting_mode');
    const md5 = createHash('md5').update(renamed).digest('hex');
    const header = scriptedRun((url) =>
      url === dataverseMetadataUrl(COUNTY_PRESIDENT_DOI)
        ? { kind: 'body', contentType: 'application/json', body: metadata(false, md5) }
        : url === ACCESS
          ? { kind: 'body', contentType: 'text/csv', body: renamed }
          : undefined,
    );
    // A body without every column is not the file.
    expect(await loadCountyMargins(header.ctx)).toMatchObject({ status: 'needs_seed' });
  });
});

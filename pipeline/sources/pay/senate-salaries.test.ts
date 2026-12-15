// The Senate's salary table (PIPE-pay, D-1024). The page below is fixture text laid out as the
// Senate's page lays out its table: a hidden sort key before each Years cell, one row a year.
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  SENATE_SALARIES_URL,
  SenateSalariesLayoutError,
  fetchSenateSalaries,
  parseSenateSalaries,
  senateSalaryYears,
} from './senate-salaries.ts';

const URL = 'https://example.test/senators/salaries.htm';
const CHECKED = '2026-12-14T00:00:00.000Z';

function row(key: string, years: string, salary: string): string {
  return `<tr>\n<td><span style="display:none">${key}</span>${years}</td><td>${salary}</td>\n</tr>`;
}

function page(rows: readonly string[]): string {
  return `<html><body><h1>Fixture salaries</h1>
<table width="100%" id="SortableData_table" class="display compact">
<thead><tr><th colspan="2"></th></tr></thead>
<thead class="SortableData_table_header2"><tr>
<th align="left">Years</th><th align="left">Salary</th>
</tr></thead>
<tbody>
${rows.join('\n')}
</tbody></table></body></html>`;
}

const FIXTURE = page([
  row('1789_1815', '1789&#150;1815', '$6.00 per diem'),
  row('2016', '2016', '$170,000 per annum'),
  row('2017', '2017', '$170,000 per annum'),
  row('2018', '2018', '$170,000 per annum'),
  row('2019', '2019', '$171,500.50 per annum'),
  // No 2020 row: the year is left out, never filled in.
  row('2021', '2021', '$172,000 per annum'),
]);

describe('parseSenateSalaries', () => {
  it('gives each year from 2018 with its own quote, and none the table leaves out', () => {
    const years = parseSenateSalaries(FIXTURE, { sourceUrl: URL, checkedAt: CHECKED });
    expect(years).toEqual([
      {
        year: 2018,
        period: 'year',
        amount_cents: 17_000_000,
        basis: 'statute',
        source_url: URL,
        quote: '2018 $170,000 per annum',
        checked_at: CHECKED,
      },
      {
        year: 2019,
        period: 'year',
        amount_cents: 17_150_050,
        basis: 'statute',
        source_url: URL,
        quote: '2019 $171,500.50 per annum',
        checked_at: CHECKED,
      },
      {
        year: 2021,
        period: 'year',
        amount_cents: 17_200_000,
        basis: 'statute',
        source_url: URL,
        quote: '2021 $172,000 per annum',
        checked_at: CHECKED,
      },
    ]);
  });

  it('reads earlier years only when asked, and never a span or a per diem', () => {
    const years = parseSenateSalaries(FIXTURE, {
      sourceUrl: URL,
      checkedAt: CHECKED,
      fromYear: 1789,
    });
    expect(years.map((year) => year.year)).toEqual([2016, 2017, 2018, 2019, 2021]);
  });

  it('refuses a page without the table, a year listed twice, or no year from 2018', () => {
    const opts = { sourceUrl: URL, checkedAt: CHECKED };
    expect(() => parseSenateSalaries('<html><p>moved</p></html>', opts)).toThrow(
      SenateSalariesLayoutError,
    );
    expect(() =>
      parseSenateSalaries(
        page([row('2018', '2018', '$1 per annum'), row('2018', '2018', '$2 per annum')]),
        opts,
      ),
    ).toThrow(/2018 twice/);
    expect(() =>
      parseSenateSalaries(page([row('2016', '2016', '$170,000 per annum')]), opts),
    ).toThrow(/no year from 2018/);
    expect(() =>
      parseSenateSalaries(FIXTURE.replace('<th align="left">Salary</th>', '<th>Pay</th>'), opts),
    ).toThrow(/other columns/);
  });
});

describe('the stored page', () => {
  it('stores the page through the fetcher and reads its years, checked the day it was stored', async () => {
    const run = scriptedRun(
      (url) =>
        url === SENATE_SALARIES_URL
          ? { kind: 'body', contentType: 'text/html; charset=UTF-8', body: FIXTURE, etag: '"s1"' }
          : undefined,
      new Date('2026-12-14T12:00:00.000Z'),
    );
    expect(await senateSalaryYears(run.ctx)).toEqual([]);
    await expect(fetchSenateSalaries(run.ctx)).resolves.toEqual({
      edition: 'current',
      downloaded_on: '2026-12-14',
      source_url: SENATE_SALARIES_URL,
    });
    expect(run.fetcher.requests.map((request) => [request.url, request.req.class])).toEqual([
      [SENATE_SALARIES_URL, 'dataset'],
    ]);
    const years = await senateSalaryYears(run.ctx);
    expect(years.map((year) => [year.year, year.amount_cents, year.checked_at])).toEqual([
      [2018, 17_000_000, '2026-12-14T00:00:00.000Z'],
      [2019, 17_150_050, '2026-12-14T00:00:00.000Z'],
      [2021, 17_200_000, '2026-12-14T00:00:00.000Z'],
    ]);
    expect(years.every((year) => year.source_url === SENATE_SALARIES_URL)).toBe(true);
  });

  it('stores nothing when the request fails', async () => {
    const run = scriptedRun(() => ({ kind: 'challenge', status: 403 }));
    await expect(fetchSenateSalaries(run.ctx)).resolves.toBeNull();
    expect(await senateSalaryYears(run.ctx)).toEqual([]);
  });
});

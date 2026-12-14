import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  NY_CITY_CHAPTER,
  NY_COUNTY_CHAPTER,
  NY_DOS_HANDBOOK,
  parseCityTable,
  parseCountyTable,
  readNewYorkHandbook,
} from './ny.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'ny');
const NOW = new Date('2026-12-14T16:00:00.000Z');

async function saved(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, name))).bytes;
}
const text = async (name: string): Promise<string> =>
  Buffer.from(await saved(name)).toString('utf8');

describe('parseCountyTable', () => {
  it('reads each county with its chief official, legislative body and number of members', async () => {
    const { rows, unread } = parseCountyTable(await text('county_government.html'), {
      sourceUrl: NY_COUNTY_CHAPTER,
      readOn: '2026-12-14',
    });
    expect(rows).toHaveLength(57);
    expect(unread).toEqual([]);
    expect(rows[0]).toMatchObject({
      directory: 'ny-dos-local-government-handbook',
      unit: { state: 'NY', name: 'Albany', kind: 'county', county: null },
      officeTitle: null,
      holder: null,
      bodyName: 'Legislature',
      formOfGovernment: 'Executive',
      bodySize: 39,
      quote: 'Albany* | Executive | Legislature | 39',
      sourceUrl: NY_COUNTY_CHAPTER,
      readOn: '2026-12-14',
    });
    expect(rows.find((row) => row.unit.name === 'Hamilton')).toMatchObject({
      bodyName: 'Supervisors',
      formOfGovernment: 'Chair of Legislative Body',
      bodySize: 9,
    });
    expect(rows.find((row) => row.unit.name === 'St. Lawrence')?.bodySize).toBe(15);
    // The charter note under the table is not a county.
    expect(rows.some((row) => row.unit.name.includes('Charter'))).toBe(false);
  });

  it('reads nothing from a page without the table', () => {
    expect(
      parseCountyTable('<p>Not found</p>', { sourceUrl: NY_COUNTY_CHAPTER, readOn: '2026-12-14' }),
    ).toEqual({ rows: [], unread: [] });
  });
});

describe('parseCityTable', () => {
  it('reads each city with its form of government and council size, without footnote marks', async () => {
    const { rows } = parseCityTable(await text('city_government.html'), {
      sourceUrl: NY_CITY_CHAPTER,
      readOn: '2026-12-14',
    });
    expect(rows).toHaveLength(62);
    expect(rows.find((row) => row.unit.name === 'Batavia')).toMatchObject({
      unit: { state: 'NY', name: 'Batavia', kind: 'city', county: null },
      formOfGovernment: 'Council-Manager',
      bodySize: 9,
      quote: 'Batavia | Council-Manager | 9',
    });
    expect(rows.find((row) => row.unit.name === 'Cohoes')).toMatchObject({
      formOfGovernment: 'Mayor-Council',
      bodySize: 6,
      quote: 'Cohoes | Mayor-Council | 6+Mayor',
    });
    expect(rows.find((row) => row.unit.name === 'New York')?.bodySize).toBe(51);
  });
});

describe('readNewYorkHandbook', () => {
  it('reads both chapters through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NY_COUNTY_CHAPTER]: {
        body: await saved('county_government.html'),
        contentType: 'text/html',
      },
      [NY_CITY_CHAPTER]: { body: await saved('city_government.html'), contentType: 'text/html' },
    });
    const read = await readNewYorkHandbook(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [NY_COUNTY_CHAPTER, 'adapter', 'NY'],
      [NY_CITY_CHAPTER, 'adapter', 'NY'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      counts: { documents: 2, rows: 119, holders: 0, droppedContact: 0, unread: 0 },
      refused: [],
      failed: [],
    });
  });

  it('keeps the county rows when the city chapter is challenged, and fails on the first', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answers: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answers), now: NOW });
    const read = await readNewYorkHandbook(
      ctx({
        [NY_COUNTY_CHAPTER]: {
          body: await saved('county_government.html'),
          contentType: 'text/html',
        },
        [NY_CITY_CHAPTER]: { kind: 'challenge', status: 403 },
      }),
    );
    expect(read).toMatchObject({ kind: 'ok', refused: [NY_CITY_CHAPTER], counts: { rows: 57 } });
    expect(
      await readNewYorkHandbook(ctx({ [NY_COUNTY_CHAPTER]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: NY_DOS_HANDBOOK.key,
      url: NY_COUNTY_CHAPTER,
      status: 403,
    });
    expect(
      await readNewYorkHandbook(
        ctx({
          [NY_COUNTY_CHAPTER]: { body: '<p>Moved</p>', contentType: 'text/html' },
          [NY_CITY_CHAPTER]: { body: '<p>Moved</p>', contentType: 'text/html' },
        }),
      ),
    ).toEqual({ kind: 'not_found', directory: NY_DOS_HANDBOOK.key, url: NY_COUNTY_CHAPTER });
  });
});

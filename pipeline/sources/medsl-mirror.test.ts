import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { datasetEntry } from './dataset.ts';
import { MEDSL_MIRRORS, mirrorFileName, mirrorUrl } from './medsl-mirror.ts';
import { DATAVERSE_SEARCH_URL, loadMedslYear, readMedslRows } from './medsl.ts';
import type { MedslRow, MedslSkip } from './medsl.ts';

const DATAVERSE = 'https://dataverse.harvard.edu';
const DOI = 'doi:10.7910/DVN/FIXTURE18';
const FILE_ID = 1818;
const ORIGINAL = '2018-zz-precinct-general.csv';
const ACCESS_URL = `${DATAVERSE}/api/access/datafile/${String(FILE_ID)}?format=original`;
const MIRROR_2018 = MEDSL_MIRRORS[2018];
if (MIRROR_2018 === undefined) throw new Error('no 2018 mirror');
const MIRROR_URL = mirrorUrl(MIRROR_2018, 2018, 'ZZ');

/** Made-up rows in the 2018 layout (no party_detailed); every name is a fixture name. */
const CSV = [
  'precinct,office,party_simplified,mode,votes,county_fips,jurisdiction_fips,candidate,district,magnitude,dataverse,year,stage,special,writein,state_po,date',
  'P1,US HOUSE,DEMOCRAT,TOTAL,410,99001,99001,FIXTURE ALPHA,001,1,HOUSE,2018,GEN,FALSE,FALSE,ZZ,2018-11-06',
  'P1,US HOUSE,REPUBLICAN,TOTAL,390,99001,99001,FIXTURE BRAVO,001,1,HOUSE,2018,GEN,FALSE,FALSE,ZZ,2018-11-06',
  'P2,STATE SENATE,OTHER,TOTAL,75,99001,99001,FIXTURE CHARLIE,007,1,STATE,2018,GEN,FALSE,FALSE,ZZ,2018-11-06',
  '',
].join('\n');
const MD5 = createHash('md5').update(CSV).digest('hex');

function json(value: unknown): Answer {
  return { kind: 'body', contentType: 'application/json', body: JSON.stringify(value) };
}

function zipOf(entries: readonly { name: string; text: string }[]): Answer {
  return {
    kind: 'body',
    contentType: 'application/zip',
    body: storedZip(entries.map((entry) => ({ name: entry.name, data: Buffer.from(entry.text) }))),
    etag: '"fixture"',
  };
}

/**
 * A Dataverse holding one 2018 by-state release with the ZZ file, ingested as `.tab`, behind a
 * guestbook unless `guestbookId` is null; `mirror` answers the GitHub copy and `access` the file.
 */
function world(
  mirror: Answer | undefined,
  opts: { md5?: string | null; guestbookId?: number | null; year?: number } = {},
) {
  const year = opts.year ?? 2018;
  const guestbookId = opts.guestbookId === undefined ? 458 : opts.guestbookId;
  const md5 = opts.md5 === undefined ? MD5 : opts.md5;
  const original = ORIGINAL.replace('2018', String(year));
  return (url: string): Answer | undefined => {
    if (url === DATAVERSE_SEARCH_URL) {
      return json({
        status: 'OK',
        data: {
          items: [
            { name: `Precinct-Level Returns ${String(year)} by Individual State`, global_id: DOI },
          ],
        },
      });
    }
    if (url === `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${DOI}`) {
      return json({
        status: 'OK',
        data: {
          guestbookId,
          latestVersion: {
            guestbookId,
            releaseTime: '2022-11-03T16:54:04Z',
            versionNumber: 1,
            versionMinorNumber: 1,
            files: [
              { dataFile: { id: 1, filename: 'README.md' } },
              { dataFile: { id: 2, filename: 'codebook.md' } },
              {
                dataFile: {
                  id: FILE_ID,
                  filename: original.replace('.csv', '.tab'),
                  originalFileName: original,
                  ...(md5 === null ? {} : { md5 }),
                },
              },
            ],
          },
        },
      });
    }
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      return mirror;
    }
    if (url.startsWith(`${DATAVERSE}/api/access/`)) {
      return guestbookId === null
        ? { kind: 'body', contentType: 'text/csv', body: CSV }
        : { kind: 'error', status: 400, reason: 'http_status' };
    }
    return undefined;
  };
}

async function linesFrom(source: { lines: () => AsyncIterable<string> }): Promise<string[]> {
  const out: string[] = [];
  for await (const line of source.lines()) {
    out.push(line);
  }
  return out;
}

describe('the MEDSL GitHub copies', () => {
  it('2018 and 2020 each name a pinned commit and a state file path, and no other year has one', () => {
    expect(Object.keys(MEDSL_MIRRORS).sort()).toEqual(['2018', '2020']);
    for (const mirror of Object.values(MEDSL_MIRRORS)) {
      expect(mirror?.commit).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(mirrorFileName(2020, 'NC')).toBe('2020-nc-precinct-general.zip');
    expect(MIRROR_URL).toBe(
      'https://raw.githubusercontent.com/MEDSL/2018-elections-official/42055b11dcd5477bc125cdec5a18fbcc60fb6bed/individual_states/2018-zz-precinct-general.zip',
    );
  });

  it('a guestbook year reads the copy whose CSV has the Dataverse MD5, under the Dataverse edition and DOI', async () => {
    const { ctx, fetcher, bucket } = scriptedRun(world(zipOf([{ name: ORIGINAL, text: CSV }])));
    const year = await loadMedslYear(ctx, 2018, 'ZZ');
    expect(year).toMatchObject({
      status: 'ok',
      datasetId: 'medsl-precinct-2018',
      edition: '2022-11-03',
      sourceUrl: 'https://doi.org/10.7910/DVN/FIXTURE18',
    });
    // The guestbook's file URL is never requested, and nothing is posted.
    expect(fetcher.requests.map((request) => request.url)).not.toContain(ACCESS_URL);
    expect(fetcher.requests.filter((request) => request.req.method === 'POST')).toEqual([]);
    const downloads = fetcher.requests.filter((request) => request.mode === 'download');
    expect(downloads.map((request) => request.url)).toEqual([MIRROR_URL]);
    expect(
      await bucket.head('datasets/medsl-precinct-2018/2022-11-03/2018-zz-precinct-general.zip'),
    ).not.toBeNull();
    expect(datasetEntry(ctx, 'medsl-precinct-2018', '2022-11-03')).toMatchObject({
      source_url: 'https://doi.org/10.7910/DVN/FIXTURE18',
    });
    if (year.status !== 'ok') throw new Error('not ok');
    expect(await linesFrom(year)).toEqual(CSV.split('\n').slice(0, 4));
    const rows: (MedslRow | MedslSkip)[] = [];
    for await (const row of readMedslRows(year.lines(), 'ZZ', 2018)) rows.push(row);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      year: 2018,
      office: 'US HOUSE',
      candidate: 'FIXTURE ALPHA',
      votes: 410,
      partyDetailed: null,
      precinctKey: '99001|99001|P1',
    });
  });

  it('a second read in the same run neither downloads nor hashes again', async () => {
    const { ctx, fetcher } = scriptedRun(world(zipOf([{ name: ORIGINAL, text: CSV }])));
    await loadMedslYear(ctx, 2018, 'ZZ');
    const again = await loadMedslYear(ctx, 2018, 'ZZ');
    expect(again).toMatchObject({ status: 'ok' });
    const downloads = fetcher.requests.filter((request) => request.mode === 'download');
    expect(downloads).toHaveLength(1);
  });

  it('a Mac resource entry beside the table is ignored', async () => {
    const { ctx } = scriptedRun(
      world(
        zipOf([
          { name: ORIGINAL, text: CSV },
          { name: `__MACOSX/._${ORIGINAL}`, text: 'resource fork' },
        ]),
      ),
    );
    const year = await loadMedslYear(ctx, 2018, 'ZZ');
    if (year.status !== 'ok') throw new Error('not ok');
    expect(await linesFrom(year)).toHaveLength(4);
  });

  it('a copy holding another version of the file is needs_seed and its download is deleted', async () => {
    const changed = CSV.replace('410', '411');
    const { ctx, bucket } = scriptedRun(world(zipOf([{ name: ORIGINAL, text: changed }])));
    await expect(loadMedslYear(ctx, 2018, 'ZZ')).resolves.toEqual({
      status: 'needs_seed',
      datasetId: 'medsl-precinct-2018',
      detail: `guestbook;mirror_differs;file=${ORIGINAL};doi=${DOI};url=${ACCESS_URL};mirror=${MIRROR_URL}`,
    });
    expect(
      await bucket.head('datasets/medsl-precinct-2018/2022-11-03/2018-zz-precinct-general.zip'),
    ).toBeNull();
    // The same run does not try the copy again.
    await expect(loadMedslYear(ctx, 2018, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^guestbook;mirror_differs;/) as unknown,
    });
  });

  it('a zip of two tables is needs_seed, never a guess between them', async () => {
    const { ctx } = scriptedRun(
      world(
        zipOf([
          { name: ORIGINAL, text: CSV },
          { name: '2018-zz-precinct-general-sorted.csv', text: CSV },
        ]),
      ),
    );
    await expect(loadMedslYear(ctx, 2018, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^guestbook;mirror_differs;/) as unknown,
    });
  });

  it('a state the copy lacks is needs_seed, and a server error is failed', async () => {
    const missing = scriptedRun(world({ kind: 'error', status: 404, reason: 'http_status' }));
    await expect(loadMedslYear(missing.ctx, 2018, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^guestbook;mirror_missing;file=/) as unknown,
    });
    const down = scriptedRun(world({ kind: 'error', status: 503, reason: 'http_status' }));
    await expect(loadMedslYear(down.ctx, 2018, 'ZZ')).resolves.toMatchObject({
      status: 'failed',
      detail: expect.stringMatching(/^http_status;file=/) as unknown,
    });
  });

  it('a Dataverse file with no MD5 is needs_seed and the copy is not fetched', async () => {
    const { ctx, fetcher } = scriptedRun(
      world(zipOf([{ name: ORIGINAL, text: CSV }]), { md5: null }),
    );
    await expect(loadMedslYear(ctx, 2018, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^guestbook;mirror_unverified;/) as unknown,
    });
    expect(fetcher.requests.map((request) => new URL(request.url).host)).not.toContain(
      'raw.githubusercontent.com',
    );
  });

  it('without a guestbook the Dataverse file is read and the copy is not fetched', async () => {
    const { ctx, fetcher } = scriptedRun(
      world(zipOf([{ name: ORIGINAL, text: CSV }]), { guestbookId: null }),
    );
    await expect(loadMedslYear(ctx, 2018, 'ZZ')).resolves.toMatchObject({ status: 'ok' });
    const downloads = fetcher.requests.filter((request) => request.mode === 'download');
    expect(downloads.map((request) => request.url)).toEqual([ACCESS_URL]);
  });

  it('a guestbook year with no copy (2022) stays needs_seed:guestbook through the Dataverse', async () => {
    const { ctx, fetcher } = scriptedRun(
      world(zipOf([{ name: ORIGINAL, text: CSV }]), { year: 2022 }),
    );
    await expect(loadMedslYear(ctx, 2022, 'ZZ')).resolves.toMatchObject({
      status: 'needs_seed',
      detail: expect.stringMatching(/^guestbook;file=2022-zz-precinct-general\.csv;/) as unknown,
    });
    expect(fetcher.requests.map((request) => new URL(request.url).host)).not.toContain(
      'raw.githubusercontent.com',
    );
  });
});

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { medslKind } from '../stages/s07-results-aggregate.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, datasetEntry } from './dataset.ts';
import { readMedslLocalRows } from './medsl-local.ts';
import type { MedslLocalRow } from './medsl-local.ts';
import {
  MEDSL_LOCAL_2018,
  MEDSL_PRIMARY_2018,
  MEDSL_PRIMARY_2018_STATES,
  loadMedslHistorySources,
  loadMedslLocal2018,
  loadMedslPrimary2018,
  maskedPrimaryContests,
  medslPrimaryKind,
  officialFirst,
  primaryFileUrl,
  primaryLines,
  primarySourceUrl,
  primaryStage,
  readMedslPrimaryRecords,
  splitCsvLine,
} from './medsl-primary.ts';
import type { MedslLocalRelease, MedslPrimaryRelease } from './medsl-primary.ts';
import { readMedslRows } from './medsl.ts';
import type { MedslRow, MedslSkip } from './medsl.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'medsl-primary');
const PRIMARY_CSV = await readFile(join(FIXTURES, 'zz-2018-primary.fixtures.csv'), 'utf8');
const LOCAL_CSV = await readFile(join(FIXTURES, 'zz-2018-local.fixtures.csv'), 'utf8');

/** The release with the fixture file's MD5, so the fixture passes the check the real file passes. */
const FIXTURE_RELEASE: MedslPrimaryRelease = {
  ...MEDSL_PRIMARY_2018,
  md5: createHash('md5').update(PRIMARY_CSV).digest('hex'),
};
const PRIMARY_URL = primaryFileUrl(MEDSL_PRIMARY_2018);
const PRIMARY_KEY = bucketKeys.dataset(
  MEDSL_PRIMARY_2018.datasetId,
  MEDSL_PRIMARY_2018.edition,
  '2018_precinct_primary.csv.zip',
);

function textLines(text: string): () => AsyncIterable<string> {
  const lines = text.split('\n');
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return async function* each(): AsyncIterable<string> {
    await Promise.resolve();
    yield* lines;
  };
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) {
    out.push(item);
  }
  return out;
}

/** The rows the results stage's reader takes from the written-out lines of a state. */
async function readAsMedsl(text: string, state: string): Promise<(MedslRow | MedslSkip)[]> {
  return collect(readMedslRows(primaryLines(textLines(text), state)(), state, 2018));
}

function rowsOnly(items: readonly (MedslRow | MedslSkip)[]): MedslRow[] {
  return items.filter((item): item is MedslRow => !('skip' in item));
}

/** The skip reasons of a state's records, counted. */
async function skips(state: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const lines = textLines(PRIMARY_CSV);
  const masked = await maskedPrimaryContests(lines(), state);
  for await (const item of readMedslPrimaryRecords(lines(), state, masked)) {
    if ('skip' in item) {
      counts[item.skip] = (counts[item.skip] ?? 0) + 1;
    }
  }
  return counts;
}

function zipAnswer(text: string, member = MEDSL_PRIMARY_2018.member): Answer {
  return {
    kind: 'body',
    contentType: 'application/zip',
    body: storedZip([{ name: member, data: Buffer.from(text) }]),
    etag: '"fixture"',
  };
}

describe('the 2018 primary states', () => {
  it('lists the README states of 2018 with the day each was added, and holds Arizona and Delaware', () => {
    expect(Object.keys(MEDSL_PRIMARY_2018_STATES).sort()).toEqual([
      'AK',
      'AZ',
      'CT',
      'DC',
      'DE',
      'FL',
      'HI',
      'KS',
      'MA',
      'MD',
      'MN',
      'MT',
      'NC',
      'NV',
      'OH',
      'OK',
      'SC',
      'TN',
      'VA',
      'WI',
    ]);
    for (const listed of Object.values(MEDSL_PRIMARY_2018_STATES)) {
      expect(listed.added >= '2020-01-01' && listed.added <= MEDSL_PRIMARY_2018.edition).toBe(true);
      expect(listed.dates.length).toBeGreaterThan(0);
      for (const date of listed.dates) {
        expect(date).toMatch(/^2018-\d{2}-\d{2}$/);
      }
    }
    const held = Object.entries(MEDSL_PRIMARY_2018_STATES)
      .filter(([, listed]) => listed.held !== undefined)
      .map(([state]) => state);
    expect(held).toEqual(['AZ', 'DE']);
  });

  it('reads the file at a pinned commit', () => {
    expect(MEDSL_PRIMARY_2018.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(PRIMARY_URL).toBe(
      'https://raw.githubusercontent.com/MEDSL/primary-precinct-returns/ad791b6359cfbabd9ee15f2c2e5e96fb47653aa2/2018/2018_precinct_primary.csv.zip',
    );
    expect(primarySourceUrl(MEDSL_PRIMARY_2018)).toBe(
      'https://github.com/MEDSL/primary-precinct-returns/tree/ad791b6359cfbabd9ee15f2c2e5e96fb47653aa2/2018',
    );
  });

  it("reads the file's stage values as a primary or a primary runoff", () => {
    expect(primaryStage('pri')).toBe('PRI');
    expect(primaryStage('PRI')).toBe('PRI');
    expect(primaryStage('pri runoff')).toBe('PRI RUNOFF');
    expect(primaryStage('runoff')).toBe('PRI RUNOFF');
    expect(primaryStage('pri, runoff')).toBe('PRI RUNOFF');
    expect(primaryStage('gen')).toBeNull();
    expect(primaryStage('')).toBeNull();
    expect(medslPrimaryKind('PRI')).toBe('primary');
    expect(medslPrimaryKind('PRI RUNOFF')).toBe('primary_runoff');
    expect(medslPrimaryKind('GEN')).toBeNull();
    // The results stage reads the written-out stage of a primary as a primary.
    expect(medslKind('PRI', false)).toBe('primary');
  });
});

describe('reading the primary file', () => {
  it('a state listed complete is read with stage PRI; a state not listed is skipped', async () => {
    const alaska = await readAsMedsl(PRIMARY_CSV, 'AK');
    expect(alaska.filter((item) => 'skip' in item)).toEqual([]);
    const rows = rowsOnly(alaska);
    expect(
      rows.map((row) => [row.office, row.district, row.candidate, row.partySimplified, row.votes]),
    ).toEqual([
      ['US HOUSE', '000', 'FIXTURE ALPHA', 'DEMOCRAT', 76],
      ['US HOUSE', '000', 'FIXTURE "ECHO" BRAVO, JR', 'DEMOCRAT', 18],
      ['US HOUSE', '000', 'FIXTURE ALPHA', 'DEMOCRAT', 40],
      ['STATE HOUSE', '001', 'FIXTURE DELTA', 'DEMOCRAT', 12],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        year: 2018,
        stage: 'PRI',
        special: false,
        statePo: 'AK',
        date: '2018-08-21',
        magnitude: null,
        mode: 'TOTAL',
      });
    }
    expect(rows.map((row) => row.dataverse)).toEqual(['HOUSE', 'HOUSE', 'HOUSE', 'STATE']);
    expect(rows[0]?.precinctKey).toBe('.|2001|FIXTURE P1');

    // Alabama has a row in the file, but the README does not list it for 2018.
    expect(await readAsMedsl(PRIMARY_CSV, 'AL')).toEqual([]);
    const { ctx, fetcher } = scriptedRun(() => zipAnswer(PRIMARY_CSV));
    expect(await loadMedslPrimary2018(ctx, 'AL', FIXTURE_RELEASE)).toEqual({
      status: 'not_found',
      datasetId: 'medsl-primary-precinct-2018',
      detail: 'not_complete',
    });
    expect(fetcher.requests).toEqual([]);
  });

  it('leaves out a whole contest with a masked count, special primaries, other stages and dates', async () => {
    expect(await skips('AK')).toEqual({
      masked: 2,
      special_primary: 1,
      stage: 1,
      date_not_listed: 1,
    });
  });

  it("reads South Carolina's spare count column and its runoff as a primary runoff", async () => {
    const carolina = await readAsMedsl(PRIMARY_CSV, 'SC');
    expect(
      rowsOnly(carolina).map((row) => [row.candidate, row.stage, row.date, row.votes, row.mode]),
    ).toEqual([
      ['FIXTURE KILO', 'PRI', '2018-06-12', 12, 'ABSENTEE'],
      ['FIXTURE LIMA', 'PRI RUNOFF', '2018-06-26', 7, 'TOTAL'],
    ]);
    // A row with no count in either column is left out.
    expect(await skips('SC')).toEqual({ bad_votes: 1 });
  });

  it('a held state gives no row and makes no request', async () => {
    expect(await readAsMedsl(PRIMARY_CSV, 'AZ')).toEqual([]);
    const { ctx, fetcher } = scriptedRun(() => zipAnswer(PRIMARY_CSV));
    expect(await loadMedslPrimary2018(ctx, 'AZ', FIXTURE_RELEASE)).toEqual({
      status: 'not_found',
      datasetId: 'medsl-primary-precinct-2018',
      detail: 'file_date',
    });
    expect(fetcher.requests).toEqual([]);
  });

  it('a file without a needed column fails with the missing columns named', async () => {
    const cut = PRIMARY_CSV.replace('party_simplified,', 'party_other,');
    await expect(readAsMedsl(cut, 'AK')).rejects.toMatchObject({
      name: 'MedslHeaderError',
      missing: ['party_simplified'],
    });
  });
});

describe('loadMedslPrimary2018', () => {
  it('downloads the pinned file once and reads it when its CSV has the release MD5', async () => {
    const { ctx, fetcher, bucket } = scriptedRun((url) =>
      url === PRIMARY_URL ? zipAnswer(PRIMARY_CSV) : undefined,
    );
    const source = await loadMedslPrimary2018(ctx, 'AK', FIXTURE_RELEASE);
    expect(source).toMatchObject({
      status: 'ok',
      datasetId: 'medsl-primary-precinct-2018',
      edition: '2021-04-26',
      sourceUrl: primarySourceUrl(MEDSL_PRIMARY_2018),
    });
    if (source.status !== 'ok') throw new Error('not read');
    const rows = rowsOnly(await collect(readMedslRows(source.lines(), 'AK', 2018)));
    expect(rows).toHaveLength(4);
    // A second state of the same run reads the stored file without another request.
    const second = await loadMedslPrimary2018(ctx, 'SC', FIXTURE_RELEASE);
    expect(second.status).toBe('ok');
    expect(fetcher.requests.map((request) => request.url)).toEqual([PRIMARY_URL]);
    expect(await bucket.head(PRIMARY_KEY)).not.toBeNull();
    expect(datasetEntry(ctx, 'medsl-primary-precinct-2018', '2021-04-26').source_url).toBe(
      primarySourceUrl(MEDSL_PRIMARY_2018),
    );
  });

  it('a file whose CSV has another MD5 is deleted and waits for a seed', async () => {
    const { ctx, bucket } = scriptedRun((url) =>
      url === PRIMARY_URL ? zipAnswer(`${PRIMARY_CSV}changed\n`) : undefined,
    );
    const source = await loadMedslPrimary2018(ctx, 'AK', FIXTURE_RELEASE);
    expect(source).toMatchObject({ status: 'needs_seed' });
    expect(source.status !== 'ok' && source.detail.startsWith('file_differs;')).toBe(true);
    expect(await bucket.head(PRIMARY_KEY)).toBeNull();
  });

  it('a failed request is failed with its reason', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'error', status: 500, reason: 'http_status' }));
    const source = await loadMedslPrimary2018(ctx, 'AK', FIXTURE_RELEASE);
    expect(source).toMatchObject({ status: 'failed' });
    expect(source.status !== 'ok' && source.detail.startsWith('http_status;')).toBe(true);
  });
});

/** Stores the local fixture as the owner's seed would, with its edition record. */
async function seedLocal(
  bucket: ReturnType<typeof scriptedRun>['bucket'],
  text: string,
): Promise<MedslLocalRelease> {
  const release = MEDSL_LOCAL_2018;
  const written = await bucket.putBytes(
    bucketKeys.dataset(release.datasetId, release.edition, release.file),
    Buffer.from(text),
    'application/octet-stream',
  );
  await bucket.putJson(
    bucketKeys.dataset(release.datasetId, release.edition, EDITION_RECORD_FILE),
    {
      dataset: release.datasetId,
      edition: release.edition,
      downloaded_on: '2026-12-14',
      source_url: release.sourceUrl,
      seeded: true,
      files: [
        {
          name: release.file,
          url: null,
          sha256: written.sha256,
          bytes: written.bytes,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
  return { ...release, sha256: written.sha256, bytes: written.bytes };
}

describe('loadMedslLocal2018', () => {
  it('without a seeded file it waits for the seed and requests nothing', async () => {
    const { ctx, fetcher } = scriptedRun(() => undefined);
    const source = await loadMedslLocal2018(ctx, 'AL');
    expect(source).toMatchObject({ status: 'needs_seed', datasetId: 'medsl-local-precinct-2018' });
    expect(source.status !== 'ok' && source.detail.startsWith('guestbook;')).toBe(true);
    expect(fetcher.requests).toEqual([]);
  });

  it("reads the seeded file's rows of the state only, through the LOCAL reader", async () => {
    const { ctx, bucket, fetcher } = scriptedRun(() => undefined);
    const release = await seedLocal(bucket, LOCAL_CSV);
    const source = await loadMedslLocal2018(ctx, 'AL', release);
    expect(source).toMatchObject({
      status: 'ok',
      edition: '2022-11-03',
      sourceUrl: 'https://doi.org/10.7910/DVN/CHYXUP',
    });
    if (source.status !== 'ok') throw new Error('not read');
    const lines = await collect(source.lines());
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe(LOCAL_CSV.split('\n')[0]);
    const rows = (await collect(readMedslLocalRows(source.lines(), 'AL'))).filter(
      (item): item is MedslLocalRow => !('skip' in item),
    );
    expect(rows.map((row) => [row.office, row.candidate, row.votes, row.special])).toEqual([
      ['COUNTY SHERIFF', 'OVER VOTES', 0, false],
      ['COUNTY SHERIFF', 'FIXTURE OSCAR', 166, false],
      ['COUNTY SHERIFF', 'FIXTURE PAPA', 120, false],
    ]);
    expect(rows[0]).toMatchObject({
      stage: 'GEN',
      date: '2018-11-06',
      magnitude: 1,
      dataverse: 'LOCAL',
      countyFips: '01105',
    });
    // The federal, statewide and legislative reader takes the same lines without a header error.
    expect(await collect(readMedslRows(source.lines(), 'AL', 2018))).toHaveLength(3);
    expect(datasetEntry(ctx, 'medsl-local-precinct-2018', '2022-11-03').edition).toBe('2022-11-03');
    expect(fetcher.requests).toEqual([]);
  });

  it('a seeded file that is not the release is not read', async () => {
    const { ctx, bucket } = scriptedRun(() => undefined);
    await seedLocal(bucket, LOCAL_CSV);
    const source = await loadMedslLocal2018(ctx, 'AL');
    expect(source).toMatchObject({ status: 'needs_seed' });
    expect(source.status !== 'ok' && source.detail.startsWith('file_differs;')).toBe(true);
  });

  it('a state the file has no rows of is not found', async () => {
    const { ctx } = scriptedRun(() => undefined);
    expect(await loadMedslLocal2018(ctx, 'AK')).toEqual({
      status: 'not_found',
      datasetId: 'medsl-local-precinct-2018',
      detail: 'no_rows',
    });
  });
});

describe('loadMedslHistorySources', () => {
  it('adds the 2018 sources only to a history from 2018 or earlier', async () => {
    const { ctx, fetcher } = scriptedRun(() => undefined);
    expect(await loadMedslHistorySources(ctx, 'AL', 2019)).toEqual([]);
    const sources = await loadMedslHistorySources(ctx, 'AL', 2018);
    expect(sources.map((source) => [source.datasetId, source.status])).toEqual([
      ['medsl-primary-precinct-2018', 'not_found'],
      ['medsl-local-precinct-2018', 'needs_seed'],
    ]);
    expect(fetcher.requests).toEqual([]);
  });
});

/** A made-up result row; only the key, certification and source differ between cases. */
function result(sourceKey: string, certified: boolean, sourceUrl: string): BResult {
  return {
    source_key: sourceKey,
    office_key: sourceKey.split('|')[0] ?? 'ak-fixture-office',
    election_key: null,
    election_date: '2018-08-21',
    kind: 'primary',
    party: 'democratic',
    turnout_class: 'primary',
    total_votes: 100,
    winner_votes: 60,
    margin_votes: 20,
    contested: true,
    candidates: [{ name: 'Fixture Alpha', party: 'democratic', votes: 60, winner: true }],
    certified,
    source_url: sourceUrl,
    checked_at: '2026-12-14T12:00:00.000Z',
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
  };
}

describe('officialFirst', () => {
  const COVERED = 'ak-fixture-house|2018-08-21|primary|democratic';
  const OTHER = 'ak-fixture-senate|2018-08-21|primary|democratic';
  const MEDSL = primarySourceUrl(MEDSL_PRIMARY_2018);
  const OFFICIAL = 'https://example.test/ak/results/2018-primary';

  it('a contest an official certified archive covers is not taken from MEDSL', () => {
    const medsl = [result(COVERED, true, MEDSL), result(OTHER, true, MEDSL)];
    const { rows, covered } = officialFirst(medsl, [result(COVERED, true, OFFICIAL)]);
    expect(rows.map((row) => row.source_key)).toEqual([OTHER]);
    expect(covered).toBe(1);
  });

  it('an uncertified official row covers nothing', () => {
    const medsl = [result(COVERED, true, MEDSL)];
    expect(officialFirst(medsl, [result(COVERED, false, OFFICIAL)])).toEqual({
      rows: medsl,
      covered: 0,
    });
  });
});

describe('splitCsvLine', () => {
  it('splits bare and quoted fields, with doubled quotes and empty fields', () => {
    expect(splitCsvLine('a,"b, c","say ""hi""",,')).toEqual(['a', 'b, c', 'say "hi"', '', '']);
    expect(splitCsvLine('"",x')).toEqual(['', 'x']);
  });

  it('refuses a quoted field that is not closed or not followed by a comma', () => {
    expect(splitCsvLine('a,"b')).toBeNull();
    expect(splitCsvLine('a,"b"c')).toBeNull();
  });
});

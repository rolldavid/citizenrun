import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import {
  INDIV_URL_2022,
  INDIV_URL_2024,
  INDIV_URL_2026,
  LAST_MODIFIED,
  MARKERS,
  fixtureEmployer,
  fixtureLawFirm,
  fixtureOccupation,
  fixtureRun,
  indivText,
} from './__fixtures__/federal/zz-federal.fixtures.ts';
import type { FixtureHeadAnswer, IndivRow } from './__fixtures__/federal/zz-federal.fixtures.ts';
import {
  CATEGORY_CURSOR_KEY,
  categoryPartialsKey,
  readCategoryCursor,
  readPartials,
  writeCategoryCursor,
  writePartials,
} from './partials.ts';
import type { PartialLine } from './partials.ts';
import { writeBulkGiftFigures } from './reports.ts';
import {
  CATEGORY_READER_VERSION,
  DONOR_COUNT_RULE_VERSION,
  IndivHeadError,
  UnknownTransactionTypesError,
  categoryRuleVersion,
  runBulkPass,
} from './stream.ts';

const INDIV_URL_2024 = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip';

const CAMPAIGN = 'C99999101';
const PAC = 'C99999201';
const FILE = 1_900_101;

let files: CategoryFiles;

beforeAll(async () => {
  files = await loadCategoryFiles();
});

function row(person: number, overrides: Partial<IndivRow> = {}): IndivRow {
  return {
    cmte: CAMPAIGN,
    type: '15',
    person,
    employer: fixtureEmployer(person),
    occupation: fixtureOccupation(person),
    dollars: 100,
    fileNum: FILE,
    ...overrides,
  };
}

async function runOn(
  bucket: MemoryBucket,
  rows: readonly IndivRow[],
  opts: { ifChanged?: boolean; dryRun?: boolean; lastModified?: string } = {},
) {
  const run = await fixtureRun(bucket, {
    indiv: new Map([
      [INDIV_URL_2026, { text: indivText(rows), lastModified: opts.lastModified ?? LAST_MODIFIED }],
    ]),
  });
  const report = await runBulkPass(run.ctx, {
    cycle: 2026,
    ifChanged: opts.ifChanged ?? false,
    dryRun: opts.dryRun ?? false,
    files,
  });
  return { report, requests: run.requests };
}

function cellsOf(lines: readonly PartialLine[]) {
  return lines.filter((line) => line.kind === 'cell');
}

/** Every stored object as text, gzip bodies unpacked. */
async function storedTexts(bucket: MemoryBucket, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (const key of bucket.keys().filter((candidate) => candidate.startsWith(prefix))) {
    const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
    out.push(key.endsWith('.gz') ? gunzipSync(bytes).toString('utf8') : bytes.toString('utf8'));
  }
  return out;
}

describe('the bulk pass', () => {
  it('rows of an excluded type are skipped', async () => {
    const bucket = createMemoryBucket();
    const { report } = await runOn(bucket, [
      row(1),
      row(2, { type: '22Y', dollars: -50 }),
      row(3, { type: '24T', dollars: 900 }),
      row(4, { memo: true, dollars: 700 }),
    ]);
    expect(report.counts).toEqual({
      rows: 4,
      memoSkipped: 1,
      noCommittee: 0,
      excludedRows: 2,
      unknownRows: 0,
      unknownCents: 0,
      keptRows: 1,
      keptCents: 10_000,
    });
    const cells = cellsOf(await readPartials(bucket, 2026, CAMPAIGN));
    expect(cells.map((line) => line.cents)).toEqual([10_000]);
  });

  it('an unknown type above 0.1% fails the pass', async () => {
    const bucket = createMemoryBucket();
    await expect(
      runOn(bucket, [row(1, { dollars: 1_000 }), row(2, { type: '99', dollars: 5 })]),
    ).rejects.toBeInstanceOf(UnknownTransactionTypesError);
    expect(bucket.keys()).toEqual([]);
    // At or under 0.1% the unknown rows are counted and skipped.
    const { report } = await runOn(bucket, [
      row(1, { dollars: 100_000 }),
      row(2, { type: '99', dollars: 100 }),
    ]);
    expect(report.counts?.unknownRows).toBe(1);
    expect(report.counts?.keptCents).toBe(10_000_000);
  });

  it('two rows of one contributor count once', async () => {
    const bucket = createMemoryBucket();
    // Person 1 gives twice to the PAC, as a retiree; persons 1 to 5 give to the campaign through
    // a law firm employer the rules decide.
    await runOn(bucket, [
      row(1, { cmte: PAC, employer: null, occupation: 'RETIRED' }),
      row(1, { cmte: PAC, employer: null, occupation: 'RETIRED', dollars: 50 }),
      ...[1, 2, 3, 4, 5].map((n) => row(n, { employer: fixtureLawFirm(n) })),
    ]);
    const pac = cellsOf(await readPartials(bucket, 2026, PAC));
    expect(pac).toEqual([
      {
        kind: 'cell',
        source: 'bulk:2026-12-14',
        file_num: FILE,
        code: 'st-retired',
        cents: 15_000,
        rule_cents: 15_000,
        model_cents: 0,
        bound: 1,
      },
    ]);
    const campaign = await readPartials(bucket, 2026, CAMPAIGN);
    expect(cellsOf(campaign)).toEqual([
      expect.objectContaining({ code: 'naics-5411', cents: 50_000, bound: 5 }),
    ]);
    expect(campaign).toContainEqual({ kind: 'subject', source: 'bulk:2026-12-14', bound: 5 });
    const cursor = await readCategoryCursor(bucket);
    expect(cursor.indiv['2026']).toEqual({
      last_modified: LAST_MODIFIED,
      edition: '2026-12-14',
      streamed_at: '2026-12-15T13:07:00.000Z',
      file_numbers: [FILE],
      content_length: expect.any(Number),
      rule_version: categoryRuleVersion(files),
      donor_count_version: DONOR_COUNT_RULE_VERSION,
    });
  });

  it('if-changed with the same Last-Modified reads nothing', async () => {
    const bucket = createMemoryBucket();
    await runOn(bucket, [row(1)]);
    const before = new Map(
      await Promise.all(
        bucket.keys().map(async (key) => [key, await bucket.getBytes(key)] as const),
      ),
    );
    const { report, requests } = await runOn(bucket, [row(1), row(2)], { ifChanged: true });
    expect(report.changed).toBe(false);
    expect(requests).toEqual([`HEAD ${INDIV_URL_2026}`]);
    expect(
      new Map(
        await Promise.all(
          bucket.keys().map(async (key) => [key, await bucket.getBytes(key)] as const),
        ),
      ),
    ).toEqual(before);
    // A new Last-Modified streams the file again.
    const again = await runOn(bucket, [row(1), row(2)], {
      ifChanged: true,
      lastModified: 'Tue, 15 Dec 2026 06:00:00 GMT',
    });
    expect(again.report.changed).toBe(true);
    expect(again.requests).toEqual([`HEAD ${INDIV_URL_2026}`, `GET ${INDIV_URL_2026}`]);
    expect((await readCategoryCursor(bucket)).indiv['2026']?.edition).toBe('2026-12-15');
    const lines = await readPartials(bucket, 2026, CAMPAIGN);
    expect(new Set(lines.map((line) => line.source))).toEqual(new Set(['bulk:2026-12-15']));
  });

  it('a dry run streams and writes nothing', async () => {
    const bucket = createMemoryBucket();
    const { report, requests } = await runOn(bucket, [row(1), row(2)], { dryRun: true });
    expect(report.changed).toBe(true);
    expect(report.counts?.keptRows).toBe(2);
    expect(requests).toEqual([`HEAD ${INDIV_URL_2026}`, `GET ${INDIV_URL_2026}`]);
    expect(bucket.keys()).toEqual([]);
  });

  it('a new edition keeps the electronic filings it does not cover', async () => {
    const bucket = createMemoryBucket();
    await runOn(bucket, [row(1)]);
    const key = categoryPartialsKey(2026, CAMPAIGN);
    const efile: PartialLine[] = [
      {
        kind: 'filing',
        source: 'efile:1900500',
        file_num: 1_900_500,
        bound: 1,
        amends: null,
        coverage_from: null,
        coverage_through: null,
      },
      {
        kind: 'filing',
        source: `efile:${String(FILE)}`,
        file_num: FILE,
        bound: 1,
        amends: null,
        coverage_from: null,
        coverage_through: null,
      },
    ];
    await writePartials(bucket, 2026, CAMPAIGN, [
      ...(await readPartials(bucket, 2026, CAMPAIGN)),
      ...efile,
    ]);
    await runOn(bucket, [row(1), row(2)], { lastModified: 'Tue, 15 Dec 2026 06:00:00 GMT' });
    const sources = new Set(
      (await readPartials(bucket, 2026, CAMPAIGN)).map((line) => line.source),
    );
    expect(sources).toEqual(new Set(['bulk:2026-12-15', 'efile:1900500']));
    expect(bucket.keys()).toContain(key);
  });

  it('no partial line holds a name, employer or occupation', async () => {
    const bucket = createMemoryBucket();
    await runOn(bucket, [
      ...[1, 2, 3, 4, 5, 6].map((n) => row(n)),
      ...[7, 8].map((n) => row(n, { occupation: 'RETIRED', employer: null })),
    ]);
    const texts = [
      ...(await storedTexts(bucket, 'funding-private/categories/partials/')),
      ...(await storedTexts(bucket, CATEGORY_CURSOR_KEY)),
    ];
    expect(texts.length).toBeGreaterThan(1);
    for (const text of texts) {
      for (const marker of MARKERS) expect(text).not.toContain(marker);
    }
  });

  it('skips a 404 on an unpublished future cycle while still throwing on a current cycle 404', async () => {
    const bucket = createMemoryBucket();
    const run = await fixtureRun(bucket, { indiv: new Map() });
    const skipped = await runBulkPass(run.ctx, {
      cycle: 2028,
      ifChanged: true,
      dryRun: false,
      files,
    });
    expect(skipped).toEqual({
      cycle: 2028,
      changed: false,
      edition: null,
      dryRun: false,
      counts: null,
      committees: 0,
      files: 0,
      classifier: null,
    });
    await expect(
      runBulkPass(run.ctx, { cycle: 2026, ifChanged: true, dryRun: false, files }),
    ).rejects.toBeInstanceOf(IndivHeadError);
  });

  it('re-reads a closed period when gift-figures or current donor-count version is missing, and skips once both exist', async () => {
    const bucket = createMemoryBucket();
    const run2024 = async (ifChanged: boolean) => {
      const run = await fixtureRun(bucket, {
        indiv: new Map([
          [INDIV_URL_2024, { text: indivText([row(1)]), lastModified: LAST_MODIFIED }],
        ]),
      });
      const report = await runBulkPass(run.ctx, {
        cycle: 2024,
        ifChanged,
        dryRun: false,
        files,
      });
      return { report, requests: run.requests };
    };

    // Initial pass writes partials and cursor (with current donor_count_version) but no gift-figures file yet.
    const first = await run2024(false);
    expect(first.report.changed).toBe(true);

    // Same Last-Modified on a closed period, but gift-figures-2024.json is missing -> must re-read.
    const missingGifts = await run2024(true);
    expect(missingGifts.report.changed).toBe(true);
    expect(missingGifts.requests).toEqual([`HEAD ${INDIV_URL_2024}`, `GET ${INDIV_URL_2024}`]);

    // Write gift-figures-2024.json, then downgrade donor_count_version to simulate legacy name+zip partials -> must re-read.
    await writeBulkGiftFigures(bucket, {
      version: 1,
      cycle: 2024,
      edition: '2026-12-14',
      streamed_at: '2026-12-15T13:07:00.000Z',
      figures: {},
    });
    const cursor = await readCategoryCursor(bucket);
    const held2024 = cursor.indiv['2024'];
    if (held2024 === undefined) throw new Error('expected 2024 cursor');
    await writeCategoryCursor(bucket, {
      ...cursor,
      indiv: {
        ...cursor.indiv,
        '2024': { ...held2024, donor_count_version: 1 },
      },
    });
    const olderDonorCount = await run2024(true);
    expect(olderDonorCount.report.changed).toBe(true);
    expect(olderDonorCount.requests).toEqual([`HEAD ${INDIV_URL_2024}`, `GET ${INDIV_URL_2024}`]);
    expect((await readCategoryCursor(bucket)).indiv['2024']?.donor_count_version).toBe(
      DONOR_COUNT_RULE_VERSION,
    );

    // Now both gift-figures-2024.json and current donor_count_version are present -> skips cleanly.
    const unchanged = await run2024(true);
    expect(unchanged.report.changed).toBe(false);
    expect(unchanged.requests).toEqual([`HEAD ${INDIV_URL_2024}`]);
  });
});

const INDIV_24_INSERT = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_insert.zip';
const INDIV_24_DELETE = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_delete.zip';
const INDIV_22_INSERT = 'https://www.fec.gov/files/bulk-downloads/2022/indiv22_insert.zip';
const INDIV_22_DELETE = 'https://www.fec.gov/files/bulk-downloads/2022/indiv22_delete.zip';
const NEXT_LAST_MODIFIED = 'Tue, 15 Dec 2026 06:00:00 GMT';

async function runCycle(
  bucket: MemoryBucket,
  opts: {
    cycle: number;
    url: string;
    rows: readonly IndivRow[];
    ifChanged?: boolean;
    lastModified?: string;
    contentLength?: number | null;
    head?: ReadonlyMap<string, FixtureHeadAnswer>;
    categoryFiles?: CategoryFiles;
    readerVersion?: number;
  },
) {
  const run = await fixtureRun(bucket, {
    indiv: new Map([
      [
        opts.url,
        {
          text: indivText(opts.rows),
          lastModified: opts.lastModified ?? LAST_MODIFIED,
          ...(opts.contentLength === undefined ? {} : { contentLength: opts.contentLength }),
        },
      ],
    ]),
    ...(opts.head === undefined ? {} : { head: opts.head }),
  });
  const report = await runBulkPass(run.ctx, {
    cycle: opts.cycle,
    ifChanged: opts.ifChanged ?? true,
    dryRun: false,
    files: opts.categoryFiles ?? files,
    ...(opts.readerVersion === undefined ? {} : { readerVersion: opts.readerVersion }),
  });
  if (report.changed && report.giftFigures !== undefined) {
    await writeBulkGiftFigures(bucket, {
      version: 1,
      cycle: opts.cycle,
      edition: report.edition,
      streamed_at: '2026-12-15T13:07:00.000Z',
      figures: Object.fromEntries(report.giftFigures),
    });
  }
  return { report, requests: run.requests };
}

describe('closed-cycle FEC change detection in runBulkPass', () => {
  it('skips streaming a closed cycle when Last-Modified restamps but insert and delete zips are <= 192 bytes', async () => {
    const bucket = createMemoryBucket();
    const initial = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: false,
    });
    expect(initial.report.changed).toBe(true);

    const skipped = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 128 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 192 }],
      ]),
    });
    expect(skipped.report.changed).toBe(false);
    expect(skipped.requests).toEqual([
      `HEAD ${INDIV_URL_2024}`,
      `HEAD ${INDIV_24_INSERT}`,
      `HEAD ${INDIV_24_DELETE}`,
    ]);
  });

  it('skips a closed cycle when stored content_length was not recorded yet and both change zips are <= 192 bytes', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: false,
    });
    const cursor = await readCategoryCursor(bucket);
    const held = cursor.indiv['2024'];
    if (held === undefined) throw new Error('expected 2024 cursor');
    await writeCategoryCursor(bucket, {
      ...cursor,
      indiv: {
        ...cursor.indiv,
        '2024': { ...held, content_length: null },
      },
    });

    const skipped = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 160 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 160 }],
      ]),
    });
    expect(skipped.report.changed).toBe(false);
    expect(skipped.requests).toEqual([
      `HEAD ${INDIV_URL_2024}`,
      `HEAD ${INDIV_24_INSERT}`,
      `HEAD ${INDIV_24_DELETE}`,
    ]);
  });

  it('streams a closed cycle when either insert or delete change zip exceeds 192 bytes', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: false,
    });

    const onInsert = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 193 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 128 }],
      ]),
    });
    expect(onInsert.report.changed).toBe(true);
    expect(onInsert.requests).toEqual([
      `HEAD ${INDIV_URL_2024}`,
      `HEAD ${INDIV_24_INSERT}`,
      `HEAD ${INDIV_24_DELETE}`,
      `GET ${INDIV_URL_2024}`,
    ]);

    const onDelete = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: 'Wed, 16 Dec 2026 06:00:00 GMT',
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 128 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 512 }],
      ]),
    });
    expect(onDelete.report.changed).toBe(true);
    expect(onDelete.requests).toEqual([
      `HEAD ${INDIV_URL_2024}`,
      `HEAD ${INDIV_24_INSERT}`,
      `HEAD ${INDIV_24_DELETE}`,
      `GET ${INDIV_URL_2024}`,
    ]);
  });

  it('uses Content-Length comparison when change zips return 404 (e.g. 2022)', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2022,
      url: INDIV_URL_2022,
      rows: [row(1)],
      ifChanged: false,
      contentLength: 500_000,
    });

    // Change files return 404, indiv22.zip Content-Length unchanged -> skip.
    const unchanged = await runCycle(bucket, {
      cycle: 2022,
      url: INDIV_URL_2022,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      contentLength: 500_000,
    });
    expect(unchanged.report.changed).toBe(false);
    expect(unchanged.requests).toEqual([
      `HEAD ${INDIV_URL_2022}`,
      `HEAD ${INDIV_22_INSERT}`,
      `HEAD ${INDIV_22_DELETE}`,
    ]);

    // indiv22.zip Content-Length grew -> stream full archive.
    const grown = await runCycle(bucket, {
      cycle: 2022,
      url: INDIV_URL_2022,
      rows: [row(1), row(2)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      contentLength: 505_000,
    });
    expect(grown.report.changed).toBe(true);
    expect(grown.requests).toEqual([`HEAD ${INDIV_URL_2022}`, `GET ${INDIV_URL_2022}`]);
  });

  it('forces a full re-read on rule/category version change even when change zips are empty', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: false,
    });

    const updatedFiles: CategoryFiles = {
      ...files,
      rules: {
        ...files.rules,
        uninformative: [...files.rules.uninformative, 'FIXTURE EXTRA TOKEN'],
      },
    };
    const rerun = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 128 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 128 }],
      ]),
      categoryFiles: updatedFiles,
    });
    expect(rerun.report.changed).toBe(true);
    expect(rerun.requests).toEqual([`HEAD ${INDIV_URL_2024}`, `GET ${INDIV_URL_2024}`]);
    expect((await readCategoryCursor(bucket)).indiv['2024']?.rule_version).toBe(
      categoryRuleVersion(updatedFiles),
    );

    // Raising the code readerVersion also changes the fingerprint and forces a re-read.
    const nextReaderVersion = CATEGORY_READER_VERSION + 1;
    expect(categoryRuleVersion(updatedFiles, nextReaderVersion)).not.toBe(
      categoryRuleVersion(updatedFiles),
    );
    const codeBumped = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 200, contentLength: 128 }],
        [INDIV_24_DELETE, { status: 200, contentLength: 128 }],
      ]),
      categoryFiles: updatedFiles,
      readerVersion: nextReaderVersion,
    });
    expect(codeBumped.report.changed).toBe(true);
    expect(codeBumped.requests).toEqual([`HEAD ${INDIV_URL_2024}`, `GET ${INDIV_URL_2024}`]);
    expect((await readCategoryCursor(bucket)).indiv['2024']?.rule_version).toBe(
      categoryRuleVersion(updatedFiles, nextReaderVersion),
    );
  });

  it('falls back to streaming on a HEAD error for change zips', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: false,
    });

    const fallback = await runCycle(bucket, {
      cycle: 2024,
      url: INDIV_URL_2024,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
      head: new Map<string, FixtureHeadAnswer>([
        [INDIV_24_INSERT, { status: 503, reason: 'http_status' }],
        [INDIV_24_DELETE, { status: 200, contentLength: 128 }],
      ]),
    });
    expect(fallback.report.changed).toBe(true);
    expect(fallback.requests).toEqual([
      `HEAD ${INDIV_URL_2024}`,
      `HEAD ${INDIV_24_INSERT}`,
      `HEAD ${INDIV_24_DELETE}`,
      `GET ${INDIV_URL_2024}`,
    ]);
  });

  it('uses normal Last-Modified behavior on the current (open) cycle without checking change zips', async () => {
    const bucket = createMemoryBucket();
    await runCycle(bucket, {
      cycle: 2026,
      url: INDIV_URL_2026,
      rows: [row(1)],
      ifChanged: false,
    });

    const rerun = await runCycle(bucket, {
      cycle: 2026,
      url: INDIV_URL_2026,
      rows: [row(1)],
      ifChanged: true,
      lastModified: NEXT_LAST_MODIFIED,
    });
    expect(rerun.report.changed).toBe(true);
    expect(rerun.requests).toEqual([`HEAD ${INDIV_URL_2026}`, `GET ${INDIV_URL_2026}`]);
  });
});

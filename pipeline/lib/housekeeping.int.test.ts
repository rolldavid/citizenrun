import { createHash } from 'node:crypto';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureRows, fundingFiles, writeStageOutput } from '../money/bundle-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  bucketKeys,
  createDataBucket,
  equalTreatmentKey,
  recordsStateKey,
  versionMapKey,
} from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import type { FundingFiles } from './data-files-funding.ts';
import { EDITION_RECORD_FILE } from '../sources/dataset.ts';
import {
  EDITION_RECORD,
  HousekeepingGuardError,
  HousekeepingRowError,
  PagesNamedSchema,
  housekeeping,
  isKept,
  recordsKeepSet,
  yearEditionDatasets,
} from './housekeeping.ts';
import { encodeNdjsonGz } from './ndjson.ts';

const NOW = new Date('2026-11-16T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function put(bucket: DataBucket, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await bucket.putBytes(key, Buffer.from('x'), 'application/octet-stream');
  }
}

/** Writes each key, an edition record of a fetched (not seeded) edition where the key names one. */
async function putEditions(bucket: DataBucket, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const record = key.endsWith(`/${EDITION_RECORD_FILE}`);
    await bucket.putBytes(
      key,
      Buffer.from(record ? JSON.stringify({ seeded: false }) : 'x'),
      record ? 'application/json' : 'application/octet-stream',
    );
  }
}

const MONEY_VERSION = '20261127T120000Z-money';

/** Publishes a money bundle whose money_scopes row loads the cycles 2024 and 2026, with its pointer. */
async function publishMoney(bucket: DataBucket): Promise<void> {
  const bytes = encodeNdjsonGz(fixtureRows('pass', 'money_scopes'));
  await bucket.putBytes(
    bucketKeys.bundleFile(MONEY_VERSION, 'money_scopes.ndjson.gz'),
    bytes,
    'application/gzip',
  );
  const manifest: KindManifest = {
    format: 'citizenrun-bundle',
    kind: 'money',
    version: MONEY_VERSION,
    schema_version: 1,
    schema_revision: 6,
    created_at: '2026-11-27T12:00:00.000Z',
    git_sha: 'a'.repeat(40),
    scopes: ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files: [
      {
        name: 'money_scopes',
        part: '',
        path: 'money_scopes.ndjson.gz',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
        rows: 1,
      },
    ],
    datasets: {},
    checks: [],
    reports_path: null,
    attribution_path: null,
  };
  await bucket.putJson(
    bucketKeys.bundleFile(MONEY_VERSION, 'manifest.json'),
    manifest,
    KindManifestSchema,
  );
  await bucket.putJson(
    'bundles/index/money.json',
    {
      kind: 'money',
      version: MONEY_VERSION,
      manifest: `bundles/${MONEY_VERSION}/manifest.json`,
      published_at: '2026-11-27T12:00:00.000Z',
    },
    KindPointerSchema,
  );
}

const NAMED_HASH = hash('fixture named page');
const UNNAMED_HASH = hash('fixture unnamed page');

/** A groups file whose one member's own words are saved as NAMED_HASH. */
function namingFiles(): FundingFiles {
  return fundingFiles({
    groups: [
      {
        group: 'group:fixture-group',
        name: 'Fixture Group',
        decided_on: '2026-11-01',
        excluded_facts: [],
        members: [
          {
            entity: 'fec:C99999101',
            evidence: 'own_words',
            cycle: null,
            source_url: null,
            quote: 'Fixture quote.',
            quote_url: 'https://www.example.org/fixture',
            read_on: '2026-11-01',
            saved_copy_sha256: NAMED_HASH,
          },
        ],
      },
    ],
  });
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

beforeEach(async () => {
  await resetStorage();
});

describe('housekeeping', () => {
  it('raw/filings older than 400 days by key date go', async () => {
    const { bucket } = await getTestBucket('data');
    const old = bucketKeys.rawFilings('ZZ', '2025-10-11', 'fixture-source', '120000', 'html');
    const kept = bucketKeys.rawFilings('ZZ', '2025-10-12', 'fixture-source', '120000', 'html');
    await put(bucket, [old, kept]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report.rawFilings).toBe(1);
    expect(await keysOf(bucket)).toEqual([kept]);
  });

  it('raw/fec-filings older than 7 days by LastModified go; labels and spike reports stay', async () => {
    const { bucket } = await getTestBucket('data');
    const raw = bucketKeys.rawFecFiling('C00797670', 2032495);
    const kept = [
      bucketKeys.labelFindings(hash('fixture text'), 'LA'),
      bucketKeys.labelsQueue(),
      bucketKeys.spikeReport('run-1', 'filings.csv'),
    ];
    await put(bucket, [raw, ...kept]);
    const uploaded = (await bucket.head(raw))?.lastModified ?? new Date();
    const six = await housekeeping(
      bucket,
      new Date(uploaded.getTime() + 6 * DAY_MS),
      captureLogger().log,
    );
    expect(six.rawFecFilings).toBe(0);
    expect(await keysOf(bucket)).toEqual([raw, ...kept].sort());
    const { log, lines } = captureLogger();
    const eight = await housekeeping(bucket, new Date(uploaded.getTime() + 8 * DAY_MS), log);
    expect(eight.rawFecFilings).toBe(1);
    expect(await keysOf(bucket)).toEqual([...kept].sort());
    const counted = lines.find((line) => line.parsed.event === 'housekeeping.raw_fec_filings');
    expect(counted?.parsed).toMatchObject({ deleted: 1 });
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('C00797670');
  });

  describe('raw/fec-filings the raw backfill has yet to consume stay past 7 days', () => {
    const C1 = 'C99999911';
    const C2 = 'C99999912';
    const C3 = 'C99999913';
    const raws = [
      bucketKeys.rawFecFiling(C1, 101),
      bucketKeys.rawFecFiling(C2, 102),
      bucketKeys.rawFecFiling(C3, 103),
    ];

    /** Runs housekeeping 8 days after the raw objects were stored. */
    async function eightDaysOn(bucket: DataBucket) {
      const uploaded = (await bucket.head(raws[0] ?? ''))?.lastModified ?? new Date();
      const { log, lines } = captureLogger();
      const report = await housekeeping(bucket, new Date(uploaded.getTime() + 8 * DAY_MS), log);
      const counted = lines.find((line) => line.parsed.event === 'housekeeping.raw_fec_filings');
      return { report, counted: counted?.parsed, logged: lines.map((line) => line.raw).join('\n') };
    }

    it("a journal entry's committee and the committees pending in the recorded place stay; a done one goes", async () => {
      const { bucket } = await getTestBucket('data');
      await put(bucket, raws);
      await put(bucket, [bucketKeys.rawBackfillEntry(C1)]);
      await bucket.putBytes(
        bucketKeys.fundingStateKey('raw-progress.json'),
        Buffer.from(
          JSON.stringify({
            version: 1,
            updated_at: '2026-12-15T12:00:00.000Z',
            sessions: [],
            cycles: {
              '2018': { done: [C3], pending: [C2] },
              '2026': { done: [C1, C3], pending: [] },
            },
          }),
        ),
        'application/json',
      );
      const { report, counted, logged } = await eightDaysOn(bucket);
      expect(report.rawFecFilings).toBe(1);
      expect(counted).toMatchObject({ deleted: 1, keptForBackfill: 2 });
      const left = await keysOf(bucket);
      expect(left).toContain(raws[0]);
      expect(left).toContain(raws[1]);
      expect(left).not.toContain(raws[2]);
      expect(logged).not.toContain(C2);
    });

    it('before the backfill records a place, a committee the raw output has not read for every cycle stays', async () => {
      const { bucket } = await getTestBucket('data');
      await put(bucket, raws);
      // C1 is read for both cycles; C2 only for 2026 (2024 unfetched); C3 for neither.
      await writeStageOutput(bucket, 's07-money-raw', {
        checks_2024: [
          { committeeId: C1, outcome: 'no_filings' },
          { committeeId: C2, outcome: 'unfetched' },
        ],
        checks_2026: [
          { committeeId: C1, outcome: 'reconciled' },
          { committeeId: C2, outcome: 'reconciled' },
        ],
        rows_2024: [],
        rows_2026: [],
      });
      const { report, counted } = await eightDaysOn(bucket);
      expect(report.rawFecFilings).toBe(1);
      expect(counted).toMatchObject({ deleted: 1, keptForBackfill: 2 });
      const left = await keysOf(bucket);
      expect(left).not.toContain(raws[0]);
      expect(left).toContain(raws[1]);
      expect(left).toContain(raws[2]);
    });

    it('a recorded place that cannot be read keeps every raw object', async () => {
      const { bucket } = await getTestBucket('data');
      await put(bucket, raws);
      await bucket.putBytes(
        bucketKeys.fundingStateKey('raw-progress.json'),
        Buffer.from('{"version":1,'),
        'application/json',
      );
      const { report, counted } = await eightDaysOn(bucket);
      expect(report.rawFecFilings).toBe(0);
      expect(counted).toMatchObject({ deleted: 0, keptForBackfill: 3 });
    });

    it('a backfill that is done keeps nothing past 7 days', async () => {
      const { bucket } = await getTestBucket('data');
      await put(bucket, raws);
      await bucket.putBytes(
        bucketKeys.fundingStateKey('raw-progress.json'),
        Buffer.from(
          JSON.stringify({
            version: 1,
            updated_at: '2026-12-15T12:00:00.000Z',
            sessions: [],
            cycles: { '2026': { done: [C1, C2, C3], pending: [] } },
          }),
        ),
        'application/json',
      );
      const { report } = await eightDaysOn(bucket);
      expect(report.rawFecFilings).toBe(3);
      expect((await keysOf(bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
    });
  });

  it('only the two newest editions stay', async () => {
    const { bucket } = await getTestBucket('data');
    await put(bucket, [
      'datasets/acs5/2018-2022/b01001.csv',
      'datasets/acs5/2018-2022/parsed.ndjson.gz',
      'datasets/acs5/2019-2023/b01001.csv',
      'datasets/acs5/2019-2023/parsed.ndjson.gz',
      'datasets/acs5/2020-2024/b01001.csv',
      'datasets/acs5/2020-2024/parsed.ndjson.gz',
      'datasets/tiger/2026/state.zip',
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report.datasets).toBe(2);
    expect(await keysOf(bucket)).toEqual([
      'datasets/acs5/2019-2023/b01001.csv',
      'datasets/acs5/2019-2023/parsed.ndjson.gz',
      'datasets/acs5/2020-2024/b01001.csv',
      'datasets/acs5/2020-2024/parsed.ndjson.gz',
      'datasets/tiger/2026/state.zip',
    ]);
  });

  it('a dataset with one file per FEC cycle keeps the two newest copies of each cycle file', async () => {
    const { bucket } = await getTestBucket('data');
    // Each cycle's file is stored under the edition of its own Last-Modified, so the closed cycles
    // sit in the oldest editions and the open ones are stored again on each change.
    const edition = (stamp: string, file: string) => [
      `datasets/fec-cm/${stamp}/${file}`,
      `datasets/fec-cm/${stamp}/${EDITION_RECORD_FILE}`,
    ];
    const kept = [
      ...edition('20190105T000000Z', 'cm18.zip'),
      ...edition('20210105T000000Z', 'cm20.zip'),
      ...edition('20230105T000000Z', 'cm22.zip'),
      ...edition('20261101T000000Z', 'cm24.zip'),
      ...edition('20261108T000000Z', 'cm24.zip'),
      ...edition('20261108T000001Z', 'cm26.zip'),
      ...edition('20261115T000000Z', 'cm26.zip'),
    ];
    const superseded = [
      ...edition('20261025T000000Z', 'cm24.zip'),
      ...edition('20261101T000001Z', 'cm26.zip'),
    ];
    await putEditions(bucket, [...kept, ...superseded]);
    const report = await housekeeping(bucket, NOW, captureLogger().log, {
      yearEditions: new Set(),
    });
    expect(report.datasets).toBe(4);
    expect(await keysOf(bucket)).toEqual([...kept].sort());
  });

  it('the State Auditor reports keep every year edition without the year-keyed list', async () => {
    const { bucket } = await getTestBucket('data');
    const years = ['2019', '2020', '2021', '2022', '2023'];
    const reports = years.flatMap((year) => [
      `datasets/mn-osa-special-district-finances/${year}/sdred_data_${year.slice(2)}.xlsx`,
      `datasets/mn-osa-special-district-finances/${year}/${EDITION_RECORD_FILE}`,
    ]);
    const cities = ['2021', '2022', '2023'].map(
      (year) => `datasets/mn-osa-city-finances/${year}/cired_${year.slice(2)}_data.xlsx`,
    );
    // A dataset whose editions hold the same file keeps two, as before.
    const same = ['2026-11-13', '2026-11-14', '2026-11-15'].map(
      (day) => `datasets/fixture-legislators/${day}/legislators-current.csv`,
    );
    await putEditions(bucket, [...reports, ...cities, ...same]);
    const { log, lines } = captureLogger();
    const report = await housekeeping(bucket, NOW, log, { yearEditions: new Set() });
    expect(report.datasets).toBe(1);
    expect(await keysOf(bucket)).toEqual([...reports, ...cities, ...same.slice(1)].sort());
    const kept = lines.find((line) => line.parsed.event === 'housekeeping.file_editions_kept');
    expect(kept?.parsed).toMatchObject({ kept: 4 });
  });

  it('neither the edition record nor a partial download keeps an edition', async () => {
    const { bucket } = await getTestBucket('data');
    const id = 'fixture-ward-layers';
    await putEditions(bucket, [
      `datasets/${id}/2026-11-01/city-a.geojson`,
      `datasets/${id}/2026-11-01/city-b.geojson.part-run-1`,
      `datasets/${id}/2026-11-01/${EDITION_RECORD_FILE}`,
      `datasets/${id}/2026-11-02/city-a.geojson`,
      `datasets/${id}/2026-11-03/city-a.geojson`,
      `datasets/${id}/2026-11-04/city-c.geojson`,
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log, {
      yearEditions: new Set(),
    });
    expect(report.datasets).toBe(3);
    expect(await keysOf(bucket)).toEqual([
      `datasets/${id}/2026-11-02/city-a.geojson`,
      `datasets/${id}/2026-11-03/city-a.geojson`,
      `datasets/${id}/2026-11-04/city-c.geojson`,
    ]);
  });

  it('every year edition of a year-keyed dataset stays, and a dated dataset keeps two', async () => {
    const { bucket } = await getTestBucket('data');
    const years = ['2018', '2020', '2022', '2024', '2026'];
    const pastLayers = years.map((year) => `datasets/tiger-cd-past/${year}/tl_${year}_us_cd.zip`);
    const payYears = years.map((year) => `datasets/ca-gcc/${year}/export.csv`);
    const plans = ['datasets/ncleg-district-plans/2020/congress-sl-2019-249.zip'];
    await put(bucket, [
      ...pastLayers,
      ...payYears,
      ...plans,
      'datasets/fec-weball/2026-11-01/weball26.zip',
      'datasets/fec-weball/2026-11-08/weball26.zip',
      'datasets/fec-weball/2026-11-15/weball26.zip',
      'datasets/fec-weball/2026-11-15/_edition.json',
      // A vintage keyed by year that is not a data year keeps two, as before.
      'datasets/tiger/2024/state.zip',
      'datasets/tiger/2025/state.zip',
      'datasets/tiger/2026/state.zip',
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report.datasets).toBe(2);
    expect(await keysOf(bucket)).toEqual(
      [
        ...pastLayers,
        ...payYears,
        ...plans,
        'datasets/fec-weball/2026-11-08/weball26.zip',
        'datasets/fec-weball/2026-11-15/_edition.json',
        'datasets/fec-weball/2026-11-15/weball26.zip',
        'datasets/tiger/2025/state.zip',
        'datasets/tiger/2026/state.zip',
      ].sort(),
    );
  });

  it('a year-keyed dataset keeps its non-year editions two by the same rule', async () => {
    const { bucket } = await getTestBucket('data');
    const id = 'socrata-pay-fixture';
    await put(bucket, [
      `datasets/${id}/2018/answer.json`,
      `datasets/${id}/2019/answer.json`,
      `datasets/${id}/current/answer.json`,
      `datasets/${id}/2026-01-01/answer.json`,
      `datasets/${id}/2026-02-01/answer.json`,
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log, {
      yearEditions: new Set([id]),
    });
    expect(report.datasets).toBe(1);
    expect(await keysOf(bucket)).toEqual([
      `datasets/${id}/2018/answer.json`,
      `datasets/${id}/2019/answer.json`,
      `datasets/${id}/2026-02-01/answer.json`,
      `datasets/${id}/current/answer.json`,
    ]);
    // Without the declaration the same bucket keeps only the two greatest editions.
    await housekeeping(bucket, NOW, captureLogger().log, { yearEditions: new Set() });
    expect(await keysOf(bucket)).toEqual([
      `datasets/${id}/2026-02-01/answer.json`,
      `datasets/${id}/current/answer.json`,
    ]);
  });

  it('the year-keyed datasets are the past layers, the plans and every pay register', () => {
    const ids = yearEditionDatasets();
    for (const id of [
      'tiger-cd-past',
      'tiger-sld-past',
      'ncleg-district-plans',
      'ca-gcc',
      'ca-gcc-raw-export',
      'fl-edr-county-salaries',
      'socrata-pay-datacambridgemagov-ixg8-tyau',
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    for (const id of ['tiger', 'acs5', 'fec-weball', 'house-fd']) {
      expect(ids.has(id), id).toBe(false);
    }
  });

  it('an edition datasets seed stored stays whatever its age', async () => {
    const { bucket } = await getTestBucket('data');
    expect(EDITION_RECORD).toBe(EDITION_RECORD_FILE);
    const record = (edition: string, seeded: boolean) =>
      JSON.stringify({
        dataset: 'fixture-pay',
        edition,
        downloaded_on: '2026-11-01',
        source_url: 'https://example.org/pay',
        seeded,
        files: [],
      });
    // One file name in every edition, so only the seeded rule keeps an older edition.
    await put(bucket, [
      'datasets/fixture-pay/2021/salaries.pdf',
      'datasets/fixture-pay/2022/salaries.pdf',
      'datasets/fixture-pay/2023/salaries.pdf',
      'datasets/fixture-pay/2024/salaries.pdf',
      'datasets/fixture-pay/2025/salaries.pdf',
    ]);
    for (const [edition, seeded] of [
      ['2021', false],
      ['2022', true],
      ['2024', true],
      ['2025', false],
    ] as const) {
      await bucket.putBytes(
        `datasets/fixture-pay/${edition}/${EDITION_RECORD_FILE}`,
        Buffer.from(record(edition, seeded)),
        'application/json',
      );
    }
    // A record that cannot be read may be a seeded one, so its edition stays too.
    await bucket.putBytes(
      `datasets/fixture-pay/2023/${EDITION_RECORD_FILE}`,
      Buffer.from('{not json'),
      'application/json',
    );
    await put(bucket, ['datasets/fixture-other/2019/a.csv', 'datasets/fixture-other/2020/a.csv']);
    await put(bucket, ['datasets/fixture-other/2021/a.csv']);
    const { log, lines } = captureLogger();
    const report = await housekeeping(bucket, NOW, log);
    expect(report.datasets).toBe(3);
    expect((await keysOf(bucket)).filter((key) => key.startsWith('datasets/'))).toEqual([
      'datasets/fixture-other/2020/a.csv',
      'datasets/fixture-other/2021/a.csv',
      'datasets/fixture-pay/2022/_edition.json',
      'datasets/fixture-pay/2022/salaries.pdf',
      'datasets/fixture-pay/2023/_edition.json',
      'datasets/fixture-pay/2023/salaries.pdf',
      'datasets/fixture-pay/2024/_edition.json',
      'datasets/fixture-pay/2024/salaries.pdf',
      'datasets/fixture-pay/2025/_edition.json',
      'datasets/fixture-pay/2025/salaries.pdf',
    ]);
    const kept = lines.find((line) => line.parsed.event === 'housekeeping.seeded_editions_kept');
    expect(kept?.parsed).toMatchObject({ kept: 2 });
  });

  it('old cache objects go', async () => {
    const { bucket } = await getTestBucket('data');
    const orphan = bucketKeys.rawCache(hash('orphan'), 'html');
    const orphanText = bucketKeys.textCache(hash('orphan text'));
    const referenced = bucketKeys.rawCache(hash('referenced'), 'pdf');
    const referencedText = bucketKeys.textCache(hash('referenced text'));
    await put(bucket, [orphan, orphanText, referenced, referencedText]);
    await bucket.putBytes(
      bucketKeys.pages('ZZ'),
      encodeNdjsonGz([
        { url_id: 1, raw_sha256: hash('referenced'), text_sha256: hash('referenced text') },
        { url_id: 2, raw_sha256: null, text_sha256: null },
      ]),
      'application/gzip',
    );
    const uploaded = (await bucket.head(orphan))?.lastModified ?? new Date();
    // 400 days after the upload nothing goes; 401 days after, the unreferenced objects go.
    const at400 = new Date(uploaded.getTime() + 400 * DAY_MS - 60_000);
    expect((await housekeeping(bucket, at400, captureLogger().log)).cache).toBe(0);
    const at401 = new Date(uploaded.getTime() + 401 * DAY_MS);
    const report = await housekeeping(bucket, at401, captureLogger().log);
    expect(report.cache).toBe(2);
    expect(await keysOf(bucket)).toEqual(
      [bucketKeys.pages('ZZ'), referenced, referencedText].sort(),
    );
  });

  it('ai batches older than 60 days go with their open marker', async () => {
    const { bucket } = await getTestBucket('data');
    const keys = [
      bucketKeys.aiBatchManifest('msgbatch_fixture'),
      bucketKeys.aiBatchResults('msgbatch_fixture'),
      bucketKeys.aiBatchOpen('msgbatch_fixture'),
    ];
    await put(bucket, keys);
    const uploaded = (await bucket.head(keys[0] ?? ''))?.lastModified ?? new Date();
    expect(
      (await housekeeping(bucket, new Date(uploaded.getTime() + 59 * DAY_MS), captureLogger().log))
        .aiBatches,
    ).toBe(0);
    const report = await housekeeping(
      bucket,
      new Date(uploaded.getTime() + 61 * DAY_MS),
      captureLogger().log,
    );
    expect(report.aiBatches).toBe(3);
    expect(await keysOf(bucket)).toEqual([]);
  });

  it('ledger months older than 24 go', async () => {
    const { bucket } = await getTestBucket('data');
    await put(bucket, [
      bucketKeys.aiLedgerTotal('2024-10'),
      bucketKeys.aiLedgerRun('2024-10', 'run-1'),
      bucketKeys.aiLabelsTotal('2024-10'),
      bucketKeys.aiLabelsStopped('2024-10'),
      bucketKeys.aiLedgerTotal('2024-11'),
      bucketKeys.aiLabelsTotal('2024-11'),
      bucketKeys.aiLedgerTotal('2026-11'),
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    // The labels line's files go with their month folder.
    expect(report.aiLedger).toBe(4);
    expect(await keysOf(bucket)).toEqual([
      bucketKeys.aiLabelsTotal('2024-11'),
      bucketKeys.aiLedgerTotal('2024-11'),
      bucketKeys.aiLedgerTotal('2026-11'),
    ]);
  });

  it('never deletes bundles, assets, reports or field-reports', async () => {
    const { bucket } = await getTestBucket('data');
    const protectedKeys = [
      bucketKeys.bundleFile('20200101T000000Z-full', 'manifest.json'),
      bucketKeys.pointer('full'),
      bucketKeys.asset('photos', hash('photo'), 'jpg'),
      bucketKeys.coverage('20200101T000000Z-full'),
      bucketKeys.fieldReports('2020-01-01', 'fixture-export'),
    ].sort();
    await put(bucket, protectedKeys);
    const report = await housekeeping(
      bucket,
      new Date(Date.now() + 2000 * DAY_MS),
      captureLogger().log,
    );
    expect(report).toMatchObject({
      rawFilings: 0,
      rawFecFilings: 0,
      cache: 0,
      datasets: 0,
      aiBatches: 0,
      aiLedger: 0,
    });
    expect(await keysOf(bucket)).toEqual(protectedKeys);
  });

  it('crawl prefixes expire', async () => {
    const { bucket } = await getTestBucket('data');
    // NOW is 2026-11-16: 2025-10-11 is 401 days before it, 2025-10-13 399 days.
    const oldChange = 'pipeline-state/changes/ZZ/2025-10-11/ZZ-0.ndjson.gz';
    const keptChanges = [
      'pipeline-state/changes/ZZ/2025-10-13/ZZ-0.ndjson.gz',
      'pipeline-state/changes/US/2025-10-12/ZZ-1.ndjson.gz',
    ];
    const oldReport = 'reports/crawl/2025-10-11/ZZ-0.json';
    const keptReport = 'reports/crawl/2025-10-13/ZZ-0.json';
    const oldPlan = 'pipeline-state/crawl/plan/2026-10-16.json';
    const keptPlan = 'pipeline-state/crawl/plan/2026-10-18.json';
    // The inventory, index and host files are rewritten each run and never expire.
    const permanent = [
      'pipeline-state/crawl/sites/ZZ.ndjson.gz',
      'pipeline-state/crawl/index/ZZ-0.ndjson.gz',
      'pipeline-state/crawl/boilerplate/ZZ-0.json.gz',
      bucketKeys.coverage('20200101T000000Z-full'),
    ];
    await put(bucket, [
      oldChange,
      ...keptChanges,
      oldReport,
      keptReport,
      oldPlan,
      keptPlan,
      ...permanent,
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report).toMatchObject({ changeEvents: 1, crawlReports: 1, crawlPlans: 1 });
    expect(await keysOf(bucket)).toEqual(
      [...keptChanges, keptReport, keptPlan, ...permanent].sort(),
    );
  });

  it('browser collect plans older than 30 days by LastModified go; other browser state stays', async () => {
    const { bucket } = await getTestBucket('data');
    const plan = 'pipeline-state/browser/collect-plans/run-1.json';
    const hostModes = bucketKeys.browserHostModes();
    await put(bucket, [plan, hostModes]);
    const uploaded = (await bucket.head(plan))?.lastModified ?? new Date();
    const early = await housekeeping(
      bucket,
      new Date(uploaded.getTime() + 29 * DAY_MS),
      captureLogger().log,
    );
    expect(early.collectPlans).toBe(0);
    expect(await keysOf(bucket)).toEqual([hostModes, plan].sort());
    const late = await housekeeping(
      bucket,
      new Date(uploaded.getTime() + 31 * DAY_MS),
      captureLogger().log,
    );
    expect(late.collectPlans).toBe(1);
    expect(await keysOf(bucket)).toEqual([hostModes]);
  });

  it('run records and snapshots expire', async () => {
    const { bucket } = await getTestBucket('data');
    const recordId = '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59';
    const saveId = `f-${'0a'.repeat(12)}`;
    // NOW is 2026-11-16: 2025-10-11 is 401 days before it, 2025-10-13 399 days; 2026-10-16 is 31
    // days before it and 2026-10-17 30 days.
    const oldRecord = bucketKeys.runRecord('2025-10-11', recordId);
    const keptRecord = bucketKeys.runRecord('2025-10-13', recordId);
    const oldSnapshot = bucketKeys.opsSnapshot('20261016T104300Z');
    const keptSnapshot = bucketKeys.opsSnapshot('20261017T104300Z');
    const permanent = [
      bucketKeys.opsLatest(),
      bucketKeys.ownerSave('tn-courts', saveId, 'pdf'),
      bucketKeys.ownerSaveSidecar('tn-courts', saveId),
      bucketKeys.ownerSavesIndex(),
    ];
    await put(bucket, [oldRecord, keptRecord, oldSnapshot, keptSnapshot, ...permanent]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report).toMatchObject({ runRecords: 1, opsSnapshots: 1 });
    expect(await keysOf(bucket)).toEqual([keptRecord, keptSnapshot, ...permanent].sort());
  });

  it('owner saves and the newest snapshot are kept however old', async () => {
    const { bucket } = await getTestBucket('data');
    const saveId = `u-0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59`;
    const keys = [
      bucketKeys.opsLatest(),
      bucketKeys.ownerSave('tx', saveId, 'zip'),
      bucketKeys.ownerSaveSidecar('tx', saveId),
    ].sort();
    await put(bucket, keys);
    const report = await housekeeping(
      bucket,
      new Date(Date.now() + 2000 * DAY_MS),
      captureLogger().log,
    );
    expect(report).toMatchObject({ runRecords: 0, opsSnapshots: 0 });
    expect(await keysOf(bucket)).toEqual(keys);
  });

  it("txn objects of a cycle not in the published money_scopes.cycles are deleted and the loaded cycles' are kept", async () => {
    const { bucket } = await getTestBucket('data');
    await publishMoney(bucket);
    const gone = bucketKeys.txnKey(2022, 'C99999201', 'C99999101');
    const kept = [
      bucketKeys.txnKey(2024, 'C99999201', 'C99999101'),
      bucketKeys.txnKey(2026, 'C99999201', 'C99999102'),
    ];
    await put(bucket, [gone, ...kept]);
    const { log, lines } = captureLogger();
    const report = await housekeeping(bucket, NOW, log, { funding: namingFiles() });
    expect(report.fundingTxn).toBe(1);
    const left = await keysOf(bucket);
    expect(left).not.toContain(gone);
    for (const key of kept) {
      expect(left).toContain(key);
    }
    const counted = lines.find(
      (line) =>
        line.parsed.event === 'housekeeping.deleted' &&
        line.parsed.prefix === 'funding-private/txn/',
    );
    expect(counted?.parsed).toMatchObject({ deleted: 1 });
    // A private key is counted, never logged.
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('C99999101');
  });

  it('partials of an unloaded cycle are deleted', async () => {
    const { bucket } = await getTestBucket('data');
    await publishMoney(bucket);
    const gone = 'funding-private/categories/partials/2022/C99999201.ndjson.gz';
    const kept = [
      'funding-private/categories/partials/2024/C99999201.ndjson.gz',
      'funding-private/categories/partials/2026/C99999101.ndjson.gz',
      // The queue is rewritten by every run, never deleted here.
      'funding-private/categories/queue.ndjson.gz',
    ];
    await put(bucket, [gone, ...kept]);
    const { log, lines } = captureLogger();
    const report = await housekeeping(bucket, NOW, log, { funding: namingFiles() });
    expect(report).toMatchObject({ categoryPartials: 1, categoryReviews: 0, fundingTxn: 0 });
    const left = await keysOf(bucket);
    expect(left).not.toContain(gone);
    for (const key of kept) {
      expect(left).toContain(key);
    }
    const counted = lines.find(
      (line) =>
        line.parsed.event === 'housekeeping.deleted' &&
        line.parsed.prefix === 'funding-private/categories/partials/',
    );
    expect(counted?.parsed).toMatchObject({ deleted: 1 });
    // A private key is counted, never logged.
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('C99999201');
  });

  it('with no published money bundle no partial is deleted', async () => {
    const { bucket } = await getTestBucket('data');
    const keys = ['funding-private/categories/partials/2018/C99999201.ndjson.gz'];
    await put(bucket, keys);
    const report = await housekeeping(bucket, NOW, captureLogger().log, { funding: namingFiles() });
    expect(report.categoryPartials).toBe(0);
    expect(await keysOf(bucket)).toEqual(keys);
  });

  it('review samples older than 400 days are deleted', async () => {
    const { bucket } = await getTestBucket('data');
    const review = 'funding-private/categories/review/fixture-run-1.ndjson.gz';
    const queue = 'funding-private/categories/queue.ndjson.gz';
    await put(bucket, [review, queue]);
    const { log, lines } = captureLogger();
    const at399 = await housekeeping(bucket, await daysAfter(bucket, review, 399), log, {
      funding: namingFiles(),
    });
    expect(at399.categoryReviews).toBe(0);
    expect(await keysOf(bucket)).toEqual([queue, review].sort());
    const at401 = await housekeeping(bucket, await daysAfter(bucket, review, 401), log, {
      funding: namingFiles(),
    });
    expect(at401.categoryReviews).toBe(1);
    // The queue is never deleted, however old.
    expect(await keysOf(bucket)).toEqual([queue]);
    const counted = lines.filter(
      (line) =>
        line.parsed.event === 'housekeeping.deleted' &&
        line.parsed.prefix === 'funding-private/categories/review/',
    );
    expect(counted.map((line) => line.parsed.deleted)).toEqual([0, 1]);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-run-1');
  });

  it('with no published money bundle no txn object is deleted', async () => {
    const { bucket } = await getTestBucket('data');
    const keys = [
      bucketKeys.txnKey(2018, 'C99999201', 'C99999101'),
      bucketKeys.txnKey(2026, 'C99999201', 'C99999101'),
    ];
    await put(bucket, keys);
    const report = await housekeeping(bucket, NOW, captureLogger().log, { funding: namingFiles() });
    expect(report.fundingTxn).toBe(0);
    expect(await keysOf(bucket)).toEqual([...keys].sort());
  });

  it('an unnamed saved page older than 400 days is deleted and a named one is kept', async () => {
    const { bucket } = await getTestBucket('data');
    const named = bucketKeys.savedPageKey('fec:C99999101', NAMED_HASH, 'html');
    const unnamed = bucketKeys.savedPageKey('fec:C99999102', UNNAMED_HASH, 'html');
    const fresh = bucketKeys.savedPageKey('fec:C99999103', hash('fixture fresh page'), 'json');
    await put(bucket, [named, unnamed, fresh]);
    const namedKey = bucketKeys.fundingStateKey('pages-named.json');
    // The unnamed copy was last named 401 days ago, the fresh one 399 days ago.
    await bucket.putJson(
      namedKey,
      { [named]: '2024-01-01', [unnamed]: '2025-10-11', [fresh]: '2025-10-13' },
      PagesNamedSchema,
    );
    const report = await housekeeping(bucket, NOW, captureLogger().log, { funding: namingFiles() });
    expect(report.fundingPages).toBe(1);
    const left = await keysOf(bucket);
    expect(left).toContain(named);
    expect(left).toContain(fresh);
    expect(left).not.toContain(unnamed);
    // The named copy is stamped today; the deleted one leaves the record.
    expect(await bucket.getJson(namedKey, PagesNamedSchema)).toEqual({
      [named]: '2026-11-16',
      [fresh]: '2025-10-13',
    });
  });

  it('a saved page never named counts from its LastModified', async () => {
    const { bucket } = await getTestBucket('data');
    const unnamed = bucketKeys.savedPageKey('fec:C99999102', UNNAMED_HASH, 'html');
    await put(bucket, [unnamed]);
    const uploaded = (await bucket.head(unnamed))?.lastModified ?? new Date();
    const at399 = new Date(uploaded.getTime() + 399 * DAY_MS);
    expect(
      (await housekeeping(bucket, at399, captureLogger().log, { funding: namingFiles() }))
        .fundingPages,
    ).toBe(0);
    const at402 = new Date(uploaded.getTime() + 402 * DAY_MS);
    expect(
      (await housekeeping(bucket, at402, captureLogger().log, { funding: namingFiles() }))
        .fundingPages,
    ).toBe(1);
    expect(await keysOf(bucket)).not.toContain(unnamed);
  });

  it('nothing under record-reports/, record-overrides/, pipeline-state/ or reports/funding/ is deleted', async () => {
    const { bucket } = await getTestBucket('data');
    const keys = [
      'record-reports/2020-01-01/export-1.ndjson.gz',
      'record-overrides/current.ndjson.gz',
      bucketKeys.fundingStateKey('raw-progress.json'),
      bucketKeys.fundingStateKey('last-bundle.json'),
      bucketKeys.fundingReportKey(MONEY_VERSION, 'filers-by-status.json'),
    ].sort();
    await put(bucket, keys);
    const report = await housekeeping(
      bucket,
      new Date(Date.now() + 2000 * DAY_MS),
      captureLogger().log,
      { funding: namingFiles() },
    );
    expect(report).toMatchObject({ fundingTxn: 0, fundingPages: 0 });
    expect(await keysOf(bucket)).toEqual(keys);
  });

  it('a key under pipeline-state/ outside the two crawl prefixes is refused', async () => {
    const { bucket } = await getTestBucket('data');
    const state = 'pipeline-state/hosts.json';
    const raw = bucketKeys.rawFecFiling('C00797670', 2032495);
    await put(bucket, [state, raw]);
    const stateInfo = await bucket.head(state);
    // A listing that strays out of its prefix hands housekeeping a state key to delete.
    const leaky: DataBucket = {
      ...bucket,
      async *list(prefix) {
        yield* bucket.list(prefix);
        if (prefix === bucketKeys.rawFecFilingsPrefix() && stateInfo !== null) {
          yield stateInfo;
        }
      },
    };
    await expect(
      housekeeping(leaky, new Date(Date.now() + 2000 * DAY_MS), captureLogger().log),
    ).rejects.toThrow(HousekeepingGuardError);
    expect(await keysOf(bucket)).toEqual([raw, state].sort());
  });

  it('dry run deletes nothing', async () => {
    const { config } = await getTestBucket('data');
    const { bucket } = await getTestBucket('data');
    const keys = [
      bucketKeys.rawFilings('ZZ', '2020-01-01', 'fixture-source', '120000', 'html'),
      'datasets/acs5/2018-2022/b01001.csv',
      'datasets/acs5/2019-2023/b01001.csv',
      'datasets/acs5/2020-2024/b01001.csv',
    ];
    await put(bucket, keys);
    const { log, lines } = captureLogger();
    const dry = createDataBucket(config, { dryRun: true, log });
    const report = await housekeeping(dry, NOW, log);
    expect(report).toMatchObject({ dryRun: true, rawFilings: 1, datasets: 1 });
    expect(await keysOf(bucket)).toEqual([...keys].sort());
    const done = lines.find((line) => line.parsed.event === 'housekeeping.done');
    expect(done?.parsed).toMatchObject({ dryRun: true, rawFilings: 1, datasets: 1 });
    expect(done?.raw).not.toContain('raw/filings');
  });
});

/** A version-map row with every field of the records stages' row, the four hashes as given. */
function versionMapRow(hashes: {
  text?: string | null;
  divisions?: readonly string[];
  full?: string | null;
  raw?: string | null;
}): Record<string, unknown> {
  return {
    roll_call_key: 'house:119:2:323',
    measure_key: 'us:119:hr:1',
    version_key: 'us:119:hr:1:eh',
    text_basis: 'whole',
    text_sha256: hashes.text ?? null,
    division_text_sha256: [...(hashes.divisions ?? [])],
    full_text_sha256: hashes.full ?? null,
    raw_sha256: hashes.raw ?? null,
    reason: null,
  };
}

async function putRows(
  bucket: DataBucket,
  key: string,
  rows: readonly Record<string, unknown>[],
): Promise<void> {
  await bucket.putBytes(key, encodeNdjsonGz(rows), 'application/gzip');
}

/** The time `days` days after the LastModified of `key`. */
async function daysAfter(bucket: DataBucket, key: string, days: number): Promise<Date> {
  const uploaded = (await bucket.head(key))?.lastModified ?? new Date();
  return new Date(uploaded.getTime() + days * DAY_MS);
}

describe('housekeeping of the records prefixes', () => {
  it('equal treatment after 400 days', async () => {
    const { bucket } = await getTestBucket('data');
    const key = equalTreatmentKey('20251001T120000Z-money');
    await put(bucket, [key]);
    const { log, lines } = captureLogger();
    const at399 = await housekeeping(bucket, await daysAfter(bucket, key, 399), log);
    expect(at399.equalTreatment).toBe(0);
    expect(await keysOf(bucket)).toEqual([key]);
    const at401 = await housekeeping(bucket, await daysAfter(bucket, key, 401), log);
    expect(at401.equalTreatment).toBe(1);
    expect(await keysOf(bucket)).toEqual([]);
    const counted = lines.filter(
      (line) =>
        line.parsed.event === 'housekeeping.deleted' &&
        line.parsed.prefix === 'funding-private/equal-treatment/',
    );
    expect(counted.map((line) => line.parsed.deleted)).toEqual([0, 1]);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('20251001T120000Z-money');
  });

  it('keeps texts a version map names', async () => {
    const { bucket } = await getTestBucket('data');
    const named = bucketKeys.textCache(hash('named text'));
    const unnamed = bucketKeys.textCache(hash('unnamed text'));
    await put(bucket, [named, unnamed]);
    await putRows(bucket, versionMapKey('us-house'), [versionMapRow({ text: hash('named text') })]);
    const report = await housekeeping(
      bucket,
      await daysAfter(bucket, named, 500),
      captureLogger().log,
    );
    expect(report.cache).toBe(1);
    expect(await keysOf(bucket)).toEqual([named, versionMapKey('us-house')].sort());
  });

  it('keeps division texts', async () => {
    const { bucket } = await getTestBucket('data');
    const divisions = [hash('division a'), hash('division b')];
    const kept = divisions.map((sha) => bucketKeys.textCache(sha));
    const full = bucketKeys.textCache(hash('full text'));
    const orphan = bucketKeys.textCache(hash('orphan division'));
    await put(bucket, [...kept, full, orphan]);
    await putRows(bucket, versionMapKey('us-senate'), [
      versionMapRow({ divisions, full: hash('full text') }),
    ]);
    const report = await housekeeping(
      bucket,
      await daysAfter(bucket, orphan, 500),
      captureLogger().log,
    );
    expect(report.cache).toBe(1);
    expect(await keysOf(bucket)).toEqual([...kept, full, versionMapKey('us-senate')].sort());
  });

  it('keeps findings texts', async () => {
    const { bucket } = await getTestBucket('data');
    const labelled = hash('labelled text');
    const text = bucketKeys.textCache(labelled);
    const orphan = bucketKeys.textCache(hash('never labelled'));
    const findings = bucketKeys.labelFindings(labelled, 'LA');
    await put(bucket, [text, orphan, findings]);
    const report = await housekeeping(
      bucket,
      await daysAfter(bucket, text, 500),
      captureLogger().log,
    );
    expect(report.cache).toBe(1);
    expect(await keysOf(bucket)).toEqual([text, findings].sort());
  });

  it('keeps own-words texts', async () => {
    const { bucket } = await getTestBucket('data');
    const page = bucketKeys.textCache(hash('own words page'));
    const orphan = bucketKeys.textCache(hash('old page'));
    await put(bucket, [page, orphan]);
    const pages = recordsStateKey('own-words-pages.ndjson.gz');
    await putRows(bucket, pages, [
      {
        url: 'https://www.example.org/fixture-statement',
        etag: null,
        last_modified: null,
        text_sha256: hash('own words page'),
        checked_at: '2026-11-16T12:00:00.000Z',
        quotes: [],
      },
    ]);
    const report = await housekeeping(
      bucket,
      await daysAfter(bucket, page, 500),
      captureLogger().log,
    );
    expect(report.cache).toBe(1);
    expect(await keysOf(bucket)).toEqual([page, pages].sort());
  });

  it('keeps raw bodies a version map names', async () => {
    const { bucket } = await getTestBucket('data');
    const raw = bucketKeys.rawCache(hash('clerk xml'), 'xml');
    const orphan = bucketKeys.rawCache(hash('other xml'), 'xml');
    await put(bucket, [raw, orphan]);
    await putRows(bucket, versionMapKey('us-house'), [versionMapRow({ raw: hash('clerk xml') })]);
    const report = await housekeeping(
      bucket,
      await daysAfter(bucket, raw, 500),
      captureLogger().log,
    );
    expect(report.cache).toBe(1);
    expect(await keysOf(bucket)).toEqual([raw, versionMapKey('us-house')].sort());
  });

  it('reads a full version-map row', async () => {
    const { bucket } = await getTestBucket('data');
    const row = versionMapRow({
      text: hash('t'),
      divisions: [hash('d1'), hash('d2')],
      full: hash('f'),
      raw: hash('r'),
    });
    expect(Object.keys(row)).toEqual([
      'roll_call_key',
      'measure_key',
      'version_key',
      'text_basis',
      'text_sha256',
      'division_text_sha256',
      'full_text_sha256',
      'raw_sha256',
      'reason',
    ]);
    await putRows(bucket, versionMapKey('nc-house'), [
      row,
      versionMapRow({ text: null }),
      { ...versionMapRow({}), reason: 'no_version', version_key: null },
    ]);
    const { log, lines } = captureLogger();
    const keep = await recordsKeepSet({ bucket, log });
    expect([...keep.textKeys].sort()).toEqual(
      [hash('t'), hash('d1'), hash('d2'), hash('f')].map((sha) => bucketKeys.textCache(sha)).sort(),
    );
    expect([...keep.rawHashes]).toEqual([hash('r')]);
    expect(isKept(bucketKeys.textCache(hash('d2')), keep)).toBe(true);
    expect(isKept(bucketKeys.rawCache(hash('r'), 'xml'), keep)).toBe(true);
    expect(isKept(bucketKeys.rawCache(hash('r'), 'html'), keep)).toBe(true);
    expect(isKept(bucketKeys.rawCache(hash('t'), 'xml'), keep)).toBe(false);
    expect(isKept(bucketKeys.textCache(hash('r')), keep)).toBe(false);
    expect(isKept('datasets/x/1/y.csv', keep)).toBe(false);
    const counted = lines.find((line) => line.parsed.event === 'housekeeping.records_keep');
    expect(counted?.parsed).toMatchObject({ versionMaps: 1, versionMapRows: 3, rawHashes: 1 });
    expect(counted?.raw).not.toContain(hash('t'));
  });

  it('a row without the hash fields fails the run', async () => {
    const { bucket } = await getTestBucket('data');
    const old = bucketKeys.textCache(hash('old text'));
    const raw = bucketKeys.rawFecFiling('C00797670', 2032495);
    await put(bucket, [old, raw]);
    const broken = Object.fromEntries(
      Object.entries(versionMapRow({ text: hash('t') })).filter(
        ([name]) => name !== 'division_text_sha256',
      ),
    );
    await putRows(bucket, versionMapKey('us-house'), [versionMapRow({}), broken]);
    const error = await housekeeping(
      bucket,
      await daysAfter(bucket, old, 500),
      captureLogger().log,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HousekeepingRowError);
    expect(error).toMatchObject({
      objectKey: versionMapKey('us-house'),
      line: 2,
      paths: ['division_text_sha256'],
    });
    expect((error as Error).message).toContain(versionMapKey('us-house'));
    expect((error as Error).message).toContain('division_text_sha256');
    expect(await keysOf(bucket)).toEqual([old, raw, versionMapKey('us-house')].sort());
  });
});

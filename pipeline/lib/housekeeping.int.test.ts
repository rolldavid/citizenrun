import { createHash } from 'node:crypto';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureRows, fundingFiles } from '../money/bundle-testing.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { bucketKeys, createDataBucket } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import type { FundingFiles } from './data-files-funding.ts';
import { HousekeepingGuardError, PagesNamedSchema, housekeeping } from './housekeeping.ts';
import { encodeNdjsonGz } from './ndjson.ts';

const NOW = new Date('2026-11-16T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function put(bucket: DataBucket, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await bucket.putBytes(key, Buffer.from('x'), 'application/octet-stream');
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

  it('only the two newest editions stay', async () => {
    const { bucket } = await getTestBucket('data');
    await put(bucket, [
      'datasets/acs5/2018-2022/b01001.csv',
      'datasets/acs5/2018-2022/parsed.ndjson.gz',
      'datasets/acs5/2019-2023/b01001.csv',
      'datasets/acs5/2020-2024/b01001.csv',
      'datasets/tiger/2026/state.zip',
    ]);
    const report = await housekeeping(bucket, NOW, captureLogger().log);
    expect(report.datasets).toBe(2);
    expect(await keysOf(bucket)).toEqual([
      'datasets/acs5/2019-2023/b01001.csv',
      'datasets/acs5/2020-2024/b01001.csv',
      'datasets/tiger/2026/state.zip',
    ]);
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

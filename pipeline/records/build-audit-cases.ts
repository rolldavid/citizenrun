// The cases of `records-audit` (PIPE-records-audit), run on the memory bucket (build-audit.test.ts)
// and on the store (build-audit.int.test.ts). Test code only.
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { RecordsAuditsFile } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { AuditRunMetaSchema } from './audit-worksheets.ts';
import { runRecordsAudit } from './build-audit.ts';
import type { AuditCommand, RecordsAuditInputs } from './build-audit.ts';
import { buildContext, publishFullBundle } from './build-testing.ts';
import { recordingBucket } from './bundle-testing.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import { auditWorld } from './__fixtures__/build/zz-audit-world.ts';
import { NOW } from './__fixtures__/build/zz-world.ts';

export type MakeBucket = () => Promise<DataBucket>;

const AUDIT_FIXTURES = join(import.meta.dirname, '__fixtures__', 'audit');
const TODAY = NOW.slice(0, 10);

function csvRows(bytes: Uint8Array | null): Record<string, string>[] {
  if (bytes === null) throw new Error('the worksheet is missing');
  return parse<Record<string, string>>(Buffer.from(bytes).toString('utf8'), { columns: true });
}

/** The keys written under one folder of `reports/records/audit/`, in write order, as names. */
function namesUnder(written: readonly string[], prefix: string): string[] {
  return written.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

/** The one run folder written under `reports/records/audit/<target>/`. */
function runFolder(written: readonly string[], target: string): string {
  const prefix = `reports/records/audit/${target}/`;
  const folders = [
    ...new Set(
      written
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(0, key.indexOf('/', prefix.length) + 1)),
    ),
  ];
  expect(folders).toHaveLength(1);
  return folders[0] ?? '';
}

export function recordsAuditCases(make: MakeBucket): void {
  let dataDirPath = '';

  beforeAll(async () => {
    dataDirPath = await mkdtemp(join(tmpdir(), 'records-audit-'));
    await mkdir(join(dataDirPath, 'records', 'audits'), { recursive: true });
  });
  afterAll(async () => {
    await rm(dataDirPath, { recursive: true, force: true });
  });

  async function home(audits: ReadonlyMap<string, RecordsAuditsFile> = new Map()) {
    const store = await make();
    const world = auditWorld();
    await publishFullBundle(store);
    await writeScopeOutput(buildContext(store), 'US', world.rows, world.reports, [], {});
    const bodies = (loadRecordsFiles(repoRoot()).bodies ?? []).filter(
      (body) => body.scope === 'US',
    );
    const inputs: RecordsAuditInputs = {
      bodies,
      families: world.synthetic.families,
      auditFull: world.synthetic.auditFull,
      audits,
      labelOverrides: [],
      dataDir: dataDirPath,
    };
    return { store, inputs, world };
  }

  async function run(
    store: DataBucket,
    inputs: RecordsAuditInputs,
    cmd: AuditCommand,
  ): Promise<{ code: number; written: string[]; printed: string[] }> {
    const recording = recordingBucket(store);
    const printed: string[] = [];
    const code = await runRecordsAudit(buildContext(recording.bucket), cmd, {
      inputs,
      print: (line) => printed.push(line),
      printError: (line) => printed.push(line),
    });
    return { code, written: recording.written, printed };
  }

  it('recall writes recall.csv and run.json last', async () => {
    const { store, inputs } = await home();
    const out = await run(store, inputs, { body: 'us-house', draw: 'recall', check: false });
    expect(out.code).toBe(0);
    const folder = runFolder(out.written, 'us-house');
    expect(namesUnder(out.written, folder)).toEqual(['recall.csv', 'run.json']);
    expect(csvRows(await store.getBytes(`${folder}recall.csv`))).toHaveLength(30);
    const meta = await store.getJson(`${folder}run.json`, AuditRunMetaSchema);
    expect(meta?.draw).toBe('recall');
    expect(meta?.recall_by).toBe('agent');
    expect(meta?.seed).toBe(`us-house|recall|${meta?.run_id ?? ''}`);
    expect(meta?.drawn_on).toBe(TODAY);
  });

  it('golive writes the five files and run.json, with lines rendered through the catalog', async () => {
    const { store, inputs } = await home();
    const out = await run(store, inputs, { body: 'us-house', draw: 'golive', check: false });
    expect(out.code).toBe(0);
    const folder = runFolder(out.written, 'us-house');
    expect(namesUnder(out.written, folder)).toEqual([
      'batch.ndjson.gz',
      'composition.json',
      'labels.csv',
      'lines.csv',
      'recall.csv',
      'run.json',
    ]);
    expect(csvRows(await store.getBytes(`${folder}labels.csv`))).toHaveLength(65);
    const lines = csvRows(await store.getBytes(`${folder}lines.csv`));
    expect(lines).toHaveLength(30);
    // Each line is the catalog's English, never a template id; the count lines carry the phrase.
    for (const line of lines) {
      expect(line['line']).toMatch(/\.$/);
      expect(line['line']).not.toMatch(/record\./);
      expect(line['evidence']).not.toBe('');
      expect(line['verdict']).toBe('');
    }
    expect(lines.some((line) => /fixture (effect|reverse) phrase/.test(line['line'] ?? ''))).toBe(
      true,
    );
    expect(csvRows(await store.getBytes(`${folder}recall.csv`))).toHaveLength(30);
    const meta = await store.getJson(`${folder}run.json`, AuditRunMetaSchema);
    expect(meta?.recall_by).toBe('owner');
    expect(meta?.sizes).toEqual({ labels: 65, lines: 30, recall: 30 });
  });

  it('golive after a one-error run writes labels-2.csv with 45 labels into the same folder', async () => {
    const first = await home();
    const out = await run(first.store, first.inputs, {
      body: 'us-house',
      draw: 'golive',
      check: false,
    });
    const folder = runFolder(out.written, 'us-house');
    const meta = await first.store.getJson(`${folder}run.json`, AuditRunMetaSchema);
    const drawn = csvRows(await first.store.getBytes(`${folder}labels.csv`)).map(
      (row) => row['label_key'] ?? '',
    );
    const audits = new Map<string, RecordsAuditsFile>([
      [
        'us-house',
        {
          body: 'us-house',
          runs: [
            {
              run_id: meta?.run_id ?? '',
              drawn_on: TODAY,
              rubric_version: '2027.1',
              recall_by: 'owner',
              labels: drawn.map((label, i) => ({ label, verdict: i === 3 ? 'error' : 'correct' })),
              lines: [],
              recall: [],
              composition_signed_on: null,
              result: 'in_progress',
              monthly: [],
            },
          ],
        },
      ],
    ]);
    const again = await run(
      first.store,
      { ...first.inputs, audits },
      {
        body: 'us-house',
        draw: 'golive',
        check: false,
      },
    );
    expect(again.code).toBe(0);
    expect(namesUnder(again.written, folder)).toEqual(['labels-2.csv', 'run.json']);
    expect(again.written.every((key) => key.startsWith(folder))).toBe(true);
    const second = csvRows(await first.store.getBytes(`${folder}labels-2.csv`)).map(
      (row) => row['label_key'] ?? '',
    );
    expect(second).toHaveLength(45);
    expect(second.some((key) => drawn.includes(key))).toBe(false);
    const after = await first.store.getJson(`${folder}run.json`, AuditRunMetaSchema);
    expect(after?.continuation_seed).toBe(`us-house|golive-2|${meta?.run_id ?? ''}`);
    expect(after?.seed).toBe(meta?.seed);
  });

  it('monthly writes one folder per live body and skips a second draw the same day', async () => {
    const { store, inputs } = await home();
    const out = await run(store, inputs, { body: null, draw: 'monthly', check: false });
    expect(out.code).toBe(0);
    let drawn = 0;
    for (const body of ['us-house', 'us-senate']) {
      const folder = `reports/records/audit/${body}/monthly-${TODAY}/`;
      expect(namesUnder(out.written, folder)).toEqual([
        'batch.ndjson.gz',
        'labels.csv',
        'run.json',
      ]);
      drawn += csvRows(await store.getBytes(`${folder}labels.csv`)).length;
      const meta = await store.getJson(`${folder}run.json`, AuditRunMetaSchema);
      expect(meta?.seed).toBe(`all|monthly|${TODAY}`);
    }
    expect(drawn).toBe(60);
    const again = await run(store, inputs, { body: null, draw: 'monthly', check: false });
    expect(again.code).toBe(0);
    expect(again.written).toEqual([]);
  });

  it('fairness writes lines.csv under fairness/', async () => {
    const { store, inputs } = await home();
    const out = await run(store, inputs, { body: null, draw: 'fairness', check: false });
    expect(out.code).toBe(0);
    const folder = runFolder(out.written, 'fairness');
    expect(namesUnder(out.written, folder)).toEqual(['lines.csv', 'run.json']);
    const lines = csvRows(await store.getBytes(`${folder}lines.csv`));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line['family_id']).toMatch(/^(defund-israel|medicare-for-all)\./);
      expect(line['signed_on']).toBe('');
    }
  });

  it('an empty pool writes nothing and exits 0', async () => {
    const { store, inputs } = await home();
    const out = await run(store, inputs, { body: 'us-senate', draw: 'recall', check: false });
    expect(out.code).toBe(0);
    expect(out.written).toEqual([]);
    const none = await run(
      store,
      {
        ...inputs,
        families: inputs.families.filter(
          (f) => !/^(defund-israel|medicare-for-all)\./.test(f.source_key),
        ),
      },
      { body: null, draw: 'fairness', check: false },
    );
    expect(none.code).toBe(0);
    expect(none.written).toEqual([]);
  });

  it('check exits 1 on a mismatch and 0 on an agreeing file', async () => {
    const { store, inputs } = await home();
    const target = join(dataDirPath, 'records', 'audits', 'us-house.yaml');
    const check: AuditCommand = { body: 'us-house', draw: null, check: true };
    await rm(target, { force: true });
    const none = await run(store, inputs, check);
    expect([none.code, none.printed]).toEqual([0, ['no runs']]);

    await copyFile(join(AUDIT_FIXTURES, 'zz-stated-mismatch.yaml'), target);
    const mismatch = await run(store, inputs, check);
    expect(mismatch.code).toBe(1);
    expect(mismatch.printed).toContain(
      'run 00000000-0000-4000-8000-000000000009 recall_by owner stated passed computed in_progress',
    );

    await copyFile(join(AUDIT_FIXTURES, 'zz-passed.yaml'), target);
    const passed = await run(store, inputs, check);
    expect(passed.code).toBe(0);
    expect(passed.printed).toEqual([
      'run 00000000-0000-4000-8000-000000000001 recall_by agent stated in_progress computed in_progress',
      'run 00000000-0000-4000-8000-000000000002 recall_by owner stated passed computed passed',
    ]);

    await copyFile(join(AUDIT_FIXTURES, 'zz-agent-run-passed.yaml'), target);
    const refused = await run(store, inputs, check);
    expect(refused.code).toBe(1);
    expect(refused.printed.length).toBeGreaterThan(0);
    expect(refused.printed.every((line) => line.includes('us-house.yaml'))).toBe(true);
    // The check reads the repository only.
    expect([...none.written, ...mismatch.written, ...passed.written, ...refused.written]).toEqual(
      [],
    );
    await rm(target, { force: true });
  });

  it('bad flags exit 2', async () => {
    const { store, inputs } = await home();
    for (const cmd of [
      { body: null, draw: 'golive', check: false },
      { body: null, draw: 'recall', check: false },
      { body: 'us-house', draw: 'fairness', check: false },
      { body: null, draw: null, check: true },
      { body: 'us-house', draw: 'golive', check: true },
      { body: 'us-house', draw: null, check: false },
    ] as const satisfies readonly AuditCommand[]) {
      const out = await run(store, inputs, cmd);
      expect(out.code).toBe(2);
      expect(out.written).toEqual([]);
    }
  });
}

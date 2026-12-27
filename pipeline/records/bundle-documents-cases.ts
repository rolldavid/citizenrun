// The person-documents cases of `records-bundle` (PIPE-records-bundle with PIPE-records-documents),
// run against the store (`documents.int.test.ts`) and the memory bucket (`bundle.test.ts`). The
// documents outputs come from the stage itself over the made-up readers, or are written raw when a
// case breaks records_gate_11.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it as vitestIt } from 'vitest';
import { bucketKeys, recordsReportKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { DOCUMENTS_STAGE, PERSON_DOCUMENTS_FILE, makeDocumentsStage } from './documents.ts';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import {
  bundleContext,
  bundleRows,
  failedNames,
  readManifest,
  runBundle,
  writeHome,
} from './bundle-testing.ts';
import { LATER, NOW } from './__fixtures__/bundle/zz-world.ts';
import {
  CASEY,
  ROBERT,
  TEXT_ONE,
  fixtureDocumentsDeps,
  sha256,
} from './__fixtures__/documents/zz-documents.ts';
import type { DocumentsDeps } from './documents.ts';

export type MakeDocumentsBucket = () => Promise<DataBucket>;

const CASE_TIMEOUT_MS = 60_000;

function it(name: string, fn: () => Promise<void>): void {
  vitestIt(name, fn, CASE_TIMEOUT_MS);
}

/** Runs the documents stage for `scopes` at `now` over the made-up readers. */
async function runDocuments(
  bucket: DataBucket,
  scopes: readonly string[],
  now: string = NOW,
  over: Partial<DocumentsDeps> = {},
): Promise<void> {
  const { deps } = fixtureDocumentsDeps({ over });
  const ctx = bundleContext(bucket, now);
  const run = await runStage(makeDocumentsStage(deps, { ifChanged: false }), ctx, scopes, {
    dryRun: false,
  });
  expect(run.exitCode).toBe(0);
}

async function stageRows(bucket: DataBucket, scope: string): Promise<BPersonDocument[]> {
  const out: BPersonDocument[] = [];
  for await (const row of readStageRows(
    bucket,
    DOCUMENTS_STAGE,
    scope,
    PERSON_DOCUMENTS_FILE,
    BPersonDocumentSchema,
  )) {
    out.push(row);
  }
  return out;
}

/** A raw US documents output: `rows` as given, with the texts listed. */
async function writeRawDocuments(
  bucket: DataBucket,
  rows: readonly BPersonDocument[],
  texts: readonly string[],
): Promise<void> {
  await writeStageOutput(bucket, DOCUMENTS_STAGE, 'US', {
    person_documents: rows,
    document_texts: texts.map((text) => ({ sha256: sha256(text), text })),
  });
}

function ethicsRow(over: Partial<BPersonDocument> = {}): BPersonDocument {
  return {
    source_key: `doc:house-ethics:${'a'.repeat(40)}`,
    person_key: ROBERT,
    scope: 'US',
    family: 'ethics',
    kind: 'committee_statement',
    publisher: 'house-ethics',
    title: 'Statement regarding a fixture matter',
    quote:
      'The Committee on Ethics today closed its fixture review of Representative Robert Fixtureson with no further action.',
    report_year: null,
    filed_on: null,
    published_on: '2026-11-20',
    disposition: null,
    filing_type_code: null,
    document_url: 'https://ethics.house.gov/press-releases/fixture-statement-1/',
    source_url: 'https://ethics.house.gov/press-releases/',
    match_basis: 'title_name',
    checked_at: NOW,
    quote_text_sha256: sha256(TEXT_ONE),
    ...over,
  };
}

/** Every person-documents case of the records bundle writer. */
export function recordsDocumentsBundleCases(make: MakeDocumentsBucket): void {
  const dirs: string[] = [];
  afterAll(async () => {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  });

  it("a scope's rows reach the bundle with the publishers block and pass gate 11", async () => {
    const bucket = await make();
    await writeHome(bucket);
    await runDocuments(bucket, ['US', 'WA']);
    const dir = await mkdtemp(join(tmpdir(), 'records-documents-artifact-'));
    dirs.push(dir);
    const outcome = await runBundle(bucket, { artifactDir: dir });
    expect(failedNames(outcome)).toEqual([]);
    const version = outcome.published;
    if (version === null) throw new Error('nothing published');
    const manifest = await readManifest(bucket, version);
    expect(manifest.checks.find((check) => check.name === 'records_gate_11')?.passed).toBe(true);
    const published = await bundleRows(bucket, version, 'person_documents');
    const written = [...(await stageRows(bucket, 'US')), ...(await stageRows(bucket, 'WA'))];
    expect(published.map((row) => row.source_key).sort()).toEqual(
      written.map((row) => row.source_key).sort(),
    );
    expect(written.length).toBeGreaterThan(0);
    expect(manifest.document_publishers).toEqual({
      'house-ethics': ['conduct.house.gov', 'ethics.house.gov'],
      'house-fd': ['disclosures-clerk.house.gov'],
      'senate-ethics': ['www.ethics.senate.gov'],
      'wa-pdc-enforcement-attachments': [
        'data.wa.gov',
        'wapdc-document-images-prod.s3.us-west-2.amazonaws.com',
        'www.pdc.wa.gov',
      ],
      'wa-pdc-f1': ['data.wa.gov', 'my.pdc.wa.gov', 'www.pdc.wa.gov'],
    });
    // Each listed text is a file of the bundle whose bytes hash to its entry, and every quote is in it.
    const texts = manifest.document_texts ?? [];
    const shas = new Set(published.map((row) => row.quote_text_sha256).filter((s) => s !== null));
    expect(texts.map((text) => text.sha256).sort()).toEqual([...shas].sort());
    for (const text of texts) {
      const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, text.path));
      if (bytes === null) throw new Error(`no ${text.path}`);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(text.sha256);
      expect(bytes.length).toBe(text.bytes);
      // The promotion artifact carries the text too.
      const copied = await readFile(join(dir, bucketKeys.bundleFile(version, text.path)));
      expect(createHash('sha256').update(copied).digest('hex')).toBe(text.sha256);
      const body = Buffer.from(bytes).toString('utf8');
      for (const row of published.filter((r) => r.quote_text_sha256 === text.sha256)) {
        expect(body.includes(String(row.quote))).toBe(true);
      }
    }
    // The documents' sources are credited, and the WA queue is copied for the person-match review.
    expect(Object.keys(manifest.datasets)).toEqual(
      expect.arrayContaining(['house-fd', 'house-ethics', 'senate-ethics', 'wa-pdc-f1']),
    );
    const attribution = await bucket.getBytes(bucketKeys.bundleFile(version, 'ATTRIBUTION.md'));
    expect(Buffer.from(attribution ?? new Uint8Array()).toString('utf8')).toContain(
      'Office of the Clerk, U.S. House of Representatives',
    );
    const queue = await bucket.getBytes(recordsReportKey(version, 'queues/documents-WA.json'));
    expect(Buffer.from(queue ?? new Uint8Array()).toString('utf8')).toContain('name_tokens');
  });

  it('a scope not rebuilt carries its last good output', async () => {
    const bucket = await make();
    await writeHome(bucket);
    await runDocuments(bucket, ['US', 'WA']);
    const first = await runBundle(bucket);
    expect(failedNames(first)).toEqual([]);
    const before = await bundleRows(bucket, first.published ?? '', 'person_documents');
    // A later run rebuilds WA alone, now with no statement; US is not run.
    await runDocuments(bucket, ['WA'], LATER, {
      readWaStatements: () =>
        Promise.resolve({ statements: [], listings: [], changed: true, counts: {}, faults: [] }),
    });
    const second = await runBundle(bucket, { now: LATER });
    expect(failedNames(second)).toEqual([]);
    const after = await bundleRows(bucket, second.published ?? '', 'person_documents');
    const us = (rows: Record<string, unknown>[]) =>
      rows.filter((row) => row.scope === 'US').map((row) => JSON.stringify(row));
    expect(us(after)).toEqual(us(before));
    expect(us(after).length).toBeGreaterThan(0);
    expect(after.filter((row) => row.publisher === 'wa-pdc-f1')).toEqual([]);
    expect(after.some((row) => row.person_key === CASEY)).toBe(true);
  });

  it("records_gate_11 refuses a document host outside its publisher's hosts", async () => {
    const bucket = await make();
    await writeHome(bucket);
    await writeRawDocuments(
      bucket,
      [ethicsRow({ document_url: 'https://www.example.com/fixture-statement-1/' })],
      [TEXT_ONE],
    );
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('records_gate_11');
  });

  it('records_gate_11 refuses a quote not found in its listed text', async () => {
    const bucket = await make();
    await writeHome(bucket);
    await writeRawDocuments(
      bucket,
      [ethicsRow({ quote: 'A fixture sentence the listed text does not hold at all.' })],
      [TEXT_ONE],
    );
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('records_gate_11');
    // And a quote whose text is not listed.
    const other = await make();
    await writeHome(other);
    await writeRawDocuments(other, [ethicsRow()], []);
    expect(failedNames(await runBundle(other))).toContain('records_gate_11');
  });

  it('records_gate_11 refuses a person key the full bundle does not hold', async () => {
    const bucket = await make();
    await writeHome(bucket);
    await writeRawDocuments(bucket, [ethicsRow({ person_key: 'bioguide:Z999999' })], [TEXT_ONE]);
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('records_gate_11');
    // A filing key resolves at load (F9) and passes.
    const filing = await make();
    await writeHome(filing);
    await writeRawDocuments(
      filing,
      [ethicsRow({ person_key: 'filing:fixture-zz-07-1' })],
      [TEXT_ONE],
    );
    expect(failedNames(await runBundle(filing))).toEqual([]);
  });

  it('a personal-data pattern in a title stops the publish', async () => {
    const bucket = await make();
    await writeHome(bucket);
    await writeRawDocuments(
      bucket,
      [ethicsRow({ title: 'Fixture statement, call 555-201-4477 for the fixture office' })],
      [TEXT_ONE],
    );
    const outcome = await runBundle(bucket);
    expect(outcome.published).toBeNull();
    expect(failedNames(outcome)).toContain('personal_data');
  });
}

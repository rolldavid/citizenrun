// Test support for the committee notice list: the made-up `cm` excerpt and topic rows under
// `__fixtures__/notice-list/`, a fixture `money` bundle holding them, and the stored `fec-cm` zip.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLE_SCHEMA_VERSION } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { moneyPointerKey } from './bundle-rows.ts';

export const MONEY_NOTICE_FIXTURES = join(import.meta.dirname, '__fixtures__', 'notice-list');
export const TREASURER_MARKER = 'FIXTURE TREASURER MARKER';
export const MONEY_VERSION = '20261201T120000Z-money';
export const CM_EDITION = '20261201T000000Z';

export function moneyFixtureText(name: string): string {
  return readFileSync(join(MONEY_NOTICE_FIXTURES, name), 'utf8');
}

/** The fixture `entity_topic_links` rows: four listed, one withdrawn. */
export function topicRows(): Record<string, unknown>[] {
  return moneyFixtureText('zz-entity_topic_links.ndjson')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * Publishes a `money` bundle with its manifest and pointer. Revision 7 carries `entity_topic_links`
 * (`rows`); revision 6 has no such file and carries an empty `label_changes` instead.
 */
export async function publishMoneyBundle(
  bucket: DataBucket,
  opts: { revision: 6 | 7; rows?: readonly Record<string, unknown>[] },
): Promise<KindManifest> {
  const name = opts.revision === 7 ? 'entity_topic_links' : 'label_changes';
  const rows = opts.revision === 7 ? (opts.rows ?? topicRows()) : [];
  const bytes = encodeNdjsonGz(rows);
  const path = `${name}.ndjson.gz`;
  await bucket.putBytes(bucketKeys.bundleFile(MONEY_VERSION, path), bytes, 'application/gzip');
  const manifest: KindManifest = {
    format: 'citizenrun-bundle',
    kind: 'money',
    version: MONEY_VERSION,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: opts.revision,
    created_at: '2026-12-01T12:00:00.000Z',
    git_sha: 'a'.repeat(40),
    scopes: ['federal'],
    bodies: [],
    rule_version: null,
    rubric_version: null,
    files: [
      {
        name,
        part: '',
        path,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
        rows: rows.length,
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
    moneyPointerKey(),
    {
      kind: 'money',
      version: MONEY_VERSION,
      manifest: `bundles/${MONEY_VERSION}/manifest.json`,
      published_at: '2026-12-01T12:00:00.000Z',
    },
    KindPointerSchema,
  );
  return manifest;
}

/** Stores `text` (the fixture `cm.txt` by default) as `cm.txt` inside `datasets/fec-cm/<edition>/<file>`. */
export async function putCmFile(
  bucket: DataBucket,
  opts: { text?: string; edition?: string; file?: string } = {},
): Promise<void> {
  const zip = storedZip([
    { name: 'cm.txt', data: Buffer.from(opts.text ?? moneyFixtureText('zz-cm.txt')) },
  ]);
  await bucket.putBytes(
    bucketKeys.dataset('fec-cm', opts.edition ?? CM_EDITION, opts.file ?? 'cm26.zip'),
    zip,
    'application/zip',
  );
}

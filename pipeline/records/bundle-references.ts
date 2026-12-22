// Only the worker knows which full edition actually loaded. A newer full pointer
// can name a held or rejected edition. Check the references that the records
// loader will stage against the active edition before writing a new bundle.
import { Readable } from 'node:stream';
import {
  BUNDLE_SCHEMA_REVISION,
  BundleManifestSchema,
  SourceKeySchema,
  SlugSchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import {
  manifestDigestNow,
  readManifest,
  verifiedRows,
} from '../ops/office-coverage/report/reader.ts';
import type { LastRecordsBundle } from './bundle-inputs.ts';

// A load failure leaves a terminal version in the worker. Permit one new
// version after full acceptance even when the input fingerprint did not change.
// Its publication time is after that load, so another rejection cannot loop.
export function retryReferences(
  loads: BundleLoadStatus | null,
  full: string,
  last: LastRecordsBundle | null,
  now: Date,
): boolean {
  const records = loads?.loads.find((r) => r.kind === 'records');
  const active = loads?.loads.find((r) => r.kind === 'full')?.active;
  return (
    last !== null &&
    records?.latest === last.version &&
    records.status === 'rejected' &&
    records.failed_gate === 'references' &&
    active?.version === full &&
    Date.parse(active.loaded_at) <= now.getTime() &&
    Date.parse(active.loaded_at) > Date.parse(last.published_at)
  );
}

type File = { name: string; part: string; bytes: Uint8Array; rows: number; sha256: string };
const reference = z.object({
  person_key: SourceKeySchema.nullish(),
  office_key: SlugSchema.nullish(),
  jurisdiction_key: SourceKeySchema.nullish(),
});
const relevant = new Set([
  'measure_sponsors',
  'member_votes',
  'record_body_members',
  'position_claims',
  'person_quotes',
  'person_documents',
  'committee_seats',
  'member_attendance',
  'position_summaries',
  'executive_actions',
  'record_bodies',
]);
const bySource = z.object({ source_key: SourceKeySchema }).transform((r) => r.source_key);
const bySlug = z.object({ slug: SlugSchema }).transform((r) => r.slug);

async function loadedParts(bucket: DataBucket, version: string | undefined) {
  const hashes = new Map<string, string>();
  if (!version) return hashes;
  try {
    const { manifest } = await readManifest(bucket, version, KindManifestSchema, 'records');
    if (manifest.kind === 'records') {
      for (const f of manifest.files) if (f.part) hashes.set(f.name + '/' + f.part, f.sha256);
    }
  } catch {
    // No reliable baseline: check all parts. The loader always stages unparted files.
  }
  return hashes;
}

function add(counts: Map<string, number>, key: string | null | undefined) {
  if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** Null allows the existing gates to proceed. A refusal is aggregate only.
 * No receipt or a stale receipt cannot establish a mismatch. A known mismatch
 * needs a verified active manifest and files, even when the edition is older. */
export async function activeReferenceFailure(
  bucket: DataBucket,
  loads: BundleLoadStatus | null,
  full: string,
  files: readonly File[],
): Promise<string | null> {
  if (!loads) return null;
  const receipt = loads.loads.find((r) => r.kind === 'full');
  if (!receipt || receipt.active?.version === full) return null;
  const active = receipt.active?.version;
  if (!active) return receipt.latest === full ? `active=none published=${full}` : null;
  const editions = `active=${active} published=${full}`;
  try {
    const hashes = await loadedParts(
      bucket,
      loads.loads.find((r) => r.kind === 'records')?.active?.version,
    );
    const counts = {
      people: new Map<string, number>(),
      offices: new Map<string, number>(),
      jurisdictions: new Map<string, number>(),
    };
    for (const f of files) {
      if (!relevant.has(f.name) || f.rows === 0 || hashes.get(f.name + '/' + f.part) === f.sha256)
        continue;
      let n = 0;
      for await (const row of readNdjsonGz(Readable.from([f.bytes]), reference)) {
        n++;
        // F9 resolves these through candidacy_filings, not people.source_key.
        if (!row.person_key?.startsWith('filing:')) add(counts.people, row.person_key);
        add(counts.offices, row.office_key);
        add(counts.jurisdictions, row.jurisdiction_key);
      }
      if (n !== f.rows) throw Error('records count');
    }
    if (!counts.people.size && !counts.offices.size && !counts.jurisdictions.size) return null;
    const pin = await readManifest(bucket, active, BundleManifestSchema, 'full');
    if (pin.manifest.kind !== 'full' || pin.manifest.schema_revision > BUNDLE_SCHEMA_REVISION)
      throw Error('full manifest');
    const failures: string[] = [];
    for (const name of ['people', 'offices', 'jurisdictions'] as const) {
      const pending = counts[name];
      if (pending.size === 0) continue;
      const parts = pin.manifest.files.filter((f) => f.name === name);
      if (!parts.length || new Set(parts.map((f) => f.path)).size !== parts.length)
        throw Error('full parts');
      for (const f of parts) {
        if (f.path.split('/').includes('..')) throw Error('full path');
        let n = 0;
        for await (const key of verifiedRows(
          bucket,
          pin.key,
          { ...f, part: f.state ?? '' },
          name === 'offices' ? bySlug : bySource,
          name,
        )) {
          n++;
          pending.delete(key);
        }
        if (n !== f.rows) throw Error('full count');
      }
      if (pending.size) {
        const refs = [...pending.values()].reduce((sum, n) => sum + n, 0);
        failures.push(`${name}=${String(pending.size)} refs=${String(refs)}`);
      }
    }
    if ((await manifestDigestNow(bucket, pin.key)) !== pin.sha256) throw Error('full moved');
    return failures.length ? `${editions} missing ${failures.join(' ')}` : null;
  } catch {
    return `${editions} verification unavailable`;
  }
}

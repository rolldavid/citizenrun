// Only the worker knows which full edition actually loaded. A newer full pointer
// can name a held or rejected edition. Check the references that the records
// loader will stage against the active edition before writing a new bundle.
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import {
  BUNDLE_SCHEMA_REVISION,
  BundleManifestSchema,
  SourceKeySchema,
  SlugSchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { gzipFixed, sha256Hex } from '../bundle/files.ts';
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

/** Maximum share of bundle rows (in percent) that may be held back for missing people before refusing the bundle. */
export const HOLD_BACK_MAX_PERCENT = 2.5;

export type ActiveReferencesResolution<T extends File> =
  | {
      readonly kind: 'ok';
      readonly exit: 'no_report' | 'same_edition' | 'no_refs' | 'all_resolved';
      readonly filesChecked: number;
    }
  | {
      readonly kind: 'held_back';
      readonly exit: 'held_back';
      readonly active: string;
      readonly published: string;
      readonly filesChecked: number;
      readonly files: T[];
      readonly missingPeople: number;
      readonly heldBackRows: number;
      readonly totalRows: number;
      readonly byFile: Record<string, number>;
    }
  | {
      readonly kind: 'refused';
      readonly exit:
        'no_active' | 'missing_references' | 'over_threshold' | 'verification_unavailable';
      readonly detail: string;
      readonly filesChecked: number;
    };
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

function filterHeldBackFiles<T extends File>(
  files: readonly T[],
  missingPeople: ReadonlySet<string>,
): { files: T[]; heldBackRows: number; byFile: Record<string, number> } {
  const heldBackActions = new Set<string>();
  const byFile: Record<string, number> = {};
  let heldBackRows = 0;

  const firstPass = files.map((file) => {
    if (!relevant.has(file.name) || file.name === 'record_bodies' || file.rows === 0) {
      return file;
    }
    const text = gunzipSync(file.bytes).toString('utf8');
    const lines = text.split('\n').filter((line) => line.length > 0);
    const kept: string[] = [];
    let dropped = 0;
    for (const line of lines) {
      const parsed = JSON.parse(line) as { person_key?: unknown; key?: unknown };
      const personKey = typeof parsed.person_key === 'string' ? parsed.person_key : null;
      if (personKey !== null && !personKey.startsWith('filing:') && missingPeople.has(personKey)) {
        dropped += 1;
        if (file.name === 'executive_actions' && typeof parsed.key === 'string') {
          heldBackActions.add(parsed.key);
        }
        continue;
      }
      kept.push(line);
    }
    if (dropped === 0) {
      return file;
    }
    heldBackRows += dropped;
    byFile[file.name] = (byFile[file.name] ?? 0) + dropped;
    const bytes = gzipFixed(kept.map((line) => `${line}\n`).join(''));
    return {
      ...file,
      bytes,
      rows: kept.length,
      sha256: sha256Hex(bytes),
    };
  });

  if (heldBackActions.size === 0) {
    return { files: firstPass, heldBackRows, byFile };
  }

  const secondPass = firstPass.map((file) => {
    if (file.name !== 'executive_action_labels' || file.rows === 0) {
      return file;
    }
    const text = gunzipSync(file.bytes).toString('utf8');
    const lines = text.split('\n').filter((line) => line.length > 0);
    const kept: string[] = [];
    let dropped = 0;
    for (const line of lines) {
      const parsed = JSON.parse(line) as { action_key?: unknown };
      if (typeof parsed.action_key === 'string' && heldBackActions.has(parsed.action_key)) {
        dropped += 1;
        continue;
      }
      kept.push(line);
    }
    if (dropped === 0) {
      return file;
    }
    heldBackRows += dropped;
    byFile[file.name] = (byFile[file.name] ?? 0) + dropped;
    const bytes = gzipFixed(kept.map((line) => `${line}\n`).join(''));
    return {
      ...file,
      bytes,
      rows: kept.length,
      sha256: sha256Hex(bytes),
    };
  });

  return { files: secondPass, heldBackRows, byFile };
}

/**
 * Verifies references against the active full edition. When only people are missing and the
 * affected rows are at most HOLD_BACK_MAX_PERCENT (2.5%) of the bundle's total rows, holds back
 * only those rows instead of refusing the entire bundle.
 */
export async function resolveActiveReferences<T extends File>(
  bucket: DataBucket,
  loads: BundleLoadStatus | null,
  full: string,
  files: readonly T[],
): Promise<ActiveReferencesResolution<T>> {
  if (!loads) return { kind: 'ok', exit: 'no_report', filesChecked: 0 };
  const receipt = loads.loads.find((r) => r.kind === 'full');
  if (!receipt || receipt.active?.version === full) {
    return { kind: 'ok', exit: 'same_edition', filesChecked: 0 };
  }
  const active = receipt.active?.version;
  if (!active) {
    return receipt.latest === full
      ? {
          kind: 'refused',
          exit: 'no_active',
          detail: `active=none published=${full}`,
          filesChecked: 0,
        }
      : { kind: 'ok', exit: 'no_report', filesChecked: 0 };
  }
  const editions = `active=${active} published=${full}`;
  let filesChecked = 0;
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
      filesChecked += 1;
      let n = 0;
      for await (const row of readNdjsonGz(Readable.from([f.bytes]), reference)) {
        n++;
        // Filing-keyed rows resolve through candidacy_filings, not people.source_key.
        if (!row.person_key?.startsWith('filing:')) add(counts.people, row.person_key);
        add(counts.offices, row.office_key);
        add(counts.jurisdictions, row.jurisdiction_key);
      }
      if (n !== f.rows) throw Error('records count');
    }
    if (!counts.people.size && !counts.offices.size && !counts.jurisdictions.size) {
      return { kind: 'ok', exit: 'no_refs', filesChecked };
    }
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
    if (failures.length === 0) {
      return { kind: 'ok', exit: 'all_resolved', filesChecked };
    }
    if (counts.offices.size === 0 && counts.jurisdictions.size === 0 && counts.people.size > 0) {
      const totalRows = files.reduce((sum, f) => sum + f.rows, 0);
      const filtered = filterHeldBackFiles(files, new Set(counts.people.keys()));
      if (
        filtered.heldBackRows > 0 &&
        filtered.heldBackRows * 100 <= totalRows * HOLD_BACK_MAX_PERCENT
      ) {
        return {
          kind: 'held_back',
          exit: 'held_back',
          active,
          published: full,
          filesChecked,
          files: filtered.files,
          missingPeople: counts.people.size,
          heldBackRows: filtered.heldBackRows,
          totalRows,
          byFile: filtered.byFile,
        };
      }
      return {
        kind: 'refused',
        exit: 'over_threshold',
        detail: `${editions} missing ${failures.join(' ')}`,
        filesChecked,
      };
    }
    return {
      kind: 'refused',
      exit: 'missing_references',
      detail: `${editions} missing ${failures.join(' ')}`,
      filesChecked,
    };
  } catch {
    return {
      kind: 'refused',
      exit: 'verification_unavailable',
      detail: `${editions} verification unavailable`,
      filesChecked,
    };
  }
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
  const resolved = await resolveActiveReferences(bucket, loads, full, files);
  return resolved.kind === 'refused' ? resolved.detail : null;
}

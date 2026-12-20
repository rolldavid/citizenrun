// Reuse the office scan for assignments. Stream each additional file once, bounded
// by shard count. A missing edition is distinct from an empty verified file.
import {
  BExecutiveActionSchema,
  BMemberAttendanceSchema,
  BPersonSchema,
  BUNDLE_SCHEMA_REVISION,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import {
  BMeasureLabelSchema,
  BMemberVoteSchema,
  BMoneyPersonCycleSchema,
  BPersonQuoteSchema,
  BPositionClaimSchema,
  BRecordBodyMemberSchema,
  BRollCallSchema,
  KindManifestSchema,
  KindPointerSchema,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { manifestDigestNow, readManifest, verifiedRows } from '../office-coverage/report/reader.ts';
import type { ManifestFile } from '../office-coverage/report/reader.ts';
import { signals, signalSource } from './holder-signals.ts';
import type { HolderSignals, Signal } from './holder-signals.ts';

export async function editionPins(bucket: DataBucket) {
  const [full, records, money] = await Promise.all([
    bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema),
    bucket.getJson(bucketKeys.bundlesIndexPrefix() + 'records.json', KindPointerSchema),
    bucket.getJson(bucketKeys.bundlesIndexPrefix() + 'money.json', KindPointerSchema),
  ]);
  if (
    full?.kind !== 'full' ||
    (records && records.kind !== 'records') ||
    (money && money.kind !== 'money')
  )
    throw Error('Invalid assignment inputs');
  return { full: full.version, records: records?.version ?? null, money: money?.version ?? null };
}

type Part = Omit<ManifestFile, 'part'> & { part?: string; state?: string | null };
async function consume<T>(
  bucket: DataBucket,
  key: string,
  files: readonly Part[],
  name: string,
  schema: z.ZodType<T>,
  add: (value: T) => void,
) {
  const parts = files.filter((f) => f.name === name);
  if (!parts.length || new Set(parts.map((f) => f.path)).size !== parts.length)
    throw Error('Incomplete assignment files');
  for (let i = 0; i < parts.length; i += 4) {
    await Promise.all(
      parts.slice(i, i + 4).map(async (f) => {
        let n = 0;
        for await (const row of verifiedRows(
          bucket,
          key,
          { ...f, part: f.part ?? f.state ?? '' },
          schema,
          name,
        )) {
          add(row);
          n++;
        }
        if (n !== f.rows) throw Error('Assignment row count mismatch');
      }),
    );
  }
}

export async function readHolderInputs(
  bucket: DataBucket,
  full: string,
  fullDigest: string,
  data: HolderSignals,
) {
  const pins = await editionPins(bucket);
  if (pins.full !== full) throw Error('Inventory changed');
  const inventory = await readManifest(bucket, full, BundleManifestSchema, 'full:manifest');
  if (
    inventory.sha256 !== fullDigest ||
    inventory.manifest.kind !== 'full' ||
    inventory.manifest.schema_revision > BUNDLE_SCHEMA_REVISION
  )
    throw Error('Assignment inventory changed');
  const checks = new Map([[inventory.key, inventory.sha256]]);
  await consume(
    bucket,
    inventory.key,
    inventory.manifest.files,
    'people',
    BPersonSchema,
    data.person,
  );
  const unavailable = new Set<Signal>(signals.filter((name) => pins[signalSource[name]] === null));
  const scopes: { records: string[]; money: string[] } = { records: [], money: [] };
  for (const kind of ['records', 'money'] as const) {
    const version = pins[kind];
    if (!version) continue;
    const { manifest, key, sha256 } = await readManifest(
      bucket,
      version,
      KindManifestSchema,
      kind + ':manifest',
    );
    if (
      manifest.kind !== kind ||
      manifest.schema_revision > BUNDLE_SCHEMA_REVISION ||
      manifest.checks.some((c) => !c.passed)
    )
      throw Error('Unsupported assignment edition');
    checks.set(key, sha256);
    scopes[kind] = [...manifest.scopes].sort();
    const scan = <T>(
      name: string,
      schema: z.ZodType<T>,
      add: (row: T) => void,
      optional: Signal[] = [],
    ) => {
      if (optional.length && !manifest.files.some((file) => file.name === name)) {
        for (const field of optional) unavailable.add(field);
        return Promise.resolve();
      }
      return consume(bucket, key, manifest.files, name, schema, add);
    };
    if (kind === 'money') {
      await scan('money_person_cycles', BMoneyPersonCycleSchema, data.money);
      continue;
    }
    await scan('record_body_members', BRecordBodyMemberSchema, data.member);
    await scan('measure_labels', BMeasureLabelSchema, data.label);
    await scan('roll_calls', BRollCallSchema, data.call);
    await scan('member_votes', BMemberVoteSchema, data.vote);
    await scan('position_claims', BPositionClaimSchema, data.position, [
      'votePosition',
      'sponsorship',
    ]);
    await scan('member_attendance', BMemberAttendanceSchema, data.attendance, ['attendance']);
    await scan('executive_actions', BExecutiveActionSchema, data.executive, ['executiveAction']);
    await scan('person_quotes', BPersonQuoteSchema, data.quote, ['personQuote']);
  }
  const rows = data.rows();
  async function verify() {
    for (const [key, sha] of checks)
      if ((await manifestDigestNow(bucket, key)) !== sha)
        throw Error('Assignment manifest changed');
    if (JSON.stringify(await editionPins(bucket)) !== JSON.stringify(pins))
      throw Error('Assignment edition changed');
  }
  await verify();
  return { pins, rows, unavailable, scopes, verify };
}

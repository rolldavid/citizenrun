// What the two sample builders of PIPE-sample-money-records share: the error, the base sample of
// `<outDir>/full/` (its people, filings, current federal officeholders and their parties), the
// line readers, the bundle key check and the folder swap. Pure helpers and disk reads only; no
// bucket write.
import { gunzipSync } from 'node:zlib';
import { readFile, rename, rm } from 'node:fs/promises';
import { join, posix } from 'node:path';
import {
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import type { BFiling, BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { sha256Hex } from './files.ts';

export type SampleErrorCode =
  | 'sample.money_bundle_missing'
  | 'sample.source_invalid'
  | 'sample.base_missing'
  | 'sample.gate_failed';

/** A sample that cannot be built; its detail names a file, a line number or a gate, never a row. */
export class SampleError extends Error {
  override readonly name = 'SampleError';
  readonly code: SampleErrorCode;
  readonly detail: string;

  constructor(code: SampleErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

export type BaseSample = {
  personKeys: ReadonlySet<string>;
  filingKeys: ReadonlySet<string>;
  /** person key -> chamber, for each current federal officeholder of the base sample */
  currentFederalOfficeholders: ReadonlyMap<string, 'house' | 'senate'>;
  /** person key, or `filing:<filing key>`, -> party; a person whose party is not known is absent */
  parties: ReadonlyMap<string, string>;
};

/** Person keys and `filing:<filing key>` keys: a person reference is either. */
export type KeptPeople = ReadonlySet<string>;

export const MANIFEST_FILE = 'manifest.json';
export const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const FULL_DIR = 'full';
const FILING_PERSON = 'filing:';

const CHAMBER_OF_OFFICE_TYPE: ReadonlyMap<string, 'house' | 'senate'> = new Map([
  ['us-house', 'house'],
  ['us-senate', 'senate'],
]);

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The base sample's people, filings, current federal officeholders and parties, from its `full/` rows. */
export function baseSampleFrom(rows: {
  people: readonly (Pick<BPerson, 'source_key'> & { party?: string | null })[];
  officeholders: readonly Pick<BOfficeholder, 'person_key' | 'office_key' | 'until'>[];
  offices: readonly Pick<BOffice, 'source_key' | 'office_type_id'>[];
  filings: readonly (Pick<BFiling, 'filing_key'> & { raw?: { party: string | null } })[];
}): BaseSample {
  const chamberOfOffice = new Map<string, 'house' | 'senate'>();
  for (const office of rows.offices) {
    const chamber = CHAMBER_OF_OFFICE_TYPE.get(office.office_type_id);
    if (chamber !== undefined) {
      chamberOfOffice.set(office.source_key, chamber);
    }
  }
  const holders = new Map<string, 'house' | 'senate'>();
  for (const holder of rows.officeholders) {
    const chamber = chamberOfOffice.get(holder.office_key);
    if (holder.until === null && chamber !== undefined) {
      holders.set(holder.person_key, chamber);
    }
  }
  const parties = new Map<string, string>();
  for (const person of rows.people) {
    if (person.party !== undefined && person.party !== null) {
      parties.set(person.source_key, person.party);
    }
  }
  for (const filing of rows.filings) {
    const party = filing.raw?.party ?? null;
    if (party !== null) {
      parties.set(`${FILING_PERSON}${filing.filing_key}`, party);
    }
  }
  return {
    personKeys: new Set(rows.people.map((p) => p.source_key)),
    filingKeys: new Set(rows.filings.map((f) => f.filing_key)),
    currentFederalOfficeholders: holders,
    parties,
  };
}

/** The base sample's people by person key, and each filing's person as `filing:<filing key>`. */
export function keptPeople(base: BaseSample): KeptPeople {
  return new Set([
    ...base.personKeys,
    ...[...base.filingKeys].map((key) => `${FILING_PERSON}${key}`),
  ]);
}

export function gzLines(bytes: Uint8Array): string[] {
  const lines = gunzipSync(bytes).toString('utf8').split('\n');
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return lines;
}

export function parseLine<T>(line: string, schema: z.ZodType<T>): T | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `<outDir>/full/`: its manifest and the four files the selection reads, each checked against the manifest. */
export async function readBase(outDir: string): Promise<BaseSample> {
  const dir = join(outDir, FULL_DIR);
  let manifestText: string;
  try {
    manifestText = await readFile(join(dir, MANIFEST_FILE), 'utf8');
  } catch {
    throw new SampleError('sample.base_missing', `${FULL_DIR}/${MANIFEST_FILE} does not exist`);
  }
  const manifest = BundleManifestSchema.safeParse(JSON.parse(manifestText) as unknown);
  if (!manifest.success || manifest.data.kind !== 'full') {
    throw new SampleError(
      'sample.base_missing',
      `${FULL_DIR}/${MANIFEST_FILE} is not a full manifest`,
    );
  }
  const files = manifest.data.files;
  const read = async <T>(name: string, schema: z.ZodType<T>): Promise<T[]> => {
    const entry = files.find((file) => file.name === name);
    if (entry === undefined) {
      throw new SampleError('sample.base_missing', `the base manifest lists no ${name} file`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(dir, entry.path));
    } catch {
      throw new SampleError('sample.base_missing', `${FULL_DIR}/${entry.path} does not exist`);
    }
    if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
      throw new SampleError(
        'sample.base_missing',
        `${FULL_DIR}/${entry.path} differs from its manifest`,
      );
    }
    const out: T[] = [];
    for (const [i, line] of gzLines(bytes).entries()) {
      const parsed = parseLine(line, schema);
      if (parsed === null) {
        throw new SampleError(
          'sample.base_missing',
          `${name} line ${String(i + 1)} fails its schema`,
        );
      }
      out.push(parsed);
    }
    return out;
  };
  return baseSampleFrom({
    people: await read('people', BPersonSchema),
    officeholders: await read('officeholders', BOfficeholderSchema),
    offices: await read('offices', BOfficeSchema),
    filings: await read('filings', BFilingSchema),
  });
}

/** The bucket key of a manifest's `path` inside `bundles/<version>/`; one that leaves it is refused. */
export function bundleKey(version: string, path: string): string {
  const folder = `bundles/${version}/`;
  const key = posix.normalize(path.startsWith('bundles/') ? path : `${folder}${path}`);
  if (!key.startsWith(folder) || key.split('/').includes('..')) {
    throw new SampleError('sample.source_invalid', `the manifest path ${path} leaves its bundle`);
  }
  try {
    return bucketKeys.bundleFile(version, key.slice(folder.length));
  } catch {
    throw new SampleError('sample.source_invalid', `the manifest path ${path} is not a bundle key`);
  }
}

/** Replaces `<outDir>/<target>` with the complete `<outDir>/<tmp>`; the old folder goes only once the new one is in place. */
export async function swapFolder(outDir: string, tmp: string, target: string): Promise<void> {
  const to = join(outDir, target);
  const old = join(outDir, `.${target}-old`);
  await rm(old, { recursive: true, force: true });
  let hadOld = true;
  try {
    await rename(to, old);
  } catch {
    hadOld = false;
  }
  await rename(join(outDir, tmp), to);
  if (hadOld) {
    await rm(old, { recursive: true, force: true });
  }
}

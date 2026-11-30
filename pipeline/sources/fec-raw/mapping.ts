// fecfile's field-position mapping of the `.fec` format (DATA-funding-fec-mapping; PC12B-21). This
// module is the only reader of data/funding/fec-mapping/.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export type FecMapping = {
  readonly forms: readonly {
    readonly formPattern: RegExp;
    readonly versions: readonly {
      readonly versionPattern: RegExp;
      readonly fields: readonly string[];
    }[];
  }[];
};

/** A mapping file that is not of fecfile's shape, or whose bytes differ from its source record. */
export class FecMappingInvalid extends Error {
  override readonly name = 'FecMappingInvalid';
}

const MappingFileSchema = z.record(
  z.string().min(1).max(200),
  z.record(z.string().min(1).max(200), z.array(z.string().max(200)).max(400)),
);

const SourceRecordSchema = z.strictObject({
  project: z.literal('fecfile'),
  version: z.string().regex(/^[0-9a-f]{40}$/),
  url: z.url({ protocol: /^https$/ }),
  licence: z.literal('Apache-2.0'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

// fecfile tests each pattern with Python's re.match: anchored at the start, case-insensitive.
// The sticky flag gives the same anchoring to every alternative.
function compile(pattern: string): RegExp {
  try {
    return new RegExp(pattern, 'iy');
  } catch {
    throw new FecMappingInvalid('a mapping pattern is not a regular expression');
  }
}

function matchesAtStart(pattern: RegExp, value: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

/** The file's structure, in file order: form patterns, each with its version patterns and field lists. */
export function parseFecMapping(json: unknown): FecMapping {
  const parsed = MappingFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new FecMappingInvalid('the mapping file is not of the expected shape');
  }
  return {
    forms: Object.entries(parsed.data).map(([formPattern, versions]) => ({
      formPattern: compile(formPattern),
      versions: Object.entries(versions).map(([versionPattern, fields]) => ({
        versionPattern: compile(versionPattern),
        fields: Object.freeze([...fields]),
      })),
    })),
  };
}

export const FEC_MAPPING_DIR = join('data', 'funding', 'fec-mapping');

/** Reads source.json and mapping.json; a mapping whose SHA-256 is not the recorded one throws. */
export function loadFecMapping(repoRoot: string): FecMapping {
  const dir = join(repoRoot, FEC_MAPPING_DIR);
  const source = SourceRecordSchema.safeParse(
    JSON.parse(readFileSync(join(dir, 'source.json'), 'utf8')) as unknown,
  );
  if (!source.success) {
    throw new FecMappingInvalid('source.json is not a fecfile source record');
  }
  const bytes = readFileSync(join(dir, 'mapping.json'));
  if (createHash('sha256').update(bytes).digest('hex') !== source.data.sha256) {
    throw new FecMappingInvalid('mapping.json does not match the hash in source.json');
  }
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    throw new FecMappingInvalid('mapping.json is not JSON');
  }
  return parseFecMapping(json);
}

/**
 * The field names of a record type in a format version: the first form pattern that matches the
 * record type, then its first version pattern that matches the version; null when either is missing.
 */
export function fieldsFor(
  mapping: FecMapping,
  recordType: string,
  version: string,
): readonly string[] | null {
  const form = mapping.forms.find((entry) => matchesAtStart(entry.formPattern, recordType));
  if (form === undefined) {
    return null;
  }
  return (
    form.versions.find((entry) => matchesAtStart(entry.versionPattern, version))?.fields ?? null
  );
}

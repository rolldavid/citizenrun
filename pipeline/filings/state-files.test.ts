import { filingKey } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fixtureFilingRow, memoryBucket } from '../testing/filings.ts';
import {
  AttemptsFileSchema,
  PartsFileSchema,
  PublishedFileSchema,
  SourceFailureSchema,
  SourceSnapshotSchema,
  filingsNdjson,
  isComplete,
  mergeParts,
  metaFileName,
  parseMetaFileName,
  readAttempts,
  readParts,
  readPublished,
  readSourceSnapshot,
  rowsSha256,
  sourceFileKey,
} from './state-files.ts';

const SHA = 'a'.repeat(64);
const AT = '2027-05-04T09:29:00.000Z';

function filing(name: string): BFiling {
  const raw = fixtureFilingRow({ name });
  const key = filingKey({
    state: 'ZZ',
    source: 'zz-fixture',
    electionDate: raw.election_date,
    officeText: raw.office_text,
    rawName: raw.name,
  });
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-fixture',
    state: 'ZZ',
    election_kind: 'general',
    office_hint: null,
    raw,
  };
}

const EXAMPLES: readonly { name: string; schema: z.ZodType; value: Record<string, unknown> }[] = [
  {
    name: 'SourceSnapshotSchema',
    schema: SourceSnapshotSchema,
    value: {
      source: 'zz-fixture',
      state: 'ZZ',
      snapshot: 'full',
      url: 'https://example.test/fixture-list',
      fetched_at: AT,
      rows: 2,
      rows_sha256: SHA,
      parse_errors: 0,
      raw_key: 'raw/filings/ZZ/2027-05-04/zz-fixture/092900Z.csv',
      raw_sha256: SHA,
      etag: '"fixture"',
      last_modified: null,
      party_labels: ['Fixture Party'],
      status_labels: [],
      run_id: 'fixture-run',
    },
  },
  {
    name: 'SourceFailureSchema',
    schema: SourceFailureSchema,
    value: {
      stage: 's08-filings',
      state: 'ZZ',
      source: 'zz-fixture',
      run_id: 'fixture-run',
      attempted_at: AT,
      reason: 'format',
      detail: 'format',
    },
  },
  {
    name: 'AttemptsFileSchema entry',
    schema: AttemptsFileSchema,
    value: { 'zz-fixture': { state: 'ZZ', attempted_at: AT, outcome: 'not_modified' } },
  },
  {
    name: 'PublishedFileSchema entry',
    schema: PublishedFileSchema,
    value: {
      'zz-fixture': {
        state: 'ZZ',
        rows: 2,
        rows_sha256: SHA,
        version: '20270504T092900Z-filings',
        published_at: AT,
      },
    },
  },
  {
    name: 'PartsFileSchema entry',
    schema: PartsFileSchema,
    value: { 'https://example.test/fixture-list?e=1': { label: 'Fixture Election', seen_at: AT } },
  },
];

/** The example with one extra key: at the top of a record, or inside a record file's entry. */
function withExtraKey(value: Record<string, unknown>): Record<string, unknown> {
  if ('source' in value || 'stage' in value) {
    return { ...value, extra: 1 };
  }
  const [key, entry] = Object.entries(value)[0] ?? ['', {}];
  return { [key]: { ...(entry as Record<string, unknown>), extra: 1 } };
}

describe('the state file schemas', () => {
  for (const example of EXAMPLES) {
    it(`${example.name} accepts its example and rejects an extra key`, () => {
      expect(example.schema.safeParse(example.value).success).toBe(true);
      expect(example.schema.safeParse(withExtraKey(example.value)).success).toBe(false);
    });
  }

  it('a failure record holds a none reason only', () => {
    const failure = EXAMPLES[1]?.value ?? {};
    expect(SourceFailureSchema.safeParse({ ...failure, reason: 'won' }).success).toBe(false);
  });
});

describe('rowsSha256', () => {
  it('is the same for two orders of the same rows', () => {
    const rows = [filing('Fixture Person'), filing('Another Fixture'), filing('Ébauche Fixture')];
    expect(rowsSha256(rows)).toBe(rowsSha256([...rows].reverse()));
  });

  it('differs when one character of one name changes', () => {
    const rows = [filing('Fixture Person'), filing('Another Fixture')];
    expect(rowsSha256(rows)).not.toBe(
      rowsSha256([filing('Fixture Persom'), filing('Another Fixture')]),
    );
  });

  it('hashes the rows sorted by source key in byte order, keys in schema order', () => {
    const upper = filing('Zed Fixture');
    const accented = filing('Émile Fixture');
    const text = filingsNdjson([accented, upper]);
    const lines = text.split('\n');
    // 'Z' (0x5A) sorts before 'É' (0xC3 0x89 in UTF-8), whatever the UTF-16 order says.
    expect(lines[0]).toContain('Zed Fixture');
    expect(lines[1]).toContain('Émile Fixture');
    expect(Object.keys(JSON.parse(lines[0] ?? '{}') as object)).toEqual([
      'source_key',
      'filing_key',
      'source',
      'state',
      'election_kind',
      'office_hint',
      'raw',
    ]);
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('the readers', () => {
  it('read a file that fails its schema as absent and log its key only', async () => {
    const { log, lines } = captureLogger();
    const bucket = createMemoryBucket({ log });
    await bucket.putBytes(
      bucketKeys.filingsAttempts(),
      Buffer.from('{"zz-fixture":{"state":"zz"}}'),
      'application/json',
    );
    await bucket.putBytes(
      bucketKeys.filingsPublished(),
      Buffer.from('not json'),
      'application/json',
    );
    await bucket.putBytes(
      bucketKeys.filingsParts('zz-fixture'),
      Buffer.from('[]'),
      'application/json',
    );
    await bucket.putBytes(
      sourceFileKey('ZZ', 'zz-fixture', 'snapshot'),
      Buffer.from('{}'),
      'application/json',
    );
    expect(await readAttempts(bucket)).toEqual({});
    expect(await readPublished(bucket)).toEqual({});
    expect(await readParts(bucket, 'zz-fixture')).toEqual({});
    expect(await readSourceSnapshot(bucket, 'ZZ', 'zz-fixture')).toBeNull();
    const invalid = lines.filter((line) => line.parsed.event === 'index_file.invalid');
    expect(invalid).toHaveLength(4);
    for (const line of invalid) {
      expect(Object.keys(line.parsed).sort()).toEqual([
        'event',
        'level',
        'objectKey',
        'service',
        'time',
      ]);
    }
  });
});

describe('the parts of a source whose lists share one address', () => {
  const PAGE = 'https://example.test/lists';
  const part = (label: string, day: number) => ({
    url: PAGE,
    label,
    seenAt: `2027-01-${String(day).padStart(2, '0')}T09:00:00.000Z`,
  });
  const complete = (bucket: ReturnType<typeof memoryBucket>, day: number) =>
    isComplete(bucket, 'zz-fixture', {
      errors: 0,
      startedAt: new Date(part('', day).seenAt),
    });

  it('are told apart, so that one of them missing is seen', async () => {
    const bucket = memoryBucket();
    // What the code before this one wrote is not a part that is missing.
    await mergeParts(bucket, 'zz-fixture', [part('Primary', 8)]);
    await mergeParts(bucket, 'zz-fixture', [part('Primary', 9), part('General', 9)], {
      sharedUrl: true,
    });
    expect(Object.keys(await readParts(bucket, 'zz-fixture'))).toEqual([
      `${PAGE}#Primary`,
      `${PAGE}#General`,
    ]);
    expect(await complete(bucket, 9)).toBe(true);
    await mergeParts(bucket, 'zz-fixture', [part('General', 10)], { sharedUrl: true });
    expect(await complete(bucket, 10)).toBe(false);
  });
});

describe('metaFileName', () => {
  it('names a source file in _meta.json with letters, digits and underscores only', () => {
    expect(metaFileName('nc-sbe', 'rows')).toBe('nc_sbe');
    expect(metaFileName('nc-sbe', 'facts')).toBe('nc_sbe_facts');
    expect(metaFileName('nc-sbe', 'snapshot')).toBe('nc_sbe_snapshot');
    expect(parseMetaFileName('nc_sbe_facts', ['nc-sbe', 'wa-sos'])).toEqual({
      source: 'nc-sbe',
      kind: 'facts',
    });
    expect(parseMetaFileName('other', ['nc-sbe'])).toBeNull();
  });
});

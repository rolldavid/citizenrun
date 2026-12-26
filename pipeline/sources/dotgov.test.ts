import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import {
  DOTGOV_DATASET,
  DOTGOV_FILE,
  DOTGOV_HEADER,
  DOTGOV_URL,
  DotgovFormatError,
  ensureDotgovEdition,
  loadDotgov,
  readDotgov,
  storedUnitDomains,
} from './dotgov.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'dotgov', 'zz-current-full.csv');
const CONTACT = 'fixture@example.test';

async function fixture(): Promise<Uint8Array> {
  return new Uint8Array(await readFile(FIXTURE));
}

async function storeEdition(
  bucket: ReturnType<typeof scriptedRun>['bucket'],
  edition: string,
  bytes: Uint8Array,
): Promise<void> {
  await bucket.putBytes(
    bucketKeys.dataset(DOTGOV_DATASET, edition, DOTGOV_FILE),
    bytes,
    'text/csv',
  );
  await bucket.putJson(
    bucketKeys.dataset(DOTGOV_DATASET, edition, EDITION_RECORD_FILE),
    {
      dataset: DOTGOV_DATASET,
      edition,
      downloaded_on: edition,
      source_url: DOTGOV_URL,
      seeded: false,
      files: [
        {
          name: DOTGOV_FILE,
          url: DOTGOV_URL,
          sha256: 'c'.repeat(64),
          bytes: bytes.byteLength,
          etag: '"fixture-etag"',
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

describe('the .gov registry', () => {
  it('reads the registry without the contact column', async () => {
    const bytes = await fixture();
    // The fixture's every row carries the contact column, filled.
    expect(Buffer.from(bytes).toString('utf8').split(CONTACT)).toHaveLength(7);
    const rows = readDotgov(bytes);
    // The federal and tribal rows are not read; the four local rows are.
    expect(rows).toEqual([
      {
        domain: 'fixturevillezz.gov',
        domainType: 'City',
        organization: 'City of Fixtureville',
        city: 'Fixtureville',
        state: 'ZZ',
      },
      {
        domain: 'kentfixturezz.gov',
        domainType: 'County',
        organization: 'Kent Fixture County',
        city: 'Fixture Hill',
        state: 'ZZ',
      },
      {
        domain: 'fixturewaterzz.gov',
        domainType: 'Special District',
        organization: 'Fixtureville Water, Sewer & Light Authority',
        city: 'Fixtureville',
        state: 'ZZ',
      },
      {
        domain: 'fixtureschoolszz.gov',
        domainType: 'School District',
        organization: 'Fixtureville School District',
        city: 'Fixtureville',
        state: 'ZZ',
      },
    ]);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        ['city', 'domain', 'domainType', 'organization', 'state'].sort(),
      );
      for (const value of Object.values(row)) {
        expect(String(value)).not.toContain('@');
        expect(String(value)).not.toContain('example.test');
      }
    }
    expect(JSON.stringify(rows)).not.toContain(CONTACT);
  });

  it('accepts the current district labels and withholds suborganizations from unit discovery', () => {
    const csv = [
      DOTGOV_HEADER.join(','),
      'testwater.gov,Special district,Example Water District,,West,ZZ,',
      'testschool.gov,School district,Example ISD,,West,ZZ,',
      'testtransit.gov,Independent intercity,Example Transit Authority,,West,ZZ,',
      'testcourt.gov,City,City of Example,Court,West,ZZ,',
      'teststate.gov,State district,Example State District,,West,ZZ,',
    ].join('\n');
    expect(readDotgov(Buffer.from(csv), true).map((r) => r.domainType)).toEqual([
      'Special District',
      'School District',
      'Independent Intercity',
    ]);
  });

  it('only uses intact current receipts and never fetches a replacement during body discovery', async () => {
    for (const edition of ['2026-10-26', '2026-10-27', '2026-11-27']) {
      const { bucket, ctx, fetcher } = scriptedRun(() => undefined);
      const bytes = await fixture();
      await storeEdition(bucket, edition, bytes);
      expect(await storedUnitDomains(ctx)).toBeNull();
      const key = bucketKeys.dataset(DOTGOV_DATASET, edition, EDITION_RECORD_FILE);
      const record = await bucket.getJson(key, EditionRecordSchema);
      if (!record?.files[0]) throw new Error('fixture');
      record.files[0].sha256 = createHash('sha256').update(bytes).digest('hex');
      await bucket.putJson(key, record, EditionRecordSchema);
      expect((await storedUnitDomains(ctx))?.edition).toEqual(
        edition === '2026-10-27' ? edition : undefined,
      );
      expect(fetcher.requests).toEqual([]);
    }
  });

  it('reads the newest intact edition within the age limit when a newer one cannot be read', async () => {
    const good = await fixture();
    const text = Buffer.from(good).toString('utf8');
    const store = async (bucket: MemoryBucket, edition: string, bytes: Uint8Array) => {
      await storeEdition(bucket, edition, bytes);
      const key = bucketKeys.dataset(DOTGOV_DATASET, edition, EDITION_RECORD_FILE);
      const record = await bucket.getJson(key, EditionRecordSchema);
      if (!record?.files[0]) throw new Error('fixture');
      record.files[0].sha256 = createHash('sha256').update(bytes).digest('hex');
      record.files[0].bytes = bytes.byteLength;
      await bucket.putJson(key, record, EditionRecordSchema);
      return key;
    };
    const unreadable: Record<string, Uint8Array> = {
      'another header': Buffer.from(text.replace('Organization name', 'Organization')),
      'no row': Buffer.from(`${DOTGOV_HEADER.join(',')}\n`),
      'no table': Buffer.from('"'),
    };
    for (const [what, bytes] of Object.entries(unreadable)) {
      const { bucket, ctx } = scriptedRun(() => undefined);
      await store(bucket, '2026-09-01', good);
      await store(bucket, '2026-11-20', bytes);
      expect((await storedUnitDomains(ctx, 366))?.edition, what).toBe('2026-09-01');
      // Never one that is too old for the reader.
      expect(await storedUnitDomains(ctx), what).toBeNull();
    }
    const { bucket, ctx } = scriptedRun(() => undefined);
    await store(bucket, '2026-09-01', good);
    const record = await store(bucket, '2026-11-20', good);
    await bucket.putBytes(record, Buffer.from('{'), 'application/json');
    expect((await storedUnitDomains(ctx, 366))?.edition).toBe('2026-09-01');
  });

  it('a header change fails', async () => {
    const text = Buffer.from(await fixture()).toString('utf8');
    const renamed = text.replace('Organization name', 'Organization');
    expect(() => readDotgov(Buffer.from(renamed))).toThrow(DotgovFormatError);
    const added = text.replace('Security contact email', 'Security contact email,Notes');
    expect(() => readDotgov(Buffer.from(added))).toThrow(DotgovFormatError);
    const moved = text.replace('Domain name,Domain type', 'Domain type,Domain name');
    expect(() => readDotgov(Buffer.from(moved))).toThrow(DotgovFormatError);
  });

  it('the header and the URL are the ones data/sources.yaml records', async () => {
    const entry = (await loadSources()).find((source) => source.id === DOTGOV_DATASET);
    expect(entry?.fields).toEqual([...DOTGOV_HEADER]);
    expect(entry?.url).toBe(DOTGOV_URL);
  });

  it('an edition at most 30 days old is read without a request', async () => {
    const { bucket, ctx, fetcher } = scriptedRun(() => undefined);
    await storeEdition(bucket, '2026-10-27', await fixture());
    const edition = await ensureDotgovEdition(ctx);
    expect(edition?.edition).toBe('2026-10-27');
    expect(fetcher.requests).toEqual([]);
    const loaded = await loadDotgov(ctx);
    expect(loaded?.rows).toHaveLength(4);
  });

  it('an older edition is asked for again conditionally and a new body is stored under today', async () => {
    const bytes = await fixture();
    const { bucket, ctx, fetcher } = scriptedRun((url) =>
      url === DOTGOV_URL ? { kind: 'body', contentType: 'text/csv', body: bytes } : undefined,
    );
    await storeEdition(bucket, '2026-10-26', bytes);
    const edition = await ensureDotgovEdition(ctx);
    expect(edition?.edition).toBe('2026-11-26');
    expect(fetcher.requests.map((request) => [request.mode, request.url])).toEqual([
      ['download', DOTGOV_URL],
    ]);
    expect(fetcher.requests[0]?.req).toMatchObject({
      class: 'dataset',
      conditional: { etag: '"fixture-etag"', lastModified: null },
    });
    expect(
      await bucket.getBytes(bucketKeys.dataset(DOTGOV_DATASET, '2026-11-26', DOTGOV_FILE)),
    ).toEqual(bytes);
  });

  it('a 304 keeps the stored edition and notes the day it was confirmed', async () => {
    const { bucket, ctx } = scriptedRun((url) =>
      url === DOTGOV_URL ? { kind: 'not_modified', finalUrl: url } : undefined,
    );
    await storeEdition(bucket, '2026-09-01', await fixture());
    expect((await ensureDotgovEdition(ctx))?.edition).toBe('2026-09-01');
    const record = await bucket.getJson(
      bucketKeys.dataset(DOTGOV_DATASET, '2026-09-01', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.confirmed_on).toBe('2026-11-26');
  });

  it('a failed request with nothing stored gives no edition', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'challenge', status: 403 }));
    expect(await ensureDotgovEdition(ctx)).toBeNull();
    expect(await loadDotgov(ctx)).toBeNull();
  });
});

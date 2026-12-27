import { gunzipSync } from 'node:zlib';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import type { DonorField } from '@citizenrun/ai';
import { beforeAll, describe, expect, it } from 'vitest';
import { fixtureContext } from '../../extract/queue.fixtures.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { categoryInputHash, writeCategoryCache } from './cache.ts';
import type { CategoryCacheEntry } from './cache.ts';
import { classifyWithLookup, openClassifier } from './classify.ts';
import type { ClassifierLookup } from './classify.ts';
import {
  CATEGORY_QUEUE_KEY,
  categoryReviewKey,
  readCategoryQueue,
  writeCategoryQueue,
} from './queue.ts';

let files: CategoryFiles;

// Synthetic contributors (12b section 9): every name, employer, occupation and ZIP code is made up.
const FIXTURE_ZIP = '00000';

function fixturePerson(n: number): string {
  return `Fixture Person ${String(n)}`;
}

function fixtureEmployer(n: number): string {
  return `FIXTURE EMPLOYER ${String(n)}`;
}

function fixtureOccupation(n: number): string {
  return `FIXTURE OCCUPATION ${String(n)}`;
}

/** The input hash of a normalised text under the files' scheme and the current prompt. */
function fixtureHash(files: CategoryFiles, field: DonorField, text: string): string {
  return categoryInputHash(files.scheme.scheme_version, DONOR_PROMPT_VERSION, field, text);
}

/** A cache line for a normalised text, decided on the fixture day. */
function fixtureCacheEntry(
  files: CategoryFiles,
  field: DonorField,
  text: string,
  code: string,
): CategoryCacheEntry {
  const grounded = code !== 'none' && code !== 'ungrounded';
  return {
    hash: fixtureHash(files, field, text),
    field,
    code,
    quote_start: grounded ? 0 : null,
    quote_end: grounded ? Math.min(text.length, 7) : null,
    model: 'fixture-model',
    scheme_version: files.scheme.scheme_version,
    prompt_version: DONOR_PROMPT_VERSION,
    decided_on: '2026-11-20',
  };
}

beforeAll(async () => {
  files = await loadCategoryFiles();
});

function lookup(entries: readonly CategoryCacheEntry[]): ClassifierLookup {
  return {
    files,
    cache: new Map(entries.map((entry) => [entry.hash, entry])),
    schemeVersion: files.scheme.scheme_version,
    promptVersion: DONOR_PROMPT_VERSION,
  };
}

async function open(
  bucket: MemoryBucket,
  opts: { maxTexts?: number; log?: ReturnType<typeof captureLogger>['log'] } = {},
) {
  const ctx = fixtureContext(bucket, opts.log === undefined ? {} : { log: opts.log });
  return openClassifier(
    ctx,
    { id: 'fixture-pass' },
    {
      files,
      ...(opts.maxTexts === undefined ? {} : { maxTexts: opts.maxTexts }),
    },
  );
}

/** Every object of the bucket as text, gzip bodies unpacked. */
async function everyObject(bucket: MemoryBucket): Promise<string[]> {
  const bodies: string[] = [];
  for (const key of bucket.keys()) {
    const bytes = await bucket.getBytes(key);
    if (bytes === null) continue;
    const buffer = Buffer.from(bytes);
    bodies.push(
      key.endsWith('.gz') ? gunzipSync(buffer).toString('utf8') : buffer.toString('utf8'),
    );
  }
  return bodies;
}

describe('classifyWithLookup', () => {
  it('a rule beats the cache', () => {
    const cache = [fixtureCacheEntry(files, 'employer', 'FIXTURE LAW FIRM', 'naics-622')];
    expect(
      classifyWithLookup(
        { kind: 'individual', employer: 'Fixture Law Firm', occupation: null },
        lookup(cache),
      ),
    ).toEqual({ code: 'naics-5411', method: 'rule' });
  });

  it('an employer result beats an occupation result', () => {
    const employer = fixtureCacheEntry(files, 'employer', fixtureEmployer(1), 'naics-622');
    const occupation = fixtureCacheEntry(files, 'occupation', fixtureOccupation(1), 'naics-23');
    const text = {
      kind: 'individual',
      employer: fixtureEmployer(1),
      occupation: fixtureOccupation(1),
    } as const;
    expect(classifyWithLookup(text, lookup([employer, occupation]))).toEqual({
      code: 'naics-622',
      method: 'model',
    });
    // An employer answered `none` or `ungrounded` leaves the occupation to decide.
    for (const code of ['none', 'ungrounded']) {
      const unknown = fixtureCacheEntry(files, 'employer', fixtureEmployer(1), code);
      expect(classifyWithLookup(text, lookup([unknown, occupation]))).toEqual({
        code: 'naics-23',
        method: 'model',
      });
    }
    expect(classifyWithLookup(text, lookup([]))).toEqual({ code: null, method: null });
  });

  it('a cache entry of another scheme or prompt version misses', () => {
    const entry = fixtureCacheEntry(files, 'employer', fixtureEmployer(1), 'naics-622');
    const text = { kind: 'individual', employer: fixtureEmployer(1), occupation: null } as const;
    expect(
      classifyWithLookup(text, { ...lookup([entry]), promptVersion: 'donor-category-v0' }),
    ).toEqual({ code: null, method: null });
    expect(classifyWithLookup(text, { ...lookup([entry]), schemeVersion: '2000-01' })).toEqual({
      code: null,
      method: null,
    });
  });

  it('an organisation takes its filed codes first, then a cached proposal as model', () => {
    const name = 'FIXTURE COMMITTEE 1';
    const cache = [fixtureCacheEntry(files, 'organisation', name, 'ig-advocacy')];
    expect(
      classifyWithLookup(
        {
          kind: 'organisation',
          name,
          connectedOrg: null,
          filed: { committeeType: 'X', designation: 'U', orgType: null, hasConnectedOrg: false },
        },
        lookup(cache),
      ),
    ).toEqual({ code: 'ig-party', method: 'rule' });
    expect(
      classifyWithLookup({ kind: 'organisation', name, connectedOrg: null }, lookup(cache)),
    ).toEqual({ code: 'ig-advocacy', method: 'model' });
    const connected = [fixtureCacheEntry(files, 'organisation', 'FIXTURE UNION 1', 'ig-labor')];
    expect(
      classifyWithLookup(
        { kind: 'organisation', name, connectedOrg: 'Fixture Union 1' },
        lookup(connected),
      ),
    ).toEqual({ code: 'ig-labor', method: 'model' });
  });
});

describe('openClassifier', () => {
  it('a rule beats the cache', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryCache(
      bucket,
      new Map(
        [fixtureCacheEntry(files, 'employer', 'FIXTURE LAW FIRM', 'naics-622')].map((e) => [
          e.hash,
          e,
        ]),
      ),
    );
    const classifier = await open(bucket);
    expect(
      classifier.classify(
        { kind: 'individual', employer: 'Fixture Law Firm', occupation: null },
        classifier.hash(fixturePerson(1), FIXTURE_ZIP),
        1000,
      ),
    ).toEqual({ code: 'naics-5411', method: 'rule' });
    const report = await classifier.finish();
    expect(report.rows).toEqual({ rule: 1, model: 0, none: 0 });
    expect(report.cents).toEqual({ rule: 1000, model: 0, none: 0 });
  });

  it('a miss used by four contributors is not queued and by five is', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    for (let n = 1; n <= 4; n += 1) {
      const result = classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(4), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        2500,
      );
      expect(result).toEqual({ code: null, method: null });
    }
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(5), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        2500,
      );
    }
    const report = await classifier.finish();
    const queue = await readCategoryQueue(bucket);
    expect(queue).toEqual([
      {
        hash: fixtureHash(files, 'employer', fixtureEmployer(5)),
        field: 'employer',
        text: fixtureEmployer(5),
        cents: 12_500,
        scheme_version: files.scheme.scheme_version,
        prompt_version: DONOR_PROMPT_VERSION,
        attempt: 1,
        batch_id: null,
        enqueued_on: '2026-11-20',
      },
    ]);
    expect(report.texts).toMatchObject({ queued: 1, added: 1, belowFive: 1 });
    expect(report.rows).toEqual({ rule: 0, model: 0, none: 9 });
  });

  it('the same contributor counted once', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    const same = classifier.hash(fixturePerson(1), FIXTURE_ZIP);
    for (let i = 0; i < 6; i += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(1), occupation: null },
        same,
      );
    }
    // Four distinct people, one of them twice under a differently written name and ZIP+4.
    for (let n = 2; n <= 4; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(2), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
      );
    }
    classifier.classify(
      { kind: 'individual', employer: fixtureEmployer(2), occupation: null },
      classifier.hash('FIXTURE  person 2', '00000-1234'),
    );
    expect(classifier.hash('FIXTURE  person 2', '00000-1234')).toBe(
      classifier.hash(fixturePerson(2), FIXTURE_ZIP),
    );
    expect(classifier.hash(fixturePerson(2), '98101')).toBe(
      classifier.hash(fixturePerson(2), '98102'),
    );
    const report = await classifier.finish();
    expect(await readCategoryQueue(bucket)).toEqual([]);
    expect(report.texts).toMatchObject({ queued: 0, belowFive: 2 });
  });

  it('one person across five different ZIP codes does not pass the floor of five, while five different names do', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    const zips = ['98101', '98102', '98103', '98104', '98105'];
    for (const zip of zips) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(31), occupation: null },
        classifier.hash('Fixture Person Same', zip),
        1000,
      );
    }
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(32), occupation: null },
        classifier.hash(fixturePerson(n), zips[n - 1] ?? FIXTURE_ZIP),
        1000,
      );
    }
    const report = await classifier.finish();
    const queue = await readCategoryQueue(bucket);
    expect(queue.map((entry) => entry.text)).toEqual([fixtureEmployer(32)]);
    expect(report.texts).toMatchObject({ queued: 1, belowFive: 1 });
  });

  it('employer and occupation are counted and queued as separate texts', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(7), occupation: fixtureOccupation(7) },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        100,
      );
    }
    await classifier.finish();
    const queue = await readCategoryQueue(bucket);
    expect(queue.map((entry) => [entry.field, entry.text]).sort()).toEqual([
      ['employer', fixtureEmployer(7)],
      ['occupation', fixtureOccupation(7)],
    ]);
  });

  it('organisation filed codes need no queue', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    expect(
      classifier.classify(
        {
          kind: 'organisation',
          name: 'Fixture Committee 1',
          connectedOrg: null,
          filed: { committeeType: 'H', designation: 'P', orgType: null, hasConnectedOrg: false },
        },
        null,
        5000,
      ),
    ).toEqual({ code: 'ig-candidate', method: 'rule' });
    await classifier.finish();
    expect(await readCategoryQueue(bucket)).toEqual([]);

    // Without codes that decide, the filed name is queued after one row: it needs no count.
    const again = await open(bucket);
    again.classify({ kind: 'organisation', name: 'Fixture Committee 2', connectedOrg: null }, null);
    const report = await again.finish();
    expect((await readCategoryQueue(bucket)).map((entry) => [entry.field, entry.text])).toEqual([
      ['organisation', 'FIXTURE COMMITTEE 2'],
    ]);
    expect(report.rows).toEqual({ rule: 0, model: 0, none: 1 });
  });

  it('no queued line, log line or report holds a text below five', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const classifier = await open(bucket, { log });
    const marker = 'MARKER EMPLOYER BELOW FIVE';
    const markerJob = 'MARKER OCCUPATION BELOW FIVE';
    for (let n = 1; n <= 4; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: marker, occupation: markerJob },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        700,
      );
    }
    // Five contributors under a rule put a review sample line in the bucket too.
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: 'Retired', occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        700,
      );
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(9), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        700,
      );
    }
    const report = await classifier.finish();
    const objects = await everyObject(bucket);
    expect(bucket.keys()).toEqual(
      expect.arrayContaining([CATEGORY_QUEUE_KEY, categoryReviewKey('run-1')]),
    );
    expect(objects.join('\n')).toContain(fixtureEmployer(9));
    for (const text of [marker, markerJob]) {
      expect(objects.join('\n')).not.toContain(text);
      expect(lines.map((line) => line.raw).join('\n')).not.toContain(text);
      expect(JSON.stringify(report)).not.toContain(text);
    }
  });

  it('the review sample holds only texts used by five or more contributors', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryCache(
      bucket,
      new Map(
        [
          fixtureCacheEntry(files, 'employer', fixtureEmployer(11), 'naics-622'),
          fixtureCacheEntry(files, 'employer', fixtureEmployer(12), 'naics-23'),
        ].map((e) => [e.hash, e]),
      ),
    );
    const classifier = await open(bucket);
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(11), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
      );
    }
    for (let n = 1; n <= 4; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(12), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
      );
    }
    const report = await classifier.finish();
    expect(report.rows).toEqual({ rule: 0, model: 9, none: 0 });
    expect(report.reviewSample).toBe(1);
    const body = (await everyObject(bucket)).join('\n');
    expect(body).toContain(fixtureEmployer(11));
    expect(body).not.toContain(fixtureEmployer(12));
  });

  it('the salt is never written', async () => {
    const bucket = createMemoryBucket();
    const salt = Buffer.alloc(32, 0x5a);
    salt.write('FIXTURESALTMARKER', 0, 'latin1');
    const copy = Buffer.from(salt);
    const ctx = fixtureContext(bucket);
    const classifier = await openClassifier(
      ctx,
      { id: 'fixture-pass' },
      {
        files,
        randomBytes: () => salt,
      },
    );
    for (let n = 1; n <= 6; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(3), occupation: 'Retired' },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        100,
      );
      classifier.classify(
        { kind: 'individual', employer: fixtureEmployer(13), occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        100,
      );
    }
    await classifier.finish();
    expect(bucket.keys().length).toBeGreaterThan(0);
    for (const key of bucket.keys()) {
      const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
      const plain = key.endsWith('.gz') ? gunzipSync(bytes) : bytes;
      for (const form of [
        copy,
        Buffer.from(copy.toString('hex')),
        Buffer.from(copy.toString('base64')),
      ]) {
        expect(plain.includes(form)).toBe(false);
        expect(bytes.includes(form)).toBe(false);
      }
      expect(plain.includes(Buffer.from('FIXTURESALTMARKER'))).toBe(false);
    }
    // The pass is closed and its salt wiped once it finishes.
    expect(salt.equals(Buffer.alloc(32))).toBe(true);
    expect(() => classifier.hash(fixturePerson(1), FIXTURE_ZIP)).toThrow();
  });

  it('overflow is counted, not queued', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket, { maxTexts: 2 });
    for (const employer of [1, 2, 3]) {
      for (let n = 1; n <= 5; n += 1) {
        classifier.classify(
          { kind: 'individual', employer: fixtureEmployer(20 + employer), occupation: null },
          classifier.hash(fixturePerson(n), FIXTURE_ZIP),
        );
      }
    }
    const report = await classifier.finish();
    expect(report.texts).toMatchObject({ queued: 2, overflowRows: 5 });
    expect((await readCategoryQueue(bucket)).map((entry) => entry.text).sort()).toEqual([
      fixtureEmployer(21),
      fixtureEmployer(22),
    ]);
  });

  it('a text longer than its field allows is counted, not queued', async () => {
    const bucket = createMemoryBucket();
    const classifier = await open(bucket);
    const long = `FIXTURE EMPLOYER ${'X'.repeat(90)}`;
    for (let n = 1; n <= 5; n += 1) {
      classifier.classify(
        { kind: 'individual', employer: long, occupation: null },
        classifier.hash(fixturePerson(n), FIXTURE_ZIP),
      );
    }
    const report = await classifier.finish();
    expect(report.texts).toMatchObject({ queued: 0, tooLongRows: 5 });
    expect(await readCategoryQueue(bucket)).toEqual([]);
  });

  it('a queued text keeps its attempt and batch when a later pass queues it again', async () => {
    const bucket = createMemoryBucket();
    const first = await open(bucket);
    for (let n = 1; n <= 5; n += 1) {
      first.classify(
        { kind: 'individual', employer: fixtureEmployer(30), occupation: null },
        first.hash(fixturePerson(n), FIXTURE_ZIP),
        100,
      );
    }
    await first.finish();
    const [entry] = await readCategoryQueue(bucket);
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    await writeCategoryQueue(bucket, [{ ...entry, attempt: 2, batch_id: 'msgbatch_fixture_1' }]);
    const second = await open(bucket);
    for (let n = 1; n <= 5; n += 1) {
      second.classify(
        { kind: 'individual', employer: fixtureEmployer(30), occupation: null },
        second.hash(fixturePerson(n), FIXTURE_ZIP),
        300,
      );
    }
    const report = await second.finish();
    expect(report.texts).toMatchObject({ queued: 1, added: 0 });
    expect(await readCategoryQueue(bucket)).toEqual([
      { ...entry, attempt: 2, batch_id: 'msgbatch_fixture_1', cents: 1500 },
    ]);
  });

  it('a pass id that is not a key word is refused', async () => {
    await expect(
      openClassifier(fixtureContext(createMemoryBucket()), { id: 'a/b' }, { files }),
    ).rejects.toThrow(RangeError);
  });
});

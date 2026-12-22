import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createLogger, newId } from '@citizenrun/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEDIA_COPY_CONCURRENCY,
  MEDIA_DELETE_REASONS,
  MediaDeleteError,
  deleteMediaObjects,
  mediaTrashDatePrefix,
  mediaTrashKey,
  purgeExpiredMediaTrash,
} from './media-delete.ts';
import type { MediaDeleteReason } from './media-delete.ts';
import type { Bucket } from './storage.ts';

// OPS-media-trash, against an in-memory stand-in for the media bucket.

const BUCKET = 'fixture-media';
const NOW = new Date('2027-03-10T04:30:00Z');
const PURGE_NOW = new Date('2027-03-10T02:00:00Z');

type Stored = { body: Uint8Array; contentType: string };
type Sent = { name: string; input: Record<string, unknown> };
type Failure = { name: string; call: number; error: unknown };

function fixtureError(name: string, status: number): S3ServiceException {
  return new S3ServiceException({
    name,
    $fault: status >= 500 ? 'server' : 'client',
    $metadata: { httpStatusCode: status },
    message: 'fixture failure',
  });
}

/**
 * The media bucket in memory: answers CopyObject, DeleteObjects, ListObjectsV2 (with Delimiter and
 * ContinuationToken) and HeadObject, records every command in order, and can fail one call of a
 * command, answer DeleteObjects with errors, or hold copies open until released.
 */
class FakeMedia {
  readonly objects = new Map<string, Stored>();
  readonly sent: Sent[] = [];
  readonly bucket: Bucket;
  failure: Failure | null = null;
  deleteErrors = 0;
  holdCopies = false;
  /** The most entries one listing page holds, below MaxKeys. */
  pageSize = 1000;
  inFlight = 0;
  maxInFlight = 0;
  readonly #calls = new Map<string, number>();
  #waiting: (() => void)[] = [];

  constructor() {
    const send = (command: unknown): Promise<unknown> => this.#answer(command);
    this.bucket = { client: { send } as unknown as S3Client, bucket: BUCKET };
  }

  put(key: string, contentType = 'image/jpeg'): void {
    this.objects.set(key, { body: new TextEncoder().encode(`fixture ${key}`), contentType });
  }

  keys(prefix = ''): string[] {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  names(): string[] {
    return this.sent.map((entry) => entry.name);
  }

  deleteCalls(): string[][] {
    return this.sent
      .filter((entry) => entry.name === 'DeleteObjectsCommand')
      .map((entry) => {
        const request = entry.input['Delete'] as { Objects: { Key: string }[] }; // the input sent
        return request.Objects.map((item) => item.Key);
      });
  }

  releaseAll(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const release of waiting) {
      release();
    }
  }

  async #answer(command: unknown): Promise<unknown> {
    const name =
      command instanceof CopyObjectCommand
        ? 'CopyObjectCommand'
        : command instanceof DeleteObjectsCommand
          ? 'DeleteObjectsCommand'
          : command instanceof ListObjectsV2Command
            ? 'ListObjectsV2Command'
            : command instanceof HeadObjectCommand
              ? 'HeadObjectCommand'
              : 'unknown';
    const input = (command as { input: Record<string, unknown> }).input; // every command has one
    this.sent.push({ name, input });
    const call = (this.#calls.get(name) ?? 0) + 1;
    this.#calls.set(name, call);
    if (this.failure !== null && this.failure.name === name && this.failure.call === call) {
      throw this.failure.error;
    }
    if (command instanceof CopyObjectCommand) {
      return this.#copy(command);
    }
    if (command instanceof DeleteObjectsCommand) {
      const keys = (command.input.Delete?.Objects ?? []).map((item) => item.Key ?? '');
      if (this.deleteErrors > 0) {
        return {
          Errors: keys.slice(0, this.deleteErrors).map((Key) => ({ Key, Code: 'InternalError' })),
        };
      }
      for (const key of keys) {
        this.objects.delete(key);
      }
      return {};
    }
    if (command instanceof ListObjectsV2Command) {
      return this.#list(command.input);
    }
    if (command instanceof HeadObjectCommand) {
      const stored = this.objects.get(command.input.Key ?? '');
      if (stored === undefined) {
        throw fixtureError('NotFound', 404);
      }
      return { ContentLength: stored.body.byteLength, ContentType: stored.contentType };
    }
    throw new Error('The fake does not answer this command.');
  }

  async #copy(command: CopyObjectCommand): Promise<unknown> {
    if (this.holdCopies) {
      this.inFlight += 1;
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
      await new Promise<void>((resolve) => {
        this.#waiting.push(resolve);
      });
      this.inFlight -= 1;
    }
    const source = command.input.CopySource ?? '';
    if (!source.startsWith(`${BUCKET}/`)) {
      throw fixtureError('NoSuchBucket', 404);
    }
    const key = source
      .slice(BUCKET.length + 1)
      .split('/')
      .map((part) => decodeURIComponent(part))
      .join('/');
    const stored = this.objects.get(key);
    if (stored === undefined) {
      throw new NoSuchKey({ message: 'fixture missing', $metadata: { httpStatusCode: 404 } });
    }
    this.objects.set(command.input.Key ?? '', { ...stored });
    return {};
  }

  #list(input: ListObjectsV2Command['input']): unknown {
    const prefix = input.Prefix ?? '';
    const delimiter = input.Delimiter;
    const max = Math.min(input.MaxKeys ?? 1000, this.pageSize);
    const entries = new Map<string, 'key' | 'prefix'>();
    for (const key of this.keys(prefix)) {
      const rest = key.slice(prefix.length);
      const at = delimiter === undefined ? -1 : rest.indexOf(delimiter);
      if (at >= 0) {
        entries.set(prefix + rest.slice(0, at + 1), 'prefix');
      } else {
        entries.set(key, 'key');
      }
    }
    const sorted = [...entries.keys()].sort();
    const token = input.ContinuationToken;
    const start = token === undefined ? 0 : sorted.findIndex((entry) => entry > token);
    const page = start < 0 ? [] : sorted.slice(start, start + max);
    const last = page.at(-1);
    const truncated = start >= 0 && start + max < sorted.length;
    return {
      Contents: page
        .filter((entry) => entries.get(entry) === 'key')
        .map((Key) => ({ Key, Size: 1, LastModified: NOW })),
      CommonPrefixes: page
        .filter((entry) => entries.get(entry) === 'prefix')
        .map((Prefix) => ({ Prefix })),
      IsTruncated: truncated,
      ...(truncated && last !== undefined ? { NextContinuationToken: last } : {}),
    };
  }
}

// The captured log lines, as the harness's captureLogs keeps them; that module sets up a database
// when imported, which a unit test has none of.
const logs = {
  lines: [] as { raw: string; parsed: Record<string, unknown> }[],
  sink: (raw: string): void => {
    logs.lines.push({ raw, parsed: JSON.parse(raw) as Record<string, unknown> }); // a JSON object
  },
  clear: (): void => {
    logs.lines.length = 0;
  },
};
const log = createLogger({ service: 'worker', level: 'debug', sink: logs.sink });

function lines(event: string): Record<string, unknown>[] {
  return logs.lines.filter((line) => line.parsed.event === event).map((line) => line.parsed);
}

function postKey(): string {
  return `posts/${newId()}/${newId()}/1080.jpg`;
}

function threeObjects(fake: FakeMedia): string[] {
  const keys = [postKey(), `incoming/${newId()}/${newId()}`, `og/office/${newId()}/share.png`];
  for (const key of keys) {
    fake.put(key, key.endsWith('.png') ? 'image/png' : 'image/jpeg');
  }
  return keys;
}

function purgeOptions(overrides: { signal?: AbortSignal; touch?: () => Promise<void> } = {}) {
  return {
    now: PURGE_NOW,
    log,
    signal: overrides.signal ?? new AbortController().signal,
    touch: overrides.touch ?? (() => Promise.resolve()),
  };
}

beforeEach(() => {
  logs.clear();
});

describe('mediaTrashKey', () => {
  it('builds the trash key from the UTC date of the clock', () => {
    const key = `posts/0190e2a0-0000-7000-8000-000000000001/0190e2a0-0000-7000-8000-000000000002/1080.jpg`;
    expect(mediaTrashKey(key, NOW)).toBe(`trash/2027-03-10/${key}`);
    vi.stubEnv('TZ', 'America/New_York');
    try {
      const at = new Date('2027-03-10T04:30:00Z');
      // The local calendar day is the 9th in New York.
      expect(at.getDate()).toBe(9);
      expect(mediaTrashKey(key, at)).toBe(`trash/2027-03-10/${key}`);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses an empty key and a key under trash', () => {
    expect(() => mediaTrashKey('', NOW)).toThrow(RangeError);
    expect(() => mediaTrashKey('trash/2027-03-01/og/x.png', NOW)).toThrow(RangeError);
  });

  it('builds a date prefix only from a calendar date', () => {
    expect(mediaTrashDatePrefix('2027-03-02')).toBe('trash/2027-03-02/');
    for (const date of ['2027-02-30', 'notadate', '2027-3-2', '', '2027-03-02/']) {
      expect(() => mediaTrashDatePrefix(date)).toThrow(RangeError);
    }
  });
});

describe('deleteMediaObjects', () => {
  it('refuses a key already under trash', async () => {
    const fake = new FakeMedia();
    await expect(
      deleteMediaObjects(fake.bucket, ['trash/2027-03-01/og/x.png'], 'cleanup', { now: NOW, log }),
    ).rejects.toThrow(RangeError);
    expect(fake.sent).toEqual([]);
  });

  it('refuses an empty key', async () => {
    const fake = new FakeMedia();
    fake.put('og/a.png');
    await expect(
      deleteMediaObjects(fake.bucket, ['og/a.png', ''], 'restricted', { now: NOW, log }),
    ).rejects.toThrow(RangeError);
    expect(fake.sent).toEqual([]);
    expect(fake.keys()).toEqual(['og/a.png']);
  });

  it('does nothing for an empty list', async () => {
    const fake = new FakeMedia();
    for (const reason of MEDIA_DELETE_REASONS) {
      expect(await deleteMediaObjects(fake.bucket, [], reason, { now: NOW, log })).toEqual({
        requested: 0,
        deleted: 0,
        trashed: 0,
        missing: 0,
      });
    }
    expect(fake.sent).toEqual([]);
    expect(logs.lines).toEqual([]);
  });

  it.each([
    ['account deletion deletes at once and copies nothing', 'account_deletion'],
    ['restricted leaves no object under trash', 'restricted'],
  ] as const)('%s', async (_name, reason: MediaDeleteReason) => {
    const fake = new FakeMedia();
    const keys = threeObjects(fake);

    const result = await deleteMediaObjects(fake.bucket, keys, reason, { now: NOW, log });

    expect(fake.names()).toEqual(['DeleteObjectsCommand']);
    expect(fake.deleteCalls()).toEqual([keys]);
    expect(fake.keys()).toEqual([]);
    expect(fake.keys('trash/')).toEqual([]);
    expect(result).toEqual({ requested: 3, deleted: 3, trashed: 0, missing: 0 });
    expect(lines('media.deleted')).toEqual([
      expect.objectContaining({ reason, requested: 3, deleted: 3, trashed: 0, missing: 0 }),
    ]);
  });

  it.each([
    ['moderation copies every key to trash before deleting it', 'moderation'],
    ['cleanup copies every key to trash before deleting it', 'cleanup'],
  ] as const)('%s', async (_name, reason: MediaDeleteReason) => {
    const fake = new FakeMedia();
    const keys = threeObjects(fake);
    const before = new Map(keys.map((key) => [key, fake.objects.get(key)]));

    const result = await deleteMediaObjects(fake.bucket, keys, reason, { now: NOW, log });

    expect(fake.names()).toEqual([
      'CopyObjectCommand',
      'CopyObjectCommand',
      'CopyObjectCommand',
      'DeleteObjectsCommand',
    ]);
    expect(fake.deleteCalls()).toEqual([keys]);
    for (const key of keys) {
      expect(fake.objects.has(key)).toBe(false);
      expect(fake.objects.get(`trash/2027-03-10/${key}`)).toEqual(before.get(key));
    }
    expect(fake.keys('trash/')).toHaveLength(3);
    expect(fake.keys('trash/2027-03-10/')).toHaveLength(3);
    expect(result).toEqual({ requested: 3, deleted: 3, trashed: 3, missing: 0 });
  });

  it('encodes each segment of the copy source and keeps the slashes', async () => {
    const fake = new FakeMedia();
    const key = `og/office/${newId()}/share light+en é.png`;
    fake.put(key, 'image/png');

    await deleteMediaObjects(fake.bucket, [key], 'cleanup', { now: NOW, log });

    const copy = fake.sent.find((entry) => entry.name === 'CopyObjectCommand');
    expect(copy?.input['CopySource']).toBe(
      `${BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`,
    );
    expect(fake.keys()).toEqual([`trash/2027-03-10/${key}`]);
  });

  it('a failed copy deletes nothing', async () => {
    const fake = new FakeMedia();
    const keys = threeObjects(fake);
    const failure = fixtureError('InternalError', 500);
    fake.failure = { name: 'CopyObjectCommand', call: 2, error: failure };

    await expect(
      deleteMediaObjects(fake.bucket, keys, 'moderation', { now: NOW, log }),
    ).rejects.toBe(failure);

    expect(fake.names()).not.toContain('DeleteObjectsCommand');
    for (const key of keys) {
      expect(fake.objects.has(key)).toBe(true);
    }
    expect(lines('media.deleted')).toEqual([]);
  });

  it('a missing source counts as missing and is not deleted', async () => {
    const fake = new FakeMedia();
    const present = [postKey(), postKey()];
    for (const key of present) {
      fake.put(key);
    }
    const absent = postKey();

    const result = await deleteMediaObjects(
      fake.bucket,
      [present[0] ?? '', absent, present[1] ?? ''],
      'cleanup',
      {
        now: NOW,
        log,
      },
    );

    expect(result).toEqual({ requested: 3, trashed: 2, deleted: 2, missing: 1 });
    expect(fake.deleteCalls()).toEqual([present]);
    expect(fake.keys('trash/')).toHaveLength(2);
  });

  it('a missing bucket is an error, not a missing source', async () => {
    const fake = new FakeMedia();
    const keys = threeObjects(fake);
    const other: Bucket = { client: fake.bucket.client, bucket: `${BUCKET}-gone` };

    await expect(deleteMediaObjects(other, keys, 'cleanup', { now: NOW, log })).rejects.toThrow(
      'fixture failure',
    );
    expect(fake.names()).not.toContain('DeleteObjectsCommand');
  });

  it('a delete error is thrown', async () => {
    const fake = new FakeMedia();
    const keys = threeObjects(fake);
    fake.deleteErrors = 1;

    const error = await deleteMediaObjects(fake.bucket, keys, 'restricted', {
      now: NOW,
      log,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MediaDeleteError);
    expect((error as MediaDeleteError).failed).toBe(1); // checked by the line above
    expect((error as MediaDeleteError).message).toBe('media delete failed');
  });

  it('deletes in batches of 1000', async () => {
    const fake = new FakeMedia();
    const keys = Array.from({ length: 2500 }, () => postKey());
    for (const key of keys) {
      fake.put(key);
    }

    const result = await deleteMediaObjects(fake.bucket, keys, 'account_deletion', {
      now: NOW,
      log,
    });

    expect(fake.deleteCalls().map((batch) => batch.length)).toEqual([1000, 1000, 500]);
    expect(fake.deleteCalls().flat()).toEqual(keys);
    expect(result.deleted).toBe(2500);
  });

  it('stops between batches when the signal aborts', async () => {
    const fake = new FakeMedia();
    const keys = Array.from({ length: 1500 }, () => postKey());
    for (const key of keys) {
      fake.put(key);
    }
    const abort = new AbortController();
    const send = fake.bucket.client.send.bind(fake.bucket.client) as (
      c: unknown,
    ) => Promise<unknown>;
    const client = {
      send: async (command: unknown) => {
        const output = await send(command);
        abort.abort();
        return output;
      },
    } as unknown as S3Client;

    await expect(
      deleteMediaObjects({ client, bucket: BUCKET }, keys, 'restricted', {
        now: NOW,
        log,
        signal: abort.signal,
      }),
    ).rejects.toThrow();
    expect(fake.deleteCalls().map((batch) => batch.length)).toEqual([1000]);
  });

  it('copies at most eight at a time', async () => {
    const fake = new FakeMedia();
    const keys = Array.from({ length: 40 }, () => postKey());
    for (const key of keys) {
      fake.put(key);
    }
    fake.holdCopies = true;
    const state = { settled: false };

    const run = deleteMediaObjects(fake.bucket, keys, 'moderation', { now: NOW, log }).finally(
      () => {
        state.settled = true;
      },
    );
    while (!state.settled) {
      await new Promise((resolve) => setImmediate(resolve));
      expect(fake.inFlight).toBeLessThanOrEqual(MEDIA_COPY_CONCURRENCY);
      fake.releaseAll();
    }

    expect(await run).toEqual({ requested: 40, deleted: 40, trashed: 40, missing: 0 });
    expect(fake.maxInFlight).toBe(8);
    expect(fake.names().filter((name) => name === 'CopyObjectCommand')).toHaveLength(40);
  });

  it('a duplicate key is deleted once', async () => {
    const fake = new FakeMedia();
    const key = postKey();
    fake.put(key);

    const result = await deleteMediaObjects(fake.bucket, [key, key], 'cleanup', { now: NOW, log });

    expect(fake.names()).toEqual(['CopyObjectCommand', 'DeleteObjectsCommand']);
    expect(fake.deleteCalls()).toEqual([[key]]);
    expect(result).toEqual({ requested: 1, deleted: 1, trashed: 1, missing: 0 });
  });

  it('the log line holds counts and never a key', async () => {
    const fake = new FakeMedia();
    const first = newId();
    const second = newId();
    const keys = [`posts/${first}/${newId()}/1080.jpg`, `messages/${second}/${newId()}/1080.jpg`];
    for (const key of keys) {
      fake.put(key);
    }

    await deleteMediaObjects(fake.bucket, keys, 'moderation', { now: NOW, log });

    expect(lines('media.deleted')).toEqual([
      expect.objectContaining({
        reason: 'moderation',
        requested: 2,
        deleted: 2,
        trashed: 2,
        missing: 0,
      }),
    ]);
    for (const line of logs.lines) {
      expect(line.raw.includes(first)).toBe(false);
      expect(line.raw.includes(second)).toBe(false);
      expect(line.raw.includes(BUCKET)).toBe(false);
    }
  });
});

describe('purgeExpiredMediaTrash', () => {
  function threeFolders(fake: FakeMedia): Record<string, string[]> {
    const folders: Record<string, string[]> = {};
    for (const date of ['2027-03-02', '2027-03-03', '2027-03-10']) {
      folders[date] = [`trash/${date}/${postKey()}`, `trash/${date}/og/office/${newId()}/a.png`];
      for (const key of folders[date]) {
        fake.put(key);
      }
    }
    return folders;
  }

  function expiredFolder(fake: FakeMedia, count: number): string[] {
    const keys = Array.from({ length: count }, () => `trash/2027-03-02/${postKey()}`);
    for (const key of keys) {
      fake.put(key);
    }
    return keys;
  }

  it('purges folders more than seven days old and keeps the seventh day', async () => {
    const fake = new FakeMedia();
    const folders = threeFolders(fake);

    const result = await purgeExpiredMediaTrash(fake.bucket, purgeOptions());

    expect(fake.keys('trash/2027-03-02/')).toEqual([]);
    expect(fake.keys('trash/2027-03-03/')).toEqual([...(folders['2027-03-03'] ?? [])].sort());
    expect(fake.keys('trash/2027-03-10/')).toEqual([...(folders['2027-03-10'] ?? [])].sort());
    expect(result).toEqual({ folders: 1, objects: 2, skipped: 0 });
    expect(lines('media.trash_purged')).toEqual([
      expect.objectContaining({ folders: 1, objects: 2, skipped: 0 }),
    ]);
  });

  it('never deletes a folder whose name is not a date', async () => {
    const fake = new FakeMedia();
    fake.put('trash/notadate/x');
    fake.put('trash/2027-02-30/x');

    const result = await purgeExpiredMediaTrash(fake.bucket, purgeOptions());

    expect(fake.keys()).toEqual(['trash/2027-02-30/x', 'trash/notadate/x']);
    expect(result).toEqual({ folders: 0, objects: 0, skipped: 2 });
  });

  it('never touches objects outside trash', async () => {
    const fake = new FakeMedia();
    const outside = [postKey(), `og/office/${newId()}/a.png`, 'trash.png'];
    for (const key of outside) {
      fake.put(key);
    }
    expiredFolder(fake, 2);

    await purgeExpiredMediaTrash(fake.bucket, purgeOptions());

    expect(fake.keys()).toEqual([...outside].sort());
    for (const entry of fake.sent) {
      const prefix = entry.input['Prefix'];
      expect(typeof prefix === 'string' ? prefix : 'trash/').toMatch(/^trash\//);
    }
  });

  it('purging copies nothing', async () => {
    const fake = new FakeMedia();
    expiredFolder(fake, 3);

    await purgeExpiredMediaTrash(fake.bucket, purgeOptions());

    expect(fake.names()).not.toContain('CopyObjectCommand');
    expect(fake.keys()).toEqual([]);
  });

  it('a delete error while purging is thrown', async () => {
    const fake = new FakeMedia();
    expiredFolder(fake, 2);
    fake.deleteErrors = 2;

    await expect(purgeExpiredMediaTrash(fake.bucket, purgeOptions())).rejects.toBeInstanceOf(
      MediaDeleteError,
    );
  });

  it('purging stops when the signal aborts', async () => {
    const fake = new FakeMedia();
    expiredFolder(fake, 2500);
    const abort = new AbortController();

    const first = await purgeExpiredMediaTrash(
      fake.bucket,
      purgeOptions({
        signal: abort.signal,
        touch: () => {
          abort.abort();
          return Promise.resolve();
        },
      }),
    );

    expect(first).toEqual({ folders: 0, objects: 1000, skipped: 0 });
    expect(fake.keys('trash/')).toHaveLength(1500);

    const second = await purgeExpiredMediaTrash(fake.bucket, purgeOptions());
    expect(second).toEqual({ folders: 1, objects: 1500, skipped: 0 });
    expect(fake.keys('trash/')).toEqual([]);
  });

  it('purging calls touch after each batch', async () => {
    const fake = new FakeMedia();
    expiredFolder(fake, 2500);
    let touches = 0;

    await purgeExpiredMediaTrash(
      fake.bucket,
      purgeOptions({
        touch: () => {
          touches += 1;
          return Promise.resolve();
        },
      }),
    );

    expect(touches).toBe(3);
    expect(fake.deleteCalls().map((batch) => batch.length)).toEqual([1000, 1000, 500]);
  });

  it('purges the oldest folder first and follows the folder listing to its end', async () => {
    const fake = new FakeMedia();
    const dates = Array.from({ length: 30 }, (_, index) =>
      new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10),
    );
    for (const date of [...dates].reverse()) {
      fake.put(`trash/${date}/og/a.png`);
    }
    fake.pageSize = 7;

    const result = await purgeExpiredMediaTrash(fake.bucket, purgeOptions());

    expect(result).toEqual({ folders: 30, objects: 30, skipped: 0 });
    const order = fake
      .deleteCalls()
      .map((batch) => batch[0]?.slice('trash/'.length, 'trash/'.length + 10) ?? '');
    expect(order).toEqual(dates);
    const folderListings = fake.sent.filter(
      (entry) => entry.name === 'ListObjectsV2Command' && entry.input['Delimiter'] === '/',
    );
    expect(folderListings).toHaveLength(5);
  });
});

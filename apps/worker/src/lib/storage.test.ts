import {
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { JobName } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { PermanentJobError } from '../jobs/types.ts';
import {
  PRIVATE_PREFIXES,
  PRIVATE_PREFIX_ACCESS,
  PrivatePrefixError,
  guardDataBucket,
} from './storage.ts';
import type { Bucket } from './storage.ts';

// INV-86: the data bucket as a job sees it. Only J-record-notices.send reads notices-private/;
// J-cleanup.retention lists and deletes there and never reads; nothing writes under a private prefix.

const BUCKET = 'fixture-data';

type Sent = { name: string; input: unknown };

/** A bucket whose client records each command it is sent and answers with `output`. */
function fakeBucket(output: unknown = {}): { bucket: Bucket; sent: Sent[] } {
  const sent: Sent[] = [];
  const send = (command: { constructor: { name: string }; input: unknown }): Promise<unknown> => {
    sent.push({ name: command.constructor.name, input: command.input });
    return Promise.resolve(output);
  };
  return { bucket: { client: { send } as unknown as S3Client, bucket: BUCKET }, sent };
}

const key = (prefix: string): string => `${prefix}20270301T120000Z.ndjson.gz`;

/** Sends any S3 command through a client, whose own overloads name each command's types. */
function sendThrough(client: S3Client, command: { input: unknown }): Promise<unknown> {
  return (client.send as (command: { input: unknown }) => Promise<unknown>)(command);
}

async function attempt(
  job: JobName,
  command: { input: unknown },
): Promise<'allowed' | PrivatePrefixError> {
  const { bucket } = fakeBucket();
  try {
    await sendThrough(guardDataBucket(bucket, job).client, command);
    return 'allowed';
  } catch (error) {
    if (error instanceof PrivatePrefixError) {
      return error;
    }
    throw error;
  }
}

function read(objectKey: string): GetObjectCommand {
  return new GetObjectCommand({ Bucket: BUCKET, Key: objectKey });
}

function list(prefix: string): ListObjectsV2Command {
  return new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix });
}

function remove(objectKey: string): DeleteObjectsCommand {
  return new DeleteObjectsCommand({
    Bucket: BUCKET,
    Delete: { Objects: [{ Key: 'bundles/index/full.json' }, { Key: objectKey }] },
  });
}

function outcome(result: 'allowed' | PrivatePrefixError): string {
  return result === 'allowed' ? 'allowed' : `refused ${result.access}`;
}

describe('the private-prefix guard of the data bucket', () => {
  it('the access table names the two jobs and nothing else', () => {
    expect(PRIVATE_PREFIXES).toEqual(['raw/fec-filings/', 'funding-private/', 'notices-private/']);
    expect(PRIVATE_PREFIX_ACCESS).toEqual({
      'record-notices.send': { read: ['notices-private/'], listAndDelete: [] },
      'cleanup.retention': { read: [], listAndDelete: ['notices-private/'] },
    });
  });

  it('each row of the access table', async () => {
    const jobs: JobName[] = [
      'record-notices.send',
      'cleanup.retention',
      'bundle.load',
      'money.load',
    ];
    const table: Record<string, Record<string, string>> = {};
    for (const job of jobs) {
      for (const prefix of PRIVATE_PREFIXES) {
        const row = `${job} ${prefix}`;
        table[row] = {
          read: outcome(await attempt(job, read(key(prefix)))),
          head: outcome(
            await attempt(job, new HeadObjectCommand({ Bucket: BUCKET, Key: key(prefix) })),
          ),
          list: outcome(await attempt(job, list(prefix))),
          delete: outcome(await attempt(job, remove(key(prefix)))),
          deleteOne: outcome(
            await attempt(job, new DeleteObjectCommand({ Bucket: BUCKET, Key: key(prefix) })),
          ),
        };
      }
    }
    const refusedAll = {
      read: 'refused read',
      head: 'refused read',
      list: 'refused list',
      delete: 'refused delete',
      deleteOne: 'refused delete',
    };
    expect(table).toEqual({
      'record-notices.send raw/fec-filings/': refusedAll,
      'record-notices.send funding-private/': refusedAll,
      'record-notices.send notices-private/': {
        read: 'allowed',
        head: 'allowed',
        list: 'refused list',
        delete: 'refused delete',
        deleteOne: 'refused delete',
      },
      'cleanup.retention raw/fec-filings/': refusedAll,
      'cleanup.retention funding-private/': refusedAll,
      'cleanup.retention notices-private/': {
        read: 'refused read',
        head: 'refused read',
        list: 'allowed',
        delete: 'allowed',
        deleteOne: 'allowed',
      },
      'bundle.load raw/fec-filings/': refusedAll,
      'bundle.load funding-private/': refusedAll,
      'bundle.load notices-private/': refusedAll,
      'money.load raw/fec-filings/': refusedAll,
      'money.load funding-private/': refusedAll,
      'money.load notices-private/': refusedAll,
    });
  });

  it('a public key passes to the real client unchanged', async () => {
    const { bucket, sent } = fakeBucket({ Body: 'fixture' });
    const guarded = guardDataBucket(bucket, 'bundle.load');
    expect(guarded.bucket).toBe(BUCKET);
    const output = await sendThrough(guarded.client, read('bundles/index/records.json'));
    expect(output).toEqual({ Body: 'fixture' });
    expect(sent).toEqual([
      { name: 'GetObjectCommand', input: { Bucket: BUCKET, Key: 'bundles/index/records.json' } },
    ]);
  });

  it('a write under a private prefix always throws', async () => {
    for (const job of ['record-notices.send', 'cleanup.retention', 'bundle.load'] as const) {
      for (const prefix of PRIVATE_PREFIXES) {
        const writes = [
          new PutObjectCommand({ Bucket: BUCKET, Key: key(prefix), Body: 'fixture' }),
          new CreateMultipartUploadCommand({ Bucket: BUCKET, Key: key(prefix) }),
          new CopyObjectCommand({
            Bucket: BUCKET,
            Key: key(prefix),
            CopySource: `${BUCKET}/bundles/index/full.json`,
          }),
        ];
        for (const command of writes) {
          const result = await attempt(job, command);
          expect(outcome(result), `${job} ${prefix} ${command.constructor.name}`).toBe(
            'refused write',
          );
        }
      }
    }
    // A copy out of a private prefix reads it.
    const copy = new CopyObjectCommand({
      Bucket: BUCKET,
      Key: 'bundles/fixture/copy.json',
      CopySource: `${BUCKET}/${encodeURIComponent(key('funding-private/'))}`,
    });
    expect(outcome(await attempt('bundle.load', copy))).toBe('refused read');
  });

  it('a root listing hides private keys from a job that may not list them', async () => {
    const listing = {
      Contents: [
        { Key: 'bundles/index/full.json' },
        { Key: key('raw/fec-filings/') },
        { Key: key('funding-private/') },
        { Key: key('notices-private/body_go_live/') },
        { Key: 'notices-public/fixture.json' },
      ],
      CommonPrefixes: [{ Prefix: 'bundles/' }, { Prefix: 'notices-private/' }, { Prefix: 'raw/' }],
      KeyCount: 8,
    };
    const listed = async (job: JobName, prefix: string): Promise<unknown> => {
      const { bucket } = fakeBucket(listing);
      return sendThrough(guardDataBucket(bucket, job).client, list(prefix));
    };
    expect(await listed('cost.check', '')).toEqual({
      Contents: [{ Key: 'bundles/index/full.json' }, { Key: 'notices-public/fixture.json' }],
      CommonPrefixes: [{ Prefix: 'bundles/' }, { Prefix: 'raw/' }],
      KeyCount: 4,
    });
    expect(await listed('bundle.load', 'notices-')).toMatchObject({
      Contents: [{ Key: 'bundles/index/full.json' }, { Key: 'notices-public/fixture.json' }],
    });
    // J-cleanup.retention may list notices-private/ and still sees no other private key.
    expect(await listed('cleanup.retention', '')).toEqual({
      Contents: [
        { Key: 'bundles/index/full.json' },
        { Key: key('notices-private/body_go_live/') },
        { Key: 'notices-public/fixture.json' },
      ],
      CommonPrefixes: [{ Prefix: 'bundles/' }, { Prefix: 'notices-private/' }, { Prefix: 'raw/' }],
      KeyCount: 6,
    });
  });

  it('the error names the prefix and not the key', async () => {
    const privateKey = 'notices-private/body_go_live/20270301T120000Z-fixture-name.ndjson.gz';
    const result = await attempt('bundle.load', read(privateKey));
    expect(result).toBeInstanceOf(PrivatePrefixError);
    expect(result).toBeInstanceOf(PermanentJobError);
    if (result === 'allowed') {
      return;
    }
    expect(result.prefix).toBe('notices-private/');
    expect(result.message).toContain('notices-private/');
    expect(result.message).not.toContain('body_go_live');
    expect(result.message).not.toContain('fixture-name');
    expect(String(result.stack)).not.toContain('fixture-name');
  });

  it('a request built from the guarded middleware stack, as a signed URL is, is checked too', async () => {
    const client = new S3Client({
      region: 'us-east-1',
      endpoint: 'http://127.0.0.1:9',
      forcePathStyle: true,
      credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
    });
    const guarded = guardDataBucket({ client, bucket: BUCKET }, 'bundle.load');
    const command = read(key('funding-private/'));
    const handler = command.resolveMiddleware(
      guarded.client.middlewareStack,
      guarded.client.config,
      undefined,
    );
    await expect(handler({ input: command.input })).rejects.toBeInstanceOf(PrivatePrefixError);
    // The real client's own stack is left as it was.
    expect(client.middlewareStack.identify().join(' ')).not.toContain('privatePrefixGuard');
    expect(guarded.client.middlewareStack.identify().join(' ')).toContain('privatePrefixGuard');
  });
});

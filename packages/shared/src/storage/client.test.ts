import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  STORE_CANCELED_ATTEMPTS,
  createS3Client,
  isStoreCanceled,
  retryStoreCanceled,
} from './client.ts';

const CONFIG = {
  endpoint: 'http://127.0.0.1:9000',
  region: 'us-east-1',
  accessKeyId: 'fixture-access-key',
  secretAccessKey: 'fixture-secret-key',
};

describe('createS3Client', () => {
  it('builds a client with the checksum settings of D-248', async () => {
    for (const forcePathStyle of [true, false]) {
      const client = createS3Client({ ...CONFIG, forcePathStyle });
      expect(await client.config.requestChecksumCalculation()).toBe('WHEN_REQUIRED');
      expect(await client.config.responseChecksumValidation()).toBe('WHEN_REQUIRED');
      expect(client.config.forcePathStyle).toBe(forcePathStyle);
      expect(await client.config.region()).toBe('us-east-1');
    }
  });
});

const canceled = () =>
  Object.assign(new Error('canceled'), {
    name: 'RequestCanceled',
    $metadata: { httpStatusCode: 499 },
  });

describe('retryStoreCanceled', () => {
  const noSleep = async () => {};

  it('sends a canceled call again until it answers', async () => {
    let calls = 0;
    const send = retryStoreCanceled(() => {
      calls += 1;
      if (calls < 3) {
        return Promise.reject(canceled());
      }
      return Promise.resolve('ok');
    }, noSleep);
    await expect(send({ input: { Key: 'k' } })).resolves.toBe('ok');
    expect(calls).toBe(3);
  });

  it('stops after STORE_CANCELED_ATTEMPTS tries', async () => {
    let calls = 0;
    const send = retryStoreCanceled(() => {
      calls += 1;
      return Promise.reject(canceled());
    }, noSleep);
    await expect(send({ input: {} })).rejects.toMatchObject({ name: 'RequestCanceled' });
    expect(calls).toBe(STORE_CANCELED_ATTEMPTS);
  });

  it('does not retry another error, an abort or a streamed body', async () => {
    for (const [error, input] of [
      [Object.assign(new Error('missing'), { name: 'NoSuchKey' }), {}],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), {}],
      [canceled(), { Body: Readable.from(['x']) }],
    ] as const) {
      let calls = 0;
      const send = retryStoreCanceled(() => {
        calls += 1;
        return Promise.reject(error);
      }, noSleep);
      await expect(send({ input })).rejects.toBe(error);
      expect(calls).toBe(1);
    }
  });

  it('knows a 408 or 499 without the code', () => {
    expect(isStoreCanceled({ name: 'Unknown', $metadata: { httpStatusCode: 499 } })).toBe(true);
    expect(isStoreCanceled({ name: 'Unknown', $metadata: { httpStatusCode: 408 } })).toBe(true);
    expect(isStoreCanceled({ name: 'Unknown', $metadata: { httpStatusCode: 500 } })).toBe(false);
  });
});

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  STORE_ATTEMPTS,
  createDataBucket,
  isRetryableStoreError,
  storeHttpStatus,
  withStoreRetry,
} from './bucket.ts';
import type { BucketConfig } from './bucket.ts';
import { NO_FETCHER, createRunContext, runStage } from './runner.ts';
import type { StageModule } from './runner.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'run-1',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** An error shaped as the S3 client throws it for an answer with `status` and no error code. */
function storeError(name: string, status: number): Error {
  return Object.assign(new Error('UnknownError'), {
    name,
    $fault: status < 500 ? 'client' : 'server',
    $metadata: { httpStatusCode: status, attempts: 1 },
  });
}

/** A call that fails with each error of `errors` in turn, then returns 'ok'. */
function failing(errors: readonly Error[]): { call: () => Promise<string>; calls: () => number } {
  let calls = 0;
  return {
    call: () => {
      const error = errors[calls];
      calls += 1;
      return error === undefined ? Promise.resolve('ok') : Promise.reject(error);
    },
    calls: () => calls,
  };
}

const noSleep = (): Promise<void> => Promise.resolve();

describe('isRetryableStoreError', () => {
  it('retries the store answers a later try may clear', () => {
    expect(isRetryableStoreError(storeError('Unknown', 499))).toBe(true);
    expect(isRetryableStoreError(storeError('Unknown', 408))).toBe(true);
    expect(isRetryableStoreError(storeError('RequestCanceled', 499))).toBe(true);
    expect(isRetryableStoreError(storeError('RequestCanceled', 400))).toBe(true);
    expect(isRetryableStoreError(storeError('Unknown', 503))).toBe(true);
    expect(isRetryableStoreError(storeError('InternalError', 500))).toBe(true);
  });

  it('never retries a missing key, a refusal or a plain error', () => {
    expect(isRetryableStoreError(storeError('NotFound', 404))).toBe(false);
    expect(isRetryableStoreError(storeError('NoSuchKey', 404))).toBe(false);
    expect(isRetryableStoreError(storeError('AccessDenied', 403))).toBe(false);
    expect(isRetryableStoreError(storeError('NotImplemented', 501))).toBe(false);
    expect(isRetryableStoreError(new RangeError('not a store error'))).toBe(false);
    expect(isRetryableStoreError('text')).toBe(false);
  });
});

describe('storeHttpStatus', () => {
  it('reads the status of a store error and null for anything else', () => {
    expect(storeHttpStatus(storeError('Unknown', 499))).toBe(499);
    expect(storeHttpStatus(new Error('plain'))).toBeNull();
    expect(storeHttpStatus(null)).toBeNull();
  });
});

describe('withStoreRetry', () => {
  it('clears a 499 with no error code and a RequestCanceled on a later try', async () => {
    const waits: number[] = [];
    const sleep = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const fake = failing([storeError('Unknown', 499), storeError('RequestCanceled', 499)]);
    await expect(withStoreRetry(fake.call, sleep)).resolves.toBe('ok');
    expect(fake.calls()).toBe(3);
    expect(waits).toEqual([500, 1000]);
  });

  it('throws the last error once every try failed', async () => {
    const errors = Array.from({ length: STORE_ATTEMPTS }, () => storeError('Unknown', 499));
    const fake = failing(errors);
    await expect(withStoreRetry(fake.call, noSleep)).rejects.toBe(errors[STORE_ATTEMPTS - 1]);
    expect(fake.calls()).toBe(STORE_ATTEMPTS);
  });

  it('throws a final answer at once', async () => {
    const missing = storeError('NotFound', 404);
    const fake = failing([missing]);
    await expect(withStoreRetry(fake.call, noSleep)).rejects.toBe(missing);
    expect(fake.calls()).toBe(1);
  });
});

describe('runStage with a store error', () => {
  it('logs the store status beside an Unknown error class', async () => {
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-01T14:00:00.000Z'),
      bucket: createMemoryBucket({ log }),
      fetcher: NO_FETCHER,
      log,
    });
    const stage: StageModule = {
      id: 's03-templates',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      run: () => Promise.reject(storeError('Unknown', 499)),
    };
    const result = await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    const failed = lines.find((line) => line.parsed.event === 'stage.failed');
    expect(failed?.parsed).toMatchObject({ errorClass: 'Unknown', storeStatus: 499 });
  });

  it('logs no store status for an error that is not the store', async () => {
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-01T14:00:00.000Z'),
      bucket: createMemoryBucket({ log }),
      fetcher: NO_FETCHER,
      log,
    });
    const stage: StageModule = {
      id: 's03-templates',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      run: () => Promise.reject(new RangeError('fixture failure')),
    };
    await runStage(stage, ctx, ['ZZ'], { dryRun: false });
    const failed = lines.find((line) => line.parsed.event === 'stage.failed');
    expect(failed?.parsed.errorClass).toBe('RangeError');
    expect(failed?.parsed).not.toHaveProperty('storeStatus');
  });
});

describe('createDataBucket against a store that answers 499 once', () => {
  /** A store on 127.0.0.1 whose first answer to each method is a 499; later answers are plain. */
  async function flakyStore(): Promise<{
    config: BucketConfig;
    seen: string[];
    close: () => Promise<void>;
  }> {
    const seen: string[] = [];
    const failed = new Set<string>();
    const server = createServer((req, res) => {
      const method = req.method ?? 'GET';
      seen.push(method);
      req.resume();
      req.on('end', () => {
        if (!failed.has(method)) {
          failed.add(method);
          if (method === 'PUT') {
            res.writeHead(499, { 'content-type': 'application/xml' });
            res.end(
              '<?xml version="1.0" encoding="UTF-8"?><Error><Code>RequestCanceled</Code><Message>canceled</Message></Error>',
            );
          } else {
            res.writeHead(499);
            res.end();
          }
          return;
        }
        if (method === 'HEAD') {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { etag: '"e"' });
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address() as AddressInfo;
    return {
      config: {
        bucket: 'data',
        endpoint: `http://127.0.0.1:${String(address.port)}`,
        region: 'us-east-1',
        accessKeyId: 'test',
        secretAccessKey: 'test',
        forcePathStyle: true,
      },
      seen,
      close: () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    };
  }

  it('reads a missing key as absent and writes through a 499 RequestCanceled', async () => {
    const store = await flakyStore();
    try {
      const { log } = captureLogger();
      const bucket = createDataBucket(store.config, { dryRun: false, log });
      await expect(bucket.head('cache/text/a.txt.gz')).resolves.toBeNull();
      await expect(
        bucket.putBytes('cache/text/a.txt.gz', new Uint8Array([1, 2, 3]), 'application/gzip'),
      ).resolves.toMatchObject({ bytes: 3 });
      expect(store.seen).toEqual(['HEAD', 'HEAD', 'PUT', 'PUT']);
    } finally {
      await store.close();
    }
  }, 15_000);
});

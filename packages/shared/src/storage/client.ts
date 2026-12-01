import { S3Client } from '@aws-sdk/client-s3';

export type S3BucketConfig = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

/** Tries of one store call when the store answers 408, 499 or `RequestCanceled`. */
export const STORE_CANCELED_ATTEMPTS = 4;
const STORE_RETRY_BASE_MS = 500;

function httpStatusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) {
    return null;
  }
  const metadata: unknown = error.$metadata;
  if (typeof metadata !== 'object' || metadata === null || !('httpStatusCode' in metadata)) {
    return null;
  }
  return typeof metadata.httpStatusCode === 'number' ? metadata.httpStatusCode : null;
}

/**
 * True for the answer Railway's store (Tigris) gives now and then and the SDK's own retries do not
 * cover: status 408 or 499, or the code `RequestCanceled`. A caller's own abort is an AbortError, not this.
 */
export function isStoreCanceled(error: unknown): boolean {
  const name =
    typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
  const status = httpStatusOf(error);
  return name === 'RequestCanceled' || status === 408 || status === 499;
}

// A request whose body is a stream cannot be sent again once read.
function resendable(input: unknown): boolean {
  if (typeof input !== 'object' || input === null || !('Body' in input)) {
    return true;
  }
  const body: unknown = input.Body;
  return body === undefined || typeof body === 'string' || body instanceof Uint8Array;
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * The client's outermost step: sends a call again after 0.5, 1 and 2 seconds while the store
 * answers 408, 499 or `RequestCanceled`, unless its body is a stream.
 */
export function retryStoreCanceled<A extends { input: unknown }, R>(
  next: (args: A) => Promise<R>,
  sleep: (ms: number) => Promise<unknown> = delay,
): (args: A) => Promise<R> {
  return async (args) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await next(args);
      } catch (error) {
        if (
          attempt >= STORE_CANCELED_ATTEMPTS ||
          !isStoreCanceled(error) ||
          !resendable(args.input)
        ) {
          throw error;
        }
        await sleep(STORE_RETRY_BASE_MS * 2 ** (attempt - 1));
      }
    }
  };
}

/**
 * An S3 client for one bucket endpoint (D-248): virtual-hosted style unless `forcePathStyle` (the
 * local store), and checksums only when an operation requires them, so presigned URLs stay plain.
 * A call the store cancels is sent again (retryStoreCanceled).
 */
export function createS3Client(config: S3BucketConfig): S3Client {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: config.forcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  client.middlewareStack.add((next) => retryStoreCanceled(next), {
    step: 'initialize',
    name: 'retryStoreCanceled',
  });
  return client;
}

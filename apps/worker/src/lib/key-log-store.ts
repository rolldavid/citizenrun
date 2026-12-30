import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import type { LogStore } from '@citizenrun/key-log';
import { deleteKeys, headObject } from './bucket-ops.ts';
import { OUTBOUND_TIMEOUT_MS } from './outbound-fetch.ts';
import type { Bucket } from './storage.ts';

/** Where the pages of the key log's journal lie in the `backups` bucket (contracts/09 section 5.4). */
export const KEY_LOG_PREFIX = 'key-log/';

const within = () => ({ abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket) });

function statusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) {
    return null;
  }
  const { $metadata: about } = error;
  return typeof about === 'object' &&
    about !== null &&
    'httpStatusCode' in about &&
    typeof about.httpStatusCode === 'number'
    ? about.httpStatusCode
    : null;
}

/** The journal of the key log in a bucket. The store itself refuses to write a page twice. */
export function createLogStore(bucket: Bucket): LogStore {
  const at = (key: string) => ({ Bucket: bucket.bucket, Key: `${KEY_LOG_PREFIX}${key}` });
  return {
    put: async (key, content) => {
      try {
        await bucket.client.send(
          new PutObjectCommand({
            ...at(key),
            Body: content,
            ContentType: 'application/octet-stream',
            IfNoneMatch: '*',
          }),
          within(),
        );
        return 'stored';
      } catch (error) {
        // 412: a page is there. 409: another one is being written at this moment, so nothing is certain.
        if (statusOf(error) === 412) {
          return 'exists';
        }
        throw error;
      }
    },
    get: async (key) => {
      if ((await headObject(bucket, at(key).Key)) === null) {
        return null;
      }
      const object = await bucket.client.send(new GetObjectCommand(at(key)), within());
      if (object.Body === undefined) {
        throw new Error('The store gave a page without a body.');
      }
      return object.Body.transformToByteArray();
    },
    first: async () => {
      const page = await bucket.client.send(
        new ListObjectsV2Command({ Bucket: bucket.bucket, Prefix: KEY_LOG_PREFIX, MaxKeys: 1 }),
        within(),
      );
      const [first] = page.Contents ?? [];
      return first?.Key === undefined ? null : first.Key.slice(KEY_LOG_PREFIX.length);
    },
    remove: async (key) => {
      await deleteKeys(bucket, [at(key).Key]);
    },
  };
}

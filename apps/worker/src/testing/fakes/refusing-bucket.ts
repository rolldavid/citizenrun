import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import type { Bucket } from '../../lib/storage.ts';

/** The store's refusal of one write, as the SDK would raise it. */
export class RefusedPut extends Error {
  override readonly name = 'RefusedPut';
}

/**
 * The bucket behind a client that refuses the put of one key and passes every other call to the
 * real store unchanged: a write that fails part way through a job's derivatives.
 */
export function refusingPut(real: Bucket, key: string): Bucket {
  const client = new Proxy<S3Client>(real.client, {
    get(target, prop, receiver) {
      if (prop !== 'send') {
        return Reflect.get(target, prop, receiver);
      }
      return (command: unknown, options: unknown): Promise<unknown> => {
        if (command instanceof PutObjectCommand && command.input.Key === key) {
          return Promise.reject(new RefusedPut('The store refused the write.'));
        }
        const send: unknown = Reflect.get(target, 'send');
        if (typeof send !== 'function') {
          throw new TypeError('The client has no send.');
        }
        return Reflect.apply(send, target, [command, options]) as Promise<unknown>;
      };
    },
  });
  return { client, bucket: real.bucket };
}

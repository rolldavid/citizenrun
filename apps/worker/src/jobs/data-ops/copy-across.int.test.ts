import { createHash, randomBytes } from 'node:crypto';
import { ListMultipartUploadsCommand } from '@aws-sdk/client-s3';
import {
  getTestBucket,
  getTestObject,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectTooLargeError } from '../../lib/bucket-ops.ts';
import { CopySourceMissingError, copyAcross } from './copy-across.ts';

// The store's smallest part but the last.
const PART = 5 * 1024 * 1024;

async function openUploads(key: string): Promise<number> {
  const data = await getTestBucket('data');
  const listed = await data.client.send(
    new ListMultipartUploadsCommand({ Bucket: data.bucket, Prefix: key }),
  );
  return listed.Uploads?.length ?? 0;
}

describe('copyAcross', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('streams an object across in parts with its SHA-256', async () => {
    const body = randomBytes(PART + 1234);
    await putTestObject('media', 'fixture/source.bin', body, 'application/octet-stream');
    let parts = 0;
    const copied = await copyAcross({
      source: await getTestBucket('media'),
      sourceKey: 'fixture/source.bin',
      target: await getTestBucket('data'),
      targetKey: 'fixture/target.bin',
      contentType: 'application/octet-stream',
      maxBytes: body.byteLength,
      partBytes: PART,
      afterPart: () => {
        parts += 1;
        return Promise.resolve();
      },
    });
    expect(copied).toEqual({
      bytes: body.byteLength,
      sha256: createHash('sha256').update(body).digest('hex'),
    });
    expect(parts).toBe(2);
    expect(Buffer.from((await getTestObject('data', 'fixture/target.bin')) ?? [])).toEqual(body);
  });

  it('a body past the limit aborts the upload and leaves nothing', async () => {
    const body = randomBytes(PART + 10);
    await putTestObject('media', 'fixture/source.bin', body, 'application/octet-stream');
    await expect(
      copyAcross({
        source: await getTestBucket('media'),
        sourceKey: 'fixture/source.bin',
        target: await getTestBucket('data'),
        targetKey: 'fixture/target.bin',
        contentType: 'application/octet-stream',
        maxBytes: PART + 9,
        partBytes: PART,
      }),
    ).rejects.toBeInstanceOf(ObjectTooLargeError);
    expect(await listTestKeys('data', 'fixture/')).toEqual([]);
    expect(await openUploads('fixture/target.bin')).toBe(0);
  });

  it('a missing source is named as such and starts no upload', async () => {
    await expect(
      copyAcross({
        source: await getTestBucket('media'),
        sourceKey: 'fixture/absent.bin',
        target: await getTestBucket('data'),
        targetKey: 'fixture/target.bin',
        contentType: 'application/octet-stream',
        maxBytes: 10,
      }),
    ).rejects.toBeInstanceOf(CopySourceMissingError);
    expect(await openUploads('fixture/target.bin')).toBe(0);
  });
});

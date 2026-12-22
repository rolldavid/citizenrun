import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  captureLogs,
  getTestBucket,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { createLogger, newId } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { headObject } from './bucket-ops.ts';
import { deleteMediaObjects, purgeExpiredMediaTrash } from './media-delete.ts';

// OPS-media-trash on the local object store, whose answers the unit test's fake only imitates.

const NOW = new Date('2027-03-10T04:30:00Z');
const CACHE = 'public, max-age=31536000, immutable';

const log = createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink });

async function putPhoto(key: string): Promise<void> {
  await putTestObject('media', key, new TextEncoder().encode(`fixture ${key}`), 'image/jpeg');
}

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('deleteMediaObjects on the store', () => {
  it('moderation moves real objects under trash with their headers', async () => {
    const media = await getTestBucket('media');
    const key = `posts/${newId()}/${newId()}/1080.jpg`;
    const body = new TextEncoder().encode('fixture photo bytes');
    await media.client.send(
      new PutObjectCommand({
        Bucket: media.bucket,
        Key: key,
        Body: body,
        ContentType: 'image/jpeg',
        CacheControl: CACHE,
      }),
    );

    const result = await deleteMediaObjects(media, [key], 'moderation', { now: NOW, log });

    expect(result).toEqual({ requested: 1, deleted: 1, trashed: 1, missing: 0 });
    expect(await headObject(media, key)).toBeNull();
    const head = await media.client.send(
      new HeadObjectCommand({ Bucket: media.bucket, Key: `trash/2027-03-10/${key}` }),
    );
    expect({
      length: head.ContentLength,
      type: head.ContentType,
      cache: head.CacheControl,
    }).toEqual({ length: body.byteLength, type: 'image/jpeg', cache: CACHE });
  });

  it("the store's missing-source error counts as missing", async () => {
    const media = await getTestBucket('media');
    const present = `og/office/${newId()}/share.png`;
    await putPhoto(present);

    const result = await deleteMediaObjects(
      media,
      [`posts/${newId()}/${newId()}/1080.jpg`, present],
      'cleanup',
      { now: NOW, log },
    );

    expect(result).toEqual({ requested: 2, deleted: 1, trashed: 1, missing: 1 });
    expect(await listTestKeys('media', '')).toEqual([`trash/2027-03-10/${present}`]);
  });

  it('restricted leaves no object under trash on the store', async () => {
    const media = await getTestBucket('media');
    const keys = [`messages/${newId()}/${newId()}/1080.jpg`, `exports/${newId()}/${newId()}.zip`];
    for (const key of keys) {
      await putPhoto(key);
    }

    const result = await deleteMediaObjects(media, keys, 'restricted', { now: NOW, log });

    expect(result).toEqual({ requested: 2, deleted: 2, trashed: 0, missing: 0 });
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(await listTestKeys('media', '')).toEqual([]);
  });

  it('purging deletes an expired folder on the store', async () => {
    const media = await getTestBucket('media');
    const folders = ['2027-03-02', '2027-03-03', '2027-03-10'];
    for (const date of folders) {
      await putPhoto(`trash/${date}/posts/${newId()}/a.jpg`);
      await putPhoto(`trash/${date}/og/${newId()}.png`);
    }
    await putPhoto('trash/notadate/x');
    const outside = `posts/${newId()}/b.jpg`;
    await putPhoto(outside);

    const result = await purgeExpiredMediaTrash(media, {
      now: new Date('2027-03-10T02:00:00Z'),
      log,
      signal: new AbortController().signal,
      touch: () => Promise.resolve(),
    });

    expect(result).toMatchObject({ objects: 2, skipped: 1 });
    // The local store may still list a folder an earlier test emptied; it holds nothing.
    expect(result.folders).toBeGreaterThanOrEqual(1);
    expect(await listTestKeys('media', 'trash/2027-03-02/')).toEqual([]);
    expect(await listTestKeys('media', 'trash/2027-03-03/')).toHaveLength(2);
    expect(await listTestKeys('media', 'trash/2027-03-10/')).toHaveLength(2);
    expect(await listTestKeys('media', 'trash/notadate/')).toEqual(['trash/notadate/x']);
    expect(await listTestKeys('media', 'posts/')).toEqual([outside]);
  });
});

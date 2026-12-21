import { civicPhotoKey, createS3Client } from '@citizenrun/shared/storage';
import { describe, expect, it } from 'vitest';
import {
  isFinishedMedia,
  toAvatarMedia,
  toMessageMedia,
  toPersonPhoto,
  toPostMedia,
} from './media.ts';
import type { PostMediaRow } from './media.ts';

// A client for the local store with fixture credentials: presigning signs in memory and makes no
// network call.
const media = {
  client: createS3Client({
    endpoint: 'http://localhost:8333',
    region: 'us-east-1',
    accessKeyId: 'fixture-access-key',
    secretAccessKey: 'fixture-secret-key',
    forcePathStyle: true,
  }),
  bucket: 'fixture-media',
};

const NOW = new Date('2027-03-05T22:00:00.000Z');
const KEY =
  'avatars/0195d2c4-0000-7000-8000-000000000001/0195d2c4-0000-7000-8000-000000000002/320.jpg';

describe('toAvatarMedia', () => {
  it('no avatar key gives null', async () => {
    expect(await toAvatarMedia(null, media, NOW)).toBeNull();
  });

  it('an avatar key gives a 320 square with no blurhash', async () => {
    const avatar = await toAvatarMedia(KEY, media, NOW);
    expect(avatar).toEqual({
      kind: 'image',
      key: KEY,
      url: expect.any(String),
      width: 320,
      height: 320,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    });
    const url = new URL(avatar?.url ?? '');
    expect(url.pathname).toBe(`/fixture-media/${KEY}`);
    expect(url.searchParams.has('X-Amz-Signature')).toBe(true);
    // Signed at the 12-hour floor with a 36-hour life (D-249).
    expect(url.searchParams.get('X-Amz-Date')).toBe('20270305T120000Z');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('129600');
  });

  it('two calls in one 12-hour window give the same url', async () => {
    const first = await toAvatarMedia(KEY, media, NOW);
    const later = await toAvatarMedia(KEY, media, new Date('2027-03-05T23:59:00.000Z'));
    expect(later?.url).toBe(first?.url);
  });
});

describe('toPersonPhoto', () => {
  const PHOTO_KEY = civicPhotoKey('a'.repeat(64));

  it('a person photo is a 320-wide civic image with no blurhash', async () => {
    const photo = await toPersonPhoto(
      { photoKey: PHOTO_KEY, photoWidth: 320, photoHeight: 400 },
      media,
      NOW,
    );
    expect(photo).toEqual({
      kind: 'image',
      key: PHOTO_KEY,
      url: expect.any(String),
      width: 320,
      height: 400,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    });
    const url = new URL(photo?.url ?? '');
    expect(url.pathname).toBe(`/fixture-media/${PHOTO_KEY}`);
    expect(url.searchParams.get('X-Amz-Date')).toBe('20270305T120000Z');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('129600');
  });

  it('a photo with no stored size keeps the size unknown', async () => {
    const photo = await toPersonPhoto(
      { photoKey: PHOTO_KEY, photoWidth: null, photoHeight: null },
      media,
      NOW,
    );
    expect(photo).toMatchObject({ width: null, height: null, blurhash: null });
  });

  it('no photo key gives null', async () => {
    expect(
      await toPersonPhoto({ photoKey: null, photoWidth: 320, photoHeight: 400 }, media, NOW),
    ).toBeNull();
  });
});

describe('toPostMedia', () => {
  const POST = '0195d2c4-0000-7000-8000-000000000010';
  const MEDIA = '0195d2c4-0000-7000-8000-000000000011';
  const PREFIX = `posts/${POST}/${MEDIA}`;
  const FIXTURE_BLURHASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';

  function imageRow(overrides: Partial<PostMediaRow> = {}): PostMediaRow {
    return {
      id: MEDIA,
      kind: 'image',
      objectKey: `${PREFIX}/1080.jpg`,
      thumbKey: `${PREFIX}/320.jpg`,
      posterKey: null,
      width: 1080,
      height: 1350,
      durationMs: null,
      blurhash: FIXTURE_BLURHASH,
      ...overrides,
    };
  }

  function videoRow(overrides: Partial<PostMediaRow> = {}): PostMediaRow {
    return {
      id: MEDIA,
      kind: 'video',
      objectKey: `${PREFIX}/720.mp4`,
      thumbKey: `${PREFIX}/320.jpg`,
      posterKey: `${PREFIX}/poster.jpg`,
      width: 1280,
      height: 720,
      durationMs: 6000,
      blurhash: FIXTURE_BLURHASH,
      ...overrides,
    };
  }

  function urlsOf(value: unknown): string[] {
    return (
      JSON.stringify(value)
        .match(/"url":"[^"]*"/g)
        ?.map((match) => match.slice('"url":"'.length, -1)) ?? []
    );
  }

  it('an image row maps to display with a 320 thumbnail', async () => {
    const display = await toPostMedia(imageRow(), media, NOW);
    expect(display).toEqual({
      kind: 'image',
      key: `${PREFIX}/1080.jpg`,
      url: expect.any(String),
      width: 1080,
      height: 1350,
      blurhash: FIXTURE_BLURHASH,
      thumb: { key: `${PREFIX}/320.jpg`, url: expect.any(String), width: 320, height: 400 },
      poster: null,
      durationMs: null,
    });
    expect(new URL(display.url).pathname).toBe(`/fixture-media/${PREFIX}/1080.jpg`);
    expect(new URL(display.thumb?.url ?? '').pathname).toBe(`/fixture-media/${PREFIX}/320.jpg`);
  });

  it('a video row maps with its poster and duration', async () => {
    const landscape = await toPostMedia(videoRow(), media, NOW);
    expect(landscape).toMatchObject({
      kind: 'video',
      key: `${PREFIX}/720.mp4`,
      width: 1280,
      height: 720,
      blurhash: FIXTURE_BLURHASH,
      thumb: { key: `${PREFIX}/320.jpg`, width: 320, height: 180 },
      poster: { key: `${PREFIX}/poster.jpg`, width: 1080, height: 608 },
      durationMs: 6000,
    });
    expect(new URL(landscape.poster?.url ?? '').pathname).toBe(
      `/fixture-media/${PREFIX}/poster.jpg`,
    );
    const portrait = await toPostMedia(videoRow({ width: 720, height: 1280 }), media, NOW);
    expect(portrait.poster).toMatchObject({ width: 720, height: 1280 });
    expect(portrait.thumb).toMatchObject({ width: 320, height: 569 });
  });

  it('an unfinished row throws', async () => {
    const unfinished = imageRow({ blurhash: null });
    expect(isFinishedMedia(unfinished)).toBe(false);
    expect(isFinishedMedia(imageRow({ width: null }))).toBe(false);
    expect(isFinishedMedia(imageRow({ height: null }))).toBe(false);
    expect(isFinishedMedia(imageRow())).toBe(true);
    await expect(toPostMedia(unfinished, media, NOW)).rejects.toThrow();
    await expect(toPostMedia(imageRow({ thumbKey: null }), media, NOW)).rejects.toThrow();
    await expect(toPostMedia(videoRow({ posterKey: null }), media, NOW)).rejects.toThrow();
  });

  it('the same key in one 12-hour window signs the same URL', async () => {
    const first = await toPostMedia(videoRow(), media, NOW);
    const later = await toPostMedia(videoRow(), media, new Date(NOW.getTime() + 60 * 60 * 1000));
    expect(later.url).toBe(first.url);
    expect(later.thumb?.url).toBe(first.thumb?.url);
    expect(later.poster?.url).toBe(first.poster?.url);
    expect(new URL(first.url).searchParams.get('X-Amz-Date')).toBe('20270305T120000Z');
  });

  it('no URL holds incoming/', async () => {
    const image = await toPostMedia(imageRow(), media, NOW);
    const video = await toPostMedia(videoRow(), media, NOW);
    const urls = [...urlsOf(image), ...urlsOf(video)];
    expect(urls).toHaveLength(5);
    for (const url of urls) {
      expect(url).not.toContain('incoming/');
    }
  });
});

describe('toMessageMedia', () => {
  const PREFIX =
    'messages/0195d2c4-0000-7000-8000-000000000003/0195d2c4-0000-7000-8000-000000000004';

  it('toMessageMedia builds the full photo and its 320 thumbnail', async () => {
    const photo = await toMessageMedia(
      {
        mediaKey: `${PREFIX}/1080.jpg`,
        media: {
          thumb_key: `${PREFIX}/320.jpg`,
          width: 1080,
          height: 1350,
          blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
          original_sha256: 'a'.repeat(64),
          sha256: 'b'.repeat(64),
          dhash: '0',
        },
      },
      media,
      NOW,
    );
    expect(photo).toEqual({
      full: {
        kind: 'image',
        key: `${PREFIX}/1080.jpg`,
        url: expect.any(String),
        width: 1080,
        height: 1350,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        thumb: { key: `${PREFIX}/320.jpg`, url: expect.any(String), width: 320, height: 400 },
        poster: null,
        durationMs: null,
      },
      thumb: {
        kind: 'image',
        key: `${PREFIX}/320.jpg`,
        url: expect.any(String),
        width: 320,
        height: 400,
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
        thumb: null,
        poster: null,
        durationMs: null,
      },
    });
    expect(new URL(photo.full.url).pathname).toBe(`/fixture-media/${PREFIX}/1080.jpg`);
    expect(new URL(photo.thumb.url).pathname).toBe(`/fixture-media/${PREFIX}/320.jpg`);
    expect(photo.full.thumb?.url).toBe(photo.thumb.url);
    for (const url of [photo.full.url, photo.thumb.url]) {
      expect(url).not.toContain('incoming/');
      expect(new URL(url).searchParams.has('X-Amz-Signature')).toBe(true);
    }
  });
});

import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { CANVAS } from '@citizenrun/cards';
import { buildShareModel, PREVIEW_TEMPLATE_VERSION } from '@citizenrun/cards/server';
import { offices } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertTileVersion,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { BRAND, createI18n, newId } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { TILE_VERSION_CACHE_MS } from '../services/tiles/tile-version.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { buildOgInput, loadOgSource } from './og.ts';
import type { OgParams } from './og.ts';

// TEST-share-image and the office share of TEST-og (E-WEB-14, L-og-input).

const ZONE = 'America/Chicago';
/** 09:00:05 in the fixtures' zone, five seconds into a minute, so a run of requests shares one window. */
const START = '2026-11-16T15:00:05Z';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const HOURLY = 'public, max-age=3600, s-maxage=3600';
const SHARE_SIZE = { width: 1080, height: 1350 };
const ETAG = /^"([0-9a-f]{16})"$/;
const RENDER_TIMEOUT_MS = 120_000;

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  testApp.fakes.clock.set(START);
});

/** Every request comes from its own address unless a case names one (TEST-NET-2). */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost % 250)}`;
  nextHost += 1;
  return ip;
}

function send(
  path: string,
  init: {
    method?: 'GET' | 'HEAD';
    ip?: string;
    headers?: Record<string, string>;
    app?: TestApp;
  } = {},
): Promise<Response> {
  const app = init.app ?? testApp;
  const url = new URL(path, app.deps.env.PUBLIC_URL).toString();
  return Promise.resolve(
    app.app.request(url, {
      method: init.method ?? 'GET',
      headers: { 'x-real-ip': init.ip ?? freshIp(), ...init.headers },
    }),
  );
}

function shareUrl(id: string, query: Record<string, string> = {}): string {
  const params = new URLSearchParams({ format: 'share', ...query });
  return `/og/office/${id}.png?${params.toString()}`;
}

async function bodyOf(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

/** The IHDR width and height of a PNG: bytes 16 to 23, big-endian. */
function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function etagOf(response: Response): string {
  const etag = response.headers.get('etag') ?? '';
  const hash = ETAG.exec(etag)?.[1];
  if (hash === undefined) {
    throw new Error(`not an entity tag of the image route: ${etag}`);
  }
  return hash;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a).equals(Buffer.from(b));
}

function renderLines(): number {
  return testApp.logs.filter((line) => line.parsed['event'] === 'og.render').length;
}

type PhotoSpec = { width: number; height: number; license: string };

/**
 * An office of a jurisdiction in `America/Chicago` with a featured officeholder; with a photo, the
 * person's portrait is a JPEG of that size stored under its photo key.
 */
async function officeWithHolder(photo: PhotoSpec | null = null): Promise<{
  officeId: string;
  personId: string;
  photoKey: string | null;
}> {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, { timezone: ZONE });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const photoKey = photo === null ? null : `people/fixture-${newId()}.jpg`;
  const person = await insertPerson(db, {
    photoKey,
    photoWidth: photo?.width ?? null,
    photoHeight: photo?.height ?? null,
    photoLicense: photo?.license ?? null,
  });
  await insertOfficeholder(db, { officeId: office.id, personId: person.id, since: '2023-01-02' });
  if (photo !== null && photoKey !== null) {
    const jpeg = await sharp({
      create: { width: photo.width, height: photo.height, channels: 3, background: '#3a5a8c' },
    })
      .jpeg()
      .toBuffer();
    await putTestObject('media', photoKey, jpeg, 'image/jpeg');
  }
  return { officeId: office.id, personId: person.id, photoKey };
}

function paramsOf(id: string, theme: 'light' | 'dark' = 'light'): OgParams {
  return {
    type: 'office',
    id,
    format: 'share',
    theme,
    locale: 'en',
    now: testApp.deps.clock.now(),
  };
}

async function renderOf(id: string, options: { photoSlotEnabled: boolean }): Promise<Uint8Array> {
  const input = await buildOgInput(testApp.deps, paramsOf(id), options);
  if (!input.found) {
    throw new Error('the fixture office was not found');
  }
  return input.render();
}

describe('the office share image', () => {
  it(
    'an office share is a 1080 by 1350 PNG',
    async () => {
      const { officeId } = await officeWithHolder();
      const response = await send(shareUrl(officeId));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toBe(HOURLY);
      expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(etagOf(response)).toMatch(/^[0-9a-f]{16}$/);
      expect(pngSize(await bodyOf(response))).toEqual(SHARE_SIZE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "the bytes are the share template's",
    async () => {
      const { officeId } = await officeWithHolder();
      const served = await bodyOf(await send(shareUrl(officeId)));
      const params = paramsOf(officeId);
      const input = await buildOgInput(testApp.deps, params);
      expect(input.found).toBe(true);
      if (!input.found) {
        return;
      }
      expect(same(await input.render(), served)).toBe(true);

      const source = await loadOgSource(testApp.deps, params);
      if (source === null) {
        throw new Error('the fixture office has a source');
      }
      // The typed t accepts catalog keys only; the card builders pass each key as a plain string.
      const t = createI18n().getFixedT('en') as unknown as TFunction;
      const model = buildShareModel(
        source.data,
        t,
        { locale: 'en', now: params.now },
        {
          photoDataUri: null,
          link: source.link,
          brand: { displayName: BRAND.displayName, slug: BRAND.slug },
        },
      );
      expect(model.caution).toBe('Check filing details with your election office.');
      // The test origin's office link is longer than 22 characters, so it is not printed (D-516).
      expect(source.link.host.length + source.link.path.length).toBeGreaterThan(22);
      expect(model.link).toBeNull();
      expect(source.data.featuredPerson).not.toBeNull();
      expect(source.data.lastResult).toBeNull();
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the cache key carries version, bundle, locale and theme',
    async () => {
      const { officeId } = await officeWithHolder();
      const light = etagOf(await send(shareUrl(officeId)));
      const dark = etagOf(await send(shareUrl(officeId, { theme: 'dark' })));
      expect(dark).not.toBe(light);
      const prefix = `og/office/${officeId}/`;
      const version = String(PREVIEW_TEMPLATE_VERSION);
      expect(await listTestKeys('media', prefix)).toEqual(
        [
          `${prefix}${version}-share-dark-en-none-${dark}.png`,
          `${prefix}${version}-share-light-en-none-${light}.png`,
        ].sort(),
      );

      const current = await insertTileVersion(testApp.deps.db, {
        status: 'current',
        activatedAt: testApp.deps.clock.now(),
      });
      testApp.fakes.clock.advance(TILE_VERSION_CACHE_MS + 1_000);
      const again = await send(shareUrl(officeId));
      expect(again.status).toBe(200);
      // The bundle is in the key, not in the hash: the entity tag stays.
      expect(etagOf(again)).toBe(light);
      expect(await listTestKeys('media', prefix)).toContain(
        `${prefix}${version}-share-light-en-${current.version}-${light}.png`,
      );
      expect(await listTestKeys('media', prefix)).toHaveLength(3);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the same input renders once',
    async () => {
      const { officeId } = await officeWithHolder();
      const first = await bodyOf(await send(shareUrl(officeId)));
      const second = await bodyOf(await send(shareUrl(officeId)));
      expect(same(first, second)).toBe(true);
      expect(renderLines()).toBe(1);

      const other = await createTestApp({ clock: testApp.fakes.clock });
      const fromBucket = await send(shareUrl(officeId), { app: other });
      expect(fromBucket.status).toBe(200);
      expect(same(await bodyOf(fromBucket), first)).toBe(true);
      // Both apps write to the file's one log capture: still one render in all, so the second
      // app, whose own cache was empty, answered from the bucket.
      expect(renderLines()).toBe(1);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'two concurrent requests render once',
    async () => {
      const { officeId } = await officeWithHolder();
      const [a, b] = await Promise.all([send(shareUrl(officeId)), send(shareUrl(officeId))]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(same(await bodyOf(a), await bodyOf(b))).toBe(true);
      expect(renderLines()).toBe(1);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the stored object is immutable',
    async () => {
      const { officeId } = await officeWithHolder();
      const response = await send(shareUrl(officeId));
      expect(response.status).toBe(200);
      const [key] = await listTestKeys('media', `og/office/${officeId}/`);
      if (key === undefined) {
        throw new Error('nothing was stored');
      }
      const { client, bucket } = testApp.deps.storage.media;
      const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      expect(head.ContentType).toBe('image/png');
      expect(head.CacheControl).toBe(IMMUTABLE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'v equal to the hash is immutable',
    async () => {
      const { officeId } = await officeWithHolder();
      const hash = etagOf(await send(shareUrl(officeId)));
      const pinned = await send(shareUrl(officeId, { v: hash }));
      expect(pinned.status).toBe(200);
      expect(pinned.headers.get('cache-control')).toBe(IMMUTABLE);
      const other = hash === '0123456789abcdef' ? 'fedcba9876543210' : '0123456789abcdef';
      const stale = await send(shareUrl(officeId, { v: other }));
      expect(stale.status).toBe(200);
      expect(stale.headers.get('cache-control')).toBe(HOURLY);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'If-None-Match gives 304',
    async () => {
      const { officeId } = await officeWithHolder();
      const hash = etagOf(await send(shareUrl(officeId)));
      const response = await send(shareUrl(officeId), {
        headers: { 'If-None-Match': `"${hash}"` },
      });
      expect(response.status).toBe(304);
      expect(response.headers.get('etag')).toBe(`"${hash}"`);
      expect(response.headers.get('cache-control')).toBe(HOURLY);
      expect((await bodyOf(response)).byteLength).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a change to pay re-keys the image',
    async () => {
      const { officeId } = await officeWithHolder();
      const before = etagOf(await send(shareUrl(officeId)));
      await testApp.deps.db
        .update(offices)
        .set({ payAnnualCents: 5_290_000 })
        .where(eq(offices.id, officeId));
      const after = etagOf(await send(shareUrl(officeId)));
      expect(after).not.toBe(before);
      const keys = await listTestKeys('media', `og/office/${officeId}/`);
      expect(keys).toHaveLength(2);
      expect(keys.some((key) => key.endsWith(`-${before}.png`))).toBe(true);
      expect(keys.some((key) => key.endsWith(`-${after}.png`))).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the next local day re-keys the image',
    async () => {
      const { officeId } = await officeWithHolder();
      // 23:59 and 00:01 in America/Chicago.
      testApp.fakes.clock.set('2026-11-16T05:59:00Z');
      const lateEvening = etagOf(await send(shareUrl(officeId)));
      testApp.fakes.clock.set('2026-11-16T06:01:00Z');
      const pastMidnight = etagOf(await send(shareUrl(officeId)));
      expect(pastMidnight).not.toBe(lateEvening);
      testApp.fakes.clock.set('2026-11-16T15:30:00Z');
      expect(etagOf(await send(shareUrl(officeId)))).toBe(pastMidnight);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'only public-domain photos, only with the slot on',
    async () => {
      const on = { photoSlotEnabled: true };
      const off = { photoSlotEnabled: false };
      const pd = await officeWithHolder({
        width: 400,
        height: 500,
        license: 'LicenseRef-PD-USGov',
      });
      const ccBy = await officeWithHolder({ width: 400, height: 500, license: 'CC-BY-4.0' });
      const narrow = await officeWithHolder({
        width: 300,
        height: 450,
        license: 'LicenseRef-PD-USGov',
      });

      const sourceOf = (id: string, options: { photoSlotEnabled: boolean }) =>
        loadOgSource(testApp.deps, paramsOf(id), options);
      expect((await sourceOf(pd.officeId, on))?.photo).toEqual({ key: pd.photoKey });
      expect((await sourceOf(pd.officeId, off))?.photo).toBeNull();
      expect((await sourceOf(ccBy.officeId, on))?.photo).toBeNull();
      expect((await sourceOf(narrow.officeId, on))?.photo).toBeNull();

      // The public-domain portrait is drawn in place of the illustration (D-089).
      const withPhoto = await renderOf(pd.officeId, on);
      const illustrated = await renderOf(pd.officeId, off);
      expect(pngSize(withPhoto)).toEqual(SHARE_SIZE);
      expect(same(withPhoto, illustrated)).toBe(false);
      // Every other photo leaves the illustration.
      expect(same(await renderOf(ccBy.officeId, on), await renderOf(ccBy.officeId, off))).toBe(
        true,
      );
      expect(same(await renderOf(narrow.officeId, on), await renderOf(narrow.officeId, off))).toBe(
        true,
      );
    },
    RENDER_TIMEOUT_MS,
  );

  it('the default options follow the slot', async () => {
    const pd = await officeWithHolder({ width: 400, height: 500, license: 'LicenseRef-PD-USGov' });
    const params = paramsOf(pd.officeId);
    const byDefault = await loadOgSource(testApp.deps, params);
    const shipped = await loadOgSource(testApp.deps, params, {
      photoSlotEnabled: CANVAS.photoSlotEnabled,
    });
    expect(byDefault?.photo).toEqual(shipped?.photo);
  });

  it(
    'a missing photo object falls back',
    async () => {
      const pd = await officeWithHolder({
        width: 400,
        height: 500,
        license: 'LicenseRef-PD-USGov',
      });
      if (pd.photoKey === null) {
        throw new Error('the fixture has a photo');
      }
      const { client, bucket } = testApp.deps.storage.media;
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: pd.photoKey }));

      const fallback = await renderOf(pd.officeId, { photoSlotEnabled: true });
      expect(pngSize(fallback)).toEqual(SHARE_SIZE);
      expect(same(fallback, await renderOf(pd.officeId, { photoSlotEnabled: false }))).toBe(true);

      const missing = testApp.logs.filter((line) => line.parsed['event'] === 'og.media_missing');
      expect(missing).toHaveLength(1);
      expect(missing[0]?.parsed).toMatchObject({ level: 'warn', type: 'office', id: pd.officeId });
      expect(missing[0]?.raw).not.toContain(pd.photoKey);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'an empty or corrupt photo object falls back',
    async () => {
      for (const body of [new Uint8Array(0), new Uint8Array([0xff, 0xd8, 0xff])]) {
        const pd = await officeWithHolder({
          width: 400,
          height: 500,
          license: 'LicenseRef-PD-USGov',
        });
        if (pd.photoKey === null) {
          throw new Error('the fixture has a photo');
        }
        const { client, bucket } = testApp.deps.storage.media;
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: pd.photoKey,
            Body: body,
            ContentType: 'image/jpeg',
          }),
        );

        const fallback = await renderOf(pd.officeId, { photoSlotEnabled: true });
        expect(pngSize(fallback)).toEqual(SHARE_SIZE);
        expect(same(fallback, await renderOf(pd.officeId, { photoSlotEnabled: false }))).toBe(true);
        const unreadable = testApp.logs.filter(
          (line) =>
            line.parsed['event'] === 'og.media_unreadable' && line.parsed['id'] === pd.officeId,
        );
        expect(unreadable).toHaveLength(1);
        expect(unreadable[0]?.parsed).toMatchObject({
          level: 'warn',
          type: 'office',
          id: pd.officeId,
        });
        expect(unreadable[0]?.raw).not.toContain(pd.photoKey);
      }
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('what the route refuses', () => {
  it('an unknown office is 404', async () => {
    const response = await send(shareUrl(newId()));
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('Not found');
  });

  it('only the office share is served', async () => {
    const { officeId } = await officeWithHolder();
    for (const path of [
      `/og/office/${officeId}.png`,
      `/og/person/${newId()}.png`,
      '/og/default/site.png',
      '/og/office',
    ]) {
      const response = await send(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('content-type'), path).toMatch(/^text\/plain/);
    }
  });

  it('bad requests are 400', async () => {
    const id = newId();
    for (const path of [
      `/og/nope/${id}.png?format=share`,
      '/og/office/not-a-uuid.png?format=share',
      `/og/office/${id}.png?format=share&theme=blue`,
      `/og/office/${id}.png?format=share&locale=xx`,
      `/og/office/${id}.png?format=share&v=XYZ`,
      `/og/person/${id}.png?format=share`,
    ]) {
      const response = await send(path);
      expect(response.status, path).toBe(400);
      expect(response.headers.get('content-type'), path).toMatch(/^text\/plain/);
      expect(await response.text(), path).toBe('Bad request');
    }
  });

  it(
    'no session is read',
    async () => {
      const { officeId } = await officeWithHolder();
      const plain = await send(shareUrl(officeId));
      const withJunk = await send(shareUrl(officeId), {
        headers: {
          Authorization: 'Bearer not-a-token',
          Cookie: '__Host-os_session=not-a-session; os_session=not-a-session',
        },
      });
      expect(withJunk.status).toBe(200);
      expect(same(await bodyOf(withJunk), await bodyOf(plain))).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'HEAD answers the headers',
    async () => {
      const { officeId } = await officeWithHolder();
      const get = await send(shareUrl(officeId));
      const head = await send(shareUrl(officeId), { method: 'HEAD' });
      expect(head.status).toBe(200);
      for (const name of [
        'content-type',
        'etag',
        'cache-control',
        'cross-origin-resource-policy',
      ]) {
        expect(head.headers.get(name), name).toBe(get.headers.get(name));
      }
      expect((await bodyOf(head)).byteLength).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'requests are limited per address',
    async () => {
      const [rule] = RATE_LIMIT_POLICIES.web_og;
      const perReplica = Math.floor(rule.limit / 2);
      const { officeId } = await officeWithHolder();
      const ip = freshIp();
      for (let index = 0; index < perReplica; index += 1) {
        expect((await send(shareUrl(officeId), { ip })).status, String(index)).toBe(200);
      }
      const refused = await send(shareUrl(officeId), { ip });
      expect(refused.status).toBe(429);
      expect(refused.headers.get('content-type')).toMatch(/^text\/plain/);
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders are limited per address',
    async () => {
      const [rule] = RATE_LIMIT_POLICIES.web_og_render;
      const perReplica = Math.floor(rule.limit / 2);
      const ids: string[] = [];
      for (let index = 0; index <= perReplica; index += 1) {
        ids.push((await officeWithHolder()).officeId);
      }
      const ip = freshIp();
      for (const id of ids.slice(0, perReplica)) {
        expect((await send(shareUrl(id), { ip })).status, id).toBe(200);
      }
      const last = ids.at(-1) ?? '';
      const refused = await send(shareUrl(last), { ip });
      expect(refused.status).toBe(429);
      expect(refused.headers.get('retry-after')).not.toBeNull();
      // A cache hit renders nothing, so it is not refused.
      expect((await send(shareUrl(ids[0] ?? ''), { ip })).status).toBe(200);
      expect(renderLines()).toBe(perReplica);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the request log names the pattern',
    async () => {
      const { officeId, personId } = await officeWithHolder();
      expect((await send(shareUrl(officeId))).status).toBe(200);
      expect((await send(`/og/office/${officeId}.png`)).status).toBe(404);
      const done = testApp.logs.filter((line) => line.parsed['event'] === 'request.done');
      expect(done).toHaveLength(2);
      for (const line of done) {
        expect(line.parsed['route']).toBe('/og/:type/:file');
      }
      const [key] = await listTestKeys('media', `og/office/${officeId}/`);
      for (const line of testApp.logs) {
        expect(line.raw).not.toContain(`/og/office/${officeId}`);
        expect(line.raw).not.toContain(personId);
        expect(line.raw).not.toContain('og/office/');
        expect(line.raw).not.toContain(testApp.deps.env.PUBLIC_URL);
        if (key !== undefined) {
          expect(line.raw).not.toContain(key);
        }
        for (const field of ['path', 'url', 'key', 'slug']) {
          expect(line.parsed).not.toHaveProperty(field);
        }
      }
    },
    RENDER_TIMEOUT_MS,
  );
});

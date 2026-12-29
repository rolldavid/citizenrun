import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  CANVAS,
  canvasColorsFrom,
  runAgainstAltText,
  runAgainstAltTextSentences,
} from '@citizenrun/cards';
import type { RunAgainstData } from '@citizenrun/cards';
import {
  buildPreviewElement,
  buildShareModel,
  PREVIEW_TEMPLATE_VERSION,
} from '@citizenrun/cards/server';
import type { PreviewInput } from '@citizenrun/cards/server';
import { candidacies, offices, people, posts, users } from '@citizenrun/db';
import {
  getTestObject,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFinanceFilerLink,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertOfficeShare,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertRecordBody,
  insertRecordHold,
  insertRepost,
  insertSuppression,
  insertTileVersion,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { takeDown } from '@citizenrun/db/undo';
import { BRAND, color, createI18n, issue, newId } from '@citizenrun/shared';
import type { PersonDetail, TFunction } from '@citizenrun/shared';
import { slideDesign } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { turnRecordSwitches } from '../services/records/testing/record-fixture.ts';
import { TILE_VERSION_CACHE_MS } from '../services/tiles/tile-version.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { defaultPreviewDataHash, ogDataHash } from './og-hash.ts';
import {
  buildOgInput,
  cutCaption,
  loadOgSource,
  officeImageMeta,
  ogPreviewInput,
  personPreviewStatus,
  previewImageMeta,
  renderOg,
  ogCacheKey,
} from './og.ts';
import type { OgParams, OgSource } from './og.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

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
  resetRecordContextCache();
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

function shareUrl(
  id: string,
  query: Record<string, string> = {},
  encoding: 'png' | 'webp' = 'png',
): string {
  const params = new URLSearchParams({ format: 'share', ...query });
  return `/og/office/${id}.${encoding}?${params.toString()}`;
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

/** The run-against data of an office source. */
function officeData(source: OgSource): RunAgainstData {
  if (source.input.type !== 'office') {
    throw new Error('not an office source');
  }
  return source.input.data;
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

/** A House seat whose holder's campaign raised money, in the bucket's zone, with the money shown. */
async function officeWithMoney(): Promise<{
  officeId: string;
  personId: string;
  personKey: string;
}> {
  const { db, clock } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'state', timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'federal' });
  const office = await insertOffice(db, {
    officeTypeId: 'us-house',
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
  });
  const person = await insertPerson(db, { name: 'Fixture Holder' });
  await insertOfficeholder(db, { officeId: office.id, personId: person.id, termEnd: '2028-12-31' });
  await insertMoneyScope(db);
  await insertMoneyPersonCycle(db, {
    person,
    cycle: 2026,
    officeId: office.id,
    coverage: 'covered',
    campaignReportFiled: true,
    totalReceiptsCents: 91_000_000,
  });
  await turnRecordSwitches(db, clock, { funding: true });
  return { officeId: office.id, personId: person.id, personKey: person.sourceKey };
}

/** The line about the money raised, as the office's share image has it now; null without one. */
async function winLineOf(officeId: string): Promise<string | null> {
  const source = await loadOgSource(testApp.deps, paramsOf(officeId));
  if (source === null) {
    throw new Error('the fixture office has a source');
  }
  return (
    buildShareModel(
      officeData(source),
      createI18n().getFixedT('en') as unknown as TFunction,
      { locale: 'en', now: new Date(START) },
      {
        photoDataUri: null,
        link: source.link,
        brand: { displayName: BRAND.displayName, slug: BRAND.slug },
      },
    ).canvas.winLine ?? null
  );
}

describe('an image that states money', () => {
  it(
    'loses the line and gets another key when the one campaign link of the person is held',
    async () => {
      const { db } = testApp.deps;
      const { officeId, personId, personKey } = await officeWithMoney();
      const link = await insertFinanceFilerLink(db, {
        person: { id: personId, sourceKey: personKey },
        cycle: 2026,
        filerKind: 'fec_committee',
        fecCommitteeId: 'C99088002',
        committeeName: 'Fixture for House',
        fecCommitteeType: 'H',
        fecDesignation: 'P',
        linkKind: 'campaign',
        campaignGroup: 'house',
      });
      expect(await winLineOf(officeId)).toBe('Fixture Holder raised $910,000');
      const shown = await send(shareUrl(officeId));
      expect(shown.headers.get('cache-control')).toBe('no-store');
      const before = renderLines();

      // Funding stays on: only this link is looked into.
      await insertRecordHold(db, {
        targetType: 'finance_link',
        targetKey: link.sourceKey,
        personId,
      });
      expect(await winLineOf(officeId)).toBeNull();
      const held = await send(shareUrl(officeId));
      expect(held.status).toBe(200);
      expect(etagOf(held)).not.toBe(etagOf(shown));
      // Drawn anew: the picture kept from before the hold is not the one that is sent.
      expect(renderLines()).toBe(before + 1);
      // The old address, with the old key in it, gives today's image.
      expect(etagOf(await send(shareUrl(officeId, { v: etagOf(shown) })))).toBe(etagOf(held));
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'is drawn once, kept in the process alone, and drawn anew when the money is held',
    async () => {
      const { officeId, personId } = await officeWithMoney();
      const source = await loadOgSource(testApp.deps, paramsOf(officeId));
      if (source === null) {
        throw new Error('the fixture office has a source');
      }
      const model = buildShareModel(
        officeData(source),
        createI18n().getFixedT('en') as unknown as TFunction,
        { locale: 'en', now: new Date(START) },
        {
          photoDataUri: null,
          link: source.link,
          brand: { displayName: BRAND.displayName, slug: BRAND.slug },
        },
      );
      expect(model.canvas.winLine).toBe('Fixture Holder raised $910,000');

      // An image under this very key in the bucket, as an earlier version may have left, is not read.
      const input = await buildOgInput(testApp.deps, paramsOf(officeId));
      if (!input.found) {
        throw new Error('the fixture office was found above');
      }
      const params = paramsOf(officeId);
      const old = Buffer.from('an old image');
      const oldKey = ogCacheKey({ ...params, ...input, encoding: 'png' });
      await putTestObject('media', oldKey, old, 'image/png');
      expect(same(await bodyOf(await send(shareUrl(officeId))), old)).toBe(false);

      for (const path of [
        shareUrl(officeId),
        shareUrl(officeId, { v: etagOf(await send(shareUrl(officeId))) }, 'webp'),
        `/og/office/${officeId}.png`,
        `/og/person/${personId}.png`,
      ]) {
        const first = await send(path);
        const before = renderLines();
        for (const response of [first, await send(path)]) {
          expect(response.status, path).toBe(200);
          expect(response.headers.get('cache-control'), path).toBe('no-store');
        }
        // The second look at the same picture costs nothing.
        expect(renderLines(), path).toBe(before);
      }
      expect(await listTestKeys('media', 'og/')).toEqual([oldKey]);

      const shown = await send(shareUrl(officeId));
      const before = renderLines();

      await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { funding: false });
      resetRecordContextCache();
      const held = await send(shareUrl(officeId));
      // Another key, and drawn for it: the picture kept in the process is not the one that is sent.
      expect(etagOf(held)).not.toBe(etagOf(shown));
      expect(renderLines()).toBe(before + 1);
      expect(held.headers.get('cache-control')).toBe(HOURLY);
      expect(await listTestKeys('media', 'og/')).toHaveLength(2);
    },
    RENDER_TIMEOUT_MS,
  );
});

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
    "the hero's WebP holds the share PNG's pixels, and the opaque PNG has no alpha",
    async () => {
      const { officeId } = await officeWithHolder();
      const png = await bodyOf(await send(shareUrl(officeId)));
      const response = await send(shareUrl(officeId, {}, 'webp'));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
      expect(response.headers.get('cache-control')).toBe(HOURLY);
      const webp = await bodyOf(response);
      expect(await sharp(png).metadata()).toMatchObject({
        format: 'png',
        ...SHARE_SIZE,
        channels: 3,
      });
      expect(await sharp(webp).metadata()).toMatchObject({ format: 'webp', ...SHARE_SIZE });
      // Both are lossless: the same pixels, the WebP in fewer bytes.
      const pixels = (bytes: Uint8Array): Promise<Buffer> =>
        sharp(bytes).removeAlpha().raw().toBuffer();
      expect((await pixels(webp)).equals(await pixels(png))).toBe(true);
      expect(webp.byteLength).toBeLessThan(png.byteLength);
      // Each encoding is stored under its own key with its own type.
      const keys = await listTestKeys('media', `og/office/${officeId}/`);
      const webpKey = keys.find((key) => key.endsWith('.webp'));
      expect(keys.filter((key) => key.endsWith('.png'))).toHaveLength(1);
      if (webpKey === undefined) {
        throw new Error('the WebP was not stored');
      }
      const { client, bucket } = testApp.deps.storage.media;
      const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: webpKey }));
      expect(head.ContentType).toBe('image/webp');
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
        officeData(source),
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
      expect(officeData(source).featuredPerson).not.toBeNull();
      expect(officeData(source).lastResult).toBeNull();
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
    'a share image is asked for again, with its current hash too',
    async () => {
      const { officeId } = await officeWithHolder();
      const hash = etagOf(await send(shareUrl(officeId)));
      const pinned = await send(shareUrl(officeId, { v: hash }));
      expect(pinned.status).toBe(200);
      expect(pinned.headers.get('cache-control')).toBe(HOURLY);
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

describe("an office whose body's records are live", () => {
  it('its preview names nobody and draws no photo; another office keeps its holder', async () => {
    const db = testApp.deps.db;
    await insertRecordBody(db, { congress: 'us-house', stage: 'listed', listedOn: '2026-01-05' });
    const person = await insertPerson(db, {
      photoKey: `people/fixture-${newId()}.jpg`,
      photoWidth: 400,
      photoHeight: 500,
      photoLicense: 'LicenseRef-PD-USGov',
    });
    // One seat of a larger body: the summary features nobody, so the holder would stand in.
    const live = await insertOffice(db, { officeTypeId: 'us-house', seats: 1, bodySize: 7 });
    const other = await insertOffice(db, { seats: 1, bodySize: 7 });
    for (const office of [live, other]) {
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: person.id,
        since: '2025-01-03',
      });
    }
    const shown = async (id: string) => {
      const source = await loadOgSource(testApp.deps, paramsOf(id), { photoSlotEnabled: true });
      if (source === null) {
        throw new Error('the fixture office was not found');
      }
      return [officeData(source).featuredPerson?.id ?? null, source.photo !== null];
    };
    expect(await shown(live.id)).toEqual([person.id, true]);
    await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
    expect(await shown(live.id)).toEqual([null, false]);
    expect(await shown(other.id)).toEqual([person.id, true]);
  });
});

describe('what the route refuses', () => {
  it('an unknown office is 404', async () => {
    const response = await send(shareUrl(newId()));
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('Not found');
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
      expect((await send(`/og/person/${newId()}.png`)).status).toBe(404);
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

// TEST-og: the link previews of an office, a candidate, a user, a post and the default page.

const PREVIEW_SIZE = { width: 1200, height: 630 };
const TEN_MINUTES = 'public, max-age=600, s-maxage=600';
const PHOTO_ON = { photoSlotEnabled: true };
const VERSION = String(PREVIEW_TEMPLATE_VERSION);
// Owner values of a deployed environment, all fixtures (never real).
const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

type CandidacyStatus = (typeof candidacies.$inferInsert)['status'];
type PersonInput = Extract<PreviewInput, { type: 'person' }>;
type PostInput = Extract<PreviewInput, { type: 'post' }>;

/** The production app over the same database and clock: the middleware sends no blanket noindex. */
function productionApp(): Promise<TestApp> {
  return createTestApp({
    env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
    clock: testApp.fakes.clock,
  });
}

function previewParams(type: OgParams['type'], id: string): OgParams {
  return {
    type,
    id,
    format: 'preview',
    theme: 'light',
    locale: 'en',
    now: testApp.deps.clock.now(),
  };
}

async function sourceOf(
  type: OgParams['type'],
  id: string,
  options?: { photoSlotEnabled: boolean },
): Promise<OgSource> {
  const source = await loadOgSource(testApp.deps, previewParams(type, id), options);
  if (source === null) {
    throw new Error(`the fixture ${type} has no source`);
  }
  return source;
}

function personInput(source: OgSource): PersonInput {
  if (source.input.type !== 'person') {
    throw new Error('not a person source');
  }
  return source.input;
}

function postInput(source: OgSource): PostInput {
  if (source.input.type !== 'post') {
    throw new Error('not a post source');
  }
  return source.input;
}

async function expectPreviewPng(response: Response, label: string): Promise<void> {
  expect(response.status, label).toBe(200);
  expect(response.headers.get('content-type'), label).toBe('image/png');
  expect(pngSize(await bodyOf(response)), label).toEqual(PREVIEW_SIZE);
}

async function officeTitleOf(officeId: string): Promise<string> {
  const [row] = await testApp.deps.db
    .select({ title: offices.title })
    .from(offices)
    .where(eq(offices.id, officeId));
  if (row === undefined) {
    throw new Error('no such office');
  }
  return row.title;
}

/**
 * A person whose newest candidacy has the status, for an office in `America/Chicago` held by
 * another person (with the given photo); with `ownPhoto` the candidate has a portrait of their own.
 */
async function candidateFor(
  status: CandidacyStatus,
  options: { holderPhoto?: PhotoSpec | null; ownPhoto?: PhotoSpec | null } = {},
): Promise<{
  personId: string;
  officeId: string;
  holderPhotoKey: string | null;
  ownPhotoKey: string | null;
}> {
  const db = testApp.deps.db;
  const holder = await officeWithHolder(options.holderPhoto ?? null);
  const election = await insertElection(db, {
    officeId: holder.officeId,
    electionDate: '2027-11-02',
  });
  const own = options.ownPhoto ?? null;
  const ownPhotoKey = own === null ? null : `people/fixture-${newId()}.jpg`;
  const person = await insertPerson(db, {
    photoKey: ownPhotoKey,
    photoWidth: own?.width ?? null,
    photoHeight: own?.height ?? null,
    photoLicense: own?.license ?? null,
  });
  await insertCandidacy(db, { personId: person.id, electionId: election.id, status });
  return {
    personId: person.id,
    officeId: holder.officeId,
    holderPhotoKey: holder.photoKey,
    ownPhotoKey,
  };
}

/** A person with a lost candidacy and no seat: the preview names no office. */
async function personWithNothing(): Promise<string> {
  const db = testApp.deps.db;
  const person = await insertPerson(db);
  await insertCandidacy(db, { personId: person.id, status: 'lost' });
  return person.id;
}

/** In Unicode mode a pair is one code point, so this matches only a lone surrogate. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

const SEED_CAPTION = `${'Fixture words '.repeat(14).trim()} and the end of it`;

function personDetailFixture(parts: {
  candidacies: { status: CandidacyStatus; title: string }[];
  seats: { current: boolean; title: string }[];
}): PersonDetail {
  const officeRef = (title: string) => ({
    id: newId(),
    slug: title.toLowerCase().replaceAll(' ', '-'),
    title,
    state: 'ZZ',
    jurisdictionName: 'Fixture County',
    retiredAt: null,
  });
  return {
    candidacies: parts.candidacies.map(({ status, title }) => ({
      status,
      electionDate: '2027-11-02',
      office: officeRef(title),
    })),
    seats: parts.seats.map(({ current, title }) => ({
      current,
      termEndedOn: null,
      office: officeRef(title),
    })),
  } as unknown as PersonDetail; // personPreviewStatus reads only these keys of the detail
}

describe('link previews', () => {
  it(
    'an office preview is a 1200 by 630 PNG',
    async () => {
      const { officeId } = await officeWithHolder();
      const response = await send(`/og/office/${officeId}.png`);
      expect(response.headers.get('cache-control')).toBe(HOURLY);
      expect(etagOf(response)).toMatch(/^[0-9a-f]{16}$/);
      await expectPreviewPng(response, 'office');

      const production = await productionApp();
      const deployed = await send(`/og/office/${officeId}.png`, { app: production });
      expect(deployed.status).toBe(200);
      expect(deployed.headers.get('x-robots-tag')).toBeNull();
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the office share is unchanged',
    async () => {
      const { officeId } = await officeWithHolder();
      const response = await send(shareUrl(officeId));
      expect(response.status).toBe(200);
      expect(pngSize(await bodyOf(response))).toEqual(SHARE_SIZE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a person preview for each status',
    async () => {
      const committee = await candidateFor('committee_registered');
      const filed = await candidateFor('filed');
      const won = await candidateFor('won');
      const holds = await officeWithHolder();
      const none = await personWithNothing();
      const cases = [
        { id: committee.personId, officeId: committee.officeId, status: 'committee' },
        { id: filed.personId, officeId: filed.officeId, status: 'filed' },
        { id: won.personId, officeId: won.officeId, status: 'won' },
        { id: holds.personId, officeId: holds.officeId, status: 'holds' },
        { id: none, officeId: null, status: 'none' },
      ] as const;
      for (const entry of cases) {
        await expectPreviewPng(await send(`/og/person/${entry.id}.png`), entry.status);
        const source = await sourceOf('person', entry.id);
        const input = personInput(source);
        expect(input.status, entry.status).toBe(entry.status);
        if (entry.officeId === null) {
          expect(input.officeTitle).toBeNull();
          expect(input.officeCard).toBeNull();
          expect(source.asOf).toBeNull();
        } else {
          expect(input.officeTitle, entry.status).toBe(await officeTitleOf(entry.officeId));
          expect(input.officeCard?.office.id, entry.status).toBe(entry.officeId);
          expect(source.asOf, entry.status).toBe('2026-11-16');
        }
        expect(source.noindex).toBe(false);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it('personPreviewStatus maps every candidacy status', () => {
    const NOW = new Date(START);
    for (const status of ['qualified', 'on_ballot', 'advanced'] as const) {
      expect(
        personPreviewStatus(
          personDetailFixture({ candidacies: [{ status, title: 'Fixture Clerk' }], seats: [] }),
          NOW,
        ),
      ).toMatchObject({ status: 'filed', office: { title: 'Fixture Clerk' } });
    }
    for (const status of ['withdrawn', 'disqualified', 'lost'] as const) {
      expect(
        personPreviewStatus(
          personDetailFixture({
            candidacies: [{ status, title: 'Fixture Clerk' }],
            seats: [
              { current: false, title: 'Fixture Old Seat' },
              { current: true, title: 'Fixture Treasurer' },
            ],
          }),
          NOW,
        ),
      ).toMatchObject({ status: 'holds', office: { title: 'Fixture Treasurer' } });
      expect(
        personPreviewStatus(
          personDetailFixture({
            candidacies: [{ status, title: 'Fixture Clerk' }],
            seats: [{ current: false, title: 'Fixture Old Seat' }],
          }),
          NOW,
        ),
      ).toEqual({ status: 'none', office: null });
    }
    expect(personPreviewStatus(personDetailFixture({ candidacies: [], seats: [] }), NOW)).toEqual({
      status: 'none',
      office: null,
    });
    expect(
      personPreviewStatus(
        personDetailFixture({
          candidacies: [
            { status: 'filed', title: 'Fixture Mayor' },
            { status: 'won', title: 'Fixture Clerk' },
          ],
          seats: [{ current: true, title: 'Fixture Clerk' }],
        }),
        NOW,
      ),
    ).toMatchObject({ status: 'filed', office: { title: 'Fixture Mayor' } });
    // A race whose election was held gives way to the seat, and stands where there is none.
    const over = new Date('2027-11-05T12:00:00.000Z');
    const candidacies = [{ status: 'filed' as const, title: 'Fixture Mayor' }];
    const seats = [{ current: true, title: 'Fixture Clerk' }];
    expect(personPreviewStatus(personDetailFixture({ candidacies, seats }), over)).toMatchObject({
      status: 'holds',
      office: { title: 'Fixture Clerk' },
    });
    expect(
      personPreviewStatus(personDetailFixture({ candidacies, seats: [] }), over),
    ).toMatchObject({ status: 'filed', office: { title: 'Fixture Mayor' } });
  });

  it(
    "a candidate preview never uses the candidate's own photo",
    async () => {
      const candidate = await candidateFor('filed', {
        ownPhoto: { width: 400, height: 500, license: 'CC0-1.0' },
      });
      if (candidate.ownPhotoKey === null) {
        throw new Error('the fixture has a photo');
      }
      const source = await sourceOf('person', candidate.personId, PHOTO_ON);
      expect(source.photo).toBeNull();
      expect(JSON.stringify(source)).not.toContain(candidate.ownPhotoKey);
      const input = await buildOgInput(
        testApp.deps,
        previewParams('person', candidate.personId),
        PHOTO_ON,
      );
      expect(input.found).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it('the officeholder photo follows the licence rule', async () => {
    const bySa = await candidateFor('filed', {
      holderPhoto: { width: 400, height: 500, license: 'CC-BY-SA-4.0' },
    });
    expect((await sourceOf('person', bySa.personId, PHOTO_ON)).photo).toBeNull();
    const federal = await candidateFor('filed', {
      holderPhoto: { width: 400, height: 500, license: 'LicenseRef-PD-USGov' },
    });
    expect((await sourceOf('person', federal.personId, PHOTO_ON)).photo).toEqual({
      key: federal.holderPhotoKey,
    });
    for (const id of [bySa.personId, federal.personId]) {
      const input = await buildOgInput(testApp.deps, previewParams('person', id), PHOTO_ON);
      expect(input.found).toBe(true);
    }
  });

  it("a candidate preview's hash ignores the signing window", async () => {
    const candidate = await candidateFor('filed', {
      holderPhoto: { width: 400, height: 500, license: 'LicenseRef-PD-USGov' },
    });
    // 00:30 and 12:30 in America/Chicago: one local day, two signing windows.
    testApp.fakes.clock.set('2026-11-16T06:30:00Z');
    const morning = await send(`/og/person/${candidate.personId}.png`, { method: 'HEAD' });
    testApp.fakes.clock.set('2026-11-16T18:30:00Z');
    const evening = await send(`/og/person/${candidate.personId}.png`, { method: 'HEAD' });
    expect(etagOf(evening)).toBe(etagOf(morning));
  });

  it('a merged, roster-only or unknown person is 404', async () => {
    const db = testApp.deps.db;
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    for (const id of [merged.id, rosterOnly.id, newId()]) {
      const response = await send(`/og/person/${id}.png`);
      expect(response.status, id).toBe(404);
      expect(response.headers.get('cache-control'), id).toBe('no-store');
      expect(await response.text(), id).toBe('Not found');
    }
  });

  it(
    'a user preview',
    async () => {
      const user = await insertUser(testApp.deps.db, {
        handle: 'test_wren',
        name: 'Wren Fixture',
        avatarKey: `avatars/${newId()}/320.jpg`,
      });
      const production = await productionApp();
      const response = await send(`/og/user/${user.id}.png`, { app: production });
      expect(response.headers.get('cache-control')).toBe(TEN_MINUTES);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      await expectPreviewPng(response, 'user');
      const source = await sourceOf('user', user.id);
      expect(source.photo).toBeNull();
      expect(source.imageKey).toBeNull();
      expect(source.noindex).toBe(true);
      expect(JSON.stringify(source)).not.toContain('avatars/');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a user whose name the canvas cannot draw',
    async () => {
      const user = await insertUser(testApp.deps.db, { name: '李 Fixture' });
      await expectPreviewPng(await send(`/og/user/${user.id}.png`), 'user');
      const source = await sourceOf('user', user.id);
      const rendered = await renderOg(testApp.deps, source, {
        ...previewParams('user', user.id),
      });
      expect(rendered.alt).toBe(`李 Fixture on ${BRAND.displayName}.`);
    },
    RENDER_TIMEOUT_MS,
  );

  it('users without a public page are 404', async () => {
    const db = testApp.deps.db;
    const now = testApp.deps.clock.now();
    const suspended = await insertUser(db, { status: 'suspended', suspendedAt: now });
    const deleting = await insertUser(db, { status: 'deleting' });
    const onboarding = await insertUser(db, { handle: null, onboardingStep: 'handle' });
    for (const id of [suspended.id, deleting.id, onboarding.id, newId()]) {
      const response = await send(`/og/user/${id}.png`);
      expect(response.status, id).toBe(404);
      expect(response.headers.get('cache-control'), id).toBe('no-store');
    }
  });

  it(
    'a post preview',
    async () => {
      const db = testApp.deps.db;
      const caption = 'word '.repeat(40).trim();
      expect(Array.from(caption)).toHaveLength(199);
      const post = await insertPost(db, { caption: `${caption}!` });
      const first = await insertPostMedia(db, { postId: post.id, position: 0, withObject: true });
      await insertPostMedia(db, { postId: post.id, position: 1, withObject: true });
      const production = await productionApp();
      const response = await send(`/og/post/${post.id}.png`, { app: production });
      expect(response.headers.get('cache-control')).toBe(TEN_MINUTES);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      await expectPreviewPng(response, 'post');

      const source = await sourceOf('post', post.id);
      expect(source.imageKey).toBe(first.objectKey);
      expect(source.noindex).toBe(true);
      expect(postInput(source).caption).toBe(cutCaption(`${caption}!`, 140));
      const [author] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, post.authorId));
      const rendered = await renderOg(testApp.deps, source, previewParams('post', post.id));
      expect(rendered.alt).toBe(`A post by ${author?.name ?? ''} on ${BRAND.displayName}.`);
      expect(rendered.width).toBe(1200);
      expect(rendered.height).toBe(630);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a post that starts with a slide previews the slide',
    async () => {
      const db = testApp.deps.db;
      const post = await insertPost(db, { caption: null });
      const slide = await insertPostMedia(db, {
        postId: post.id,
        withObject: true,
        slide: slideDesign('Vote on Tuesday'),
      });
      await expectPreviewPng(await send(`/og/post/${post.id}.png`), 'post');
      expect((await sourceOf('post', post.id)).imageKey).toBe(slide.objectKey);
    },
    RENDER_TIMEOUT_MS,
  );

  it('a video post preview uses the poster', async () => {
    const post = await insertPost(testApp.deps.db);
    const video = await insertPostMedia(testApp.deps.db, { postId: post.id, kind: 'video' });
    expect(video.posterKey).not.toBeNull();
    expect((await sourceOf('post', post.id)).imageKey).toBe(video.posterKey);
  });

  it(
    'a post with no media and no caption',
    async () => {
      const post = await insertPost(testApp.deps.db, { caption: null });
      await expectPreviewPng(await send(`/og/post/${post.id}.png`), 'post');
      const source = await sourceOf('post', post.id);
      expect(source.imageKey).toBeNull();
      expect(postInput(source).caption).toBeNull();
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "a removed post's preview is 404 although a cached PNG exists",
    async () => {
      const post = await insertPost(testApp.deps.db);
      const first = await send(`/og/post/${post.id}.png`);
      expect(first.status).toBe(200);
      const [key] = await listTestKeys('media', `og/post/${post.id}/`);
      if (key === undefined) {
        throw new Error('nothing was stored');
      }
      expect(await getTestObject('media', key)).not.toBeNull();
      await testApp.deps.db
        .update(posts)
        .set({ status: 'removed', removedAt: testApp.deps.clock.now() })
        .where(eq(posts.id, post.id));
      const after = await send(`/og/post/${post.id}.png`);
      expect(after.status).toBe(404);
      expect(after.headers.get('cache-control')).toBe('no-store');
      expect(await getTestObject('media', key)).not.toBeNull();
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a person taken down leaves every picture at once, although the old ones are stored',
    async () => {
      const db = testApp.deps.db;
      const { personId, officeId } = await candidateFor('filed', {
        holderPhoto: { width: 400, height: 500, license: 'LicenseRef-PD-USGov' },
      });
      const own = `/og/person/${personId}.png`;
      const officeBefore = etagOf(await send(shareUrl(officeId)));
      expect((await send(own)).status).toBe(200);
      // The candidate and the office's holder.
      const both = await db.select({ key: people.sourceKey }).from(people);
      const keys = both.map(({ key }) => key);
      expect(keys).toHaveLength(2);
      const now = testApp.deps.clock.now();
      await db.transaction(async (tx) => {
        for (const targetKey of keys) {
          await insertSuppression(tx, { targetTable: 'people', targetKey, field: '*' });
        }
        await takeDown(tx, { table: 'people', keys, now });
      });
      const gone = await send(own);
      expect(gone.status).toBe(404);
      expect(gone.headers.get('cache-control')).toBe('no-store');
      // The old address of the office's picture, with its hash, answers the new picture.
      const office = await send(shareUrl(officeId, { v: officeBefore }), {
        headers: { 'If-None-Match': `"${officeBefore}"` },
      });
      expect(office.status).toBe(200);
      expect(etagOf(office)).not.toBe(officeBefore);
      expect(office.headers.get('cache-control')).toBe(HOURLY);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "an office's picture is another one once its holder's photo is taken down",
    async () => {
      const db = testApp.deps.db;
      const { officeId, personId } = await officeWithHolder({
        width: 400,
        height: 500,
        license: 'LicenseRef-PD-USGov',
      });
      const params = paramsOf(officeId);
      const hashOf = async (): Promise<string> => {
        const input = await buildOgInput(testApp.deps, params, PHOTO_ON);
        if (!input.found) {
          throw new Error('the office has a picture');
        }
        return input.dataHash;
      };
      const before = await hashOf();
      await db.update(people).set({ photoKey: null }).where(eq(people.id, personId));
      expect(await hashOf()).not.toBe(before);
    },
    RENDER_TIMEOUT_MS,
  );

  it('posts that are not public are 404', async () => {
    const db = testApp.deps.db;
    const now = testApp.deps.clock.now();
    const ids: string[] = [];
    for (const status of ['processing', 'held', 'failed'] as const) {
      ids.push((await insertPost(db, { status })).id);
    }
    ids.push((await insertRepost(db)).id);
    ids.push((await insertOfficeShare(db, { status: 'held' })).id);
    const suspended = await insertUser(db, { status: 'suspended', suspendedAt: now });
    ids.push((await insertPost(db, { authorId: suspended.id })).id);
    for (const id of ids) {
      const response = await send(`/og/post/${id}.png`);
      expect(response.status, id).toBe(404);
      expect(response.headers.get('cache-control'), id).toBe('no-store');
    }
  });

  it(
    "an office share's picture is the office's own frame",
    async () => {
      const share = await insertOfficeShare(testApp.deps.db);
      const response = await send(`/og/post/${share.id}.png`);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-robots-tag')).toContain('noindex');
    },
    RENDER_TIMEOUT_MS,
  );

  it('the caption is cut at a word boundary', () => {
    const exact = 'a'.repeat(140);
    expect(cutCaption(exact, 140)).toBe(exact);

    const words = SEED_CAPTION.repeat(2).slice(0, 200);
    expect(words).toHaveLength(200);
    const cut = cutCaption(words, 140);
    const points = Array.from(cut);
    expect(points.length).toBeLessThanOrEqual(140);
    expect(cut.endsWith('\u2026')).toBe(true);
    const kept = cut.slice(0, -1);
    expect(words.startsWith(kept)).toBe(true);
    // The cut falls before a space, so the last word is whole.
    expect(words.charAt(kept.length)).toBe(' ');

    const oneWord = 'x'.repeat(200);
    expect(cutCaption(oneWord, 140)).toBe(`${'x'.repeat(139)}\u2026`);

    const emoji = `${'y'.repeat(138)}\u{1F600}${'z'.repeat(20)}`;
    const withEmoji = cutCaption(emoji, 140);
    expect(Array.from(withEmoji)).toHaveLength(140);
    expect(withEmoji).toBe(`${'y'.repeat(138)}\u{1F600}\u2026`);
    for (const result of [cut, cutCaption(oneWord, 140), withEmoji]) {
      expect(result).not.toMatch(LONE_SURROGATE);
    }
  });

  it(
    'the default preview',
    async () => {
      const response = await send('/og/default/site.png');
      const hash = defaultPreviewDataHash(testApp.deps.env.PUBLIC_URL, 'en');
      expect(response.headers.get('etag')).toBe(`"${hash}"`);
      expect(response.headers.get('cache-control')).toBe(HOURLY);
      await expectPreviewPng(response, 'default');
      expect(await listTestKeys('media', 'og/default/site/')).toEqual([
        `og/default/site/${VERSION}-preview-light-en-none-${hash}.png`,
      ]);

      const production = await productionApp();
      const deployed = await send('/og/default/site.png', { app: production });
      expect(deployed.status).toBe(200);
      expect(deployed.headers.get('x-robots-tag')).toBeNull();
    },
    RENDER_TIMEOUT_MS,
  );

  it('other default paths are refused', async () => {
    expect((await send('/og/default/other.png')).status).toBe(404);
    expect((await send('/og/default/site.png?format=share')).status).toBe(400);
    expect((await send('/og/default/site.png?theme=dark')).status).toBe(400);
  });

  it('bad preview requests are 400', async () => {
    const id = newId();
    for (const path of [
      `/og/nope/${id}.png`,
      '/og/person/not-a-uuid.png',
      `/og/person/${id}.png?format=share`,
      `/og/user/${id}.png?theme=dark`,
      `/og/user/${id}.png?locale=xx`,
      `/og/user/${id}.png?v=XYZ`,
    ]) {
      const response = await send(path);
      expect(response.status, path).toBe(400);
      expect(response.headers.get('content-type'), path).toMatch(/^text\/plain/);
    }
  });

  it(
    'cache keys follow the layout',
    async () => {
      const { personId } = await candidateFor('filed');
      const user = await insertUser(testApp.deps.db);
      const post = await insertPost(testApp.deps.db);
      for (const [type, id] of [
        ['person', personId],
        ['user', user.id],
        ['post', post.id],
      ] as const) {
        const hash = etagOf(await send(`/og/${type}/${id}.png`));
        expect(await listTestKeys('media', `og/${type}/${id}/`), type).toEqual([
          `og/${type}/${id}/${VERSION}-preview-light-en-none-${hash}.png`,
        ]);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'the same preview twice renders once',
    async () => {
      const { personId } = await candidateFor('filed');
      const first = await bodyOf(await send(`/og/person/${personId}.png`));
      const second = await bodyOf(await send(`/og/person/${personId}.png`));
      expect(same(first, second)).toBe(true);
      expect(renderLines()).toBe(1);
      expect(await listTestKeys('media', `og/person/${personId}/`)).toHaveLength(1);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'what is drawn changes the hash',
    async () => {
      const db = testApp.deps.db;
      const { personId } = await candidateFor('filed');
      const user = await insertUser(db);
      const post = await insertPost(db);
      const before = {
        person: etagOf(await send(`/og/person/${personId}.png`)),
        user: etagOf(await send(`/og/user/${user.id}.png`)),
        post: etagOf(await send(`/og/post/${post.id}.png`)),
      };
      await db.update(candidacies).set({ status: 'won' }).where(eq(candidacies.personId, personId));
      await db.update(users).set({ name: 'Renamed Fixture' }).where(eq(users.id, user.id));
      await db.update(posts).set({ caption: 'A changed caption' }).where(eq(posts.id, post.id));
      const after = {
        person: etagOf(await send(`/og/person/${personId}.png`)),
        user: etagOf(await send(`/og/user/${user.id}.png`)),
        post: etagOf(await send(`/og/post/${post.id}.png`)),
      };
      for (const [type, id] of [
        ['person', personId],
        ['user', user.id],
        ['post', post.id],
      ] as const) {
        expect(after[type], type).not.toBe(before[type]);
        expect(await listTestKeys('media', `og/${type}/${id}/`), type).toHaveLength(2);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'a template raise changes the key, not dataHash',
    async () => {
      const { officeId } = await officeWithHolder();
      for (const [type, id] of [
        ['office', officeId],
        ['default', 'site'],
      ] as const) {
        const source = await sourceOf(type, id);
        const path = type === 'default' ? '/og/default/site.png' : `/og/office/${id}.png`;
        const response = await send(path);
        expect(response.status, type).toBe(200);
        const hash = ogDataHash({
          type,
          format: 'preview',
          theme: 'light',
          locale: 'en',
          asOf: source.asOf,
          data: source.data,
        });
        expect(response.headers.get('etag'), type).toBe(`"${hash}"`);
        expect(await listTestKeys('media', `og/${type}/${id}/`), type).toEqual([
          `og/${type}/${id}/${VERSION}-preview-light-en-none-${hash}.png`,
        ]);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it("the next local day changes a candidate preview's hash", async () => {
    const { personId } = await candidateFor('filed');
    const none = await personWithNothing();
    // 23:30 in America/Chicago, then 00:30 on the next local day.
    testApp.fakes.clock.set('2026-11-17T05:30:00Z');
    const lateFiled = etagOf(await send(`/og/person/${personId}.png`, { method: 'HEAD' }));
    const lateNone = etagOf(await send(`/og/person/${none}.png`, { method: 'HEAD' }));
    testApp.fakes.clock.advance(3_600_000);
    expect(etagOf(await send(`/og/person/${personId}.png`, { method: 'HEAD' }))).not.toBe(
      lateFiled,
    );
    expect(etagOf(await send(`/og/person/${none}.png`, { method: 'HEAD' }))).toBe(lateNone);
  });

  it(
    'only the picture of the site may be kept, and only at its current hash',
    async () => {
      const { personId } = await candidateFor('filed');
      const user = await insertUser(testApp.deps.db);
      const post = await insertPost(testApp.deps.db);
      for (const [path, short] of [
        [`/og/person/${personId}.png`, HOURLY],
        [`/og/user/${user.id}.png`, TEN_MINUTES],
        [`/og/post/${post.id}.png`, TEN_MINUTES],
        ['/og/default/site.png', HOURLY],
      ] as const) {
        const hash = etagOf(await send(path, { method: 'HEAD' }));
        const pinned = await send(`${path}?v=${hash}`, { method: 'HEAD' });
        expect(pinned.headers.get('cache-control'), path).toBe(
          path.startsWith('/og/default/') ? IMMUTABLE : short,
        );
        const stale = await send(`${path}?v=0000000000000000`, { method: 'HEAD' });
        expect(stale.headers.get('cache-control'), path).toBe(short);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it('If-None-Match gives 304 for a user preview', async () => {
    const user = await insertUser(testApp.deps.db);
    const production = await productionApp();
    const path = `/og/user/${user.id}.png`;
    const hash = etagOf(await send(path, { app: production, method: 'HEAD' }));
    const response = await send(path, {
      app: production,
      headers: { 'If-None-Match': `"${hash}"` },
    });
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe(`"${hash}"`);
    expect(response.headers.get('cache-control')).toBe(TEN_MINUTES);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect((await bodyOf(response)).byteLength).toBe(0);
  });

  it(
    'previews read no session',
    async () => {
      const user = await insertUser(testApp.deps.db);
      const response = await send(`/og/user/${user.id}.png`, {
        headers: { Authorization: 'Bearer x' },
      });
      expect(response.status).toBe(200);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'HEAD answers like GET',
    async () => {
      const post = await insertPost(testApp.deps.db);
      const get = await send(`/og/post/${post.id}.png`);
      const head = await send(`/og/post/${post.id}.png`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      for (const name of ['content-type', 'etag', 'cache-control', 'x-robots-tag']) {
        expect(head.headers.get(name), name).toBe(get.headers.get(name));
      }
      expect((await bodyOf(head)).byteLength).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'preview alt text',
    async () => {
      const db = testApp.deps.db;
      const t = createI18n().getFixedT('en') as unknown as TFunction; // the card builders take any key
      const { officeId } = await officeWithHolder();
      const filed = await candidateFor('filed');
      const user = await insertUser(db, { name: 'Alt Fixture' });
      const post = await insertPost(db, { authorId: user.id });
      const now = testApp.deps.clock.now();

      const office = await sourceOf('office', officeId);
      const officeAlt = (await renderOg(testApp.deps, office, previewParams('office', officeId)))
        .alt;
      expect(officeAlt).toBe(runAgainstAltText(officeData(office), t, { locale: 'en', now }));

      const person = await sourceOf('person', filed.personId);
      const [detail] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, user.id));
      expect(
        (await renderOg(testApp.deps, person, previewParams('person', filed.personId))).alt,
      ).toBe(`${personInput(person).name}. Filed for ${await officeTitleOf(filed.officeId)}`);
      expect(
        (
          await renderOg(
            testApp.deps,
            await sourceOf('user', user.id),
            previewParams('user', user.id),
          )
        ).alt,
      ).toBe(`${detail?.name ?? ''} on ${BRAND.displayName}.`);
      expect(
        (
          await renderOg(
            testApp.deps,
            await sourceOf('post', post.id),
            previewParams('post', post.id),
          )
        ).alt,
      ).toBe(`A post by Alt Fixture on ${BRAND.displayName}.`);
      expect(
        (
          await renderOg(
            testApp.deps,
            await sourceOf('default', 'site'),
            previewParams('default', 'site'),
          )
        ).alt,
      ).toBe('See the offices you could run for.');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "the document page's image hash is the default image's ETag",
    async () => {
      const page = await send('/privacy');
      expect(page.status).toBe(200);
      const html = await page.text();
      const url = /<meta property="og:image" content="([^"]+)">/.exec(html)?.[1];
      if (url === undefined) {
        throw new Error('the page has no og:image');
      }
      const v = new URL(url).searchParams.get('v');
      expect(v).toMatch(/^[0-9a-f]{16}$/);
      const image = await send('/og/default/site.png', { method: 'HEAD' });
      expect(image.headers.get('etag')).toBe(`"${v ?? ''}"`);
      const pinned = await send(`/og/default/site.png?v=${v ?? ''}`, { method: 'HEAD' });
      expect(pinned.headers.get('cache-control')).toBe(IMMUTABLE);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('the image meta of the public pages', () => {
  // The alt text buildPreviewElement returns for a source's light preview, drawn nowhere.
  function expectedAlt(source: OgSource): string {
    // The typed t accepts catalog keys only; the card builders pass each key as a plain string.
    const t = createI18n().getFixedT('en') as unknown as TFunction;
    const colors = {
      light: canvasColorsFrom('light', color.light, issue, color.light),
      dark: canvasColorsFrom('dark', color.dark, issue, color.light),
    };
    return buildPreviewElement(
      ogPreviewInput(source, { format: 'preview', theme: 'light' }, null),
      colors,
      t,
      { locale: 'en', now: testApp.deps.clock.now() },
      { displayName: BRAND.displayName, slug: BRAND.slug },
    ).alt;
  }

  // The entity tag the route answers for a hash: a 304 names it without a render.
  async function servedTag(path: string, hash: string): Promise<string> {
    const response = await send(path, { headers: { 'If-None-Match': `"${hash}"` } });
    expect(response.status, path).toBe(304);
    return etagOf(response);
  }

  it('page image meta matches the served images', async () => {
    const db = testApp.deps.db;
    const now = testApp.deps.clock.now();
    const { officeId } = await officeWithHolder();
    const office = await officeImageMeta(testApp.deps, { id: officeId, now });
    if (office === null) {
      throw new Error('the fixture office has image meta');
    }
    expect(await servedTag(`/og/office/${officeId}.png`, office.previewHash)).toBe(
      office.previewHash,
    );
    expect(
      await servedTag(`/og/office/${officeId}.png?format=share&theme=light`, office.shareLightHash),
    ).toBe(office.shareLightHash);
    expect(
      await servedTag(`/og/office/${officeId}.png?theme=dark&format=share`, office.shareDarkHash),
    ).toBe(office.shareDarkHash);
    expect(new Set([office.previewHash, office.shareLightHash, office.shareDarkHash]).size).toBe(3);
    const officeSource = await loadOgSource(testApp.deps, previewParams('office', officeId));
    if (officeSource === null) {
      throw new Error('the fixture office has a source');
    }
    expect(office.alt).toBe(expectedAlt(officeSource));
    const t = createI18n().getFixedT('en') as unknown as TFunction;
    expect(office.altSentences).toEqual(
      runAgainstAltTextSentences(officeData(officeSource), t, { locale: 'en', now }),
    );

    const { personId } = await candidateFor('filed');
    const author = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const cases = [
      { type: 'person', id: personId, path: `/og/person/${personId}.png` },
      { type: 'user', id: author.id, path: `/og/user/${author.id}.png` },
      { type: 'post', id: post.id, path: `/og/post/${post.id}.png` },
      { type: 'default', id: null, path: '/og/default/site.png' },
    ] as const;
    for (const each of cases) {
      const image = await previewImageMeta(testApp.deps, { type: each.type, id: each.id, now });
      if (image === null) {
        throw new Error(`the fixture ${each.type} has image meta`);
      }
      expect(await servedTag(each.path, image.hash), each.type).toBe(image.hash);
      const source = await loadOgSource(testApp.deps, previewParams(each.type, each.id ?? 'site'));
      if (source === null) {
        throw new Error(`the fixture ${each.type} has a source`);
      }
      expect(image.alt, each.type).toBe(expectedAlt(source));
    }

    const removed = await insertPost(db, { status: 'removed' });
    const suspended = await insertUser(db, { status: 'suspended', suspendedAt: now });
    expect(await previewImageMeta(testApp.deps, { type: 'post', id: removed.id, now })).toBeNull();
    expect(
      await previewImageMeta(testApp.deps, { type: 'user', id: suspended.id, now }),
    ).toBeNull();
    expect(await officeImageMeta(testApp.deps, { id: newId(), now })).toBeNull();
  });
});

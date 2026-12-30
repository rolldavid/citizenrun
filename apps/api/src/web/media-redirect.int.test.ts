import { createHash } from 'node:crypto';
import { people, posts, users } from '@citizenrun/db';
import {
  fetchPresignedGet,
  insertConversation,
  insertDataExport,
  insertForm,
  insertMessage,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertUpload,
  insertUser,
  putTestObject,
  resetStorage,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { MEDIA_URL_WINDOW_MS, mediaUrl } from '@citizenrun/shared/storage';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../testing/request.ts';
import { resolvePublicMediaKey } from './media-redirect.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-media-redirect and TEST-media-route (E-WEB-19, L-media-key-resolver, INV-54, INV-42).

const REDIRECT_CACHE = 'private, max-age=300';
const HOUR_MS = 3_600_000;
// Owner values of a deployed environment, all fixtures (never real).
const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

let testApp: TestApp;
let nextHost = 1;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
});

/** Every request comes from its own address unless a case names one (TEST-NET-2). */
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost % 250)}`;
  nextHost += 1;
  return ip;
}

function get(key: string, options: TestRequestOptions = {}, app: TestApp = testApp) {
  return app.request.get(`/m/${key}`, { ip: freshIp(), ...options });
}

function head(key: string, app: TestApp = testApp): Promise<Response> {
  const url = new URL(`/m/${key}`, app.deps.env.PUBLIC_URL).toString();
  return Promise.resolve(
    app.app.request(url, { method: 'HEAD', headers: { 'x-real-ip': freshIp() } }),
  );
}

function bytesOf(key: string): Uint8Array {
  return new TextEncoder().encode(`fixture media at ${key}`);
}

async function putObject(key: string, contentType = 'image/jpeg'): Promise<string> {
  await putTestObject('media', key, bytesOf(key), contentType);
  return key;
}

function hex64(label: string): string {
  return createHash('sha256').update(`fixture-${label}-${newId()}`).digest('hex');
}

async function expectRefused(response: TestResponse | Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(await response.text()).toBe('Not found');
  expect(response.headers.get('content-type') ?? '').toMatch(/^text\/plain/);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBeNull();
}

/** A 302 to the presigned GET of `key`, whose bytes are the ones the test put. */
async function expectRedirect(
  response: TestResponse | Response,
  key: string,
  app: TestApp = testApp,
): Promise<string> {
  expect(response.status).toBe(302);
  expect(response.headers.get('cache-control')).toBe(REDIRECT_CACHE);
  const location = response.headers.get('location') ?? '';
  const { client, bucket } = app.deps.storage.media;
  expect(location).toBe(await mediaUrl(client, bucket, key, app.deps.clock.now()));
  const fetched = await fetchPresignedGet(location);
  expect(fetched.status).toBe(200);
  expect(fetched.body).toEqual(bytesOf(key));
  return location;
}

function expectNoindex(response: TestResponse | Response): void {
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
}

/** A live image post by an active author, its two objects in the store. */
async function livePostImage(app: TestApp = testApp) {
  const post = await insertPost(app.deps.db);
  const media = await insertPostMedia(app.deps.db, { postId: post.id });
  await putObject(media.objectKey);
  if (media.thumbKey !== null) {
    await putObject(media.thumbKey);
  }
  return { post, media };
}

/** An active user whose current avatar is `avatars/<user>/<upload>/320.jpg`, both renditions stored. */
async function userWithAvatar(app: TestApp = testApp) {
  const id = newId();
  const current = `avatars/${id}/${newId()}`;
  const user = await insertUser(app.deps.db, { id, avatarKey: `${current}/320.jpg` });
  await putObject(`${current}/320.jpg`);
  await putObject(`${current}/1080.jpg`);
  return { user, small: `${current}/320.jpg`, large: `${current}/1080.jpg` };
}

async function civicPhoto(app: TestApp = testApp): Promise<string> {
  const key = `civic/photos/${hex64('photo')}.jpg`;
  await insertPerson(app.deps.db, { photoKey: key, photoWidth: 400, photoHeight: 500 });
  return putObject(key);
}

async function personPhoto(app: TestApp = testApp): Promise<string> {
  const person = await insertPerson(app.deps.db);
  const key = `people/${person.id}/${newId()}/320.jpg`;
  await app.deps.db.update(people).set({ photoKey: key }).where(eq(people.id, person.id));
  return putObject(key);
}

async function blankForm(app: TestApp = testApp): Promise<string> {
  const form = await insertForm(app.deps.db);
  return putObject(form.objectKey, 'application/pdf');
}

describe('GET /m/:key allowed keys', () => {
  it("redirects a live post's image", async () => {
    const { media } = await livePostImage();
    const response = await get(media.objectKey);
    await expectRedirect(response, media.objectKey);
    expectNoindex(response);
  });

  it("redirects a live post's thumbnail", async () => {
    const { media } = await livePostImage();
    expect(media.thumbKey).toMatch(/\/320\.jpg$/);
    const thumb = media.thumbKey ?? '';
    const response = await get(thumb);
    await expectRedirect(response, thumb);
    expectNoindex(response);
  });

  it("redirects a live post's video and poster", async () => {
    const post = await insertPost(testApp.deps.db);
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id, kind: 'video' });
    expect(media.objectKey).toMatch(/\/720\.mp4$/);
    expect(media.posterKey).toMatch(/\/poster\.jpg$/);
    const poster = media.posterKey ?? '';
    await putObject(media.objectKey, 'video/mp4');
    await putObject(poster);
    for (const key of [media.objectKey, poster]) {
      const response = await get(key);
      await expectRedirect(response, key);
      expectNoindex(response);
    }
  });

  it('redirects a current avatar', async () => {
    const { small, large } = await userWithAvatar();
    for (const key of [small, large]) {
      const response = await get(key);
      await expectRedirect(response, key);
      expectNoindex(response);
    }
  });

  it('redirects a civic photo', async () => {
    const key = await civicPhoto();
    await expectRedirect(await get(key), key);
  });

  it('redirects an owner-uploaded person photo', async () => {
    const key = await personPhoto();
    await expectRedirect(await get(key), key);
  });

  it('redirects a blank form', async () => {
    const key = await blankForm();
    expect(key).toMatch(/^civic\/forms\/[0-9a-f]{64}\.pdf$/);
    await expectRedirect(await get(key), key);
  });
});

describe('GET /m/:key refused keys', () => {
  it('a message photo key is 404', async () => {
    const conversation = await insertConversation(testApp.deps.db);
    const message = await insertMessage(testApp.deps.db, {
      conversationId: conversation.id,
      senderId: conversation.userA,
      photo: true,
      withObjects: true,
    });
    const key = message.mediaKey ?? '';
    expect(key).toBe(`messages/${conversation.id}/${message.id}/1080.jpg`);
    await expectRefused(await get(key));
  });

  it("a removed post's key is 404", async () => {
    const { post, media } = await livePostImage();
    await expectRedirect(await get(media.objectKey), media.objectKey);
    await testApp.deps.db
      .update(posts)
      .set({ status: 'removed', removedAt: testApp.deps.clock.now() })
      .where(eq(posts.id, post.id));
    await expectRefused(await get(media.objectKey));
  });

  it('media of a post that is not live is 404', async () => {
    const { post, media } = await livePostImage();
    for (const status of ['processing', 'held', 'failed'] as const) {
      await testApp.deps.db.update(posts).set({ status }).where(eq(posts.id, post.id));
      await expectRefused(await get(media.objectKey));
      await expectRefused(await get(media.thumbKey ?? ''));
    }
  });

  it("a suspended author's media is 404", async () => {
    const author = await insertUser(testApp.deps.db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id });
    await putObject(media.objectKey);
    await expectRefused(await get(media.objectKey));
  });

  it("a deleting author's media is 404", async () => {
    const author = await insertUser(testApp.deps.db, { status: 'deleting' });
    const post = await insertPost(testApp.deps.db, { authorId: author.id });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id });
    await putObject(media.objectKey);
    await expectRefused(await get(media.objectKey));
  });

  it("a key that is not the row's column is 404", async () => {
    const { post, media } = await livePostImage();
    const prefix = `posts/${post.id}/${media.id}`;
    for (const key of [`${prefix}/720.mp4`, `${prefix}/poster.jpg`]) {
      await putObject(key);
      await expectRefused(await get(key));
    }
  });

  it('a media id under another post is 404', async () => {
    const { media } = await livePostImage();
    const other = await insertPost(testApp.deps.db);
    const key = `posts/${other.id}/${media.id}/1080.jpg`;
    await putObject(key);
    await expectRefused(await get(key));
  });

  it('a pending avatar is 404', async () => {
    const id = newId();
    const current = `avatars/${id}/${newId()}`;
    const pending = `avatars/${id}/${newId()}`;
    await insertUser(testApp.deps.db, {
      id,
      avatarKey: `${current}/320.jpg`,
      avatarPendingKey: `${pending}/320.jpg`,
    });
    for (const key of [`${pending}/320.jpg`, `${pending}/1080.jpg`]) {
      await putObject(key);
      await expectRefused(await get(key));
    }
    await putObject(`${current}/320.jpg`);
    await expectRedirect(await get(`${current}/320.jpg`), `${current}/320.jpg`);
  });

  it('a replaced avatar is 404', async () => {
    const { user, small, large } = await userWithAvatar();
    await expectRedirect(await get(small), small);
    const next = `avatars/${user.id}/${newId()}/320.jpg`;
    await testApp.deps.db.update(users).set({ avatarKey: next }).where(eq(users.id, user.id));
    await expectRefused(await get(small));
    await expectRefused(await get(large));
  });

  it("a suspended user's avatar is 404", async () => {
    const { user, small, large } = await userWithAvatar();
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: testApp.deps.clock.now() })
      .where(eq(users.id, user.id));
    await expectRefused(await get(small));
    await expectRefused(await get(large));
  });

  it('a pending person photo is 404', async () => {
    const person = await insertPerson(testApp.deps.db);
    const pending = `people/${person.id}/${newId()}/320.jpg`;
    await testApp.deps.db
      .update(people)
      .set({ photoPendingKey: pending })
      .where(eq(people.id, person.id));
    await putObject(pending);
    await expectRefused(await get(pending));
  });

  it('an exports/ key is 404', async () => {
    const exported = await insertDataExport(testApp.deps.db, { status: 'ready' });
    const key = exported.objectKey ?? '';
    expect(key).toMatch(/^exports\//);
    await putObject(key, 'application/json');
    await expectRefused(await get(key));
  });

  it('an incoming upload is 404', async () => {
    const upload = await insertUpload(testApp.deps.db);
    expect(upload.key).toMatch(/^incoming\//);
    await putObject(upload.key);
    await expectRefused(await get(upload.key));
  });

  it('other prefixes are 404', async () => {
    const p = newId();
    const m = newId();
    const keys = [
      `og/office/${newId()}/2-preview-light-en-none-${'a'.repeat(16)}.png`,
      'tiles/x',
      'sitemaps/sitemap.xml',
      'models/feed/1/model.json',
      `holds/${newId()}/posts/${p}/${m}/1080.jpg`,
      `trash/posts/${p}/${m}/1080.jpg`,
    ];
    for (const key of keys) {
      await putObject(key);
      await expectRefused(await get(key));
    }
  });

  it('an unknown civic photo or form is 404', async () => {
    for (const key of [`civic/photos/${hex64('x')}.jpg`, `civic/forms/${hex64('y')}.pdf`]) {
      await putObject(key);
      await expectRefused(await get(key));
    }
  });

  it('malformed keys are 404', async () => {
    const { post, media } = await livePostImage();
    const { small } = await userWithAvatar();
    const upper = `posts/${post.id.toUpperCase()}/${media.id.toUpperCase()}/1080.jpg`;
    const long = `civic/photos/${'a'.repeat(301 - 'civic/photos/'.length - '.jpg'.length)}.jpg`;
    expect(long).toHaveLength(301);
    const paths = [
      '',
      'posts/../exports/x.json',
      `posts%2F${post.id}%2F${media.id}%2F1080.jpg`,
      upper,
      `posts/${post.id}//${media.id}/1080.jpg`,
      long,
      `/${small}`,
    ];
    for (const path of paths) {
      await expectRefused(await get(path));
    }
    // The request URL is normalised before it reaches the handler; the resolver refuses the raw
    // forms too.
    for (const key of ['posts/../exports/x.json', `/${small}`, upper, long, '']) {
      expect(await resolvePublicMediaKey(testApp.deps.db, key)).toBeNull();
    }
  });
});

describe('GET /m/:key behaviour', () => {
  it('the presigned URL is stable within a 12-hour window', async () => {
    const { media } = await livePostImage();
    const clock = testApp.fakes.clock;
    const start = Math.floor(clock.now().getTime() / MEDIA_URL_WINDOW_MS) * MEDIA_URL_WINDOW_MS;
    clock.set(new Date(start + HOUR_MS));
    const first = (await get(media.objectKey)).headers.get('location');
    clock.advance(3 * HOUR_MS);
    const second = (await get(media.objectKey)).headers.get('location');
    clock.advance(MEDIA_URL_WINDOW_MS);
    const third = (await get(media.objectKey)).headers.get('location');
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(third).not.toBeNull();
    expect(third).not.toBe(first);
  });

  it('the route reads no session', async () => {
    const { media } = await livePostImage();
    await expectRedirect(
      await get(media.objectKey, { auth: { kind: 'bearer', token: 'x' } }),
      media.objectKey,
    );
    await expectRedirect(
      await get(media.objectKey, { auth: { kind: 'cookie', token: 'unknown-session-token' } }),
      media.objectKey,
    );
  });

  it('user media is noindex in production; civic media is not', async () => {
    const production = await createTestApp({
      env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
    });
    const { media } = await livePostImage(production);
    const { small } = await userWithAvatar(production);
    for (const key of [media.objectKey, small]) {
      const response = await get(key, {}, production);
      await expectRedirect(response, key, production);
      expectNoindex(response);
    }
    for (const key of [
      await civicPhoto(production),
      await personPhoto(production),
      await blankForm(production),
    ]) {
      const response = await get(key, {}, production);
      await expectRedirect(response, key, production);
      expect(response.headers.get('x-robots-tag')).toBeNull();
    }
  });

  it('every response is noindex outside production', async () => {
    const civic = await civicPhoto();
    const allowed = await get(civic);
    await expectRedirect(allowed, civic);
    expectNoindex(allowed);
    const refused = await get('exports/x.json');
    await expectRefused(refused);
    expectNoindex(refused);
  });

  it('cross-origin resource policy', async () => {
    const key = await blankForm();
    const response = await get(key);
    await expectRedirect(response, key);
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });

  it('HEAD answers like GET', async () => {
    const { media } = await livePostImage();
    for (const key of [media.objectKey, 'exports/x.json']) {
      const got = await get(key);
      const headed = await head(key);
      expect(headed.status).toBe(got.status);
      for (const name of ['location', 'cache-control', 'content-type', 'x-robots-tag']) {
        expect(headed.headers.get(name), name).toBe(got.headers.get(name));
      }
      expect(await headed.text()).toBe('');
    }
  });

  it('/m is answered before the catch-all', async () => {
    const response = await get('incoming/x.jpg', { headers: { Accept: 'text/html' } });
    expect(response.headers.get('content-type') ?? '').not.toMatch(/^text\/html/);
    await expectRefused(response);
  });

  it('the policy limits requests per address', async () => {
    const ip = '203.0.113.7';
    // web_media allows 600 a minute, held at half per replica in the memory store (D-240).
    for (let n = 1; n <= 300; n += 1) {
      const response = await get('tiles/x', { ip });
      expect(response.status, String(n)).toBe(404);
    }
    const refused = await get('tiles/x', { ip });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('content-type') ?? '').toMatch(/^text\/plain/);
    expect(await refused.text()).toBe('Too many requests');
    expect(refused.headers.get('retry-after')).not.toBeNull();
    expect((await get('tiles/x', { ip: '203.0.113.8' })).status).toBe(404);
  });

  it('the key never reaches a log line', async () => {
    const { user, small } = await userWithAvatar();
    const { post, media } = await livePostImage();
    await testApp.deps.db.update(posts).set({ status: 'held' }).where(eq(posts.id, post.id));
    await expectRedirect(await get(small), small);
    await expectRefused(await get(media.objectKey));
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      for (const secret of [
        media.id,
        post.id,
        user.id,
        small,
        media.objectKey,
        'X-Amz-Signature',
      ]) {
        expect(line.raw).not.toContain(secret);
      }
    }
    const routes = testApp.logs
      .filter((line) => line.parsed['event'] === 'request.done')
      .map((line) => line.parsed['route']);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect(route).toBe('/m/*');
    }
  });

  it('resolvePublicMediaKey returns the key or null', async () => {
    const { media } = await livePostImage();
    const { small } = await userWithAvatar();
    const allowed = [
      media.objectKey,
      small,
      await civicPhoto(),
      await personPhoto(),
      await blankForm(),
    ];
    for (const key of allowed) {
      expect(await resolvePublicMediaKey(testApp.deps.db, key)).toBe(key);
    }
    const upload = await insertUpload(testApp.deps.db);
    const refused = [
      upload.key,
      `posts/${media.postId}/${media.id}/720.mp4`,
      `civic/forms/${hex64('none')}.pdf`,
    ];
    for (const key of refused) {
      expect(await resolvePublicMediaKey(testApp.deps.db, key)).toBeNull();
    }
  });
});

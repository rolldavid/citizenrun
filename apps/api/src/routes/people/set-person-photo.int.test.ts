import { people, uploads } from '@citizenrun/db';
import { insertPerson, insertRateCounter, insertUpload } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  JOB_PAYLOADS,
  PersonDetailSchema,
} from '@citizenrun/shared';
import type { ErrorCode, PersonDetail } from '@citizenrun/shared';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { candidateIn, memberOf, switchToolsOff } from '../../services/people/testing/candidates.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-07: TEST-api-PPL and CTL-05's attach cases for PUT /v1/people/:id/photo.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// people_write: 30 a minute per user.
const PEOPLE_WRITES_PER_MINUTE = 30;
const PUBLIC_PHOTO = civicPhotoKey('a'.repeat(64));

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function put(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.put(`/v1/people/${personId}/photo`, options);
}

async function detailOf(response: TestResponse): Promise<{ detail: PersonDetail; text: string }> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return { detail: PersonDetailSchema.parse(JSON.parse(text)), text };
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function personRow(id: string) {
  const [row] = await testApp.deps.db.select().from(people).where(eq(people.id, id));
  return row;
}

async function uploadRow(id: string) {
  const [row] = await testApp.deps.db.select().from(uploads).where(eq(uploads.id, id));
  return row;
}

async function mediaJobs() {
  return queuedJobs(testApp.deps.db, 'media.process.image');
}

/** A claimed candidate with a public photo, its owner and an unconsumed person_photo upload of the owner. */
async function ownedWithUpload(
  state = 'ZZ',
  options: { kind?: 'bearer' | 'cookie'; owner?: Parameters<typeof memberOf>[1] } = {},
) {
  const owner = await memberOf(testApp, { kind: options.kind ?? 'bearer', ...options.owner });
  const person = await candidateIn(testApp, state, {
    claimedBy: owner.user.id,
    photoKey: PUBLIC_PHOTO,
    photoWidth: 320,
    photoHeight: 400,
  });
  const upload = await insertUpload(testApp.deps.db, {
    userId: owner.user.id,
    purpose: 'person_photo',
  });
  return { owner, person, upload };
}

describe('PUT /v1/people/:id/photo', () => {
  it('ok', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    const response = await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { detail } = await detailOf(response);
    expect(detail.viewer.photoPending).toBe(true);
  });

  it('rejects invalid input', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    for (const body of [
      {},
      { uploadKey: 7 },
      { uploadKey: 'people/x/320.jpg' },
      { uploadKey: `incoming/${owner.user.id}/${upload.id}.gif` },
    ]) {
      const envelope = await expectEnvelope(
        await put(person.id, { auth: owner.auth, body }),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields)).toEqual(['uploadKey']);
    }
    const path = await expectEnvelope(
      await put('not-a-uuid', { auth: owner.auth, body: { uploadKey: upload.key } }),
      'invalid_request',
    );
    expect(Object.keys(path.error.fields)).toContain('id');
    expect((await uploadRow(upload.id))?.consumedAt).toBeNull();
  });

  it('envelope on every error', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    const body = { uploadKey: upload.key };
    await expectEnvelope(await put(person.id, { body }), 'unauthenticated');
    await expectEnvelope(await put(UNKNOWN_ID, { auth: owner.auth, body }), 'not_found');
    const other = await memberOf(testApp);
    await expectEnvelope(await put(person.id, { auth: other.auth, body }), 'forbidden');
  });

  it('requires a session', async () => {
    const { person, upload } = await ownedWithUpload();
    await expectEnvelope(
      await put(person.id, { body: { uploadKey: upload.key } }),
      'unauthenticated',
    );
  });

  it('needs finished onboarding', async () => {
    const { owner, person, upload } = await ownedWithUpload('ZZ', {
      owner: { overrides: { onboardingStep: 'location', onboardedAt: null } },
    });
    await expectEnvelope(
      await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } }),
      'onboarding_incomplete',
    );
    expect((await uploadRow(upload.id))?.consumedAt).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const { owner, person, upload } = await ownedWithUpload('ZZ', { kind: 'cookie' });
    const body = { uploadKey: upload.key };
    await expectEnvelope(
      await put(person.id, { auth: owner.auth, origin: null, body }),
      'origin_rejected',
    );
    expect((await uploadRow(upload.id))?.consumedAt).toBeNull();
    expect((await put(person.id, { auth: owner.auth, body })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const { owner, person, upload } = await ownedWithUpload('ZZ', {
      owner: {
        overrides: {
          status: 'suspended',
          suspendedAt: testApp.deps.clock.now(),
          suspendedReason: 'other',
        },
      },
    });
    await expectEnvelope(
      await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } }),
      'account_suspended',
    );
    expect((await uploadRow(upload.id))?.consumedAt).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    const { owner, upload } = await ownedWithUpload();
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const body = { uploadKey: upload.key };
    const unknown = await expectEnvelope(
      await put(UNKNOWN_ID, { auth: owner.auth, body }),
      'not_found',
    );
    const hidden = await expectEnvelope(
      await put(rosterOnly.id, { auth: owner.auth, body }),
      'not_found',
    );
    expect(unknown).toEqual(hidden);
  });

  it('rate-limited', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${owner.user.id}:pwrite:1m`,
      windowStart,
      count: PEOPLE_WRITES_PER_MINUTE,
    });
    const response = await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('repeat is safe', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    const body = { uploadKey: upload.key };
    expect((await put(person.id, { auth: owner.auth, body })).status).toBe(200);
    // The upload is consumed once; a repeat answers 422 and changes nothing.
    await expectEnvelope(await put(person.id, { auth: owner.auth, body }), 'upload_invalid');
    expect(await mediaJobs()).toHaveLength(1);
  });

  it('a non-owner gets 403', async () => {
    const { person } = await ownedWithUpload();
    const other = await memberOf(testApp);
    const theirs = await insertUpload(testApp.deps.db, {
      userId: other.user.id,
      purpose: 'person_photo',
    });
    await expectEnvelope(
      await put(person.id, { auth: other.auth, body: { uploadKey: theirs.key } }),
      'forbidden',
    );
    expect((await uploadRow(theirs.id))?.consumedAt).toBeNull();
    expect((await personRow(person.id))?.photoPendingKey).toBeNull();
  });

  it("another user's upload key gets 422 upload_invalid", async () => {
    const { owner, person } = await ownedWithUpload();
    const other = await memberOf(testApp);
    const theirs = await insertUpload(testApp.deps.db, {
      userId: other.user.id,
      purpose: 'person_photo',
    });
    await expectEnvelope(
      await put(person.id, { auth: owner.auth, body: { uploadKey: theirs.key } }),
      'upload_invalid',
    );
    expect((await uploadRow(theirs.id))?.consumedAt).toBeNull();
    expect((await personRow(person.id))?.photoPendingKey).toBeNull();
  });

  it('a consumed key gets 422', async () => {
    const { owner, person } = await ownedWithUpload();
    const consumed = await insertUpload(testApp.deps.db, {
      userId: owner.user.id,
      purpose: 'person_photo',
      consumedAt: testApp.deps.clock.now(),
    });
    const gone = await insertUpload(testApp.deps.db, {
      userId: owner.user.id,
      purpose: 'person_photo',
      objectDeletedAt: testApp.deps.clock.now(),
    });
    for (const upload of [consumed, gone]) {
      await expectEnvelope(
        await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } }),
        'upload_invalid',
      );
    }
    expect(await mediaJobs()).toEqual([]);
  });

  it("an avatar upload's key gets 422", async () => {
    const { owner, person } = await ownedWithUpload();
    const avatar = await insertUpload(testApp.deps.db, {
      userId: owner.user.id,
      purpose: 'avatar',
    });
    await expectEnvelope(
      await put(person.id, { auth: owner.auth, body: { uploadKey: avatar.key } }),
      'upload_invalid',
    );
    expect((await uploadRow(avatar.id))?.consumedAt).toBeNull();
  });

  it('success consumes the upload, sets photo_pending_key to people/<person>/<upload>/320.jpg and enqueues one media job', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    expect(
      (await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } })).status,
    ).toBe(200);
    expect((await uploadRow(upload.id))?.consumedAt?.toISOString()).toBe(
      testApp.deps.clock.now().toISOString(),
    );
    const row = await personRow(person.id);
    expect(row?.photoPendingKey).toBe(`people/${person.id}/${upload.id}/320.jpg`);
    expect(row?.photoKey).toBe(PUBLIC_PHOTO);
    const jobs = await mediaJobs();
    expect(jobs).toHaveLength(1);
    expect(JOB_PAYLOADS['media.process.image'].parse(jobs[0]?.data)).toEqual({
      target: 'person_photo',
      personId: person.id,
      uploadId: upload.id,
    });
    // A second upload before the first is processed replaces the pending key.
    const next = await insertUpload(testApp.deps.db, {
      userId: owner.user.id,
      purpose: 'person_photo',
    });
    expect((await put(person.id, { auth: owner.auth, body: { uploadKey: next.key } })).status).toBe(
      200,
    );
    expect((await personRow(person.id))?.photoPendingKey).toBe(
      `people/${person.id}/${next.id}/320.jpg`,
    );
    expect(await mediaJobs()).toHaveLength(2);
  });

  it('the public photo is unchanged in the response and no incoming/ key appears', async () => {
    const { owner, person, upload } = await ownedWithUpload();
    const { detail, text } = await detailOf(
      await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } }),
    );
    expect(detail.photo?.key).toBe(PUBLIC_PHOTO);
    expect(detail.viewer.photoPending).toBe(true);
    expect(text).not.toContain('incoming/');
    expect(text).not.toContain(`people/${person.id}/${upload.id}`);
    // Others still see the current photo and no pending flag.
    const other = await memberOf(testApp);
    const theirs = await testApp.request.get(`/v1/people/${person.id}`, { auth: other.auth });
    const seen = await detailOf(theirs);
    expect(seen.detail.photo?.key).toBe(PUBLIC_PHOTO);
    expect(seen.detail.viewer.photoPending).toBe(false);
    expect(seen.text).not.toContain(upload.id);
  });

  it('a state switched off gets 403 candidate_tools_off', async () => {
    const { owner, person, upload } = await ownedWithUpload('NC');
    const restore = await switchToolsOff(testApp, 'NC');
    try {
      await expectEnvelope(
        await put(person.id, { auth: owner.auth, body: { uploadKey: upload.key } }),
        'candidate_tools_off',
      );
    } finally {
      await restore();
    }
    expect((await uploadRow(upload.id))?.consumedAt).toBeNull();
    expect(await mediaJobs()).toEqual([]);
  });
});

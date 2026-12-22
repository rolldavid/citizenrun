import { moderationFlags } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  getTestObject,
  insertMediaHashBlock,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { hasGpsIfd, rotatedJpegWithGps, solidJpeg } from '../../lib/media/images.fixtures.ts';
import { processPhoto, sha256Of } from '../../lib/media/photo.ts';
import { personPhotoKey } from '../../lib/media/person-photo.ts';
import { uploadRow } from '../../lib/media/testing/avatar-upload.ts';
import { personPhotoUpload, personRow } from '../../lib/media/testing/person-photo-upload.ts';
import { FakeClassifier } from '../../testing/fakes/classifier.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { mediaProcessImage } from './process-image.ts';

const MINUTE_MS = 60 * 1000;

beforeEach(async () => {
  await resetStorage();
});

// TEST-media-photo's person cases (CTL-60, CTL-63): one 320-wide output, the pass with its
// `overrides` entries, the holds, and the first outside upload.

const MID_BAND = { nsfw: 0.05, nsfl: 0.5 } as const;

async function personFlags(personId: string) {
  return getTestDb()
    .select()
    .from(moderationFlags)
    .where(and(eq(moderationFlags.targetType, 'person'), eq(moderationFlags.targetId, personId)));
}

async function outsideMediaSeen(): Promise<boolean> {
  const [row] = await getTestDb().execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  return row?.enabled === true;
}

function flipLowBits(value: bigint, count: number): bigint {
  return BigInt.asIntN(64, value ^ ((1n << BigInt(count)) - 1n));
}

describe('J-media.process for a person photo', () => {
  it("an owner's upload passes to photo_key at 320 wide with owner overrides and clears credit, licence and source", async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(1200, 900), {
      person: {
        photoCredit: 'Fixture credit',
        photoLicense: 'CC BY 4.0',
        photoSourceUrl: 'https://photos.example.test/fixture',
      },
    });

    const result = await runJob(mediaProcessImage, fixture.payload, { clock });

    expect(result.outcome).toBe('completed');
    const person = await personRow(fixture.person.id);
    expect(person).toMatchObject({
      photoKey: fixture.key,
      photoWidth: 320,
      photoHeight: 240,
      photoPendingKey: null,
      photoCredit: null,
      photoLicense: null,
      photoSourceUrl: null,
    });
    const at = clock.now().toISOString();
    const by = fixture.uploader.id;
    expect(person.overrides).toEqual({
      photo_key: { value: fixture.key, suppressed: false, by, role: 'owner', at },
      photo_width: { value: 320, suppressed: false, by, role: 'owner', at },
      photo_height: { value: 240, suppressed: false, by, role: 'owner', at },
      photo_credit: { value: null, suppressed: true, by, role: 'owner', at },
      photo_license: { value: null, suppressed: true, by, role: 'owner', at },
      photo_source_url: { value: null, suppressed: true, by, role: 'owner', at },
    });
    // One output, the original deleted after the pass.
    expect(await listTestKeys('media', `people/${fixture.person.id}/`)).toEqual([fixture.key]);
    const stored = await getTestObject('media', fixture.key);
    const meta = await sharp(stored ?? new Uint8Array()).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([320, 240, 'jpeg']);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt?.getTime()).toBe(
      clock.now().getTime(),
    );
  });

  it("an admin's upload keeps the credit, licence and source the route wrote", async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(800, 1000), {
      role: 'admin',
      person: {
        photoCredit: 'Fixture credit',
        photoLicense: 'CC BY 4.0',
        photoSourceUrl: 'https://photos.example.test/fixture',
      },
    });

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    const person = await personRow(fixture.person.id);
    expect(person).toMatchObject({
      photoKey: fixture.key,
      photoWidth: 320,
      photoHeight: 400,
      photoCredit: 'Fixture credit',
      photoLicense: 'CC BY 4.0',
      photoSourceUrl: 'https://photos.example.test/fixture',
    });
    expect(Object.keys(person.overrides).sort()).toEqual(
      ['photo_height', 'photo_key', 'photo_width'].sort(),
    );
    expect(person.overrides).toMatchObject({
      photo_key: { value: fixture.key, role: 'admin', by: fixture.uploader.id },
    });
  });

  it("the previous people/ photo's cleanup is queued", async () => {
    const clock = new FakeClock();
    const previousUpload = newId();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 600), {
      person: { photoKey: `people/00000000-0000-7000-8000-000000000000/${previousUpload}/320.jpg` },
    });
    // The previous key is the person's own.
    const previousKey = personPhotoKey(fixture.person.id, previousUpload);
    await getTestDb().execute(
      sql`update people set photo_key = ${previousKey} where id = ${fixture.person.id}::uuid`,
    );

    await runJob(mediaProcessImage, fixture.payload, { clock });

    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'person_photo', personId: fixture.person.id, uploadId: previousUpload },
    ]);
  });

  it('a superseded upload is discarded and its cleanup queued', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 600));
    const newer = personPhotoKey(fixture.person.id, newId());
    await getTestDb().execute(
      sql`update people set photo_pending_key = ${newer} where id = ${fixture.person.id}::uuid`,
    );
    const classifier = new FakeClassifier();

    expect((await runJob(mediaProcessImage, fixture.payload, { clock, classifier })).outcome).toBe(
      'completed',
    );

    expect(classifier.calls).toEqual([]);
    expect(await getTestObject('media', fixture.key)).toBeNull();
    expect((await personRow(fixture.person.id)).photoPendingKey).toBe(newer);
    expect((await peekQueue('uploads.cleanup')).map((job) => job.data)).toEqual([
      { scope: 'person_photo', personId: fixture.person.id, uploadId: fixture.upload.id },
    ]);
  });

  it('an exact block-list match clears the pending key and writes a resolved flag', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 600, { r: 30, g: 120, b: 60 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await personPhotoUpload(clock, bytes);

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await personRow(fixture.person.id)).photoPendingKey).toBeNull();
    const flags = await personFlags(fixture.person.id);
    expect(flags).toEqual([
      expect.objectContaining({
        field: 'photo',
        source: 'hash',
        label: 'blocklist_exact',
        verdict: 'hold',
        resolution: 'removed',
      }),
    ]);
    expect(flags[0]?.resolvedAt).not.toBeNull();
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await getTestObject('media', fixture.key)).toBeNull();
  });

  it('a near match holds it for the admin with no AI job', async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 600, { r: 200, g: 60, b: 60 });
    const { dhash } = await processPhoto(bytes, 'person');
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: flipLowBits(dhash, 2) });
    const fixture = await personPhotoUpload(clock, bytes);
    const classifier = new FakeClassifier();

    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect(classifier.calls).toEqual([]);
    expect(await personFlags(fixture.person.id)).toEqual([
      expect.objectContaining({
        field: 'photo',
        source: 'hash',
        label: 'blocklist_near',
        blurred: true,
      }),
    ]);
    expect(await peekQueue('moderate.photo')).toEqual([]);
    expect((await personRow(fixture.person.id)).photoPendingKey).toBe(fixture.key);
  });

  it('the ai_review band enqueues one moderate.photo for the person; others see the old photo while it is held', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(900, 600));
    const current = personPhotoKey(fixture.person.id, newId());
    await getTestDb().execute(
      sql`update people set photo_key = ${current} where id = ${fixture.person.id}::uuid`,
    );
    const classifier = new FakeClassifier();
    classifier.setDefault(MID_BAND);

    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });
    // A rerun of a held photo changes nothing.
    await runJob(mediaProcessImage, fixture.payload, { clock, classifier });

    expect((await peekQueue('moderate.photo')).map((job) => job.data)).toEqual([
      { target: 'person_photo', personId: fixture.person.id, uploadId: fixture.upload.id },
    ]);
    expect(await personFlags(fixture.person.id)).toEqual([
      expect.objectContaining({ field: 'photo', source: 'image', label: 'nsfl', blurred: false }),
    ]);
    const person = await personRow(fixture.person.id);
    expect([person.photoKey, person.photoPendingKey]).toEqual([current, fixture.key]);
    // The original is kept while held (D-281); the output waits under the pending key.
    expect(await getTestObject('media', fixture.upload.key)).not.toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).toBeNull();
    expect(await getTestObject('media', fixture.key)).not.toBeNull();
    expect(classifier.calls).toHaveLength(1);
  });

  it('the first outside upload is recorded for a person photo', async () => {
    const clock = new FakeClock();
    const factory = await personPhotoUpload(clock, await solidJpeg(400, 400));
    await runJob(mediaProcessImage, factory.payload, { clock });
    expect(await outsideMediaSeen()).toBe(false);

    // Blocked by the hash list, it still counts.
    const bytes = await solidJpeg(400, 400, { r: 10, g: 20, b: 220 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const outside = await personPhotoUpload(clock, bytes, {
      uploaderOverrides: { email: 'tester@elsewhere.test' },
    });
    await runJob(mediaProcessImage, outside.payload, { clock });
    expect(await outsideMediaSeen()).toBe(true);
    expect((await personRow(outside.person.id)).photoPendingKey).toBeNull();
  });

  it('a run repeated after success changes nothing', async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(600, 400));
    await runJob(mediaProcessImage, fixture.payload, { clock });
    const first = await personRow(fixture.person.id);
    const keys = await listTestKeys('media', `people/${fixture.person.id}/`);

    clock.advance(MINUTE_MS);
    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect(await personRow(fixture.person.id)).toEqual(first);
    expect(await listTestKeys('media', `people/${fixture.person.id}/`)).toEqual(keys);
    expect(await peekQueue('uploads.cleanup')).toEqual([]);
  });

  it('no EXIF survives', async () => {
    const clock = new FakeClock();
    const input = await rotatedJpegWithGps(1600, 1200);
    expect(hasGpsIfd(input)).toBe(true);
    const fixture = await personPhotoUpload(clock, input);

    await runJob(mediaProcessImage, fixture.payload, { clock });

    const stored = await getTestObject('media', fixture.key);
    expect(stored).not.toBeNull();
    const output = Buffer.from(stored ?? new Uint8Array());
    const meta = await sharp(output).metadata();
    // No EXIF block at all, so no location either.
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(output.includes(Buffer.from('Exif\0\0', 'latin1'))).toBe(false);
    // Turned upright: the 1600 by 1200 original stored a quarter turn reads 1200 by 1600.
    expect([meta.width, meta.height]).toEqual([320, 427]);
  }, 30_000);
});

// OPS-media-trash: a passed person photo's original passes through the media trash; a block-list
// refusal's original leaves nothing there (D-491, D-757).
describe('J-media.process for a person photo and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  function reasons(): unknown[] {
    return captureLogs()
      .lines.filter((line) => line.parsed.event === 'media.deleted')
      .map((line) => line.parsed['reason']);
  }

  beforeEach(() => {
    captureLogs().clear();
  });

  it("a block-listed person photo's original is deleted at once", async () => {
    const clock = new FakeClock();
    const bytes = await solidJpeg(900, 600, { r: 30, g: 120, b: 60 });
    await insertMediaHashBlock(getTestDb(), { sha256: sha256Of(bytes) });
    const fixture = await personPhotoUpload(clock, bytes);

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect(await listTestKeys('media', `people/${fixture.person.id}/`)).toEqual([]);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(reasons()).toEqual(['restricted']);
  });

  it("a passed person photo's original moves to the trash", async () => {
    const clock = new FakeClock();
    const fixture = await personPhotoUpload(clock, await solidJpeg(1200, 900));

    expect((await runJob(mediaProcessImage, fixture.payload, { clock })).outcome).toBe('completed');

    expect((await personRow(fixture.person.id)).photoKey).toBe(fixture.key);
    expect(await getTestObject('media', fixture.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(fixture.upload.key, clock)]);
    expect((await uploadRow(fixture.upload.id)).objectDeletedAt).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });
});

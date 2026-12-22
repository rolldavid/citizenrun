import { people } from '@citizenrun/db';
import type { PersonRow, UploadRow, UserRow } from '@citizenrun/db';
import {
  getTestDb,
  insertPerson,
  insertUpload,
  insertUser,
  putTestObject,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import type { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { personPhotoKey } from '../person-photo.ts';

// Person photo uploads for the media, moderation and cleanup tests: a consumed `person_photo`
// upload with its original under its `incoming/` key, named by the person's pending key as
// E-PPL-07 (the owner) or E-ADM-52 (an admin) leaves it.

export type PersonPhotoFixture = {
  uploader: UserRow;
  person: PersonRow;
  upload: UploadRow;
  /** The upload's 320-wide output key, which the person's pending key names. */
  key: string;
  payload: { target: 'person_photo'; personId: string; uploadId: string };
};

const CONSUMED_BEFORE_MS = 4_000;

/**
 * A pending person photo whose original holds `bytes`. By default the uploader is a new user who
 * owns a new person; with `role: 'admin'` an admin uploads it for a person the admin does not own.
 * `person` overrides the new person's columns, or `existing` reuses a person.
 */
export async function personPhotoUpload(
  clock: FakeClock,
  bytes: Uint8Array,
  options: {
    role?: 'owner' | 'admin';
    uploaderOverrides?: UserOverrides;
    uploader?: UserRow;
    person?: Parameters<typeof insertPerson>[1];
    existing?: PersonRow;
    createdAt?: Date;
  } = {},
): Promise<PersonPhotoFixture> {
  const db = getTestDb();
  const role = options.role ?? 'owner';
  const uploader =
    options.uploader ??
    (await insertUser(db, {
      ...(role === 'admin' ? { role: 'admin' } : {}),
      ...options.uploaderOverrides,
    }));
  const person =
    options.existing ??
    (await insertPerson(db, {
      ...(role === 'owner' ? { claimedBy: uploader.id } : {}),
      ...options.person,
    }));
  const upload = await insertUpload(db, {
    userId: uploader.id,
    purpose: 'person_photo',
    kind: 'photo',
    contentType: 'image/jpeg',
    declaredBytes: bytes.byteLength,
    consumedAt: new Date(clock.now().getTime() - CONSUMED_BEFORE_MS),
    ...(options.createdAt === undefined ? {} : { createdAt: options.createdAt }),
  });
  await putTestObject('media', upload.key, bytes, 'image/jpeg');
  const key = personPhotoKey(person.id, upload.id);
  await db.update(people).set({ photoPendingKey: key }).where(eq(people.id, person.id));
  return {
    uploader,
    person,
    upload,
    key,
    payload: { target: 'person_photo', personId: person.id, uploadId: upload.id },
  };
}

/** The person's row as stored now. */
export async function personRow(id: string): Promise<PersonRow> {
  const [row] = await getTestDb().select().from(people).where(eq(people.id, id));
  if (row === undefined) {
    throw new Error('no such person');
  }
  return row;
}

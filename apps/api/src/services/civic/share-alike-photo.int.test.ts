import {
  insertBlock,
  insertBookmark,
  insertCandidacy,
  insertComment,
  insertElection,
  insertFollow,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertPostTag,
  insertUser,
} from '@citizenrun/db/testing';
import { PersonDetailSchema } from '@citizenrun/shared';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';

// A share-alike photo is sent as PersonDetail.profilePhoto and nowhere else (D-089, D-1110). One claimed
// person stands in every place a summary goes: an office's holder, a candidate, an author, a
// commenter, a follow, a search hit and a block. The same places are read once with a photo a row
// may show, so an answer that carries no person at all cannot pass.

const PHOTO_KEY = civicPhotoKey('d'.repeat(64));
const NAME = 'Fixture Sharealike Person';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

/** The person in every place, and the address of each answer that names them. */
async function everyPlace(photoLicense: string): Promise<{
  auth: TestAuth;
  personSlug: string;
  officeSlug: string;
  paths: string[];
}> {
  const { db } = testApp.deps;
  const owner = await insertUser(db, { avatarKey: null });
  const person = await insertPerson(db, {
    name: NAME,
    claimedBy: owner.id,
    photoKey: PHOTO_KEY,
    photoWidth: 320,
    photoHeight: 400,
    photoCredit: 'Fixture Author',
    photoLicense,
    photoSourceUrl: 'https://example.test/fixture-photo',
  });
  const office = await insertOffice(db, { seats: 1 });
  await insertOfficeholder(db, { personId: person.id, officeId: office.id, since: '2021-01-04' });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2099-11-03' });
  await insertCandidacy(db, { personId: person.id, electionId: election.id });
  const post = await insertPost(db, { authorId: owner.id });
  await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: office.id });
  await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: person.id });
  await insertComment(db, { postId: post.id, authorId: owner.id });

  const viewer = await insertUser(db);
  await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: person.id });
  await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: owner.id });
  await insertFollow(db, { followerId: owner.id, targetType: 'user', targetId: viewer.id });
  await insertBookmark(db, { userId: viewer.id, officeId: office.id });
  return {
    auth: await signIn(db, viewer, 'bearer'),
    personSlug: person.slug,
    officeSlug: office.slug,
    paths: [
      `/v1/offices/${office.id}`,
      `/v1/offices/${office.id}/candidates`,
      `/v1/offices/${office.id}/posts`,
      `/v1/people/${person.id}/posts`,
      `/v1/posts/${post.id}`,
      `/v1/posts/${post.id}/comments`,
      `/v1/users/${owner.handle ?? ''}`,
      `/v1/users/${owner.handle ?? ''}/posts`,
      `/v1/users/${viewer.handle ?? ''}/following`,
      `/v1/users/${viewer.handle ?? ''}/followers`,
      `/v1/search?q=${encodeURIComponent(NAME)}`,
      '/v1/me/bookmarks',
    ],
  };
}

async function read(path: string, auth?: TestAuth): Promise<string> {
  const response = await testApp.request.get(path, auth === undefined ? {} : { auth });
  const text = await response.text();
  expect(response.status, `${path} ${text.slice(0, 300)}`).toBe(200);
  return text;
}

describe('a share-alike photo', () => {
  it('is in no summary, wherever the person is listed', async () => {
    const { auth, paths, officeSlug } = await everyPlace('CC-BY-SA-4.0');
    for (const path of paths) {
      const text = await read(path, auth);
      expect(text, path).toContain(NAME);
      expect(text, path).not.toContain(PHOTO_KEY);
    }
    expect(await read(`/office/${officeSlug}`)).not.toContain(PHOTO_KEY);
  });

  it('a photo a row may show is in every one of those answers', async () => {
    const { auth, paths } = await everyPlace('CC-BY-4.0');
    for (const path of paths) {
      expect(await read(path, auth), path).toContain(PHOTO_KEY);
    }
  });

  it('is on the list of blocked accounts neither', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const owner = await insertUser(db, { avatarKey: null });
    await insertPerson(db, {
      name: NAME,
      claimedBy: owner.id,
      photoKey: PHOTO_KEY,
      photoLicense: 'CC-BY-SA-4.0',
    });
    await insertBlock(db, { blockerId: viewer.id, blockedId: owner.id });
    const text = await read('/v1/me/blocks', await signIn(db, viewer, 'bearer'));
    expect(text).toContain(NAME);
    expect(text).not.toContain(PHOTO_KEY);
  });

  it("is on the person's own page as profilePhoto, with its licence, and not as the photo", async () => {
    const { auth, personSlug } = await everyPlace('CC-BY-SA-4.0');
    const detail = PersonDetailSchema.parse(
      JSON.parse(await read(`/v1/people/${personSlug}`, auth)),
    );
    expect(detail).toMatchObject({
      photo: null,
      photoCredit: null,
      photoLicense: null,
      photoSourceUrl: null,
      claimedBy: { avatar: null },
      profilePhoto: {
        media: { key: PHOTO_KEY, width: 320, height: 400 },
        credit: 'Fixture Author',
        licenseId: 'CC-BY-SA-4.0',
        licenseName: 'CC BY-SA 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
        sourceUrl: 'https://example.test/fixture-photo',
      },
    });
    for (const candidacy of detail.candidacies) {
      expect(candidacy.person.photo).toBeNull();
    }
  });

  it('a person whose photo a row may show has no profilePhoto', async () => {
    const { auth, personSlug } = await everyPlace('CC-BY-4.0');
    const detail = PersonDetailSchema.parse(
      JSON.parse(await read(`/v1/people/${personSlug}`, auth)),
    );
    expect(detail.photo?.key).toBe(PHOTO_KEY);
    expect(detail.profilePhoto).toBeNull();
  });

  it('is not drawn on the public person page or named by its preview', async () => {
    const { personSlug } = await everyPlace('CC-BY-SA-4.0');
    const html = await read(`/c/${personSlug}`);
    expect(html).toContain(NAME);
    // The page's data carries profilePhoto; no image element, preload or preview meta names the photo.
    expect(html).not.toContain(`/m/${PHOTO_KEY}`);
    expect(html).not.toContain('<figure');
  });
});

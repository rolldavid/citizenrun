import { postMedia, postTags, posts, uploads } from '@citizenrun/db';
import type { UploadRow } from '@citizenrun/db';
import { idAt, insertOffice, insertUpload, insertUser } from '@citizenrun/db/testing';
import { ApiError } from '@citizenrun/shared';
import type { JobName } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { createPostInTx } from './create-post.ts';
import type { CreatePostWrite } from './create-post.ts';

// TEST-media-photo `queued with the post`: the post's rows and its jobs commit or roll back
// together, because every job is sent with the write's transaction.
const JOBS: readonly JobName[] = [
  'media.process.image',
  'media.process.video',
  'moderate.text',
  'moderate.release',
];

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function author() {
  return insertUser(testApp.deps.db);
}

/** A write of a post with two photos and one office tag that needs a new-account screen. */
async function writeOf(authorId: string): Promise<{ write: CreatePostWrite; rows: UploadRow[] }> {
  const db = testApp.deps.db;
  const rows = [
    await insertUpload(db, { userId: authorId, purpose: 'post' }),
    await insertUpload(db, { userId: authorId, purpose: 'post' }),
  ];
  const office = await insertOffice(db);
  const now = testApp.deps.clock.now();
  return {
    rows,
    write: {
      id: idAt(now),
      authorId,
      caption: 'A fixture caption',
      uploads: rows.map((row) => ({ id: row.id, kind: 'photo' as const })),
      tags: [{ targetType: 'office', targetId: office.id }],
      keywordList: null,
      needsScreen: true,
      now,
    },
  };
}

async function counts(postId: string) {
  const db = testApp.deps.db;
  const [post] = await db.execute<{ posts: number; media: number; tags: number }>(
    sql`select
          (select count(*)::int from ${posts} where ${posts.id} = ${postId}) as posts,
          (select count(*)::int from ${postMedia} where ${postMedia.postId} = ${postId}) as media,
          (select count(*)::int from ${postTags} where ${postTags.postId} = ${postId}) as tags`,
    'objects',
  );
  return post;
}

async function jobCount(): Promise<number> {
  let total = 0;
  for (const name of JOBS) {
    total += (await queuedJobs(testApp.deps.db, name)).length;
  }
  return total;
}

async function consumedAt(id: string): Promise<Date | null | undefined> {
  const [row] = await testApp.deps.db.select().from(uploads).where(eq(uploads.id, id));
  return row?.consumedAt;
}

describe('createPostInTx', () => {
  it('a committed post holds its rows and jobs', async () => {
    const { write } = await writeOf((await author()).id);
    await testApp.deps.db.transaction((tx) => createPostInTx(tx, testApp.deps, write));
    expect(await counts(write.id)).toEqual({ posts: 1, media: 2, tags: 1 });
    expect(await queuedJobs(testApp.deps.db, 'media.process.image')).toHaveLength(2);
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toHaveLength(1);
    expect(await queuedJobs(testApp.deps.db, 'moderate.release')).toHaveLength(1);
  });

  it('a rolled-back post leaves no job and no row', async () => {
    const { write, rows } = await writeOf((await author()).id);
    await expect(
      testApp.deps.db.transaction(async (tx) => {
        await createPostInTx(tx, testApp.deps, write);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await counts(write.id)).toEqual({ posts: 0, media: 0, tags: 0 });
    for (const row of rows) {
      expect(await consumedAt(row.id)).toBeNull();
    }
    expect(await jobCount()).toBe(0);
  });

  it('a write whose upload was consumed meanwhile rolls back', async () => {
    const { write, rows } = await writeOf((await author()).id);
    const [first, second] = rows;
    if (first === undefined || second === undefined) throw new Error('no uploads');
    // Another post consumed the second upload between the select and the write.
    const earlier = new Date(write.now.getTime() - 1000);
    await testApp.deps.db
      .update(uploads)
      .set({ consumedAt: earlier })
      .where(eq(uploads.id, second.id));
    const refused = testApp.deps.db.transaction((tx) => createPostInTx(tx, testApp.deps, write));
    await expect(refused).rejects.toBeInstanceOf(ApiError);
    await expect(refused).rejects.toMatchObject({ code: 'upload_invalid' });
    expect(await counts(write.id)).toEqual({ posts: 0, media: 0, tags: 0 });
    expect(await consumedAt(first.id)).toBeNull();
    expect((await consumedAt(second.id))?.toISOString()).toBe(earlier.toISOString());
    expect(await jobCount()).toBe(0);
  });

  it('a lost insert race answers exists', async () => {
    const owner = await author();
    const { write, rows } = await writeOf(owner.id);
    await testApp.deps.db.insert(posts).values({
      id: write.id,
      authorId: owner.id,
      kind: 'post',
      status: 'processing',
      createdAt: write.now,
    });
    const outcome = await testApp.deps.db.transaction((tx) =>
      createPostInTx(tx, testApp.deps, write),
    );
    expect(outcome).toBe('exists');
    expect(await counts(write.id)).toEqual({ posts: 1, media: 0, tags: 0 });
    for (const row of rows) {
      expect(await consumedAt(row.id)).toBeNull();
    }
    expect(await jobCount()).toBe(0);
  });
});

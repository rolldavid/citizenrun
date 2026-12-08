import { insertNotificationRows, likeRow } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertBookmark,
  insertComment,
  insertDeclaration,
  insertDistrict,
  insertFollow,
  insertOffice,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertReport,
  insertUpload,
  insertUser,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// TEST-social-privacy-markers (TEST-privacy-markers `social routes`): a user U with the marker in
// every private column of an account is reached through every social endpoint, logged out, as
// another user and as U; no answer holds the marker, and no answer to anyone else names U's
// issues, districts, bookmarks or private declaration (INV-05, INV-18).

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

type Member = { id: string; handle: string; auth: TestAuth };

type World = {
  u: Member;
  v: Member;
  /** A user U and V each block and unblock in the run. */
  z: Member;
  uPost: string;
  uComment: string;
  vPost: string;
  /** What only U may know: issue ids, district ids, the bookmarked office, the private declaration. */
  privateIds: string[];
};

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(testApp.deps.db, overrides);
  return {
    id: row.id,
    handle: row.handle ?? '',
    auth: await signIn(testApp.deps.db, row, 'bearer'),
  };
}

async function world(): Promise<World> {
  const { db } = testApp.deps;
  const value = marker();
  const u = await member({ email: `${value.toLowerCase()}@example.test` });
  const v = await member({ email: 'fixture.other@example.test' });
  const z = await member({ email: 'fixture.blocked@example.test' });
  const w = await member({ email: 'fixture.fourth@example.test' });

  // The marker in U's notification settings (a key) and calendar token hash.
  await db.execute(
    sql`update users set notification_settings = jsonb_build_object(
          ${value}::text, jsonb_build_object('push', true)),
          calendar_token_hash = ${value}
        where id = ${u.id}::uuid`,
  );
  // A private declaration with the marker in its ballot line and plan state.
  const privateOffice = await insertOffice(db);
  const declaration = await insertDeclaration(db, {
    userId: u.id,
    officeId: privateOffice.id,
    ballotLine: `party:${value.toLowerCase()}`,
    planState: {
      steps: { [value.toLowerCase()]: { done: true, done_at: new Date().toISOString() } },
    },
  });
  // Reference ids, which cannot hold the marker: three issue picks, two districts, one bookmark.
  const issueRows = await db.execute<{ id: string }>(
    sql`select id from issues order by length(id) desc, id limit 3`,
    'objects',
  );
  const issueIds = issueRows.map((row) => row.id);
  await setUserIssues(
    db,
    u.id,
    issueIds.map((issueId) => ({ issueId, starred: false })),
  );
  const districts = [await insertDistrict(db), await insertDistrict(db)];
  await setUserDistricts(
    db,
    u.id,
    districts.map((district) => district.id),
  );
  const bookmarked = await insertOffice(db);
  await insertBookmark(db, { userId: u.id, officeId: bookmarked.id });

  // U's live post (tagging V), a comment on it with a reply, a follow, a block and a report.
  const uPost = await insertPost(db, { authorId: u.id, caption: 'Fixture post by U.' });
  await insertPostMedia(db, { postId: uPost.id });
  await insertPostTag(db, { postId: uPost.id, targetType: 'user', targetId: v.id });
  const uComment = await insertComment(db, {
    postId: uPost.id,
    authorId: u.id,
    body: 'Fixture comment by U.',
  });
  await insertComment(db, {
    postId: uPost.id,
    authorId: v.id,
    parentId: uComment.id,
    body: 'Fixture reply by V.',
  });
  await insertFollow(db, { followerId: u.id, targetType: 'user', targetId: v.id });
  await insertBlock(db, { blockerId: u.id, blockedId: w.id });
  // V's post, which tags U and which U reported (the factory's note holds the marker).
  const vPost = await insertPost(db, { authorId: v.id, caption: 'Fixture post by V.' });
  await insertPostTag(db, { postId: vPost.id, targetType: 'user', targetId: u.id });
  await insertReport(db, { reporterId: u.id, targetType: 'post', targetId: vPost.id });
  // Each holds a like notification from the other.
  const day = testApp.deps.clock.now().toISOString().slice(0, 10);
  await db.transaction((tx) =>
    insertNotificationRows(tx, [
      { ...likeRow({ postId: uPost.id, actorId: v.id, utcDate: day }), id: newId(), userId: u.id },
      { ...likeRow({ postId: vPost.id, actorId: u.id, utcDate: day }), id: newId(), userId: v.id },
    ]),
  );

  return {
    u,
    v,
    z,
    uPost: uPost.id,
    uComment: uComment.id,
    vPost: vPost.id,
    privateIds: [
      ...issueIds,
      ...districts.map((district) => district.id),
      bookmarked.id,
      declaration.id,
      privateOffice.id,
    ],
  };
}

/** The marker's forms no answer may hold, lower-cased. */
function markedForms(): string[] {
  const value = marker();
  return [value, encodeURIComponent(value), Buffer.from(value).toString('base64')].map((text) =>
    text.toLowerCase(),
  );
}

type Answer = { status: number; body: string };
type Call = { label: string; send: () => Promise<Answer> };

async function answer(pending: Promise<TestResponse>): Promise<Answer> {
  const response = await pending;
  return { status: response.status, body: await response.text() };
}

function idOf(body: string): string | null {
  const parsed: unknown = JSON.parse(body);
  return typeof parsed === 'object' &&
    parsed !== null &&
    'id' in parsed &&
    typeof parsed.id === 'string'
    ? parsed.id
    : null;
}

/** Every social read of U's content and every social write, made by `actor`, with valid input. */
function calls(w: World, actor: Member): Call[] {
  const { request } = testApp;
  const auth = actor.auth;
  const get = (path: string) => answer(request.get(path, { auth }));
  const post = (path: string, body?: unknown) =>
    answer(request.post(path, body === undefined ? { auth } : { auth, body }));
  const remove = (path: string) => answer(request.delete(path, { auth }));
  // The writes' own rows, made as the run goes.
  let createdPost: string | null = null;
  let createdComment: string | null = null;
  const other = actor.id === w.u.id ? w.v : w.u;
  const othersPost = actor.id === w.u.id ? w.vPost : w.uPost;
  return [
    { label: 'E-USR-01', send: () => get(`/v1/users/${w.u.handle}`) },
    { label: 'E-USR-02', send: () => get(`/v1/users/${w.u.handle}/posts`) },
    { label: 'E-USR-03', send: () => get(`/v1/users/${w.u.handle}/followers`) },
    { label: 'E-USR-04', send: () => get(`/v1/users/${w.u.handle}/following`) },
    { label: 'E-USR-09', send: () => get('/v1/me/blocks') },
    { label: 'E-POST-02', send: () => get(`/v1/posts/${w.uPost}`) },
    { label: 'E-CMT-01', send: () => get(`/v1/posts/${w.uPost}/comments`) },
    { label: 'E-CMT-04', send: () => get(`/v1/comments/${w.uComment}/replies`) },
    { label: 'E-NOTIF-01', send: () => get('/v1/notifications') },
    { label: 'E-NOTIF-02', send: () => post('/v1/notifications/read', { upTo: newId() }) },
    {
      label: 'E-POST-01',
      send: async () => {
        const upload = await insertUpload(testApp.deps.db, { userId: actor.id, purpose: 'post' });
        const response = await post('/v1/posts', {
          id: idAt(testApp.deps.clock.now()),
          caption: 'Fixture new post.',
          media: [{ uploadKey: upload.key }],
        });
        createdPost = idOf(response.body);
        return response;
      },
    },
    { label: 'E-POST-04', send: () => post(`/v1/posts/${w.uPost}/like`) },
    { label: 'E-POST-05', send: () => remove(`/v1/posts/${w.uPost}/like`) },
    // The other's post tags the actor.
    { label: 'E-POST-06', send: () => remove(`/v1/posts/${othersPost}/tags/me`) },
    {
      label: 'E-CMT-02',
      send: async () => {
        const response = await post(`/v1/posts/${w.uPost}/comments`, {
          body: 'Fixture new comment.',
        });
        createdComment = idOf(response.body);
        return response;
      },
    },
    { label: 'E-CMT-03', send: () => remove(`/v1/comments/${createdComment ?? ''}`) },
    {
      label: 'E-SAFE-01',
      send: () => post('/v1/reports', { targetType: 'post', targetId: othersPost, reason: 'spam' }),
    },
    { label: 'E-USR-05', send: () => post(`/v1/users/${other.id}/follow`) },
    { label: 'E-USR-07', send: () => post(`/v1/users/${w.z.id}/block`) },
    { label: 'E-USR-08', send: () => remove(`/v1/users/${w.z.id}/block`) },
    { label: 'E-USR-06', send: () => remove(`/v1/users/${other.id}/follow`) },
    { label: 'E-POST-03', send: () => remove(`/v1/posts/${createdPost ?? ''}`) },
  ];
}

/** The public reads, logged out. */
function loggedOutCalls(w: World): Call[] {
  const get = (path: string) => answer(testApp.request.get(path));
  return [
    { label: 'E-USR-01', send: () => get(`/v1/users/${w.u.handle}`) },
    { label: 'E-USR-02', send: () => get(`/v1/users/${w.u.handle}/posts`) },
    { label: 'E-POST-02', send: () => get(`/v1/posts/${w.uPost}`) },
    { label: 'E-CMT-01', send: () => get(`/v1/posts/${w.uPost}/comments`) },
    { label: 'E-CMT-04', send: () => get(`/v1/comments/${w.uComment}/replies`) },
  ];
}

describe('TEST-social-privacy-markers', () => {
  it('the marker appears in no social response', async () => {
    const w = await world();
    // The marker is where the test put it.
    const [stored] = await testApp.deps.db.execute<{ text: string }>(
      sql`select u.email::text || u.notification_settings::text || u.calendar_token_hash
                 || d.ballot_line || d.plan_state::text as text
          from users u join declarations d on d.user_id = u.id
          where u.id = ${w.u.id}::uuid`,
      'objects',
    );
    expect(stored?.text.toLowerCase().split(marker().toLowerCase())).toHaveLength(6);

    const forms = markedForms();
    const runs: Array<{ who: string; calls: Call[]; others: boolean }> = [
      { who: 'logged out', calls: loggedOutCalls(w), others: true },
      { who: 'another user', calls: calls(w, w.v), others: true },
      { who: 'U', calls: calls(w, w.u), others: false },
    ];
    const answered = new Set<string>();
    for (const run of runs) {
      for (const call of run.calls) {
        const label = `${call.label} as ${run.who}`;
        const response = await call.send();
        expect(response.status, label).toBeLessThan(300);
        const body = response.body.toLowerCase();
        for (const form of forms) {
          expect(body, label).not.toContain(form);
        }
        if (run.others) {
          for (const id of w.privateIds) {
            expect(body, `${label}: ${id}`).not.toContain(id.toLowerCase());
          }
        }
        answered.add(call.label);
      }
    }
    // Every endpoint of the social area, and Activity's two.
    expect([...answered].sort()).toEqual(
      [
        ...Array.from({ length: 9 }, (_, i) => `E-USR-0${String(i + 1)}`),
        ...Array.from({ length: 6 }, (_, i) => `E-POST-0${String(i + 1)}`),
        ...Array.from({ length: 4 }, (_, i) => `E-CMT-0${String(i + 1)}`),
        'E-SAFE-01',
        'E-NOTIF-01',
        'E-NOTIF-02',
      ].sort(),
    );
  });
});

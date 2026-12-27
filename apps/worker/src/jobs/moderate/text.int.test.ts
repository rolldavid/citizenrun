import { createScreeningClient } from '@citizenrun/ai';
import type { ScreenResult, ScreenTextInput } from '@citizenrun/ai';
import { aiSpend, comments, moderationFlags, posts, users } from '@citizenrun/db';
import type { CommentRow, ModerationFlagRow, PostRow, UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertComment,
  insertConsent,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { marker, slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { FakeAi } from '../../testing/fakes/ai.ts';
import type { FakeScreenOutcome } from '../../testing/fakes/ai.ts';
import { runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { moderateRelease } from './release.ts';
import { moderateText } from './text.ts';

// TEST-moderate-text, the job's half: J-moderate.text on factory rows with the fake screening
// client. The keyword lists and which writes enqueue the job are the routes'.

type Payload = JobPayload<'moderate.text'>;

const HOLD_CATEGORIES = [
  'harassment',
  'threat',
  'doxxing',
  'impersonation',
  'sexual',
  'violence',
  'voting_misinfo',
] as const;

function screen(payload: Payload, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(moderateText, payload, overrides);
}

function allowing(): FakeAi {
  return new FakeAi({ defaultOutcome: 'allow' });
}

async function commentRow(id: string): Promise<CommentRow> {
  const [row] = await getTestDb().select().from(comments).where(eq(comments.id, id));
  if (row === undefined) {
    throw new Error('no such comment');
  }
  return row;
}

async function postRow(id: string): Promise<PostRow> {
  const [row] = await getTestDb().select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('no such post');
  }
  return row;
}

async function userRow(id: string): Promise<UserRow> {
  const [row] = await getTestDb().select().from(users).where(eq(users.id, id));
  if (row === undefined) {
    throw new Error('no such user');
  }
  return row;
}

async function flagsOn(targetId: string): Promise<ModerationFlagRow[]> {
  return getTestDb()
    .select()
    .from(moderationFlags)
    .where(eq(moderationFlags.targetId, targetId))
    .orderBy(moderationFlags.createdAt, moderationFlags.id);
}

async function spendRows(): Promise<(typeof aiSpend.$inferSelect)[]> {
  return getTestDb().select().from(aiSpend);
}

async function setScreening(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'ai_screening_on'`,
  );
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

/** What the fake answers for `outcome`, for its cost and usage. */
function fakeAnswer(outcome: FakeScreenOutcome): Promise<ScreenResult> {
  const input: ScreenTextInput = { kind: 'comment', text: 'Fixture text', parentCaption: null };
  return new FakeAi({ defaultOutcome: outcome }).screenText(input, {
    signal: new AbortController().signal,
  });
}

/** A pending comment of a new account: the `new_account` case. */
async function youngComment(post?: PostRow, author?: UserRow): Promise<CommentRow> {
  const writer = author ?? (await insertUser(getTestDb(), { newAccount: true }));
  return insertComment(getTestDb(), {
    ...(post === undefined ? {} : { postId: post.id }),
    authorId: writer.id,
    status: 'pending',
  });
}

/** A pending comment of an established account with an open keyword flag: the `keyword` case. */
async function keywordComment(post?: PostRow): Promise<CommentRow> {
  const comment = await insertComment(getTestDb(), {
    ...(post === undefined ? {} : { postId: post.id }),
    status: 'pending',
  });
  await insertModerationFlag(getTestDb(), {
    targetType: 'comment',
    targetId: comment.id,
    field: null,
    source: 'keyword',
  });
  return comment;
}

/** A processing post of an established author whose one photo is done, with a keyword flag. */
async function keywordCaption(): Promise<PostRow> {
  const post = await insertPost(getTestDb(), { status: 'processing' });
  await insertPostMedia(getTestDb(), { postId: post.id });
  await insertModerationFlag(getTestDb(), { targetType: 'post', targetId: post.id });
  return post;
}

/** A held bio with an open keyword flag. */
async function keywordBio(): Promise<UserRow> {
  const user = await insertUser(getTestDb(), {
    bio: `Fixture bio ${marker()}`,
    bioHeld: true,
  });
  await insertModerationFlag(getTestDb(), {
    targetType: 'user',
    targetId: user.id,
    field: 'bio',
    source: 'keyword',
  });
  return user;
}

describe('J-moderate.text', () => {
  it('keyword hold', async () => {
    const comment = await keywordComment();
    const post = await keywordCaption();
    const bio = await keywordBio();
    const ai = new FakeAi({ defaultOutcome: 'refusal' });

    for (const payload of [
      { kind: 'comment', targetId: comment.id, reason: 'keyword' },
      { kind: 'caption', targetId: post.id, reason: 'keyword' },
      { kind: 'bio', targetId: bio.id, reason: 'keyword' },
    ] as const) {
      expect((await screen(payload, { ai })).outcome, payload.kind).toBe('completed');
    }

    expect(await commentRow(comment.id)).toMatchObject({
      status: 'held',
      aiScreenStatus: 'refused',
    });
    expect(await postRow(post.id)).toMatchObject({ status: 'held', aiScreenStatus: 'refused' });
    expect(await userRow(bio.id)).toMatchObject({ bioHeld: true, bioAiScreenStatus: 'refused' });
    // The keyword flags stay open for the admin.
    for (const id of [comment.id, post.id, bio.id]) {
      expect((await flagsOn(id)).map((flag) => [flag.source, flag.resolvedAt])).toEqual([
        ['keyword', null],
      ]);
    }
  });

  it('who gets screened', async () => {
    const keyword = await keywordComment();
    const young = await youngComment();
    const live = await insertComment(getTestDb());
    const pending = await insertComment(getTestDb(), { status: 'pending' });
    const ai = allowing();

    await screen({ kind: 'comment', targetId: keyword.id, reason: 'keyword' }, { ai });
    await screen({ kind: 'comment', targetId: young.id, reason: 'new_account' }, { ai });
    await screen({ kind: 'comment', targetId: live.id, reason: 'report' }, { ai });
    expect(
      ai.screenRequests.map((request) => (request.type === 'text' ? request.text : '')),
    ).toEqual([keyword.body, young.body, live.body]);

    // A report on an item that is not live is already in the queue: nothing is sent.
    await screen({ kind: 'comment', targetId: pending.id, reason: 'report' }, { ai });
    expect(ai.screenRequests).toHaveLength(3);
    expect(events('moderate.skipped')).toEqual([
      expect.objectContaining({ kind: 'comment', reason: 'not_live' }),
    ]);
  });

  it('allow and hold', async () => {
    const young = await youngComment();
    await screen(
      { kind: 'comment', targetId: young.id, reason: 'new_account' },
      { ai: allowing() },
    );
    expect(await commentRow(young.id)).toMatchObject({ status: 'live', aiScreenStatus: 'ok' });
    expect(await flagsOn(young.id)).toEqual([
      expect.objectContaining({
        source: 'ai',
        verdict: 'allow',
        label: null,
        reason: 'fixture: no rule broken',
        resolvedBy: null,
        resolvedAt: expect.any(Date) as Date,
      }),
    ]);

    const caption = await insertPost(getTestDb(), { status: 'processing' });
    await insertModerationFlag(getTestDb(), { targetType: 'post', targetId: caption.id });
    await screen({ kind: 'caption', targetId: caption.id, reason: 'keyword' }, { ai: allowing() });
    expect(await postRow(caption.id)).toMatchObject({ status: 'live', aiScreenStatus: 'ok' });
    const captionFlags = await flagsOn(caption.id);
    expect(captionFlags.find((flag) => flag.source === 'keyword')).toMatchObject({
      resolution: 'released',
      resolvedAt: expect.any(Date) as Date,
    });

    for (const category of HOLD_CATEGORIES) {
      const comment = await youngComment();
      const ai = new FakeAi({ defaultOutcome: `hold:${category}` });
      await screen({ kind: 'comment', targetId: comment.id, reason: 'new_account' }, { ai });
      expect(await commentRow(comment.id), category).toMatchObject({
        status: 'held',
        aiScreenStatus: 'ok',
      });
      expect(await flagsOn(comment.id), category).toEqual([
        expect.objectContaining({
          source: 'ai',
          verdict: 'hold',
          label: category,
          reason: `fixture: ${category}`,
          resolvedAt: null,
          blurred: false,
        }),
      ]);
    }
  });

  it('no verdict keeps the keyword decision', async () => {
    const cases: [FakeScreenOutcome, string][] = [
      ['refusal', 'refused'],
      ['schema_error', 'error'],
      ['timeout', 'error'],
      ['max_tokens', 'error'],
      ['hold:none', 'error'],
      ['budget_limit', 'budget'],
    ];
    for (const [outcome, status] of cases) {
      const ai = new FakeAi({ defaultOutcome: outcome });
      const keyword = await keywordComment();
      const young = await youngComment();
      const reported = await insertComment(getTestDb());
      await screen({ kind: 'comment', targetId: keyword.id, reason: 'keyword' }, { ai });
      await screen({ kind: 'comment', targetId: young.id, reason: 'new_account' }, { ai });
      await screen({ kind: 'comment', targetId: reported.id, reason: 'report' }, { ai });
      expect(await commentRow(keyword.id), outcome).toMatchObject({
        status: 'held',
        aiScreenStatus: status,
      });
      expect(await commentRow(young.id), outcome).toMatchObject({
        status: 'live',
        aiScreenStatus: status,
      });
      expect(await commentRow(reported.id), outcome).toMatchObject({
        status: 'live',
        aiScreenStatus: status,
      });
      // No verdict writes no ai row.
      expect(await flagsOn(young.id), outcome).toEqual([]);
    }
  });

  it('the waiting window', async () => {
    const waiting = await youngComment();
    expect((await runJob(moderateRelease, { kind: 'comment', targetId: waiting.id })).outcome).toBe(
      'completed',
    );
    expect(await commentRow(waiting.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });

    const screened = await youngComment();
    await screen(
      { kind: 'comment', targetId: screened.id, reason: 'new_account' },
      { ai: new FakeAi({ defaultOutcome: 'hold:threat' }) },
    );
    await runJob(moderateRelease, { kind: 'comment', targetId: screened.id });
    expect(await commentRow(screened.id)).toMatchObject({ status: 'held', aiScreenStatus: 'ok' });
  });

  it('twenty a day', async () => {
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await insertPost(getTestDb());
    const written: CommentRow[] = [];
    for (let index = 0; index < 21; index += 1) {
      written.push(await youngComment(post, author));
    }
    const ai = allowing();
    for (const comment of written) {
      await screen({ kind: 'comment', targetId: comment.id, reason: 'new_account' }, { ai });
    }
    expect(ai.screenRequests).toHaveLength(20);
    const last = written.at(-1);
    expect(await commentRow(last?.id ?? '')).toMatchObject({
      status: 'live',
      aiScreenStatus: 'budget',
    });
    expect(await spendRows()).toHaveLength(20);
  });

  it('never bans', async () => {
    const author = await insertUser(getTestDb(), { newAccount: true });
    const comment = await youngComment(undefined, author);
    await screen(
      { kind: 'comment', targetId: comment.id, reason: 'new_account' },
      { ai: new FakeAi({ defaultOutcome: 'hold:threat' }) },
    );
    expect(await commentRow(comment.id)).toMatchObject({ status: 'held' });
    expect(await userRow(author.id)).toMatchObject({
      status: 'active',
      suspendedAt: null,
      suspendedReason: null,
    });
  });

  it('only public text', async () => {
    expectTypeOf<JobPayload<'moderate.text'>['kind']>().toEqualTypeOf<
      'caption' | 'comment' | 'bio'
    >();
    expect(
      (
        await runJob(moderateText, {
          kind: 'message',
          targetId: '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07',
          reason: 'report',
        } as unknown as Payload)
      ).outcome,
    ).toBe('permanent');

    const captioned = await insertPost(getTestDb());
    const bare = await insertPost(getTestDb(), { caption: null });
    const under = await youngComment(captioned);
    const alone = await youngComment(bare);
    const ai = allowing();
    await screen({ kind: 'comment', targetId: under.id, reason: 'new_account' }, { ai });
    await screen({ kind: 'comment', targetId: alone.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([
      { type: 'text', kind: 'comment', text: under.body, parentCaption: captioned.caption },
      { type: 'text', kind: 'comment', text: alone.body, parentCaption: null },
    ]);

    // The text sent is kept only on the item itself.
    const kept = JSON.stringify([
      await getTestDb().select().from(moderationFlags),
      await spendRows(),
      await getTestDb().execute(sql`select * from rate_limits`, 'objects'),
      await getTestDb().execute(sql`select data from pgboss.job`, 'objects'),
    ]);
    expect(kept).not.toContain(under.body);
    expect(kept).not.toContain(alone.body);
    expect(kept).not.toContain(captioned.caption ?? marker());
  });

  it('switch off', async () => {
    await setScreening(false);
    const keyword = await keywordComment();
    const young = await youngComment();
    const ai = allowing();
    await screen({ kind: 'comment', targetId: keyword.id, reason: 'keyword' }, { ai });
    await screen({ kind: 'comment', targetId: young.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([]);
    expect(await commentRow(keyword.id)).toMatchObject({ status: 'held', aiScreenStatus: null });
    expect(await commentRow(young.id)).toMatchObject({ status: 'live', aiScreenStatus: null });
    expect(await spendRows()).toEqual([]);
    expect(await getTestDb().execute(sql`select * from rate_limits`, 'objects')).toEqual([]);
    expect(events('moderate.skipped').map((line) => line.reason)).toEqual([
      'switch_off',
      'switch_off',
    ]);
  });

  it('no call when the flag is off', async () => {
    await setScreening(false);
    const ai = allowing();
    const caption = await insertPost(getTestDb(), {
      status: 'processing',
      authorId: (await insertUser(getTestDb(), { newAccount: true })).id,
    });
    const bio = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });
    await screen({ kind: 'caption', targetId: caption.id, reason: 'new_account' }, { ai });
    await screen({ kind: 'bio', targetId: bio.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([]);
    expect(await postRow(caption.id)).toMatchObject({ status: 'live', aiScreenStatus: null });
    expect(await userRow(bio.id)).toMatchObject({ bioHeld: false, bioAiScreenStatus: null });
  });

  it('an author with no consent row is screened', async () => {
    const without = await insertUser(getTestDb(), { newAccount: true });
    const refused = await insertUser(getTestDb(), { newAccount: true });
    await insertConsent(getTestDb(), {
      userId: refused.id,
      kind: 'ai_screening',
      version: 'fixture-1',
      granted: false,
    });
    const first = await youngComment(undefined, without);
    const second = await youngComment(undefined, refused);
    const ai = allowing();
    await screen({ kind: 'comment', targetId: first.id, reason: 'new_account' }, { ai });
    await screen({ kind: 'comment', targetId: second.id, reason: 'new_account' }, { ai });
    expect(
      ai.screenRequests.map((request) => (request.type === 'text' ? request.text : '')),
    ).toEqual([first.body, second.body]);
  });

  it('keyword decision stands on refusal', async () => {
    const comment = await keywordComment();
    await screen(
      { kind: 'comment', targetId: comment.id, reason: 'keyword' },
      { ai: new FakeAi({ defaultOutcome: 'refusal' }) },
    );
    expect(await commentRow(comment.id)).toMatchObject({
      status: 'held',
      aiScreenStatus: 'refused',
    });
    const answer = await fakeAnswer('refusal');
    expect(await spendRows()).toEqual([
      expect.objectContaining({
        kind: 'text_screen',
        targetType: 'comment',
        targetId: comment.id,
        costMicroUsd: answer.costMicroUsd,
        settledAt: expect.any(Date) as Date,
      }),
    ]);
  });

  it('the words of slides are screened with the caption, and can hold the post', async () => {
    const author = await insertUser(getTestDb(), { newAccount: true });
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: null,
    });
    await insertPostMedia(getTestDb(), { postId: post.id, slide: slideDesign('First slide') });
    await insertPostMedia(getTestDb(), { postId: post.id });
    const second = { ...slideDesign('x'), boxes: [slideSticker('A sticker')] };
    await insertPostMedia(getTestDb(), { postId: post.id, slide: second });
    const text = 'First slide\nA sticker';
    const ai = allowing();
    ai.scriptText(text, 'hold:threat');
    await screen({ kind: 'caption', targetId: post.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([
      { type: 'text', kind: 'caption', text, parentCaption: null },
    ]);
    expect((await postRow(post.id)).status).toBe('held');
    expect((await flagsOn(post.id)).map((flag) => flag.label)).toEqual(['threat']);
    // The reply's context is what its post says.
    const comment = await youngComment(post, author);
    const replies = allowing();
    await screen({ kind: 'comment', targetId: comment.id, reason: 'new_account' }, { ai: replies });
    expect(replies.screenRequests).toMatchObject([{ parentCaption: text }]);
  });

  it('the parent caption is sent as context', async () => {
    const owner = await insertUser(getTestDb());
    const post = await insertPost(getTestDb(), { authorId: owner.id });
    const author = await insertUser(getTestDb(), { newAccount: true });
    const comment = await youngComment(post, author);
    const ai = allowing();
    await screen({ kind: 'comment', targetId: comment.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([
      { type: 'text', kind: 'comment', text: comment.body, parentCaption: post.caption },
    ]);
    const sent = JSON.stringify(ai.screenRequests);
    for (const value of [
      comment.id,
      post.id,
      author.id,
      owner.id,
      author.handle,
      owner.handle,
      author.email,
      owner.email,
      author.name,
      owner.name,
    ]) {
      expect(sent).not.toContain(String(value));
    }
  });

  it('an invalid verdict counts as no verdict', async () => {
    const ai = new FakeAi({ defaultOutcome: 'hold:none' });
    const keyword = await keywordComment();
    const young = await youngComment();
    await screen({ kind: 'comment', targetId: keyword.id, reason: 'keyword' }, { ai });
    await screen({ kind: 'comment', targetId: young.id, reason: 'new_account' }, { ai });
    expect(await commentRow(keyword.id)).toMatchObject({ status: 'held', aiScreenStatus: 'error' });
    expect(await commentRow(young.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await flagsOn(young.id)).toEqual([]);
  });

  it('no key', async () => {
    const keyword = await keywordComment();
    const young = await youngComment();
    await screen({ kind: 'comment', targetId: keyword.id, reason: 'keyword' }, { ai: null });
    await screen({ kind: 'comment', targetId: young.id, reason: 'new_account' }, { ai: null });
    expect(await commentRow(keyword.id)).toMatchObject({ status: 'held', aiScreenStatus: 'error' });
    expect(await commentRow(young.id)).toMatchObject({ status: 'live', aiScreenStatus: 'error' });
    expect(await spendRows()).toEqual([]);
  });

  it('spend is booked with the verdict', async () => {
    const comment = await youngComment();
    const bio = await insertUser(getTestDb(), { bio: 'Fixture bio', bioHeld: true });
    const ai = allowing();
    await screen({ kind: 'comment', targetId: comment.id, reason: 'new_account' }, { ai });
    await screen({ kind: 'bio', targetId: bio.id, reason: 'new_account' }, { ai });
    const answer = await fakeAnswer('allow');
    const usage = answer.usage;
    expect(usage).not.toBeNull();
    const inputTokens =
      (usage?.inputTokens ?? 0) +
      (usage?.cacheWrite5mTokens ?? 0) +
      (usage?.cacheWrite1hTokens ?? 0) +
      (usage?.cacheReadTokens ?? 0);
    const rows = await spendRows();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.targetType === 'comment')).toMatchObject({
      kind: 'text_screen',
      targetId: comment.id,
      model: ai.model,
      costMicroUsd: answer.costMicroUsd,
      inputTokens,
      outputTokens: usage?.outputTokens,
      settledAt: expect.any(Date) as Date,
    });
    expect(rows.find((row) => row.targetType === 'user')).toMatchObject({
      kind: 'text_screen',
      targetId: null,
      settledAt: expect.any(Date) as Date,
    });
    expect(await userRow(bio.id)).toMatchObject({ bioHeld: false, bioAiScreenStatus: 'ok' });
  });

  it('a call that goes over to the second key stays one row of the one budget', async () => {
    const keys = ['fixture-screening-key-1', 'fixture-screening-key-2'] as const;
    const empty = new Set<string>([keys[0]]);
    const asked: number[] = [];
    const ai = createScreeningClient({
      apiKey: keys[0],
      secondApiKey: keys[1],
      userAgent: 'fixture',
      fetch: (_input, init) => {
        const key = (new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', '');
        asked.push(key === keys[0] ? 1 : 2);
        const refused = empty.has(key);
        const body = refused
          ? {
              type: 'error',
              error: {
                type: 'invalid_request_error',
                message: 'Your credit balance is too low to access the Anthropic API.',
              },
            }
          : {
              id: 'msg_fixture',
              type: 'message',
              role: 'assistant',
              model: 'claude-haiku-5-5',
              content: [
                {
                  type: 'text',
                  text: '{"decision":"allow","category":"none","reason":"Fixture."}',
                },
              ],
              stop_reason: 'end_turn',
              stop_sequence: null,
              usage: { input_tokens: 300, output_tokens: 50 },
            };
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status: refused ? 400 : 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      },
    });

    const first = await youngComment();
    await screen({ kind: 'comment', targetId: first.id, reason: 'new_account' }, { ai });
    expect(asked).toEqual([1, 2]);
    expect(await commentRow(first.id)).toMatchObject({ status: 'live', aiScreenStatus: 'ok' });
    const spend = await spendRows();
    expect(spend).toEqual([
      expect.objectContaining({
        kind: 'text_screen',
        targetId: first.id,
        inputTokens: 300,
        outputTokens: 50,
        settledAt: expect.any(Date) as Date,
      }),
    ]);
    expect(spend[0]?.costMicroUsd).toBeGreaterThan(0);

    // Both out of money: the keyword decision stands and the call costs nothing.
    empty.add(keys[1]);
    const held = await keywordComment();
    await screen({ kind: 'comment', targetId: held.id, reason: 'keyword' }, { ai });
    expect(asked).toEqual([1, 2, 2]);
    expect(await commentRow(held.id)).toMatchObject({ status: 'held', aiScreenStatus: 'budget' });
    const rows = await spendRows();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.targetId === held.id)).toMatchObject({ costMicroUsd: 0 });
  });

  it('is idempotent', async () => {
    const comment = await youngComment();
    const ai = new FakeAi({ defaultOutcome: 'hold:harassment' });
    const payload = { kind: 'comment', targetId: comment.id, reason: 'new_account' } as const;
    expect((await screen(payload, { ai })).outcome).toBe('completed');
    const row = await commentRow(comment.id);
    const flags = await flagsOn(comment.id);
    const spend = await spendRows();
    expect((await screen(payload, { ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toHaveLength(1);
    expect(await commentRow(comment.id)).toEqual(row);
    expect(await flagsOn(comment.id)).toEqual(flags);
    expect(await spendRows()).toEqual(spend);
  });

  it('a reserved row is settled once on a retry', async () => {
    const comment = await youngComment();
    const ai = allowing();
    const payload = { kind: 'comment', targetId: comment.id, reason: 'new_account' } as const;
    expect((await screen(payload, { ai })).outcome).toBe('completed');
    expect((await screen(payload, { ai })).outcome).toBe('completed');
    expect(ai.screenRequests).toHaveLength(1);
    const rows = await spendRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.settledAt).toBeInstanceOf(Date);
    expect(events('moderate.skipped').map((line) => line.reason)).toEqual(['screened']);
  });

  it('the budget refuses past the share', async () => {
    const comment = await youngComment();
    const ai = allowing();
    const reservation = ai.reserveMicroUsd({
      kind: 'comment',
      text: comment.body,
      parentCaption: 'Fixture caption',
    });
    // One micro-dollar short of this call's reservation: at the Haiku card a short comment reserves
    // well under a cent, so a fixed one-cent budget would let the call through.
    expect(reservation).toBeGreaterThan(1);
    await screen(
      { kind: 'comment', targetId: comment.id, reason: 'new_account' },
      { ai, env: { aiBudgetMicroUsd: reservation - 1 } },
    );
    expect(ai.screenRequests).toEqual([]);
    expect(await commentRow(comment.id)).toMatchObject({
      status: 'live',
      aiScreenStatus: 'budget',
    });
    expect(await spendRows()).toEqual([]);
  });

  it('a comment released after the timeout and then held by a late verdict loses its count', async () => {
    const post = await insertPost(getTestDb());
    const comment = await youngComment(post);
    await runJob(moderateRelease, { kind: 'comment', targetId: comment.id });
    expect((await postRow(post.id)).commentCount).toBe(1);

    await screen(
      { kind: 'comment', targetId: comment.id, reason: 'new_account' },
      { ai: new FakeAi({ defaultOutcome: 'hold:harassment' }) },
    );
    expect(await commentRow(comment.id)).toMatchObject({ status: 'held', aiScreenStatus: 'ok' });
    expect((await postRow(post.id)).commentCount).toBe(0);
  });

  it("a live repost held by a report verdict lowers the original's counters", async () => {
    const original = await insertPost(getTestDb());
    const repost = await insertRepost(getTestDb(), {
      original,
      caption: `Fixture note ${marker()}`,
    });
    expect((await postRow(original.id)).repostCount).toBe(1);
    await screen(
      { kind: 'caption', targetId: repost.id, reason: 'report' },
      { ai: new FakeAi({ defaultOutcome: 'hold:harassment' }) },
    );
    expect(await postRow(repost.id)).toMatchObject({ status: 'held', aiScreenStatus: 'ok' });
    const after = await postRow(original.id);
    expect([after.repostCount, after.rankedRepostCount]).toEqual([0, 0]);
  });

  it("a reported live repost held by the screen lowers the original's counters", async () => {
    const original = await insertPost(getTestDb());
    // Two established reposters: the held one gives back exactly its own +1 on both counters.
    const kept = await insertRepost(getTestDb(), { original });
    const reported = await insertRepost(getTestDb(), {
      original,
      caption: `Fixture note ${marker()}`,
    });
    const before = await postRow(original.id);
    expect([before.repostCount, before.rankedRepostCount]).toEqual([2, 2]);
    await screen(
      { kind: 'caption', targetId: reported.id, reason: 'report' },
      { ai: new FakeAi({ defaultOutcome: 'hold:threat' }) },
    );
    expect((await postRow(reported.id)).status).toBe('held');
    expect((await postRow(kept.id)).status).toBe('live');
    const after = await postRow(original.id);
    expect([after.repostCount, after.rankedRepostCount]).toEqual([1, 1]);
  });

  it('a stale verdict changes nothing', async () => {
    const comment = await keywordComment();
    // An admin resolves the keyword flag while the call is out.
    class AdminFirst extends FakeAi {
      override async screenText(
        input: ScreenTextInput,
        options: { signal: AbortSignal },
      ): Promise<ScreenResult> {
        await getTestDb()
          .update(moderationFlags)
          .set({ resolvedAt: new Date(), resolution: 'released' })
          .where(eq(moderationFlags.targetId, comment.id));
        return super.screenText(input, options);
      }
    }
    const ai = new AdminFirst({ defaultOutcome: 'hold:threat' });
    await screen({ kind: 'comment', targetId: comment.id, reason: 'keyword' }, { ai });
    expect(ai.screenRequests).toHaveLength(1);
    expect(await commentRow(comment.id)).toMatchObject({ status: 'pending', aiScreenStatus: null });
    expect((await flagsOn(comment.id)).map((flag) => flag.source)).toEqual(['keyword']);
    const [row] = await spendRows();
    expect(row?.settledAt).toBeInstanceOf(Date);
    expect(row?.costMicroUsd).toBe((await fakeAnswer('hold:threat')).costMicroUsd);
    expect(events('moderate.stale')).toHaveLength(1);
  });

  it('the text never reaches a log', async () => {
    const author = await insertUser(getTestDb(), {
      newAccount: true,
      bio: `Fixture bio ${marker()}`,
      bioHeld: true,
    });
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: `Fixture caption ${marker()}`,
    });
    const comment = await youngComment(post, author);
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    ai.scriptText(comment.body, 'hold:doxxing');
    for (const payload of [
      { kind: 'caption', targetId: post.id, reason: 'new_account' },
      { kind: 'comment', targetId: comment.id, reason: 'new_account' },
      { kind: 'bio', targetId: author.id, reason: 'new_account' },
    ] as const) {
      expect((await screen(payload, { ai })).outcome).toBe('completed');
    }
    expect(ai.screenRequests).toHaveLength(3);
    expect(events('moderate.done')).toHaveLength(3);
    const logged = captureLogs().lines.map((line) => line.raw);
    for (const text of [marker(), 'fixture: doxxing', 'fixture: no rule broken', author.id]) {
      expect(
        logged.some((line) => line.includes(text)),
        text,
      ).toBe(false);
    }
    const alerts = await getTestDb().execute(
      sql`select data from pgboss.job where name = 'ops.alert'`,
      'objects',
    );
    expect(JSON.stringify(alerts)).not.toContain(marker());
  });

  it('skips an item that is gone', async () => {
    const removed = await insertComment(getTestDb(), { status: 'removed' });
    const failed = await insertPost(getTestDb(), { status: 'failed' });
    const ai = allowing();
    await screen({ kind: 'comment', targetId: removed.id, reason: 'keyword' }, { ai });
    await screen({ kind: 'caption', targetId: failed.id, reason: 'new_account' }, { ai });
    expect(ai.screenRequests).toEqual([]);
    expect(events('moderate.skipped').map((line) => line.reason)).toEqual(['gone', 'gone']);
  });
});

import { BRAND, CandidacyNewsSchema, SuspendedReasonSchema, createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderGroupActivePush, renderWaitingPush } from './chats.ts';
import { renderPush } from './render.ts';
import type { PushOfficeFacts, PushRow, RenderedPush } from './render.ts';

const t = createI18n({ lng: 'en' }).t;
const NOW = new Date('2027-03-01T15:00:00Z');
const ctx = { t, now: NOW };

// Fixture offices in the fixture state ZZ.
const TREASURER: PushOfficeFacts = {
  id: '0190a000-0000-7000-8000-000000000001',
  slug: 'zz-fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  timezone: 'America/New_York',
};
const CLERK: PushOfficeFacts = {
  id: '0190a000-0000-7000-8000-000000000002',
  slug: 'zz-fixture-county-clerk',
  title: 'Fixture County Clerk',
  timezone: 'America/New_York',
};
const ELECTION_ID = '0190a000-0000-7000-8000-0000000000e1';
const ACTOR_A = '0190a000-0000-7000-8000-0000000000a1';
const ACTOR_B = '0190a000-0000-7000-8000-0000000000b1';
const ACTOR_C = '0190a000-0000-7000-8000-0000000000c1';
const RUN_ID = '0190a000-0000-7000-8000-0000000000d1';

let rowNumber = 0;
function rowId(): string {
  rowNumber += 1;
  return `0190a000-0000-7000-8000-${String(rowNumber).padStart(12, '0')}`;
}

function declaration(
  actor: 'a' | 'b' | 'c',
  office: PushOfficeFacts = TREASURER,
  generic = false,
): Extract<PushRow, { type: 'public_declaration' }> {
  const actorId = { a: ACTOR_A, b: ACTOR_B, c: ACTOR_C }[actor];
  return {
    type: 'public_declaration',
    id: rowId(),
    actorId,
    actorHandle: `test_${actor}`,
    office,
    declared: true,
    generic,
  };
}

function reminder(
  overrides: Partial<Extract<PushRow, { type: 'deadline_reminder' }>> = {},
): Extract<PushRow, { type: 'deadline_reminder' }> {
  return {
    type: 'deadline_reminder',
    id: rowId(),
    electionId: ELECTION_ID,
    runId: RUN_ID,
    closesOn: '2027-03-05',
    unsettled: false,
    secondsLeft: 86_400,
    office: TREASURER,
    declared: true,
    generic: false,
    ...overrides,
  };
}

function changed(generic = false): Extract<PushRow, { type: 'deadline_changed' }> {
  return { type: 'deadline_changed', id: rowId(), runId: RUN_ID, office: TREASURER, generic };
}

function ends(
  overrides: Partial<Extract<PushRow, { type: 'government_ends' }>> = {},
): Extract<PushRow, { type: 'government_ends' }> {
  return {
    type: 'government_ends',
    id: rowId(),
    runId: RUN_ID,
    endsOn: '2027-12-31',
    office: TREASURER,
    generic: false,
    ...overrides,
  };
}

function strings(push: RenderedPush): string {
  return JSON.stringify(push);
}

describe('renderPush', () => {
  it('a public declaration names the office', () => {
    const row = declaration('a');
    const push = renderPush([row], ctx);
    expect(push.body).toBe(
      "@test_a says they're running for Fixture County Treasurer. Not verified.",
    );
    expect(push.title).toBeNull();
    expect(push.data).toEqual({
      url: '/office/zz-fixture-county-treasurer',
      nid: row.id,
      t: 'public_declaration',
    });
    expect(Object.keys(push.data).sort()).toEqual(['nid', 't', 'url']);
    expect(push.ttl).toBe(3_600);
    expect(push.priority).toBe('normal');
    expect(push.channelId).toBe('civic');
    expect(push.collapseId).toBe('n:public_declaration');
    expect(push.sound).toBe('default');
  });

  it('two declarers of one office are grouped', () => {
    const newest = declaration('a');
    const two = renderPush([newest, declaration('b')], ctx);
    expect(two.body).toBe(
      "@test_a and 1 other person say they're running for Fixture County Treasurer. Not verified.",
    );
    expect(two.data).toEqual({
      url: '/office/zz-fixture-county-treasurer',
      nid: newest.id,
      t: 'public_declaration',
    });
    const three = renderPush([declaration('a'), declaration('b'), declaration('c')], ctx);
    expect(three.body).toBe(
      "@test_a and 2 other people say they're running for Fixture County Treasurer. Not verified.",
    );
    // A second row from the same actor is not another person.
    const repeat = renderPush([declaration('a'), declaration('a')], ctx);
    expect(repeat.body).toBe(
      "@test_a says they're running for Fixture County Treasurer. Not verified.",
    );
  });

  it('declarations on several offices are summed up', () => {
    const newest = declaration('a', CLERK);
    const many = renderPush([newest, declaration('b', TREASURER)], ctx);
    expect(many.body).toBe(
      "@test_a and 1 other person say they're running for offices you follow. Not verified.",
    );
    expect(many.data).toEqual({ url: '/activity', nid: newest.id, t: 'public_declaration' });
    expect(many.title).toBeNull();
    const more = renderPush(
      [declaration('a', CLERK), declaration('b', TREASURER), declaration('c', TREASURER)],
      ctx,
    );
    expect(more.body).toBe(
      "@test_a and 2 other people say they're running for offices you follow. Not verified.",
    );

    const oneActor = declaration('a', CLERK);
    const alone = renderPush([oneActor, declaration('a', TREASURER)], ctx);
    expect(alone.body).toBe("@test_a says they're running for Fixture County Clerk. Not verified.");
    expect(alone.data).toEqual({
      url: '/office/zz-fixture-county-clerk',
      nid: oneActor.id,
      t: 'public_declaration',
    });
  });

  it('a private declaration is generic', () => {
    const generic = "Someone says they're running for an office you're running for. Not verified.";
    const single = renderPush([declaration('a', TREASURER, true)], ctx);
    const grouped = renderPush(
      [declaration('a', TREASURER, true), declaration('b', TREASURER, true)],
      ctx,
    );
    for (const push of [single, grouped]) {
      expect(push.body).toBe(generic);
      expect(push.data.url).toBe('/profile');
      for (const text of [push.body, JSON.stringify(push.data), push.collapseId]) {
        expect(text).not.toContain(TREASURER.title);
        expect(text).not.toContain(TREASURER.slug);
      }
    }
  });

  it("reminders count days in the office's zone", () => {
    const at = (iso: string): RenderedPush => renderPush([reminder()], { t, now: new Date(iso) });
    expect(at('2027-03-04T04:59:59Z').body).toBe('Filing closes in 2 days.');
    expect(at('2027-03-04T05:00:00Z').body).toBe('Filing closes in 1 day.');
    expect(at('2027-03-05T05:00:00Z').body).toBe('Filing closes today.');
    const push = at('2027-03-04T05:00:00Z');
    expect(push.title).toBe(TREASURER.title);
    expect(push.collapseId).toBe(`n:deadline:${RUN_ID}:2027-03-05`);
    // Another track's day is another notification on the device; the store takes 64 bytes.
    expect(renderPush([reminder({ closesOn: '2027-03-09' })], ctx).collapseId).toBe(
      `n:deadline:${RUN_ID}:2027-03-09`,
    );
    // Someone who never ran for the office has no run to name, and the push names the office.
    const unsettled = renderPush([reminder({ unsettled: true })], ctx);
    expect(unsettled).toMatchObject({
      title: TREASURER.title,
      body: 'The filing day is not settled. Ask the election office before you plan.',
    });
    expect(renderPush([reminder({ unsettled: true, generic: true })], ctx)).toMatchObject({
      title: null,
      body: "The filing day for an office you're running for is not settled. Ask the election office before you plan.",
    });
    expect(renderPush([reminder({ runId: null })], ctx).collapseId).toBe(
      `n:deadline:${ELECTION_ID}:2027-03-05`,
    );
    expect(Buffer.byteLength(push.collapseId)).toBeLessThanOrEqual(64);
    expect(push.channelId).toBe('deadlines');
    expect(push.ttl).toBe(86_400);
    expect(push.priority).toBe('normal');
    expect(push.data.t).toBe('deadline_reminder');
  });

  it('a reminder is kept no longer than until the closing minute, nor longer than a day', () => {
    const ttlOf = (secondsLeft: number) => renderPush([reminder({ secondsLeft })], ctx).ttl;
    expect([ttlOf(1), ttlOf(3_600), ttlOf(90_000)]).toEqual([1, 3_600, 86_400]);
  });

  it('after a private run a nameless push says nothing of running (D-1172)', () => {
    const after = { declared: false, generic: true };
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    const pushes = [
      renderPush([{ ...declaration('a'), ...after }], ctx),
      renderPush([reminder(after)], now),
      renderPush([reminder(after)], { t, now: new Date('2027-03-05T12:00:00Z') }),
    ];
    expect(pushes.map((push) => push.body)).toEqual([
      "Someone says they're running for one of your offices. Not verified.",
      'A filing deadline for one of your offices is in 1 day.',
      'A filing deadline for one of your offices is today.',
    ]);
    for (const push of pushes) {
      expect(push.title).toBeNull();
      expect(push.data.url).toBe('/profile');
      for (const secret of [TREASURER.title, TREASURER.slug, TREASURER.id, ELECTION_ID]) {
        expect(strings(push)).not.toContain(secret);
      }
    }
  });

  it('a reminder links to the run plan only for a declarer', () => {
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    expect(renderPush([reminder({ declared: true })], now).data.url).toBe(
      '/office/zz-fixture-county-treasurer/run',
    );
    expect(renderPush([reminder({ declared: false })], now).data.url).toBe(
      '/office/zz-fixture-county-treasurer',
    );
    const generic = renderPush([reminder({ generic: true })], now);
    expect(generic.data.url).toBe('/profile');
    expect(generic.body).toBe("A filing deadline for an office you're running for is in 1 day.");
    expect(
      renderPush([reminder({ generic: true })], { t, now: new Date('2027-03-04T04:00:00Z') }).body,
    ).toBe("A filing deadline for an office you're running for is in 2 days.");
    expect(
      renderPush([reminder({ generic: true })], { t, now: new Date('2027-03-05T12:00:00Z') }).body,
    ).toBe("A filing deadline for an office you're running for is today.");
    expect(strings(generic)).not.toContain(TREASURER.title);
    expect(strings(generic)).not.toContain(TREASURER.slug);
  });

  it('a past deadline is refused', () => {
    expect(() => renderPush([reminder({ closesOn: '2027-02-28' })], ctx)).toThrow(RangeError);
  });

  it('a changed deadline is urgent', () => {
    const row = changed();
    const push = renderPush([row], ctx);
    expect(push.title).toBe(TREASURER.title);
    expect(push.body).toBe('The filing details changed. Check your run plan.');
    expect(push.priority).toBe('high');
    expect(push.ttl).toBe(604_800);
    expect(push.channelId).toBe('deadlines');
    expect(push.data).toEqual({
      url: '/office/zz-fixture-county-treasurer/run',
      nid: row.id,
      t: 'deadline_changed',
    });
    expect(push.collapseId).toBe(`n:deadline_changed:${RUN_ID}`);
    const generic = renderPush([changed(true)], ctx);
    expect(generic.body).toBe(
      "Filing details changed for an office you're running for. Check your run plan.",
    );
    expect(generic.data.url).toBe('/profile');
    expect(generic.title).toBeNull();
    expect(generic.body).not.toContain(TREASURER.title);
  });

  it('the end of a government names the office and its day, and opens the run plan', () => {
    const row = ends();
    const push = renderPush([row], ctx);
    expect(push.title).toBe(TREASURER.title);
    expect(push.body).toBe(
      'This government ends on December 31, 2027. No later election will be held.',
    );
    expect(push.data).toEqual({
      url: '/office/zz-fixture-county-treasurer/run',
      nid: row.id,
      t: 'government_ends',
    });
    expect(push).toMatchObject({
      priority: 'high',
      ttl: 604_800,
      channelId: 'deadlines',
      collapseId: `n:government_ends:${RUN_ID}`,
    });
    // From the last day on, which starts in the zone of the office.
    const last = new Date('2027-12-31T05:00:00Z');
    expect(renderPush([ends()], { ...ctx, now: last }).body).toBe(
      'This government ended on December 31, 2027. No one can run for this office.',
    );
    const before = new Date('2027-12-31T04:59:00Z');
    expect(renderPush([ends()], { ...ctx, now: before }).body).toContain(' ends on ');
  });

  it('the end of a government names no office or day for a private run', () => {
    const push = renderPush([ends({ generic: true })], ctx);
    expect(push.body).toBe(
      "The government of an office you're running for has an end date. Check your run plan.",
    );
    expect(push.data.url).toBe('/profile');
    expect(strings(push)).not.toContain(TREASURER.title);
    expect(strings(push)).not.toContain('2027');
  });

  it('the export notice opens settings', () => {
    const id = rowId();
    const push = renderPush(
      [
        {
          type: 'account_notice',
          id,
          notice: 'export_ready',
          subjectType: 'export',
          suspendedReason: null,
          person: null,
          roomName: null,
        },
      ],
      ctx,
    );
    expect(push.body).toBe('Your data export is ready. Download it from Settings within 24 hours.');
    expect(push.title).toBeNull();
    expect(push.data).toEqual({ url: '/settings', nid: id, t: 'account_notice' });
    expect(push.channelId).toBe('account');
    expect(push.collapseId).toBe('n:account:export_ready');
    expect(push.ttl).toBe(86_400);
  });

  it('no ballot line or party reaches a push', () => {
    const office: PushOfficeFacts = { ...TREASURER, title: 'Fixture Office' };
    // The recipient's ballot line travels beside the row; the renderer must not copy it anywhere.
    const recipient = { ballotLine: 'party:fixturepartyx' };
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    const rows: PushRow[][] = [
      [{ ...declaration('a', office), ...recipient }],
      [
        { ...declaration('a', office), ...recipient },
        { ...declaration('b', office), ...recipient },
      ],
      [{ ...reminder({ office }), ...recipient }],
      [{ ...reminder({ office, generic: true }), ...recipient }],
      [{ ...changed(), office, ...recipient }],
    ];
    for (const group of rows) {
      expect(strings(renderPush(group, now))).not.toContain('fixturepartyx');
    }
  });

  it('stays within the push size limit', () => {
    const office: PushOfficeFacts = { ...TREASURER, title: 'F'.repeat(200) };
    const to = `ExponentPushToken[${'x'.repeat(181)}]`;
    expect(to).toHaveLength(200);
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    for (const push of [
      renderPush([declaration('a', office), declaration('b', office)], now),
      renderPush([reminder({ office })], now),
      renderPush([{ ...changed(), office }], now),
    ]) {
      expect(Buffer.byteLength(JSON.stringify({ to, ...push }), 'utf8')).toBeLessThan(4_096);
    }
  });

  it('rows of two types are refused', () => {
    expect(() => renderPush([declaration('a'), changed()], ctx)).toThrow(RangeError);
    expect(() => renderPush([changed(), declaration('a')], ctx)).toThrow(RangeError);
    expect(() => renderPush([], ctx)).toThrow(RangeError);
    expect(() => renderPush([changed(), changed()], ctx)).toThrow(RangeError);
    expect(() => renderPush([reminder(), reminder()], ctx)).toThrow(RangeError);
  });
});

const POST_A = '0190a000-0000-7000-8000-0000000000f1';
const POST_B = '0190a000-0000-7000-8000-0000000000f2';
const RECIPIENT = '0190a000-0000-7000-8000-0000000000d1';
const SUPPORT = 'support@example.test';

type SocialType = 'like' | 'comment' | 'reply' | 'repost' | 'tag';

function social(
  type: SocialType,
  actor: 'a' | 'b' | 'c',
  postId: string = POST_A,
): Extract<PushRow, { type: SocialType }> {
  const actorId = { a: ACTOR_A, b: ACTOR_B, c: ACTOR_C }[actor];
  const groupKeys = {
    like: `like:${postId}`,
    comment: `comment:${postId}`,
    reply: `reply:${postId}`,
    repost: `repost:${postId}`,
    tag: 'tag',
  };
  return {
    type,
    id: rowId(),
    actorId,
    actorHandle: `test_${actor}`,
    postId,
    groupKey: groupKeys[type],
  };
}

function follow(actor: 'a' | 'b' | 'c'): Extract<PushRow, { type: 'follow' }> {
  const actorId = { a: ACTOR_A, b: ACTOR_B, c: ACTOR_C }[actor];
  return {
    type: 'follow',
    id: rowId(),
    actorId,
    actorHandle: `test_${actor}`,
    groupKey: `follow:${RECIPIENT}`,
  };
}

function notice(
  kind: Extract<PushRow, { type: 'account_notice' }>['notice'],
  subjectType: Extract<PushRow, { type: 'account_notice' }>['subjectType'] = 'user',
  suspendedReason: Extract<PushRow, { type: 'account_notice' }>['suspendedReason'] = null,
): Extract<PushRow, { type: 'account_notice' }> {
  return {
    type: 'account_notice',
    id: rowId(),
    notice: kind,
    subjectType,
    suspendedReason,
    person: null,
    roomName: null,
  };
}

const SOCIAL_DELIVERY = {
  title: null,
  ttl: 3_600,
  priority: 'normal',
  channelId: 'social',
  sound: 'default',
};

describe('renderPush, social types', () => {
  const sentences = {
    like: {
      single: '@test_c liked your post.',
      one: '@test_c and 1 other person liked your post.',
      other: '@test_c and 2 other people liked your post.',
      manyOne: '@test_c and 1 other person liked your posts.',
      manyOther: '@test_c and 2 other people liked your posts.',
    },
    comment: {
      single: '@test_c commented on your post.',
      one: '@test_c and 1 other person commented on your post.',
      other: '@test_c and 2 other people commented on your post.',
      manyOne: '@test_c and 1 other person commented on your posts.',
      manyOther: '@test_c and 2 other people commented on your posts.',
    },
    reply: {
      single: '@test_c replied to your comment.',
      one: '@test_c and 1 other person replied to your comment.',
      other: '@test_c and 2 other people replied to your comment.',
      manyOne: '@test_c and 1 other person replied to your comments.',
      manyOther: '@test_c and 2 other people replied to your comments.',
    },
    repost: {
      single: '@test_c reposted your post.',
      one: '@test_c and 1 other person reposted your post.',
      other: '@test_c and 2 other people reposted your post.',
      manyOne: '@test_c and 1 other person reposted your posts.',
      manyOther: '@test_c and 2 other people reposted your posts.',
    },
  } as const;

  for (const type of ['like', 'comment', 'reply', 'repost'] as const) {
    it(`${type}: one row, one group and several groups`, () => {
      const single = social(type, 'c');
      const push = renderPush([single], ctx);
      expect(push).toEqual({
        ...SOCIAL_DELIVERY,
        body: sentences[type].single,
        data: { url: `/p/${POST_A}`, nid: single.id, t: type },
        collapseId: `n:${type}`,
      });
      // The same actor twice is still one person.
      expect(renderPush([social(type, 'c'), social(type, 'c')], ctx).body).toBe(
        sentences[type].single,
      );
      const two = [social(type, 'c'), social(type, 'b'), social(type, 'c')];
      expect(renderPush(two, ctx).body).toBe(sentences[type].one);
      const three = [social(type, 'c'), social(type, 'b'), social(type, 'a')];
      expect(renderPush(three, ctx).body).toBe(sentences[type].other);
      const newest = social(type, 'c', POST_B);
      const many = renderPush([newest, social(type, 'b')], ctx);
      expect(many.body).toBe(sentences[type].manyOne);
      // The link is the newest row's post.
      expect(many.data).toEqual({ url: `/p/${POST_B}`, nid: newest.id, t: type });
      expect(
        renderPush([social(type, 'c', POST_B), social(type, 'b'), social(type, 'a')], ctx).body,
      ).toBe(sentences[type].manyOther);
    });
  }

  it('follow: one follower, then several, linking the newest follower', () => {
    const newest = follow('c');
    expect(renderPush([newest], ctx)).toEqual({
      ...SOCIAL_DELIVERY,
      body: '@test_c followed you.',
      data: { url: '/u/test_c', nid: newest.id, t: 'follow' },
      collapseId: 'n:follow',
    });
    expect(renderPush([follow('c'), follow('b')], ctx).body).toBe(
      '@test_c and 1 other person followed you.',
    );
    expect(renderPush([follow('c'), follow('b'), follow('a')], ctx).body).toBe(
      '@test_c and 2 other people followed you.',
    );
  });

  it('tag: one post, then several, in one group', () => {
    const newest = social('tag', 'c');
    expect(renderPush([newest], ctx)).toEqual({
      ...SOCIAL_DELIVERY,
      body: '@test_c tagged you in a post.',
      data: { url: `/p/${POST_A}`, nid: newest.id, t: 'tag' },
      collapseId: 'n:tag',
    });
    expect(renderPush([social('tag', 'c', POST_B), social('tag', 'b')], ctx).body).toBe(
      '@test_c and 1 other person tagged you in posts.',
    );
    expect(
      renderPush([social('tag', 'c'), social('tag', 'b'), social('tag', 'a', POST_B)], ctx).body,
    ).toBe('@test_c and 2 other people tagged you in posts.');
  });

  it('a report outcome uses the account channel', () => {
    const reportId = '0190a000-0000-7000-8000-0000000000e9';
    for (const [outcome, body] of [
      ['actioned', 'Thanks for your report. We took action on the content or the account.'],
      [
        'dismissed',
        'Thanks for your report. We reviewed it and found no break of the content policy.',
      ],
    ] as const) {
      const id = rowId();
      expect(renderPush([{ type: 'report_outcome', id, reportId, outcome }], ctx)).toEqual({
        title: null,
        body,
        data: { url: '/activity', nid: id, t: 'report_outcome' },
        ttl: 86_400,
        priority: 'normal',
        collapseId: `n:report:${reportId}`,
        channelId: 'account',
        sound: 'default',
      });
    }
  });

  it('the account notices of moderation', () => {
    const cases = [
      [notice('restored'), 'Your account has been restored.', '/settings', 'n:account:restored'],
      [
        notice('content_removed', 'post'),
        'We removed your post because it broke the content policy.',
        '/activity',
        'n:account:content_removed',
      ],
      [
        notice('content_removed', 'comment'),
        'We removed your comment because it broke the content policy.',
        '/activity',
        'n:account:content_removed',
      ],
      [
        notice('content_removed', 'declaration'),
        'We hid your public declaration from the office page.',
        '/activity',
        'n:account:content_removed',
      ],
      [
        { ...notice('content_removed', 'room'), roomName: 'Fixture canvassers' },
        'We removed a message of yours in Fixture canvassers.',
        '/activity',
        'n:account:content_removed',
      ],
      [
        notice('content_removed', 'room'),
        'We removed a message of yours in a chat.',
        '/activity',
        'n:account:content_removed',
      ],
      [
        notice('post_failed', 'post'),
        "Your post couldn't be processed. Try posting it again.",
        '/activity',
        'n:account:post_failed',
      ],
      [
        notice('profile_reset'),
        'We removed part of your profile because it broke the content policy. Check your profile.',
        '/profile',
        'n:account:profile_reset',
      ],
    ] as const;
    for (const [row, body, url, collapseId] of cases) {
      expect(renderPush([row], ctx)).toEqual({
        title: null,
        body,
        data: { url, nid: row.id, t: 'account_notice' },
        ttl: 86_400,
        priority: 'normal',
        collapseId,
        channelId: 'account',
        sound: 'default',
      });
    }
  });

  it('every reason has its suspended sentence', () => {
    const sentencesByReason = {
      content_policy: `Your account is suspended for breaking the content policy. To appeal, email ${SUPPORT}.`,
      spam: `Your account is suspended for spam. To appeal, email ${SUPPORT}.`,
      impersonation: `Your account is suspended for impersonation. To appeal, email ${SUPPORT}.`,
      copyright: `Your account is suspended after repeated copyright notices. To appeal, email ${SUPPORT}.`,
      under_18: `Your account is suspended because ${BRAND.displayName} is for adults only. To appeal, email ${SUPPORT}.`,
      legal: `Your account is suspended. To appeal, email ${SUPPORT}.`,
      other: `Your account is suspended. To appeal, email ${SUPPORT}.`,
    } as const;
    for (const reason of SuspendedReasonSchema.options) {
      const row = notice('suspended', 'user', reason);
      const push = renderPush([row], { ...ctx, supportEmail: SUPPORT });
      expect(push.body, reason).toBe(sentencesByReason[reason]);
      expect(push.data, reason).toEqual({ url: '/settings', nid: row.id, t: 'account_notice' });
      expect(push.collapseId).toBe('n:account:suspended');
    }
    // No reason reads as `other`.
    expect(renderPush([notice('suspended')], { ...ctx, supportEmail: SUPPORT }).body).toBe(
      sentencesByReason.other,
    );
  });

  it('a change of the ways to sign in opens the account settings', () => {
    const cases = [
      ['way_in_added', 'A way to sign in was added to your account.'],
      ['way_in_removed', 'A way to sign in was removed from your account.'],
      ['way_in_not_added', 'Your new way to sign in could not be added.'],
    ] as const;
    for (const [kind, sentence] of cases) {
      const row = notice(kind, 'user');
      expect(renderPush([row], { ...ctx, supportEmail: null })).toMatchObject({
        body: sentence,
        data: { url: '/settings/account', nid: row.id, t: 'account_notice' },
      });
    }
  });

  it('a sanction in a chat names the address to write to, and not the chat', () => {
    const cases = [
      ['chat_removed', 'You can no longer take part in one of your chats.'],
      ['chat_read_only', 'You can no longer write in one of your chats.'],
    ] as const;
    for (const [kind, sentence] of cases) {
      const row = notice(kind, 'room');
      expect(renderPush([row], { ...ctx, supportEmail: SUPPORT })).toMatchObject({
        title: null,
        body: `${sentence} To appeal, email ${SUPPORT}.`,
        data: { url: '/activity', nid: row.id, t: 'account_notice' },
        collapseId: `n:account:${kind}`,
      });
      expect(() => renderPush([row], { ...ctx, supportEmail: null })).toThrow(RangeError);
    }
  });

  it('a suspension is never rendered without the support address', () => {
    expect(() => renderPush([notice('suspended', 'user', 'spam')], ctx)).toThrow(RangeError);
    expect(() =>
      renderPush([notice('suspended', 'user', 'spam')], { ...ctx, supportEmail: null }),
    ).toThrow(RangeError);
  });

  it('data holds ids only for every new type', () => {
    const pushes = [
      renderPush([social('like', 'a')], ctx),
      renderPush([social('comment', 'a')], ctx),
      renderPush([social('reply', 'a')], ctx),
      renderPush([social('tag', 'a')], ctx),
      renderPush([follow('a')], ctx),
      renderPush(
        [{ type: 'report_outcome', id: rowId(), reportId: POST_A, outcome: 'dismissed' }],
        ctx,
      ),
      renderPush([notice('post_failed', 'post')], ctx),
    ];
    for (const push of pushes) {
      expect(Object.keys(push.data).sort()).toEqual(['nid', 't', 'url']);
      expect(push.title).toBeNull();
    }
  });

  it('social rows of two types are refused', () => {
    expect(() => renderPush([social('like', 'a'), social('comment', 'b')], ctx)).toThrow(
      RangeError,
    );
  });
});

describe('renderPush, filings', () => {
  function filing(
    office: PushOfficeFacts = TREASURER,
    overrides: Partial<Extract<PushRow, { type: 'new_filing' }>> = {},
  ): Extract<PushRow, { type: 'new_filing' }> {
    return {
      type: 'new_filing',
      id: rowId(),
      office,
      personSlug: 'fixture-filer-0a1b2c3d',
      personName: 'Fixture Filer',
      declared: true,
      generic: false,
      byOffice: true,
      ...overrides,
    };
  }

  function prompt(generic = false): Extract<PushRow, { type: 'claim_prompt' }> {
    return {
      type: 'claim_prompt',
      id: rowId(),
      office: CLERK,
      personSlug: 'fixture-filer-0a1b2c3d',
      generic,
    };
  }

  it('one new filing names the person and the office and opens the person page', () => {
    const row = filing();
    const push = renderPush([row], ctx);
    expect(push.body).toBe('Fixture Filer filed for Fixture County Treasurer.');
    expect(push.title).toBeNull();
    expect(push.data).toEqual({ url: '/c/fixture-filer-0a1b2c3d', nid: row.id, t: 'new_filing' });
    expect(push).toMatchObject({
      ttl: 86_400,
      priority: 'normal',
      channelId: 'civic',
      collapseId: 'n:new_filing',
    });
  });

  it('new filings of one office are counted by rows', () => {
    const newest = filing(TREASURER, { personSlug: 'fixture-newest-0a1b2c3d' });
    expect(renderPush([newest, filing()], ctx).body).toBe(
      '2 people filed for Fixture County Treasurer.',
    );
    expect(renderPush([newest, filing()], ctx).data.url).toBe('/c/fixture-newest-0a1b2c3d');
  });

  it('new filings of several offices are summed up', () => {
    expect(renderPush([filing(), filing(CLERK)], ctx).body).toBe(
      '2 new filings in races you follow.',
    );
    expect(renderPush([filing(), filing(CLERK), filing()], ctx).body).toBe(
      '3 new filings in races you follow.',
    );
    // Only people are followed: no word of a race the reader never followed.
    const alone = { byOffice: false };
    expect(renderPush([filing(TREASURER, alone), filing(CLERK, alone)], ctx).body).toBe(
      '2 new filings by candidates you follow.',
    );
  });

  it('the one-row plural forms read from the catalog', () => {
    expect(t('notifications:newFiling.grouped', { count: 1, office: 'Fixture Office' })).toBe(
      '1 person filed for Fixture Office.',
    );
    expect(t('notifications:newFiling.pushMany', { count: 1 })).toBe(
      '1 new filing in races you follow.',
    );
  });

  it('a new filing about a private declaration is generic and opens the profile', () => {
    const push = renderPush([filing(TREASURER, { generic: true }), filing()], ctx);
    expect(push.body).toBe("Someone filed for an office you're running for.");
    expect(push.data.url).toBe('/profile');
    expect(strings(push)).not.toContain('Fixture County Treasurer');
    expect(strings(push)).not.toContain('fixture-filer');
    expect(strings(push)).not.toContain('Fixture Filer');
  });

  it('a new filing after a private run says nothing of running, also beside other rows', () => {
    const after = filing(TREASURER, { declared: false, generic: true });
    const mixed = [
      [after],
      [after, filing(CLERK, { generic: true })],
      [filing(CLERK, { declared: false }), after],
    ];
    for (const rows of mixed) {
      expect(renderPush(rows, ctx).body).toBe('Someone filed for one of your offices.');
    }
    // The rows that may be named do not change the words of the nameless ones.
    expect(
      renderPush([filing(CLERK, { declared: false }), filing(TREASURER, { generic: true })], ctx)
        .body,
    ).toBe("Someone filed for an office you're running for.");
  });

  it('the claim prompt asks "Is this you?" and collapses by its row, never the public candidacy', () => {
    const row = prompt();
    const push = renderPush([row], ctx);
    expect(push.body).toBe('Someone filed for Fixture County Clerk. Is this you?');
    expect(push.title).toBeNull();
    expect(push.data).toEqual({ url: '/c/fixture-filer-0a1b2c3d', nid: row.id, t: 'claim_prompt' });
    expect(push).toMatchObject({
      ttl: 86_400,
      priority: 'normal',
      channelId: 'civic',
      collapseId: `n:claim_prompt:${row.id}`,
    });
  });

  it('a claim prompt about a private declaration is generic and opens the profile', () => {
    const push = renderPush([prompt(true)], ctx);
    expect(push.body).toBe("Someone filed for an office you're running for. Is this you?");
    expect(push.data.url).toBe('/profile');
    expect(strings(push)).not.toContain('Fixture County Clerk');
  });

  it('claim prompts are never batched', () => {
    expect(() => renderPush([prompt(), prompt()], ctx)).toThrow(RangeError);
  });
});

describe('renderPush, changes of a candidacy', () => {
  function change(
    overrides: Partial<Extract<PushRow, { type: 'candidacy_changed' }>> = {},
  ): Extract<PushRow, { type: 'candidacy_changed' }> {
    return {
      type: 'candidacy_changed',
      id: rowId(),
      office: TREASURER,
      personSlug: 'fixture-filer-0a1b2c3d',
      personName: 'Fixture Filer',
      news: 'withdrawn',
      declared: false,
      generic: false,
      byOffice: false,
      ...overrides,
    };
  }

  it('each news has its one sentence', () => {
    const says = {
      qualified: 'Fixture Filer qualified as a candidate for Fixture County Treasurer.',
      on_ballot: 'Fixture Filer is on the ballot for Fixture County Treasurer.',
      advanced: 'Fixture Filer advanced in the race for Fixture County Treasurer.',
      withdrawn: 'Fixture Filer is no longer running for Fixture County Treasurer.',
      disqualified: 'Fixture Filer was disqualified from the race for Fixture County Treasurer.',
      again: 'Fixture Filer is a candidate for Fixture County Treasurer again.',
    } as const;
    for (const news of CandidacyNewsSchema.options) {
      expect(renderPush([change({ news })], ctx).body, news).toBe(says[news]);
    }
  });

  it('opens the person page, and its replace key names neither the office nor the person', () => {
    const row = change();
    const push = renderPush([row], ctx);
    expect(push.title).toBeNull();
    expect(push.data).toEqual({
      url: '/c/fixture-filer-0a1b2c3d',
      nid: row.id,
      t: 'candidacy_changed',
    });
    expect(push).toMatchObject({
      ttl: 86_400,
      priority: 'normal',
      channelId: 'civic',
      collapseId: 'n:candidacy_changed',
    });
  });

  it('several are counted, by the race whenever an office is among them', () => {
    const push = renderPush([change(), change({ office: CLERK }), change()], ctx);
    expect(push.body).toBe('3 updates about candidates you follow.');
    expect(push.data.url).toBe('/activity');
    expect(renderPush([change(), change({ byOffice: true })], ctx).body).toBe(
      '2 updates in races you follow.',
    );
  });

  it('a change in the race of a private run is nameless, also beside other rows', () => {
    const nameless = { byOffice: true, declared: true, generic: true };
    for (const rows of [
      [change(nameless)],
      [change({ office: CLERK }), change(nameless)],
      [change(nameless), change(nameless)],
    ]) {
      const push = renderPush(rows, ctx);
      expect(push.body).toBe("A candidate's status changed for an office you're running for.");
      expect(push.data.url).toBe('/profile');
      for (const word of ['Fixture', 'fixture', 'no longer', TREASURER.id, CLERK.id]) {
        expect(strings(push)).not.toContain(word);
      }
    }
    expect(renderPush([change({ ...nameless, declared: false })], ctx).body).toBe(
      "A candidate's status changed for one of your offices.",
    );
  });
});

describe('renderPush, registrations, votes and money', () => {
  const PERSON_A = '0190a000-0000-7000-8000-0000000000d1';
  const PERSON_B = '0190a000-0000-7000-8000-0000000000d2';
  // The words no alert may carry (D-356, D-948): a party, a stance or a direction, advice.
  // The catalog's neutral uses of "for": to run for an office, reports for a count of people.
  const FORBIDDEN =
    /\b(democrat\w*|republican\w*|party|parties|(?<!\b(run|running) )for(?! \d)|against|support\w*|oppos\w*|should|elect|defeat|endorse\w*)\b/i;

  function registration(
    overrides: Partial<Extract<PushRow, { type: 'new_registration' }>> = {},
  ): Extract<PushRow, { type: 'new_registration' }> {
    return {
      type: 'new_registration',
      id: rowId(),
      office: TREASURER,
      personSlug: 'fixture-registrant-0a1b2c3d',
      personName: 'Fixture Registrant',
      declared: true,
      generic: false,
      ...overrides,
    };
  }

  function voteRow(
    overrides: Partial<Extract<PushRow, { type: 'new_vote' }>> = {},
  ): Extract<PushRow, { type: 'new_vote' }> {
    return {
      type: 'new_vote',
      id: rowId(),
      office: TREASURER,
      personId: PERSON_A,
      personSlug: 'fixture-holder-0a1b2c3d',
      personName: 'Fixture Holder',
      voteDate: '2027-02-26',
      rollCallCount: 1,
      issueNames: [],
      vote: {
        option: 'yes',
        measureIdentifier: 'H.R. 12',
        measureTitle: 'Fixture Measure Act',
      },
      ...overrides,
    };
  }

  function moneyRow(
    overrides: Partial<Extract<PushRow, { type: 'new_money' }>> = {},
  ): Extract<PushRow, { type: 'new_money' }> {
    return {
      type: 'new_money',
      id: rowId(),
      office: TREASURER,
      personId: PERSON_A,
      personSlug: 'fixture-holder-0a1b2c3d',
      personName: 'Fixture Holder',
      totalReceiptsCents: 123_456_789,
      cycle: 2026,
      asOf: '2027-01-31',
      before: null,
      ...overrides,
    };
  }

  /** The sentence with the values a row brings removed, so only the catalog's words are tested. */
  function catalogWords(body: string, values: readonly string[]): string {
    return values.reduce((text, value) => text.split(value).join(' '), body);
  }

  it('one registration names the person and the office and opens the person page', () => {
    const row = registration();
    const push = renderPush([row], ctx);
    expect(push.body).toBe('Fixture Registrant registered to run for Fixture County Treasurer.');
    expect(push.data).toEqual({
      url: '/c/fixture-registrant-0a1b2c3d',
      nid: row.id,
      t: 'new_registration',
    });
    expect(push).toMatchObject({
      ttl: 86_400,
      priority: 'normal',
      channelId: 'civic',
      collapseId: 'n:new_registration',
    });
  });

  it('registrations of one office are counted; the plural forms read from the catalog', () => {
    const other = registration({ personSlug: 'fixture-second-0a1b2c3d' });
    expect(renderPush([registration(), other], ctx).body).toBe(
      '2 candidates registered to run for Fixture County Treasurer.',
    );
    // Two registrations of one person are one candidate.
    expect(renderPush([registration(), registration()], ctx).body).toBe(
      'Fixture Registrant registered to run for Fixture County Treasurer.',
    );
    // Rows of another office are not counted with the newest row's office.
    expect(renderPush([registration(), registration({ office: CLERK })], ctx).body).toBe(
      'Fixture Registrant registered to run for Fixture County Treasurer.',
    );
  });

  it('a registration about a private declaration is generic and opens the profile', () => {
    const push = renderPush([registration(), registration({ generic: true })], ctx);
    expect(push.body).toBe("Someone registered to run for an office you're running for.");
    expect(push.data.url).toBe('/profile');
    expect(strings(push)).not.toContain('Fixture County Treasurer');
    expect(strings(push)).not.toContain('Fixture Registrant');
  });

  it('a registration after a private run says nothing of running', () => {
    const push = renderPush([registration({ declared: false, generic: true })], ctx);
    expect(push.body).toBe('Someone registered to run for one of your offices.');
    expect(push.data.url).toBe('/profile');
    expect(strings(push)).not.toContain('Fixture Registrant');
  });

  it('one vote carries the recorded option, the measure and the date', () => {
    const row = voteRow();
    const push = renderPush([row], ctx);
    expect(push.body).toBe(
      'Fixture Holder voted yes on H.R. 12 "Fixture Measure Act". Fixture County Treasurer. Vote of Feb 26, 2027.',
    );
    expect(push.data).toEqual({
      url: '/c/fixture-holder-0a1b2c3d/record',
      nid: row.id,
      t: 'new_vote',
    });
    expect(push).toMatchObject({
      ttl: 86_400,
      priority: 'normal',
      channelId: 'civic',
      collapseId: `n:new_vote:${TREASURER.id}`,
    });
  });

  it('each recorded option has its sentence, and one with none is quoted', () => {
    const says = {
      yes: 'voted yes on',
      no: 'voted no on',
      present: 'voted present on',
      abstain: 'abstained on',
      absent: 'was absent from the vote on',
      excused: 'was excused from the vote on',
      not_voting: 'did not vote on',
      paired_yes: 'is recorded as "paired yes" on',
    } as const;
    for (const [option, words] of Object.entries(says)) {
      expect(renderPush([voteRow({ vote: { ...voteRow().vote, option } })], ctx).body, option).toBe(
        `Fixture Holder ${words} H.R. 12 "Fixture Measure Act". Fixture County Treasurer. Vote of Feb 26, 2027.`,
      );
    }
  });

  it('several votes carry the headline vote and their number, with the issues when chosen, and no day', () => {
    expect(renderPush([voteRow({ rollCallCount: 4 })], ctx).body).toBe(
      'Fixture Holder voted yes on H.R. 12 "Fixture Measure Act". Fixture County Treasurer. 3 more new votes.',
    );
    expect(
      renderPush(
        [
          voteRow({
            rollCallCount: 3,
            issueNames: ['Rent and housing', 'Utility bills', 'Climate', 'Wages'],
          }),
        ],
        ctx,
      ).body,
    ).toBe(
      'Fixture Holder voted yes on H.R. 12 "Fixture Measure Act". Fixture County Treasurer. 3 new votes in all, including on Rent and housing, Utility bills, and Climate.',
    );
  });

  it('votes of several officials are summed up and open Activity', () => {
    const one = renderPush([voteRow(), voteRow({ office: CLERK, personId: PERSON_B })], ctx);
    expect(one.body).toBe('New votes by 2 officials you follow.');
    expect(one.data.url).toBe('/activity');
  });

  it('rows of one office name the newest and count every vote of its holder', () => {
    const rows = [voteRow({ rollCallCount: 2 }), voteRow()];
    expect(renderPush(rows, ctx).body).toContain('2 more new votes.');
    // Two single votes, of one day or two, are two votes and no day.
    const two = renderPush([voteRow(), voteRow({ voteDate: '2027-02-25' })], ctx);
    expect(two.body).toContain('1 more new vote.');
    expect(two.body).not.toContain('2027');
    // The issues of all of them are named; another holder's votes are not counted as this one's.
    expect(
      renderPush(
        [
          voteRow({ issueNames: ['Climate'] }),
          voteRow({ issueNames: ['Climate', 'Wages'] }),
          voteRow({ personId: PERSON_B, issueNames: ['Schools'] }),
        ],
        ctx,
      ).body,
    ).toContain('2 new votes in all, including on Climate and Wages.');
  });

  it('a long measure title is cut to keep the push small', () => {
    const push = renderPush(
      [voteRow({ vote: { ...voteRow().vote, measureTitle: 'T'.repeat(500) } })],
      ctx,
    );
    expect(push.body).toContain(`"${'T'.repeat(119)}…"`);
    const to = `ExponentPushToken[${'x'.repeat(181)}]`;
    expect(Buffer.byteLength(JSON.stringify({ to, ...push }), 'utf8')).toBeLessThan(4_096);
  });

  it('certified results say the office and the day, and no winner, vote or money', () => {
    const row = {
      type: 'result_certified',
      id: rowId(),
      office: TREASURER,
      electionDate: '2026-11-03',
      summary: null,
    } as const;
    const push = renderPush([row], ctx);
    expect(push.title).toBe(TREASURER.title);
    expect(push.body).toBe('The results of the Nov 3, 2026 election are certified.');
    expect(push.data).toEqual({
      url: `/office/${TREASURER.slug}?section=results`,
      nid: row.id,
      t: 'result_certified',
    });
    expect(push).toMatchObject({
      priority: 'normal',
      channelId: 'civic',
      collapseId: `n:result_certified:${TREASURER.id}`,
    });
    // Two days of one office are one sentence; two offices are counted, with no name.
    const runoff = { ...row, id: rowId(), electionDate: '2026-12-01' };
    expect(renderPush([runoff, row], ctx).body).toContain('the Dec 1, 2026 election');
    const both = renderPush([row, { ...row, id: rowId(), office: CLERK }], ctx);
    expect(both).toMatchObject({ title: null, body: 'Certified results for 2 offices.' });
    expect(strings(both)).not.toContain('Fixture County');
  });

  it('a new holder is named with the office; more of one body and more offices are counted', () => {
    const row = {
      type: 'holder_changed',
      id: rowId(),
      office: TREASURER,
      personName: 'Fixture Holder',
      moreCount: 0,
      summary: null,
    } as const;
    const push = renderPush([row], ctx);
    expect(push.title).toBe(TREASURER.title);
    expect(push.body).toBe('Fixture Holder is new in office.');
    expect(push.data).toEqual({
      url: `/office/${TREASURER.slug}`,
      nid: row.id,
      t: 'holder_changed',
    });
    expect(push).toMatchObject({
      priority: 'normal',
      channelId: 'civic',
      collapseId: `n:holder_changed:${TREASURER.id}`,
    });
    expect(renderPush([{ ...row, moreCount: 1 }], ctx).body).toBe(
      'Fixture Holder and 1 more person are new in office.',
    );
    const both = renderPush([row, { ...row, id: rowId(), office: CLERK }], ctx);
    expect(both.body).toContain('2 offices');
    expect(strings(both)).not.toContain('Fixture Holder');
  });

  it('a row for many offices says their true number, with the others of the push counted once', () => {
    const summary = { officeCount: 12, officeIds: [TREASURER.id, 'x1', 'x2'] };
    const many = {
      type: 'result_certified',
      id: rowId(),
      office: TREASURER,
      electionDate: '2026-11-03',
      summary,
    } as const;
    const push = renderPush([many], ctx);
    expect(push.body).toBe('Certified results for 12 offices.');
    expect(push.data.url).toBe('/activity');
    // One of the many may be an office of a private run: the push holds none of their ids.
    expect(push.collapseId).toBe(`n:result_certified:${many.id}`);
    expect(strings(push)).not.toContain(TREASURER.id);
    // The office of another row is one of them, or one more.
    const whole = { ...many, summary: { officeCount: 3, officeIds: summary.officeIds } };
    const one = { ...many, id: rowId(), summary: null };
    expect(renderPush([whole, one], ctx).body).toContain(' 3 offices');
    expect(renderPush([whole, { ...one, office: CLERK }], ctx).body).toContain(' 4 offices');
    const holders = renderPush(
      [
        {
          type: 'holder_changed',
          id: rowId(),
          office: TREASURER,
          personName: 'Fixture Holder',
          moreCount: 0,
          summary,
        },
      ],
      ctx,
    );
    expect(holders.body).toBe('New people in 12 offices.');
    expect(strings(holders)).not.toContain('Fixture');
    expect(strings(holders)).not.toContain(TREASURER.id);
  });

  it('the money push carries the total in whole dollars and its date', () => {
    const row = moneyRow();
    const push = renderPush([row], ctx);
    expect(push.body).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26, as of Jan 31, 2027. Fixture County Treasurer.',
    );
    expect(push.data).toEqual({
      url: '/c/fixture-holder-0a1b2c3d/funding',
      nid: row.id,
      t: 'new_money',
    });
    expect(push).toMatchObject({ channelId: 'civic', collapseId: `n:new_money:${TREASURER.id}` });
  });

  it('the money push names the total before the newest report, with its own day', () => {
    const before = { totalReceiptsCents: 98_765_400, asOf: '2026-12-31' };
    expect(renderPush([moneyRow({ before })], ctx).body).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26, as of Jan 31, 2027. It was $987,654 as of Dec 31, 2026. Fixture County Treasurer.',
    );
  });

  it('the money push names no day where the report states none', () => {
    expect(renderPush([moneyRow({ asOf: null })], ctx).body).toBe(
      'Fixture Holder has raised $1,234,568 in 2025-26. Fixture County Treasurer.',
    );
  });

  it('money for several people is summed up; the plural forms read from the catalog', () => {
    expect(renderPush([moneyRow(), moneyRow({ personId: PERSON_B })], ctx).body).toBe(
      'New campaign money reports for 2 people.',
    );
    expect(renderPush([moneyRow(), moneyRow({ office: CLERK })], ctx).body).toContain('has raised');
  });

  it('no text names a party, a stance or advice; "for" or "against" only as recorded', () => {
    const recipient = { ballotLine: 'party:fixturepartyx' };
    const vote = voteRow({ rollCallCount: 3, issueNames: ['Climate'] });
    const cases: Array<{ rows: PushRow[]; values: string[] }> = [
      { rows: [registration()], values: ['Fixture Registrant', TREASURER.title] },
      {
        rows: [registration(), registration({ personSlug: 'fixture-second-0a1b2c3d' })],
        values: [TREASURER.title],
      },
      { rows: [registration({ generic: true })], values: [] },
      {
        rows: [voteRow()],
        values: ['Fixture Holder', TREASURER.title, 'H.R. 12', 'Fixture Measure Act'],
      },
      {
        rows: [vote],
        values: ['Fixture Holder', TREASURER.title, 'H.R. 12', 'Fixture Measure Act', 'Climate'],
      },
      ...['no', 'present', 'abstain', 'absent', 'excused', 'not_voting'].map((option) => ({
        rows: [voteRow({ vote: { ...voteRow().vote, option } })],
        values: ['Fixture Holder', TREASURER.title, 'H.R. 12', 'Fixture Measure Act'],
      })),
      { rows: [voteRow(), voteRow({ office: CLERK, personId: PERSON_B })], values: [] },
      { rows: [moneyRow()], values: ['Fixture Holder', TREASURER.title] },
      { rows: [moneyRow(), moneyRow({ personId: PERSON_B })], values: [] },
    ];
    for (const { rows, values } of cases) {
      const push = renderPush(
        rows.map((row) => ({ ...row, ...recipient })),
        ctx,
      );
      expect(strings(push)).not.toContain('fixturepartyx');
      expect(catalogWords(push.body, values), push.body).not.toMatch(FORBIDDEN);
    }
    // A measure titled with "for" keeps its own words: the title is the record's, not the catalog's.
    const titled = renderPush(
      [voteRow({ vote: { ...voteRow().vote, measureTitle: 'An Act for Fixture Bridges' } })],
      ctx,
    );
    expect(titled.body).toContain('"An Act for Fixture Bridges"');
  });
});

const CANDIDATE = { slug: 'fixture-candidate', name: 'Fixture Candidate' };
const CLAIM_ID = '0190a000-0000-7000-8000-0000000000c9';

function helpOffer(actor: 'a' | 'b' | 'c'): Extract<PushRow, { type: 'help_offer' }> {
  const actorId = { a: ACTOR_A, b: ACTOR_B, c: ACTOR_C }[actor];
  return {
    type: 'help_offer',
    id: rowId(),
    actorId,
    actorHandle: `test_${actor}`,
    groupKey: 'help_offer',
  };
}

function claimDecision(
  decision: 'approved' | 'rejected' | 'revoked',
): Extract<PushRow, { type: 'claim_decision' }> {
  return { type: 'claim_decision', id: rowId(), claimId: CLAIM_ID, decision, person: CANDIDATE };
}

function linksNotice(
  kind: 'links_approved' | 'links_rejected',
): Extract<PushRow, { type: 'account_notice' }> {
  return {
    type: 'account_notice',
    id: rowId(),
    notice: kind,
    subjectType: 'person',
    suspendedReason: null,
    person: CANDIDATE,
    roomName: null,
  };
}

describe('renderPush, candidates', () => {
  it('one help offer names the offerer and opens their profile', () => {
    const row = helpOffer('a');
    expect(renderPush([row], ctx)).toEqual({
      ...SOCIAL_DELIVERY,
      body: '@test_a offered to help your campaign.',
      data: { url: '/u/test_a', nid: row.id, t: 'help_offer' },
      collapseId: 'n:help_offer',
    });
  });

  it('several help offers are grouped by the distinct other offerers', () => {
    const two = renderPush([helpOffer('c'), helpOffer('b')], ctx);
    expect(two.body).toBe('@test_c and 1 other person offered to help your campaign.');
    // The own profile has the list of them all.
    expect(two.data.url).toBe('/profile');
    expect(renderPush([helpOffer('c'), helpOffer('b'), helpOffer('a')], ctx).body).toBe(
      '@test_c and 2 other people offered to help your campaign.',
    );
  });

  it('a claim decision names the person, opens the person page and uses the account channel', () => {
    const sentences = {
      approved: 'Your claim to the profile of Fixture Candidate was approved.',
      rejected: 'Your claim to the profile of Fixture Candidate was not approved.',
      revoked: 'Your claim to the profile of Fixture Candidate was withdrawn by an admin.',
    } as const;
    for (const decision of ['approved', 'rejected', 'revoked'] as const) {
      const row = claimDecision(decision);
      expect(renderPush([row], ctx)).toEqual({
        title: null,
        body: sentences[decision],
        data: { url: '/c/fixture-candidate', nid: row.id, t: 'claim_decision' },
        ttl: 86_400,
        priority: 'normal',
        collapseId: `n:claim:${CLAIM_ID}`,
        channelId: 'account',
        sound: 'default',
      });
    }
  });

  it('claim decisions are never batched', () => {
    expect(() => renderPush([claimDecision('approved'), claimDecision('rejected')], ctx)).toThrow(
      RangeError,
    );
  });

  it('a links notice names the person and opens the person page', () => {
    const approved = linksNotice('links_approved');
    expect(renderPush([approved], ctx)).toEqual({
      title: null,
      body: 'The new links for Fixture Candidate are now on the profile.',
      data: { url: '/c/fixture-candidate', nid: approved.id, t: 'account_notice' },
      ttl: 86_400,
      priority: 'normal',
      collapseId: 'n:account:links_approved',
      channelId: 'account',
      sound: 'default',
    });
    expect(renderPush([linksNotice('links_rejected')], ctx).body).toBe(
      'The links you sent for Fixture Candidate were not approved. The earlier links stay on the profile.',
    );
  });

  it('a links notice without its person is never rendered', () => {
    expect(() => renderPush([{ ...linksNotice('links_approved'), person: null }], ctx)).toThrow(
      RangeError,
    );
  });

  it('push data holds url, nid and t only', () => {
    for (const push of [
      renderPush([helpOffer('a')], ctx),
      renderPush([claimDecision('approved')], ctx),
      renderPush([linksNotice('links_rejected')], ctx),
    ]) {
      expect(Object.keys(push.data).sort()).toEqual(['nid', 't', 'url']);
      expect(push.title).toBeNull();
    }
  });
});

describe('renderPush, chats', () => {
  const ROOM = '018f0000-0000-7000-8000-0000000000a1';
  const OTHER_ROOM = '018f0000-0000-7000-8000-0000000000a2';
  const INVITATION = '018f0000-0000-7000-8000-0000000000a3';

  const IN_ROOM = { kind: 'discussion', id: ROOM, name: 'Fixture Seat', secret: false } as const;
  const NAMELESS = { ...IN_ROOM, name: null };

  function reply(
    actor: string,
    overrides: Partial<Extract<PushRow, { type: 'room_reply' }>> = {},
  ): Extract<PushRow, { type: 'room_reply' }> {
    return {
      type: 'room_reply',
      id: rowId(),
      actorId: actor,
      actorHandle: actor,
      room: IN_ROOM,
      ...overrides,
    };
  }

  it('an invitation names the group only when it has its name', () => {
    const row = {
      type: 'group_invited',
      id: rowId(),
      actorId: 'test_a',
      actorHandle: 'test_a',
      invitationId: INVITATION,
      groupName: 'Fixture canvassers',
    } as const;
    const push = renderPush([row], ctx);
    expect(push).toEqual({
      title: null,
      body: '@test_a invited you to Fixture canvassers.',
      data: { url: '/chats/requests', nid: row.id, t: 'group_invited' },
      ttl: 86_400,
      priority: 'normal',
      collapseId: `n:invited:${INVITATION}`,
      channelId: 'messages',
      sound: 'default',
    });
    const nameless = renderPush([{ ...row, groupName: null }], ctx);
    expect(nameless.body).toBe('@test_a invited you to a group chat.');
    expect(strings(nameless)).not.toContain('Fixture');
  });

  it('answers in one room name who wrote last and count the others', () => {
    const cases: [PushRow[], string][] = [
      [[reply('test_a')], '@test_a replied to you in Fixture Seat.'],
      [[reply('test_a'), reply('test_a')], '@test_a replied to you in Fixture Seat.'],
      [
        [reply('test_a'), reply('test_b')],
        '@test_a and 1 other person replied to you in Fixture Seat.',
      ],
      [
        [reply('test_a'), reply('test_b'), reply('test_c')],
        '@test_a and 2 other people replied to you in Fixture Seat.',
      ],
      [[reply('test_a', { room: NAMELESS })], '@test_a replied to you in a chat.'],
      [
        [reply('test_a', { room: NAMELESS }), reply('test_b', { room: NAMELESS })],
        '@test_a and 1 other person replied to you in a chat.',
      ],
    ];
    for (const [rows, body] of cases) {
      const push = renderPush(rows, ctx);
      expect(push.body).toBe(body);
      expect(push.data.url).toBe(`/chats/discussion/${ROOM}`);
      expect(push.collapseId).toBe('n:room_reply');
    }
  });

  it('answers in several rooms are counted by room and open the list', () => {
    const push = renderPush(
      [reply('test_a'), reply('test_b', { room: { ...IN_ROOM, id: OTHER_ROOM } })],
      ctx,
    );
    expect(push.body).toBe('New replies to you in 2 chats.');
    expect(push.data.url).toBe('/chats');
    expect(strings(push)).not.toContain('test_a');
  });

  it('the discussion of an office somebody runs for in private is not linked either', () => {
    const push = renderPush([reply('test_a', { room: { ...NAMELESS, secret: true } })], ctx);
    expect(push.data.url).toBe('/chats');
    expect(strings(push)).not.toContain(ROOM);
  });

  it('something new in a group says neither what nor by whom', () => {
    expect(renderGroupActivePush({ roomId: ROOM, name: 'Fixture canvassers' }, ctx.t)).toEqual({
      title: null,
      body: 'New messages in Fixture canvassers.',
      data: { url: `/chats/group/${ROOM}`, nid: null, t: 'group_active' },
      ttl: 3_600,
      priority: 'high',
      collapseId: `g:${ROOM}`,
      channelId: 'messages',
      sound: 'default',
    });
    expect(renderGroupActivePush({ roomId: ROOM, name: null }, ctx.t).body).toBe(
      'New messages in a group chat.',
    );
  });

  it('something in a protected chat says that there is a message and nothing else', () => {
    expect(renderWaitingPush(ctx.t)).toEqual({
      title: null,
      body: 'New message',
      data: { url: '/messages', nid: null, t: 'message' },
      ttl: 3_600,
      priority: 'high',
      collapseId: 'waiting',
      channelId: 'messages',
      sound: 'default',
    });
  });
});

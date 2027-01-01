import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { CandidacyNewsSchema } from '../notifications/candidacy-news.ts';
import * as notifications from './notifications.ts';
import {
  ListNotificationsQuerySchema,
  MarkNotificationsReadBodySchema,
  MarkNotificationsReadResponseSchema,
  NotificationCommonSchema,
  NotificationTypeSchema,
  NotificationViewSchema,
  NotificationsPageSchema,
  ReceiveResendWebhookBodySchema,
  ReceiveResendWebhookHeadersSchema,
} from './notifications.ts';
import type { NotificationType, NotificationView } from './notifications.ts';
import { FIXTURE_IDS, personSummaryFixture, userSummaryFixture } from './civic.fixtures.ts';

const ROW_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f70';
const OTHER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f71';

const COMMON = {
  id: ROW_ID,
  createdAt: '2027-01-21T10:00:00.000Z',
  read: false,
  pinned: false,
  count: 1,
  actors: [],
  actorCount: 0,
};

const WITH_ACTOR = { ...COMMON, actors: [userSummaryFixture], actorCount: 1 };

const POST = { id: OTHER_ID, kind: 'post', thumb: null } as const;
const COMMENT = { id: OTHER_ID, postId: OTHER_ID, excerpt: 'Fixture comment.' };
const OFFICE = {
  id: FIXTURE_IDS.office,
  slug: 'fixture-county-treasurer',
  title: 'Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};
const DISCUSSION = {
  id: OTHER_ID,
  kind: 'discussion',
  name: null,
  subject: {
    kind: 'office',
    id: FIXTURE_IDS.office,
    slug: 'fixture-county-treasurer',
    name: 'Treasurer',
    place: 'Fixture County',
  },
} as const;

/** One Activity row of each type that has a variant. */
const VIEWS: {
  [T in Exclude<NotificationType, 'admin_alert'>]: Extract<NotificationView, { type: T }>;
} = {
  like: { ...WITH_ACTOR, type: 'like', post: POST },
  comment: { ...WITH_ACTOR, type: 'comment', post: POST, comment: COMMENT },
  reply: {
    ...WITH_ACTOR,
    type: 'reply',
    post: POST,
    comment: COMMENT,
    parentCommentId: OTHER_ID,
  },
  repost: { ...WITH_ACTOR, type: 'repost', post: { ...POST, kind: 'repost' } },
  follow: { ...WITH_ACTOR, type: 'follow' },
  tag: { ...WITH_ACTOR, type: 'tag', post: POST },
  help_offer: { ...WITH_ACTOR, type: 'help_offer' },
  new_filing: {
    ...COMMON,
    type: 'new_filing',
    office: OFFICE,
    person: personSummaryFixture,
    candidacyId: OTHER_ID,
    electionDate: '2027-04-06',
  },
  public_declaration: {
    ...WITH_ACTOR,
    type: 'public_declaration',
    office: OFFICE,
    declarationId: FIXTURE_IDS.declaration,
  },
  claim_prompt: {
    ...COMMON,
    pinned: true,
    type: 'claim_prompt',
    office: OFFICE,
    person: personSummaryFixture,
    candidacyId: OTHER_ID,
  },
  deadline_reminder: {
    ...COMMON,
    type: 'deadline_reminder',
    office: OFFICE,
    electionId: FIXTURE_IDS.election,
    declarationId: FIXTURE_IDS.declaration,
    days: 14,
    closesOn: '2027-03-05',
    closesTime: '12:00',
    timezone: 'America/Chicago',
  },
  deadline_changed: {
    ...COMMON,
    pinned: true,
    type: 'deadline_changed',
    office: OFFICE,
    electionId: null,
    declarationId: FIXTURE_IDS.declaration,
    changedFields: ['closes_on', 'form_status'],
  },
  claim_decision: {
    ...COMMON,
    type: 'claim_decision',
    person: personSummaryFixture,
    claimId: OTHER_ID,
    decision: 'approved',
  },
  report_outcome: { ...COMMON, type: 'report_outcome', reportId: OTHER_ID, outcome: 'actioned' },
  account_notice: {
    ...COMMON,
    type: 'account_notice',
    notice: 'links_approved',
    subjectType: 'person',
    subjectId: FIXTURE_IDS.person,
    room: null,
  },
  new_registration: {
    ...COMMON,
    type: 'new_registration',
    office: OFFICE,
    person: personSummaryFixture,
    candidacyId: OTHER_ID,
    electionDate: '2027-04-06',
  },
  new_vote: {
    ...COMMON,
    type: 'new_vote',
    office: OFFICE,
    person: personSummaryFixture,
    voteDate: '2027-01-20',
    rollCallCount: 3,
    issueIds: ['rent-housing'],
    vote: {
      measureNumber: 'H.R. 1',
      measureTitle: 'A fixture measure',
      option: 'Yes',
      voteBasis: 'named',
      itemUrl: 'https://clerk.example.test/votes/2027/1',
    },
  },
  new_money: {
    ...COMMON,
    type: 'new_money',
    office: OFFICE,
    person: personSummaryFixture,
    scope: 'federal',
    cycle: 2026,
    totalReceiptsCents: 12_345_600,
    asOf: '2027-01-15',
    before: { totalReceiptsCents: 9_000_000, asOf: '2026-12-31' },
    sourceUrl: 'https://filings.example.test/fixture/1',
  },
  government_ends: {
    ...COMMON,
    pinned: true,
    type: 'government_ends',
    office: OFFICE,
    declarationId: FIXTURE_IDS.declaration,
    endsOn: '2027-12-31',
    timezone: 'America/Chicago',
    sourceUrl: 'https://laws.example.test/fixture/2027-12',
  },
  result_certified: {
    ...COMMON,
    type: 'result_certified',
    office: OFFICE,
    person: personSummaryFixture,
    electionDate: '2027-01-12',
    officeCount: 1,
    sourceUrl: 'https://results.example.test/fixture/2027',
  },
  holder_changed: {
    ...COMMON,
    type: 'holder_changed',
    office: OFFICE,
    person: personSummaryFixture,
    since: '2027-01-18',
    moreCount: 0,
    officeCount: 1,
    sourceUrl: 'https://council.example.test/members',
  },
  candidacy_changed: {
    ...COMMON,
    type: 'candidacy_changed',
    office: OFFICE,
    person: personSummaryFixture,
    candidacyId: OTHER_ID,
    news: 'withdrawn',
    electionDate: '2027-04-06',
  },
  new_chat: { ...WITH_ACTOR, type: 'new_chat', conversationId: OTHER_ID },
  group_invited: {
    ...WITH_ACTOR,
    type: 'group_invited',
    invitationId: OTHER_ID,
    groupName: 'Fixture group',
  },
  discussion_added: {
    ...COMMON,
    type: 'discussion_added',
    room: DISCUSSION,
    discussionCount: 3,
  },
  room_reply: {
    ...WITH_ACTOR,
    type: 'room_reply',
    room: { id: OTHER_ID, kind: 'group', name: 'Fixture group', subject: null },
    messageId: OTHER_ID,
    position: 12,
  },
};

describe('NotificationView', () => {
  it('the stored types are the twenty-seven, in order', () => {
    expect(NotificationTypeSchema.options).toEqual([
      'like',
      'comment',
      'reply',
      'repost',
      'follow',
      'tag',
      'help_offer',
      'new_filing',
      'public_declaration',
      'claim_prompt',
      'deadline_reminder',
      'deadline_changed',
      'claim_decision',
      'report_outcome',
      'account_notice',
      'admin_alert',
      'new_registration',
      'new_vote',
      'new_money',
      'government_ends',
      'result_certified',
      'holder_changed',
      'candidacy_changed',
      'new_chat',
      'group_invited',
      'discussion_added',
      'room_reply',
    ]);
  });

  it('one fixture per listed type parses, and admin_alert has no variant', () => {
    expect(Object.keys(VIEWS)).toEqual(
      NotificationTypeSchema.options.filter((type) => type !== 'admin_alert'),
    );
    for (const view of Object.values(VIEWS)) {
      expect(NotificationViewSchema.parse(view), view.type).toEqual(view);
    }
    expect(NotificationViewSchema.options).toHaveLength(27);
    expect(
      NotificationViewSchema.safeParse({
        ...COMMON,
        type: 'admin_alert',
        alert: 'auto_hidden',
        subjectType: 'post',
        subjectId: OTHER_ID,
      }).success,
    ).toBe(false);
  });

  it('a variant missing an extra key fails', () => {
    const withoutOffice = Object.fromEntries(
      Object.entries(VIEWS.public_declaration).filter(([key]) => key !== 'office'),
    );
    expect(NotificationViewSchema.safeParse(withoutOffice).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...VIEWS.like, post: undefined }).success).toBe(
      false,
    );
  });

  it('an unknown type is refused', () => {
    expect(NotificationViewSchema.safeParse({ ...VIEWS.new_vote, type: 'new_votes' }).success).toBe(
      false,
    );
    expect(NotificationTypeSchema.safeParse('new_votes').success).toBe(false);
    expect(NotificationTypeSchema.safeParse('money').success).toBe(false);
  });

  it('a new vote carries its vote, or null when the headline vote was held', () => {
    const vote = VIEWS.new_vote;
    expect(NotificationViewSchema.parse({ ...vote, vote: null })).toEqual({ ...vote, vote: null });
    expect(NotificationViewSchema.parse({ ...vote, issueIds: [] })).toEqual({
      ...vote,
      issueIds: [],
    });
    expect(NotificationViewSchema.safeParse({ ...vote, rollCallCount: 0 }).success).toBe(false);
    expect(
      NotificationViewSchema.safeParse({ ...vote, voteDate: '2027-01-20T10:00' }).success,
    ).toBe(false);
    const withoutVote = Object.fromEntries(Object.entries(vote).filter(([key]) => key !== 'vote'));
    expect(NotificationViewSchema.safeParse(withoutVote).success).toBe(false);
    expect(
      NotificationViewSchema.safeParse({ ...vote, vote: { ...vote.vote, option: undefined } })
        .success,
    ).toBe(false);
  });

  it('new money carries null values when it is no longer shown', () => {
    const money = VIEWS.new_money;
    const hidden = { ...money, totalReceiptsCents: null, asOf: null, sourceUrl: null };
    expect(NotificationViewSchema.parse(hidden)).toEqual(hidden);
    expect(NotificationViewSchema.parse({ ...money, scope: 'WA' })).toEqual({
      ...money,
      scope: 'WA',
    });
    for (const scope of ['wa', 'state:WA', '']) {
      expect(NotificationViewSchema.safeParse({ ...money, scope }).success, scope).toBe(false);
    }
    expect(NotificationViewSchema.safeParse({ ...money, totalReceiptsCents: 1.5 }).success).toBe(
      false,
    );
    const withoutTotal = Object.fromEntries(
      Object.entries(money).filter(([key]) => key !== 'totalReceiptsCents'),
    );
    expect(NotificationViewSchema.safeParse(withoutTotal).success).toBe(false);
  });

  it('a new registration names its office, person and candidacy', () => {
    const withoutPerson = Object.fromEntries(
      Object.entries(VIEWS.new_registration).filter(([key]) => key !== 'person'),
    );
    expect(NotificationViewSchema.safeParse(withoutPerson).success).toBe(false);
  });

  it('a change of a candidacy says one of the six things a list states', () => {
    const changed = VIEWS.candidacy_changed;
    for (const news of CandidacyNewsSchema.options) {
      expect(NotificationViewSchema.safeParse({ ...changed, news }).success, news).toBe(true);
    }
    for (const news of ['filed', 'won', 'lost']) {
      expect(NotificationViewSchema.safeParse({ ...changed, news }).success, news).toBe(false);
    }
    expect(NotificationViewSchema.safeParse({ ...changed, electionDate: null }).success).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...changed, person: null }).success).toBe(false);
  });

  it('a reminder carries its stored dates', () => {
    const reminder = VIEWS.deadline_reminder;
    expect(NotificationViewSchema.parse(reminder)).toMatchObject({
      closesOn: '2027-03-05',
      closesTime: '12:00',
      days: 14,
    });
    for (const days of [0, 30]) {
      expect(NotificationViewSchema.safeParse({ ...reminder, days }).success, String(days)).toBe(
        true,
      );
    }
    expect(NotificationViewSchema.safeParse({ ...reminder, days: 31 }).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...reminder, days: -1 }).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...reminder, closesTime: '12:00:00' }).success).toBe(
      false,
    );
    expect(NotificationViewSchema.safeParse({ ...reminder, closesTime: null }).success).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...reminder, closesOn: '2027-02-30' }).success).toBe(
      false,
    );
    expect(
      NotificationViewSchema.safeParse({ ...reminder, declarationId: null, timezone: null })
        .success,
    ).toBe(true);
  });

  it('changed fields come from the job vocabulary', () => {
    const changed = VIEWS.deadline_changed;
    expect(
      NotificationViewSchema.safeParse({ ...changed, changedFields: ['closes_on', 'form_status'] })
        .success,
    ).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...changed, changedFields: ['party'] }).success).toBe(
      false,
    );
  });

  it('the last day of a government always comes with its source', () => {
    const ends = VIEWS.government_ends;
    expect(NotificationViewSchema.safeParse({ ...ends, timezone: null }).success).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...ends, endsOn: null }).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...ends, sourceUrl: null }).success).toBe(false);
  });

  it('results carry the day of the election and no count of votes', () => {
    const result = VIEWS.result_certified;
    expect(NotificationViewSchema.safeParse({ ...result, sourceUrl: null }).success).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...result, electionDate: null }).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...result, person: null }).success).toBe(true);
    expect(Object.keys(NotificationViewSchema.parse({ ...result, votes: 120 }))).not.toContain(
      'votes',
    );
  });

  it('a new holder is one person, with how many more took the office', () => {
    const holder = VIEWS.holder_changed;
    expect(
      NotificationViewSchema.safeParse({ ...holder, since: null, sourceUrl: null }).success,
    ).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...holder, moreCount: 2 }).success).toBe(true);
    expect(NotificationViewSchema.safeParse({ ...holder, moreCount: -1 }).success).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...holder, person: null }).success).toBe(false);
  });

  it('actors are at most three', () => {
    const actors = (count: number) => Array.from({ length: count }, () => userSummaryFixture);
    expect(
      NotificationViewSchema.safeParse({ ...VIEWS.like, actors: actors(3), actorCount: 7 }).success,
    ).toBe(true);
    expect(
      NotificationViewSchema.safeParse({ ...VIEWS.like, actors: actors(4), actorCount: 4 }).success,
    ).toBe(false);
    expect(NotificationViewSchema.safeParse({ ...VIEWS.like, count: 0 }).success).toBe(false);
  });

  it('pinned list is at most five', () => {
    const pinned = (count: number) => Array.from({ length: count }, () => VIEWS.deadline_changed);
    expect(
      NotificationsPageSchema.safeParse({ items: [], nextCursor: null, pinned: pinned(5) }).success,
    ).toBe(true);
    expect(
      NotificationsPageSchema.safeParse({ items: [], nextCursor: null, pinned: pinned(6) }).success,
    ).toBe(false);
    expect(NotificationsPageSchema.safeParse({ items: [], nextCursor: null }).success).toBe(false);
  });
});

function fieldIssues(result: z.ZodSafeParseResult<unknown>) {
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    params: 'params' in issue ? issue.params : undefined,
  }));
}

describe('notification requests', () => {
  it('mark read takes exactly one key', () => {
    expect(MarkNotificationsReadBodySchema.parse({ upTo: ROW_ID })).toEqual({ upTo: ROW_ID });
    expect(MarkNotificationsReadBodySchema.parse({ ids: [ROW_ID] })).toEqual({ ids: [ROW_ID] });
    expect(
      fieldIssues(MarkNotificationsReadBodySchema.safeParse({ upTo: ROW_ID, ids: [ROW_ID] })),
    ).toEqual([{ path: 'upTo', code: 'custom', params: { code: 'not_allowed' } }]);
    expect(fieldIssues(MarkNotificationsReadBodySchema.safeParse({}))).toEqual([
      { path: 'upTo', code: 'custom', params: { code: 'required' } },
    ]);
    const tooMany = Array.from({ length: 51 }, () => ROW_ID);
    expect(fieldIssues(MarkNotificationsReadBodySchema.safeParse({ ids: tooMany }))).toEqual([
      { path: 'ids', code: 'too_big', params: undefined },
    ]);
    expect(MarkNotificationsReadBodySchema.safeParse({ ids: [] }).success).toBe(false);
  });

  it('the unread answer is 0 to 1,000', () => {
    expect(MarkNotificationsReadResponseSchema.parse({ unread: 1000 })).toEqual({ unread: 1000 });
    expect(MarkNotificationsReadResponseSchema.safeParse({ unread: 1001 }).success).toBe(false);
  });

  it('the list query pages 1 to 50', () => {
    expect(ListNotificationsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(ListNotificationsQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
  });

  it('webhook headers', () => {
    expect(ReceiveResendWebhookHeadersSchema.parse({})).toEqual({});
    const headers = {
      'svix-id': 'msg_fixture',
      'svix-timestamp': '1800000000',
      'svix-signature': 'v1,Zml4dHVyZQ==',
    };
    expect(ReceiveResendWebhookHeadersSchema.parse(headers)).toEqual(headers);
    expect(ReceiveResendWebhookHeadersSchema.safeParse({ 'svix-timestamp': 'abc' }).success).toBe(
      false,
    );
    expect(
      ReceiveResendWebhookHeadersSchema.safeParse({ 'svix-id': 'a'.repeat(101) }).success,
    ).toBe(false);
  });

  it('webhook body', () => {
    const address = 'fixture@example.test';
    expect(
      ReceiveResendWebhookBodySchema.parse({
        type: 'email.bounced',
        data: { to: [address], extra: 'dropped' },
      }),
    ).toEqual({ type: 'email.bounced', data: { to: [address] } });
    expect(
      ReceiveResendWebhookBodySchema.safeParse({ type: 'a'.repeat(65), data: {} }).success,
    ).toBe(false);
    const many = Array.from({ length: 51 }, () => address);
    expect(
      ReceiveResendWebhookBodySchema.safeParse({ type: 'email.bounced', data: { to: many } })
        .success,
    ).toBe(false);
    expect(
      ReceiveResendWebhookBodySchema.safeParse({
        type: 'email.bounced',
        data: { to: [`${'a'.repeat(242)}@example.test`] },
      }).success,
    ).toBe(false);
  });
});

describe('component ids', () => {
  it('component ids equal the type names, and the common part and variants carry none', () => {
    const named = Object.entries(notifications).flatMap(([name, value]) =>
      name.endsWith('Schema') && value instanceof z.ZodType && name !== 'NotificationCommonSchema'
        ? [{ name, schema: value }]
        : [],
    );
    expect(named).toHaveLength(13);
    for (const { name, schema } of named) {
      expect(schema.meta()?.id, name).toBe(name.slice(0, -'Schema'.length));
    }
    expect(NotificationCommonSchema.meta()?.id).toBeUndefined();
    for (const variant of NotificationViewSchema.options) {
      expect(variant.meta()?.id).toBeUndefined();
    }
  });
});

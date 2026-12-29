import type {
  NotificationType,
  NotificationView,
  NotificationsPage,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  CLAIM_LOOKUP_MAX,
  activityAction,
  activityHref,
  activityListStatus,
  buildActivity,
  claimActionOf,
  claimActionStatus,
  claimPromptPeople,
  isShownInActivity,
  localDayOf,
  unreadHeads,
} from './activity.build';
import type { ClaimAction, ClaimPrompt } from './activity.build';

const OTHER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f71';
const DECLARATION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f72';
const ELECTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f73';

function id(n: number): string {
  return `0195d2c4-7a1e-7c3b-9f00-${String(n).padStart(12, '0')}`;
}

const USER: UserSummary = {
  id: id(900),
  handle: 'test_ames',
  name: 'Ames Fixture',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

const PERSON: PersonSummary = {
  id: id(901),
  slug: 'fixture-person',
  name: 'Fixture Person',
  party: null,
  partyLabel: {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  },
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  viewer: { following: false },
};

const COMMON = {
  id: id(1),
  createdAt: '2027-01-21T15:00:00.000Z',
  read: false,
  pinned: false,
  count: 1,
  actors: [],
  actorCount: 0,
};
const WITH_ACTOR = { ...COMMON, actors: [USER], actorCount: 1 };
const POST = { id: OTHER_ID, kind: 'post', thumb: null } as const;
const COMMENT = { id: OTHER_ID, postId: OTHER_ID, excerpt: 'Fixture comment.' };
const OFFICE = {
  id: id(902),
  slug: 'fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};
const DISCUSSION = {
  id: id(903),
  kind: 'discussion',
  name: null,
  subject: {
    kind: 'office',
    id: OFFICE.id,
    slug: OFFICE.slug,
    name: OFFICE.title,
    place: OFFICE.jurisdictionName,
  },
} as const;

/** One row of each type that has a variant. */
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
    person: PERSON,
    candidacyId: OTHER_ID,
    electionDate: null,
  },
  public_declaration: {
    ...WITH_ACTOR,
    type: 'public_declaration',
    office: OFFICE,
    declarationId: DECLARATION_ID,
  },
  claim_prompt: {
    ...COMMON,
    pinned: true,
    type: 'claim_prompt',
    office: OFFICE,
    person: PERSON,
    candidacyId: OTHER_ID,
  },
  deadline_reminder: {
    ...COMMON,
    type: 'deadline_reminder',
    office: OFFICE,
    electionId: ELECTION_ID,
    declarationId: DECLARATION_ID,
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
    declarationId: DECLARATION_ID,
    changedFields: ['closes_on', 'form_status'],
  },
  claim_decision: {
    ...COMMON,
    type: 'claim_decision',
    person: PERSON,
    claimId: OTHER_ID,
    decision: 'approved',
  },
  new_registration: {
    ...COMMON,
    type: 'new_registration',
    office: OFFICE,
    person: PERSON,
    candidacyId: OTHER_ID,
    electionDate: null,
  },
  candidacy_changed: {
    ...COMMON,
    type: 'candidacy_changed',
    office: OFFICE,
    person: PERSON,
    candidacyId: OTHER_ID,
    news: 'on_ballot',
    electionDate: null,
  },
  new_chat: { ...COMMON, type: 'new_chat', conversationId: OTHER_ID },
  group_invited: {
    ...COMMON,
    type: 'group_invited',
    invitationId: OTHER_ID,
    groupName: 'Fixture group',
  },
  discussion_added: { ...COMMON, type: 'discussion_added', room: DISCUSSION, discussionCount: 1 },
  room_reply: {
    ...COMMON,
    type: 'room_reply',
    room: DISCUSSION,
    messageId: OTHER_ID,
    position: 4,
  },
  new_vote: {
    ...COMMON,
    type: 'new_vote',
    office: OFFICE,
    person: PERSON,
    voteDate: '2027-01-20',
    rollCallCount: 1,
    issueIds: [],
    vote: {
      measureNumber: 'H.R. 7',
      measureTitle: 'A fixture measure',
      voteBasis: 'named',
      option: 'no',
      itemUrl: 'https://rolls.example.test/7',
    },
  },
  new_money: {
    ...COMMON,
    type: 'new_money',
    office: OFFICE,
    person: PERSON,
    scope: 'federal',
    cycle: 2026,
    totalReceiptsCents: 4_321_000,
    asOf: '2026-09-30',
    before: null,
    sourceUrl: 'https://filings.example.test/6',
  },
  government_ends: {
    ...COMMON,
    pinned: true,
    type: 'government_ends',
    office: OFFICE,
    declarationId: DECLARATION_ID,
    endsOn: '2027-12-31',
    timezone: 'America/Chicago',
    sourceUrl: 'https://laws.example.test/order',
  },
  result_certified: {
    ...COMMON,
    type: 'result_certified',
    office: OFFICE,
    person: null,
    electionDate: '2027-01-12',
    officeCount: 1,
    sourceUrl: 'https://results.example.test/7',
  },
  holder_changed: {
    ...COMMON,
    type: 'holder_changed',
    office: OFFICE,
    person: PERSON,
    since: '2027-01-18',
    moreCount: 0,
    officeCount: 1,
    sourceUrl: 'https://council.example.test/7',
  },
  report_outcome: { ...COMMON, type: 'report_outcome', reportId: OTHER_ID, outcome: 'actioned' },
  account_notice: {
    ...COMMON,
    type: 'account_notice',
    notice: 'export_ready',
    subjectType: 'export',
    subjectId: OTHER_ID,
  },
};

function declaration(
  n: number,
  createdAt: string,
  extra: { read?: boolean } = {},
): NotificationView {
  return { ...VIEWS.public_declaration, id: id(n), createdAt, ...extra };
}

function page(
  items: NotificationView[],
  pinned: NotificationView[] = [],
  nextCursor: string | null = null,
): NotificationsPage {
  return { items, pinned, nextCursor };
}

const noop = (): void => undefined;
const noClaim = (): null => null;

describe('isShownInActivity', () => {
  it('keeps the kinds Activity draws', () => {
    const shown = Object.values(VIEWS)
      .filter(isShownInActivity)
      .map((n) => n.type);
    expect(shown).toEqual([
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
      'new_registration',
      'new_vote',
      'new_money',
      'government_ends',
      'result_certified',
      'holder_changed',
      'report_outcome',
      'account_notice',
    ]);
    expect(isShownInActivity({ ...VIEWS.public_declaration, actors: [], actorCount: 0 })).toBe(
      false,
    );
  });

  it('social rows show and later kinds do not', () => {
    for (const type of [
      'like',
      'comment',
      'reply',
      'repost',
      'follow',
      'tag',
      'report_outcome',
    ] as const) {
      expect(isShownInActivity(VIEWS[type]), type).toBe(true);
    }
    for (const notice of [
      'suspended',
      'restored',
      'content_removed',
      'post_failed',
      'profile_reset',
      'export_ready',
    ] as const) {
      expect(isShownInActivity({ ...VIEWS.account_notice, notice }), notice).toBe(true);
    }
    // A vote or a total an earlier answer left out has nothing to say.
    expect(isShownInActivity({ ...VIEWS.new_vote, vote: null })).toBe(false);
    expect(isShownInActivity({ ...VIEWS.new_money, totalReceiptsCents: null })).toBe(false);
    // A total whose report states no last day is still a total.
    expect(isShownInActivity({ ...VIEWS.new_money, asOf: null })).toBe(true);
    // E-NOTIF-01 never lists it (D-801); were it sent, it is dropped like an unknown type.
    const adminAlert = { ...COMMON, type: 'admin_alert' } as unknown as NotificationView;
    expect(isShownInActivity(adminAlert)).toBe(false);
    expect(activityHref(adminAlert)).toBeNull();
  });

  it('an unknown notice kind is dropped', () => {
    const unknownNotice = {
      ...VIEWS.account_notice,
      notice: 'a_later_notice',
    } as unknown as NotificationView;
    const unknownType = { ...COMMON, type: 'a_later_type' } as unknown as NotificationView;
    expect(isShownInActivity(unknownNotice)).toBe(false);
    expect(isShownInActivity(unknownType)).toBe(false);
    const built = buildActivity({
      pages: [page([unknownNotice, unknownType, { ...VIEWS.like, id: id(3) }])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.days.flatMap((day) => day.rows.map((row) => row.notification.id))).toEqual([
      id(3),
    ]);
  });
});

describe('repost rows', () => {
  it('keeps a repost row with href /p/<original id> and no action', () => {
    const grouped: Extract<NotificationView, { type: 'repost' }> = {
      ...VIEWS.repost,
      id: id(4),
      post: { ...POST, id: id(905), kind: 'post' },
      actors: [USER, { ...USER, id: id(906), handle: 'test_bell' }],
      actorCount: 3,
      count: 3,
    };
    const built = buildActivity({
      pages: [page([grouped])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    const rows = built.days.flatMap((day) => day.rows);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.notification).toBe(grouped);
    expect(rows[0]?.href).toBe(`/p/${id(905)}`);
    expect(rows[0]?.action).toBeNull();
    // A single reposter is not followed back from the row.
    expect(activityAction(VIEWS.repost, noop)).toBeNull();
  });

  it('still drops an unknown type', () => {
    const unknownType = {
      ...WITH_ACTOR,
      id: id(5),
      type: 'a_later_type',
    } as unknown as NotificationView;
    const built = buildActivity({
      pages: [page([unknownType, { ...VIEWS.repost, id: id(6) }])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.days.flatMap((day) => day.rows.map((row) => row.notification.id))).toEqual([
      id(6),
    ]);
    expect(activityHref(unknownType)).toBeNull();
  });
});

describe('activityHref', () => {
  it('links each kind', () => {
    expect(activityHref(VIEWS.public_declaration)).toBe('/office/fixture-county-treasurer');
    expect(activityHref({ ...VIEWS.deadline_reminder, declarationId: null })).toBe(
      '/office/fixture-county-treasurer',
    );
    expect(activityHref(VIEWS.deadline_reminder)).toBe('/office/fixture-county-treasurer/run');
    expect(activityHref(VIEWS.deadline_changed)).toBe('/office/fixture-county-treasurer/run');
    expect(activityHref(VIEWS.government_ends)).toBe('/office/fixture-county-treasurer/run');
    expect(activityHref(VIEWS.account_notice)).toBe('/settings');
  });

  it('names the office of a private declaration too', () => {
    // The Activity list is the viewer's own: never the generic /profile form of pushes and email.
    for (const n of [VIEWS.public_declaration, VIEWS.deadline_reminder, VIEWS.deadline_changed]) {
      expect(activityHref(n)).not.toBe('/profile');
    }
  });

  it('has no link for a kind it does not draw', () => {
    expect(activityHref({ ...VIEWS.new_vote, vote: null })).toBeNull();
    expect(activityHref({ ...VIEWS.new_money, totalReceiptsCents: null })).toBeNull();
    // A links notice whose subject is not a person has no page to open.
    expect(
      activityHref({ ...VIEWS.account_notice, notice: 'links_approved', subjectType: 'user' }),
    ).toBeNull();
  });

  it('each row links where the push goes', () => {
    expect(activityHref(VIEWS.like)).toBe(`/p/${OTHER_ID}`);
    expect(activityHref(VIEWS.comment)).toBe(`/p/${OTHER_ID}`);
    expect(activityHref(VIEWS.reply)).toBe(`/p/${OTHER_ID}`);
    expect(activityHref(VIEWS.tag)).toBe(`/p/${OTHER_ID}`);
    expect(activityHref(VIEWS.repost)).toBe(`/p/${OTHER_ID}`);
    // The newest follower, never the viewer's own profile; a grouped follow links to that one too.
    expect(activityHref(VIEWS.follow)).toBe('/u/test_ames');
    const newest = { ...USER, id: id(903), handle: 'test_bell' };
    expect(activityHref({ ...VIEWS.follow, actors: [newest, USER], actorCount: 4, count: 4 })).toBe(
      '/u/test_bell',
    );
    expect(activityHref({ ...VIEWS.follow, actors: [], actorCount: 0 })).toBeNull();
    expect(activityHref(VIEWS.new_registration)).toBe('/c/fixture-person');
    expect(activityHref(VIEWS.new_vote)).toBe('/c/fixture-person/record');
    expect(activityHref(VIEWS.new_money)).toBe('/c/fixture-person/funding');
    expect(activityHref(VIEWS.result_certified)).toBe(`/office/${OFFICE.slug}?section=results`);
    expect(activityHref(VIEWS.holder_changed)).toBe(`/office/${OFFICE.slug}`);
    // A row for many offices opens the list of what the person follows.
    const many = { officeCount: 12 };
    expect(activityHref({ ...VIEWS.result_certified, ...many })).toBe('/profile?list=following');
    expect(activityHref({ ...VIEWS.holder_changed, ...many })).toBe('/profile?list=following');
    expect(activityHref(VIEWS.report_outcome)).toBe('/activity');
    expect(activityHref({ ...VIEWS.report_outcome, outcome: 'dismissed' })).toBe('/activity');
    const notices = {
      suspended: '/settings',
      restored: '/settings',
      export_ready: '/settings',
      content_removed: '/activity',
      post_failed: '/activity',
      profile_reset: '/profile',
    } as const;
    for (const [notice, href] of Object.entries(notices)) {
      expect(
        activityHref({ ...VIEWS.account_notice, notice: notice as keyof typeof notices }),
        notice,
      ).toBe(href);
    }
  });
});

describe('activityAction', () => {
  it('a single new follower can be followed back', () => {
    const toggled: string[] = [];
    const action = activityAction(VIEWS.follow, (user) => {
      toggled.push(user.handle);
    });
    expect(action).toMatchObject({ kind: 'follow', following: false });
    if (action?.kind !== 'follow') throw new Error('expected a follow action');
    action.onToggle();
    expect(toggled).toEqual(['test_ames']);
    const followed = activityAction(
      { ...VIEWS.follow, actors: [{ ...USER, viewer: { following: true } }] },
      noop,
    );
    expect(followed).toMatchObject({ kind: 'follow', following: true });
  });

  it('a grouped follow has no action', () => {
    const second = { ...USER, id: id(904), handle: 'test_cruz' };
    expect(
      activityAction({ ...VIEWS.follow, actors: [USER, second], actorCount: 2, count: 2 }, noop),
    ).toBeNull();
    expect(activityAction({ ...VIEWS.follow, actors: [], actorCount: 1 }, noop)).toBeNull();
    for (const n of [VIEWS.like, VIEWS.comment, VIEWS.public_declaration, VIEWS.report_outcome]) {
      expect(activityAction(n, noop), n.type).toBeNull();
    }
  });
});

describe('buildActivity', () => {
  it('groups by the local day, not UTC', async () => {
    const run = () => {
      const late = declaration(1, '2027-03-06T03:30:00Z');
      const early = declaration(2, '2027-03-06T05:30:00Z');
      expect(localDayOf(late.createdAt, 'America/New_York')).toBe('2027-03-05');
      expect(localDayOf(early.createdAt, 'America/New_York')).toBe('2027-03-06');
      const built = buildActivity({
        pages: [page([early, late])],
        zone: 'America/New_York',
        onOpen: noop,
        onToggleFollow: noop,
        claimAction: noClaim,
      });
      return built.days.map((day) => [day.date, day.rows.map((row) => row.notification.id)]);
    };
    const expected = [
      ['2027-03-06', [id(2)]],
      ['2027-03-05', [id(1)]],
    ];
    expect(run()).toEqual(expected);
    await eachZone(() => {
      expect(run()).toEqual(expected);
    });
  });

  it("keeps the API's order inside a day and puts the newest day first", () => {
    const a = declaration(1, '2027-03-07T14:00:00Z');
    const b = declaration(2, '2027-03-07T18:00:00Z'); // later, but sent second
    const c = declaration(3, '2027-03-05T14:00:00Z');
    const d = declaration(4, '2027-03-06T14:00:00Z');
    const built = buildActivity({
      pages: [page([a, b, c]), page([d])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.days.map((day) => day.date)).toEqual(['2027-03-07', '2027-03-06', '2027-03-05']);
    expect(built.days[0]?.rows.map((row) => row.notification.id)).toEqual([id(1), id(2)]);
    expect(built.days.every((day) => day.rows.length > 0)).toBe(true);
  });

  it("puts the first page's pinned rows apart", () => {
    const pinned = { ...VIEWS.deadline_changed, id: id(10) };
    const laterPinned = { ...VIEWS.deadline_changed, id: id(11) };
    // A read deadline_changed row keeps its stored flag and arrives in items.
    const readChanged = {
      ...VIEWS.deadline_changed,
      id: id(12),
      read: true,
      createdAt: '2027-03-04T15:00:00Z',
    };
    const built = buildActivity({
      pages: [
        page([declaration(1, '2027-03-05T15:00:00Z'), readChanged], [pinned]),
        page([declaration(2, '2027-03-03T15:00:00Z')], [laterPinned]),
      ],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.pinned.map((row) => row.notification.id)).toEqual([id(10)]);
    const dayIds = built.days.flatMap((day) => day.rows.map((row) => row.notification.id));
    expect(dayIds).toEqual([id(1), id(12), id(2)]);
    expect(dayIds).not.toContain(id(10));
    expect(built.days.find((day) => day.date === '2027-03-04')?.rows[0]?.notification.id).toBe(
      id(12),
    );
  });

  it('builds each row with its link, its action, and an open callback', () => {
    const opened: string[] = [];
    const followed: string[] = [];
    const n = declaration(1, '2027-03-05T15:00:00Z');
    const built = buildActivity({
      pages: [
        page([
          n,
          { ...VIEWS.repost, id: id(2) },
          { ...VIEWS.follow, id: id(3), createdAt: '2027-03-05T14:00:00Z' },
        ]),
      ],
      zone: 'America/New_York',
      onOpen: (row) => {
        opened.push(row.id);
      },
      onToggleFollow: (user) => {
        followed.push(user.id);
      },
      claimAction: noClaim,
    });
    const [row, follow] = built.days[0]?.rows ?? [];
    expect(built.days[0]?.rows).toHaveLength(2);
    expect(row?.href).toBe('/office/fixture-county-treasurer');
    expect(row?.action).toBeNull();
    row?.onOpen();
    expect(opened).toEqual([id(1)]);
    expect(follow?.href).toBe('/u/test_ames');
    if (follow?.action?.kind !== 'follow') throw new Error('expected a follow action');
    follow.action.onToggle();
    expect(followed).toEqual([USER.id]);
  });
});

describe('unreadHeads', () => {
  it('lists the unread unpinned heads', () => {
    const pages = [
      page(
        [
          declaration(1, '2027-03-07T15:00:00Z'),
          declaration(2, '2027-03-07T14:00:00Z', { read: true }),
          // An unread row whose stored flag is pinned, sent in items: never marked by the read rule.
          { ...VIEWS.deadline_changed, id: id(3), read: false },
        ],
        [{ ...VIEWS.deadline_changed, id: id(4) }],
        'next',
      ),
      page(
        [{ ...VIEWS.help_offer, id: id(5) }, declaration(6, '2027-03-06T15:00:00Z')],
        [],
        'next',
      ),
      page([
        { ...VIEWS.account_notice, id: id(7) },
        { ...VIEWS.deadline_reminder, id: id(8) },
      ]),
    ];
    expect(unreadHeads(pages, new Set())).toEqual([id(1), id(5), id(6), id(7), id(8)]);
    expect(unreadHeads(pages, new Set([id(6)]))).toEqual([id(1), id(5), id(7), id(8)]);
  });
});

describe('activityListStatus', () => {
  it('maps the paging state', () => {
    const base = {
      hasPages: true,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      hasNextPage: true,
    };
    expect(activityListStatus({ ...base, hasPages: false })).toBe('loading');
    expect(activityListStatus({ ...base, isFetchingNextPage: true })).toBe('loadingMore');
    expect(activityListStatus({ ...base, isFetchNextPageError: true })).toBe('moreFailed');
    expect(activityListStatus({ ...base, hasNextPage: false })).toBe('end');
    expect(activityListStatus(base)).toBe('ready');
  });
});

describe('candidate rows', () => {
  const LINKS_PERSON = id(907);

  it('keeps the candidate notice types and drops an unknown one', () => {
    const futureType = {
      ...COMMON,
      id: id(26),
      type: 'future_type',
    } as unknown as NotificationView;
    const kept: NotificationView[] = [
      { ...VIEWS.new_filing, id: id(20) },
      { ...VIEWS.claim_prompt, id: id(21), read: true },
      { ...VIEWS.claim_decision, id: id(22) },
      { ...VIEWS.help_offer, id: id(23) },
      {
        ...VIEWS.account_notice,
        id: id(24),
        notice: 'links_approved',
        subjectType: 'person',
        subjectId: LINKS_PERSON,
      },
      {
        ...VIEWS.account_notice,
        id: id(25),
        notice: 'links_rejected',
        subjectType: 'person',
        subjectId: LINKS_PERSON,
      },
    ];
    for (const n of kept) expect(isShownInActivity(n), n.type).toBe(true);
    expect(isShownInActivity(futureType)).toBe(false);
    const built = buildActivity({
      pages: [page([...kept, futureType])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.days.flatMap((day) => day.rows.map((row) => row.notification.id))).toEqual(
      kept.map((n) => n.id),
    );
  });

  it('links each new type to its page', () => {
    expect(activityHref(VIEWS.new_filing)).toBe('/c/fixture-person');
    expect(activityHref(VIEWS.claim_prompt)).toBe('/c/fixture-person');
    for (const decision of ['approved', 'rejected', 'revoked'] as const) {
      expect(activityHref({ ...VIEWS.claim_decision, decision }), decision).toBe(
        '/c/fixture-person',
      );
    }
    expect(activityHref(VIEWS.help_offer)).toBe('/profile');
    expect(
      activityHref({
        ...VIEWS.help_offer,
        actors: [USER, { ...USER, id: id(908) }],
        actorCount: 2,
        count: 2,
      }),
    ).toBe('/profile');
    for (const notice of ['links_approved', 'links_rejected'] as const) {
      expect(
        activityHref({
          ...VIEWS.account_notice,
          notice,
          subjectType: 'person',
          subjectId: LINKS_PERSON,
        }),
        notice,
      ).toBe(`/c/${LINKS_PERSON}`);
    }
  });

  it('claimActionStatus', () => {
    const claimed = { ...PERSON, claimed: true };
    const known = (
      claimStatus: 'pending' | 'approved' | 'rejected' | 'revoked' | null,
      claimsOn = true,
    ) => ({ claimStatus, claimsOn });
    expect(claimActionStatus(claimed, 'unknown')).toBeNull();
    expect(claimActionStatus(claimed, known(null))).toBeNull();
    expect(claimActionStatus(PERSON, 'unknown')).toBe('idle');
    expect(claimActionStatus(PERSON, known('pending'))).toBe('sent');
    for (const status of ['approved', 'rejected', 'revoked'] as const) {
      expect(claimActionStatus(PERSON, known(status)), status).toBeNull();
    }
    expect(claimActionStatus(PERSON, known(null, false))).toBeNull();
    expect(claimActionStatus(PERSON, known(null))).toBe('idle');
  });

  it('an idle press opens the dialog on the person page and a sent press does nothing', () => {
    const opened: [string, string][] = [];
    const open = (personId: string, href: string) => {
      opened.push([personId, href]);
    };
    const idle = claimActionOf(VIEWS.claim_prompt, 'unknown', open);
    expect(idle).toMatchObject({ kind: 'claim', status: 'idle' });
    idle?.onPress();
    expect(opened).toEqual([[PERSON.id, '/c/fixture-person']]);
    const sent = claimActionOf(
      VIEWS.claim_prompt,
      { claimStatus: 'pending', claimsOn: true },
      open,
    );
    expect(sent).toMatchObject({ kind: 'claim', status: 'sent' });
    sent?.onPress();
    expect(opened).toHaveLength(1);
    const claimedPrompt = { ...VIEWS.claim_prompt, person: { ...PERSON, claimed: true } };
    expect(claimActionOf(claimedPrompt, 'unknown', open)).toBeNull();
  });

  it('a pinned claim prompt keeps its claim action', () => {
    const prompt: ClaimPrompt = { ...VIEWS.claim_prompt, id: id(30), read: false, pinned: true };
    const filing = { ...VIEWS.new_filing, id: id(31), createdAt: '2027-01-21T14:00:00.000Z' };
    const calls: string[] = [];
    const claimAction = (n: ClaimPrompt): ClaimAction => {
      calls.push(n.id);
      return { kind: 'claim', status: 'idle', onPress: noop };
    };
    const unread = buildActivity({
      pages: [page([filing], [prompt])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction,
    });
    expect(unread.pinned.map((row) => row.notification.id)).toEqual([id(30)]);
    expect(unread.pinned[0]?.action).toMatchObject({ kind: 'claim', status: 'idle' });
    const dayRows = unread.days.flatMap((day) => day.rows);
    expect(dayRows.map((row) => row.notification.id)).toEqual([id(31)]);
    expect(dayRows[0]?.action).toBeNull();
    expect(calls).toEqual([id(30)]);

    // Once opened, the API lists it in its day: the same action, its stored flag kept.
    const opened = { ...prompt, read: true };
    const read = buildActivity({
      pages: [page([opened, filing])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction,
    });
    expect(read.pinned).toEqual([]);
    const readRows = read.days.flatMap((day) => day.rows);
    expect(readRows.map((row) => row.notification.id)).toEqual([id(30), id(31)]);
    expect(readRows[0]?.notification.pinned).toBe(true);
    expect(readRows[0]?.action).toMatchObject({ kind: 'claim', status: 'idle' });
    expect(readRows[1]?.action).toBeNull();
    expect(calls).toEqual([id(30), id(30)]);
  });

  it('moves no claim prompt between the two lists', () => {
    // Where the API lists a prompt decides where it stands, not its read or pinned flag.
    const inPinned: ClaimPrompt = { ...VIEWS.claim_prompt, id: id(32), read: true };
    const inItems: ClaimPrompt = { ...VIEWS.claim_prompt, id: id(33), read: false };
    const built = buildActivity({
      pages: [page([inItems], [inPinned])],
      zone: 'America/New_York',
      onOpen: noop,
      onToggleFollow: noop,
      claimAction: noClaim,
    });
    expect(built.pinned.map((row) => row.notification.id)).toEqual([id(32)]);
    expect(built.days.flatMap((day) => day.rows.map((row) => row.notification.id))).toEqual([
      id(33),
    ]);
  });

  it('looks up the distinct people of the claim prompts, pinned first, five at most', () => {
    const person = (n: number): PersonSummary => ({
      ...PERSON,
      id: id(800 + n),
      slug: `p-${String(n)}`,
    });
    const prompt = (n: number, who: number): ClaimPrompt => ({
      ...VIEWS.claim_prompt,
      id: id(n),
      person: person(who),
    });
    const pages = [
      page(
        [prompt(40, 2), { ...VIEWS.new_filing, id: id(41), person: person(9) }, prompt(42, 1)],
        [prompt(43, 1), { ...VIEWS.deadline_changed, id: id(44) }],
        'next',
      ),
      // A later page's pinned list is not read: only the first page carries it.
      page([prompt(45, 3), prompt(46, 4), prompt(47, 5), prompt(48, 6)], [prompt(49, 7)]),
    ];
    expect(CLAIM_LOOKUP_MAX).toBe(5);
    expect(claimPromptPeople(pages).map((p) => p.id)).toEqual(
      [1, 2, 3, 4, 5].map((n) => id(800 + n)),
    );
    expect(claimPromptPeople([])).toEqual([]);
  });
});

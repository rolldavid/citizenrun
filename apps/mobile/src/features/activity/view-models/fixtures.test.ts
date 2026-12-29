import { localDateTimeIn } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { isShownInActivity } from './activity.build';
import * as activityFixtures from './activity.fixtures';
import type { ActivityViewModel } from './activity.types';

function dataOf(vm: ActivityViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const READY = [
  activityFixtures.activityMixed,
  activityFixtures.activityStale,
  activityFixtures.activityPinned,
  activityFixtures.activityReminders,
  activityFixtures.activityEmpty,
  activityFixtures.activityPushOff,
  activityFixtures.activityPushBlocked,
  activityFixtures.activityLoadingMore,
  activityFixtures.activityMoreFailed,
  activityFixtures.activityAllUnknown,
  activityFixtures.activityLongText,
  activityFixtures.activitySocial,
  activityFixtures.activityFollowBack,
  activityFixtures.activityAccountNotices,
  activityFixtures.activityGovernmentEnds,
  activityFixtures.activityAlerts,
  activityFixtures.activityOfficeNews,
  activityFixtures.activityReposts,
  activityFixtures.activityCandidates,
  activityFixtures.activityClaimSent,
];

describe('the activity fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(activityFixtures).sort()).toEqual(
      [
        'activityLoading',
        'activityError',
        'activityOffline',
        'activityStale',
        'activityMixed',
        'activityPinned',
        'activityReminders',
        'activityEmpty',
        'activityPushOff',
        'activityPushBlocked',
        'activityLoadingMore',
        'activityMoreFailed',
        'activityAllUnknown',
        'activityLongText',
        'activitySocial',
        'activityFollowBack',
        'activityAccountNotices',
        'activityGovernmentEnds',
        'activityAlerts',
        'activityOfficeNews',
        'activityReposts',
        'activityCandidates',
        'activityClaimSent',
      ].sort(),
    );
  });

  it('every fixture is an ActivityViewModel', () => {
    expectTypeOf(activityFixtures.activityLoading).toExtend<ActivityViewModel>();
    expectTypeOf(activityFixtures.activityError).toExtend<ActivityViewModel>();
    expectTypeOf(activityFixtures.activityOffline).toExtend<ActivityViewModel>();
    for (const fixture of READY) {
      expectTypeOf(fixture).toExtend<ActivityViewModel>();
      expect(fixture.status).toBe('ready');
    }
    expect(activityFixtures.activityError).toMatchObject({ status: 'error', code: 'unavailable' });
    expect(activityFixtures.activityStale.stale).toBe(true);
  });

  it('holds only the kinds Activity draws', () => {
    for (const fixture of READY) {
      const data = dataOf(fixture);
      const rows = [...data.pinned, ...data.days.flatMap((day) => day.rows)];
      for (const row of rows) {
        const n = row.notification;
        expect(isShownInActivity(n), n.type).toBe(true);
        // Only a single new follower and an unclaimed person's claim prompt carry an action.
        if (n.type === 'follow' && n.actorCount === 1) {
          expect(row.action?.kind).toBe('follow');
        } else if (n.type === 'claim_prompt') {
          expect(n.person.claimed).toBe(false);
          expect(row.action?.kind).toBe('claim');
        } else {
          expect(row.action).toBeNull();
        }
      }
    }
  });

  it('today and yesterday are relative', () => {
    const today = localDateTimeIn('America/New_York', new Date()).date;
    const mixed = dataOf(activityFixtures.activityMixed);
    expect(mixed.zone).toBe('America/New_York');
    expect(mixed.days[0]?.date).toBe(today);
    expect(mixed.days).toHaveLength(2);
    expect((mixed.days[1]?.date ?? today) < today).toBe(true);
  });

  it('draws each state the screen needs', () => {
    const mixed = dataOf(activityFixtures.activityMixed);
    const mixedRows = mixed.days.flatMap((day) => day.rows);
    expect(mixedRows.filter((row) => !row.notification.read)).toHaveLength(1);
    expect(mixed.days[0]?.rows.map((row) => row.notification.type)).toEqual([
      'public_declaration',
      'public_declaration',
      'account_notice',
      'like',
    ]);
    const grouped = mixed.days[0]?.rows[3]?.notification;
    expect(grouped?.actors).toHaveLength(2);
    expect(grouped?.actorCount).toBe(3);
    expect(mixed.days[1]?.rows.map((row) => row.notification.type)).toEqual([
      'deadline_reminder',
      'public_declaration',
    ]);
    expect(mixed.pinned).toEqual([]);

    const pinned = dataOf(activityFixtures.activityPinned);
    expect(pinned.pinned.map((row) => row.notification.type)).toEqual([
      'deadline_changed',
      'deadline_changed',
      'claim_prompt',
    ]);
    expect(pinned.pinned.every((row) => row.notification.pinned && !row.notification.read)).toBe(
      true,
    );
    // The day groups are activityMixed's: no claim prompt stands in a day.
    expect(pinned.days.map((day) => day.date)).toEqual(mixed.days.map((day) => day.date));
    expect(pinned.days.flatMap((day) => day.rows.map((row) => row.notification.id))).toEqual(
      mixedRows.map((row) => row.notification.id),
    );

    const reminders = dataOf(activityFixtures.activityReminders);
    expect(reminders.days).toHaveLength(1);
    expect(reminders.days[0]?.rows).toHaveLength(3);

    expect(dataOf(activityFixtures.activityEmpty).days).toEqual([]);
    expect(dataOf(activityFixtures.activityPushOff).push.permission).toBe('denied');
    expect(dataOf(activityFixtures.activityPushBlocked).push.permission).toBe('blocked');
    expect(dataOf(activityFixtures.activityLoadingMore).list.status).toBe('loadingMore');
    expect(dataOf(activityFixtures.activityMoreFailed).list.status).toBe('moreFailed');
  });

  it('carries the long text', () => {
    const { pinned, days } = dataOf(activityFixtures.activityLongText);
    const rows = [...pinned, ...days.flatMap((day) => day.rows)].map((row) => row.notification);
    const titles = rows.flatMap((n) => ('office' in n ? [n.office.title] : []));
    expect(titles).toHaveLength(7);
    expect(new Set(titles)).toEqual(new Set([LONG_TEXT.officeTitle]));
    const handles = rows.flatMap((n) => n.actors.map((actor) => actor.handle));
    expect(new Set(handles)).toEqual(new Set([LONG_TEXT.handle]));
    const people = rows.flatMap((n) => ('person' in n && n.person !== null ? [n.person.name] : []));
    expect(people).toEqual([LONG_TEXT.personName, LONG_TEXT.personName]);
    expect(rows.flatMap((n) => (n.type === 'comment' ? [n.comment.excerpt.length] : []))).toEqual([
      140,
    ]);
  });

  it('draws the registrations, votes and money reports', () => {
    const rows = dataOf(activityFixtures.activityAlerts).days.flatMap((day) => day.rows);
    expect(rows.map((row) => row.notification.type)).toEqual([
      'new_vote',
      'new_money',
      'new_registration',
      'new_vote',
      'new_vote',
      'new_money',
      'new_registration',
    ]);
    expect(rows.filter((row) => !row.notification.read)).toHaveLength(3);
    expect(rows.every((row) => row.href?.startsWith('/c/'))).toBe(true);
    // The last of each kind holds the longest names.
    const long = rows.slice(-3).map((row) => row.notification);
    for (const n of long) {
      expect('person' in n && n.person?.name).toBe(LONG_TEXT.personName);
    }
  });

  it('draws certified results and new holders, which open the office page', () => {
    const rows = dataOf(activityFixtures.activityOfficeNews).days.flatMap((day) => day.rows);
    expect(rows.map((row) => row.notification.type)).toEqual([
      'result_certified',
      'holder_changed',
      'result_certified',
      'holder_changed',
      'holder_changed',
      'result_certified',
      'holder_changed',
    ]);
    // The first two stand for many offices, and open the list of what the person follows.
    const [results, holders, ...rest] = rows.map((row) => row.href);
    expect([results, holders]).toEqual(['/profile?list=following', '/profile?list=following']);
    expect(rest.every((href) => href?.startsWith('/office/'))).toBe(true);
  });

  it('draws the social rows of each new state', () => {
    const social = dataOf(activityFixtures.activitySocial);
    const rows = social.days.flatMap((day) => day.rows);
    expect(rows.map((row) => row.notification.type)).toEqual([
      'like',
      'comment',
      'reply',
      'tag',
      'follow',
      'like',
      'follow',
      'report_outcome',
      'report_outcome',
    ]);
    expect(rows.filter((row) => row.action !== null)).toHaveLength(1);
    const outcomes = rows.flatMap((row) =>
      row.notification.type === 'report_outcome' ? [row.notification.outcome] : [],
    );
    expect(outcomes.sort()).toEqual(['actioned', 'dismissed']);
    for (const row of rows) {
      const n = row.notification;
      if ('post' in n) expect(n.post.thumb).not.toBeNull();
    }

    const back = dataOf(activityFixtures.activityFollowBack).days.flatMap((day) => day.rows);
    expect(back).toHaveLength(1);
    expect(back[0]?.action).toMatchObject({ kind: 'follow', following: true });

    const notices = dataOf(activityFixtures.activityAccountNotices).days.flatMap((day) => day.rows);
    expect(
      notices.map((row) =>
        row.notification.type === 'account_notice' ? row.notification.notice : null,
      ),
    ).toEqual(['suspended', 'restored', 'content_removed', 'post_failed', 'profile_reset']);
    expect(notices.map((row) => row.href)).toEqual([
      '/settings',
      '/settings',
      '/activity',
      '/activity',
      '/profile',
    ]);
  });

  it('draws grouped and single reposts beside a like', () => {
    const today = localDateTimeIn('America/New_York', new Date()).date;
    const reposts = dataOf(activityFixtures.activityReposts);
    expect(reposts.days).toHaveLength(2);
    expect(reposts.days[0]?.date).toBe(today);
    const [grouped] = reposts.days[0]?.rows ?? [];
    expect(reposts.days[0]?.rows).toHaveLength(1);
    expect(grouped?.notification).toMatchObject({
      type: 'repost',
      count: 3,
      actorCount: 3,
      read: false,
    });
    expect(grouped?.notification.actors.map((actor) => actor.handle)).toEqual([
      'test_ames',
      'test_bell',
      'test_cruz',
    ]);
    const yesterday = reposts.days[1]?.rows ?? [];
    expect(yesterday.map((row) => row.notification.type)).toEqual(['repost', 'like']);
    expect(yesterday[0]?.notification).toMatchObject({ actorCount: 1, read: true });
    for (const row of [...(reposts.days[0]?.rows ?? []), ...yesterday]) {
      const n = row.notification;
      if (n.type !== 'repost' && n.type !== 'like') throw new Error(n.type);
      // A repost row opens the original post.
      expect(row.href).toBe(`/p/${n.post.id}`);
      expect(row.action).toBeNull();
    }
  });

  it("pins the unclaimed person's claim prompt after the changed deadlines", () => {
    const pinned = dataOf(activityFixtures.activityPinned).pinned;
    const prompt = pinned[2];
    if (prompt?.notification.type !== 'claim_prompt') throw new Error('a pinned claim prompt');
    expect(prompt.notification.person.name).toBe('Fixture Candidate Ortiz');
    expect(prompt.notification.person.claimed).toBe(false);
    expect(prompt.notification.office.officeTypeId).toBe('county-treasurer');
    expect(prompt.href).toBe('/c/fixture-candidate-ortiz');
    expect(prompt.action).toMatchObject({ kind: 'claim', status: 'idle' });

    const sent = dataOf(activityFixtures.activityClaimSent);
    expect(sent.pinned.map((row) => row.notification.id)).toEqual(
      pinned.map((row) => row.notification.id),
    );
    expect(sent.pinned[2]?.action).toMatchObject({ kind: 'claim', status: 'sent' });
    expect(sent.pinned.slice(0, 2).every((row) => row.action === null)).toBe(true);
  });

  it('draws the candidate rows over two days', () => {
    const today = localDateTimeIn('America/New_York', new Date()).date;
    const candidates = dataOf(activityFixtures.activityCandidates);
    expect(candidates.pinned).toEqual([]);
    expect(candidates.days).toHaveLength(2);
    expect(candidates.days[0]?.date).toBe(today);
    const rows = candidates.days.flatMap((day) => day.rows);
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => !row.notification.read)).toHaveLength(2);
    const kinds = rows.map((row) => {
      const n = row.notification;
      if (n.type === 'claim_decision') return `claim_decision:${n.decision}`;
      if (n.type === 'account_notice') return `account_notice:${n.notice}`;
      if (n.type === 'help_offer') return `help_offer:${String(n.actorCount)}`;
      return n.type;
    });
    expect([...kinds].sort()).toEqual(
      [
        'new_filing',
        'claim_decision:approved',
        'claim_decision:rejected',
        'claim_decision:revoked',
        'help_offer:3',
        'help_offer:1',
        'account_notice:links_approved',
        'account_notice:links_rejected',
        'claim_prompt',
      ].sort(),
    );
    const grouped = rows.find(
      (row) => row.notification.type === 'help_offer' && row.notification.actorCount === 3,
    );
    expect(grouped?.notification.count).toBe(3);
    expect(grouped?.notification.actors).toHaveLength(3);

    // The opened claim prompt stands in yesterday's group, its stored flag kept, with its action.
    const yesterday = candidates.days[1]?.rows ?? [];
    const opened = yesterday.find((row) => row.notification.type === 'claim_prompt');
    expect(opened?.notification).toMatchObject({ pinned: true, read: true });
    expect(opened?.action).toMatchObject({ kind: 'claim', status: 'idle' });

    for (const row of rows) {
      const n = row.notification;
      if (n.type === 'help_offer') expect(row.href).toBe('/profile');
      if (n.type === 'new_filing' || n.type === 'claim_prompt' || n.type === 'claim_decision') {
        expect(row.href).toBe(`/c/${n.person.slug}`);
      }
      if (n.type === 'account_notice') {
        expect(n.subjectType).toBe('person');
        expect(row.href).toBe(`/c/${n.subjectId}`);
      }
    }
  });
});

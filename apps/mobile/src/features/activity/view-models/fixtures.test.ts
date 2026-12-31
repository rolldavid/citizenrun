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
  activityFixtures.activityChats,
  activityFixtures.activityRaces,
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
        'activityChats',
        'activityRaces',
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
      for (const row of data.rows) {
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

  it('its rows are of today and of the day before', () => {
    const now = Date.now();
    const mixed = dataOf(activityFixtures.activityMixed);
    expect(mixed.zone).toBe('America/New_York');
    const days = mixed.rows.map(
      (row) => localDateTimeIn(mixed.zone, new Date(row.notification.createdAt)).date,
    );
    expect(new Set(days).size).toBe(2);
    expect(days[0]).toBe(localDateTimeIn(mixed.zone, new Date(now)).date);
    expect([...days].sort().reverse()).toEqual(days);
  });

  it('draws each state the screen needs', () => {
    const mixed = dataOf(activityFixtures.activityMixed);
    expect(mixed.rows.filter((row) => row.fresh)).toHaveLength(1);
    expect(mixed.rows.map((row) => row.notification.type)).toEqual([
      'public_declaration',
      'public_declaration',
      'account_notice',
      'room_reply',
      'deadline_reminder',
      'public_declaration',
    ]);
    const grouped = mixed.rows[3]?.notification;
    expect(grouped?.actors).toHaveLength(2);
    expect(grouped?.actorCount).toBe(3);

    const { rows } = dataOf(activityFixtures.activityPinned);
    const first = rows.slice(0, 3);
    expect(first.map((row) => row.notification.type)).toEqual([
      'deadline_changed',
      'deadline_changed',
      'claim_prompt',
    ]);
    expect(first.every((row) => row.notification.pinned && row.fresh)).toBe(true);
    // The others are activityMixed's.
    expect(rows.slice(3).map((row) => row.notification.id)).toEqual(
      mixed.rows.map((row) => row.notification.id),
    );

    expect(dataOf(activityFixtures.activityReminders).rows).toHaveLength(3);
    expect(dataOf(activityFixtures.activityEmpty).rows).toEqual([]);
    expect(dataOf(activityFixtures.activityPushOff).push.permission).toBe('denied');
    expect(dataOf(activityFixtures.activityPushBlocked).push.permission).toBe('blocked');
    expect(dataOf(activityFixtures.activityLoadingMore).list.status).toBe('loadingMore');
    expect(dataOf(activityFixtures.activityMoreFailed).list.status).toBe('moreFailed');
  });

  it('carries the long text', () => {
    const rows = dataOf(activityFixtures.activityLongText).rows.map((row) => row.notification);
    const titles = rows.flatMap((n) => ('office' in n ? [n.office.title] : []));
    expect(titles).toHaveLength(7);
    expect(new Set(titles)).toEqual(new Set([LONG_TEXT.officeTitle]));
    const handles = rows.flatMap((n) => n.actors.map((actor) => actor.handle));
    expect(new Set(handles)).toEqual(new Set([LONG_TEXT.handle]));
    const people = rows.flatMap((n) => ('person' in n && n.person !== null ? [n.person.name] : []));
    expect(people).toEqual([LONG_TEXT.personName, LONG_TEXT.personName]);
    expect(rows.flatMap((n) => (n.type === 'room_reply' ? [n.room.name] : []))).toEqual([
      LONG_TEXT.officeTitle,
    ]);
  });

  it('draws the registrations, votes and money reports', () => {
    const rows = dataOf(activityFixtures.activityAlerts).rows;
    expect(rows.map((row) => row.notification.type)).toEqual([
      'new_vote',
      'new_money',
      'new_registration',
      'new_vote',
      'new_vote',
      'new_money',
      'new_registration',
    ]);
    expect(rows.filter((row) => row.fresh)).toHaveLength(3);
    expect(rows.every((row) => row.href?.startsWith('/c/'))).toBe(true);
    // The last of each kind holds the longest names.
    const long = rows.slice(-3).map((row) => row.notification);
    for (const n of long) {
      expect('person' in n && n.person?.name).toBe(LONG_TEXT.personName);
    }
  });

  it('draws certified results and new holders, which open the office page', () => {
    const rows = dataOf(activityFixtures.activityOfficeNews).rows;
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

  it('draws the followers, the reports and the notices about the account', () => {
    const social = dataOf(activityFixtures.activitySocial);
    const rows = social.rows;
    expect(rows.map((row) => row.notification.type)).toEqual([
      'follow',
      'follow',
      'report_outcome',
      'report_outcome',
    ]);
    expect(rows.filter((row) => row.action !== null)).toHaveLength(1);
    const outcomes = rows.flatMap((row) =>
      row.notification.type === 'report_outcome' ? [row.notification.outcome] : [],
    );
    expect(outcomes.sort()).toEqual(['actioned', 'dismissed']);

    const back = dataOf(activityFixtures.activityFollowBack).rows;
    expect(back).toHaveLength(1);
    expect(back[0]?.action).toMatchObject({ kind: 'follow', following: true });

    const notices = dataOf(activityFixtures.activityAccountNotices).rows;
    expect(
      notices.map((row) =>
        row.notification.type === 'account_notice' ? row.notification.notice : null,
      ),
    ).toEqual(['suspended', 'restored', 'content_removed', 'profile_reset']);
    expect(notices.map((row) => row.href)).toEqual([
      '/settings',
      '/settings',
      '/activity',
      '/profile',
    ]);
  });

  it('draws what the chats tell, each to its chat', () => {
    const rows = dataOf(activityFixtures.activityChats).rows;
    const kinds = ['group_invited', 'new_chat', 'room_reply', 'discussion_added'];
    expect(new Set(rows.map((row) => row.notification.type))).toEqual(new Set(kinds));
    expect(rows.filter((row) => row.fresh)).toHaveLength(3);
    expect(rows.every((row) => /^\/(chats|messages)(\/|$)/.test(row.href ?? ''))).toBe(true);
  });

  it('draws every news of a candidate, and a result of somebody the reader follows', () => {
    const rows = dataOf(activityFixtures.activityRaces).rows;
    const news = rows.flatMap(({ notification: n }) =>
      n.type === 'candidacy_changed' ? [n.news] : [],
    );
    expect(new Set(news)).toEqual(
      new Set(['withdrawn', 'on_ballot', 'again', 'qualified', 'advanced', 'disqualified']),
    );
    expect(
      rows.find((row) => row.notification.type === 'result_certified')?.notification,
    ).toMatchObject({ person: { name: 'Fixture Candidate Lee' } });
  });

  it("puts the unclaimed person's claim prompt after the changed deadlines", () => {
    const { rows } = dataOf(activityFixtures.activityPinned);
    const prompt = rows[2];
    if (prompt?.notification.type !== 'claim_prompt') throw new Error('a claim prompt');
    expect(prompt.notification.person.name).toBe('Fixture Candidate Ortiz');
    expect(prompt.notification.person.claimed).toBe(false);
    expect(prompt.notification.office.officeTypeId).toBe('county-treasurer');
    expect(prompt.href).toBe('/c/fixture-candidate-ortiz');
    expect(prompt.action).toMatchObject({ kind: 'claim', status: 'idle' });

    const sent = dataOf(activityFixtures.activityClaimSent);
    expect(sent.rows.map((row) => row.notification.id)).toEqual(
      rows.map((row) => row.notification.id),
    );
    expect(sent.rows[2]?.action).toMatchObject({ kind: 'claim', status: 'sent' });
    expect(sent.rows.slice(0, 2).every((row) => row.action === null)).toBe(true);
  });

  it('draws the candidate rows over two days', () => {
    const candidates = dataOf(activityFixtures.activityCandidates);
    const rows = candidates.rows;
    const days = rows.map(
      (row) => localDateTimeIn(candidates.zone, new Date(row.notification.createdAt)).date,
    );
    expect(new Set(days).size).toBe(2);
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.fresh)).toHaveLength(2);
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
    const yesterday = rows.filter((_, index) => days[index] !== days[0]);
    const opened = yesterday.find((row) => row.notification.type === 'claim_prompt');
    expect(opened?.notification).toMatchObject({ pinned: true, read: true });
    expect(opened?.action).toMatchObject({ kind: 'claim', status: 'idle' });

    for (const row of rows) {
      const n = row.notification;
      if (n.type === 'help_offer') {
        expect(row.href).toBe(n.actorCount === 1 ? '/u/test_bell' : '/profile');
      }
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

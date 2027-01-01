import { describe, expect, it } from 'vitest';
import { AccountNoticeKindSchema } from '../jobs.ts';
import { routeClassOf } from '../web/route-classes.ts';
import { notificationDeepLink, usesGenericAlert } from './deep-links.ts';
import type { DeepLinkInput } from './deep-links.ts';

const POST_ID = '0195a7e0-0000-7000-8000-000000000001';
const ORIGINAL_ID = '0195a7e0-0000-7000-8000-000000000002';
const CONVERSATION_ID = '0195a7e0-0000-7000-8000-000000000003';
const HANDLE = 'test_1';
const PERSON = 'fixture-person-1';
const OFFICE = 'fixture-office-1';

const ROWS: readonly { input: DeepLinkInput; path: string }[] = [
  { input: { type: 'like', postId: POST_ID }, path: `/p/${POST_ID}` },
  { input: { type: 'comment', postId: POST_ID }, path: `/p/${POST_ID}` },
  { input: { type: 'reply', postId: POST_ID }, path: `/p/${POST_ID}` },
  { input: { type: 'repost', originalId: ORIGINAL_ID }, path: `/p/${ORIGINAL_ID}` },
  { input: { type: 'follow', actorHandle: HANDLE }, path: '/u/test_1' },
  { input: { type: 'tag', postId: POST_ID }, path: `/p/${POST_ID}` },
  { input: { type: 'help_offer', actorHandle: 'test_helper' }, path: '/u/test_helper' },
  // Several who offered: the own profile has the list of them all.
  { input: { type: 'help_offer', actorHandle: null }, path: '/profile' },
  {
    input: { type: 'new_filing', personSlug: PERSON, generic: false },
    path: '/c/fixture-person-1',
  },
  {
    input: { type: 'candidacy_changed', personSlug: PERSON, generic: false },
    path: '/c/fixture-person-1',
  },
  {
    input: { type: 'public_declaration', officeSlug: OFFICE, generic: false },
    path: '/office/fixture-office-1',
  },
  {
    input: { type: 'new_chat', conversationId: CONVERSATION_ID },
    path: `/messages/${CONVERSATION_ID}`,
  },
  { input: { type: 'group_invited' }, path: '/chats/requests' },
  {
    input: { type: 'discussion_added', roomId: CONVERSATION_ID },
    path: `/chats/discussion/${CONVERSATION_ID}`,
  },
  { input: { type: 'discussion_added', roomId: null }, path: '/chats' },
  {
    input: { type: 'room_reply', room: { kind: 'group', id: CONVERSATION_ID } },
    path: `/chats/group/${CONVERSATION_ID}`,
  },
  {
    input: { type: 'room_reply', room: { kind: 'discussion', id: CONVERSATION_ID } },
    path: `/chats/discussion/${CONVERSATION_ID}`,
  },
  { input: { type: 'room_reply', room: null }, path: '/chats' },
  {
    input: { type: 'group_active', roomId: CONVERSATION_ID },
    path: `/chats/group/${CONVERSATION_ID}`,
  },
  {
    input: { type: 'claim_prompt', personSlug: PERSON, generic: false },
    path: '/c/fixture-person-1',
  },
  {
    input: { type: 'deadline_reminder', officeSlug: OFFICE, declared: true, generic: false },
    path: '/office/fixture-office-1/run',
  },
  {
    input: { type: 'deadline_changed', officeSlug: OFFICE, generic: false },
    path: '/office/fixture-office-1/run',
  },
  {
    input: { type: 'government_ends', officeSlug: OFFICE, generic: false },
    path: '/office/fixture-office-1/run',
  },
  { input: { type: 'claim_decision', personSlug: PERSON }, path: '/c/fixture-person-1' },
  {
    input: { type: 'new_registration', personSlug: PERSON, generic: false },
    path: '/c/fixture-person-1',
  },
  { input: { type: 'new_vote', personSlug: PERSON }, path: '/c/fixture-person-1/record' },
  { input: { type: 'new_money', personSlug: PERSON }, path: '/c/fixture-person-1/funding' },
  {
    input: { type: 'result_certified', officeSlug: OFFICE },
    path: `/office/${OFFICE}?section=results`,
  },
  { input: { type: 'holder_changed', officeSlug: OFFICE }, path: `/office/${OFFICE}` },
  { input: { type: 'result_certified', officeSlug: null }, path: '/profile?list=following' },
  { input: { type: 'holder_changed', officeSlug: null }, path: '/profile?list=following' },
  { input: { type: 'report_outcome' }, path: '/activity' },
  { input: { type: 'admin_alert' }, path: '/admin/queue' },
  {
    input: { type: 'message', conversationId: CONVERSATION_ID },
    path: `/messages/${CONVERSATION_ID}`,
  },
];

const NOTICE_PATHS = {
  suspended: '/settings',
  restored: '/settings',
  content_removed: '/activity',
  post_failed: '/activity',
  export_ready: '/settings',
  profile_reset: '/profile',
  links_approved: '/c/fixture-person-1',
  links_rejected: '/c/fixture-person-1',
  chat_removed: '/activity',
  chat_read_only: '/activity',
  way_in_added: '/settings/account',
  way_in_requested: '/settings/account',
  way_in_removed: '/settings/account',
  way_in_not_added: '/settings/account',
} as const;

describe('notificationDeepLink', () => {
  for (const row of ROWS) {
    it(`${row.input.type} opens ${row.path}`, () => {
      expect(notificationDeepLink(row.input)).toBe(row.path);
    });
  }

  for (const notice of AccountNoticeKindSchema.options) {
    it(`account_notice ${notice} opens ${NOTICE_PATHS[notice]}`, () => {
      expect(notificationDeepLink({ type: 'account_notice', notice, personSlug: PERSON })).toBe(
        NOTICE_PATHS[notice],
      );
    });
  }

  it('every path but the admin queue is a route of the app', () => {
    const paths = [
      ...ROWS.filter((row) => row.input.type !== 'admin_alert').map((row) => row.path),
      ...Object.values(NOTICE_PATHS),
    ];
    for (const path of paths) {
      expect(routeClassOf(path), path).not.toBe('unknown');
    }
  });

  it("a followed office's reminder opens the office", () => {
    expect(
      notificationDeepLink({
        type: 'deadline_reminder',
        officeSlug: OFFICE,
        declared: false,
        generic: false,
      }),
    ).toBe('/office/fixture-office-1');
  });

  it('private declarations stay generic', () => {
    const generic: DeepLinkInput[] = [
      { type: 'new_filing', personSlug: PERSON, generic: true },
      { type: 'new_registration', personSlug: PERSON, generic: true },
      { type: 'candidacy_changed', personSlug: PERSON, generic: true },
      { type: 'claim_prompt', personSlug: PERSON, generic: true },
      { type: 'public_declaration', officeSlug: OFFICE, generic: true },
      { type: 'deadline_reminder', officeSlug: OFFICE, declared: true, generic: true },
      { type: 'deadline_reminder', officeSlug: OFFICE, declared: false, generic: true },
      { type: 'deadline_changed', officeSlug: OFFICE, generic: true },
      { type: 'government_ends', officeSlug: OFFICE, generic: true },
    ];
    for (const input of generic) {
      expect(notificationDeepLink(input), input.type).toBe('/profile');
    }
  });

  it('the record and money links are the person page sections', () => {
    expect(notificationDeepLink({ type: 'new_vote', personSlug: 'a/b' })).toBe('/c/a%2Fb/record');
    expect(notificationDeepLink({ type: 'new_money', personSlug: 'x?y' })).toBe('/c/x%3Fy/funding');
    for (const path of ['/c/fixture-person-1/record', '/c/fixture-person-1/funding']) {
      expect(routeClassOf(path), path).toBe('record_page');
    }
  });

  it('segments are encoded', () => {
    expect(notificationDeepLink({ type: 'follow', actorHandle: 'a.b_c' })).toBe('/u/a.b_c');
    expect(
      notificationDeepLink({ type: 'public_declaration', officeSlug: 'a/b', generic: false }),
    ).toBe('/office/a%2Fb');
    expect(
      notificationDeepLink({ type: 'deadline_changed', officeSlug: 'a/b', generic: false }),
    ).toBe('/office/a%2Fb/run');
    expect(notificationDeepLink({ type: 'claim_decision', personSlug: 'x?y#z' })).toBe(
      '/c/x%3Fy%23z',
    );
    expect(
      notificationDeepLink({ type: 'account_notice', notice: 'links_approved', personSlug: 'a/b' }),
    ).toBe('/c/a%2Fb');
  });

  it('a links notice needs its person', () => {
    expect(() =>
      notificationDeepLink({ type: 'account_notice', notice: 'links_approved', personSlug: null }),
    ).toThrow(RangeError);
    expect(() =>
      notificationDeepLink({ type: 'account_notice', notice: 'links_rejected', personSlug: null }),
    ).toThrow(RangeError);
    expect(
      notificationDeepLink({ type: 'account_notice', notice: 'suspended', personSlug: null }),
    ).toBe('/settings');
  });
});

describe('usesGenericAlert', () => {
  it('only a private declaration with names off stays generic', () => {
    expect(usesGenericAlert(null)).toBe(false);
    expect(usesGenericAlert({ isPublic: false, nameInAlerts: false })).toBe(true);
    expect(usesGenericAlert({ isPublic: false, nameInAlerts: true })).toBe(false);
    expect(usesGenericAlert({ isPublic: true, nameInAlerts: false })).toBe(false);
    expect(usesGenericAlert({ isPublic: true, nameInAlerts: true })).toBe(false);
  });
});

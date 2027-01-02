import { ApiError } from '@citizenrun/shared';
import type { ConversationLookup, ConversationView, UserSummary } from '@citizenrun/shared';
import {
  FIRST_CONTACTS_PER_DAY,
  GROUP_NAME_MAX,
  INVITEES_PER_REQUEST,
  groupNameOf,
} from '@citizenrun/shared/rooms';
import { describe, expect, it } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ConversationPage } from '../data/use-conversations';

import {
  INVITED_MAX,
  NAME_MAX,
  NEW_PEOPLE_A_DAY,
  PICKER_QUERY_MAX,
  RECENT_MAX,
  nameErrorOf,
  newPeopleADay,
  normalizePickerQuery,
  pickOutcome,
  pickerResults,
  pickerStatus,
  recentRecipients,
  refusedName,
  refusedPeople,
} from './new-chat.build';

const VIEWER = '01890000-0000-7000-8000-000000003000';
const OTHER = '01890000-0000-7000-8000-000000003002';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(3100 + n).padStart(12, '0')}`;
}

function user(n: number): UserSummary {
  return fixtureUser({ id: id(n), handle: `test_user_${String(n)}`, avatar: null });
}

function conversation(
  n: number,
  other: UserSummary,
  state: ConversationView['state'] = 'active',
): ConversationPage['items'][number] {
  return {
    id: id(200 + n),
    other,
    state,
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: state === 'request_outgoing' ? 2 : null,
    linksClickable: state === 'active',
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T12:00:00.000Z',
  };
}

function page(
  items: ConversationPage['items'],
  nextCursor: string | null = null,
): ConversationPage {
  return { items, nextCursor };
}

describe('recentRecipients', () => {
  it('recent is the newest 10 active', () => {
    const items: ConversationPage['items'] = [];
    for (let n = 1; n <= 14; n += 1) {
      const state = n % 3 === 0 ? 'request_outgoing' : 'active';
      items.push(conversation(n, user(n), state));
    }
    // A repeated other: the same user again in a later active conversation.
    items.splice(4, 0, conversation(40, user(1)));
    const recent = recentRecipients(
      [page(items.slice(0, 7), 'next'), page(items.slice(7))],
      VIEWER,
    );
    const active = items.filter((item) => item.state === 'active').slice(0, RECENT_MAX);
    const expected = [...new Set(active.map((item) => item.other.id))];
    expect(recent.map((entry) => entry.user.id)).toEqual(expected);
    expect(expected).toHaveLength(RECENT_MAX - 1);
    expect(recent.some((entry) => entry.user.id === user(3).id)).toBe(false);
    expect(recent[0]?.href).toBe('/u/test_user_1');
  });

  it('drops the viewer and answers nothing with no pages', () => {
    const self = fixtureUser({ id: VIEWER, avatar: null });
    expect(recentRecipients([page([conversation(1, self)])], VIEWER)).toEqual([]);
    expect(recentRecipients(undefined, VIEWER)).toEqual([]);
  });
});

describe('pickerResults', () => {
  it('results drop the viewer', () => {
    const self = fixtureUser({ id: VIEWER, avatar: null });
    const results = pickerResults([user(1), self, user(2)], VIEWER);
    expect(results.map((entry) => entry.user.id)).toEqual([user(1).id, user(2).id]);
    expect(results[1]).toEqual({ user: user(2), href: '/u/test_user_2', onToggleFollow: null });
  });
});

describe('normalizePickerQuery', () => {
  it('query normalising', () => {
    expect(normalizePickerQuery('  @da ')).toBe('da');
    expect(normalizePickerQuery('@d')).toBeNull();
    expect(normalizePickerQuery('d')).toBeNull();
    expect(normalizePickerQuery('')).toBeNull();
    expect(normalizePickerQuery('@ ')).toBeNull();
    expect(normalizePickerQuery('@@da')).toBe('@da');
    expect(normalizePickerQuery('a'.repeat(250))).toBe('a'.repeat(PICKER_QUERY_MAX));
    expect(normalizePickerQuery('👍👍')).toBe('👍👍');
    expect(normalizePickerQuery('👍')).toBeNull();
  });
});

describe('pickerStatus', () => {
  it('picker status', () => {
    expect(pickerStatus(null, 'ready', 3)).toBe('idle');
    expect(pickerStatus(null, 'loading', 0)).toBe('idle');
    expect(pickerStatus('da', 'loading', 0)).toBe('loading');
    expect(pickerStatus('da', 'error', 0)).toBe('idle');
    expect(pickerStatus('da', 'ready', 0)).toBe('empty');
    expect(pickerStatus('da', 'ready', 2)).toBe('ready');
    expect(pickerStatus('da', 'idle', 0)).toBe('idle');
  });
});

describe('pickOutcome', () => {
  it('pick outcome', () => {
    // Whatever conversation the server names, the way leads to the person who was picked.
    const found: ConversationLookup = { conversation: conversation(1, user(2)), startMode: null };
    expect(pickOutcome(found, user(1).id)).toEqual({
      kind: 'open',
      href: `/chats/dm/to-${user(1).id}`,
      target: { userId: user(1).id },
    });
    for (const startMode of ['active', 'request'] as const) {
      expect(pickOutcome({ conversation: null, startMode }, OTHER)).toEqual({
        kind: 'open',
        href: `/chats/dm/to-${OTHER}`,
        target: { userId: OTHER },
      });
    }
    expect(pickOutcome({ conversation: null, startMode: 'not_allowed' }, OTHER)).toEqual({
      kind: 'refuse',
      code: 'messages_not_allowed',
    });
    expect(pickOutcome({ conversation: null, startMode: null }, OTHER)).toEqual({
      kind: 'refuse',
      code: 'not_found',
    });
  });
});

it('knows how many new people somebody may write to in a day, as the server counts', () => {
  expect(NEW_PEOPLE_A_DAY).toEqual(FIRST_CONTACTS_PER_DAY);
  const week = Date.parse('2026-11-23T12:00:00.000Z');
  expect(newPeopleADay('2026-11-16T12:00:00.000Z', week - 1)).toBe(5);
  expect(newPeopleADay('2026-11-16T12:00:00.000Z', week)).toBe(50);
});

describe('the name of a group', () => {
  it('is judged as the server judges it, as far as the app can', () => {
    expect([NAME_MAX, INVITED_MAX]).toEqual([GROUP_NAME_MAX, INVITEES_PER_REQUEST]);
    for (const raw of [
      'Neighbors',
      '  a \n b ',
      '',
      '   ',
      '\u200B',
      'x'.repeat(80),
      'x'.repeat(81),
      '🏫'.repeat(80),
      '🏫'.repeat(81),
    ]) {
      const judged = groupNameOf(raw);
      const code = judged.ok ? null : judged.code;
      expect(nameErrorOf(raw), JSON.stringify(raw)).toBe(code);
    }
  });

  it('reads what the server had against it', () => {
    const refusal = (name: 'not_allowed' | 'invalid_format' | 'invalid_type') =>
      refusedName(new ApiError('invalid_request', { fields: { name } }));
    expect(refusal('not_allowed')).toBe('links_not_allowed');
    expect(refusal('invalid_format')).toBe('invalid_format');
    expect(refusal('invalid_type')).toBe('invalid_format');
    expect(refusedName(new ApiError('rate_limited'))).toBeNull();
    expect(refusedName(new Error('no answer'))).toBeNull();
  });
});

describe('who cannot be invited', () => {
  it('is found by their place in the request', () => {
    const error = new ApiError('invite_not_allowed', {
      fields: { 'inviteeIds.1': 'not_allowed', 'inviteeIds.7': 'not_allowed', other: 'required' },
    });
    expect(refusedPeople(error, ['a', 'b', 'c'])).toEqual(['b']);
    expect(refusedPeople(new ApiError('internal'), ['a'])).toEqual([]);
  });
});

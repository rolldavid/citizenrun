import type { ConversationView, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ChatThread, ConversationEntry } from '../view-models/inbox.types';

import { chatPreview, chatTime, presentChatRow, presentRequestRow } from './present-chat-row';
import type { RowCtx } from './present-chat-row';

/** A stand-in for the translate function: the last part of the key, then its values. */
const t: TFunction = (key, vars) => {
  const word = key.split('.').at(-1) ?? key;
  return vars === undefined ? word : `${word}(${Object.values(vars).join('|')})`;
};

const ID = '01890000-0000-7000-8000-000000002701';
/** A Friday, 10 in the morning in New York. */
const ctx: RowCtx = {
  locale: 'en',
  now: new Date('2027-03-05T15:00:00.000Z'),
  zone: 'America/New_York',
};

function thread(fields: Partial<ChatThread> = {}): ChatThread {
  return {
    kind: 'discussion',
    id: ID,
    title: 'School Board, District 3',
    subtitle: 'Cedar Bend',
    photo: null,
    activityAt: '2027-03-05T14:42:00.000Z',
    preview: {
      author: 'Lee',
      own: false,
      text: 'Is there an agenda yet?',
      attachment: null,
      shared: false,
    },
    unread: true,
    muted: false,
    subject: null,
    personId: null,
    ...fields,
  };
}

function subject(kind: 'office' | 'person'): ChatThread['subject'] {
  return {
    kind,
    id: ID,
    slug: 'zz-fixture',
    name: 'Fixture',
    place: null,
    photo: null,
    photoCredit: null,
    standing: 'current',
    officeTypeId: 'school-board',
  };
}

describe('chatTime', () => {
  it('is the time today, then Yesterday, the weekday for a week, then the date', () => {
    const time = (iso: string): string => chatTime(iso, t, ctx).replace(/\s/gu, ' ');
    expect(time('2027-03-05T14:42:00.000Z')).toBe('9:42 AM');
    // Half past eleven at night the day before, where the device is.
    expect(time('2027-03-05T04:30:00.000Z')).toBe('yesterday');
    expect(time('2027-03-03T15:00:00.000Z')).toBe('Wednesday');
    expect(time('2027-02-27T15:00:00.000Z')).toBe('Saturday');
    // The same weekday a week ago is a date, or it would read as today's.
    expect(time('2027-02-26T15:00:00.000Z')).toBe('Feb 26');
    expect(time('2026-12-31T15:00:00.000Z')).toBe('Dec 31, 2026');
    // A device whose clock runs behind.
    expect(time('2027-03-06T15:00:00.000Z')).toBe('10:00 AM');
  });
});

describe('chatPreview', () => {
  const said = (kind: ChatThread['kind'], preview: Partial<ChatThread['preview']>): string =>
    chatPreview(
      thread({
        kind,
        preview: {
          author: 'Lee',
          own: false,
          text: null,
          attachment: null,
          shared: false,
          ...preview,
        },
      }),
      t,
    );

  it('says who wrote and what', () => {
    expect(said('discussion', { text: 'Hello' })).toBe('said(Lee|Hello)');
    expect(said('group', { text: 'Hello', own: true })).toBe('said(you|Hello)');
    // Between two people the row already says who.
    expect(said('dm', { text: 'Hello' })).toBe('Hello');
    expect(said('dm', { text: 'Hello', own: true })).toBe('said(you|Hello)');
    // An author who may not be named.
    expect(said('group', { text: 'Hello', author: null })).toBe('Hello');
  });

  it('names what was sent without words', () => {
    expect(said('dm', { attachment: 'photo' })).toBe('photo');
    expect(said('dm', { attachment: 'video' })).toBe('video');
    expect(said('group', { attachment: 'file' })).toBe('said(Lee|file)');
    expect(said('dm', { attachment: 'photo', text: 'Look' })).toBe('Look');
    expect(said('dm', { shared: true })).toBe('shared');
    expect(said('dm', {})).toBe('removed');
  });

  it('invites to write first where nobody has', () => {
    expect(chatPreview(thread({ preview: null }), t)).toBe('start');
  });
});

describe('presentChatRow', () => {
  const row = (fields: Partial<ChatThread>, selected = false) =>
    presentChatRow({ thread: thread(fields), href: '/x' }, t, ctx, selected);

  it('gives each kind its picture and its words', () => {
    expect(row({ subject: subject('office') })).toMatchObject({
      picture: { kind: 'office', illustration: 'school-board' },
      detail: 'detail(discussion|Cedar Bend)',
      title: 'School Board, District 3',
    });
    // An office whose type is not known still has a drawing.
    expect(row({ subject: null }).picture).toEqual({
      kind: 'office',
      illustration: 'city-council',
    });
    expect(row({ subject: subject('person'), title: 'Lee Fixture', subtitle: null })).toMatchObject(
      { picture: { kind: 'person', name: 'Lee Fixture', image: null }, detail: 'discussion' },
    );
    expect(row({ kind: 'group', title: 'Neighbors' })).toMatchObject({
      picture: { kind: 'group', name: 'Neighbors' },
      detail: 'group',
    });
    expect(row({ kind: 'dm', title: 'Dana' })).toMatchObject({
      picture: { kind: 'person', name: 'Dana' },
      detail: 'dm',
    });
  });

  it('the open chat is never unread, and a muted one says so', () => {
    expect(row({}).unread).toBe(true);
    expect(row({}, true)).toMatchObject({ unread: false, selected: true });
    expect(row({}).muted).toBeNull();
    expect(row({ muted: true }).muted).toBe('muted');
  });
});

describe('presentRequestRow', () => {
  type Last = NonNullable<ConversationView['lastMessage']>;

  function request(last: Partial<Last> | null, name: string | null = 'Jo Fixture') {
    const entry: ConversationEntry = {
      href: `/chats/dm/${ID}`,
      conversation: {
        id: ID,
        other: fixtureUser({ handle: 'test_jo', name, avatar: null }),
        state: 'request_incoming',
        muted: false,
        unread: true,
        lastReadId: null,
        otherLastReadId: null,
        canSend: false,
        requestMessagesLeft: null,
        linksClickable: false,
        unverifiedCandidate: false,
        createdAt: '2027-03-04T15:00:00.000Z',
        lastMessage:
          last === null
            ? null
            : {
                id: ID,
                isOwn: false,
                kind: 'text',
                sharedType: null,
                preview: 'A fixture line.',
                hidden: false,
                removed: false,
                createdAt: '2027-03-05T14:42:00.000Z',
                ...last,
              },
      },
    };
    return presentRequestRow(entry, t, ctx, false);
  }

  it('says who asks and the first words', () => {
    expect(request({})).toMatchObject({
      title: 'Jo Fixture',
      detail: '@test_jo',
      preview: 'A fixture line.',
      unread: true,
      href: `/chats/dm/${ID}`,
    });
    expect(request({}, null)).toMatchObject({ title: '@test_jo', detail: 'dm' });
  });

  it('never shows the words of a hidden or a removed message', () => {
    expect(request({ hidden: true }).preview).toBe('hidden');
    expect(request({ removed: true, hidden: true }).preview).toBe('removed');
    expect(request({ removed: true, kind: 'photo' }).preview).toBe('removed');
    expect(request({ preview: null }).preview).toBe('removed');
    expect(request({ kind: 'photo', preview: 'Words with it' }).preview).toBe('photo');
    expect(request({ kind: 'shared', sharedType: 'user' }).preview).toBe('sharedUser');
    // With no message left, the time is the conversation's own.
    expect(request(null)).toMatchObject({ preview: 'removed', time: 'yesterday' });
  });
});

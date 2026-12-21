import type { ConversationLastMessage, ConversationView, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { ConversationEntry } from '../view-models/inbox.types';

import { conversationPreview, presentConversationRow } from './present-conversation-row';
import type { PresentCtx } from './present-conversation-row';

/** A stand-in for the translate function: the key, then its values, so a case reads both. */
const t: TFunction = (key, vars) =>
  vars === undefined
    ? key
    : `${key}(${Object.entries(vars)
        .map(([name, value]) => `${name}=${String(value)}`)
        .join(',')})`;

const NOW = new Date('2027-03-05T15:00:00.000Z');
const ctx: PresentCtx = { locale: 'en', now: NOW };
const THREE_HOURS_BEFORE = '2027-03-05T12:00:00.000Z';
const ID = '01890000-0000-7000-8000-000000002701';
const OTHER_ID = '01890000-0000-7000-8000-000000002702';

function last(fields: Partial<ConversationLastMessage> = {}): ConversationLastMessage {
  return {
    id: '01890000-0000-7000-8000-000000002711',
    isOwn: false,
    kind: 'text',
    sharedType: null,
    preview: 'A fixture line.',
    hidden: false,
    removed: false,
    createdAt: THREE_HOURS_BEFORE,
    ...fields,
  };
}

function conversation(fields: Partial<ConversationView> = {}): ConversationView {
  return {
    id: ID,
    other: fixtureUser({ handle: 'test_jo', name: 'Jo Fixture', avatar: null }),
    state: 'active',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: last(),
    createdAt: '2027-03-01T15:00:00.000Z',
    ...fields,
  };
}

function entry(fields: Partial<ConversationView> = {}): ConversationEntry {
  const item = conversation(fields);
  return { conversation: item, href: `/messages/${item.id}` };
}

function previewOf(fields: Partial<ConversationLastMessage>): string | null {
  return conversationPreview(conversation({ lastMessage: last(fields) }), t);
}

describe('conversationPreview', () => {
  it('preview rules', () => {
    // A text message reads as its own words; one's own starts with "You:".
    expect(previewOf({})).toBe('A fixture line.');
    expect(previewOf({ isOwn: true })).toBe('messages:preview.you(text=A fixture line.)');
    // A photo has no preview of its own, with words or without.
    expect(previewOf({ kind: 'photo', preview: null })).toBe('messages:preview.photo');
    expect(previewOf({ kind: 'photo', preview: 'Words sent with it.' })).toBe(
      'messages:preview.photo',
    );
    expect(previewOf({ kind: 'photo', preview: null, isOwn: true })).toBe(
      'messages:preview.you(text=messages:preview.photo)',
    );
    // Each kind of shared item has its key.
    expect(previewOf({ kind: 'shared', sharedType: 'post', preview: null })).toBe(
      'messages:preview.sharedPost',
    );
    expect(previewOf({ kind: 'shared', sharedType: 'office', preview: null })).toBe(
      'messages:preview.sharedOffice',
    );
    expect(previewOf({ kind: 'shared', sharedType: 'person', preview: null })).toBe(
      'messages:preview.sharedPerson',
    );
    expect(previewOf({ kind: 'shared', sharedType: 'user', preview: null })).toBe(
      'messages:preview.sharedUser',
    );
    expect(previewOf({ kind: 'shared', sharedType: null, preview: null })).toBe(
      'common:ui.message.removed',
    );
    // A hidden message never shows its words, and a removed one says so before anything else.
    expect(previewOf({ hidden: true })).toBe('messages:preview.hidden');
    expect(previewOf({ hidden: true, kind: 'photo' })).toBe('messages:preview.hidden');
    expect(previewOf({ removed: true })).toBe('common:ui.message.removed');
    expect(previewOf({ removed: true, hidden: true, kind: 'photo' })).toBe(
      'common:ui.message.removed',
    );
    expect(previewOf({ removed: true, isOwn: true })).toBe(
      'messages:preview.you(text=common:ui.message.removed)',
    );
    // A text message whose words are gone reads as removed.
    expect(previewOf({ preview: null })).toBe('common:ui.message.removed');
    // No last message: the row words it itself.
    expect(conversationPreview(conversation({ lastMessage: null }), t)).toBeNull();
  });
});

describe('presentConversationRow', () => {
  it('age label', () => {
    expect(presentConversationRow(entry(), t, ctx, null).ageLabel).toBe(
      'common:age.hours(count=3)',
    );
    // With no last message the age is the conversation's own: four days.
    expect(presentConversationRow(entry({ lastMessage: null }), t, ctx, null).ageLabel).toBe(
      'common:age.days(count=4)',
    );
  });

  it('selected', () => {
    const row = entry();
    expect(presentConversationRow(row, t, ctx, ID).selected).toBe(true);
    expect(presentConversationRow(row, t, ctx, OTHER_ID).selected).toBe(false);
    expect(presentConversationRow(row, t, ctx, null).selected).toBe(false);
    const props = presentConversationRow(row, t, ctx, null);
    expect(props.testID).toBe('messages.row');
    expect(props.href).toBe(`/messages/${ID}`);
  });

  it('the person, the preview and the marks', () => {
    const plain = presentConversationRow(entry(), t, ctx, null);
    expect(plain.person).toEqual({ image: null, name: 'Jo Fixture', handle: 'test_jo' });
    expect(plain.preview).toBe('A fixture line.');
    expect(plain.unread).toBe(false);
    expect(plain.muted).toBe(false);

    // The fixture account's own picture.
    const pictured = fixtureUser({ handle: 'test_river', name: null });
    const avatar = pictured.avatar;
    if (avatar === null) {
      throw new Error('the fixture account has no picture');
    }
    const marked = presentConversationRow(
      entry({
        other: pictured,
        unread: true,
        muted: true,
        lastMessage: null,
      }),
      t,
      ctx,
      null,
    );
    expect(marked.person).toEqual({
      image: { key: avatar.key, url: avatar.url },
      name: null,
      handle: 'test_river',
    });
    expect(marked.preview).toBeNull();
    expect(marked.unread).toBe(true);
    expect(marked.muted).toBe(true);
  });
});

import type { SharedItem, UserSummary } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import {
  RECIPIENTS_KEPT,
  addressPendingShare,
  clearPendingShare,
  peekPendingShare,
  recipientFor,
  rememberRecipient,
  resetShareHandoff,
  setPendingShare,
  takePendingShare,
} from './share-handoff';

const U1 = '01890000-0000-7000-8000-000000002901';
const U2 = '01890000-0000-7000-8000-000000002902';

const ITEM_A: SharedItem = { type: 'post', post: fixturePost() };
const ITEM_B: SharedItem = { type: 'office', office: fixtureOfficeSummary() };

function user(n: number): UserSummary {
  return fixtureUser({
    id: `01890000-0000-7000-8000-${String(2950 + n).padStart(12, '0')}`,
    handle: `test_user_${String(n)}`,
    avatar: null,
  });
}

beforeEach(() => {
  resetShareHandoff();
});

describe('the pending share', () => {
  it('holds one item and replaces it', () => {
    expect(peekPendingShare()).toBeNull();
    setPendingShare(ITEM_A);
    expect(peekPendingShare()).toBe(ITEM_A);
    setPendingShare(ITEM_B);
    expect(peekPendingShare()).toBe(ITEM_B);
  });

  it('ignores an item with nothing in it', () => {
    setPendingShare(ITEM_A);
    setPendingShare({ type: 'post', post: null });
    setPendingShare({ type: 'office', office: null });
    setPendingShare({ type: 'person', person: null });
    setPendingShare({ type: 'user', user: null });
    expect(peekPendingShare()).toBe(ITEM_A);
  });

  it('gives the item only to its target', () => {
    setPendingShare(ITEM_A);
    addressPendingShare({ userId: U1 });
    expect(takePendingShare({ userId: U2 })).toBeNull();
    expect(peekPendingShare()).toBe(ITEM_A);
    expect(takePendingShare({ conversationId: U1 })).toBeNull();
    expect(peekPendingShare()).toBe(ITEM_A);
    expect(takePendingShare({ userId: U1 })).toBe(ITEM_A);
    expect(takePendingShare({ userId: U1 })).toBeNull();
    expect(peekPendingShare()).toBeNull();
  });

  it('matches a conversation target by its id', () => {
    setPendingShare(ITEM_B);
    addressPendingShare({ conversationId: U2 });
    expect(takePendingShare({ userId: U2 })).toBeNull();
    expect(takePendingShare({ conversationId: U1 })).toBeNull();
    expect(takePendingShare({ conversationId: U2 })).toBe(ITEM_B);
  });

  it('an unaddressed item goes to nobody', () => {
    setPendingShare(ITEM_A);
    expect(takePendingShare({ userId: U1 })).toBeNull();
    expect(peekPendingShare()).toBe(ITEM_A);
  });

  it('addressing with nothing pending does nothing', () => {
    addressPendingShare({ userId: U1 });
    setPendingShare(ITEM_A);
    expect(takePendingShare({ userId: U1 })).toBeNull();
  });

  it('a new item drops the old target', () => {
    setPendingShare(ITEM_A);
    addressPendingShare({ userId: U1 });
    setPendingShare(ITEM_B);
    expect(takePendingShare({ userId: U1 })).toBeNull();
    expect(peekPendingShare()).toBe(ITEM_B);
  });

  it('clear drops item and target', () => {
    setPendingShare(ITEM_A);
    addressPendingShare({ userId: U1 });
    clearPendingShare();
    expect(peekPendingShare()).toBeNull();
    expect(takePendingShare({ userId: U1 })).toBeNull();
    setPendingShare(ITEM_B);
    expect(takePendingShare({ userId: U1 })).toBeNull();
  });
});

describe('remembered recipients', () => {
  it('remembers the newest 20 recipients', () => {
    expect(RECIPIENTS_KEPT).toBe(20);
    for (let n = 1; n <= 21; n += 1) rememberRecipient(user(n));
    expect(recipientFor(user(1).id)).toBeNull();
    expect(recipientFor(user(21).id)).toEqual(user(21));

    rememberRecipient(user(2));
    rememberRecipient(user(22));
    expect(recipientFor(user(2).id)).toEqual(user(2));
    expect(recipientFor(user(3).id)).toBeNull();
    expect(recipientFor(user(22).id)).toEqual(user(22));
  });

  it('keeps the newest copy of a user', () => {
    rememberRecipient(user(1));
    const renamed = { ...user(1), name: 'Renamed Fixture' };
    rememberRecipient(renamed);
    expect(recipientFor(user(1).id)).toEqual(renamed);
  });

  it('answers null for a user never remembered', () => {
    expect(recipientFor(U1)).toBeNull();
  });
});

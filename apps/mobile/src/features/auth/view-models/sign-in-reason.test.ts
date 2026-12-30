import { describe, expect, it } from 'vitest';

import { signInReasonOf } from './sign-in-reason';

describe('signInReasonOf', () => {
  it.each([
    ['/campaigns', 'campaigns'],
    ['/chats', 'chats'],
    ['/chats?share=1', 'chats'],
    ['/chats/requests', 'chats'],
    ['/chats/dm/one', 'chats'],
    ['/chats/group/one', 'chats'],
    ['/chats/discussion/one', 'discussion'],
    ['/activity', 'activity'],
    ['/profile', 'profile'],
    ['/settings', 'settings'],
    ['/settings/notifications', 'settings'],
  ] as const)('%s is asked for as %s', (next, reason) => {
    expect(signInReasonOf(next, null)).toBe(reason);
  });

  it.each([null, '/explore', '/office/one', '/office/one/run', '/campaignsx', '/chatsx'])(
    'says nothing of its own for %s',
    (next) => {
      expect(signInReasonOf(next, null)).toBeNull();
    },
  );

  it('a press on Discuss is the reason whatever the page to return to', () => {
    expect(signInReasonOf('/office/one', 'discuss_office')).toBe('discuss');
    expect(signInReasonOf('/c/one', 'discuss_person')).toBe('discuss');
  });

  it('any other press speaks for itself', () => {
    expect(signInReasonOf('/chats', 'follow_office')).toBeNull();
  });
});

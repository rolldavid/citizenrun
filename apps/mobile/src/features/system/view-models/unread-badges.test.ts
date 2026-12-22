import { describe, expect, it } from 'vitest';

import { messagesBadgeCount } from './unread-badges';

describe('messagesBadgeCount', () => {
  it('counts unread active conversations only', () => {
    expect(messagesBadgeCount({ messages: 3, requests: 5 })).toBe(3);
  });

  it('0 while unknown', () => {
    expect(messagesBadgeCount(null)).toBe(0);
  });

  it('the cap of 100 passes through', () => {
    // The visual layer draws "99+".
    expect(messagesBadgeCount({ messages: 100, requests: 100 })).toBe(100);
  });
});

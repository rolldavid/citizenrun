import { describe, expect, it } from 'vitest';

import { rewriteSystemPath } from './native-intent';

describe('rewriteSystemPath', () => {
  it('Apple return paths go to sign-in', () => {
    for (const path of [
      '/auth/apple',
      '/auth/apple?code=x&state=y',
      'fixture-scheme://auth/apple?code=x',
      'fixture-scheme://auth/apple',
      'fixture-scheme:///auth/apple?error=cancelled',
    ]) {
      expect(rewriteSystemPath(path)).toBe('/sign-in');
    }
  });

  it('an old address opens where its page is now, from every kind of link', () => {
    for (const [link, target] of [
      ['/messages', '/chats'],
      ['/messages/requests', '/chats/requests'],
      ['https://example.test/messages/5d2c9b1e', '/chats/dm/5d2c9b1e'],
      ['fixture-scheme://messages/5d2c9b1e', '/chats/dm/5d2c9b1e'],
      ['fixture-scheme://messages?share=1', '/chats?share=1'],
      ['/profile?list=following', '/campaigns'],
      ['https://example.test/?next=%2Foffice%2Fx', '/office/x'],
    ] as const) {
      expect(rewriteSystemPath(link), link).toBe(target);
    }
  });

  it('other paths are unchanged', () => {
    for (const path of [
      // The start decides by who is here, so its links are not led on.
      '/',
      'fixture-scheme://',
      'fixture-scheme:///',
      'https://example.test/',
      '/settings',
      'fixture-scheme://office/x',
      '/authority',
      '/auth/applesauce',
      'fixture-scheme://auth/applesauce',
      'https://example.test/auth/apple',
      '',
      '%%%',
    ]) {
      expect(() => rewriteSystemPath(path)).not.toThrow();
      expect(rewriteSystemPath(path)).toBe(path);
    }
  });
});

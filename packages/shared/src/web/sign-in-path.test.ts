import { describe, expect, it } from 'vitest';
import { safeInternalPath, signInPath } from './sign-in-path.ts';

describe('the way to sign in and back', () => {
  it('keeps a path inside the site and drops every other', () => {
    expect(safeInternalPath('/messages/1?x=1')).toBe('/messages/1?x=1');
    for (const path of [null, '', 'messages', '//evil.example', '/\\evil.example', 'https://a.b']) {
      expect(safeInternalPath(path), String(path)).toBe('/');
    }
  });

  it('carries the path encoded, and none for the root', () => {
    expect(signInPath('/')).toBe('/sign-in');
    expect(signInPath('/a?b="><c')).toBe('/sign-in?next=%2Fa%3Fb%3D%22%3E%3Cc');
  });
});

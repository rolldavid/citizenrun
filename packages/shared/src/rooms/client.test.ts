import { describe, expect, it } from 'vitest';
import { CHATS_CLIENT_MIN, clientHasChats } from './client.ts';

const FIRST = { ios: '1.10.0', android: '1.9.2', web: null } as const;

describe('which builds have Chats', () => {
  it.each([
    ['ios', '1.10.0', true],
    ['ios', '1.9.9', false],
    ['ios', '2.0.0', true],
    ['ios', '1.10.1', true],
    ['android', '1.9.1', false],
    ['android', '1.9.2', true],
    ['web', '9.9.9', false],
    ['ios', null, false],
    ['ios', '1.10', false],
  ] as const)('%s %s: %s', (platform, version, expected) => {
    expect(clientHasChats(platform, version, FIRST)).toBe(expected);
  });

  it('all from 1.1.0 on, and none before', () => {
    for (const platform of ['ios', 'android', 'web'] as const) {
      expect(CHATS_CLIENT_MIN[platform]).toBe('1.1.0');
      expect(clientHasChats(platform, '1.0.0')).toBe(false);
      expect(clientHasChats(platform, '1.1.0')).toBe(true);
    }
  });
});

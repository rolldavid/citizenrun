import { describe, expect, it } from 'vitest';
import { switchArgs, switchesSql } from './e2e-protected-chats.ts';

describe('switchArgs', () => {
  it('writes to the database of the stack alone', () => {
    const env = { DATABASE_URL: 'postgresql://db.example.test/other' };
    expect(switchArgs([], env)[0]).toBe(
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
    );
    expect(() =>
      switchArgs([], { TEST_DATABASE_URL: 'postgresql://u:p@db.example.test/postgres' }),
    ).toThrow('a host the stack does not use');
  });

  it('opens, closes with --close, and takes nothing else', () => {
    expect(switchArgs([], {}).at(-1)).toBe(switchesSql(true));
    expect(switchArgs(['--close'], {}).at(-1)).toBe(switchesSql(false));
    expect(switchArgs(['--passkeys'], {}).at(-1)).toBe(switchesSql(true, { hasPasskeys: true }));
    expect(switchArgs(['--groups'], {}).at(-1)).toBe(switchesSql(true, { hasGroups: true }));
    expect(switchesSql(true)).toContain("('protected_recovery', false)");
    expect(switchesSql(true)).toContain("('protected_groups', false)");
    for (const words of [['--open'], ['--passkeys', '--close']]) {
      expect(() => switchArgs(words, {})).toThrow('usage');
    }
  });
});

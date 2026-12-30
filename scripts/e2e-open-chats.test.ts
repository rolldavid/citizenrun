import { describe, expect, it } from 'vitest';
import { requestOf } from '../apps/worker/src/open-chats/env.ts';
import { openChatsArgs, openChatsEnv } from './e2e-open-chats.ts';

describe('openChatsEnv', () => {
  it('is let through by the tool, on the database of the stack alone', () => {
    const env = openChatsEnv({ PATH: '/bin', DATABASE_URL: 'postgresql://db.example.test/other' });
    expect(requestOf(openChatsArgs([]), env)).toBe('open');
    expect(requestOf(openChatsArgs(['--close']), env)).toBe('close');
    expect(env.DATABASE_URL).toBe(
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
    );
  });

  it('refuses a server that is not this machine or its own network', () => {
    expect(() =>
      openChatsEnv({ TEST_DATABASE_URL: 'postgresql://u:p@db.example.test/postgres' }),
    ).toThrow('a host the stack does not use');
  });
});

describe('openChatsArgs', () => {
  it('takes --close and nothing else', () => {
    expect(openChatsArgs(['--close'])).toEqual(['--environment', 'staging', '--close']);
    expect(() => openChatsArgs(['--environment', 'production'])).toThrow('usage');
  });
});

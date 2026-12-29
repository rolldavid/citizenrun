import { describe, expect, it } from 'vitest';
import * as root from '../index.app.ts';
import * as rooms from './index.app.ts';
import { groupIdOf, newDiscussionId } from './ids.ts';

describe('the entry of the chats', () => {
  it('no other page of the app loads what only a chat or the server needs', () => {
    const everywhere = new Set(Object.keys(root));
    const chats = Object.keys(rooms);
    expect(chats).toContain('FILE_MAX_BYTES');
    // A schema would bring the whole library of schemas into every page of Chats.
    expect(chats.filter((name) => name.endsWith('Schema'))).toEqual([]);
    for (const name of [
      ...chats,
      'groupIdOf',
      'newDiscussionId',
      'OsEventSchema',
      'DiscussionStateSchema',
    ]) {
      expect(everywhere.has(name), name).toBe(false);
    }
    // The server makes the ids.
    expect(chats).not.toContain('groupIdOf');
  });

  it('one person and one key always name the same group', () => {
    const user = '01890a5d-ac96-774b-bcce-b302099a8057';
    const key = '01890a5d-ac96-774b-bcce-b302099a8058';
    expect(groupIdOf(user, key)).toBe(groupIdOf(user.toUpperCase(), key));
    expect(groupIdOf(user, key)).not.toBe(groupIdOf(key, user));
    expect(newDiscussionId()).not.toBe(newDiscussionId());
  });
});

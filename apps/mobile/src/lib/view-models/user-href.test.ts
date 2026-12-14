import { describe, expect, it } from 'vitest';

import { fixtureUser } from './__fixtures__/social';
import { buildUserEntry, userHref } from './user-href';

const VIEWER_ID = '01890000-0000-7000-8000-000000000799';

describe('userHref', () => {
  it('a plain user links to their profile', () => {
    expect(userHref(fixtureUser())).toBe('/u/test_ames');
  });

  it('a user who owns a person links to the person', () => {
    const user = fixtureUser({
      claimedPerson: { id: '01890000-0000-7000-8000-000000000798', slug: 'fixture-person' },
    });
    expect(userHref(user)).toBe('/c/fixture-person');
    expect(buildUserEntry(user, { viewerId: null, onToggleFollow: () => undefined }).href).toBe(
      '/c/fixture-person',
    );
  });

  it('handles and slugs go into the path as written', () => {
    expect(userHref(fixtureUser({ handle: 'test.ames_2' }))).toBe('/u/test.ames_2');
  });
});

describe('buildUserEntry', () => {
  it('no follow control for the viewer or a visitor', () => {
    const user = fixtureUser();
    const followed: unknown[] = [];
    const onToggleFollow = (each: typeof user): void => {
      followed.push(each);
    };

    const own = buildUserEntry(user, { viewerId: user.id, onToggleFollow });
    expect(own.onToggleFollow).toBeNull();
    expect(own.href).toBe('/u/test_ames');
    expect(own.user).toBe(user);

    expect(buildUserEntry(user, { viewerId: null, onToggleFollow }).onToggleFollow).toBeNull();

    const other = buildUserEntry(user, { viewerId: VIEWER_ID, onToggleFollow });
    expect(other.onToggleFollow).not.toBeNull();
    other.onToggleFollow?.();
    expect(followed).toEqual([user]);
    expect(followed[0]).toBe(user);
  });
});

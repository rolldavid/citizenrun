import { describe, expect, it } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { userEntryFor } from '../view-models/inbox.build';

import { presentPickerRow } from './present-picker-row';

describe('presentPickerRow', () => {
  it('a user with a name and an avatar', () => {
    // The fixture account's own picture.
    const user = fixtureUser({ handle: 'test_jo', name: 'Jo Fixture' });
    const avatar = user.avatar;
    if (avatar === null) {
      throw new Error('the fixture account has no picture');
    }
    expect(presentPickerRow(userEntryFor(user))).toEqual({
      userId: user.id,
      image: { key: avatar.key, url: avatar.url },
      name: 'Jo Fixture',
      handle: 'test_jo',
      testID: 'messages.picker-row',
    });
  });

  it('a user with no name and no avatar', () => {
    const user = fixtureUser({ handle: 'test_river', name: null, avatar: null });
    expect(presentPickerRow(userEntryFor(user))).toEqual({
      userId: user.id,
      image: null,
      name: null,
      handle: 'test_river',
      testID: 'messages.picker-row',
    });
  });
});

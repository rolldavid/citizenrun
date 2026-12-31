import { afterEach, describe, expect, it } from 'vitest';

import { passkeyFake } from '@/test/platform/passkey';

import { followPasskeyName, notePasskeyOwner, resetPasskeyName } from './passkey-name';

const OWNER = { rpId: 'app.example.test', userHandle: 'aGFuZGxl' };

afterEach(resetPasskeyName);

describe('the name of a passkey in the password manager', () => {
  it('is the username as soon as there is one, and each later one', () => {
    notePasskeyOwner('one', OWNER);
    followPasskeyName({ id: 'one', handle: null });
    expect(passkeyFake.calls).toEqual([]);
    followPasskeyName({ id: 'one', handle: 'fixture_person' });
    followPasskeyName({ id: 'one', handle: 'fixture_person' });
    followPasskeyName({ id: 'one', handle: 'fixture_other' });
    expect(passkeyFake.calls).toEqual([
      { op: 'nameIs', userHandle: 'aGFuZGxl', username: 'fixture_person' },
      { op: 'nameIs', userHandle: 'aGFuZGxl', username: 'fixture_other' },
    ]);
  });

  it('is never that of another account, and is not told where no passkey was used here', () => {
    followPasskeyName({ id: 'one', handle: 'fixture_person' });
    notePasskeyOwner('one', OWNER);
    followPasskeyName({ id: 'two', handle: 'fixture_other' });
    expect(passkeyFake.calls).toEqual([]);
  });
});

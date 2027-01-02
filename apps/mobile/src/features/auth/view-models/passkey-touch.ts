import type { ErrorCode } from '@citizenrun/shared';

import { failureCode } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';

import { postTouch } from '../data/way-requests';

import { createChallengeKeeper } from './passkey-challenge';

export type PasskeyTouch = {
  /** Asks the server ahead of the press: a browser opens its window only for a press that is fresh. */
  prepare: () => void;
  /**
   * Has one of these passkeys touched and says so to the server, which notes it in the session. Null once it
   * is noted, 'closed' where the person closed the window.
   */
  touch: (ids: readonly string[]) => Promise<ErrorCode | 'closed' | null>;
};

/** The touch of a passkey for one thing of who is signed in; it is no new sign-in. */
export function createPasskeyTouch(): PasskeyTouch {
  const proofs = createChallengeKeeper('prove');
  return {
    prepare: () => {
      void passkey.prepare();
      proofs.prepare();
    },
    touch: async (ids) => {
      const asked = await proofs.take();
      if (!asked.ok) return failureCode(asked.failure);
      const { challenge } = asked.value;
      const passkeys = asked.value.passkeys.filter(({ id }) => ids.includes(id));
      // Named none, a browser would offer those of other accounts.
      if (passkeys.length === 0) return 'internal';
      const touched = await passkey.touch({ ...asked.value, passkeys });
      if (touched.kind === 'closed') return 'closed';
      if (touched.kind === 'failed') return 'internal';
      const noted = await postTouch({ challenge, credential: touched.credential });
      return noted.ok ? null : failureCode(noted.failure);
    },
  };
}

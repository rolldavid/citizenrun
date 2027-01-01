import type { Me, PasskeyChallenge } from '@citizenrun/shared';

import type { NoSecret } from '@/lib/chats-passkey';
import { notePasskeyOwner } from '@/lib/passkey-name';
import type { SignInRefusal } from '@/lib/sign-in-first';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';
import { failureCode } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';
import type { ChatsSecret } from '@/platform/passkey';

import { retryAfterOf } from '../data/sign-in-requests';
import { postAddedPasskey, postTouch } from '../data/way-requests';

import { createChallengeKeeper } from './passkey-challenge';
import { notePasskeyUsed } from './use-passkey';

/** What a press for the private chats came to. Anything that fails rejects. */
export type ChatsTouch =
  /** The touch is proved to the server, and the chats take its secret at once. */
  | { kind: 'given'; secret: ChatsSecret }
  | { kind: 'closed' }
  | { kind: NoSecret }
  /** A new passkey needs a sign-in of the last minutes. `refusal`: what is said beside it, where the one
   *  they had was made with a way that is too new. */
  | { kind: 'signInFirst'; refusal: SignInRefusal | null };

export type ChatsWindow = {
  /** Asks the server ahead of the press: a browser opens its window only for a press that is fresh. */
  prepare: () => void;
  /** Touches one of the account's passkeys, to open the chats. */
  open: () => Promise<ChatsTouch>;
  /** The same to keep them, with the passkey the person signs in with. Makes one only where there is none
   *  that gives a secret. */
  keep: (me: Me) => Promise<ChatsTouch>;
};

type Known = PasskeyChallenge['passkeys'];

function refused(failure: ApiFailure): Error {
  return new Error(failureCode(failure));
}

/** Null where a new sign-in does not help. */
function signInFor(failure: ApiFailure): ChatsTouch | null {
  const code = failureCode(failure);
  if (code === 'recent_sign_in_required') return { kind: 'signInFirst', refusal: null };
  if (code !== 'older_way_in_required') return null;
  return { kind: 'signInFirst', refusal: { code, retryAfterSeconds: retryAfterOf(failure) } };
}

function valueOf<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw refused(outcome.failure);
  return outcome.value;
}

/** The passkey's window for the private chats of who is signed in. */
export function createChatsWindow(): ChatsWindow {
  const proofs = createChallengeKeeper('prove');
  const additions = createChallengeKeeper('add');
  /** Those that gave no secret here. Another browser may have one from the same passkey. */
  const silent = new Set<string>();
  /** One was made here and gives none either: a further one is not tried. */
  let isHopeless = false;
  const mayGive = (passkeys: Known): Known => passkeys.filter(({ id }) => !silent.has(id));

  /** `choose`: which of the account's passkeys may answer. */
  async function touch(choose: (known: Known) => Known): Promise<ChatsTouch> {
    const asked = valueOf(await proofs.take());
    const passkeys = choose(asked.passkeys);
    // Named none, a browser would offer those of other accounts.
    if (passkeys.length === 0) throw new Error('not_found');
    const touched = await passkey.touchForChats({ ...asked, passkeys });
    if (touched.kind === 'closed') return { kind: 'closed' };
    if (touched.kind === 'failed') throw new Error('generic');
    const { credential, secret } = touched;
    if (secret === null) {
      silent.add(credential.id);
      return { kind: mayGive(asked.passkeys).length > 0 ? 'cannotThis' : 'cannotHere' };
    }
    const proved = await postTouch({ challenge: asked.challenge, credential });
    if (!proved.ok) {
      secret.drop();
      throw refused(proved.failure);
    }
    return { kind: 'given', secret };
  }

  function noneHere(): ChatsTouch {
    isHopeless = true;
    return { kind: 'cannotHere' };
  }

  async function make(asked: PasskeyChallenge, me: Me): Promise<ChatsTouch> {
    const { challenge, rpId, userHandle } = asked;
    const made = await passkey.makeForChats(asked, me.handle);
    if (made.kind === 'closed') return { kind: 'closed' };
    // Every password manager at hand has one of the account already, and that one gives nothing.
    if (made.kind === 'here') return noneHere();
    if (made.kind === 'failed') throw new Error('generic');
    const { credential, givesSecret, secret } = made;
    const added = await postAddedPasskey({ challenge, credential, givesSecret });
    if (!added.ok) {
      secret?.drop();
      const first = signInFor(added.failure);
      if (first !== null) return first;
      throw refused(added.failure);
    }
    notePasskeyUsed();
    if (userHandle !== null) notePasskeyOwner(me.id, { rpId, userHandle });
    if (secret !== null) return { kind: 'given', secret };
    if (givesSecret === false) {
      silent.add(credential.id);
      return noneHere();
    }
    // Some give it only when they are touched. Closed, the next press touches this one.
    const only = await touch((known) => known.filter(({ id }) => id === credential.id));
    return only.kind === 'cannotThis' || only.kind === 'cannotHere' ? noneHere() : only;
  }

  return {
    prepare: () => {
      if (!passkey.isSupported()) return;
      void passkey.prepare();
      proofs.prepare();
      additions.prepare();
    },
    open: () =>
      touch((known) => {
        const able = mayGive(known);
        return able.length > 0 ? able : known;
      }),
    keep: async (me) => {
      const answered = await additions.take();
      const first = answered.ok ? null : signInFor(answered.failure);
      if (first !== null) return first;
      const asked = valueOf(answered);
      // One that was taken off may still open what was sealed to it, and keeps nothing new.
      const able = new Set(mayGive(asked.passkeys).map(({ id }) => id));
      if (able.size > 0) {
        const answer = await touch((known) => known.filter(({ id }) => able.has(id)));
        // The next press takes another one, or makes one.
        return answer.kind === 'cannotHere' && !isHopeless ? { kind: 'cannotThis' } : answer;
      }
      if (isHopeless) return { kind: 'cannotHere' };
      if (Date.parse(me.session.sensitiveActionsUntil) <= Date.now()) {
        return { kind: 'signInFirst', refusal: null };
      }
      return make(asked, me);
    },
  };
}

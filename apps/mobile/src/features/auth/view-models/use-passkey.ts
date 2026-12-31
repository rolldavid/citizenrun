import { useEffect, useState } from 'react';

import { notePasskeyOwner } from '@/lib/passkey-name';
import { failureCode } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';
import { storage } from '@/platform/storage';

import { postPasskey, retryAfterOf } from '../data/sign-in-requests';
import type { SignInIntent } from '../data/sign-in-requests';

import { createChallengeKeeper } from './passkey-challenge';
import type { SignInViewModel } from './sign-in.types';
import type { ProviderAttempt } from './use-providers';

type PasskeyOptions = {
  intent: SignInIntent;
  enabled: boolean;
  onStart: () => void;
  onEnded: () => void;
  onAttempt: (attempt: ProviderAttempt) => void;
  /** Nothing was found, or the window was closed: the person says whether they have one. */
  onChoose: (notice: SignInViewModel['notice']) => void;
};

type PasskeyFlow = {
  setOptions: (next: PasskeyOptions) => void;
  prepare: () => void;
  press: () => void;
  signIn: () => void;
  create: () => void;
  stop: () => void;
};

const GENERIC = { code: 'generic', retryAfterSeconds: null } as const;

/** Notes that a passkey signs somebody in in this browser, so that the next press asks for it at once. */
export function notePasskeyUsed(): void {
  storage.set('passkey.used', true);
}

function createPasskeyFlow(initial: PasskeyOptions): PasskeyFlow {
  let options = initial;
  /** The attempt that is under way. What comes for another one, or after a stop, is nobody's. */
  let running: object | null = null;
  /** The server has been asked: it may have signed them in, so its answer is taken whatever happens. */
  let isSent = false;
  const signInChallenge = createChallengeKeeper('sign_in');
  const signUpChallenge = createChallengeKeeper('sign_up');

  /** Runs one attempt; it answers what to do once it is over, which a stopped one no longer does. */
  function run(attempt: (isOver: () => boolean) => Promise<() => void>): void {
    if (running !== null) return;
    const mine = {};
    running = mine;
    options.onStart();
    void attempt(() => running !== mine).then((finish) => {
      if (running !== mine) return;
      running = null;
      isSent = false;
      options.onEnded();
      finish();
    });
  }

  function choose(notice: SignInViewModel['notice']): void {
    signInChallenge.prepare();
    if (options.intent === 'sign_in') signUpChallenge.prepare();
    options.onChoose(notice);
  }

  async function touch(quietly: boolean, isOver: () => boolean): Promise<() => void> {
    const { intent } = options;
    const asked = await signInChallenge.take();
    if (!asked.ok) return refusal(asked.failure);
    if (isOver()) return () => undefined;
    const { challenge, rpId } = asked.value;
    const touched = await passkey.touch(asked.value, { quietly });
    if (touched.kind !== 'touched') {
      return () => {
        choose(touched.kind === 'failed' ? GENERIC : null);
      };
    }
    if (isOver()) return () => undefined;
    isSent = true;
    const { credential } = touched;
    const outcome = await postPasskey({ challenge, credential, intent });
    if (outcome.ok) {
      const info = outcome.value;
      const { userHandle } = credential.response;
      return () => {
        notePasskeyUsed();
        if (userHandle !== null) notePasskeyOwner(info.me.id, { rpId, userHandle });
        options.onAttempt({ kind: 'session', info });
      };
    }
    const { failure } = outcome;
    if (failure.kind === 'api' && failure.code === 'passkey_unknown') {
      return () => {
        passkey.forget(rpId, credential.id);
        storage.remove('passkey.used');
        choose({ code: 'passkey_unknown', retryAfterSeconds: null });
      };
    }
    return refusal(failure);
  }

  async function make(isOver: () => boolean): Promise<() => void> {
    const asked = await signUpChallenge.take();
    if (!asked.ok) return refusal(asked.failure);
    if (isOver()) return () => undefined;
    const { challenge, rpId, userHandle } = asked.value;
    const made = await passkey.make(asked.value, null);
    if (made.kind !== 'made' || userHandle === null) {
      return () => {
        choose(made.kind === 'closed' ? null : GENERIC);
      };
    }
    const { credential, givesSecret } = made;
    const owner = { rpId, userHandle };
    return () => {
      options.onAttempt({
        kind: 'signupRequired',
        pending: { kind: 'passkey', challenge, credential, givesSecret, owner },
      });
    };
  }

  function refusal(failure: Parameters<typeof failureCode>[0]): () => void {
    return () => {
      signInChallenge.prepare();
      options.onAttempt({
        kind: 'refused',
        code: failureCode(failure),
        retryAfterSeconds: retryAfterOf(failure),
      });
    };
  }

  /** Whether a press has something to ask for before the person is asked. */
  function asksAtOnce(): boolean {
    return storage.get('passkey.used') === true || passkey.looksQuietly();
  }

  return {
    setOptions: (next) => {
      options = next;
    },
    prepare: () => {
      if (!passkey.isSupported()) return;
      void passkey.prepare().then(() => {
        if (options.enabled && (options.intent === 'reauth' || asksAtOnce())) {
          signInChallenge.prepare();
        }
      });
    },
    press: () => {
      if (running !== null) return;
      if (asksAtOnce()) run((isOver) => touch(storage.get('passkey.used') !== true, isOver));
      else choose(null);
    },
    signIn: () => {
      run((isOver) => touch(false, isOver));
    },
    create: () => {
      run(make);
    },
    stop: () => {
      if (running === null || isSent) return;
      running = null;
      options.onEnded();
    },
  };
}

export type PasskeyWays = Pick<PasskeyFlow, 'press' | 'signIn' | 'create' | 'stop'> & {
  /** Whether this browser can use passkeys. */
  offered: boolean;
};

/** The one button for a passkey, and the two it leads to where nothing is found at once (D-1231). */
export function usePasskey(options: PasskeyOptions): PasskeyWays {
  const [flow] = useState(() => createPasskeyFlow(options));
  const [offered] = useState(() => passkey.isSupported());
  const { enabled } = options;

  useEffect(() => {
    flow.setOptions(options);
  });

  useEffect(() => {
    if (!enabled) return undefined;
    flow.prepare();
    return flow.stop;
  }, [flow, enabled]);

  const { press, signIn, create, stop } = flow;
  return { offered, press, signIn, create, stop };
}

import { useEffect, useState } from 'react';

import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { notePasskeyOwner } from '@/lib/passkey-name';
import { failureCode } from '@/lib/view-models/query';
import type { ApiFailure } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';
import { storage } from '@/platform/storage';

import { postPasskey, retryAfterOf } from '../data/sign-in-requests';
import type { Confirms, SignInIntent } from '../data/sign-in-requests';

import { createChallengeKeeper } from './passkey-challenge';
import type { PendingCredential } from './sign-in.machine';
import type { SignInViewModel } from './sign-in.types';
import type { ProviderAttempt } from './use-providers';

type PasskeyOptions = {
  intent: SignInIntent;
  /** What a sign-in again is made for. */
  confirms?: Confirms;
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

type MadePasskey = Extract<PendingCredential, { kind: 'passkey' }>;

/** Refusals of the passkey itself: the same one cannot do better. */
const NOT_THIS_ONE: ReadonlySet<string> = new Set(['identity_token_invalid', 'invalid_request']);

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
  /** One that was made here and has no account yet that we know of: it is sent again, and no second is made. */
  let made: MadePasskey | null = null;
  /** Its challenge is spent, so its account is there already or never will be: a touch tells. */
  let isSpent = false;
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

  async function touch(
    isOver: () => boolean,
    { quietly = false, only = null }: { quietly?: boolean; only?: MadePasskey | null } = {},
  ): Promise<() => void> {
    const { intent, confirms = null } = options;
    const asked = await signInChallenge.take();
    if (!asked.ok) return refusal(asked.failure);
    if (isOver()) return () => undefined;
    const { challenge, rpId } = asked.value;
    const named =
      only === null
        ? asked.value
        : {
            ...asked.value,
            passkeys: [{ id: only.credential.id, transports: only.credential.response.transports }],
          };
    // Who signs in opens their private chats with the same touch. Nothing else is done with it here.
    const touched =
      CHATS_PASSKEY_OPEN && intent === 'sign_in'
        ? await passkey.touchForChats(named, { quietly })
        : { ...(await passkey.touch(named, { quietly })), secret: null };
    if (touched.kind !== 'touched') {
      return () => {
        choose(touched.kind === 'failed' ? GENERIC : null);
      };
    }
    const { credential, secret } = touched;
    if (isOver()) {
      secret?.drop();
      return () => undefined;
    }
    isSent = true;
    const outcome = await postPasskey({ challenge, credential, intent, confirms });
    if (outcome.ok) {
      const info = outcome.value;
      const { userHandle } = credential.response;
      return () => {
        // What another one gave as it was made is used by nobody any more.
        made?.secret?.drop();
        made = null;
        notePasskeyUsed();
        if (userHandle !== null) notePasskeyOwner(info.me.id, { rpId, userHandle });
        options.onAttempt({ kind: 'session', info, secret });
      };
    }
    secret?.drop();
    const { failure } = outcome;
    const code = failure.kind === 'api' ? failure.code : null;
    if (code === 'passkey_unknown' || code === 'passkey_removed') {
      return () => {
        // One that was removed may still open what was sealed to it, so its manager keeps it (D-1235).
        if (code === 'passkey_unknown') passkey.forget(rpId, credential.id);
        if (made?.credential.id === credential.id) {
          made.secret?.drop();
          made = null;
        }
        storage.remove('passkey.used');
        choose({ code, retryAfterSeconds: null });
      };
    }
    return refusal(failure);
  }

  function send(pending: MadePasskey): () => void {
    return () => {
      options.onAttempt({ kind: 'signupRequired', pending });
    };
  }

  function answered(failure: ApiFailure | null): void {
    if (failure === null || (failure.kind === 'api' && NOT_THIS_ONE.has(failure.code))) {
      if (failure !== null) made?.secret?.drop();
      made = null;
    } else if (failure.kind !== 'api' || failure.status >= 500) {
      // The account may be there all the same: the next press asks for this passkey first.
      notePasskeyUsed();
    } else if (failure.code === 'nonce_invalid') {
      isSpent = true;
      run((isOver) => touch(isOver, { only: made }));
    }
  }

  async function make(isOver: () => boolean): Promise<() => void> {
    if (made !== null) return isSpent ? touch(isOver, { only: made }) : send(made);
    const asked = await signUpChallenge.take();
    if (!asked.ok) return refusal(asked.failure);
    if (isOver()) return () => undefined;
    const { challenge, rpId, userHandle } = asked.value;
    const answer = CHATS_PASSKEY_OPEN
      ? await passkey.makeForChats(asked.value, null)
      : { ...(await passkey.make(asked.value, null)), secret: null };
    if (answer.kind !== 'made' || userHandle === null) {
      return () => {
        choose(answer.kind === 'closed' ? null : GENERIC);
      };
    }
    const { credential, givesSecret, secret } = answer;
    const owner = { rpId, userHandle };
    isSpent = false;
    made = {
      kind: 'passkey',
      challenge,
      credential,
      givesSecret,
      owner,
      secret,
      onAnswer: answered,
    };
    return send(made);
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
      if (asksAtOnce()) {
        run((isOver) => touch(isOver, { quietly: storage.get('passkey.used') !== true }));
      } else choose(null);
    },
    signIn: () => {
      run((isOver) => touch(isOver));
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

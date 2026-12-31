import type { ErrorCode, Me, PasskeyView } from '@citizenrun/shared';
import { useListPasskeys } from '@citizenrun/shared/api';
import { useEffect, useState } from 'react';

import { useMe } from '@/features/system';
import { notePasskeyOwner } from '@/lib/passkey-name';
import { failureCode, querySource } from '@/lib/view-models/query';
import type { ApiFailure, QuerySource } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';
import { storage } from '@/platform/storage';

import { deleteMethod, deletePasskey, postAddedPasskey, postTouch } from '../data/way-requests';

import { createChallengeKeeper } from './passkey-challenge';
import { notePasskeyUsed } from './use-passkey';
import type { Reauth } from './use-reauth';

/** Why nothing was changed; `passkey_here`: this device has a passkey of the account already. */
type WayError = ErrorCode | 'generic' | 'passkey_here';

/** What is under way: a new passkey, or one of the ways in by its id or its name. */
export type WayChange =
  | { kind: 'adding' }
  | { kind: 'passkey'; id: string }
  | { kind: 'method'; method: 'email' | 'google' };

export type WaysIn = {
  passkeys: readonly PasskeyView[];
  /** What the page waits for; null where the account has no passkey. */
  source: QuerySource | null;
  /** Whether this browser can make and touch passkeys. */
  offered: boolean;
  change: WayChange | null;
  errorCode: WayError | null;
  addPasskey: () => void;
  /** Called as the person is asked whether to take one off: a browser wants a press that is fresh. */
  prepareTouch: () => void;
  /** Takes a passkey off, after the touch of one. */
  removePasskey: (id: string) => void;
  removeMethod: (method: 'email' | 'google') => void;
};

/** Null once it is done, and where the person closed the window. */
type Ending = WayError | { signInFirst: true } | null;

const NONE: readonly PasskeyView[] = [];

const SIGN_IN_FIRST: Ending = { signInFirst: true };

function endingOf(failure: ApiFailure): Ending {
  const code = failureCode(failure);
  return code === 'recent_sign_in_required' ? SIGN_IN_FIRST : code;
}

type FlowOptions = {
  me: Me | null;
  reauth: Pick<Reauth, 'run' | 'openFor'>;
  /** Those that sign in. */
  passkeys: readonly PasskeyView[];
  readList: () => unknown;
  readMe: () => unknown;
  onChange: (change: WayChange | null) => void;
  onEnded: (errorCode: WayError | null) => void;
};

type WaysFlow = Pick<WaysIn, 'addPasskey' | 'prepareTouch' | 'removePasskey' | 'removeMethod'> & {
  setOptions: (next: FlowOptions) => void;
};

function createWaysFlow(initial: FlowOptions): WaysFlow {
  let options = initial;
  let isBusy = false;
  const touchChallenge = createChallengeKeeper('prove');
  const addChallenge = createChallengeKeeper('add');

  /** The list first: the page waits for one only where the account has a passkey. */
  async function readAgain(): Promise<void> {
    await options.readList();
    await options.readMe();
  }

  function run(change: WayChange, attemptIt: () => Promise<Ending>): void {
    if (isBusy) return;
    isBusy = true;
    options.onChange(change);
    void attemptIt().then((ending) => {
      isBusy = false;
      options.onChange(null);
      if (ending === null || typeof ending === 'string') {
        options.onEnded(ending);
        return;
      }
      options.reauth.openFor(() => {
        run(change, attemptIt);
      });
    });
  }

  function whileSignedInOfLate(action: () => void): void {
    options.reauth.run(options.me?.session.sensitiveActionsUntil ?? null, action);
  }

  async function add(): Promise<Ending> {
    const { me } = options;
    if (me === null) return null;
    const asked = await addChallenge.take();
    if (!asked.ok) return endingOf(asked.failure);
    const { challenge, rpId, userHandle } = asked.value;
    const made = await passkey.make(asked.value, me.handle);
    if (made.kind === 'closed') return null;
    if (made.kind === 'here') return 'passkey_here';
    if (made.kind === 'failed') return 'generic';
    const { credential, givesSecret } = made;
    const added = await postAddedPasskey({ challenge, credential, givesSecret });
    if (!added.ok) return endingOf(added.failure);
    notePasskeyUsed();
    if (userHandle !== null) notePasskeyOwner(me.id, { rpId, userHandle });
    await readAgain();
    return null;
  }

  async function removeOne(id: string): Promise<Ending> {
    const asked = await touchChallenge.take();
    if (!asked.ok) return endingOf(asked.failure);
    // One that was taken off still answers for what was sealed to it, but takes no other off (D-1232).
    const { passkeys } = options;
    const usable = asked.value.passkeys.filter((one) => passkeys.some(({ id }) => id === one.id));
    const touched = await passkey.touch({ ...asked.value, passkeys: usable });
    if (touched.kind !== 'touched') return touched.kind === 'closed' ? null : 'generic';
    const { challenge } = asked.value;
    const proved = await postTouch({ challenge, credential: touched.credential });
    if (!proved.ok) return endingOf(proved.failure);
    const removed = await deletePasskey(id);
    if (!removed.ok) return endingOf(removed.failure);
    if (options.me?.passkeyCount === 1) storage.remove('passkey.used');
    await readAgain();
    return null;
  }

  async function removeWay(method: 'email' | 'google'): Promise<Ending> {
    const removed = await deleteMethod(method);
    if (!removed.ok) return endingOf(removed.failure);
    await options.readMe();
    return null;
  }

  return {
    setOptions: (next) => {
      options = next;
    },
    addPasskey: () => {
      whileSignedInOfLate(() => {
        run({ kind: 'adding' }, add);
      });
    },
    prepareTouch: touchChallenge.prepare,
    removePasskey: (id) => {
      run({ kind: 'passkey', id }, () => removeOne(id));
    },
    removeMethod: (method) => {
      whileSignedInOfLate(() => {
        run({ kind: 'method', method }, () => removeWay(method));
      });
    },
  };
}

/** The ways the person signs in, and what changes them (D-1231). */
export function useWaysIn(me: Me | null, reauth: Pick<Reauth, 'run' | 'openFor'>): WaysIn {
  const { source: meSource } = useMe();
  const hasPasskey = (me?.passkeyCount ?? 0) > 0;
  const list = useListPasskeys({ query: { enabled: hasPasskey } });
  const [offered] = useState(() => passkey.isSupported());
  const [change, setChange] = useState<WayChange | null>(null);
  const [errorCode, setErrorCode] = useState<WayError | null>(null);

  const passkeys = hasPasskey ? (list.data?.passkeys ?? NONE) : NONE;
  const options: FlowOptions = {
    me,
    passkeys,
    reauth,
    readList: list.refetch,
    readMe: meSource.refetch,
    onChange: (next) => {
      if (next !== null) setErrorCode(null);
      setChange(next);
    },
    onEnded: setErrorCode,
  };
  const [flow] = useState(() => createWaysFlow(options));
  useEffect(() => {
    flow.setOptions(options);
  });

  const { addPasskey, prepareTouch, removePasskey, removeMethod } = flow;
  return {
    passkeys,
    source: hasPasskey ? querySource(list) : null,
    offered,
    change,
    errorCode,
    addPasskey,
    prepareTouch,
    removePasskey,
    removeMethod,
  };
}

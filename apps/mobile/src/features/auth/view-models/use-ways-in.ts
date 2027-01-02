import type { ErrorCode, Me, PasskeyView } from '@citizenrun/shared';
import { useListPasskeys } from '@citizenrun/shared/api';
import { useEffect, useState } from 'react';

import { useMe } from '@/features/system';
import type { NoSecret } from '@/lib/chats-passkey';
import { takeConfirmed } from '@/lib/google-answer';
import { notePasskeyOwner } from '@/lib/passkey-name';
import { failureCode, querySource } from '@/lib/view-models/query';
import type { ApiFailure, QuerySource } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';
import type { ChatsSecret } from '@/platform/passkey';
import { storage } from '@/platform/storage';

import { retryAfterOf } from '../data/sign-in-requests';
import {
  deleteMethod,
  deletePasskey,
  deleteWaitingWay,
  postAddedPasskey,
} from '../data/way-requests';

import { createChallengeKeeper } from './passkey-challenge';
import { notePasskeyUsed } from './use-passkey';
import type { OlderWayRefusal } from './reauth.types';
import type { Reauth } from './use-reauth';

/** Why nothing was changed; `passkey_here`: this device has a passkey of the account already. */
type WayError = {
  code: ErrorCode | 'generic' | 'passkey_here';
  /** The wait a refusal names. */
  retryAfterSeconds: number | null;
};

/** Why a passkey that was just added keeps no private chats: it never can, or it did not work this time. */
type NotKept = 'cannot' | 'failed';

/** What is under way: a new passkey, or one of the ways in by its id or its name. */
export type WayChange =
  | { kind: 'adding' }
  | { kind: 'passkey'; id: string }
  | { kind: 'method'; method: 'email' | 'google' }
  | { kind: 'cancelling' };

/** What was taken off last, as the page names it. */
export type RemovedWay =
  { kind: 'passkey'; manager: string | null } | { kind: 'method'; method: 'email' | 'google' };

export type WaysIn = {
  passkeys: readonly PasskeyView[];
  /** What the page waits for; null where the account has no passkey. */
  source: QuerySource | null;
  /** Whether this browser can make and touch passkeys. */
  offered: boolean;
  change: WayChange | null;
  error: WayError | null;
  /** Null until one was taken off, and while the next change is under way. */
  removed: RemovedWay | null;
  /** The passkey signs in, and the private chats are not kept with it. */
  notKept: NotKept | null;
  addPasskey: () => void;
  /** Touches it once more for the private chats. */
  keepChats: () => void;
  /** Takes one off after a sign-in made for it (D-1235); nothing else is asked. */
  removePasskey: (id: string) => void;
  removeMethod: (method: 'email' | 'google') => void;
  /** Takes back a new way in that does not work yet. */
  cancelWaiting: () => void;
};

type Removal = Exclude<WayChange, { kind: 'adding' } | { kind: 'cancelling' }>;

/** Null once it is done, and where the person closed the window. */
type Ending = WayError | { signInFirst: true; refusal: OlderWayRefusal | null } | null;

const NONE: readonly PasskeyView[] = [];

const ACCOUNT_PATH = '/settings/account';

function endingOf(failure: ApiFailure): Ending {
  const code = failureCode(failure);
  if (code === 'recent_sign_in_required') return { signInFirst: true, refusal: null };
  const retryAfterSeconds = retryAfterOf(failure);
  return code === 'older_way_in_required'
    ? { signInFirst: true, refusal: { code, retryAfterSeconds } }
    : { code, retryAfterSeconds };
}

function errorOf(code: WayError['code']): WayError {
  return { code, retryAfterSeconds: null };
}

const PASSKEY_PREFIX = 'passkey:';

/** A way in as the server is told what a sign-in is for. */
function confirmsOf(change: Removal): string {
  return change.kind === 'passkey' ? `${PASSKEY_PREFIX}${change.id}` : change.method;
}

/** The way in that a sign-in was made to take off; null where it was made for something else. */
export function removalOf(confirms: string | null): Removal | null {
  if (confirms === 'email' || confirms === 'google') return { kind: 'method', method: confirms };
  return confirms?.startsWith(PASSKEY_PREFIX) === true
    ? { kind: 'passkey', id: confirms.slice(PASSKEY_PREFIX.length) }
    : null;
}

/**
 * `given`: what the passkey gave as it was made; null where a touch is needed for that, and 'never' where it
 * gives nothing. Null: there was nothing to keep.
 */
export type KeepChats = (
  me: Me,
  given: ChatsSecret | 'never' | null,
) => Promise<'made' | 'closed' | NoSecret | null>;

type FlowOptions = {
  me: Me | null;
  reauth: Pick<Reauth, 'run' | 'openFor'>;
  /** Those that sign in. */
  passkeys: readonly PasskeyView[];
  /** Keeps the private chats with a passkey that was just made; null where the app keeps none so. */
  keepChats: KeepChats | null;
  readList: () => unknown;
  readMe: () => unknown;
  onChange: (change: WayChange | null) => void;
  onEnded: (error: WayError | null) => void;
  onRemoved: (way: RemovedWay) => void;
  onNotKept: (why: NotKept) => void;
};

type WaysFlow = Pick<
  WaysIn,
  'addPasskey' | 'keepChats' | 'removePasskey' | 'removeMethod' | 'cancelWaiting'
> & {
  setOptions: (next: FlowOptions) => void;
  /** Takes one off with the sign-in that was just made for it. */
  remove: (way: Removal) => void;
};

function createWaysFlow(initial: FlowOptions): WaysFlow {
  let options = initial;
  let isBusy = false;
  const addChallenge = createChallengeKeeper('add');

  /** The list first: the page waits for one only where the account has a passkey. */
  async function readAgain(): Promise<void> {
    await options.readList();
    await options.readMe();
  }

  function run(change: WayChange, attemptIt: () => Promise<Ending>, confirms?: string): void {
    if (isBusy) return;
    isBusy = true;
    options.onChange(change);
    void attemptIt().then((ending) => {
      isBusy = false;
      options.onChange(null);
      if (ending === null || 'code' in ending) {
        options.onEnded(ending);
        return;
      }
      options.reauth.openFor(
        () => {
          run(change, attemptIt, confirms);
        },
        { confirms, refusal: ending.refusal },
      );
    });
  }

  function whileSignedInOfLate(action: () => void): void {
    options.reauth.run(options.me?.session.sensitiveActionsUntil ?? null, action);
  }

  /** It signs in whatever comes of this. */
  async function keepWith(
    keepChats: KeepChats,
    me: Me,
    given: Parameters<KeepChats>[1],
  ): Promise<void> {
    const kept = await keepChats(me, given).catch(() => 'failed' as const);
    if (kept !== 'made' && kept !== null) {
      options.onNotKept(kept === 'cannotThis' || kept === 'cannotHere' ? 'cannot' : 'failed');
    }
  }

  async function add(): Promise<Ending> {
    const { me } = options;
    if (me === null) return null;
    const asked = await addChallenge.take();
    if (!asked.ok) return endingOf(asked.failure);
    const { challenge, rpId, userHandle } = asked.value;
    const { keepChats } = options;
    const made =
      keepChats === null
        ? { ...(await passkey.make(asked.value, me.handle)), secret: null }
        : await passkey.makeForChats(asked.value, me.handle);
    if (made.kind === 'closed') return null;
    if (made.kind === 'here') return errorOf('passkey_here');
    if (made.kind === 'failed') return errorOf('generic');
    const { credential, givesSecret, secret } = made;
    const added = await postAddedPasskey({ challenge, credential, givesSecret });
    if (!added.ok) {
      secret?.drop();
      return endingOf(added.failure);
    }
    notePasskeyUsed();
    if (userHandle !== null) notePasskeyOwner(me.id, { rpId, userHandle });
    if (keepChats !== null) {
      await keepWith(keepChats, me, givesSecret === false ? 'never' : secret);
    }
    await readAgain();
    return null;
  }

  async function takeOff(way: Removal): Promise<Ending> {
    const answer =
      way.kind === 'passkey' ? await deletePasskey(way.id) : await deleteMethod(way.method);
    if (!answer.ok) return endingOf(answer.failure);
    if (way.kind === 'method') {
      options.onRemoved(way);
      await options.readMe();
      return null;
    }
    const manager = options.passkeys.find(({ id }) => id === way.id)?.manager ?? null;
    options.onRemoved({ kind: 'passkey', manager });
    if (options.me?.passkeyCount === 1) storage.remove('passkey.used');
    await readAgain();
    return null;
  }

  function remove(way: Removal): void {
    run(way, () => takeOff(way), confirmsOf(way));
  }

  /** Signs in for this one thing, whenever the last sign-in was. */
  function askToRemove(way: Removal): void {
    if (isBusy) return;
    options.reauth.openFor(
      () => {
        remove(way);
      },
      { confirms: confirmsOf(way) },
    );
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
    keepChats: () => {
      run({ kind: 'adding' }, async () => {
        const { keepChats, me } = options;
        if (keepChats === null || me === null) return errorOf('generic');
        await keepWith(keepChats, me, null);
        return null;
      });
    },
    remove,
    removePasskey: (id) => {
      askToRemove({ kind: 'passkey', id });
    },
    removeMethod: (method) => {
      askToRemove({ kind: 'method', method });
    },
    cancelWaiting: () => {
      run({ kind: 'cancelling' }, async () => {
        const answer = await deleteWaitingWay();
        if (!answer.ok) return endingOf(answer.failure);
        await options.readMe();
        return null;
      });
    },
  };
}

/** The ways the person signs in, and what changes them (D-1231). */
export function useWaysIn(
  me: Me | null,
  reauth: Pick<Reauth, 'run' | 'openFor'>,
  keepChats: KeepChats | null = null,
): WaysIn {
  const { source: meSource } = useMe();
  const hasPasskey = (me?.passkeyCount ?? 0) > 0;
  const list = useListPasskeys({ query: { enabled: hasPasskey } });
  const [offered] = useState(() => passkey.isSupported());
  const [change, setChange] = useState<WayChange | null>(null);
  const [error, setError] = useState<WayError | null>(null);
  const [removed, setRemoved] = useState<RemovedWay | null>(null);
  const [notKept, setNotKept] = useState<NotKept | null>(null);

  const passkeys = hasPasskey ? (list.data?.passkeys ?? NONE) : NONE;
  const options: FlowOptions = {
    me,
    passkeys,
    reauth,
    keepChats,
    readList: list.refetch,
    readMe: meSource.refetch,
    onChange: (next) => {
      if (next !== null) {
        setError(null);
        setRemoved(null);
        setNotKept(null);
      }
      setChange(next);
    },
    onEnded: setError,
    onRemoved: setRemoved,
    onNotKept: setNotKept,
  };
  const [flow] = useState(() => createWaysFlow(options));
  useEffect(() => {
    flow.setOptions(options);
  });

  // A sign-in on Google's own page left this one: it is finished here.
  const isHere = me !== null;
  useEffect(() => {
    if (!isHere) return;
    const way = removalOf(takeConfirmed(ACCOUNT_PATH));
    if (way !== null) flow.remove(way);
  }, [flow, isHere]);

  const { addPasskey, removePasskey, removeMethod, cancelWaiting } = flow;
  return {
    passkeys,
    source: hasPasskey ? querySource(list) : null,
    offered,
    change,
    error,
    removed,
    notKept,
    addPasskey,
    keepChats: flow.keepChats,
    removePasskey,
    removeMethod,
    cancelWaiting,
  };
}

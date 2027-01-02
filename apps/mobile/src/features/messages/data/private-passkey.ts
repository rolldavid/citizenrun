import type { Me } from '@citizenrun/shared';

import type { ChatsTouch, ChatsWindow } from '@/features/auth';
import type {
  ChatsPasskey,
  ListedKey,
  NoSecret,
  OwnKeys,
  PasskeyStanding,
} from '@/lib/chats-passkey';
import { codeOf } from '@/lib/chats-questions';
import type {
  ChatsOfPasskeys,
  CopyView,
  DeviceNow,
  OwnDevice,
  PasskeyCheck,
} from '@/lib/chats-questions';
import { signInFirst } from '@/lib/sign-in-first';
import type { ChatsSecret, PasskeySecret } from '@/platform/passkey';

// The passkey of the private chats, between the window that touches it and the encryption's client. Its
// secret goes from the one to the other, and is wiped here as soon as the client has answered.

const SECOND_MS = 1_000;
/** For so long after a passkey brought a place in, the server takes a change only beside a touch. */
const HOUR_S = 3_600;
const isoOf = (seconds: number): string => new Date(seconds * SECOND_MS).toISOString();
/** A day without an hour, in the middle of it: so it is the same day for everybody who reads it. */
const noonOf = (day: string): string => `${day}T12:00:00.000Z`;

/** What a passkey fails with that opens nothing of this account. */
const OPENS_NOTHING: ReadonlySet<string | null> = new Set(['archive_damaged', 'passkey_needed']);

const UNKNOWN: PasskeyStanding = { hasPasskey: null, canMake: false, keys: null, copy: null };

/** `mayKeep`: passkeys keep chats for this person now, and this app can use one. */
export function standingOf(
  device: DeviceNow,
  devices: readonly OwnDevice[],
  copy: CopyView,
  mayKeep: boolean,
): PasskeyStanding {
  const own = devices.find(({ isThis }) => isThis) ?? null;
  // In its first days a place that somebody added makes none without one of before.
  const isTooNew = copy.needsTouch && copy.passkeys.length === 0;
  const returned = device.returned ?? null;
  const changesFrom = device.changesFrom ?? null;
  const isIn = device.state === 'active';
  const list: ListedKey[] = [
    ...devices.map((one) => ({
      device: one.device,
      deviceClass: one.deviceClass,
      since: one.since,
      addedBy: one.addedBy,
    })),
    ...copy.passkeys.map((one) => ({
      device: one.device,
      deviceClass: 'recovery' as const,
      since: one.since,
      addedBy: one.addedBy,
    })),
  ];
  return {
    hasPasskey: copy.passkeys.some(({ isChecked, isLeaving }) => isChecked && !isLeaving),
    canMake: mayKeep && isIn && !device.isListForged && !isTooNew && changesFrom === null,
    keys: {
      own: own?.device ?? null,
      list,
      names: Object.fromEntries(devices.map(({ device: id, name }) => [id, name])),
      used: Object.fromEntries(
        devices.map(({ device: id, lastSeenOn }) => [
          id,
          lastSeenOn === null ? null : noonOf(lastSeenOn),
        ]),
      ),
      leaving: [...devices, ...copy.passkeys].flatMap((one) => (one.isLeaving ? [one.device] : [])),
      isUnsure: device.isListForged,
      only:
        returned !== null
          ? { until: isoOf(returned.until), isThis: true }
          : changesFrom !== null
            ? { until: isoOf(changesFrom), isThis: false }
            : null,
      returned:
        returned === null ? null : { until: isoOf(returned.until), passkey: returned.passkey },
    },
    copy: {
      isBehind: copy.isBehind,
      isDamaged: copy.isDamaged,
      isWaiting: copy.isFull || (copy.waitsSince ?? null) !== null,
    },
  };
}

/** Whether the server takes it only beside a touch now, and one of their passkeys can give that. */
function isInHour(
  { list, leaving = [], only }: OwnKeys,
  { addedBy, since }: Pick<ListedKey, 'addedBy' | 'since'>,
): boolean {
  const passkeys = list.filter(
    ({ device, deviceClass }) => deviceClass === 'recovery' && !leaving.includes(device),
  );
  if (passkeys.length === 0 || only?.isThis === true) return false;
  const now = Date.now();
  const isOfAnother = only !== null && Date.parse(only.until) > now;
  const isBack = passkeys.some(({ device }) => device === addedBy);
  return isOfAnother || (isBack && since + HOUR_S > now / SECOND_MS);
}

/** With what of it a touch would take off at once. */
function withHurried(standing: PasskeyStanding): PasskeyStanding {
  const { keys } = standing;
  if (keys === null) return standing;
  const hurried = keys.list.flatMap((entry) =>
    entry.device !== keys.own &&
    keys.leaving?.includes(entry.device) === true &&
    isInHour(keys, entry)
      ? [entry.device]
      : [],
  );
  return hurried.length === 0 ? standing : { ...standing, keys: { ...keys, hurried } };
}

export type PrivatePasskey = ChatsPasskey & {
  /** Reads again how it stands; for whoever hears that something was stored. */
  read: () => Promise<void>;
  /** As `open`, with what the passkey gave that the person has just signed in with. */
  openWith: (secret: ChatsSecret) => Promise<{ opens: boolean; passkey: string | null }>;
};

type Given = Extract<ChatsTouch, { kind: 'given' }>;

export function createPrivatePasskey({
  chats,
  window,
  readMe,
  mayKeep,
  isStillHere,
}: {
  chats: ChatsOfPasskeys;
  window: ChatsWindow;
  readMe: () => Me | null;
  mayKeep: () => boolean;
  /** Whether the person who pressed is still the one who is signed in. */
  isStillHere: () => boolean;
}): PrivatePasskey {
  const listeners = new Set<() => void>();
  /** Those the client would not take off without a touch: the next press asks for it at once. */
  const wantTouch = new Set<string>();
  let standing = UNKNOWN;
  let reads = 0;
  let latest: Promise<void> = Promise.resolve();
  let needsTouch = false;

  const become = (next: PasskeyStanding): void => {
    standing = next;
    for (const listener of [...listeners]) listener();
  };

  const isGoing = (id: string): boolean => standing.keys?.leaving?.includes(id) === true;
  const entryOf = (id: string): ListedKey | null =>
    standing.keys?.list.find(({ device }) => device === id) ?? null;

  /** It has come back once the newest answer is there, also where another asked meanwhile. */
  function read(): Promise<void> {
    reads += 1;
    latest = readAs(reads);
    return latest;
  }

  async function readAs(own: number): Promise<void> {
    const device = await chats.device(null);
    // A device without the chats knows no more than what the server says, and answers nothing else.
    const list =
      device.state === 'new' ? null : await Promise.all([chats.devices(null), chats.copy(null)]);
    // A later question may have been answered before.
    if (own !== reads) return latest;
    needsTouch = list?.[1].needsTouch === true;
    const next =
      list === null
        ? { ...UNKNOWN, hasPasskey: device.hasPasskey }
        : withHurried(standingOf(device, ...list, mayKeep()));
    if (JSON.stringify(next) === JSON.stringify(standing)) return;
    become(next);
  }

  /** Hands the secret over once, and leaves nothing of it here, whatever the answer. */
  async function handing<Answer>(
    { secret }: Pick<Given, 'secret'>,
    ask: (secret: PasskeySecret) => Promise<Answer>,
  ): Promise<Answer> {
    try {
      const given = isStillHere() ? secret.take() : null;
      if (given === null) throw new Error('generic');
      return await ask(given);
    } finally {
      secret.drop();
    }
  }

  const checking = (touched: Given): Promise<PasskeyCheck> =>
    handing(touched, (secret) => chats.checkPasskey({ secret }));

  /** Touches a passkey of the list, which then stands beside one change. */
  async function touchOne(): Promise<'done' | 'closed' | NoSecret> {
    const touched = await window.open();
    if (touched.kind === 'signInFirst') throw new Error('generic');
    if (touched.kind !== 'given') return touched.kind;
    return (await checking(touched)).passkey === null ? 'cannotThis' : 'done';
  }

  function keep(): Promise<ChatsTouch> {
    const me = readMe();
    if (me === null) throw new Error('generic');
    return window.keep(me);
  }

  /** Nothing of the wish is kept: what was not done by the press does not happen later. */
  async function stay(): Promise<boolean> {
    const { isLeaving } = await chats.stay(null);
    const { keys } = standing;
    if (!isLeaving && keys?.own != null && isGoing(keys.own)) {
      const leaving = keys.leaving?.filter((id) => id !== keys.own) ?? [];
      become({ ...standing, keys: { ...keys, leaving } });
    }
    await read().catch(() => undefined);
    return isLeaving;
  }

  async function removeOne(id: string): Promise<'done' | 'waits' | 'closed' | NoSecret> {
    const entry = entryOf(id);
    if (entry === null) return 'done';
    // What waits for the end of an hour goes now with a touch. All else goes by itself.
    const isHurried = standing.keys?.hurried?.includes(id) === true;
    if (isGoing(id) && !isHurried) return 'waits';
    /** It is gone only once it is off the list: until then it reads what is written. */
    const change = async (): Promise<'done' | 'waits'> => {
      try {
        await (entry.deviceClass === 'recovery'
          ? chats.removePasskey({ passkey: id })
          : chats.removeDevice({ device: id }));
        await read().catch(() => undefined);
      } catch (error) {
        if (codeOf(error) === 'passkey_needed') {
          wantTouch.add(id);
          throw error;
        }
        // It may wait for a connection, or for another place's hour, and goes by itself.
        await read();
        if (entryOf(id) !== null && !isGoing(id)) throw error;
      }
      return entryOf(id) === null ? 'done' : 'waits';
    };
    if (!wantTouch.has(id)) {
      // With a touch it goes at once. Without one it waits until the hour is over.
      const before =
        standing.keys !== null && isInHour(standing.keys, entry)
          ? await touchOne().catch((error: unknown) => {
              // Nothing else would say that this press came to nothing.
              if (isHurried) throw error;
              return 'closed' as const;
            })
          : 'done';
      if (isHurried && before !== 'done') return before;
      try {
        return await change();
      } catch (error) {
        if (codeOf(error) !== 'passkey_needed') throw error;
        if (before !== 'done') return before;
      }
    }
    const touched = await touchOne();
    return touched === 'done' ? change() : touched;
  }

  async function openWith(
    secret: ChatsSecret,
  ): Promise<{ opens: boolean; passkey: string | null }> {
    try {
      // Each try reads what the server holds anew.
      const answer = await handing({ secret }, (given) =>
        chats.comeBack({ secret: given, gone: null }),
      );
      return { opens: true, passkey: answer.passkey };
    } catch (error) {
      secret.drop();
      if (OPENS_NOTHING.has(codeOf(error))) return { opens: false, passkey: null };
      // The page that runs the chats may have gone just before it answered.
      if (codeOf(error) === 'passkey_cancelled') {
        await read();
        if (standing.keys !== null) return { opens: true, passkey: null };
      }
      throw error;
    }
  }

  async function addTouched(touched: { secret: ChatsSecret }): Promise<'made'> {
    try {
      const { opens } = await handing(touched, (secret) => chats.addPasskey({ secret }));
      await read();
      // It is on the list and was not seen to open anything: nobody is told that it keeps the chats.
      if (!opens) throw new Error('generic');
    } catch (error) {
      // Whether one of before is needed is known by now, for the next press.
      await read();
      if (codeOf(error) !== 'passkey_cancelled' || standing.hasPasskey !== true) throw error;
    }
    return 'made';
  }

  async function make(): Promise<'made' | 'closed' | NoSecret> {
    if (needsTouch) {
      const before = await touchOne();
      if (before !== 'done') return before;
    }
    let touched = await keep();
    for (let signIns = 0; touched.kind === 'signInFirst'; signIns += 1) {
      // A way that is too new may be taken again and again; any other sign-in has to do.
      if (signIns > 0 && touched.refusal === null) throw new Error('generic');
      // Who closes that sheet has closed the window before it opened.
      if (!(await signInFirst(touched.refusal))) return 'closed';
      // The server knows this place in the new session only once it has heard of it.
      await chats.sync(null);
      touched = await keep();
    }
    return touched.kind === 'given' ? addTouched(touched) : touched.kind;
  }

  async function keepNew(secret: ChatsSecret | null): Promise<'made' | 'closed' | NoSecret> {
    if (secret === null) return make();
    if (needsTouch) {
      const before = await touchOne().catch((error: unknown) => {
        secret.drop();
        throw error;
      });
      if (before !== 'done') {
        secret.drop();
        return before;
      }
    }
    return addTouched({ secret });
  }

  return {
    now: () => standing,
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read,
    openWith,
    prepare: window.prepare,
    open: async () => {
      const touched = await window.open();
      if (touched.kind === 'signInFirst') throw new Error('generic');
      return touched.kind === 'given' ? openWith(touched.secret) : touched.kind;
    },
    make,
    keepNew,
    remove: async (ids) => {
      let isWaiting = false;
      try {
        for (const id of ids) {
          const answer = await removeOne(id);
          if (answer === 'waits') isWaiting = true;
          else if (answer !== 'done') return answer;
          wantTouch.delete(id);
        }
        return isWaiting ? 'waits' : 'removed';
      } finally {
        await read().catch(() => undefined);
      }
    },
    leave: async (isSure) => {
      try {
        await chats.leave({ withoutCopy: isSure });
      } catch (error) {
        if (codeOf(error) === 'copy_behind') return 'behind';
        // What the server does not take at the press is not done later by itself: the person may cancel.
        if (await stay()) return 'goes';
        return codeOf(error) === 'offline' ? 'offline' : 'refused';
      }
      return 'left';
    },
    stay,
    settle: () => {
      // Where it fails the hour ends by itself.
      chats.settleReturn(null).catch(() => undefined);
    },
  };
}

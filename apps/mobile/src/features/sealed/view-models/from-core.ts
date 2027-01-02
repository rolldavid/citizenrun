import type { OwnPasskey, OwnPlace, PlaceName } from './places.types';
import type { DetailsViewModel, SendStanding } from './sealed.types';

// From the states of protected chats, as the core and the client name them, to what the screens draw.
// The shapes are the parts of the interface this needs; nothing of its code is loaded here.

export type CoreDeviceState =
  'new' | 'linking' | 'waiting' | 'active' | 'removed' | 'replaced' | 'state_old';
export type CoreOutgoingState =
  'not_sent' | 'sending' | 'sent' | 'waiting' | 'ask_again' | 'refused';
export type CoreIncomingState = 'read' | 'blocked' | 'removed' | 'unreadable' | 'missing';
export type CoreChatState =
  'starting' | 'active' | 'request' | 'change_needed' | 'held' | 'broken' | 'out';
export type CoreDeviceClass = 'ios' | 'android' | 'web' | 'recovery';
export type CoreDevice = {
  device: string;
  deviceClass: CoreDeviceClass;
  since: number;
  isNew: boolean;
};

/** An entry of the own list, as far as the screens need it. */
type Listed = Omit<CoreDevice, 'isNew'>;

const SECOND = 1_000;

export function isoOf(seconds: number): string {
  return new Date(seconds * SECOND).toISOString();
}

/** How a sent message is drawn: as today's message on its way or failed, and with which word. */
export function outgoingOf(state: CoreOutgoingState): {
  local: 'sending' | 'failed' | null;
  standing: SendStanding | null;
} {
  switch (state) {
    case 'not_sent':
    case 'waiting':
      return { local: 'sending', standing: 'waiting' };
    case 'sending':
      return { local: 'sending', standing: null };
    case 'sent':
      return { local: null, standing: null };
    case 'ask_again':
    case 'refused':
      return { local: 'failed', standing: null };
  }
}

/** The word in place of a received message; null where today's own rules draw it, or it has no row. */
export function incomingOf(state: CoreIncomingState): SendStanding | null {
  return state === 'unreadable' ? state : null;
}

/** Why one cannot write; null as well while something settles by itself and messages wait. */
export function shutOf({
  device,
  chat,
  isTooOld,
}: {
  device: CoreDeviceState;
  chat: { state: CoreChatState; waitsFor: readonly { reason: string }[] } | null;
  /** This app cannot read what others send. */
  isTooOld: boolean;
}): 'notLinked' | 'notInChat' | 'replaced' | 'stopped' | 'outdated' | null {
  if (isTooOld) return 'outdated';
  // It can end by itself, and nobody is to add a device meanwhile.
  if (device === 'replaced') return device;
  if (device === 'new' || device === 'linking' || device === 'removed') return 'notLinked';
  if (chat === null) return null;
  // A device of the person that this chat does not know yet, or no more: another one takes it in.
  if (chat.state === 'out') return 'notInChat';
  return chat.state === 'held' && chat.waitsFor.some(({ reason }) => reason === 'fraud')
    ? 'stopped'
    : null;
}

/** What a place is. A browser is told by the name it gave the person's others, a phone by its kind. */
export function placeNameOf(
  deviceClass: Exclude<CoreDeviceClass, 'recovery'>,
  told: string | null = null,
): PlaceName {
  const name = told === null ? '' : told.trim();
  switch (deviceClass) {
    case 'web':
      return { kind: 'browser', name: name === '' ? null : name };
    case 'ios':
      return { kind: name === 'iPhone' ? 'iphone' : name === 'iPad' ? 'ipad' : 'apple' };
    case 'android':
      return { kind: 'android' };
  }
}

/** Whether an entry can be hurried, by its id. */
type NowOf = (id: string) => Pick<OwnPlace, 'now'>;

/** Where the own chats are open: this place first, then by the time they were added. */
export function placesOf({
  list,
  own,
  names,
  used,
  leaving,
  nowOf = () => ({}),
}: {
  list: readonly Listed[];
  own: string;
  /** What each calls itself, where it has told. */
  names: Readonly<Record<string, string | null>>;
  /** When each was last used, where that is known. */
  used: Readonly<Record<string, string | null>>;
  leaving: ReadonlySet<string>;
  nowOf?: NowOf;
}): OwnPlace[] {
  return [...list]
    .sort((a, b) => Number(b.device === own) - Number(a.device === own) || a.since - b.since)
    .flatMap(({ device, deviceClass, since }) =>
      deviceClass === 'recovery'
        ? []
        : [
            {
              id: device,
              name: placeNameOf(deviceClass, names[device]),
              addedAt: isoOf(since),
              usedAt: used[device] ?? null,
              isThis: device === own,
              isLeaving: leaving.has(device),
              ...nowOf(device),
            },
          ],
    );
}

/** The passkeys that open the chats, by the time they were added. */
export function passkeysOf({
  list,
  madeOn = {},
  leaving = new Set(),
  nowOf = () => ({}),
}: {
  list: readonly Listed[];
  /** The place each was made on, where that is known. */
  madeOn?: Readonly<Record<string, PlaceName | null>>;
  leaving?: ReadonlySet<string>;
  nowOf?: NowOf;
}): OwnPasskey[] {
  return list
    .filter(({ deviceClass }) => deviceClass === 'recovery')
    .sort((a, b) => a.since - b.since)
    .map(({ device, since }) => ({
      id: device,
      addedAt: isoOf(since),
      place: madeOn[device] ?? null,
      isLeaving: leaving.has(device),
      ...nowOf(device),
    }));
}

/**
 * What somebody is asked about right after a passkey opened their chats here: every other place, and
 * every passkey but that one. Null where there is nothing to ask, or while the list cannot be relied
 * on; then it is asked at the next opening.
 */
export function othersOf({
  places,
  passkeys,
  usedPasskey,
  isUnsure,
}: {
  places: readonly OwnPlace[];
  passkeys: readonly OwnPasskey[];
  /** Null where it is not known which one was used: then each of them is asked about. */
  usedPasskey: string | null;
  isUnsure: boolean;
}): { places: OwnPlace[]; passkeys: OwnPasskey[] } | null {
  if (isUnsure) return null;
  const others = {
    places: places.filter(({ isThis }) => !isThis),
    passkeys: passkeys.filter(({ id }) => id !== usedPasskey),
  };
  return others.places.length + others.passkeys.length === 0 ? null : others;
}

export function comparedOf(
  compared: { at: number; stillTrue: boolean } | null,
): NonNullable<DetailsViewModel['compared']> {
  if (compared === null) return { state: 'never' };
  return compared.stillTrue ? { state: 'same', at: isoOf(compared.at) } : { state: 'changed' };
}

/** The half of the smaller account id comes first, so that both people see the same numbers. */
export function halvesOf(
  digits: readonly string[],
  ownAccount: string,
  otherAccount: string,
): { you: readonly string[]; other: readonly string[] } {
  const half = digits.length / 2;
  const [first, second] = [digits.slice(0, half), digits.slice(half)];
  return ownAccount < otherAccount ? { you: first, other: second } : { you: second, other: first };
}

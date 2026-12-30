import type {
  ChatNote,
  DetailsViewModel,
  DeviceName,
  OwnDevice,
  RecoveryState,
  SendStanding,
} from './sealed.types';

// From the states of protected chats, as the core and the client name them, to what the screens draw.
// The shapes are the parts of the interface this needs; nothing of its code is loaded here.

export type CoreDeviceState =
  'new' | 'linking' | 'waiting' | 'active' | 'removed' | 'replaced' | 'state_old';
export type CoreOutgoingState =
  'not_sent' | 'sending' | 'sent' | 'waiting' | 'ask_again' | 'refused';
export type CoreIncomingState = 'read' | 'blocked' | 'removed' | 'unreadable' | 'missing';
export type CoreChatState =
  'starting' | 'active' | 'request' | 'change_needed' | 'held' | 'broken' | 'out';
export type CoreRecoveryState = 'off' | 'only_this_device' | 'ready' | 'stale' | 'unavailable_here';
export type CoreDeviceClass = 'ios' | 'android' | 'web' | 'recovery';
export type CoreDevice = {
  device: string;
  deviceClass: CoreDeviceClass;
  since: number;
  isNew: boolean;
};

const SECOND = 1_000;

function isoOf(seconds: number): string {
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
}): 'notLinked' | 'notInChat' | 'stopped' | 'outdated' | null {
  if (isTooOld) return 'outdated';
  if (device === 'new' || device === 'linking' || device === 'removed' || device === 'replaced') {
    return 'notLinked';
  }
  if (chat === null) return null;
  // A device of the person that this chat does not know yet, or no more: another one takes it in.
  if (chat.state === 'out') return 'notInChat';
  return chat.state === 'held' && chat.waitsFor.some(({ reason }) => reason === 'fraud')
    ? 'stopped'
    : null;
}

export function recoveryOf(state: CoreRecoveryState, isSaving: boolean): RecoveryState {
  switch (state) {
    case 'ready':
      return 'ready';
    case 'unavailable_here':
      return 'unavailable';
    case 'stale':
      return isSaving ? 'saving' : 'stale';
    case 'off':
    case 'only_this_device':
      return isSaving ? 'saving' : 'off';
  }
}

/** What the device told the own others, or else its class: a list of devices tells no more. */
export function deviceNameOf(deviceClass: CoreDeviceClass, told: string | null = null): DeviceName {
  if (told !== null && told.trim() !== '') return { kind: 'named', name: told };
  return { kind: deviceClass === 'ios' ? 'apple' : deviceClass };
}

/** The own devices: this one first, then by the time they were added, and the way back last. */
export function devicesOf({
  list,
  own,
  names,
  seen,
  leaving,
}: {
  list: readonly CoreDevice[];
  own: string;
  /** What each calls itself, where it has told. */
  names: Readonly<Record<string, string | null>>;
  /** The day each was last used, where the server knows it. */
  seen: Readonly<Record<string, string | null>>;
  leaving: ReadonlySet<string>;
}): OwnDevice[] {
  const placeOf = ({ device, deviceClass }: CoreDevice): number =>
    device === own ? 0 : deviceClass === 'recovery' ? 2 : 1;
  return [...list]
    .sort((a, b) => placeOf(a) - placeOf(b) || a.since - b.since)
    .map(({ device, deviceClass, since }) => ({
      id: device,
      name: deviceNameOf(deviceClass, names[device]),
      addedAt: isoOf(since),
      seenAt: device === own || deviceClass === 'recovery' ? null : (seen[device] ?? null),
      isThis: device === own,
      leaving: leaving.has(device),
    }));
}

/** From when on this device can remove others; null where it can, or where there is no other. */
export function removesFrom(
  list: readonly CoreDevice[],
  own: string,
  newForSeconds: number,
): string | null {
  const self = list.find(({ device }) => device === own);
  return self === undefined || !self.isNew || list.length === 1
    ? null
    : isoOf(self.since + newForSeconds);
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

/** The line that somebody has another identity, behind the last message from before it. */
export function newDeviceNote({
  account,
  name,
  changedAt,
  messages,
  onCompare,
}: {
  account: string;
  name: string;
  changedAt: number | null;
  /** Oldest first. */
  messages: readonly { id: string; sentAt: string }[];
  onCompare: () => void;
}): ChatNote | null {
  if (changedAt === null) return null;
  const before = messages.findLast(({ sentAt }) => Date.parse(sentAt) <= changedAt * SECOND);
  return {
    key: `newDevice:${account}:${String(changedAt)}`,
    after: before?.id ?? null,
    kind: 'newDevice',
    name,
    onCompare,
  };
}

/** The one line over the chats. */
export function cardKind({
  device,
  hasNew,
  asksRecovery,
  isKnown,
}: {
  device: CoreDeviceState;
  /** Another own device was linked, and nobody has closed the line yet. */
  hasNew: boolean;
  asksRecovery: boolean;
  /** The account has private chats on some device. */
  isKnown: boolean;
}): 'sync' | 'added' | 'replaced' | 'recovery' | null {
  if (device === 'replaced') return 'replaced';
  if (hasNew) return 'added';
  if (isKnown && (device === 'new' || device === 'linking' || device === 'removed')) return 'sync';
  return asksRecovery ? 'recovery' : null;
}

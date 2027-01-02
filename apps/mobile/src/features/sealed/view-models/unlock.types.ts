import type { NoSecret } from '@/lib/chats-passkey';
import type { ClosedChats } from '@/lib/protected-chats';

// What the parts round the way into private chats draw. Each gets its state and its callbacks.

/** How a press that opens the system's window stands. Closed again, it is back to resting. */
export type UnlockState = 'resting' | 'busy' | 'failed' | NoSecret;

/** The sheet at the first private chat somebody starts or accepts. */
export type EncryptedAsk = {
  open: boolean;
  /** The other person's name, or null for a group. */
  name: string | null;
  state: UnlockState;
  onContinue: () => void;
  onClose: () => void;
};

/** The code another device scans, or null while it is made. */
export type ScanCode = readonly (readonly boolean[])[] | null;

/** What stands in the place of the private chats on a device that has not opened them. */
export type LockedChats = {
  /** Nobody has begun them for this account: the button begins them, and nothing is locked. */
  isFirst?: boolean;
  /**
   * 'opening': they are on their way, and the list's own loading rows stand here. 'paused': the server opens
   * none just now, and the button tries again.
   */
  state: UnlockState | 'paused' | 'opening';
  /** Null where no passkey opens them: then a device of theirs says yes, or they start over. */
  onOpen: (() => void) | null;
  /** They are closed here, and a yes from where they are open is the way in. */
  closed?: ClosedChats | null;
  /** They signed in with a passkey of another device: this is the other answer to whether to open them here. */
  onNotNow?: (() => void) | null;
  /** Null where no other device can open them: the part is whole without it. */
  scan: { code: ScanCode } | null;
  /** Null where the way is not offered. */
  startOver: StartOver | null;
  /** "New chat" leads here: with each higher number the button takes the focus. */
  led?: number;
};

/** The way on without the old chats, and the question before it. */
export type StartOver = {
  onAsk: () => void;
  isAsking: boolean;
  isBusy: boolean;
  /** The last try did not go through. */
  isFailed?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  /** It was pressed and waits until then: it goes by itself, and the press gives its place to that. */
  startsAt?: string | null;
};

/** The quiet card over the list of chats: one at most. */
export type KeepCard = ({ kind: 'chats' } | { kind: 'email' }) & {
  onGo: () => void;
  onClose: () => void;
};

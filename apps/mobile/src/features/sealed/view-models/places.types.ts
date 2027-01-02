import type { NoSecret } from '@/lib/chats-passkey';

// The places where somebody's private chats are open: the list of them in Settings, the code a phone
// scans to open one more, and the card that tells the others of it. Each part gets its state and its
// callbacks.

/** What a place is, as far as it says so itself. */
export type PlaceName =
  /** What the browser calls itself; null where it does not say. */
  | { kind: 'browser'; name: string | null }
  /** 'apple': an iPhone or an iPad, and not known which. */
  | { kind: 'iphone' | 'ipad' | 'apple' | 'android' };

export type OwnPlace = {
  id: string;
  name: PlaceName;
  addedAt: string;
  /** When it was last used; null where it is not known. */
  usedAt: string | null;
  isThis: boolean;
  /** It was removed here, and that is not yet confirmed. */
  isLeaving: boolean;
  /** It waits for the end of an hour, and a touch of a passkey takes it off at once. 'busy': it is asked for. */
  now?: 'resting' | 'busy' | null;
};

export type OwnPasskey = {
  id: string;
  addedAt: string;
  /** Where it was made; null where that is not known. */
  place: PlaceName | null;
  /** It was removed here, and that is not yet confirmed. */
  isLeaving: boolean;
  /** It waits for the end of an hour, and a touch of a passkey takes it off at once. 'busy': it is asked for. */
  now?: 'resting' | 'busy' | null;
};

/** How a press stands. After 'failed' it can be pressed again. */
export type PressState = 'resting' | 'busy' | 'failed';

/** The question before a place or a passkey is taken off. */
export type RemovingPlace = {
  name: PlaceName | { kind: 'passkey'; addedAt: string };
  /** Those that were made on a place: whether each goes too is asked beside it, and is no by itself. */
  passkeys: readonly OwnPasskey[];
  /** 'cannotThis': the passkey that was touched is none of those that keep the chats. */
  state: PressState | NoSecret;
  onCancel: () => void;
  /** With the passkeys that go too. */
  onConfirm: (passkeys: readonly string[]) => void;
};

/** The question before the chats leave this place. */
export type LeavingHere = {
  /** 'keeping': the passkey is being made instead. 'refused': the server does not take it now. */
  state: PressState | 'keeping' | 'refused' | NoSecret;
  /** The newest messages are or may be kept nowhere else: known after an answer, and said before all that goes on. */
  isBehind: boolean;
  /** A text still waits to be sent, and goes with the chats. Where a passkey keeps them, `isBehind` says it. */
  hasUnsent: boolean;
  onCancel: () => void;
  /** Makes the passkey; the chats stay. Null where none can be made. Asked for only where there is none. */
  onKeep: (() => void) | null;
  onConfirm: () => void;
  /** Takes the chats off this place alone. There only after it could not be taken off the list. */
  onHere?: (() => void) | null;
};

export type PlacesReady = {
  /** This one first. */
  places: readonly OwnPlace[];
  passkeys: readonly OwnPasskey[];
  /** What is known of the list cannot be confirmed, and that for days. */
  isUnsure: boolean;
  /** Until then only the place that came back may change the list; null where this one may. */
  waitsUntil: string | null;
  removing: RemovingPlace | null;
  leaving: LeavingHere | null;
  /** Null before it was ever opened. */
  scan: ScanViewModel | null;
  /** Null where no code can be scanned. */
  onScan: (() => void) | null;
  onAskRemove: (id: string) => void;
  /** "Remove now", for what has `now`. */
  onRemoveNow: (id: string) => void;
  onAskLeave: () => void;
};

/** 'asking': for the leave to use it. 'blocked': only the system's settings give it now. */
export type CameraState = 'asking' | 'on' | 'off' | 'blocked';

/** The sheet of a phone that has the chats, and opens them in one more place. */
export type ScanViewModel = {
  open: boolean;
  step:
    | {
        kind: 'camera';
        state: CameraState;
        /** What became of the last code: too old, not one of ours, or it did not go through. */
        problem: 'old' | 'other' | 'failed' | null;
      }
    /** `isBusy` while the phone asks for its unlock and connects. */
    | { kind: 'question'; place: PlaceName; isBusy: boolean }
    | { kind: 'done'; place: PlaceName };
  /** The camera read a code; without it the sheet draws the state and holds no camera. */
  onCode?: (text: string) => void;
  /** Null where the system's settings cannot be opened from here. */
  onOpenSettings?: (() => void) | null;
  onConnect: () => void;
  onClose: () => void;
};

/** The card that tells the other places of a new one. */
export type NewPlace = {
  place: PlaceName;
  /** 'leaving': the person took it off, and it is still on the list. 'removed' is said until it is closed. */
  state: 'new' | 'leaving' | 'removed';
  /** With 'leaving': until then the list changes only with a passkey, or not from here. */
  waitsUntil?: string | null;
  /** With 'leaving': a touch of a passkey takes it off at once. */
  onNow?: { isBusy: boolean; onPress: () => void } | null;
  /** What "No" asks before anything happens. */
  removing: RemovingPlace | null;
  /** "Yes": it was this person. */
  onGo: () => void;
  onNo: () => void;
  onClose: () => void;
};

/** A browser of the person asks for the chats that are closed in it. Only a yes lets it open them. */
export type AskingBrowser = {
  place: PlaceName;
  signedInAt: string;
  /** Another login asks for the same chats, maybe from the same browser: one of the two has copied them. */
  asksToo: boolean;
  /** They said no. Now that one login can be logged out. */
  isRefused: boolean;
  isBusy: boolean;
  isFailed: boolean;
  /** Yes, and no, which gives nothing. */
  onGo: () => void;
  onNo: () => void;
  /** After the no: logs that login out, or leaves it. */
  onLogOut: () => void;
  onClose: () => void;
};

/** Asked once, right after somebody opened their chats here with a passkey: which are still theirs. */
export type StillYours = {
  open: boolean;
  /** Every other place. */
  places: readonly OwnPlace[];
  /** Every passkey but the one just used. */
  passkeys: readonly OwnPasskey[];
  /** The hour in which only this place may change the list. It can end while the question is up. */
  isOnlyHere: boolean;
  isOffline: boolean;
  removing: RemovingPlace | null;
  /** With the id of a place or of a passkey. */
  onAskRemove: (id: string) => void;
  /** "Done", and every other way out. What was not removed stays. */
  onClose: () => void;
};

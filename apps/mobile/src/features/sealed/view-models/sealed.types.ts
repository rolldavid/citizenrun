// What the screens of private chats draw, and what a press on them asks for. Nothing here holds a
// secret: a code is drawn from its modules, and the numbers are what two people may read aloud.

/** What a device is, as far as it says so itself. */
export type DeviceName =
  /** What the device calls itself; only the own devices are told. */
  { kind: 'named'; name: string } | { kind: 'apple' | 'android' | 'web' | 'recovery' };

/** The modules of a QR code, row by row, true for a dark one. */
export type CodeMatrix = readonly (readonly boolean[])[];

// ---- One chat

/** A quiet line between two messages. It stands after the message `after`, or first where null. */
export type ChatNote = { key: string; after: string | null } &
  /** Somebody has another identity now. It is the only sign of it, so it leads to comparing. */
  (
    | { kind: 'newDevice'; name: string; onCompare: () => void }
    | { kind: 'restarted' }
    /** The person goes by another name now than when this device first saw them. */
    | { kind: 'renamed'; from: string; to: string }
    /** Two accounts are known here by one name. It is true for both, and says nothing against either. */
    | { kind: 'alsoNamed'; handle: string; name: string; onCompare: () => void }
    /** The first text came from a device that is not on the person's list any more. */
    | { kind: 'formerDevice' }
    /** Of the whole chat, so these stand under its newest message. */
    | { kind: 'orderDiffers' | 'notOpened' | 'notOpenedNow' | 'ended' | 'unreachable' | 'clock' }
    /** Their devices could not be confirmed for an hour and more. */
    | { kind: 'askInPerson'; name: string }
    /** Something was written from a device this one does not take. `onCompare` leads on, where it is theirs. */
    | { kind: 'setAside'; name: string; onCompare: (() => void) | null }
    /** What stands above was written before the chat was private. */
    | { kind: 'old' }
    | { kind: 'missed'; from: string; to: string }
  );

/** How one message stands, where that is more than sent, on its way or failed. */
export type SendStanding =
  | 'waiting' // it has not left, for whatever reason, and goes by itself
  | 'unreadable' // it reached this device, and cannot be opened
  | 'maybeUnread'; // it was sent, for keys that may not be theirs any more

export type DetailsViewModel = {
  open: boolean;
  step: 'details' | 'compare';
  isGroup: boolean;
  /** The other person, or the one of a group whose line led here; null in a group's details. */
  other: { name: string; handle: string } | null;
  /** 'changed': what was compared is not what stands there now. Null for a group. */
  compared:
    | { state: 'never' }
    | { state: 'same'; at: string }
    /** What was compared is not what stands there now. */
    | { state: 'changed' }
    | null;
  /** It runs in a browser, whose code comes from the server at each visit. */
  inBrowser: boolean;
  /** What both people compare, a half for each; null until it is worked out. */
  numbers: {
    you: readonly string[];
    other: readonly string[];
    /** Null where the code is too long to draw: the numbers say the same. */
    code: CodeMatrix | null;
  } | null;
  /** The person said that the numbers differ. */
  differs: boolean;
  /** Other numbers took the place of those that were compared: they are to be compared again. */
  hasNewNumbers: boolean;
  /** Null where no camera can be used. */
  onScan: (() => void) | null;
  onCompare: () => void;
  /** Null in a group: a person is blocked where they stand among its members. */
  onBlock: (() => void) | null;
  onReport: () => void;
  onMatch: () => void;
  onNoMatch: () => void;
  /** One step back; null in the details, and where a line of the chat led to comparing. */
  onBack: (() => void) | null;
  onClose: () => void;
};

/** Reporting somebody of a private chat, or a private group. Nothing that was written goes with it. */
export type AccountReport = {
  /** Not null: it is asked about. */
  target: { kind: 'person' | 'group'; name: string } | null;
  /** 'done' shows the toast once; `target` is null again by then. */
  status: 'idle' | 'sending' | 'error' | 'done';
  onConfirm: () => void;
  onClose: () => void;
};

/** What a private chat adds to a chat. A chat without it says nothing of it. */
export type ChatSeal = {
  notes: readonly ChatNote[];
  /** By message id. */
  standing: Readonly<Record<string, SendStanding>>;
  /** Why the bar gives way to a line; null where one may write. */
  shut:
    | { reason: 'notLinked'; onSync: () => void }
    /** The person said no to who is to lead the group, and it has gone on elsewhere. */
    | { reason: 'undecided'; onAsk: () => void }
    /** 'leaving': the person has left the group. 'noRoom': as many devices as it can hold are in it. */
    | {
        reason:
          | 'paused'
          | 'unsure'
          | 'notInChat'
          | 'replaced'
          | 'stopped'
          | 'outdated'
          | 'leaving'
          | 'noRoom';
      }
    | null;
  /** Somebody new has written, and nobody has answered yet. Null: this device has no chat to say it of. */
  isRequest: boolean | null;
  /** Whether "Delete" is offered. Not in a known chat that cannot be opened: its history would go. */
  canDelete: boolean;
  /** A message that could not be discarded, for it may have been had: whether to delete it for both. */
  removing: { onConfirm: () => void; onClose: () => void } | null;
  /** A file that can run on this device is about to be saved: it is asked first. */
  saving?: { name: string; onConfirm: () => void; onClose: () => void } | null;
  onDetails: () => void;
  report: AccountReport;
  /** Asks about the other person; about the group in a group. */
  onReport: () => void;
  /** Null before the sheet was ever opened. */
  details: DetailsViewModel | null;
};

// ---- Linking two devices

/** What a browser keeps. */
export type BrowserKeep = 'session' | 'trusted';

export type LinkProblem = 'refused' | 'broken';

/** The sheet of a device that is new. */
export type SyncViewModel = {
  open: boolean;
  step:
    /** Null while the code is made. One that ran out gives way to a new one by itself. */
    | { kind: 'code'; code: CodeMatrix | null }
    /** `keep` is null on a phone. */
    | { kind: 'connected'; keep: BrowserKeep | null }
    /** `isHere`: this device has private chats and keeps what it has read. */
    | { kind: 'fresh'; busy: boolean; isHere: boolean };
  /** Why the last try linked nothing, said over the code. */
  problem: LinkProblem | null;
  /** Null where recovery was never set up, or this device cannot use it. */
  onPasskey: (() => void) | null;
  onNoOther: () => void;
  onFresh: () => void;
  onKeep: (keep: BrowserKeep) => void;
  /** From the question back to the code. */
  onBack: () => void;
  onClose: () => void;
};

/** The sheet of a device that is used already. */
export type AddViewModel = {
  open: boolean;
  step:
    | { kind: 'camera'; state: 'asking' | 'on' | 'off' }
    /** It read the code. `busy` while this device asks for its unlock. */
    | { kind: 'found'; device: DeviceName; busy: boolean }
    | { kind: 'connected' };
  problem: LinkProblem | null;
  /** The camera read a code; without it the sheet draws `state` and holds no camera. */
  onCode?: (text: string) => void;
  onConnect: () => void;
  onClose: () => void;
};

// ---- Settings

export type OwnDevice = {
  id: string;
  name: DeviceName;
  addedAt: string;
  /** When it was last used; null for this one, for the passkey and where it is not known. */
  seenAt: string | null;
  isThis: boolean;
  /** It was removed here, and that is not yet confirmed. */
  leaving: boolean;
};

/** 'stale': it was ready, and would not bring back what stands now. */
export type RecoveryState = 'off' | 'saving' | 'ready' | 'stale' | 'unavailable';

/** A result to say once for each `seq`. */
export type SealedToast = { seq: number; kind: 'recoveryReady' | 'recoveryFailed' };

export type DevicesReady = {
  devices: readonly OwnDevice[];
  /** What is known of the own devices cannot be confirmed, and that for days. */
  isUnsure: boolean;
  recovery: RecoveryState;
  /** This device is new: from this time on it can remove others. Null where it can. */
  removesFrom: string | null;
  /** Null on a phone. */
  keep: BrowserKeep | null;
  /** The device whose removal is asked about. */
  removing: { device: OwnDevice; busy: boolean } | null;
  /** Null before it was ever opened. */
  add: AddViewModel | null;
  toast: SealedToast | null;
  onAdd: () => void;
  onProtect: () => void;
  onKeep: (keep: BrowserKeep) => void;
  onAskRemove: (id: string) => void;
  onRemove: () => void;
  onKeepDevice: () => void;
};

// ---- The list of chats

/** The one line over the chats: what it says, its button, and its way out. */
export type ChatsCard = (
  | ((
      | { kind: 'sync' }
      | { kind: 'added'; device: DeviceName }
      /** 'twoLists': of the own devices. 'wasReplaced': it is over, and was not this person. */
      | { kind: 'replaced' | 'twoLists' | 'wasReplaced' }
      | { kind: 'recovery' }
    ) & { onGo: () => void })
  /** A browser without private chats: what it is to keep of them. */
  | { kind: 'keep'; onKeep: (keep: BrowserKeep) => void }
) & { onClose: () => void };

/** What the list of chats adds. */
export type ChatsSeal = {
  /** This device is linked and does not have its chats yet. */
  arriving: boolean;
  card: ChatsCard | null;
  /** Null before the sheet was ever opened. */
  sync: SyncViewModel | null;
  toast: SealedToast | null;
};

// ---- Export, signing out

export type OwnExport = {
  state: { kind: 'idle' | 'ready' | 'failed' } | { kind: 'making'; share: number };
  onMake: () => void;
  onSave: () => void;
};

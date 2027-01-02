// What the screens of private chats draw, and what a press on them asks for. Nothing here holds a
// secret: a code is drawn from its modules, and the numbers are what two people may read aloud.

import type { OpeningState } from '@/lib/chats-unlock';

import type { NewPlace } from './places.types';
import type { KeepCard, LockedChats } from './unlock.types';

/** The modules of a QR code, row by row, true for a dark one. */
export type CodeMatrix = readonly (readonly boolean[])[];

// ---- One chat

/** A quiet line between two messages. It stands after the message `after`, or first where null. */
export type ChatNote = { key: string; after: string | null } &
  /** Somebody has another identity now. It is the only sign of it, so it leads to comparing. */
  (
    | { kind: 'newDevice'; name: string; onCompare: () => void }
    /** The person goes by another name now than when this device first saw them. */
    | { kind: 'renamed'; from: string; to: string }
    /** A group is called that from here on. */
    | { kind: 'named'; name: string }
    /** Two accounts are known here by one name. It is true for both, and says nothing against either. */
    | { kind: 'alsoNamed'; handle: string; name: string; onCompare: () => void }
    /** The first text came from a device that is not on the person's list any more. */
    | { kind: 'formerDevice' }
    /** Of the whole chat, so these stand under its newest message. */
    | { kind: 'notOpened' | 'notOpenedNow' | 'ended' | 'unreachable' | 'clock' }
    /** Their devices could not be confirmed for an hour and more. */
    | { kind: 'askInPerson'; name: string }
    /** Something was written from a device this one does not take. `onCompare` leads on, where it is theirs. */
    | { kind: 'setAside'; name: string; onCompare: (() => void) | null }
    /** What stands above was written before the chat was private. */
    | { kind: 'old' }
    /** From here on nobody but the people in the chat can read it. It stands once, over the first of it. */
    | { kind: 'encrypted' }
    | { kind: 'missed'; from: string; to: string }
    /** In a group: its people send nothing again that went to a device somebody has lost. */
    | { kind: 'away' }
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
    /** The chats are locked here, and a passkey opens them. */
    | { reason: 'locked'; state: OpeningState; onOpen: () => void; isFirst?: boolean }
    /** The person said no to who is to lead the group, and it has gone on elsewhere. */
    | { reason: 'undecided'; onAsk: () => void }
    /**
     * 'leaving': the person has left the group. 'joining': they said yes, and nobody has let this device in
     * yet. 'noRoom': as many devices as it can hold are in it.
     */
    | {
        reason:
          | 'paused'
          | 'unsure'
          | 'notInChat'
          | 'replaced'
          | 'stopped'
          | 'outdated'
          | 'leaving'
          | 'joining'
          /** In the group, with a device that cannot go on right now. It ends by itself. */
          | 'waiting'
          | 'noRoom'
          /** Out of the group. What was written up to then stays. */
          | 'left'
          | 'removed'
          | 'outside';
      }
    | null;
  /** Somebody new has written, and nobody has answered yet. Null: this device has no chat to say it of. */
  isRequest: boolean | null;
  /** Whether the bar over the chat asks this person to accept or block. An answer accepts as well. */
  asks: boolean;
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

// ---- The list of chats

/** The question before somebody begins again without their earlier private chats. */
export type FreshStart = {
  open: boolean;
  isBusy: boolean;
  /** This device has private chats and keeps what it has read. */
  isHere: boolean;
  /** The last try did not go through. */
  isBroken: boolean;
  onFresh: () => void;
  onClose: () => void;
};

/**
 * What starting over ends, beside what may help without it. 'replaced': another list of devices stands for
 * the account, which can end by itself. 'twoLists': the own list exists twice, and whoever has seen both
 * writes to this person no more. 'wasReplaced': the chats were begun anew, maybe not by this person.
 */
export type StandingCard = (
  { kind: 'replaced' } | { kind: 'twoLists' } | { kind: 'wasReplaced' }
) & {
  /** What the button does is under way. */
  isBusy: boolean;
  /** Asks anew for 'replaced', and leads to the account for the others. */
  onGo: () => void;
  /** Null where it ends nothing, or where the locked part offers it. */
  onStartOver: (() => void) | null;
  onClose: () => void;
};

/** The one card over the chats: a line with its button and its way out, or the news of a new place. */
export type ChatsCard =
  | { kind: 'sync'; onGo: () => void; onClose: () => void }
  | StandingCard
  | KeepCard
  | ({ kind: 'added' } & NewPlace);

/** What the list of chats adds. */
export type ChatsSeal = {
  /** This device is linked and does not have its chats yet. */
  arriving: boolean;
  /** What stands in the place of the private chats while they are locked here. */
  locked?: LockedChats | null;
  /** Some of the messages that came back are missing; said until it is closed. */
  missing?: { onClose: () => void } | null;
  /** Something from here has not been backed up for more than a day. It goes on by itself. */
  isNotBackedUp?: boolean;
  card: ChatsCard | null;
  /** Starting over was pressed, and goes by itself at that time. Not beside `locked`, which says so itself. */
  startsAt?: string | null;
  /** Null before the question was ever asked. */
  sync: FreshStart | null;
};

// ---- Export

export type OwnExport = {
  state: { kind: 'idle' | 'ready' | 'failed' } | { kind: 'making'; share: number };
  onMake: () => void;
  onSave: () => void;
};

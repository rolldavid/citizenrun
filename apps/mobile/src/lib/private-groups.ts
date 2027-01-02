import type { ChatOnScreen } from './protected-chats';

// What the client of private chats says of groups and takes for them, as it was agreed on. The package
// has these types itself from the version on that can hold groups: then this file goes, and its importers
// read them there.

type Uuid = string;

/** What the person of this device has just chosen with a press. Never filled from an answer of the server. */
export type GroupAct =
  | { do: 'invite'; chat: ChatOnScreen; people: readonly Uuid[] }
  /** Also an invitation that is taken back. */
  | { do: 'remove'; chat: ChatOnScreen; people: readonly Uuid[] }
  | { do: 'role'; chat: ChatOnScreen; person: Uuid; role: 'admin' | 'member' }
  /** The one who led is an admin from then on. */
  | { do: 'handOver'; chat: ChatOnScreen; person: Uuid }
  /** First this, then the request to the room. Once the room has taken it, this device signs the name. */
  | { do: 'rename'; chat: ChatOnScreen; name: string }
  /**
   * "Join". `name`: what the group was called on the screen: as it is signed, or else as the invitation says.
   * The yes counts only for a group of that name by the word of `inviter`, whose name stood there.
   * `letInBy`: as the stand had it that was on the screen; null where there was no stand yet.
   */
  | { do: 'join'; room: Uuid; name: string; inviter: Uuid; letInBy: Uuid | null }
  /** "Not now", and with it the keys of a group that somebody put this person into go from this device. */
  | { do: 'decline'; room: Uuid };

export interface ProtectedGroups {
  /**
   * After `POST /groups` was answered, and whenever the owner opens a group whose `stand` is `notBegun`.
   * `chosen`: whom the person has picked with this very press. `people`: whom the room names; whoever is
   * not in `chosen` is asked about. `name`: as the person has typed it and the room has taken it. The same
   * room and name again give the same chat. Fails with `group_exists` where this device has a group of that
   * room already: nothing is begun then, and nobody is invited.
   */
  beginGroup: (ask: {
    room: Uuid;
    name: string;
    chosen: readonly Uuid[];
    people: readonly Uuid[];
  }) => Promise<ChatOnScreen>;

  /** Before the request to the room. It is on this device when this is answered, also without a connection. */
  act: (ask: GroupAct) => Promise<{ act: Uuid }>;
  /**
   * After it. `isTaken` false: the server refused, and the choice counts no more. True: the client looks at
   * the room at once. Without either a choice counts for a day: where the connection broke and nobody knows
   * whether the server took it, the application calls nothing, and `act` once more with the same press.
   */
  acted: (ask: { act: Uuid; isTaken: boolean }) => Promise<null>;

  /**
   * Before `POST /rooms/{id}/leave`. Answered when the others' devices have been told, so that any of them
   * can take this person's devices out. Fails with `offline`, and with `owner_must_transfer` for whoever
   * leads: nothing was said then. While `stand` is `leaving` the application sends the request to the room
   * again, also after a restart.
   */
  leaveGroup: (ask: { chat: ChatOnScreen }) => Promise<null>;

  /**
   * `key` of the question that was on the screen. Fails with `question_changed` when another one is open by
   * now: nothing was answered, and the screen shows the new one. A yes can follow a no.
   */
  answerGroup: (ask: { chat: ChatOnScreen; key: string; isYes: boolean }) => Promise<null>;

  /** The name the room has now. Never shown: it tells this device that a new name was taken. */
  sawGroup: (ask: { room: Uuid; name: string }) => Promise<null>;

  // These two ask the server nothing: a page may ask them as often as it is drawn.

  /** Whoever is in the group, for its page. Null: this device has no such chat. */
  peopleOfGroup: (ask: { chat: ChatOnScreen }) => Promise<GroupPeople | null>;
  /** The group of a room, for its page before the list has it. */
  groupOf: (ask: { room: Uuid; isOwner: boolean }) => Promise<GroupView>;
}

export type GroupView = {
  stand: GroupStand;
  /**
   * Of this person, by the keys. Null before this device is in the group, and while the group waits for the yes:
   * what it says of itself is no word of the inviter. So are the next two.
   */
  role: 'owner' | 'admin' | 'member' | null;
  /** Who leads by the keys. */
  leads: Uuid | null;
  /** Without the invited. Null before this device is in the group: the page has the room's number then. */
  count: number | null;
  /**
   * As it is signed in the group: the one to show, whatever the room is called. While the group waits for the
   * yes it is the word of whoever is in `letInBy`. Null: nobody whose word counts has signed one.
   */
  name: string | null;
};

/** What stands in the place of the message bar, or takes the place of the page. One at a time, in this order. */
export type GroupStand =
  /** The page of the invitation, also for whoever was out and is put in again. Nothing of the group is given out. */
  | {
      is: 'invited';
      /** Whose device has let this one in, by its signature. Null: nobody yet, or nobody can say who did. */
      letInBy: Uuid | null;
    }
  /** This person was taken out, or has left and it is done. */
  | { is: 'out'; how: 'left' | 'removed' }
  /** "You are leaving this group." */
  | { is: 'leaving' }
  /** The room has no encrypted group yet: its owner's device begins one (`beginGroup`). For others: `joining`. */
  | { is: 'notBegun' }
  /** The person said yes, and no device of the group has let this one in yet. It comes by itself. */
  | { is: 'joining' }
  /** As many devices as the group can hold are in it. */
  | { is: 'noRoom' }
  /** In the place of the bar. What was typed waits behind it. */
  | { is: 'asked'; question: GroupQuestion }
  /** After a no, where nothing goes on without a yes: "New messages wait for your answer." · Answer */
  | { is: 'unanswered'; question: GroupQuestion }
  /**
   * The bar is open. `declined`: each no that holds up nothing. Somebody stays outside, or keeps the role they had.
   * The questions do not come back by themselves; on the page of the group the row of a person leads to the one
   * that names them.
   */
  | { is: 'open'; declined: readonly GroupQuestion[] };

/** This device was in the group and cannot go on right now. It ends by itself. Not every version says it. */
export type GroupWaits = { is: 'waiting' };

/**
 * Everything a yes changes, and nothing that is not in here. Built like `RoomQuestion` of the screens, with
 * accounts in place of people. The reader stands in it as their own account.
 */
export type GroupQuestion = {
  /** Another one as soon as anything in here is another. */
  key: string;
  /** Null where the lead stays. `now`: by this device. */
  lead: { now: Uuid | null; next: Uuid | null } | null;
  comeIn: readonly Uuid[];
  /** They become admins. Somebody who comes in as one stands in both. */
  admins: readonly Uuid[];
  noAdmins: readonly Uuid[];
  gone: readonly Uuid[];
  /**
   * People of whose devices fewer are known than the group went by. `devices`: those that were not in it and come in
   * again. Empty: none comes back, and one may be missing. `name` only of the person's own devices, else null.
   */
  back: readonly { account: Uuid; devices: readonly { device: Uuid; name: string | null }[] }[];
};

export type GroupPeople = {
  /** False: this device has not read all of them yet. */
  isWhole: boolean;
  people: readonly {
    account: Uuid;
    /** By the keys. Where the room says another role, this one is shown. */
    role: 'owner' | 'admin' | 'member';
    /** "Wants to leave" */
    isLeaving: boolean;
    /** In the room, and none of their devices is in the group yet. */
    isJoining: boolean;
    /** Null: this person is not told. Only those who lead hear of it. */
    isSuspended: boolean | null;
    /** A question about them was answered with no. */
    isDeclined: boolean;
  }[];
  /** For those who lead, else empty. */
  invited: readonly Uuid[];
};

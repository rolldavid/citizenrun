// The numbers of messages, groups and invitations.

/** Unicode characters in the name of a group. */
export const GROUP_NAME_MAX = 80;
/** People invited with one request. */
export const INVITEES_PER_REQUEST = 50;
/** Open invitations of one group. */
export const GROUP_INVITATIONS_MAX = 256;
/** Groups one person makes in 24 hours. */
export const GROUPS_PER_DAY = { newAccount: 3, established: 20 } as const;
/** New names of one group in 24 hours. */
export const GROUP_RENAMES_PER_DAY = 20;
/** People written to for the first time in 24 hours: by an invitation or a new conversation. */
export const FIRST_CONTACTS_PER_DAY = { newAccount: 5, established: 50 } as const;
/** After a decline or a removal the group cannot reach the person again for this many days. */
export const INVITATION_REST_DAYS = 30;
/** Declined invitations of one person after which none of theirs reaches the other for that time. */
export const INVITATION_DECLINES_MAX = 2;

export const ROOM_MESSAGES_PAGE_DEFAULT = 50;
export const ROOM_MESSAGES_PAGE_MAX = 100;
export const ROOM_CHANGES_PAGE_MAX = 100;
/** The viewer's own messages without a place in the room, on one page. */
export const ROOM_PENDING_MAX = 20;
/** Further behind than this many changes the newest page is read again. */
export const ROOM_CHANGES_BEHIND_MAX = 500;
/** A new account's messages in discussions in 24 hours. */
export const DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT = 50;
/** The first characters of a message that an answer to it repeats. */
export const ROOM_REPLY_PREVIEW_MAX = 140;

/** Links to attachments in one request. */
export const ATTACHMENT_LINKS_MAX = 20;
/** Seconds a link to an attachment works, by what it opens. */
export const ATTACHMENT_LINK_SECONDS = { file: 60, image: 300, video: 900 } as const;

export const CHATS_PAGE_DEFAULT = 30;
export const CHATS_PAGE_MAX = 50;
/** How far down one room is searched for a message the viewer may see, and in one request. */
export const LAST_VISIBLE_SEARCH_ROOM = 200;
export const LAST_VISIBLE_SEARCH_REQUEST = 2_000;
/** Seconds between two readings of the list and the badges, by how busy the server is. */
export const CHATS_REFRESH_SECONDS = { least: 30, most: 300 } as const;

/** A list of members or invitations. */
export const GROUP_LIST_PAGE = 50;

/** How open apps are told that a room has changed. */
export const ROOM_WATCH = {
  /**
   * The time between two notices of a room, and over which its readers spread their questions: about
   * 200 a second for one server, however many apps are open.
   */
  spread: { perWatcherMs: 5, leastMs: 250, mostMs: 60_000 },
  /** With so few open apps a room is told after `leastMs`, however busy the others are. */
  smallRoom: 20,
  /** Between two notices of a group to its members who have another screen open. */
  groupMs: 1_000,
  /** Sockets written to before the process does something else. */
  socketsAtOnce: 500,
  /** Memberships looked up at one time for apps that open a room. */
  checksAtOnce: 2,
  /** Rooms one socket opens in a minute. */
  framesPerMinute: 30,
} as const;

import { assertNever } from '../errors.ts';
import type { ConversationState, DmPolicy, StartMode } from '../schemas/messages.ts';
import {
  DECLINE_WAIT_HOURS,
  NEW_CONVERSATIONS_PER_DAY,
  NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT,
  REQUEST_MESSAGES_BEFORE_ANSWER,
  SPAM_HITS_PER_DAY,
} from './constants.ts';

// The one definition of the message rules (L-message-policy, D-483). Pure: time arrives as `now`.

const HOUR_MS = 3_600_000;

/** What starting a conversation would create, from the recipient's policy and whether they follow the sender; `none` refuses everyone. */
export function startMode(policy: DmPolicy, recipientFollowsSender: boolean): StartMode {
  switch (policy) {
    case 'none':
      return 'not_allowed';
    case 'following':
      return recipientFollowsSender ? 'active' : 'not_allowed';
    case 'everyone':
      return recipientFollowsSender ? 'active' : 'request';
    default:
      return assertNever(policy);
  }
}

/** The facts about a start with no pair row; `policy` and `recipientFollowsSender` are read only for a visible recipient. */
export type StartInput = {
  dmsOpen: boolean;
  recipient: 'self' | 'not_visible' | 'visible';
  policy: DmPolicy;
  recipientFollowsSender: boolean;
  senderIsNew: boolean;
  conversationsStartedLast24h: number;
  hiddenOrBlockedLast24h: number;
};

/** The status a new conversation starts in, or the code that refuses it. */
export type StartResult =
  | { ok: true; status: 'active' | 'request' }
  | {
      ok: false;
      code:
        | 'dms_paused'
        | 'cannot_message_self'
        | 'not_found'
        | 'messages_not_allowed'
        | 'daily_limit_reached';
    };

/** Decides a start with no pair row; the first failing check wins, and the content rules come after it. */
export function decideStart(input: StartInput): StartResult {
  if (!input.dmsOpen) return { ok: false, code: 'dms_paused' };
  if (input.recipient === 'self') return { ok: false, code: 'cannot_message_self' };
  // A block, suspension, deletion or unfinished sign-up is answered as no such user.
  if (input.recipient === 'not_visible') return { ok: false, code: 'not_found' };
  const mode = startMode(input.policy, input.recipientFollowsSender);
  if (mode === 'not_allowed') return { ok: false, code: 'messages_not_allowed' };
  // The counts are of conversations already started: the limit itself is still allowed.
  const limit = input.senderIsNew
    ? NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT
    : NEW_CONVERSATIONS_PER_DAY;
  if (input.conversationsStartedLast24h >= limit) return { ok: false, code: 'daily_limit_reached' };
  // D-488
  if (input.hiddenOrBlockedLast24h >= SPAM_HITS_PER_DAY) {
    return { ok: false, code: 'daily_limit_reached' };
  }
  return { ok: true, status: mode };
}

/** The facts about a send into an existing pair row; `startModeForViewer` is the other member's start mode towards the viewer. */
export type ExistingInput = {
  dmsOpen: boolean;
  visible: boolean;
  status: 'active' | 'request' | 'declined';
  viewerIsRequester: boolean;
  declinedAt: Date | null;
  now: Date;
  requesterMessagesSinceStart: number;
  startModeForViewer: StartMode;
  helpGate: boolean;
  viaStart: boolean;
};

/** What a send into an existing conversation does to it, or the code that refuses it. */
export type ExistingResult =
  | {
      ok: true;
      effect:
        | 'append_active'
        | 'append_request'
        | 'reset_to_request'
        | 'restart_active'
        | 'restart_request';
    }
  | {
      ok: false;
      code:
        | 'dms_paused'
        | 'not_found'
        | 'awaiting_reply'
        | 'request_not_accepted'
        | 'messages_not_allowed';
    };

/** Decides a send into an existing conversation; a declined row with a null `declinedAt` is refused as still waiting. */
export function decideExisting(input: ExistingInput): ExistingResult {
  if (!input.dmsOpen) return { ok: false, code: 'dms_paused' };
  if (!input.visible) return { ok: false, code: 'not_found' };
  const status = input.status;
  switch (status) {
    case 'active':
      // L-help-thread
      if (input.helpGate) return { ok: false, code: 'awaiting_reply' };
      return { ok: true, effect: 'append_active' };
    case 'request':
      // The recipient accepts before replying, whichever endpoint they send through.
      if (!input.viewerIsRequester) return { ok: false, code: 'request_not_accepted' };
      if (input.requesterMessagesSinceStart >= REQUEST_MESSAGES_BEFORE_ANSWER) {
        return { ok: false, code: 'awaiting_reply' };
      }
      if (input.startModeForViewer === 'not_allowed') return { ok: false, code: 'awaiting_reply' };
      return { ok: true, effect: 'append_request' };
    case 'declined': {
      if (input.viewerIsRequester) {
        // A decline is silent: until the wait has passed the requester is answered as for a full request.
        // The wait is counted in milliseconds and its boundary is inclusive, never in calendar days.
        const waited =
          input.declinedAt !== null &&
          input.now.getTime() - input.declinedAt.getTime() >= DECLINE_WAIT_HOURS * HOUR_MS;
        if (!waited) return { ok: false, code: 'awaiting_reply' };
        if (input.startModeForViewer === 'not_allowed') {
          return { ok: false, code: 'messages_not_allowed' };
        }
        // Always reopened as a request, even when the recipient now follows the requester.
        return { ok: true, effect: 'reset_to_request' };
      }
      // The member who declined sees no conversation, except by starting again; no wait applies.
      if (!input.viaStart) return { ok: false, code: 'not_found' };
      const mode = input.startModeForViewer;
      switch (mode) {
        case 'active':
          return { ok: true, effect: 'restart_active' };
        case 'request':
          return { ok: true, effect: 'restart_request' };
        case 'not_allowed':
          return { ok: false, code: 'messages_not_allowed' };
        default:
          return assertNever(mode);
      }
    }
    default:
      return assertNever(status);
  }
}

/** The facts about a message's content; `keywordHit` is computed only when `resulting` is `request`. */
export type ContentInput = {
  resulting: 'active' | 'request';
  hasBody: boolean;
  hasPhoto: boolean;
  hasShared: boolean;
  bodyHasLink: boolean;
  senderIsNew: boolean;
  keywordHit: boolean;
};

/** The stored status of a message, or the code that refuses it. */
export type ContentResult =
  | { ok: true; status: 'sent' | 'hidden' | 'processing' }
  | { ok: false; code: 'request_text_only' | 'links_not_allowed' };

/** Decides a message's stored status (L-message-content); throws when the input breaks the request schema's rules. */
export function decideContent(input: ContentInput): ContentResult {
  // MessageInputSchema refuses both cases first, so reaching here is a server fault, never a silent send.
  if (
    (!input.hasBody && !input.hasPhoto && !input.hasShared) ||
    (input.hasPhoto && input.hasShared)
  ) {
    throw new Error('content input failed the schema');
  }
  const resulting = input.resulting;
  switch (resulting) {
    case 'request':
      if (input.hasPhoto || input.hasShared) return { ok: false, code: 'request_text_only' };
      if (input.bodyHasLink && input.senderIsNew) return { ok: false, code: 'links_not_allowed' };
      if (input.keywordHit) return { ok: true, status: 'hidden' };
      return { ok: true, status: 'sent' };
    case 'active':
      // Links wait only for an accepted request, and active conversations are not keyword-checked.
      if (input.hasPhoto) return { ok: true, status: 'processing' };
      return { ok: true, status: 'sent' };
    default:
      return assertNever(resulting);
  }
}

/** An action a member takes on a conversation or one of its messages. */
export type ConversationAction =
  'accept' | 'decline' | 'read' | 'mute' | 'clear' | 'remove_own' | 'remove_other';

/** What an action does, or the code that refuses it. */
export type ActionResult =
  | { ok: true; effect: 'none' | 'activate' | 'decline' | 'read' | 'mute' | 'clear' | 'remove' }
  | { ok: false; code: 'not_found' | 'forbidden' | 'not_a_request' };

/** Decides an action on a conversation; a declined conversation is not found by the member who declined it. */
export function decideAction(
  action: ConversationAction,
  input: {
    visible: boolean;
    status: 'active' | 'request' | 'declined';
    viewerIsRequester: boolean;
  },
): ActionResult {
  if (!input.visible || (input.status === 'declined' && !input.viewerIsRequester)) {
    return { ok: false, code: 'not_found' };
  }
  const incomingRequest = input.status === 'request' && !input.viewerIsRequester;
  switch (action) {
    case 'accept':
      if (input.status === 'active') return { ok: true, effect: 'none' };
      if (incomingRequest) return { ok: true, effect: 'activate' };
      return { ok: false, code: 'forbidden' };
    case 'decline':
      if (input.status === 'active') return { ok: false, code: 'not_a_request' };
      if (incomingRequest) return { ok: true, effect: 'decline' };
      return { ok: false, code: 'forbidden' };
    case 'read':
      return { ok: true, effect: 'read' };
    case 'mute':
      return { ok: true, effect: 'mute' };
    case 'clear':
      // Deleting an incoming request declines it.
      if (incomingRequest) return { ok: true, effect: 'decline' };
      return { ok: true, effect: 'clear' };
    case 'remove_own':
      // A member may always remove a visible message of their own.
      return { ok: true, effect: 'remove' };
    case 'remove_other':
      return { ok: false, code: 'forbidden' };
    default:
      return assertNever(action);
  }
}

/** The facts behind the viewer's view of a conversation; `visible` is whether visibleConversation holds (L-visible-to). */
export type ViewStateInput = {
  isMember: boolean;
  visible: boolean;
  status: 'active' | 'request' | 'declined';
  viewerIsRequester: boolean;
  // L-help-thread
  helpGate: boolean;
};

/** How a conversation appears to the viewer: its state, list, unread count, read marker and whether the viewer may send. */
export type ConversationViewState =
  | { visible: false }
  | {
      visible: true;
      state: ConversationState;
      box: 'inbox' | 'requests';
      countedIn: 'messages' | 'requests' | null;
      showsOtherLastRead: boolean;
      send: 'yes' | 'while_messages_left' | 'no';
    };

/** The viewer's view of a conversation; a declined conversation looks pending to its requester and is gone for the decliner. */
export function viewState(input: ViewStateInput): ConversationViewState {
  if (!input.isMember || !input.visible) return { visible: false };
  const status = input.status;
  switch (status) {
    case 'active':
      return {
        visible: true,
        state: 'active',
        box: 'inbox',
        countedIn: 'messages',
        showsOtherLastRead: true,
        send: input.helpGate ? 'no' : 'yes',
      };
    case 'request':
    case 'declined':
      if (input.viewerIsRequester) {
        // A decline is silent: the requester sees the same pending request.
        return {
          visible: true,
          state: 'request_outgoing',
          box: 'inbox',
          countedIn: null,
          showsOtherLastRead: false,
          send: 'while_messages_left',
        };
      }
      if (status === 'declined') return { visible: false };
      return {
        visible: true,
        state: 'request_incoming',
        box: 'requests',
        countedIn: 'requests',
        showsOtherLastRead: false,
        send: 'no',
      };
    default:
      return assertNever(status);
  }
}

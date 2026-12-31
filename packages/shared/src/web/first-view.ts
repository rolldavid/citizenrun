// The controls of a first view the server writes (E-WEB-05) answer before the app is there: a small
// script in the page notes what is pressed, and the app does it on the same control of its own. What
// is typed stays in its field until the app has it. Nothing of it is kept, sent or logged.
import { fnv1a32 } from '../num/fnv1a32.ts';

/** The attributes of a first view that both sides read. */
export const FIRST_VIEW = {
  /** On a control: the test id of the app's own. */
  control: 'data-os-control',
  /** On a control of which only the last press of its group counts. */
  group: 'data-os-group',
  /** Set by a press: its place in the order of all of them. */
  pressed: 'data-os-pressed',
  /** Set by Enter in a field, in the same order; typing on takes it away. */
  entered: 'data-os-entered',
  /** On a field that has the focus as the page opens: the window it has it in, as a media query. */
  focus: 'data-os-focus',
  /** On a view with a person's own list, in a browser that logged out of the session it was written for. */
  signedOut: 'data-os-signed-out',
  /** On a view that went but for its announcement bar, which the app has not drawn yet. */
  barLeft: 'data-os-bar-left',
} as const;

/** Where the browser's store says that it logged out and the server has not heard of it yet. */
export const SIGNED_OUT_KEY = 's1:session.ending';

/**
 * A mark by which the app sees whether the list in its page is that of the person who is here. Too short to
 * find the account by, and of no use to any request.
 */
export function listOwnerMark(userId: string): string {
  return fnv1a32(`explore-list:${userId}`).toString(36);
}

/** The controls of Explore's first view: the test id each has in the app. */
export const EXPLORE_CONTROLS = {
  search: 'explore.search-field',
  sort: 'explore.sort-open',
  filters: 'explore.filter-open',
  topics: 'explore.topics-open',
  grid: 'explore.mode-grid',
  map: 'explore.mode-map',
  near: 'explore.zip-near',
  zip: 'explore.zip-field',
  zipGo: 'explore.zip-field-submit',
} as const;

/** The two controls of a topic on it, each with `-<issue id>` behind; every topic at once is `all`. */
export const EXPLORE_TOPIC_CONTROLS = {
  filter: 'explore.issue-chip',
  heart: 'explore.issue-heart',
  all: 'all',
} as const;

/** The controls of the first view of Campaigns. Its links are links and need no name here. */
export const CAMPAIGNS_CONTROLS = {
  search: 'campaigns.search',
  all: 'campaigns.filter-all',
  offices: 'campaigns.filter-offices',
  people: 'campaigns.filter-people',
  order: 'campaigns.order',
} as const;

/** The controls of the first view of Chats: New chat stands over the list, and in the pane beside it too. */
export const CHATS_CONTROLS = {
  all: 'messages.filter-all',
  dm: 'messages.filter-dm',
  group: 'messages.filter-group',
  discussion: 'messages.filter-discussion',
  start: 'messages.new',
  startBeside: 'messages.pane-new',
} as const;

/** The announcement bar over a first view: the box both sides find it by, and its two controls in the app. */
export const APP_BAR_VIEW = {
  box: 'data-os-bar',
  getApp: 'appbar.get-app',
  close: 'appbar.close',
} as const;

/** Where a browser keeps the instant the announcement bar was closed at, and for how long it counts. */
export const APP_BAR_CLOSED = { key: 's1:appBar.closedAt', days: 14 } as const;

/** The controls of the landing's first view. Its links are links and need no name here. */
export const LANDING_CONTROLS = {
  zip: 'landing.zip',
  zipGo: 'landing.zip-submit',
} as const;

/** Where a tab of the browser keeps the press that waits for an account. The first view of sign-in reads its kind. */
export const KEPT_PRESS_KEY = 's1:action.pending';

/** The controls of the first view of sign-in. Its links are links and need no name here. */
export const SIGN_IN_CONTROLS = {
  passkey: 'auth.passkey-button',
  google: 'auth.google-button',
  email: 'auth.email-open',
} as const;

/** The controls of the first view of a person's page; a closed part is `part` with `-<id>` behind. */
export const PERSON_CONTROLS = {
  share: 'person.share',
  follow: 'person.follow',
  discuss: 'discuss',
  claim: 'person.claim',
  part: 'person.part',
} as const;

/** The controls of the first view of an office's page; a closed part is `part` with `-<id>` behind. */
export const OFFICE_CONTROLS = {
  bookmark: 'office.bookmark-button',
  share: 'office.share',
  heldBy: 'office.held-by',
  run: 'office.run-button',
  follow: 'office.follow-button',
  discuss: 'discuss',
  allHolders: 'office.holders-show-all',
  allRunning: 'office.running-show-all',
  allOfBallot: 'office.last-ballot-show-all',
  part: 'office.detail',
} as const;

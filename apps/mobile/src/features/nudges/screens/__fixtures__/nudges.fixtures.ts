import type { GetAppBarViewModel } from '../../view-models/get-app-bar.types';
import type { GetAppCardViewModel, NudgeViewModel } from '../../view-models/nudge.types';
import type { PublicPageChrome, QrPopoverState } from '../../view-models/public-page.types';
import type { NudgesSpecimen } from '../nudges-specimen-screen';

import { QR_FIXTURE_ROWS } from './qr-fixture-rows';

const noop = (): void => undefined;

function matrixFromRows(rows: readonly string[]): boolean[][] {
  return rows.map((row) => Array.from(row, (cell) => cell === '1'));
}

const qrClosed: QrPopoverState = {
  open: false,
  matrix: null,
  appStoreUrl: 'https://store.example.test/apple-app',
  playStoreUrl: 'https://store.example.test/google-app',
  onOpenStore: noop,
  onClose: noop,
};

/** Open on the code of https://go.example.test/office/wren-county-clerk. */
const qrOpen: QrPopoverState = {
  ...qrClosed,
  open: true,
  matrix: matrixFromRows(QR_FIXTURE_ROWS),
};

const BUTTON = 'Get the app';

function nudge(
  id: NonNullable<NudgeViewModel>['id'],
  text: string,
  qr: QrPopoverState = qrClosed,
): NonNullable<NudgeViewModel> {
  return { id, text, buttonLabel: BUTTON, onPress: noop, onDismiss: noop, qr };
}

function bar(overrides: Partial<GetAppBarViewModel> = {}): GetAppBarViewModel {
  return {
    showing: true,
    text: 'Deadline alerts, the camera and one-tap calendar are in the app.',
    shortText: 'Get deadline alerts',
    buttonLabel: BUTTON,
    onGetApp: noop,
    onClose: noop,
    qr: qrClosed,
    reserveSlot: false,
    ...overrides,
  };
}

const card: GetAppCardViewModel = {
  show: true,
  text: 'Scan to get the app on your phone.',
  buttonLabel: BUTTON,
  onPress: noop,
  onShown: noop,
  qr: qrClosed,
};

const footer: PublicPageChrome = {
  signUpHref: '/sign-in?next=%2Foffice%2Fwren-county-clerk',
  onOpenInApp: noop,
  qr: qrClosed,
  onReady: noop,
};

const NOTHING: NudgesSpecimen = { bar: null, nudge: null, card: null, footer: null };

const afterRun = nudge('after_run', 'Get deadline alerts on your phone.');

export const nudgeAfterRun: NudgesSpecimen = { ...NOTHING, nudge: afterRun };

export const nudgeAfterFollowOffice: NudgesSpecimen = {
  ...NOTHING,
  nudge: nudge('after_follow_office', 'Hear the moment someone files.'),
};

export const nudgeMessagesInbox: NudgesSpecimen = {
  ...NOTHING,
  nudge: nudge('messages_inbox', 'Get replies the moment they arrive.'),
};

export const nudgeAfterPost: NudgesSpecimen = {
  ...NOTHING,
  nudge: nudge('after_post', 'Shoot and post straight from your phone.'),
};

export const nudgeActivityEmpty: NudgesSpecimen = {
  ...NOTHING,
  nudge: nudge('activity_empty', 'Turn on alerts in the app.'),
};

/** The public footer alone: "Open in app" before "Sign up". */
export const nudgePublicPage: NudgesSpecimen = { ...NOTHING, footer };

/** The get-the-app card alone, at the width of Home's right column. */
export const nudgeRightRail: NudgesSpecimen = { ...NOTHING, card };

/** The bar showing and an empty slot: while the bar shows, it holds the inline nudge. */
export const nudgeHeldByBar: NudgesSpecimen = { ...NOTHING, bar: bar() };

/** After a dismissal: the slot keeps no height. */
export const nudgeDismissed: NudgesSpecimen = NOTHING;

/** A desktop browser after a press: the popover stands by the nudge's button. */
export const nudgeQrOpen: NudgesSpecimen = {
  ...NOTHING,
  nudge: nudge('after_run', afterRun.text, qrOpen),
};

/** A phone browser: the button follows a link, and no popover opens. */
export const nudgePhoneBrowser: NudgesSpecimen = { ...NOTHING, nudge: afterRun };

export const getAppBarShowing: NudgesSpecimen = { ...NOTHING, bar: bar() };

export const getAppBarQrOpen: NudgesSpecimen = { ...NOTHING, bar: bar({ qr: qrOpen }) };

/** Judged at 360 wide, where the line ends in an ellipsis before the button. */
export const getAppBarNarrow: NudgesSpecimen = { ...NOTHING, bar: bar() };

/** A closed bar on a page taken over from the server: the empty band of the bar's height. */
export const getAppBarReservedSlot: NudgesSpecimen = {
  ...NOTHING,
  bar: bar({ showing: false, reserveSlot: true }),
};

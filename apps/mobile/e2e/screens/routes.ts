import { readFileSync } from 'node:fs';

import { expect } from '@playwright/test';
import type { BrowserContext, Locator, Page } from '@playwright/test';

import { closeAppBar } from '../web/helpers/app-bar.ts';
import { afterMapIdle } from '../web/helpers/map.ts';
import { nudge, pressRun, unfollowOffice, withdrawRun } from '../web/helpers/nudges.ts';
import { readSeedFacts } from '../web/helpers/seed-facts.ts';
import { seedUser, signedInState } from '../web/helpers/session.ts';

/** A viewport of the capture, as its projects name it. */
export type ScreenViewport = '360x740' | '430x932' | '820x1180' | '1440x900';

export type ScreenEntry = {
  id: string;
  path: string;
  auth: 'none' | 'user';
  /** The viewports the entry is captured at; every viewport when it names none. */
  viewports?: readonly ScreenViewport[];
  prepare?: (page: Page) => Promise<void>;
};

/** The gallery has drawn its controls. */
async function waitForGallery(page: Page): Promise<void> {
  await expect(page.getByTestId('gallery.theme-system')).toBeVisible();
}

/** The gallery has drawn the one section its address names, and no note that there is none of that name. */
async function waitForGallerySection(page: Page): Promise<void> {
  await waitForGallery(page);
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
  await expect(page.getByText(/^No component named/)).toHaveCount(0);
}

/** A frame that is where it rests: one that never moves, or one that has finished moving. */
const AT_REST = /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/;

/**
 * Opens one sheet or dialog of the gallery with the gallery's own button, and waits until it has
 * faded in and, for a sheet on a phone, risen to where it rests.
 */
function openGalleryOverlay(overlay: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(`gallery.open-${overlay}`).click();
    await layerAtRest(page.getByTestId(`gallery.${overlay}`));
  };
}

/** A layer over the gallery has faded in and, for a sheet on a phone, risen to where it rests. */
async function layerAtRest(layer: Locator): Promise<void> {
  await layer.waitFor();
  await expect(layer).toHaveCSS('opacity', '1');
  await expect(layer).toHaveCSS('transform', AT_REST);
}

/**
 * Opens one C-Popover specimen of the gallery with its own control, and waits until it has faded
 * in, then moves the pointer to the page's top corner, so no row is drawn under it.
 */
function openGalleryPopover(state: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(`gallery.popover-open-${state}`).click();
    await layerAtRest(page.getByTestId(`gallery.popover-${state}`));
    await page.mouse.move(0, 0);
  };
}

/**
 * Opens one C-Select of the gallery with its own control: its list in a popover on a wide window,
 * in a sheet on a phone. Waits until the list has faded in or risen to where it rests, then moves
 * the pointer to the page's top corner, so no row is drawn under it.
 */
function openGallerySelect(control: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(control).click();
    await layerAtRest(
      page.getByTestId(`${control}-popover`).or(page.getByTestId(`${control}-sheet`)),
    );
    await page.mouse.move(0, 0);
  };
}

/** Shows one toast of the gallery with the gallery's own button, and waits for it. */
function showGalleryToast(state: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(`gallery.show-toast-${state}`).click();
    await page.getByTestId('toast').waitFor();
  };
}

/** Gives the gallery's tooltip specimen the keyboard focus, and waits until its bubble is placed. */
async function focusGalleryTooltip(page: Page): Promise<void> {
  await page.getByTestId('gallery.tooltip-target').focus();
  const bubble = page.getByText('Settings', { exact: true }).locator('..');
  await expect(bubble).toHaveCSS('opacity', '1');
}

/** Opens the line of who held the office before, and waits for the list its code draws. */
async function openPastHolders(page: Page): Promise<void> {
  await page.getByTestId('office.past-holders').click();
  await page.getByTestId('office.past-holder-1').waitFor();
  await page.mouse.move(0, 0);
}

/** The card spike has drawn its card. */
async function waitForCardSpike(page: Page): Promise<void> {
  await page.getByTestId('dev.card-spike-card').waitFor({ state: 'visible', timeout: 30000 });
}

/**
 * Taps one chip or star of the issues step that is past its limit, and waits for the footer to say
 * so, then moves the pointer to the page's top corner, so no chip is drawn under it.
 */
function tapPastLimit(testID: string, line: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(testID).click();
    await expect(page.getByText(line, { exact: true })).toBeVisible();
    await page.mouse.move(0, 0);
  };
}

/**
 * Types into one field, waits until the field holds what was typed and leaves the field. What is
 * typed is a screen's own state: a fixture holds what the app answered, not the text it answered.
 */
async function typeInto(page: Page, testID: string, value: string): Promise<void> {
  const field = page.getByTestId(testID);
  await field.fill(value);
  await expect(field).toHaveValue(value);
  await field.blur();
}

/**
 * Types a handle into the handle step's field and leaves the field, so the capture shows the handle
 * its status line is about. A fixture holds what the check found, not what was typed.
 */
function typeHandle(value: string): (page: Page) => Promise<void> {
  return (page) => typeInto(page, 'onboarding.handle-field', value);
}

/**
 * Types the start of an address into a location screen's field and waits for the button that finds
 * the districts of a typed address. The button is drawn only while the field holds three characters
 * or more, and what is typed is the screen's own state, which no fixture holds.
 */
function typeAddress(field: string, find: string): (page: Page) => Promise<void> {
  return async (page) => {
    await typeInto(page, field, '100 Fixture Street');
    await expect(page.getByTestId(find)).toBeVisible();
  };
}

/** The longest handle the field takes, which is the one its line about length stands under. */
const LONGEST_HANDLE = 'test_fixture_handles';

/**
 * The time the fixtures are written at: a sign-in code fixture was sent then, 30 seconds before it
 * may be sent again.
 */
const FIXTURE_TIME = '2027-01-15T12:00:00.000Z';

/**
 * Sets the page's clock to the fixtures' own time and waits for the wait to be counted from it, so
 * the capture of a code fixture shows the 30 seconds of a new code, not the distance to today.
 */
async function atFixtureTime(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(FIXTURE_TIME));
  await expect(page.getByTestId('auth.code-resend-live')).toHaveText(/(^|\D)30(\D|$)/);
}

/** The six digits a code fixture is about. */
const FIXTURE_CODE = '123456';

/**
 * The code stage while its code is checked, with the six digits that are being checked. The field
 * takes no typing while it waits, so the digits are put into it as they stood when the check
 * began: the boxes show them and the button under them is the busy Continue.
 */
async function codeBeingChecked(page: Page): Promise<void> {
  await atFixtureTime(page);
  const field = page.getByTestId('auth.code-field');
  await field.evaluate((input, digits) => {
    const holder = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    holder?.set?.call(input, digits);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, FIXTURE_CODE);
  await expect(field).toHaveValue(FIXTURE_CODE);
  const verify = page.getByTestId('auth.code-verify');
  await expect(verify).toHaveText('Continue');
  await expect(verify).toHaveAttribute('aria-busy', 'true');
}

/** The re-authentication sheet has faded in and, on a phone, risen to where it rests. */
async function reauthSheetAtRest(page: Page): Promise<void> {
  await layerAtRest(page.getByTestId('auth.reauth-sheet'));
}

/** The sheet at rest with its code stage counted from the fixtures' own time. */
async function reauthCodeAtRest(page: Page): Promise<void> {
  await atFixtureTime(page);
  await reauthSheetAtRest(page);
}

/** Opens one sheet of the office page with its own button, and waits until it is where it rests. */
function openOfficeSheet(control: string, sheet: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(control).click();
    await layerAtRest(page.getByTestId(sheet));
  };
}

const openOfficeSources = openOfficeSheet('office.sources-open-1', 'office.sources-sheet');
const openOfficeSteps = openOfficeSheet('office.steps-open', 'office.steps-sheet');
const openOfficeReport = openOfficeSheet('office.report-open', 'office.report-sheet');

/** Presses one of the office page's meters and waits for its inputs panel. */
function openOfficeInputs(meter: string, panel: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(meter).click();
    await expect(page.getByTestId(panel)).toBeVisible();
  };
}

/** Opens an office's pay by year and waits for its table, which is loaded then. */
async function openPayYears(page: Page): Promise<void> {
  await page.getByTestId('office.pay-years').click();
  await page.getByTestId('office.pay-years-table').waitFor();
}

/**
 * Opens the field-report sheet and scrolls its own list to the end, where the state a fixture is
 * named for shows: Send busy, the error notice or the link's error under its field.
 */
async function openOfficeReportForm(page: Page): Promise<void> {
  await openOfficeReport(page);
  const send = page.getByTestId('office.report-send');
  await send.scrollIntoViewIfNeeded();
  await expect(send).toBeInViewport();
}

/** The add-email sheet has faded in and, on a phone, risen to where it rests. */
async function addEmailSheetAtRest(page: Page): Promise<void> {
  await layerAtRest(page.getByTestId('auth.add-email-sheet'));
}

/**
 * The add-email sheet at rest with the address its line is about: one that is an address, so the
 * button under it reads Continue.
 */
async function addEmailInUseTyped(page: Page): Promise<void> {
  await addEmailSheetAtRest(page);
  await typeInto(page, 'auth.email-field', 'fixture@example.test');
  await expect(page.getByText('That email belongs to another account.')).toBeVisible();
  const next = page.getByTestId('auth.email-continue');
  await expect(next).toHaveText('Continue');
  await expect(next).toBeEnabled();
}

/** Presses a settings screen's opener and waits for the dialog it opens to fade in. */
function openSettingsDialog(opener: string, dialog: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByTestId(opener).click();
    await layerAtRest(page.getByTestId(dialog));
  };
}

/** The profile's Save, which reads Save and can be pressed once something differs. */
async function profileSaveEnabled(page: Page): Promise<void> {
  const save = page.getByTestId('settings.profile-save');
  await expect(save).toHaveText('Save');
  await expect(save).toBeEnabled();
}

/** The profile with a name that is not the profile's own, so its Save is on. */
async function profileNameChanged(page: Page): Promise<void> {
  await typeInto(page, 'settings.profile-name', 'Fixture Q. Person');
  await profileSaveEnabled(page);
}

/**
 * A name the field takes whole and the service counts as longer than 50: its one "\u0133" is two
 * letters once the name is normalized.
 */
const OVER_LONG_NAME = 'Fixture Person van der Langenaam-Voorbeeld D\u0133kstra';

/**
 * The profile with the text its two refused fields are about: the over-long name and a link that
 * is not https. Both differ from the profile, so Save is on for the next try.
 */
async function profileRefusedText(page: Page): Promise<void> {
  await typeInto(page, 'settings.profile-name', OVER_LONG_NAME);
  await typeInto(page, 'settings.profile-link', 'http://example.test/fixture');
  await expect(page.getByText('Use 50 characters or fewer.')).toBeVisible();
  await expect(page.getByText('Use a full https:// address.')).toBeVisible();
  await profileSaveEnabled(page);
}

/**
 * The add-email sheet at rest with its code stage counted from the fixtures' own time: the minute
 * its fixture leaves before another code may be sent, not the distance to today.
 */
async function addEmailCodeAtRest(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(FIXTURE_TIME));
  await expect(page.getByTestId('auth.code-resend-live')).toHaveText(/(^|\D)60(\D|$)/);
  await addEmailSheetAtRest(page);
}

/** The agreements sheet has faded in and, on a phone, risen to where it rests. */
async function agreementsSheetAtRest(page: Page): Promise<void> {
  await layerAtRest(page.getByTestId('system.agreements'));
}

/** The dialog that confirms an account's deletion has faded in. */
async function deleteDialogAtRest(page: Page): Promise<void> {
  await layerAtRest(page.getByTestId('settings.delete-dialog'));
}

/**
 * The export screen counts its wait from the fixtures' own time, not from today: the clock is set
 * and the page is told it has come back into view, which is when the screen reads the time again.
 */
async function exportWaitAtFixtureTime(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(FIXTURE_TIME));
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByTestId('settings.export-request')).toContainText('You can request again');
}

/** The live map's container once the map has drawn its style. */
const EXPLORE_MAP_READY = '[data-testid="explore.map"][data-map-state="ready"]';

/** Explore's live map has drawn; the first tiles of a cold stack can take a while. */
async function exploreMapReady(page: Page): Promise<void> {
  await page.locator(EXPLORE_MAP_READY).waitFor({ timeout: 20000 });
}

/** The live page of the seeded office, not followed and not run for, with the bar closed. */
async function openSeededOffice(page: Page): Promise<void> {
  const { officeWithDeadline } = readSeedFacts();
  await unfollowOffice(page, officeWithDeadline);
  await withdrawRun(page, officeWithDeadline);
  await page.goto(`/office/${officeWithDeadline}`);
  await expect(page.getByTestId('office.run-button')).toBeEnabled();
  await expect(page.getByTestId('appbar.close')).toBeVisible();
  await closeAppBar(page);
}

/** The office page once its Follow has gone through, with the nudge that follows it. */
async function nudgeAfterFollowOffice(page: Page): Promise<void> {
  await openSeededOffice(page);
  await page.getByTestId('office.follow-button').click();
  await expect(nudge(page, 'after_follow_office')).toBeVisible();
}

/** The run plan just opened by Run, with the nudge that follows it. */
async function nudgeAfterRun(page: Page): Promise<void> {
  await openSeededOffice(page);
  await pressRun(page);
  await expect(nudge(page, 'after_run')).toBeVisible();
}

/** The inbox with its nudge over the first conversation. */
async function nudgeMessagesInbox(page: Page): Promise<void> {
  await closeAppBar(page);
  await expect(nudge(page, 'messages_inbox')).toBeVisible();
}

/** Activity as the seeded account with no notification sees it, with the nudge under the empty state. */
async function nudgeActivityEmpty(page: Page): Promise<void> {
  const context = page.context();
  const browser = context.browser();
  if (browser === null) {
    throw new Error('The page has no browser to sign in with');
  }
  const file = await signedInState(
    browser,
    new URL(page.url()).origin,
    seedUser(readSeedFacts().userEmptyActivity),
  );
  const state = JSON.parse(readFileSync(file, 'utf8')) as {
    cookies: Parameters<BrowserContext['addCookies']>[0];
  };
  await context.clearCookies();
  await context.addCookies(state.cookies);
  await page.reload();
  await expect(page.getByTestId('activity.empty-explore')).toBeVisible();
  await closeAppBar(page);
  await expect(nudge(page, 'activity_empty')).toBeVisible();
}

/** From this width on Home has its right column. */
const RIGHT_COLUMN_FROM_PX = 1148;

/**
 * Home with the bar closed and no further page of its feed: the feed goes on as it is scrolled, so
 * a capture of its parts would never reach an end. The requests for more are left unanswered.
 */
async function openHome(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/v1/feed' && url.searchParams.has('cursor'),
    () => undefined,
  );
  await closeAppBar(page);
}

/** Home with the bar closed: on a wide window the get-app card ends the right column. */
async function homeGetAppCard(page: Page): Promise<void> {
  await openHome(page);
  if ((page.viewportSize()?.width ?? 0) >= RIGHT_COLUMN_FROM_PX) {
    await expect(
      page.getByTestId('feed.right-column').getByTestId('nudge.right_rail'),
    ).toBeVisible();
  }
}

/** Home with the keyboard focus on its first item. */
async function homeKeyboardFocus(page: Page): Promise<void> {
  await openHome(page);
  await page.keyboard.press('j');
  await expect(page.locator('[data-testid="feed.list-cell"]:focus')).toBeVisible();
}

/** The list of Home's live keys, opened from a focused item. */
async function homeShortcutsDialog(page: Page): Promise<void> {
  await homeKeyboardFocus(page);
  await page.keyboard.press('?');
  await layerAtRest(page.getByTestId('shortcuts.dialog'));
}

/** Explore's live map at the county level, with the county under its centre pressed and its sheet open. */
async function exploreMapCountySelected(page: Page): Promise<void> {
  await exploreMapReady(page);
  // The press waits for the county layer: before its first idle the map holds the level before.
  await afterMapIdle(page, () => page.getByTestId('explore.level-county').click());
  const box = await page.getByTestId('explore.map').boundingBox();
  if (box === null) {
    throw new Error('The map has no box to press');
  }
  // The centre first; at 360 the "You" tag can stand on it and take the press, so then a point
  // a little below and above it, still inside the home county.
  const sheet = page.getByTestId('explore.map-sheet');
  for (const offset of [0, 0.12, -0.12]) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * (0.5 + offset));
    try {
      await sheet.waitFor({ timeout: 5000 });
      return;
    } catch {
      // Nothing selected there: try the next point.
    }
  }
  await sheet.waitFor();
}

/** How many times the seeded feed is scrolled to find a new-filing card, and how far each time. */
const NEW_FILING_TRIES = 40;
const NEW_FILING_WHEEL_PX = 900;
const NEW_FILING_WAIT_MS = 400;

/**
 * Scrolls the seeded Home feed until a new-filing card is drawn, and brings the first one into
 * view. The card's box is a link named by the filing's alt text ("<name> filed for <office>, ..."),
 * a phrase no other card of the feed holds. The feed draws only what is near the screen, so it is
 * scrolled a little at a time.
 */
async function scrollToNewFilingCard(page: Page): Promise<void> {
  const card = page.getByRole('link', { name: / filed for / });
  // The wheel scrolls what is under the pointer: the feed, in the middle of the window.
  const size = page.viewportSize();
  if (size !== null) {
    await page.mouse.move(size.width / 2, size.height / 2);
  }
  for (let i = 0; i < NEW_FILING_TRIES; i += 1) {
    if ((await card.count()) > 0) {
      await card.first().scrollIntoViewIfNeeded();
      return;
    }
    await page.mouse.wheel(0, NEW_FILING_WHEEL_PX);
    await page.waitForTimeout(NEW_FILING_WAIT_MS);
  }
  throw new Error('no new-filing card in the seeded feed');
}

/** The post page's address: the seeded post, which a stack without it has no page for. */
function seededPostPath(): string {
  const { postOfSeed02 } = readSeedFacts();
  if (postOfSeed02 === undefined) {
    throw new Error('The seed facts name no post');
  }
  return `/p/${postOfSeed02}`;
}

/**
 * A public page as its server wrote it: the app's script is withheld, so the summary it would take
 * over stays on screen. The entry's own path stands in for the page's real one, which is read from
 * the seed facts only when the capture runs. A person nobody has claimed yet has no page of theirs:
 * the capture then shows the not-found page.
 */
function heroEntry(
  id: string,
  kind: 'office' | 'candidate' | 'user' | 'post',
  realPath: () => string,
): ScreenEntry {
  const stand = `/__hero/${kind}`;
  return {
    id,
    path: stand,
    auth: 'none',
    prepare: async (page) => {
      await page.route('**/_expo/static/js/**', (route) => route.abort());
      await page.route(`**${stand}`, async (route) => {
        const url = new URL(realPath(), route.request().url()).toString();
        const response = await route.fetch({ url });
        await route.fulfill({ response });
      });
      if (page.url().endsWith(stand)) {
        await page.reload({ waitUntil: 'networkidle' });
      }
    },
  };
}

export const SCREENS: ScreenEntry[] = [
  // The whole gallery, at either text size, is taller than one capture takes at every viewport, so
  // it has no entry of its own: the design review captures it one section at a time, in the
  // gallery's order, and the section entries are its record.
  {
    id: 'dev-gallery-section-shells',
    path: '/dev/gallery?only=shells',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tab-bar',
    path: '/dev/gallery?only=tab-bar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-rail',
    path: '/dev/gallery?only=rail',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-app-bar',
    path: '/dev/gallery?only=app-bar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-right-column',
    path: '/dev/gallery?only=right-column',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-text',
    path: '/dev/gallery?only=text',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pressable',
    path: '/dev/gallery?only=pressable',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-icon',
    path: '/dev/gallery?only=icon',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-link',
    path: '/dev/gallery?only=link',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-rule',
    path: '/dev/gallery?only=rule',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-feed-rule',
    path: '/dev/gallery?only=feed-rule',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-button',
    path: '/dev/gallery?only=button',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-icon-button',
    path: '/dev/gallery?only=icon-button',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-avatar',
    path: '/dev/gallery?only=avatar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-count-badge',
    path: '/dev/gallery?only=count-badge',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-wordmark',
    path: '/dev/gallery?only=wordmark',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-empty-chair',
    path: '/dev/gallery?only=empty-chair',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-notice',
    path: '/dev/gallery?only=notice',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-skeleton',
    path: '/dev/gallery?only=skeleton',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-empty-state',
    path: '/dev/gallery?only=empty-state',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-screen',
    path: '/dev/gallery?only=screen',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-list',
    path: '/dev/gallery?only=list',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pull-to-refresh',
    path: '/dev/gallery?only=pull-to-refresh',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-system-screen',
    path: '/dev/gallery?only=system-screen',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-elevation',
    path: '/dev/gallery?only=elevation',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-gradient-surface',
    path: '/dev/gallery?only=gradient-surface',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sheet',
    path: '/dev/gallery?only=sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-dialog',
    path: '/dev/gallery?only=dialog',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-popover',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-menu',
    path: '/dev/gallery?only=menu',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tooltip',
    path: '/dev/gallery?only=tooltip',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-toast',
    path: '/dev/gallery?only=toast',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-form-field',
    path: '/dev/gallery?only=form-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-text-field',
    path: '/dev/gallery?only=text-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-search-field',
    path: '/dev/gallery?only=search-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-address-field',
    path: '/dev/gallery?only=address-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-handle-field',
    path: '/dev/gallery?only=handle-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-code-field',
    path: '/dev/gallery?only=code-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-select',
    path: '/dev/gallery?only=select',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-checkbox',
    path: '/dev/gallery?only=checkbox',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-radio',
    path: '/dev/gallery?only=radio',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-radio-group',
    path: '/dev/gallery?only=radio-group',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-switch',
    path: '/dev/gallery?only=switch',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-segmented-control',
    path: '/dev/gallery?only=segmented-control',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tabs',
    path: '/dev/gallery?only=tabs',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chip',
    path: '/dev/gallery?only=chip',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress',
    path: '/dev/gallery?only=progress',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sticky-footer',
    path: '/dev/gallery?only=sticky-footer',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-section-header',
    path: '/dev/gallery?only=section-header',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-list-row',
    path: '/dev/gallery?only=list-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-person-row',
    path: '/dev/gallery?only=person-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-quiet-row',
    path: '/dev/gallery?only=quiet-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-row',
    path: '/dev/gallery?only=office-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-fact-row',
    path: '/dev/gallery?only=fact-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-table',
    path: '/dev/gallery?only=table',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tag',
    path: '/dev/gallery?only=tag',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-flag',
    path: '/dev/gallery?only=flag',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-confidence-badge',
    path: '/dev/gallery?only=confidence-badge',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-source-link',
    path: '/dev/gallery?only=source-link',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sources-sheet',
    path: '/dev/gallery?only=sources-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-field-proof-sheet',
    path: '/dev/gallery?only=field-proof-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-prose',
    path: '/dev/gallery?only=prose',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-photo-credit',
    path: '/dev/gallery?only=photo-credit',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-stat-row',
    path: '/dev/gallery?only=stat-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filing-timeline',
    path: '/dev/gallery?only=filing-timeline',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-big-number',
    path: '/dev/gallery?only=big-number',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deal-line',
    path: '/dev/gallery?only=deal-line',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-meter',
    path: '/dev/gallery?only=meter',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-meter-inputs',
    path: '/dev/gallery?only=meter-inputs',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-win-path',
    path: '/dev/gallery?only=win-path',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-position-summary',
    path: '/dev/gallery?only=position-summary',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-ring',
    path: '/dev/gallery?only=deadline-ring',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-block',
    path: '/dev/gallery?only=deadline-block',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-line',
    path: '/dev/gallery?only=deadline-line',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-lean-bar',
    path: '/dev/gallery?only=lean-bar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-tile',
    path: '/dev/gallery?only=issue-tile',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-chip',
    path: '/dev/gallery?only=issue-chip',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-grid',
    path: '/dev/gallery?only=issue-grid',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chip-row',
    path: '/dev/gallery?only=chip-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-tile',
    path: '/dev/gallery?only=office-tile',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-profile-header',
    path: '/dev/gallery?only=profile-header',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-card-shell',
    path: '/dev/gallery?only=card-shell',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-action-row',
    path: '/dev/gallery?only=action-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-follow-button',
    path: '/dev/gallery?only=follow-button',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-card',
    path: '/dev/gallery?only=office-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-card',
    path: '/dev/gallery?only=deadline-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filing-card',
    path: '/dev/gallery?only=filing-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-spotlight-carousel',
    path: '/dev/gallery?only=spotlight-carousel',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-prompt-card',
    path: '/dev/gallery?only=prompt-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-post-card',
    path: '/dev/gallery?only=post-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-repost-header',
    path: '/dev/gallery?only=repost-header',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-suggested-follows',
    path: '/dev/gallery?only=suggested-follows',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-new-posts-pill',
    path: '/dev/gallery?only=new-posts-pill',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-feed-end',
    path: '/dev/gallery?only=feed-end',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-carousel',
    path: '/dev/gallery?only=media-carousel',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-video-player',
    path: '/dev/gallery?only=video-player',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-post-state-block',
    path: '/dev/gallery?only=post-state-block',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-upload-progress',
    path: '/dev/gallery?only=upload-progress',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-cropper',
    path: '/dev/gallery?only=cropper',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-drop-zone',
    path: '/dev/gallery?only=drop-zone',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-strip',
    path: '/dev/gallery?only=media-strip',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-slider',
    path: '/dev/gallery?only=slider',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-page-dots',
    path: '/dev/gallery?only=page-dots',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-attachment-preview',
    path: '/dev/gallery?only=attachment-preview',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-composer',
    path: '/dev/gallery?only=composer',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-comment-row',
    path: '/dev/gallery?only=comment-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-avatar-stack',
    path: '/dev/gallery?only=avatar-stack',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-notification-row',
    path: '/dev/gallery?only=notification-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chat-row',
    path: '/dev/gallery?only=chat-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-message-bubble',
    path: '/dev/gallery?only=message-bubble',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-grid',
    path: '/dev/gallery?only=media-grid',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-shared-item-card',
    path: '/dev/gallery?only=shared-item-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-report-sheet',
    path: '/dev/gallery?only=report-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tag-picker',
    path: '/dev/gallery?only=tag-picker',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-map-sheet',
    path: '/dev/gallery?only=map-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filter-sheet',
    path: '/dev/gallery?only=filter-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-checklist-step',
    path: '/dev/gallery?only=checklist-step',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-election-office-row',
    path: '/dev/gallery?only=election-office-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-eligibility-row',
    path: '/dev/gallery?only=eligibility-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-petition-tracker',
    path: '/dev/gallery?only=petition-tracker',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-calendar-list',
    path: '/dev/gallery?only=calendar-list',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-get-app-bar',
    path: '/dev/gallery?only=get-app-bar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-nudge',
    path: '/dev/gallery?only=nudge',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-qr-code',
    path: '/dev/gallery?only=qr-code',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-qr-popover',
    path: '/dev/gallery?only=qr-popover',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-store-badges',
    path: '/dev/gallery?only=store-badges',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-get-app-card',
    path: '/dev/gallery?only=get-app-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-ledger',
    path: '/dev/gallery?only=deadline-ledger',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-banner',
    path: '/dev/gallery?only=banner',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-held-media',
    path: '/dev/gallery?only=held-media',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-swipe-row',
    path: '/dev/gallery?only=swipe-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pill',
    path: '/dev/gallery?only=pill',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-hero',
    path: '/dev/gallery?only=hero',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-featured-card',
    path: '/dev/gallery?only=featured-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-fact-tile',
    path: '/dev/gallery?only=fact-tile',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-group-card',
    path: '/dev/gallery?only=group-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress-ring',
    path: '/dev/gallery?only=progress-ring',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress-card',
    path: '/dev/gallery?only=progress-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-section',
    path: '/dev/gallery?only=funding-section',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-period',
    path: '/dev/gallery?only=funding-period',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-group-heading',
    path: '/dev/gallery?only=money-group-heading',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-row',
    path: '/dev/gallery?only=money-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-row-detail',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-receipt-links',
    path: '/dev/gallery?only=receipt-links',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-footer',
    path: '/dev/gallery?only=funding-footer',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-campaign-totals',
    path: '/dev/gallery?only=campaign-totals',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-campaign-money',
    path: '/dev/gallery?only=campaign-money',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-gift-figures',
    path: '/dev/gallery?only=gift-figures',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-history',
    path: '/dev/gallery?only=money-history',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-outside-totals',
    path: '/dev/gallery?only=outside-totals',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-race-money',
    path: '/dev/gallery?only=race-money',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-seat-money',
    path: '/dev/gallery?only=seat-money',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-race-outside',
    path: '/dev/gallery?only=race-outside',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-track-record',
    path: '/dev/gallery?only=track-record',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-pointer',
    path: '/dev/gallery?only=funding-pointer',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-under-review',
    path: '/dev/gallery?only=under-review',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-header',
    path: '/dev/gallery?only=committee-header',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-facts',
    path: '/dev/gallery?only=committee-facts',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-totals',
    path: '/dev/gallery?only=committee-totals',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-basis-sheet',
    path: '/dev/gallery?only=basis-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-report-sheet',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-label-change-row',
    path: '/dev/gallery?only=label-change-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-method-section',
    path: '/dev/gallery?only=method-section',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-method-table',
    path: '/dev/gallery?only=method-table',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-family-lines',
    path: '/dev/gallery?only=family-lines',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-vote-row',
    path: '/dev/gallery?only=vote-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-vote-row-detail',
    path: '/dev/gallery?only=vote-row-detail',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-party-tallies',
    path: '/dev/gallery?only=party-tallies',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-larger-bills',
    path: '/dev/gallery?only=larger-bills',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-own-words',
    path: '/dev/gallery?only=own-words',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-reply-block',
    path: '/dev/gallery?only=reply-block',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-section',
    path: '/dev/gallery?only=record-section',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-summary',
    path: '/dev/gallery?only=record-summary',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-topic',
    path: '/dev/gallery?only=record-topic',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-composition-line',
    path: '/dev/gallery?only=composition-line',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-footers',
    path: '/dev/gallery?only=record-footers',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-coverage',
    path: '/dev/gallery?only=record-coverage',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-topic-money-line',
    path: '/dev/gallery?only=topic-money-line',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-reply-editor',
    path: '/dev/gallery?only=reply-editor',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-pointer',
    path: '/dev/gallery?only=record-pointer',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-visitor-bar',
    path: '/dev/gallery?only=visitor-bar',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-account-menu',
    path: '/dev/gallery?only=account-menu',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sign-up-prompt',
    path: '/dev/gallery?only=sign-up-prompt',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-run-question',
    path: '/dev/gallery?only=run-question',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-run-celebration',
    path: '/dev/gallery?only=run-celebration',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pending-action-row',
    path: '/dev/gallery?only=pending-action-row',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-candidate-header',
    path: '/dev/gallery?only=candidate-header',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-map-card',
    path: '/dev/gallery?only=map-card',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-leave-popover',
    path: '/dev/gallery?only=leave-popover',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-zip-field',
    path: '/dev/gallery?only=zip-field',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  // The gallery at 130% text, one section at a time, as above: the whole of it at that size is
  // taller still.
  {
    id: 'dev-gallery-section-shells-x130',
    path: '/dev/gallery?only=shells&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tab-bar-x130',
    path: '/dev/gallery?only=tab-bar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-rail-x130',
    path: '/dev/gallery?only=rail&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-app-bar-x130',
    path: '/dev/gallery?only=app-bar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-right-column-x130',
    path: '/dev/gallery?only=right-column&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-text-x130',
    path: '/dev/gallery?only=text&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pressable-x130',
    path: '/dev/gallery?only=pressable&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-icon-x130',
    path: '/dev/gallery?only=icon&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-link-x130',
    path: '/dev/gallery?only=link&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-rule-x130',
    path: '/dev/gallery?only=rule&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-feed-rule-x130',
    path: '/dev/gallery?only=feed-rule&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-button-x130',
    path: '/dev/gallery?only=button&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-icon-button-x130',
    path: '/dev/gallery?only=icon-button&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-avatar-x130',
    path: '/dev/gallery?only=avatar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-count-badge-x130',
    path: '/dev/gallery?only=count-badge&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-wordmark-x130',
    path: '/dev/gallery?only=wordmark&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-empty-chair-x130',
    path: '/dev/gallery?only=empty-chair&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-notice-x130',
    path: '/dev/gallery?only=notice&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-skeleton-x130',
    path: '/dev/gallery?only=skeleton&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-empty-state-x130',
    path: '/dev/gallery?only=empty-state&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-screen-x130',
    path: '/dev/gallery?only=screen&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-list-x130',
    path: '/dev/gallery?only=list&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pull-to-refresh-x130',
    path: '/dev/gallery?only=pull-to-refresh&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-system-screen-x130',
    path: '/dev/gallery?only=system-screen&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-elevation-x130',
    path: '/dev/gallery?only=elevation&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-gradient-surface-x130',
    path: '/dev/gallery?only=gradient-surface&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sheet-x130',
    path: '/dev/gallery?only=sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-dialog-x130',
    path: '/dev/gallery?only=dialog&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-popover-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-menu-x130',
    path: '/dev/gallery?only=menu&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tooltip-x130',
    path: '/dev/gallery?only=tooltip&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-toast-x130',
    path: '/dev/gallery?only=toast&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-form-field-x130',
    path: '/dev/gallery?only=form-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-text-field-x130',
    path: '/dev/gallery?only=text-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-search-field-x130',
    path: '/dev/gallery?only=search-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-address-field-x130',
    path: '/dev/gallery?only=address-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-handle-field-x130',
    path: '/dev/gallery?only=handle-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-code-field-x130',
    path: '/dev/gallery?only=code-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-select-x130',
    path: '/dev/gallery?only=select&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-checkbox-x130',
    path: '/dev/gallery?only=checkbox&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-radio-x130',
    path: '/dev/gallery?only=radio&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-radio-group-x130',
    path: '/dev/gallery?only=radio-group&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-switch-x130',
    path: '/dev/gallery?only=switch&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-segmented-control-x130',
    path: '/dev/gallery?only=segmented-control&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tabs-x130',
    path: '/dev/gallery?only=tabs&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chip-x130',
    path: '/dev/gallery?only=chip&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress-x130',
    path: '/dev/gallery?only=progress&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sticky-footer-x130',
    path: '/dev/gallery?only=sticky-footer&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-section-header-x130',
    path: '/dev/gallery?only=section-header&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-list-row-x130',
    path: '/dev/gallery?only=list-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-person-row-x130',
    path: '/dev/gallery?only=person-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-quiet-row-x130',
    path: '/dev/gallery?only=quiet-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-row-x130',
    path: '/dev/gallery?only=office-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-fact-row-x130',
    path: '/dev/gallery?only=fact-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-table-x130',
    path: '/dev/gallery?only=table&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tag-x130',
    path: '/dev/gallery?only=tag&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-flag-x130',
    path: '/dev/gallery?only=flag&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-confidence-badge-x130',
    path: '/dev/gallery?only=confidence-badge&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-source-link-x130',
    path: '/dev/gallery?only=source-link&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sources-sheet-x130',
    path: '/dev/gallery?only=sources-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-field-proof-sheet-x130',
    path: '/dev/gallery?only=field-proof-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-prose-x130',
    path: '/dev/gallery?only=prose&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-photo-credit-x130',
    path: '/dev/gallery?only=photo-credit&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-stat-row-x130',
    path: '/dev/gallery?only=stat-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filing-timeline-x130',
    path: '/dev/gallery?only=filing-timeline&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-big-number-x130',
    path: '/dev/gallery?only=big-number&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deal-line-x130',
    path: '/dev/gallery?only=deal-line&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-meter-x130',
    path: '/dev/gallery?only=meter&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-meter-inputs-x130',
    path: '/dev/gallery?only=meter-inputs&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-win-path-x130',
    path: '/dev/gallery?only=win-path&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-position-summary-x130',
    path: '/dev/gallery?only=position-summary&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-ring-x130',
    path: '/dev/gallery?only=deadline-ring&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-block-x130',
    path: '/dev/gallery?only=deadline-block&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-line-x130',
    path: '/dev/gallery?only=deadline-line&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-lean-bar-x130',
    path: '/dev/gallery?only=lean-bar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-tile-x130',
    path: '/dev/gallery?only=issue-tile&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-chip-x130',
    path: '/dev/gallery?only=issue-chip&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-issue-grid-x130',
    path: '/dev/gallery?only=issue-grid&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chip-row-x130',
    path: '/dev/gallery?only=chip-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-tile-x130',
    path: '/dev/gallery?only=office-tile&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-profile-header-x130',
    path: '/dev/gallery?only=profile-header&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-card-shell-x130',
    path: '/dev/gallery?only=card-shell&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-action-row-x130',
    path: '/dev/gallery?only=action-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-follow-button-x130',
    path: '/dev/gallery?only=follow-button&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-office-card-x130',
    path: '/dev/gallery?only=office-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-card-x130',
    path: '/dev/gallery?only=deadline-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filing-card-x130',
    path: '/dev/gallery?only=filing-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-spotlight-carousel-x130',
    path: '/dev/gallery?only=spotlight-carousel&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-prompt-card-x130',
    path: '/dev/gallery?only=prompt-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-post-card-x130',
    path: '/dev/gallery?only=post-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-repost-header-x130',
    path: '/dev/gallery?only=repost-header&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-suggested-follows-x130',
    path: '/dev/gallery?only=suggested-follows&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-new-posts-pill-x130',
    path: '/dev/gallery?only=new-posts-pill&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-feed-end-x130',
    path: '/dev/gallery?only=feed-end&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-carousel-x130',
    path: '/dev/gallery?only=media-carousel&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-video-player-x130',
    path: '/dev/gallery?only=video-player&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-post-state-block-x130',
    path: '/dev/gallery?only=post-state-block&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-upload-progress-x130',
    path: '/dev/gallery?only=upload-progress&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-cropper-x130',
    path: '/dev/gallery?only=cropper&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-drop-zone-x130',
    path: '/dev/gallery?only=drop-zone&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-strip-x130',
    path: '/dev/gallery?only=media-strip&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-slider-x130',
    path: '/dev/gallery?only=slider&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-page-dots-x130',
    path: '/dev/gallery?only=page-dots&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-attachment-preview-x130',
    path: '/dev/gallery?only=attachment-preview&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-composer-x130',
    path: '/dev/gallery?only=composer&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-comment-row-x130',
    path: '/dev/gallery?only=comment-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-avatar-stack-x130',
    path: '/dev/gallery?only=avatar-stack&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-notification-row-x130',
    path: '/dev/gallery?only=notification-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-chat-row-x130',
    path: '/dev/gallery?only=chat-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-message-bubble-x130',
    path: '/dev/gallery?only=message-bubble&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-media-grid-x130',
    path: '/dev/gallery?only=media-grid&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-shared-item-card-x130',
    path: '/dev/gallery?only=shared-item-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-report-sheet-x130',
    path: '/dev/gallery?only=report-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-tag-picker-x130',
    path: '/dev/gallery?only=tag-picker&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-map-sheet-x130',
    path: '/dev/gallery?only=map-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-filter-sheet-x130',
    path: '/dev/gallery?only=filter-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-checklist-step-x130',
    path: '/dev/gallery?only=checklist-step&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-election-office-row-x130',
    path: '/dev/gallery?only=election-office-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-eligibility-row-x130',
    path: '/dev/gallery?only=eligibility-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-petition-tracker-x130',
    path: '/dev/gallery?only=petition-tracker&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-calendar-list-x130',
    path: '/dev/gallery?only=calendar-list&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-get-app-bar-x130',
    path: '/dev/gallery?only=get-app-bar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-nudge-x130',
    path: '/dev/gallery?only=nudge&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-qr-code-x130',
    path: '/dev/gallery?only=qr-code&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-qr-popover-x130',
    path: '/dev/gallery?only=qr-popover&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-store-badges-x130',
    path: '/dev/gallery?only=store-badges&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-get-app-card-x130',
    path: '/dev/gallery?only=get-app-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-deadline-ledger-x130',
    path: '/dev/gallery?only=deadline-ledger&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-banner-x130',
    path: '/dev/gallery?only=banner&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-held-media-x130',
    path: '/dev/gallery?only=held-media&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-swipe-row-x130',
    path: '/dev/gallery?only=swipe-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pill-x130',
    path: '/dev/gallery?only=pill&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-hero-x130',
    path: '/dev/gallery?only=hero&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-featured-card-x130',
    path: '/dev/gallery?only=featured-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-fact-tile-x130',
    path: '/dev/gallery?only=fact-tile&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-group-card-x130',
    path: '/dev/gallery?only=group-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress-ring-x130',
    path: '/dev/gallery?only=progress-ring&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-progress-card-x130',
    path: '/dev/gallery?only=progress-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-section-x130',
    path: '/dev/gallery?only=funding-section&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-period-x130',
    path: '/dev/gallery?only=funding-period&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-group-heading-x130',
    path: '/dev/gallery?only=money-group-heading&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-row-x130',
    path: '/dev/gallery?only=money-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-row-detail-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-receipt-links-x130',
    path: '/dev/gallery?only=receipt-links&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-footer-x130',
    path: '/dev/gallery?only=funding-footer&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-campaign-totals-x130',
    path: '/dev/gallery?only=campaign-totals&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-campaign-money-x130',
    path: '/dev/gallery?only=campaign-money&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-gift-figures-x130',
    path: '/dev/gallery?only=gift-figures&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-money-history-x130',
    path: '/dev/gallery?only=money-history&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-outside-totals-x130',
    path: '/dev/gallery?only=outside-totals&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-race-money-x130',
    path: '/dev/gallery?only=race-money&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-seat-money-x130',
    path: '/dev/gallery?only=seat-money&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-race-outside-x130',
    path: '/dev/gallery?only=race-outside&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-track-record-x130',
    path: '/dev/gallery?only=track-record&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-funding-pointer-x130',
    path: '/dev/gallery?only=funding-pointer&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-under-review-x130',
    path: '/dev/gallery?only=under-review&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-header-x130',
    path: '/dev/gallery?only=committee-header&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-facts-x130',
    path: '/dev/gallery?only=committee-facts&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-committee-totals-x130',
    path: '/dev/gallery?only=committee-totals&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-basis-sheet-x130',
    path: '/dev/gallery?only=basis-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-report-sheet-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-label-change-row-x130',
    path: '/dev/gallery?only=label-change-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-method-section-x130',
    path: '/dev/gallery?only=method-section&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-method-table-x130',
    path: '/dev/gallery?only=method-table&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-family-lines-x130',
    path: '/dev/gallery?only=family-lines&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-vote-row-x130',
    path: '/dev/gallery?only=vote-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-vote-row-detail-x130',
    path: '/dev/gallery?only=vote-row-detail&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-party-tallies-x130',
    path: '/dev/gallery?only=party-tallies&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-larger-bills-x130',
    path: '/dev/gallery?only=larger-bills&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-own-words-x130',
    path: '/dev/gallery?only=own-words&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-reply-block-x130',
    path: '/dev/gallery?only=reply-block&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-section-x130',
    path: '/dev/gallery?only=record-section&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-summary-x130',
    path: '/dev/gallery?only=record-summary&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-topic-x130',
    path: '/dev/gallery?only=record-topic&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-composition-line-x130',
    path: '/dev/gallery?only=composition-line&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-footers-x130',
    path: '/dev/gallery?only=record-footers&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-coverage-x130',
    path: '/dev/gallery?only=record-coverage&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-topic-money-line-x130',
    path: '/dev/gallery?only=topic-money-line&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-reply-editor-x130',
    path: '/dev/gallery?only=reply-editor&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-record-pointer-x130',
    path: '/dev/gallery?only=record-pointer&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-visitor-bar-x130',
    path: '/dev/gallery?only=visitor-bar&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-account-menu-x130',
    path: '/dev/gallery?only=account-menu&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-sign-up-prompt-x130',
    path: '/dev/gallery?only=sign-up-prompt&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-run-question-x130',
    path: '/dev/gallery?only=run-question&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-run-celebration-x130',
    path: '/dev/gallery?only=run-celebration&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-pending-action-row-x130',
    path: '/dev/gallery?only=pending-action-row&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-candidate-header-x130',
    path: '/dev/gallery?only=candidate-header&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-map-card-x130',
    path: '/dev/gallery?only=map-card&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-leave-popover-x130',
    path: '/dev/gallery?only=leave-popover&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  {
    id: 'dev-gallery-section-zip-field-x130',
    path: '/dev/gallery?only=zip-field&textScale=1.3',
    auth: 'none',
    prepare: waitForGallerySection,
  },
  // Each overlay is captured over its own section of the gallery: the whole gallery behind an
  // overlay would be captured again, one screen at a time.
  {
    id: 'dev-gallery-sheet-open',
    path: '/dev/gallery?only=sheet',
    auth: 'none',
    prepare: openGalleryOverlay('sheet-open'),
  },
  {
    id: 'dev-gallery-sources-sheet-card',
    path: '/dev/gallery?only=sources-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('sources-sheet-card'),
  },
  {
    id: 'dev-gallery-dialog-confirm',
    path: '/dev/gallery?only=dialog',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-confirm'),
  },
  {
    id: 'dev-gallery-dialog-destructive',
    path: '/dev/gallery?only=dialog',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-destructive'),
  },
  {
    id: 'dev-gallery-dialog-large',
    path: '/dev/gallery?only=dialog',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-large'),
  },
  {
    id: 'dev-gallery-toast-success',
    path: '/dev/gallery?only=toast',
    auth: 'none',
    prepare: showGalleryToast('success'),
  },
  {
    id: 'dev-gallery-toast-error',
    path: '/dev/gallery?only=toast',
    auth: 'none',
    prepare: showGalleryToast('error'),
  },
  {
    id: 'dev-gallery-tooltip',
    path: '/dev/gallery?only=tooltip',
    auth: 'none',
    prepare: focusGalleryTooltip,
  },
  {
    id: 'dev-gallery-popover-below-start',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('below-start'),
  },
  {
    id: 'dev-gallery-popover-below-end',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('below-end'),
  },
  {
    id: 'dev-gallery-popover-above-start',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('above-start'),
  },
  {
    id: 'dev-gallery-popover-above-end',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('above-end'),
  },
  {
    id: 'dev-gallery-popover-end',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('end'),
  },
  {
    id: 'dev-gallery-popover-padded',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('padded'),
  },
  {
    id: 'dev-gallery-popover-narrow-anchor',
    path: '/dev/gallery?only=popover',
    auth: 'none',
    prepare: openGalleryPopover('narrow-anchor'),
  },
  {
    id: 'dev-gallery-select-long-list',
    path: '/dev/gallery?only=select',
    auth: 'none',
    prepare: openGallerySelect('gallery.select-long-list'),
  },
  // The detail sheet of a money row and the report sheet, each state open over its section.
  {
    id: 'dev-gallery-money-row-detail-raw',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-raw'),
  },
  {
    id: 'dev-gallery-money-row-detail-bulk',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-bulk'),
  },
  {
    id: 'dev-gallery-money-row-detail-small-group',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-small-group'),
  },
  {
    id: 'dev-gallery-money-row-detail-no-page',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-no-page'),
  },
  {
    id: 'dev-gallery-money-row-detail-logged-out',
    path: '/dev/gallery?only=money-row-detail',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-logged-out'),
  },
  {
    id: 'dev-gallery-record-report-sheet-idle',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-idle'),
  },
  {
    id: 'dev-gallery-record-report-sheet-one-reason',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-one-reason'),
  },
  {
    id: 'dev-gallery-record-report-sheet-invalid-link',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-invalid-link'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sending',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sending'),
  },
  {
    id: 'dev-gallery-record-report-sheet-error',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-error'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sent-held',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sent-held'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sent-queued',
    path: '/dev/gallery?only=record-report-sheet',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sent-queued'),
  },
  // Each overlay again at 130% text: the section entries at that size show only its opener.
  {
    id: 'dev-gallery-sheet-open-x130',
    path: '/dev/gallery?only=sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('sheet-open'),
  },
  {
    id: 'dev-gallery-sources-sheet-card-x130',
    path: '/dev/gallery?only=sources-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('sources-sheet-card'),
  },
  {
    id: 'dev-gallery-dialog-confirm-x130',
    path: '/dev/gallery?only=dialog&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-confirm'),
  },
  {
    id: 'dev-gallery-dialog-destructive-x130',
    path: '/dev/gallery?only=dialog&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-destructive'),
  },
  {
    id: 'dev-gallery-dialog-large-x130',
    path: '/dev/gallery?only=dialog&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('dialog-large'),
  },
  {
    id: 'dev-gallery-toast-success-x130',
    path: '/dev/gallery?only=toast&textScale=1.3',
    auth: 'none',
    prepare: showGalleryToast('success'),
  },
  {
    id: 'dev-gallery-toast-error-x130',
    path: '/dev/gallery?only=toast&textScale=1.3',
    auth: 'none',
    prepare: showGalleryToast('error'),
  },
  {
    id: 'dev-gallery-tooltip-x130',
    path: '/dev/gallery?only=tooltip&textScale=1.3',
    auth: 'none',
    prepare: focusGalleryTooltip,
  },
  {
    id: 'dev-gallery-popover-below-start-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('below-start'),
  },
  {
    id: 'dev-gallery-popover-below-end-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('below-end'),
  },
  {
    id: 'dev-gallery-popover-above-start-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('above-start'),
  },
  {
    id: 'dev-gallery-popover-above-end-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('above-end'),
  },
  {
    id: 'dev-gallery-popover-end-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('end'),
  },
  {
    id: 'dev-gallery-popover-padded-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('padded'),
  },
  {
    id: 'dev-gallery-popover-narrow-anchor-x130',
    path: '/dev/gallery?only=popover&textScale=1.3',
    auth: 'none',
    prepare: openGalleryPopover('narrow-anchor'),
  },
  {
    id: 'dev-gallery-select-long-list-x130',
    path: '/dev/gallery?only=select&textScale=1.3',
    auth: 'none',
    prepare: openGallerySelect('gallery.select-long-list'),
  },
  {
    id: 'dev-gallery-money-row-detail-raw-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-raw'),
  },
  {
    id: 'dev-gallery-money-row-detail-bulk-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-bulk'),
  },
  {
    id: 'dev-gallery-money-row-detail-small-group-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-small-group'),
  },
  {
    id: 'dev-gallery-money-row-detail-no-page-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-no-page'),
  },
  {
    id: 'dev-gallery-money-row-detail-logged-out-x130',
    path: '/dev/gallery?only=money-row-detail&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('money-row-detail-logged-out'),
  },
  {
    id: 'dev-gallery-record-report-sheet-idle-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-idle'),
  },
  {
    id: 'dev-gallery-record-report-sheet-one-reason-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-one-reason'),
  },
  {
    id: 'dev-gallery-record-report-sheet-invalid-link-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-invalid-link'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sending-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sending'),
  },
  {
    id: 'dev-gallery-record-report-sheet-error-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-error'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sent-held-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sent-held'),
  },
  {
    id: 'dev-gallery-record-report-sheet-sent-queued-x130',
    path: '/dev/gallery?only=record-report-sheet&textScale=1.3',
    auth: 'none',
    prepare: openGalleryOverlay('record-report-sheet-sent-queued'),
  },
  {
    id: 'root-layout-root-starting',
    path: '/dev/screens/root-layout/rootStarting',
    auth: 'none',
  },
  {
    id: 'root-layout-root-signed-out',
    path: '/dev/screens/root-layout/rootSignedOut',
    auth: 'none',
  },
  {
    id: 'root-layout-root-signed-in',
    path: '/dev/screens/root-layout/rootSignedIn',
    auth: 'none',
  },
  {
    id: 'root-layout-root-signed-in-account',
    path: '/dev/screens/root-layout/rootSignedInAccount',
    auth: 'none',
  },
  {
    id: 'root-layout-root-signed-in-long-text',
    path: '/dev/screens/root-layout/rootSignedInLongText',
    auth: 'none',
  },
  { id: 'root-layout-root-update', path: '/dev/screens/root-layout/rootUpdate', auth: 'none' },
  {
    id: 'root-layout-root-adults-only',
    path: '/dev/screens/root-layout/rootAdultsOnly',
    auth: 'none',
  },
  {
    id: 'root-layout-root-agreements',
    path: '/dev/screens/root-layout/rootAgreements',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  {
    id: 'not-found-not-found-default',
    path: '/dev/screens/not-found/notFoundDefault',
    auth: 'none',
  },
  {
    id: 'system-update-update-with-store',
    path: '/dev/screens/system-update/updateWithStore',
    auth: 'none',
  },
  {
    id: 'system-update-update-no-store',
    path: '/dev/screens/system-update/updateNoStore',
    auth: 'none',
  },
  {
    id: 'system-error-system-error',
    path: '/dev/screens/system-error/systemError',
    auth: 'none',
  },
  // The sign-up steps. A tight layout is a phone's own text size, which a browser does not have,
  // so the tight fixture is drawn at 130% text. The two limit lines show after one more tap, and a
  // handle's status line is drawn under a typed handle.
  {
    id: 'onboarding-photo-photo-none',
    path: '/dev/screens/onboarding-photo/photoNone',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-ready',
    path: '/dev/screens/onboarding-photo/photoReady',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-uploading',
    path: '/dev/screens/onboarding-photo/photoUploading',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-photos-blocked',
    path: '/dev/screens/onboarding-photo/photoFailedPhotosBlocked',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-unsupported-format',
    path: '/dev/screens/onboarding-photo/photoFailedUnsupportedFormat',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-photo-too-large',
    path: '/dev/screens/onboarding-photo/photoFailedPhotoTooLarge',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-prepare-failed',
    path: '/dev/screens/onboarding-photo/photoFailedPrepareFailed',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-upload-failed',
    path: '/dev/screens/onboarding-photo/photoFailedUploadFailed',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-rate-limited',
    path: '/dev/screens/onboarding-photo/photoFailedRateLimited',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-failed-generic',
    path: '/dev/screens/onboarding-photo/photoFailedGeneric',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-skipping',
    path: '/dev/screens/onboarding-photo/photoSkipping',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-offline',
    path: '/dev/screens/onboarding-photo/photoOffline',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-empty',
    path: '/dev/screens/onboarding-handle/handleEmpty',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-checking',
    path: '/dev/screens/onboarding-handle/handleChecking',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-free',
    path: '/dev/screens/onboarding-handle/handleFree',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-long-text',
    path: '/dev/screens/onboarding-handle/handleLongText',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-taken',
    path: '/dev/screens/onboarding-handle/handleTaken',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-reserved',
    path: '/dev/screens/onboarding-handle/handleReserved',
    auth: 'none',
    prepare: typeHandle('admin'),
  },
  {
    id: 'onboarding-handle-handle-too-short',
    path: '/dev/screens/onboarding-handle/handleTooShort',
    auth: 'none',
    prepare: typeHandle('ab'),
  },
  {
    id: 'onboarding-handle-handle-too-long',
    path: '/dev/screens/onboarding-handle/handleTooLong',
    auth: 'none',
    prepare: typeHandle(LONGEST_HANDLE),
  },
  {
    id: 'onboarding-handle-handle-characters',
    path: '/dev/screens/onboarding-handle/handleCharacters',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-dots',
    path: '/dev/screens/onboarding-handle/handleDots',
    auth: 'none',
    prepare: typeHandle('.test'),
  },
  {
    id: 'onboarding-handle-handle-no-letter',
    path: '/dev/screens/onboarding-handle/handleNoLetter',
    auth: 'none',
    prepare: typeHandle('_._'),
  },
  {
    id: 'onboarding-handle-handle-sending',
    path: '/dev/screens/onboarding-handle/handleSending',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-race',
    path: '/dev/screens/onboarding-handle/handleRace',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-change-too-soon',
    path: '/dev/screens/onboarding-handle/handleChangeTooSoon',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-check-failed',
    path: '/dev/screens/onboarding-handle/handleCheckFailed',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-handle-handle-offline',
    path: '/dev/screens/onboarding-handle/handleOffline',
    auth: 'none',
    prepare: typeHandle('test_fixture'),
  },
  {
    id: 'onboarding-issues-issues-loading',
    path: '/dev/screens/onboarding-issues/issuesLoading',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-error',
    path: '/dev/screens/onboarding-issues/issuesError',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-offline',
    path: '/dev/screens/onboarding-issues/issuesOffline',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-none',
    path: '/dev/screens/onboarding-issues/issuesNone',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-two',
    path: '/dev/screens/onboarding-issues/issuesTwo',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-five',
    path: '/dev/screens/onboarding-issues/issuesFive',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-ten',
    path: '/dev/screens/onboarding-issues/issuesTen',
    auth: 'none',
    prepare: tapPastLimit('onboarding.issue-schools', '10 is the most'),
  },
  {
    id: 'onboarding-issues-issues-star-limit',
    path: '/dev/screens/onboarding-issues/issuesStarLimit',
    auth: 'none',
    prepare: tapPastLimit('onboarding.issue-property-taxes-star', '3 stars is the most'),
  },
  {
    id: 'onboarding-issues-issues-sending',
    path: '/dev/screens/onboarding-issues/issuesSending',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-submit-error',
    path: '/dev/screens/onboarding-issues/issuesSubmitError',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-tight',
    path: '/dev/screens/onboarding-issues/issuesTight?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-idle',
    path: '/dev/screens/onboarding-location/locationIdle',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-no-device',
    path: '/dev/screens/onboarding-location/locationNoDevice',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-asking',
    path: '/dev/screens/onboarding-location/locationAsking',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-locating',
    path: '/dev/screens/onboarding-location/locationLocating',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-denied',
    path: '/dev/screens/onboarding-location/locationDenied',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-blocked',
    path: '/dev/screens/onboarding-location/locationBlocked',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-blocked-web',
    path: '/dev/screens/onboarding-location/locationBlockedWeb',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-services-off',
    path: '/dev/screens/onboarding-location/locationServicesOff',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-failed',
    path: '/dev/screens/onboarding-location/locationFailed',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-suggestions-loading',
    path: '/dev/screens/onboarding-location/locationSuggestionsLoading',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-suggestions',
    path: '/dev/screens/onboarding-location/locationSuggestions',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-long-text',
    path: '/dev/screens/onboarding-location/locationLongText',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-suggestions-none',
    path: '/dev/screens/onboarding-location/locationSuggestionsNone',
    auth: 'none',
    prepare: typeAddress('onboarding.location-address', 'onboarding.location-find'),
  },
  {
    id: 'onboarding-location-location-sending',
    path: '/dev/screens/onboarding-location/locationSending',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-need-street',
    path: '/dev/screens/onboarding-location/locationNeedStreet',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-not-found',
    path: '/dev/screens/onboarding-location/locationNotFound',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-us-only',
    path: '/dev/screens/onboarding-location/locationUsOnly',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-lookup-down',
    path: '/dev/screens/onboarding-location/locationLookupDown',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-not-covered',
    path: '/dev/screens/onboarding-location/locationNotCovered',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-skipping',
    path: '/dev/screens/onboarding-location/locationSkipping',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-age-signal',
    path: '/dev/screens/onboarding-location/locationAgeSignal',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-rate-limited',
    path: '/dev/screens/onboarding-location/locationRateLimited',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-state-unavailable',
    path: '/dev/screens/onboarding-location/locationStateUnavailable',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-offline',
    path: '/dev/screens/onboarding-location/locationOffline',
    auth: 'none',
  },
  {
    id: 'onboarding-location-location-skip-error',
    path: '/dev/screens/onboarding-location/locationSkipError',
    auth: 'none',
  },
  // The district reveal in place of the step's content; its map is the running stack's.
  {
    id: 'onboarding-location-location-reveal',
    path: '/dev/screens/onboarding-location/locationReveal',
    auth: 'none',
  },
  // The district reveal, drawn on its own. A map that is not loading or failed is the stack's.
  {
    id: 'onboarding-reveal-reveal-fourteen',
    path: '/dev/screens/onboarding-reveal/revealFourteen',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-long-text',
    path: '/dev/screens/onboarding-reveal/revealLongText',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-one',
    path: '/dev/screens/onboarding-reveal/revealOne',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-map-loading',
    path: '/dev/screens/onboarding-reveal/revealMapLoading',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-map-error',
    path: '/dev/screens/onboarding-reveal/revealMapError',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-no-outline',
    path: '/dev/screens/onboarding-reveal/revealNoOutline',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-approximate',
    path: '/dev/screens/onboarding-reveal/revealApproximate',
    auth: 'none',
  },
  // The reveal held mid-sequence: six districts drawn, six rows, no closing line yet.
  {
    id: 'onboarding-reveal-reveal-sequence',
    path: '/dev/screens/onboarding-reveal/revealSequence',
    auth: 'none',
  },
  // Welcome, sign-in and the two screens that stand in place of sign-in. A code fixture counts its
  // wait from the fixtures' own time, so its capture is taken at that time.
  {
    id: 'welcome-welcome-default',
    path: '/dev/screens/welcome/welcomeDefault',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods',
    path: '/dev/screens/sign-in/signInMethods',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-email-only',
    path: '/dev/screens/sign-in/signInMethodsEmailOnly',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-busy',
    path: '/dev/screens/sign-in/signInMethodsBusy',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-notice',
    path: '/dev/screens/sign-in/signInMethodsNotice',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-email',
    path: '/dev/screens/sign-in/signInEmail',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-apple-first',
    path: '/dev/screens/sign-in/signInAppleFirst',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-google-first',
    path: '/dev/screens/sign-in/signInGoogleFirst',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-email-sending',
    path: '/dev/screens/sign-in/signInEmailSending',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-email-error',
    path: '/dev/screens/sign-in/signInEmailError',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-code',
    path: '/dev/screens/sign-in/signInCode',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-sign-in-long-text',
    path: '/dev/screens/sign-in/signInLongText',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-sign-in-code-checking',
    path: '/dev/screens/sign-in/signInCodeChecking',
    auth: 'none',
    prepare: codeBeingChecked,
  },
  {
    id: 'sign-in-sign-in-code-wrong',
    path: '/dev/screens/sign-in/signInCodeWrong',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-sign-in-code-locked',
    path: '/dev/screens/sign-in/signInCodeLocked',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-sign-in-code-expired',
    path: '/dev/screens/sign-in/signInCodeExpired',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-sign-in-code-resend-limited',
    path: '/dev/screens/sign-in/signInCodeResendLimited',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-checking-age',
    path: '/dev/screens/sign-in/signInCheckingAge',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-finishing',
    path: '/dev/screens/sign-in/signInFinishing',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-state',
    path: '/dev/screens/sign-in/signInState',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-agreements',
    path: '/dev/screens/sign-in/signInAgreements',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-adults-only',
    path: '/dev/screens/sign-in/signInAdultsOnly',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-state-unavailable',
    path: '/dev/screens/sign-in/signInStateUnavailable',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-offline',
    path: '/dev/screens/sign-in/signInOffline',
    auth: 'none',
  },
  // The re-authentication sheet, drawn over the route's ground once it is where it rests.
  {
    id: 'sign-in-reauth-reauth-methods',
    path: '/dev/screens/sign-in-reauth/reauthMethods',
    auth: 'none',
    prepare: reauthSheetAtRest,
  },
  {
    id: 'sign-in-reauth-reauth-code',
    path: '/dev/screens/sign-in-reauth/reauthCode',
    auth: 'none',
    prepare: reauthCodeAtRest,
  },
  {
    id: 'sign-in-reauth-reauth-long-text',
    path: '/dev/screens/sign-in-reauth/reauthLongText',
    auth: 'none',
    prepare: reauthCodeAtRest,
  },
  {
    id: 'sign-in-reauth-reauth-code-wrong',
    path: '/dev/screens/sign-in-reauth/reauthCodeWrong',
    auth: 'none',
    prepare: reauthCodeAtRest,
  },
  {
    id: 'sign-in-reauth-reauth-mismatch',
    path: '/dev/screens/sign-in-reauth/reauthMismatch',
    auth: 'none',
    prepare: reauthSheetAtRest,
  },
  {
    id: 'sign-in-reauth-reauth-busy',
    path: '/dev/screens/sign-in-reauth/reauthBusy',
    auth: 'none',
    prepare: reauthSheetAtRest,
  },
  {
    id: 'system-adults-only-adults-only',
    path: '/dev/screens/system-adults-only/adultsOnly',
    auth: 'none',
  },
  {
    id: 'system-unavailable-in-state-state-unavailable-named',
    path: '/dev/screens/system-unavailable-in-state/stateUnavailableNamed',
    auth: 'none',
  },
  {
    id: 'system-unavailable-in-state-state-unavailable-generic',
    path: '/dev/screens/system-unavailable-in-state/stateUnavailableGeneric',
    auth: 'none',
  },
  // The agreements sheet, captured once it is where it rests.
  {
    id: 'system-agreements-agreements-terms',
    path: '/dev/screens/system-agreements/agreementsTerms',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  {
    id: 'system-agreements-agreements-privacy-only',
    path: '/dev/screens/system-agreements/agreementsPrivacyOnly',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  {
    id: 'system-agreements-agreements-saving',
    path: '/dev/screens/system-agreements/agreementsSaving',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  {
    id: 'system-agreements-agreements-error',
    path: '/dev/screens/system-agreements/agreementsError',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  // Home: the feed, each of its states and each kind of item first. The fixture route has no tab
  // navigator, so no tab bar is drawn.
  {
    id: 'home-home-loading',
    path: '/dev/screens/home/homeLoading',
    auth: 'none',
  },
  {
    id: 'home-home-feed',
    path: '/dev/screens/home/homeFeed',
    auth: 'none',
  },
  {
    id: 'home-home-feed-store',
    path: '/dev/screens/home/homeFeedStore',
    auth: 'none',
  },
  {
    id: 'home-home-no-location',
    path: '/dev/screens/home/homeNoLocation',
    auth: 'none',
  },
  {
    id: 'home-home-no-follows',
    path: '/dev/screens/home/homeNoFollows',
    auth: 'none',
  },
  {
    id: 'home-home-confirm-districts',
    path: '/dev/screens/home/homeConfirmDistricts',
    auth: 'none',
  },
  {
    id: 'home-home-end',
    path: '/dev/screens/home/homeEnd',
    auth: 'none',
  },
  {
    id: 'home-home-loading-more',
    path: '/dev/screens/home/homeLoadingMore',
    auth: 'none',
  },
  {
    id: 'home-home-more-failed',
    path: '/dev/screens/home/homeMoreFailed',
    auth: 'none',
  },
  {
    id: 'home-home-offline',
    path: '/dev/screens/home/homeOffline',
    auth: 'none',
  },
  {
    id: 'home-home-offline-empty',
    path: '/dev/screens/home/homeOfflineEmpty',
    auth: 'none',
  },
  {
    id: 'home-home-error',
    path: '/dev/screens/home/homeError',
    auth: 'none',
  },
  {
    id: 'home-home-post-states',
    path: '/dev/screens/home/homePostStates',
    auth: 'none',
  },
  {
    id: 'home-home-all-unknown',
    path: '/dev/screens/home/homeAllUnknown',
    auth: 'none',
  },
  {
    id: 'home-home-long-text',
    path: '/dev/screens/home/homeLongText',
    auth: 'none',
  },
  {
    id: 'home-home-why-open',
    path: '/dev/screens/home/homeWhyOpen',
    auth: 'none',
  },
  {
    id: 'home-home-menu-open',
    path: '/dev/screens/home/homeMenuOpen',
    auth: 'none',
  },
  {
    id: 'home-home-expanded-aside',
    path: '/dev/screens/home/homeExpandedAside',
    auth: 'none',
  },
  {
    id: 'home-home-expanded-aside-loading',
    path: '/dev/screens/home/homeExpandedAsideLoading',
    auth: 'none',
  },
  {
    id: 'home-home-item-video',
    path: '/dev/screens/home/homeItemVideo',
    auth: 'none',
  },
  {
    id: 'home-home-item-repost',
    path: '/dev/screens/home/homeItemRepost',
    auth: 'none',
  },
  {
    id: 'home-home-item-office-share',
    path: '/dev/screens/home/homeItemOfficeShare',
    auth: 'none',
  },
  {
    id: 'home-home-item-run-against',
    path: '/dev/screens/home/homeItemRunAgainst',
    auth: 'none',
  },
  {
    id: 'home-home-item-sleeper-win',
    path: '/dev/screens/home/homeItemSleeperWin',
    auth: 'none',
  },
  {
    id: 'home-home-item-results',
    path: '/dev/screens/home/homeItemResults',
    auth: 'none',
  },
  {
    id: 'home-home-item-deadline',
    path: '/dev/screens/home/homeItemDeadline',
    auth: 'none',
  },
  {
    id: 'home-home-item-new-filing',
    path: '/dev/screens/home/homeItemNewFiling',
    auth: 'none',
  },
  {
    id: 'home-home-new-filing-menu',
    path: '/dev/screens/home/homeNewFilingMenu',
    auth: 'none',
  },
  {
    id: 'home-home-new-filing-report',
    path: '/dev/screens/home/homeNewFilingReport',
    auth: 'none',
  },
  {
    id: 'home-home-item-issue-spotlight',
    path: '/dev/screens/home/homeItemIssueSpotlight',
    auth: 'none',
  },
  {
    id: 'home-home-item-paid-offices',
    path: '/dev/screens/home/homeItemPaidOffices',
    auth: 'none',
  },
  {
    id: 'home-home-item-nationwide-story',
    path: '/dev/screens/home/homeItemNationwideStory',
    auth: 'none',
  },
  {
    id: 'home-home-item-suggestions',
    path: '/dev/screens/home/homeItemSuggestions',
    auth: 'none',
  },
  {
    id: 'home-home-suggestions-person',
    path: '/dev/screens/home/homeSuggestionsPerson',
    auth: 'none',
  },
  {
    id: 'home-home-new-posts',
    path: '/dev/screens/home/homeNewPosts',
    auth: 'none',
    prepare: async (page) => {
      await page.getByTestId('feed.list').hover();
      await page.mouse.wheel(0, 1200);
      await page.getByTestId('feed.new-posts').waitFor();
    },
  },
  {
    id: 'home-home-delete-confirm',
    path: '/dev/screens/home/homeDeleteConfirm',
    auth: 'none',
  },
  {
    id: 'home-home-prompt-locating',
    path: '/dev/screens/home/homePromptLocating',
    auth: 'none',
  },
  {
    id: 'home-home-toast-hidden',
    path: '/dev/screens/home/homeToastHidden',
    auth: 'none',
  },
  // The office page, in the app's shell with no item lit. A sheet is captured once it is where it
  // rests; the field-report states are captured with the report sheet open.
  {
    id: 'office-slug-office-loading',
    path: '/dev/screens/office-slug/officeLoading',
    auth: 'none',
  },
  { id: 'office-slug-office-error', path: '/dev/screens/office-slug/officeError', auth: 'none' },
  {
    id: 'office-slug-office-offline',
    path: '/dev/screens/office-slug/officeOffline',
    auth: 'none',
  },
  { id: 'office-slug-office-stale', path: '/dev/screens/office-slug/officeStale', auth: 'none' },
  {
    id: 'office-slug-office-not-found',
    path: '/dev/screens/office-slug/officeNotFound',
    auth: 'none',
  },
  {
    id: 'office-slug-office-map-still',
    path: '/dev/screens/office-slug/officeMapStill',
    auth: 'none',
  },
  {
    id: 'office-slug-office-map-approximate',
    path: '/dev/screens/office-slug/officeMapApproximate',
    auth: 'none',
  },
  {
    id: 'office-slug-office-map-no-outline',
    path: '/dev/screens/office-slug/officeMapNoOutline',
    auth: 'none',
  },
  {
    id: 'office-slug-office-map-special',
    path: '/dev/screens/office-slug/officeMapSpecial',
    auth: 'none',
  },
  {
    id: 'office-slug-office-map-long-name',
    path: '/dev/screens/office-slug/officeMapLongName',
    auth: 'none',
  },
  { id: 'office-slug-office-ready', path: '/dev/screens/office-slug/officeReady', auth: 'none' },
  { id: 'office-slug-office-store', path: '/dev/screens/office-slug/officeStore', auth: 'none' },
  { id: 'office-slug-office-gaps', path: '/dev/screens/office-slug/officeGaps', auth: 'none' },
  {
    id: 'office-slug-office-ready-sources',
    path: '/dev/screens/office-slug/officeReady',
    auth: 'none',
    prepare: openOfficeSources,
  },
  {
    id: 'office-slug-office-ready-steps',
    path: '/dev/screens/office-slug/officeReady',
    auth: 'none',
    prepare: openOfficeSteps,
  },
  {
    id: 'office-slug-office-ready-report',
    path: '/dev/screens/office-slug/officeReady',
    auth: 'none',
    prepare: openOfficeReport,
  },
  {
    id: 'office-slug-office-signed-out',
    path: '/dev/screens/office-slug/officeSignedOut',
    auth: 'none',
  },
  {
    id: 'office-slug-office-all-unknown',
    path: '/dev/screens/office-slug/officeAllUnknown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-pay-not-known',
    path: '/dev/screens/office-slug/officePayNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-deadline-not-known',
    path: '/dev/screens/office-slug/officeDeadlineNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-low-confidence',
    path: '/dev/screens/office-slug/officeLowConfidence',
    auth: 'none',
  },
  {
    id: 'office-slug-office-deadline-conflict',
    path: '/dev/screens/office-slug/officeDeadlineConflict',
    auth: 'none',
  },
  {
    id: 'office-slug-office-deadline-soon',
    path: '/dev/screens/office-slug/officeDeadlineSoon',
    auth: 'none',
  },
  {
    id: 'office-slug-office-not-open-yet',
    path: '/dev/screens/office-slug/officeNotOpenYet',
    auth: 'none',
  },
  { id: 'office-slug-office-closed', path: '/dev/screens/office-slug/officeClosed', auth: 'none' },
  {
    id: 'office-slug-office-no-election',
    path: '/dev/screens/office-slug/officeNoElection',
    auth: 'none',
  },
  {
    id: 'office-slug-office-no-date-window',
    path: '/dev/screens/office-slug/officeNoDateWindow',
    auth: 'none',
  },
  {
    id: 'office-slug-office-placeholder',
    path: '/dev/screens/office-slug/officePlaceholder',
    auth: 'none',
  },
  {
    id: 'office-slug-office-minimal',
    path: '/dev/screens/office-slug/officeMinimal',
    auth: 'none',
  },
  {
    id: 'office-slug-office-record-complete',
    path: '/dev/screens/office-slug/officeRecordComplete',
    auth: 'none',
  },
  {
    id: 'office-slug-office-record-partial',
    path: '/dev/screens/office-slug/officeRecordPartial',
    auth: 'none',
  },
  {
    id: 'office-slug-office-retired',
    path: '/dev/screens/office-slug/officeRetired',
    auth: 'none',
  },
  { id: 'office-slug-office-ended', path: '/dev/screens/office-slug/officeEnded', auth: 'none' },
  {
    id: 'office-slug-office-ended-followed',
    path: '/dev/screens/office-slug/officeEndedFollowed',
    auth: 'none',
  },
  {
    id: 'office-slug-office-ended-no-successor',
    path: '/dev/screens/office-slug/officeEndedNoSuccessor',
    auth: 'none',
  },
  {
    id: 'office-slug-office-term-ended',
    path: '/dev/screens/office-slug/officeTermEnded',
    auth: 'none',
  },
  {
    id: 'office-slug-office-nobody-known',
    path: '/dev/screens/office-slug/officeNobodyKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-holders-not-known',
    path: '/dev/screens/office-slug/officeHoldersNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-name-checked',
    path: '/dev/screens/office-slug/officeNameChecked',
    auth: 'none',
  },
  {
    id: 'office-slug-office-name-aged',
    path: '/dev/screens/office-slug/officeNameAged',
    auth: 'none',
  },
  {
    id: 'office-slug-office-name-result',
    path: '/dev/screens/office-slug/officeNameResult',
    auth: 'none',
  },
  {
    id: 'office-slug-office-last-ballot',
    path: '/dev/screens/office-slug/officeLastBallot',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council',
    path: '/dev/screens/office-slug/officeCouncil',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council-days',
    path: '/dev/screens/office-slug/officeCouncilDays',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council-figures',
    path: '/dev/screens/office-slug/officeCouncilFigures',
    auth: 'none',
  },
  {
    id: 'office-slug-office-board-days',
    path: '/dev/screens/office-slug/officeBoardDays',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council-mixed',
    path: '/dev/screens/office-slug/officeCouncilMixed',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council-listed',
    path: '/dev/screens/office-slug/officeCouncilListed',
    auth: 'none',
  },
  {
    id: 'office-slug-office-council-listed-proof',
    path: '/dev/screens/office-slug/officeCouncilListed',
    auth: 'none',
    prepare: async (page) => {
      await page.getByTestId('office.unnamed-seats-1').click();
      await layerAtRest(page.getByTestId('office.proof-sheet'));
    },
  },
  {
    id: 'office-slug-office-vacant',
    path: '/dev/screens/office-slug/officeVacant',
    auth: 'none',
  },
  {
    id: 'office-slug-office-vacant-proof',
    path: '/dev/screens/office-slug/officeVacant',
    auth: 'none',
    prepare: async (page) => {
      await page.getByTestId('office.unnamed-seats-1').click();
      await layerAtRest(page.getByTestId('office.proof-sheet'));
    },
  },
  {
    id: 'office-slug-office-vacant-no-quote-proof',
    path: '/dev/screens/office-slug/officeVacantNoQuote',
    auth: 'none',
    prepare: async (page) => {
      await page.getByTestId('office.unnamed-seats-1').click();
      await layerAtRest(page.getByTestId('office.proof-sheet'));
    },
  },
  {
    id: 'office-slug-office-incoming',
    path: '/dev/screens/office-slug/officeIncoming',
    auth: 'none',
  },
  {
    id: 'office-slug-office-incoming-began',
    path: '/dev/screens/office-slug/officeIncomingBegan',
    auth: 'none',
  },
  {
    id: 'office-slug-office-incoming-board',
    path: '/dev/screens/office-slug/officeIncomingBoard',
    auth: 'none',
  },
  {
    id: 'office-slug-office-incoming-runoff',
    path: '/dev/screens/office-slug/officeIncomingRunoff',
    auth: 'none',
  },
  {
    id: 'office-slug-office-no-vote-held',
    path: '/dev/screens/office-slug/officeNoVoteHeld',
    auth: 'none',
  },
  {
    id: 'office-slug-office-result-seats',
    path: '/dev/screens/office-slug/officeResultSeats',
    auth: 'none',
  },
  {
    id: 'office-slug-office-incoming-alone',
    path: '/dev/screens/office-slug/officeIncomingAlone',
    auth: 'none',
  },
  {
    id: 'office-slug-office-contact-points',
    path: '/dev/screens/office-slug/officeContactPoints',
    auth: 'none',
  },
  {
    id: 'office-slug-office-contact-many',
    path: '/dev/screens/office-slug/officeContactMany',
    auth: 'none',
  },
  {
    id: 'office-slug-office-contact-phone-only',
    path: '/dev/screens/office-slug/officeContactPhoneOnly',
    auth: 'none',
  },
  {
    id: 'office-slug-office-contact-link-only',
    path: '/dev/screens/office-slug/officeContactLinkOnly',
    auth: 'none',
  },
  {
    id: 'office-slug-office-contact-not-known',
    path: '/dev/screens/office-slug/officeContactNotKnown',
    auth: 'none',
  },
  { id: 'office-slug-office-board', path: '/dev/screens/office-slug/officeBoard', auth: 'none' },
  {
    id: 'office-slug-office-seats-not-known',
    path: '/dev/screens/office-slug/officeSeatsNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-approximate',
    path: '/dev/screens/office-slug/officeApproximate',
    auth: 'none',
  },
  {
    id: 'office-slug-office-members-only',
    path: '/dev/screens/office-slug/officeMembersOnly',
    auth: 'none',
  },
  {
    id: 'office-slug-office-party-selection',
    path: '/dev/screens/office-slug/officePartySelection',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidates',
    path: '/dev/screens/office-slug/officeCandidates',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidates-committee',
    path: '/dev/screens/office-slug/officeCandidatesCommittee',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidate-no-date',
    path: '/dev/screens/office-slug/officeCandidateNoDate',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidates-show-all',
    path: '/dev/screens/office-slug/officeCandidatesShowAll',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidate-report',
    path: '/dev/screens/office-slug/officeCandidateReport',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidates-signed-out',
    path: '/dev/screens/office-slug/officeCandidatesSignedOut',
    auth: 'none',
  },
  {
    id: 'office-slug-office-single-issue',
    path: '/dev/screens/office-slug/officeSingleIssue',
    auth: 'none',
  },
  {
    id: 'office-slug-office-logged-out',
    path: '/dev/screens/office-slug/officeLoggedOut',
    auth: 'none',
  },
  {
    id: 'office-slug-office-logged-out-placeholder',
    path: '/dev/screens/office-slug/officeLoggedOutPlaceholder',
    auth: 'none',
  },
  {
    id: 'office-slug-office-long-name',
    path: '/dev/screens/office-slug/officeLongName',
    auth: 'none',
  },
  {
    id: 'office-slug-office-text-scale',
    path: '/dev/screens/office-slug/officeTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'office-slug-office-report-sending',
    path: '/dev/screens/office-slug/officeReportSending',
    auth: 'none',
    prepare: openOfficeReportForm,
  },
  {
    id: 'office-slug-office-report-sent',
    path: '/dev/screens/office-slug/officeReportSent',
    auth: 'none',
    prepare: openOfficeReport,
  },
  {
    id: 'office-slug-office-report-error',
    path: '/dev/screens/office-slug/officeReportError',
    auth: 'none',
    prepare: openOfficeReportForm,
  },
  {
    id: 'office-slug-office-report-link-invalid',
    path: '/dev/screens/office-slug/officeReportLinkInvalid',
    auth: 'none',
    prepare: openOfficeReportForm,
  },
  {
    id: 'office-slug-office-primary-decides',
    path: '/dev/screens/office-slug/officePrimaryDecides',
    auth: 'none',
  },
  {
    id: 'office-slug-office-entrenched',
    path: '/dev/screens/office-slug/officeEntrenched',
    auth: 'none',
  },
  // The two page meters' inputs panels, each opened by its meter.
  {
    id: 'office-slug-office-ready-ease-open',
    path: '/dev/screens/office-slug/officeReady',
    auth: 'none',
    prepare: openOfficeInputs('office.meter-ease', 'office.ease-inputs'),
  },
  {
    id: 'office-slug-office-ready-impact-open',
    path: '/dev/screens/office-slug/officeReady',
    auth: 'none',
    prepare: openOfficeInputs('office.meter-impact', 'office.impact-inputs'),
  },
  // Run in the office page's action row, and the people who say they are running.
  {
    id: 'office-slug-office-running',
    path: '/dev/screens/office-slug/officeRunning',
    auth: 'none',
  },
  {
    id: 'office-slug-office-declared-runners',
    path: '/dev/screens/office-slug/officeDeclaredRunners',
    auth: 'none',
  },
  {
    id: 'office-slug-office-declared-runners-many',
    path: '/dev/screens/office-slug/officeDeclaredRunnersMany',
    auth: 'none',
  },
  {
    id: 'office-slug-office-candidates-and-declared',
    path: '/dev/screens/office-slug/officeCandidatesAndDeclared',
    auth: 'none',
  },
  {
    id: 'office-slug-office-funding-pointers',
    path: '/dev/screens/office-slug/officeFundingPointers',
    auth: 'none',
  },
  {
    id: 'office-slug-office-pointers-off',
    path: '/dev/screens/office-slug/officePointersOff',
    auth: 'none',
  },
  {
    id: 'office-slug-office-record-pointer',
    path: '/dev/screens/office-slug/officeRecordPointer',
    auth: 'none',
  },
  {
    id: 'office-slug-office-record-pointer-no-issues',
    path: '/dev/screens/office-slug/officeRecordPointerNoIssues',
    auth: 'none',
  },
  // The run plan, in the app's shell with no item lit; a form sheet's fixture draws it open.
  {
    id: 'office-slug-run-run-plan-loading',
    path: '/dev/screens/office-slug-run/runPlanLoading',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-not-running',
    path: '/dev/screens/office-slug-run/runPlanNotRunning',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-government-ended',
    path: '/dev/screens/office-slug-run/runPlanGovernmentEnded',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-government-ends',
    path: '/dev/screens/office-slug-run/runPlanGovernmentEnds',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-government-ends-no-election',
    path: '/dev/screens/office-slug-run/runPlanGovernmentEndsNoElection',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-store',
    path: '/dev/screens/office-slug-run/runPlanStore',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-open',
    path: '/dev/screens/office-slug-run/runPlanOpen',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-soon',
    path: '/dev/screens/office-slug-run/runPlanSoon',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-not-open',
    path: '/dev/screens/office-slug-run/runPlanNotOpen',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-no-election',
    path: '/dev/screens/office-slug-run/runPlanNoElection',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-deadline-passed',
    path: '/dev/screens/office-slug-run/runPlanDeadlinePassed',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-all-unknown',
    path: '/dev/screens/office-slug-run/runPlanAllUnknown',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-conflict',
    path: '/dev/screens/office-slug-run/runPlanConflict',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-election-office',
    path: '/dev/screens/office-slug-run/runPlanElectionOffice',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-partisan',
    path: '/dev/screens/office-slug-run/runPlanPartisan',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-line-unavailable',
    path: '/dev/screens/office-slug-run/runPlanLineUnavailable',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-no-forms',
    path: '/dev/screens/office-slug-run/runPlanNoForms',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-forms-loading',
    path: '/dev/screens/office-slug-run/runPlanFormsLoading',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-forms-error',
    path: '/dev/screens/office-slug-run/runPlanFormsError',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-fill',
    path: '/dev/screens/office-slug-run/runPlanFill',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-fill-filled',
    path: '/dev/screens/office-slug-run/runPlanFillFilled',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-fill-too-long',
    path: '/dev/screens/office-slug-run/runPlanFillTooLong',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-fill-changed',
    path: '/dev/screens/office-slug-run/runPlanFillChanged',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-public',
    path: '/dev/screens/office-slug-run/runPlanPublic',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-public-refused',
    path: '/dev/screens/office-slug-run/runPlanPublicRefused',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-hidden',
    path: '/dev/screens/office-slug-run/runPlanHidden',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-push-offer',
    path: '/dev/screens/office-slug-run/runPlanPushOffer',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-push-blocked',
    path: '/dev/screens/office-slug-run/runPlanPushBlocked',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-web',
    path: '/dev/screens/office-slug-run/runPlanWeb',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-reports',
    path: '/dev/screens/office-slug-run/runPlanReports',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-added',
    path: '/dev/screens/office-slug-run/runPlanCalendarAdded',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-blocked',
    path: '/dev/screens/office-slug-run/runPlanCalendarBlocked',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-partial',
    path: '/dev/screens/office-slug-run/runPlanCalendarPartial',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-unchecked',
    path: '/dev/screens/office-slug-run/runPlanCalendarUnchecked',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-changed',
    path: '/dev/screens/office-slug-run/runPlanCalendarChanged',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-calendar-already',
    path: '/dev/screens/office-slug-run/runPlanCalendarAlready',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-saving',
    path: '/dev/screens/office-slug-run/runPlanSaving',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-ended',
    path: '/dev/screens/office-slug-run/runPlanEnded',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-not-found',
    path: '/dev/screens/office-slug-run/runPlanNotFound',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-error',
    path: '/dev/screens/office-slug-run/runPlanError',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-offline',
    path: '/dev/screens/office-slug-run/runPlanOffline',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-stale',
    path: '/dev/screens/office-slug-run/runPlanStale',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-filed-survey',
    path: '/dev/screens/office-slug-run/runPlanFiledSurvey',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-claim-approved',
    path: '/dev/screens/office-slug-run/runPlanClaimApproved',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-long-text',
    path: '/dev/screens/office-slug-run/runPlanLongText',
    auth: 'none',
  },
  // The officeholder page, in the app's shell with no item lit.
  { id: 'c-slug-person-loading', path: '/dev/screens/c-slug/personLoading', auth: 'none' },
  { id: 'c-slug-person-error', path: '/dev/screens/c-slug/personError', auth: 'none' },
  { id: 'c-slug-person-offline', path: '/dev/screens/c-slug/personOffline', auth: 'none' },
  { id: 'c-slug-person-seat-map', path: '/dev/screens/c-slug/personSeatMap', auth: 'none' },
  {
    id: 'c-slug-person-seat-map-loading',
    path: '/dev/screens/c-slug/personSeatMapLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-person-seat-map-approximate',
    path: '/dev/screens/c-slug/personSeatMapApproximate',
    auth: 'none',
  },
  {
    id: 'c-slug-person-no-current-seat',
    path: '/dev/screens/c-slug/personNoCurrentSeat',
    auth: 'none',
  },
  {
    id: 'c-slug-person-name-checked',
    path: '/dev/screens/c-slug/personNameChecked',
    auth: 'none',
  },
  {
    id: 'c-slug-person-name-disputed',
    path: '/dev/screens/c-slug/personNameDisputed',
    auth: 'none',
  },
  {
    id: 'c-slug-person-several-offices',
    path: '/dev/screens/c-slug/personSeveralOffices',
    auth: 'none',
  },
  {
    id: 'c-slug-person-first-race',
    path: '/dev/screens/c-slug/personFirstRace',
    auth: 'none',
  },
  {
    id: 'c-slug-person-facts',
    path: '/dev/screens/c-slug/personFacts',
    auth: 'none',
  },
  {
    id: 'c-slug-person-fact-one',
    path: '/dev/screens/c-slug/personFactOne',
    auth: 'none',
  },
  {
    id: 'c-slug-person-role-stale',
    path: '/dev/screens/c-slug/personRoleStale',
    auth: 'none',
  },
  {
    id: 'c-slug-person-facts-long',
    path: '/dev/screens/c-slug/personFactsLong',
    auth: 'none',
  },
  {
    id: 'c-slug-person-name-aged',
    path: '/dev/screens/c-slug/personNameAged',
    auth: 'none',
  },
  {
    id: 'c-slug-person-name-result',
    path: '/dev/screens/c-slug/personNameResult',
    auth: 'none',
  },
  { id: 'c-slug-person-term-ended', path: '/dev/screens/c-slug/personTermEnded', auth: 'none' },
  {
    id: 'c-slug-person-seat-not-known',
    path: '/dev/screens/c-slug/personSeatNotKnown',
    auth: 'none',
  },
  {
    id: 'c-slug-person-officeholder',
    path: '/dev/screens/c-slug/personOfficeholder',
    auth: 'none',
  },
  { id: 'c-slug-person-stale', path: '/dev/screens/c-slug/personStale', auth: 'none' },
  { id: 'c-slug-person-not-found', path: '/dev/screens/c-slug/personNotFound', auth: 'none' },
  { id: 'c-slug-person-no-photo', path: '/dev/screens/c-slug/personNoPhoto', auth: 'none' },
  { id: 'c-slug-person-photo-credit', path: '/dev/screens/c-slug/personPhotoCredit', auth: 'none' },
  { id: 'c-slug-person-whole-photo', path: '/dev/screens/c-slug/personWholePhoto', auth: 'none' },
  {
    id: 'c-slug-person-government-ended',
    path: '/dev/screens/c-slug/personGovernmentEnded',
    auth: 'none',
  },
  { id: 'c-slug-person-from-filings', path: '/dev/screens/c-slug/personFromFilings', auth: 'none' },
  { id: 'c-slug-person-retired', path: '/dev/screens/c-slug/personRetired', auth: 'none' },
  { id: 'c-slug-person-all-unknown', path: '/dev/screens/c-slug/personAllUnknown', auth: 'none' },
  { id: 'c-slug-person-long-name', path: '/dev/screens/c-slug/personLongName', auth: 'none' },
  {
    id: 'c-slug-person-long-text',
    path: '/dev/screens/c-slug/personLongText',
    auth: 'none',
  },
  {
    id: 'c-slug-person-text-scale',
    path: '/dev/screens/c-slug/personTextScale?textScale=1.3',
    auth: 'none',
  },
  { id: 'c-slug-person-sections-off', path: '/dev/screens/c-slug/personSectionsOff', auth: 'none' },
  {
    id: 'c-slug-person-funding-inline',
    path: '/dev/screens/c-slug/personFundingInline',
    auth: 'none',
  },
  {
    id: 'c-slug-person-funding-entry',
    path: '/dev/screens/c-slug/personFundingEntry',
    auth: 'none',
  },
  {
    id: 'c-slug-person-funding-donate',
    path: '/dev/screens/c-slug/personFundingDonate',
    auth: 'none',
  },
  {
    id: 'c-slug-person-funding-not-covered',
    path: '/dev/screens/c-slug/personFundingNotCovered',
    auth: 'none',
  },
  {
    id: 'c-slug-person-sections-inline',
    path: '/dev/screens/c-slug/personSectionsInline',
    auth: 'none',
  },
  {
    id: 'c-slug-person-sections-entry',
    path: '/dev/screens/c-slug/personSectionsEntry',
    auth: 'none',
  },
  {
    id: 'c-slug-person-record-only',
    path: '/dev/screens/c-slug/personRecordOnly',
    auth: 'none',
  },
  // Activity, a tab root in the app's shell with Activity active.
  {
    id: 'activity-activity-loading',
    path: '/dev/screens/activity/activityLoading',
    auth: 'none',
  },
  {
    id: 'activity-activity-error',
    path: '/dev/screens/activity/activityError',
    auth: 'none',
  },
  {
    id: 'activity-activity-offline',
    path: '/dev/screens/activity/activityOffline',
    auth: 'none',
  },
  {
    id: 'activity-activity-mixed',
    path: '/dev/screens/activity/activityMixed',
    auth: 'none',
  },
  {
    id: 'activity-activity-stale',
    path: '/dev/screens/activity/activityStale',
    auth: 'none',
  },
  {
    id: 'activity-activity-pinned',
    path: '/dev/screens/activity/activityPinned',
    auth: 'none',
  },
  {
    id: 'activity-activity-reminders',
    path: '/dev/screens/activity/activityReminders',
    auth: 'none',
  },
  {
    id: 'activity-activity-empty',
    path: '/dev/screens/activity/activityEmpty',
    auth: 'none',
  },
  {
    id: 'activity-activity-push-off',
    path: '/dev/screens/activity/activityPushOff',
    auth: 'none',
  },
  {
    id: 'activity-activity-push-blocked',
    path: '/dev/screens/activity/activityPushBlocked',
    auth: 'none',
  },
  {
    id: 'activity-activity-loading-more',
    path: '/dev/screens/activity/activityLoadingMore',
    auth: 'none',
  },
  {
    id: 'activity-activity-more-failed',
    path: '/dev/screens/activity/activityMoreFailed',
    auth: 'none',
  },
  {
    id: 'activity-activity-long-text',
    path: '/dev/screens/activity/activityLongText',
    auth: 'none',
  },
  {
    id: 'activity-activity-all-unknown',
    path: '/dev/screens/activity/activityAllUnknown',
    auth: 'none',
  },
  // The own profile, a tab root in the app's shell with Profile active.
  {
    id: 'profile-own-profile-loading',
    path: '/dev/screens/profile/ownProfileLoading',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-error',
    path: '/dev/screens/profile/ownProfileError',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-offline',
    path: '/dev/screens/profile/ownProfileOffline',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-running',
    path: '/dev/screens/profile/ownProfileRunning',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-stale',
    path: '/dev/screens/profile/ownProfileStale',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-running-empty',
    path: '/dev/screens/profile/ownProfileRunningEmpty',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-bookmarks-rows',
    path: '/dev/screens/profile/ownProfileBookmarksRows',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-bookmarks-grid',
    path: '/dev/screens/profile/ownProfileBookmarksGrid',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-bookmarks-empty',
    path: '/dev/screens/profile/ownProfileBookmarksEmpty',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-no-photo-no-name',
    path: '/dev/screens/profile/ownProfileNoPhotoNoName',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-avatar-pending',
    path: '/dev/screens/profile/ownProfileAvatarPending',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-long-text',
    path: '/dev/screens/profile/ownProfileLongText',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-all-unknown',
    path: '/dev/screens/profile/ownProfileAllUnknown',
    auth: 'none',
  },
  // The settings screens, in the app's shell with Profile active. A sheet or a dialog is captured
  // once it is where it rests; the issues screen's limit lines and its tight layout are drawn as
  // the sign-up step's are.
  {
    id: 'settings-settings-default',
    path: '/dev/screens/settings/settingsDefault',
    auth: 'none',
  },
  {
    id: 'settings-settings-support',
    path: '/dev/screens/settings/settingsSupport',
    auth: 'none',
  },
  {
    id: 'settings-settings-logging-out',
    path: '/dev/screens/settings/settingsLoggingOut',
    auth: 'none',
  },
  {
    id: 'settings-settings-loading',
    path: '/dev/screens/settings/settingsLoading',
    auth: 'none',
  },
  {
    id: 'settings-settings-error',
    path: '/dev/screens/settings/settingsError',
    auth: 'none',
  },
  {
    id: 'settings-settings-offline',
    path: '/dev/screens/settings/settingsOffline',
    auth: 'none',
  },
  {
    id: 'settings-settings-stale',
    path: '/dev/screens/settings/settingsStale',
    auth: 'none',
  },
  {
    id: 'settings-settings-row-location-set',
    path: '/dev/screens/settings/settingsRowLocationSet',
    auth: 'none',
  },
  {
    id: 'settings-settings-row-location-approx',
    path: '/dev/screens/settings/settingsRowLocationApprox',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit',
    path: '/dev/screens/settings-profile/profileEdit',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-long-text',
    path: '/dev/screens/settings-profile/profileEditLongText',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-dirty',
    path: '/dev/screens/settings-profile/profileEditDirty',
    auth: 'none',
    prepare: profileNameChanged,
  },
  {
    id: 'settings-profile-profile-edit-saving',
    path: '/dev/screens/settings-profile/profileEditSaving',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-saved',
    path: '/dev/screens/settings-profile/profileEditSaved',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-field-errors',
    path: '/dev/screens/settings-profile/profileEditFieldErrors',
    auth: 'none',
    prepare: profileRefusedText,
  },
  {
    id: 'settings-profile-profile-edit-handle-locked',
    path: '/dev/screens/settings-profile/profileEditHandleLocked',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-avatar-pending',
    path: '/dev/screens/settings-profile/profileEditAvatarPending',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-loading',
    path: '/dev/screens/settings-profile/profileEditLoading',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-error',
    path: '/dev/screens/settings-profile/profileEditError',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-offline',
    path: '/dev/screens/settings-profile/profileEditOffline',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-stale',
    path: '/dev/screens/settings-profile/profileEditStale',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-loading',
    path: '/dev/screens/settings-issues/settingsIssuesLoading',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-error',
    path: '/dev/screens/settings-issues/settingsIssuesError',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-offline',
    path: '/dev/screens/settings-issues/settingsIssuesOffline',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-none',
    path: '/dev/screens/settings-issues/settingsIssuesNone',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-stale',
    path: '/dev/screens/settings-issues/settingsIssuesStale',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-two',
    path: '/dev/screens/settings-issues/settingsIssuesTwo',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-five',
    path: '/dev/screens/settings-issues/settingsIssuesFive',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-ten',
    path: '/dev/screens/settings-issues/settingsIssuesTen',
    auth: 'none',
    prepare: tapPastLimit('onboarding.issue-schools', '10 is the most'),
  },
  {
    id: 'settings-issues-settings-issues-star-limit',
    path: '/dev/screens/settings-issues/settingsIssuesStarLimit',
    auth: 'none',
    prepare: tapPastLimit('onboarding.issue-property-taxes-star', '3 stars is the most'),
  },
  {
    id: 'settings-issues-settings-issues-sending',
    path: '/dev/screens/settings-issues/settingsIssuesSending',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-submit-error',
    path: '/dev/screens/settings-issues/settingsIssuesSubmitError',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-tight',
    path: '/dev/screens/settings-issues/settingsIssuesTight?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-saved',
    path: '/dev/screens/settings-issues/settingsIssuesSaved',
    auth: 'none',
  },
  {
    id: 'settings-account-account-with-email',
    path: '/dev/screens/settings-account/accountWithEmail',
    auth: 'none',
  },
  {
    id: 'settings-account-account-long-text',
    path: '/dev/screens/settings-account/accountLongText',
    auth: 'none',
  },
  {
    id: 'settings-account-account-no-email',
    path: '/dev/screens/settings-account/accountNoEmail',
    auth: 'none',
  },
  {
    id: 'settings-account-account-email-bounced',
    path: '/dev/screens/settings-account/accountEmailBounced',
    auth: 'none',
  },
  {
    id: 'settings-account-account-add-email-code',
    path: '/dev/screens/settings-account/accountAddEmailCode',
    auth: 'none',
    prepare: addEmailCodeAtRest,
  },
  {
    id: 'settings-account-account-add-email-in-use',
    path: '/dev/screens/settings-account/accountAddEmailInUse',
    auth: 'none',
    prepare: addEmailInUseTyped,
  },
  {
    id: 'settings-account-account-loading',
    path: '/dev/screens/settings-account/accountLoading',
    auth: 'none',
  },
  {
    id: 'settings-account-account-error',
    path: '/dev/screens/settings-account/accountError',
    auth: 'none',
  },
  {
    id: 'settings-account-account-offline',
    path: '/dev/screens/settings-account/accountOffline',
    auth: 'none',
  },
  {
    id: 'settings-account-account-stale',
    path: '/dev/screens/settings-account/accountStale',
    auth: 'none',
  },
  {
    id: 'settings-account-account-logging-out-all',
    path: '/dev/screens/settings-account/accountLoggingOutAll',
    auth: 'none',
  },
  {
    id: 'settings-account-account-logout-all-failed',
    path: '/dev/screens/settings-account/accountLogoutAllFailed',
    auth: 'none',
  },
  {
    id: 'settings-account-logout-all-dialog',
    path: '/dev/screens/settings-account/accountWithEmail',
    auth: 'none',
    prepare: openSettingsDialog('settings.logout-all', 'settings.logout-all-dialog'),
  },
  {
    id: 'settings-appearance-appearance-system',
    path: '/dev/screens/settings-appearance/appearanceSystem',
    auth: 'none',
  },
  {
    id: 'settings-appearance-appearance-dark',
    path: '/dev/screens/settings-appearance/appearanceDark',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-m1',
    path: '/dev/screens/settings-privacy/privacyM1',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-loading',
    path: '/dev/screens/settings-privacy/privacyLoading',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-error',
    path: '/dev/screens/settings-privacy/privacyError',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-offline',
    path: '/dev/screens/settings-privacy/privacyOffline',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-stale',
    path: '/dev/screens/settings-privacy/privacyStale',
    auth: 'none',
  },
  {
    id: 'settings-export-export-none',
    path: '/dev/screens/settings-export/exportNone',
    auth: 'none',
  },
  {
    id: 'settings-export-export-queued',
    path: '/dev/screens/settings-export/exportQueued',
    auth: 'none',
  },
  {
    id: 'settings-export-export-ready',
    path: '/dev/screens/settings-export/exportReady',
    auth: 'none',
  },
  {
    id: 'settings-export-export-expired',
    path: '/dev/screens/settings-export/exportExpired',
    auth: 'none',
  },
  {
    id: 'settings-export-export-failed',
    path: '/dev/screens/settings-export/exportFailed',
    auth: 'none',
  },
  {
    id: 'settings-export-export-wait',
    path: '/dev/screens/settings-export/exportWait',
    auth: 'none',
    prepare: exportWaitAtFixtureTime,
  },
  {
    id: 'settings-export-export-reauth',
    path: '/dev/screens/settings-export/exportReauth',
    auth: 'none',
    prepare: reauthSheetAtRest,
  },
  {
    id: 'settings-export-export-loading',
    path: '/dev/screens/settings-export/exportLoading',
    auth: 'none',
  },
  {
    id: 'settings-export-export-error',
    path: '/dev/screens/settings-export/exportError',
    auth: 'none',
  },
  {
    id: 'settings-export-export-offline',
    path: '/dev/screens/settings-export/exportOffline',
    auth: 'none',
  },
  {
    id: 'settings-export-export-stale',
    path: '/dev/screens/settings-export/exportStale',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-info',
    path: '/dev/screens/settings-delete-account/deleteInfo',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-confirm',
    path: '/dev/screens/settings-delete-account/deleteConfirm',
    auth: 'none',
    prepare: deleteDialogAtRest,
  },
  {
    id: 'settings-delete-account-delete-long-text',
    path: '/dev/screens/settings-delete-account/deleteLongText',
    auth: 'none',
    prepare: deleteDialogAtRest,
  },
  {
    id: 'settings-delete-account-delete-reauth',
    path: '/dev/screens/settings-delete-account/deleteReauth',
    auth: 'none',
    prepare: reauthSheetAtRest,
  },
  {
    id: 'settings-delete-account-delete-deleting',
    path: '/dev/screens/settings-delete-account/deleteDeleting',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-error',
    path: '/dev/screens/settings-delete-account/deleteError',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-suspended',
    path: '/dev/screens/settings-delete-account/deleteSuspended',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-deleted',
    path: '/dev/screens/settings-delete-account/deleteDeleted',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-loading',
    path: '/dev/screens/settings-delete-account/deleteLoading',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-load-error',
    path: '/dev/screens/settings-delete-account/deleteLoadError',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-offline',
    path: '/dev/screens/settings-delete-account/deleteOffline',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-stale',
    path: '/dev/screens/settings-delete-account/deleteStale',
    auth: 'none',
  },
  {
    id: 'settings-about-about-m1',
    path: '/dev/screens/settings-about/aboutM1',
    auth: 'none',
  },
  {
    id: 'settings-about-about-sources',
    path: '/dev/screens/settings-about/aboutSources',
    auth: 'none',
  },
  {
    id: 'settings-about-about-method-rows',
    path: '/dev/screens/settings-about/aboutMethodRows',
    auth: 'none',
  },
  {
    id: 'settings-about-about-m9',
    path: '/dev/screens/settings-about/aboutM9',
    auth: 'none',
  },
  {
    id: 'settings-location-location-idle',
    path: '/dev/screens/settings-location/locationIdle',
    auth: 'none',
  },
  {
    id: 'settings-location-location-no-device',
    path: '/dev/screens/settings-location/locationNoDevice',
    auth: 'none',
  },
  {
    id: 'settings-location-location-asking',
    path: '/dev/screens/settings-location/locationAsking',
    auth: 'none',
  },
  {
    id: 'settings-location-location-locating',
    path: '/dev/screens/settings-location/locationLocating',
    auth: 'none',
  },
  {
    id: 'settings-location-location-denied',
    path: '/dev/screens/settings-location/locationDenied',
    auth: 'none',
  },
  {
    id: 'settings-location-location-blocked',
    path: '/dev/screens/settings-location/locationBlocked',
    auth: 'none',
  },
  {
    id: 'settings-location-location-blocked-web',
    path: '/dev/screens/settings-location/locationBlockedWeb',
    auth: 'none',
  },
  {
    id: 'settings-location-location-services-off',
    path: '/dev/screens/settings-location/locationServicesOff',
    auth: 'none',
  },
  {
    id: 'settings-location-location-failed',
    path: '/dev/screens/settings-location/locationFailed',
    auth: 'none',
  },
  {
    id: 'settings-location-location-suggestions-loading',
    path: '/dev/screens/settings-location/locationSuggestionsLoading',
    auth: 'none',
  },
  {
    id: 'settings-location-location-suggestions',
    path: '/dev/screens/settings-location/locationSuggestions',
    auth: 'none',
  },
  {
    id: 'settings-location-location-suggestions-none',
    path: '/dev/screens/settings-location/locationSuggestionsNone',
    auth: 'none',
    prepare: typeAddress('settings.location-address', 'settings.location-find'),
  },
  {
    id: 'settings-location-location-sending',
    path: '/dev/screens/settings-location/locationSending',
    auth: 'none',
  },
  {
    id: 'settings-location-location-need-street',
    path: '/dev/screens/settings-location/locationNeedStreet',
    auth: 'none',
  },
  {
    id: 'settings-location-location-not-found',
    path: '/dev/screens/settings-location/locationNotFound',
    auth: 'none',
  },
  {
    id: 'settings-location-location-us-only',
    path: '/dev/screens/settings-location/locationUsOnly',
    auth: 'none',
  },
  {
    id: 'settings-location-location-lookup-down',
    path: '/dev/screens/settings-location/locationLookupDown',
    auth: 'none',
  },
  {
    id: 'settings-location-location-not-covered',
    path: '/dev/screens/settings-location/locationNotCovered',
    auth: 'none',
  },
  {
    id: 'settings-location-location-age-signal',
    path: '/dev/screens/settings-location/locationAgeSignal',
    auth: 'none',
  },
  {
    id: 'settings-location-location-rate-limited',
    path: '/dev/screens/settings-location/locationRateLimited',
    auth: 'none',
  },
  {
    id: 'settings-location-location-state-unavailable',
    path: '/dev/screens/settings-location/locationStateUnavailable',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-set',
    path: '/dev/screens/settings-location/settingsLocationSet',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-approx',
    path: '/dev/screens/settings-location/settingsLocationApprox',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-needs-confirmation',
    path: '/dev/screens/settings-location/settingsLocationNeedsConfirmation',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-saved',
    path: '/dev/screens/settings-location/settingsLocationSaved',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-long-text',
    path: '/dev/screens/settings-location/settingsLocationLongText',
    auth: 'none',
  },
  {
    id: 'settings-location-remove-dialog',
    path: '/dev/screens/settings-location/settingsLocationSet',
    auth: 'none',
    prepare: openSettingsDialog('settings.location-remove', 'settings.location-remove-dialog'),
  },
  {
    id: 'settings-location-settings-location-remove-sending',
    path: '/dev/screens/settings-location/settingsLocationRemoveSending',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-removed',
    path: '/dev/screens/settings-location/settingsLocationRemoved',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-loading',
    path: '/dev/screens/settings-location/settingsLocationLoading',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-error',
    path: '/dev/screens/settings-location/settingsLocationError',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-offline',
    path: '/dev/screens/settings-location/settingsLocationOffline',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-stale',
    path: '/dev/screens/settings-location/settingsLocationStale',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-default',
    path: '/dev/screens/settings-notifications/notificationsDefault',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-push-off',
    path: '/dev/screens/settings-notifications/notificationsPushOff',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-push-blocked',
    path: '/dev/screens/settings-notifications/notificationsPushBlocked',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-money-votes-off',
    path: '/dev/screens/settings-notifications/notificationsMoneyVotesOff',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-not-registered',
    path: '/dev/screens/settings-notifications/notificationsNotRegistered',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-web',
    path: '/dev/screens/settings-notifications/notificationsWeb',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-no-email',
    path: '/dev/screens/settings-notifications/notificationsNoEmail',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-email-bouncing',
    path: '/dev/screens/settings-notifications/notificationsEmailBouncing',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-saving',
    path: '/dev/screens/settings-notifications/notificationsSaving',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-save-failed',
    path: '/dev/screens/settings-notifications/notificationsSaveFailed',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-loading',
    path: '/dev/screens/settings-notifications/notificationsLoading',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-error',
    path: '/dev/screens/settings-notifications/notificationsError',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-offline',
    path: '/dev/screens/settings-notifications/notificationsOffline',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-stale',
    path: '/dev/screens/settings-notifications/notificationsStale',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-off',
    path: '/dev/screens/settings-calendar/calendarOff',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-creating',
    path: '/dev/screens/settings-calendar/calendarCreating',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-just-created',
    path: '/dev/screens/settings-calendar/calendarJustCreated',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-on',
    path: '/dev/screens/settings-calendar/calendarOn',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-save-failed',
    path: '/dev/screens/settings-calendar/calendarSaveFailed',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-loading',
    path: '/dev/screens/settings-calendar/calendarLoading',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-error',
    path: '/dev/screens/settings-calendar/calendarError',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-offline',
    path: '/dev/screens/settings-calendar/calendarOffline',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-stale',
    path: '/dev/screens/settings-calendar/calendarStale',
    auth: 'none',
  },
  {
    id: 'settings-calendar-rotate-dialog',
    path: '/dev/screens/settings-calendar/calendarOn',
    auth: 'none',
    prepare: openSettingsDialog('settings.calendar-rotate', 'settings.calendar-rotate-dialog'),
  },
  {
    id: 'how-we-count-how-we-count-loading',
    path: '/dev/screens/how-we-count/howWeCountLoading',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-money',
    path: '/dev/screens/how-we-count/howWeCountMoney',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-not-shown-empty',
    path: '/dev/screens/how-we-count/howWeCountNotShownEmpty',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-anchor',
    path: '/dev/screens/how-we-count/howWeCountAnchor',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-not-found',
    path: '/dev/screens/how-we-count/howWeCountNotFound',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-logged-out',
    path: '/dev/screens/how-we-count/howWeCountLoggedOut',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-all-unknown',
    path: '/dev/screens/how-we-count/howWeCountAllUnknown',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-error',
    path: '/dev/screens/how-we-count/howWeCountError',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-offline',
    path: '/dev/screens/how-we-count/howWeCountOffline',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-stale',
    path: '/dev/screens/how-we-count/howWeCountStale',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-full',
    path: '/dev/screens/how-we-count/howWeCountFull',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-long-lists',
    path: '/dev/screens/how-we-count/howWeCountLongLists',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-money-only',
    path: '/dev/screens/how-we-count/howWeCountMoneyOnly',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-record-only',
    path: '/dev/screens/how-we-count/howWeCountRecordOnly',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-topics-not-published',
    path: '/dev/screens/how-we-count/howWeCountTopicsNotPublished',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-topic-open',
    path: '/dev/screens/how-we-count/howWeCountTopicOpen',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-topic-loading',
    path: '/dev/screens/how-we-count/howWeCountTopicLoading',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-topic-more-failed',
    path: '/dev/screens/how-we-count/howWeCountTopicMoreFailed',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-basis-under-review',
    path: '/dev/screens/how-we-count/howWeCountBasisUnderReview',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-record-part-loading',
    path: '/dev/screens/how-we-count/howWeCountRecordPartLoading',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-record-part-error',
    path: '/dev/screens/how-we-count/howWeCountRecordPartError',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-record-empty',
    path: '/dev/screens/how-we-count/howWeCountRecordEmpty',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-long-phrases',
    path: '/dev/screens/how-we-count/howWeCountLongPhrases',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-text-scale',
    path: '/dev/screens/how-we-count/howWeCountTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-report-open',
    path: '/dev/screens/how-we-count/howWeCountReportOpen',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-loading',
    path: '/dev/screens/corrections/correctionsLoading',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-list',
    path: '/dev/screens/corrections/correctionsList',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-empty',
    path: '/dev/screens/corrections/correctionsEmpty',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-more-failed',
    path: '/dev/screens/corrections/correctionsMoreFailed',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-not-found',
    path: '/dev/screens/corrections/correctionsNotFound',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-logged-out',
    path: '/dev/screens/corrections/correctionsLoggedOut',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-error',
    path: '/dev/screens/corrections/correctionsError',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-offline',
    path: '/dev/screens/corrections/correctionsOffline',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-stale',
    path: '/dev/screens/corrections/correctionsStale',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-record',
    path: '/dev/screens/corrections/correctionsRecord',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-record-only',
    path: '/dev/screens/corrections/correctionsRecordOnly',
    auth: 'none',
  },
  // The person's Funding page, the committee page and the Funding section alone, each in the app's
  // shell with no item lit.
  {
    id: 'c-slug-funding-person-funding-term-ended',
    path: '/dev/screens/c-slug-funding/personFundingTermEnded',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-loading',
    path: '/dev/screens/c-slug-funding/personFundingLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-ready',
    path: '/dev/screens/c-slug-funding/personFundingReady',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-state',
    path: '/dev/screens/c-slug-funding/fundingState',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-state-as-filed',
    path: '/dev/screens/c-slug-funding/fundingStateAsFiled',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-state-as-filed-no-summary',
    path: '/dev/screens/c-slug-funding/fundingStateAsFiledNoSummary',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-bundled',
    path: '/dev/screens/c-slug-funding/fundingBundled',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-platform-total',
    path: '/dev/screens/c-slug-funding/fundingPlatformTotal',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-local-scope',
    path: '/dev/screens/c-slug-funding/fundingLocalScope',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-statewide-scope',
    path: '/dev/screens/c-slug-funding/fundingStatewideScope',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-campaign-spending',
    path: '/dev/screens/c-slug-funding/fundingCampaignSpending',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-spending-people-only',
    path: '/dev/screens/c-slug-funding/fundingSpendingPeopleOnly',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-lobbying',
    path: '/dev/screens/c-slug-funding/fundingLobbying',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-sources',
    path: '/dev/screens/c-slug-funding/fundingSources',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-sources-few-classified',
    path: '/dev/screens/c-slug-funding/fundingSourcesFewClassified',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-funding-depth-text-scale',
    path: '/dev/screens/c-slug-funding/fundingDepthTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-row-link',
    path: '/dev/screens/c-slug-funding/personFundingRowLink',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-logged-out',
    path: '/dev/screens/c-slug-funding/personFundingLoggedOut',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-not-found',
    path: '/dev/screens/c-slug-funding/personFundingNotFound',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-error',
    path: '/dev/screens/c-slug-funding/personFundingError',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-offline',
    path: '/dev/screens/c-slug-funding/personFundingOffline',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-stale',
    path: '/dev/screens/c-slug-funding/personFundingStale',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-from-topic',
    path: '/dev/screens/c-slug-funding/personFundingFromTopic',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-loading',
    path: '/dev/screens/committees-id/committeeLoading',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-ready',
    path: '/dev/screens/committees-id/committeeReady',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-registrant',
    path: '/dev/screens/committees-id/committeeRegistrant',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-super-pac',
    path: '/dev/screens/committees-id/committeeSuperPac',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-small-mix',
    path: '/dev/screens/committees-id/committeeSmallMix',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-not-shown',
    path: '/dev/screens/committees-id/committeeNotShown',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-all-unknown',
    path: '/dev/screens/committees-id/committeeAllUnknown',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-not-found',
    path: '/dev/screens/committees-id/committeeNotFound',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-logged-out',
    path: '/dev/screens/committees-id/committeeLoggedOut',
    auth: 'none',
  },
  {
    id: 'committees-id-report-unavailable',
    path: '/dev/screens/committees-id/reportUnavailable',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-error',
    path: '/dev/screens/committees-id/committeeError',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-offline',
    path: '/dev/screens/committees-id/committeeOffline',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-stale',
    path: '/dev/screens/committees-id/committeeStale',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-listed',
    path: '/dev/screens/committees-id/committeeListed',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-topic-under-review',
    path: '/dev/screens/committees-id/committeeTopicUnderReview',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-topic-focus',
    path: '/dev/screens/committees-id/committeeTopicFocus',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-sources',
    path: '/dev/screens/committees-id/committeeSources',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-few-donors',
    path: '/dev/screens/committees-id/committeeFewDonors',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-own-campaign',
    path: '/dev/screens/committees-id/committeeOwnCampaign',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-listed-logged-out',
    path: '/dev/screens/committees-id/committeeListedLoggedOut',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-loading',
    path: '/dev/screens/funding-section/fundingLoading',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-ready',
    path: '/dev/screens/funding-section/fundingReady',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-state',
    path: '/dev/screens/funding-section/fundingState',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-state-as-filed',
    path: '/dev/screens/funding-section/fundingStateAsFiled',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-state-as-filed-no-summary',
    path: '/dev/screens/funding-section/fundingStateAsFiledNoSummary',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-bundled',
    path: '/dev/screens/funding-section/fundingBundled',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-platform-total',
    path: '/dev/screens/funding-section/fundingPlatformTotal',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-senator-window',
    path: '/dev/screens/funding-section/fundingSenatorWindow',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-two-campaigns',
    path: '/dev/screens/funding-section/fundingTwoCampaigns',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-so-far',
    path: '/dev/screens/funding-section/fundingSoFar',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-spending',
    path: '/dev/screens/funding-section/fundingSpending',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-spending',
    path: '/dev/screens/funding-section/fundingNoSpending',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-spending-unchecked',
    path: '/dev/screens/funding-section/fundingSpendingUnchecked',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-none-under-review',
    path: '/dev/screens/funding-section/fundingNoneUnderReview',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-committee-money',
    path: '/dev/screens/funding-section/fundingNoCommitteeMoney',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-type-breakdown',
    path: '/dev/screens/funding-section/fundingTypeBreakdown',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-small-group',
    path: '/dev/screens/funding-section/fundingSmallGroup',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-under-floor',
    path: '/dev/screens/funding-section/fundingUnderFloor',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-leadership-jfc',
    path: '/dev/screens/funding-section/fundingLeadershipJfc',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-refund-void',
    path: '/dev/screens/funding-section/fundingRefundVoid',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-lagging',
    path: '/dev/screens/funding-section/fundingLagging',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-not-shown',
    path: '/dev/screens/funding-section/fundingNotShown',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-under-review',
    path: '/dev/screens/funding-section/fundingUnderReview',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-link',
    path: '/dev/screens/funding-section/fundingNoLink',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-registration',
    path: '/dev/screens/funding-section/fundingNoRegistration',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-race-pending',
    path: '/dev/screens/funding-section/fundingRacePending',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-window-gap',
    path: '/dev/screens/funding-section/fundingWindowGap',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-not-covered',
    path: '/dev/screens/funding-section/fundingNotCovered',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-show-all-loading',
    path: '/dev/screens/funding-section/fundingShowAllLoading',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-show-all-more-failed',
    path: '/dev/screens/funding-section/fundingShowAllMoreFailed',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-newer-lines',
    path: '/dev/screens/funding-section/fundingNewerLines',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-long-names',
    path: '/dev/screens/funding-section/fundingLongNames',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-text-scale',
    path: '/dev/screens/funding-section/fundingTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-all-unknown',
    path: '/dev/screens/funding-section/fundingAllUnknown',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-error',
    path: '/dev/screens/funding-section/fundingError',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-stale',
    path: '/dev/screens/funding-section/fundingStale',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-topic-rows',
    path: '/dev/screens/funding-section/fundingTopicRows',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-topic-rows-failed',
    path: '/dev/screens/funding-section/fundingTopicRowsFailed',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-local-scope',
    path: '/dev/screens/funding-section/fundingLocalScope',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-statewide-scope',
    path: '/dev/screens/funding-section/fundingStatewideScope',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-campaign-spending',
    path: '/dev/screens/funding-section/fundingCampaignSpending',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-spending-people-only',
    path: '/dev/screens/funding-section/fundingSpendingPeopleOnly',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-lobbying',
    path: '/dev/screens/funding-section/fundingLobbying',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-sources',
    path: '/dev/screens/funding-section/fundingSources',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-sources-few-classified',
    path: '/dev/screens/funding-section/fundingSourcesFewClassified',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-depth-text-scale',
    path: '/dev/screens/funding-section/fundingDepthTextScale?textScale=1.3',
    auth: 'none',
  },
  // The person's Record and the Record section alone.
  {
    id: 'c-slug-record-person-record-term-ended',
    path: '/dev/screens/c-slug-record/personRecordTermEnded',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-loading',
    path: '/dev/screens/c-slug-record/personRecordLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-ready',
    path: '/dev/screens/c-slug-record/personRecordReady',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-documents-only',
    path: '/dev/screens/c-slug-record/recordDocumentsOnly',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-no-recorded-votes',
    path: '/dev/screens/c-slug-record/recordNoRecordedVotes',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-prior-office',
    path: '/dev/screens/c-slug-record/recordPriorOffice',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-attendance',
    path: '/dev/screens/c-slug-record/recordAttendance',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-committees',
    path: '/dev/screens/c-slug-record/recordCommittees',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-executive-governor',
    path: '/dev/screens/c-slug-record/recordExecutiveGovernor',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-executive-287g',
    path: '/dev/screens/c-slug-record/recordExecutive287g',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-documents',
    path: '/dev/screens/c-slug-record/recordDocuments',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-document-held',
    path: '/dev/screens/c-slug-record/recordDocumentHeld',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-lens-mine',
    path: '/dev/screens/c-slug-record/recordLensMine',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-lens-all',
    path: '/dev/screens/c-slug-record/recordLensAll',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-lens-no-issues',
    path: '/dev/screens/c-slug-record/recordLensNoIssues',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-depth-text-scale',
    path: '/dev/screens/c-slug-record/recordDepthTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-logged-out',
    path: '/dev/screens/c-slug-record/personRecordLoggedOut',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-not-found',
    path: '/dev/screens/c-slug-record/personRecordNotFound',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-error',
    path: '/dev/screens/c-slug-record/personRecordError',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-offline',
    path: '/dev/screens/c-slug-record/personRecordOffline',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-stale',
    path: '/dev/screens/c-slug-record/personRecordStale',
    auth: 'none',
  },
  {
    id: 'record-section-record-loading',
    path: '/dev/screens/record-section/recordLoading',
    auth: 'none',
  },
  {
    id: 'record-section-record-directed',
    path: '/dev/screens/record-section/recordDirected',
    auth: 'none',
  },
  {
    id: 'record-section-record-documents-only',
    path: '/dev/screens/record-section/recordDocumentsOnly',
    auth: 'none',
  },
  {
    id: 'record-section-record-no-recorded-votes',
    path: '/dev/screens/record-section/recordNoRecordedVotes',
    auth: 'none',
  },
  {
    id: 'record-section-record-prior-office',
    path: '/dev/screens/record-section/recordPriorOffice',
    auth: 'none',
  },
  {
    id: 'record-section-record-attendance',
    path: '/dev/screens/record-section/recordAttendance',
    auth: 'none',
  },
  {
    id: 'record-section-record-committees',
    path: '/dev/screens/record-section/recordCommittees',
    auth: 'none',
  },
  {
    id: 'record-section-record-executive-governor',
    path: '/dev/screens/record-section/recordExecutiveGovernor',
    auth: 'none',
  },
  {
    id: 'record-section-record-executive-287g',
    path: '/dev/screens/record-section/recordExecutive287g',
    auth: 'none',
  },
  {
    id: 'record-section-record-documents',
    path: '/dev/screens/record-section/recordDocuments',
    auth: 'none',
  },
  {
    id: 'record-section-record-document-held',
    path: '/dev/screens/record-section/recordDocumentHeld',
    auth: 'none',
  },
  {
    id: 'record-section-record-lens-mine',
    path: '/dev/screens/record-section/recordLensMine',
    auth: 'none',
  },
  {
    id: 'record-section-record-lens-all',
    path: '/dev/screens/record-section/recordLensAll',
    auth: 'none',
  },
  {
    id: 'record-section-record-lens-no-issues',
    path: '/dev/screens/record-section/recordLensNoIssues',
    auth: 'none',
  },
  {
    id: 'record-section-record-depth-text-scale',
    path: '/dev/screens/record-section/recordDepthTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'record-section-record-listed',
    path: '/dev/screens/record-section/recordListed',
    auth: 'none',
  },
  {
    id: 'record-section-record-too-few',
    path: '/dev/screens/record-section/recordTooFew',
    auth: 'none',
  },
  {
    id: 'record-section-record-one-or-two',
    path: '/dev/screens/record-section/recordOneOrTwo',
    auth: 'none',
  },
  {
    id: 'record-section-record-listed-only',
    path: '/dev/screens/record-section/recordListedOnly',
    auth: 'none',
  },
  {
    id: 'record-section-record-both-directions',
    path: '/dev/screens/record-section/recordBothDirections',
    auth: 'none',
  },
  {
    id: 'record-section-record-larger-bills',
    path: '/dev/screens/record-section/recordLargerBills',
    auth: 'none',
  },
  {
    id: 'record-section-record-absences',
    path: '/dev/screens/record-section/recordAbsences',
    auth: 'none',
  },
  {
    id: 'record-section-record-sponsored',
    path: '/dev/screens/record-section/recordSponsored',
    auth: 'none',
  },
  {
    id: 'record-section-record-own-words',
    path: '/dev/screens/record-section/recordOwnWords',
    auth: 'none',
  },
  {
    id: 'record-section-record-own-words-only',
    path: '/dev/screens/record-section/recordOwnWordsOnly',
    auth: 'none',
  },
  {
    id: 'record-section-record-reply',
    path: '/dev/screens/record-section/recordReply',
    auth: 'none',
  },
  {
    id: 'record-section-record-reply-owner',
    path: '/dev/screens/record-section/recordReplyOwner',
    auth: 'none',
  },
  {
    id: 'record-section-record-reply-only',
    path: '/dev/screens/record-section/recordReplyOnly',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-names',
    path: '/dev/screens/record-section/recordTopicLineNames',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-none',
    path: '/dev/screens/record-section/recordTopicLineNone',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-none-unchecked',
    path: '/dev/screens/record-section/recordTopicLineNoneUnchecked',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-under-review',
    path: '/dev/screens/record-section/recordTopicLineUnderReview',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-no-link',
    path: '/dev/screens/record-section/recordTopicLineNoLink',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-window-gap',
    path: '/dev/screens/record-section/recordTopicLineWindowGap',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-race-pending',
    path: '/dev/screens/record-section/recordTopicLineRacePending',
    auth: 'none',
  },
  {
    id: 'record-section-record-topic-line-unchecked-open',
    path: '/dev/screens/record-section/recordTopicLineUncheckedOpen',
    auth: 'none',
    prepare: (page) => page.getByTestId('record.topic-0-money-line').click(),
  },
  {
    id: 'record-section-record-topic-line-not-live',
    path: '/dev/screens/record-section/recordTopicLineNotLive',
    auth: 'none',
  },
  {
    id: 'record-section-record-candidate-topic-lines',
    path: '/dev/screens/record-section/recordCandidateTopicLines',
    auth: 'none',
  },
  {
    id: 'record-section-record-no-votes-yet',
    path: '/dev/screens/record-section/recordNoVotesYet',
    auth: 'none',
  },
  {
    id: 'record-section-record-member-incomplete',
    path: '/dev/screens/record-section/recordMemberIncomplete',
    auth: 'none',
  },
  {
    id: 'record-section-record-no-vote-data',
    path: '/dev/screens/record-section/recordNoVoteData',
    auth: 'none',
  },
  {
    id: 'record-section-record-no-covered-office',
    path: '/dev/screens/record-section/recordNoCoveredOffice',
    auth: 'none',
  },
  {
    id: 'record-section-record-family-under-review',
    path: '/dev/screens/record-section/recordFamilyUnderReview',
    auth: 'none',
  },
  {
    id: 'record-section-record-quote-under-review',
    path: '/dev/screens/record-section/recordQuoteUnderReview',
    auth: 'none',
  },
  {
    id: 'record-section-record-newer-lines',
    path: '/dev/screens/record-section/recordNewerLines',
    auth: 'none',
  },
  {
    id: 'record-section-record-long-phrases',
    path: '/dev/screens/record-section/recordLongPhrases',
    auth: 'none',
  },
  {
    id: 'record-section-record-text-scale',
    path: '/dev/screens/record-section/recordTextScale?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'record-section-record-all-unknown',
    path: '/dev/screens/record-section/recordAllUnknown',
    auth: 'none',
  },
  {
    id: 'record-section-record-reply-editing',
    path: '/dev/screens/record-section/recordReplyEditing',
    auth: 'none',
  },
  {
    id: 'record-section-record-reply-refused',
    path: '/dev/screens/record-section/recordReplyRefused',
    auth: 'none',
  },
  {
    id: 'record-section-record-quote-history-open',
    path: '/dev/screens/record-section/recordQuoteHistoryOpen',
    auth: 'none',
  },
  {
    id: 'record-section-record-report-claim',
    path: '/dev/screens/record-section/recordReportClaim',
    auth: 'none',
  },
  {
    id: 'record-section-record-error',
    path: '/dev/screens/record-section/recordError',
    auth: 'none',
  },
  {
    id: 'record-section-record-stale',
    path: '/dev/screens/record-section/recordStale',
    auth: 'none',
  },
  // One topic's votes and a measure's page.
  {
    id: 'c-slug-record-issue-record-issue-loading',
    path: '/dev/screens/c-slug-record-issue/recordIssueLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-directed',
    path: '/dev/screens/c-slug-record-issue/recordIssueDirected',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-two-bodies',
    path: '/dev/screens/c-slug-record-issue/recordIssueTwoBodies',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-local',
    path: '/dev/screens/c-slug-record-issue/recordIssueLocal',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-minutes-votes',
    path: '/dev/screens/c-slug-record-issue/recordMinutesVotes',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-legistar-votes',
    path: '/dev/screens/c-slug-record-issue/recordLegistarVotes',
    auth: 'none',
  },
  // A person's executive actions, every state of the paged list.
  {
    id: 'c-slug-record-actions-record-actions-loading',
    path: '/dev/screens/c-slug-record-actions/recordActionsLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-ready',
    path: '/dev/screens/c-slug-record-actions/recordActionsReady',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-empty',
    path: '/dev/screens/c-slug-record-actions/recordActionsEmpty',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-error',
    path: '/dev/screens/c-slug-record-actions/recordActionsError',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-offline',
    path: '/dev/screens/c-slug-record-actions/recordActionsOffline',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-not-found',
    path: '/dev/screens/c-slug-record-actions/recordActionsNotFound',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-by-issue',
    path: '/dev/screens/c-slug-record-actions/recordActionsByIssue',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-loading',
    path: '/dev/screens/c-slug-record-votes/recordVotesLoading',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-ready',
    path: '/dev/screens/c-slug-record-votes/recordVotesReady',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-council',
    path: '/dev/screens/c-slug-record-votes/recordVotesCouncil',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-worked-out',
    path: '/dev/screens/c-slug-record-votes/recordVotesWorkedOut',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-held',
    path: '/dev/screens/c-slug-record-votes/recordVotesHeld',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-from-vote',
    path: '/dev/screens/c-slug-record-votes/recordVotesFromVote',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-loading-more',
    path: '/dev/screens/c-slug-record-votes/recordVotesLoadingMore',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-more-failed',
    path: '/dev/screens/c-slug-record-votes/recordVotesMoreFailed',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-newer-lines',
    path: '/dev/screens/c-slug-record-votes/recordVotesNewerLines',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-logged-out',
    path: '/dev/screens/c-slug-record-votes/recordVotesLoggedOut',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-stale',
    path: '/dev/screens/c-slug-record-votes/recordVotesStale',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-empty',
    path: '/dev/screens/c-slug-record-votes/recordVotesEmpty',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-error',
    path: '/dev/screens/c-slug-record-votes/recordVotesError',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-offline',
    path: '/dev/screens/c-slug-record-votes/recordVotesOffline',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-not-found',
    path: '/dev/screens/c-slug-record-votes/recordVotesNotFound',
    auth: 'none',
  },
  {
    id: 'c-slug-record-votes-record-votes-ready-x130',
    path: '/dev/screens/c-slug-record-votes/recordVotesReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-votes-both',
    path: '/dev/screens/c-slug-record/recordVotesBoth',
    auth: 'none',
  },
  {
    id: 'c-slug-record-record-votes-no-topic',
    path: '/dev/screens/c-slug-record/recordVotesNoTopic',
    auth: 'none',
  },
  {
    id: 'record-section-record-votes-both',
    path: '/dev/screens/record-section/recordVotesBoth',
    auth: 'none',
  },
  {
    id: 'record-section-record-votes-no-topic',
    path: '/dev/screens/record-section/recordVotesNoTopic',
    auth: 'none',
  },
  {
    id: 'record-section-record-votes-loading',
    path: '/dev/screens/record-section/recordVotesLoading',
    auth: 'none',
  },
  {
    id: 'record-section-record-votes-failed',
    path: '/dev/screens/record-section/recordVotesFailed',
    auth: 'none',
  },
  // The directed rows with the first row's detail sheet open.
  {
    id: 'c-slug-record-issue-record-issue-directed-detail',
    path: '/dev/screens/c-slug-record-issue/recordIssueDirected',
    auth: 'none',
    prepare: (page) => page.getByTestId('record.vote-0-receipt').click(),
  },
  {
    id: 'c-slug-record-issue-record-issue-listed',
    path: '/dev/screens/c-slug-record-issue/recordIssueListed',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-procedural',
    path: '/dev/screens/c-slug-record-issue/recordIssueProcedural',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-lopsided',
    path: '/dev/screens/c-slug-record-issue/recordIssueLopsided',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-larger',
    path: '/dev/screens/c-slug-record-issue/recordIssueLarger',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-not-voting',
    path: '/dev/screens/c-slug-record-issue/recordIssueNotVoting',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-text-changed',
    path: '/dev/screens/c-slug-record-issue/recordIssueTextChanged',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-vote-under-review',
    path: '/dev/screens/c-slug-record-issue/recordIssueVoteUnderReview',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-measure-under-review',
    path: '/dev/screens/c-slug-record-issue/recordIssueMeasureUnderReview',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-no-party-tallies',
    path: '/dev/screens/c-slug-record-issue/recordIssueNoPartyTallies',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-all-unknown',
    path: '/dev/screens/c-slug-record-issue/recordIssueAllUnknown',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-empty-group',
    path: '/dev/screens/c-slug-record-issue/recordIssueEmptyGroup',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-more-failed',
    path: '/dev/screens/c-slug-record-issue/recordIssueMoreFailed',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-not-found',
    path: '/dev/screens/c-slug-record-issue/recordIssueNotFound',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-logged-out',
    path: '/dev/screens/c-slug-record-issue/recordIssueLoggedOut',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-error',
    path: '/dev/screens/c-slug-record-issue/recordIssueError',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-offline',
    path: '/dev/screens/c-slug-record-issue/recordIssueOffline',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-stale',
    path: '/dev/screens/c-slug-record-issue/recordIssueStale',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-vote-focused',
    path: '/dev/screens/c-slug-record-issue/recordIssueVoteFocused',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-report-label',
    path: '/dev/screens/c-slug-record-issue/recordIssueReportLabel',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-recently-reviewed',
    path: '/dev/screens/c-slug-record-issue/recordIssueRecentlyReviewed',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-loading',
    path: '/dev/screens/measures-slug/measureLoading',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-ready',
    path: '/dev/screens/measures-slug/measureReady',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-two-versions',
    path: '/dev/screens/measures-slug/measureTwoVersions',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-mixed',
    path: '/dev/screens/measures-slug/measureMixed',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-listed',
    path: '/dev/screens/measures-slug/measureListed',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-under-review',
    path: '/dev/screens/measures-slug/measureUnderReview',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-changed',
    path: '/dev/screens/measures-slug/measureChanged',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-no-roll-calls',
    path: '/dev/screens/measures-slug/measureNoRollCalls',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-all-unknown',
    path: '/dev/screens/measures-slug/measureAllUnknown',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-not-found',
    path: '/dev/screens/measures-slug/measureNotFound',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-logged-out',
    path: '/dev/screens/measures-slug/measureLoggedOut',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-error',
    path: '/dev/screens/measures-slug/measureError',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-offline',
    path: '/dev/screens/measures-slug/measureOffline',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-stale',
    path: '/dev/screens/measures-slug/measureStale',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-label-focused',
    path: '/dev/screens/measures-slug/measureLabelFocused',
    auth: 'none',
  },
  {
    id: 'explore-explore-loading',
    path: '/dev/screens/explore/exploreLoading',
    auth: 'none',
  },
  {
    id: 'explore-explore-grid',
    path: '/dev/screens/explore/exploreGrid',
    auth: 'none',
  },
  {
    id: 'explore-explore-grid-filtered',
    path: '/dev/screens/explore/exploreGridFiltered',
    auth: 'none',
  },
  {
    id: 'explore-explore-no-results',
    path: '/dev/screens/explore/exploreNoResults',
    auth: 'none',
  },
  {
    id: 'explore-explore-location-off',
    path: '/dev/screens/explore/exploreLocationOff',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-loading',
    path: '/dev/screens/explore/exploreMapLoading',
    auth: 'none',
  },
  {
    id: 'explore-explore-map',
    path: '/dev/screens/explore/exploreMap',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-opened-on-office',
    path: '/dev/screens/explore/exploreMapOpenedOnOffice',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-cleared-from-office',
    path: '/dev/screens/explore/exploreMapClearedFromOffice',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-store',
    path: '/dev/screens/explore/exploreMapStore',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-selected',
    path: '/dev/screens/explore/exploreMapSelected',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-sheet-loading',
    path: '/dev/screens/explore/exploreMapSheetLoading',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-sheet-empty',
    path: '/dev/screens/explore/exploreMapSheetEmpty',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-sheet-too-large',
    path: '/dev/screens/explore/exploreMapSheetTooLarge',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-sheet-more-failed',
    path: '/dev/screens/explore/exploreMapSheetMoreFailed',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-offline',
    path: '/dev/screens/explore/exploreMapOffline',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-zoom-in',
    path: '/dev/screens/explore/exploreMapZoomIn',
    auth: 'none',
  },
  {
    id: 'explore-explore-level-state',
    path: '/dev/screens/explore/exploreLevelState',
    auth: 'none',
  },
  {
    id: 'explore-explore-level-county-sheet',
    path: '/dev/screens/explore/exploreLevelCountySheet',
    auth: 'none',
  },
  {
    id: 'explore-explore-level-sheet-empty',
    path: '/dev/screens/explore/exploreLevelSheetEmpty',
    auth: 'none',
  },
  {
    id: 'explore-explore-level-empty',
    path: '/dev/screens/explore/exploreLevelEmpty',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-unsupported',
    path: '/dev/screens/explore/exploreMapUnsupported',
    auth: 'none',
  },
  {
    id: 'explore-explore-map-error',
    path: '/dev/screens/explore/exploreMapError',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-denied',
    path: '/dev/screens/explore/exploreNearMeDenied',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-blocked',
    path: '/dev/screens/explore/exploreNearMeBlocked',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-services-off',
    path: '/dev/screens/explore/exploreNearMeServicesOff',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-failed',
    path: '/dev/screens/explore/exploreNearMeFailed',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-outside',
    path: '/dev/screens/explore/exploreNearMeOutside',
    auth: 'none',
  },
  {
    id: 'explore-explore-near-me-not-covered',
    path: '/dev/screens/explore/exploreNearMeNotCovered',
    auth: 'none',
  },
  {
    id: 'explore-explore-search',
    path: '/dev/screens/explore/exploreSearch',
    auth: 'none',
  },
  {
    id: 'explore-explore-search-empty',
    path: '/dev/screens/explore/exploreSearchEmpty',
    auth: 'none',
  },
  {
    id: 'explore-explore-search-loading',
    path: '/dev/screens/explore/exploreSearchLoading',
    auth: 'none',
  },
  {
    id: 'explore-explore-filters-open',
    path: '/dev/screens/explore/exploreFiltersOpen',
    auth: 'none',
  },
  {
    id: 'explore-explore-all-unknown',
    path: '/dev/screens/explore/exploreAllUnknown',
    auth: 'none',
  },
  {
    id: 'explore-explore-long-text',
    path: '/dev/screens/explore/exploreLongText',
    auth: 'none',
  },
  {
    id: 'explore-explore-error',
    path: '/dev/screens/explore/exploreError',
    auth: 'none',
  },
  {
    id: 'explore-explore-offline',
    path: '/dev/screens/explore/exploreOffline',
    auth: 'none',
  },
  {
    id: 'explore-explore-stale',
    path: '/dev/screens/explore/exploreStale',
    auth: 'none',
  },
  // The counted heading, the filters in force, the limits, and a person with no account.
  {
    id: 'explore-explore-grid-counted',
    path: '/dev/screens/explore/exploreGridCounted',
    auth: 'none',
  },
  {
    id: 'explore-explore-filters-set',
    path: '/dev/screens/explore/exploreFiltersSet',
    auth: 'none',
  },
  {
    id: 'explore-explore-rate-limited',
    path: '/dev/screens/explore/exploreRateLimited',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor',
    path: '/dev/screens/explore/exploreVisitor',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor-zip',
    path: '/dev/screens/explore/exploreVisitorZip',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor-zip-unknown',
    path: '/dev/screens/explore/exploreVisitorZipUnknown',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor-zip-failed',
    path: '/dev/screens/explore/exploreVisitorZipFailed',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor-list-end',
    path: '/dev/screens/explore/exploreVisitorListEnd',
    auth: 'none',
  },
  {
    id: 'explore-explore-visitor-daily-limit',
    path: '/dev/screens/explore/exploreVisitorDailyLimit',
    auth: 'none',
  },
  {
    id: 'explore-explore-daily-limit',
    path: '/dev/screens/explore/exploreDailyLimit',
    auth: 'none',
  },
  // The live screen on the running stack, for the design review: the grid, the map once it has
  // drawn, and the map with a county selected and its sheet open.
  { id: 'explore-live-grid', path: '/explore', auth: 'user' },
  { id: 'explore-live-map', path: '/explore?view=map', auth: 'user', prepare: exploreMapReady },
  {
    id: 'explore-live-map-selected',
    path: '/explore?view=map',
    auth: 'user',
    prepare: exploreMapCountySelected,
  },
  // The live Home feed on the running stack, at its first new-filing card. Its day counts depend on
  // today.
  { id: 'home-new-filing-live', path: '/', auth: 'user', prepare: scrollToNewFilingCard },
  // An unknown pair renders the not-found content.
  { id: 'dev-screens-unknown-pair', path: '/dev/screens/none/none', auth: 'none' },
  // The design review's 130% text size.
  {
    id: 'not-found-not-found-default-x130',
    path: '/dev/screens/not-found/notFoundDefault?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'system-update-update-with-store-x130',
    path: '/dev/screens/system-update/updateWithStore?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'root-layout-root-signed-in-long-text-x130',
    path: '/dev/screens/root-layout/rootSignedInLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'system-error-system-error-x130',
    path: '/dev/screens/system-error/systemError?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'system-adults-only-adults-only-x130',
    path: '/dev/screens/system-adults-only/adultsOnly?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'system-agreements-agreements-terms-x130',
    path: '/dev/screens/system-agreements/agreementsTerms?textScale=1.3',
    auth: 'none',
    prepare: agreementsSheetAtRest,
  },
  {
    id: 'system-suspended-suspended-content-policy-x130',
    path: '/dev/screens/system-suspended/suspendedContentPolicy?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'system-unavailable-in-state-state-unavailable-named-x130',
    path: '/dev/screens/system-unavailable-in-state/stateUnavailableNamed?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'onboarding-issues-issues-five-x130',
    path: '/dev/screens/onboarding-issues/issuesFive?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-long-text-x130',
    path: '/dev/screens/onboarding-handle/handleLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'onboarding-photo-photo-ready-x130',
    path: '/dev/screens/onboarding-photo/photoReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'welcome-welcome-default-x130',
    path: '/dev/screens/welcome/welcomeDefault?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-long-text-x130',
    path: '/dev/screens/sign-in/signInLongText?textScale=1.3',
    auth: 'none',
    prepare: atFixtureTime,
  },
  {
    id: 'sign-in-reauth-reauth-long-text-x130',
    path: '/dev/screens/sign-in-reauth/reauthLongText?textScale=1.3',
    auth: 'none',
    prepare: reauthCodeAtRest,
  },
  {
    id: 'home-home-long-text-x130',
    path: '/dev/screens/home/homeLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-settings-default-x130',
    path: '/dev/screens/settings/settingsDefault?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-long-text-x130',
    path: '/dev/screens/settings-profile/profileEditLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-issues-settings-issues-five-x130',
    path: '/dev/screens/settings-issues/settingsIssuesFive?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-account-account-long-text-x130',
    path: '/dev/screens/settings-account/accountLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-appearance-appearance-system-x130',
    path: '/dev/screens/settings-appearance/appearanceSystem?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-m1-x130',
    path: '/dev/screens/settings-privacy/privacyM1?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-export-export-none-x130',
    path: '/dev/screens/settings-export/exportNone?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-delete-account-delete-long-text-x130',
    path: '/dev/screens/settings-delete-account/deleteLongText?textScale=1.3',
    auth: 'none',
    prepare: deleteDialogAtRest,
  },
  {
    id: 'onboarding-location-location-long-text-x130',
    path: '/dev/screens/onboarding-location/locationLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'onboarding-reveal-reveal-long-text-x130',
    path: '/dev/screens/onboarding-reveal/revealLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-location-settings-location-long-text-x130',
    path: '/dev/screens/settings-location/settingsLocationLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'activity-activity-long-text-x130',
    path: '/dev/screens/activity/activityLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-long-text-x130',
    path: '/dev/screens/profile/ownProfileLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-notifications-notifications-default-x130',
    path: '/dev/screens/settings-notifications/notificationsDefault?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-calendar-calendar-off-x130',
    path: '/dev/screens/settings-calendar/calendarOff?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-long-text-x130',
    path: '/dev/screens/settings-blocked/blockedLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'how-we-count-how-we-count-money-x130',
    path: '/dev/screens/how-we-count/howWeCountMoney?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'corrections-corrections-list-x130',
    path: '/dev/screens/corrections/correctionsList?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-long-names-x130',
    path: '/dev/screens/funding-section/fundingLongNames?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-depth',
    path: '/dev/screens/funding-section/fundingDepth',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-campaign-money',
    path: '/dev/screens/funding-section/fundingCampaignMoney',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-campaign-totals',
    path: '/dev/screens/funding-section/fundingCampaignTotals',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-campaigns-together',
    path: '/dev/screens/funding-section/fundingSeveralCampaigns',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-earlier-agrees',
    path: '/dev/screens/funding-section/fundingEarlierAgrees',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-few-givers',
    path: '/dev/screens/funding-section/fundingFewGivers',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-history',
    path: '/dev/screens/funding-section/fundingHistory',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-report',
    path: '/dev/screens/funding-section/fundingNoReport',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-no-report-exempt',
    path: '/dev/screens/funding-section/fundingNoReportExempt',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-four-years',
    path: '/dev/screens/funding-section/fundingFourYears',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-earlier-period',
    path: '/dev/screens/funding-section/fundingEarlierPeriod',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-odd-years',
    path: '/dev/screens/funding-section/fundingOddYears',
    auth: 'none',
  },
  {
    id: 'funding-section-funding-older-server',
    path: '/dev/screens/funding-section/fundingOlderServer',
    auth: 'none',
  },
  {
    id: 'c-slug-funding-person-funding-ready-x130',
    path: '/dev/screens/c-slug-funding/personFundingReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'committees-id-committee-ready-x130',
    path: '/dev/screens/committees-id/committeeReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'record-section-record-directed-x130',
    path: '/dev/screens/record-section/recordDirected?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'record-section-record-prior-office-only',
    path: '/dev/screens/record-section/recordPriorOfficeOnly',
    auth: 'none',
  },
  {
    id: 'c-slug-record-person-record-ready-x130',
    path: '/dev/screens/c-slug-record/personRecordReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-record-actions-record-actions-ready-x130',
    path: '/dev/screens/c-slug-record-actions/recordActionsReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-record-issue-record-issue-directed-x130',
    path: '/dev/screens/c-slug-record-issue/recordIssueDirected?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'measures-slug-measure-ready-x130',
    path: '/dev/screens/measures-slug/measureReady?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'c-slug-person-long-text-x130',
    path: '/dev/screens/c-slug/personLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'landing-landing-long-text-x130',
    path: '/dev/screens/landing/landingLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'nudges-nudge-after-run-x130',
    path: '/dev/screens/nudges/nudgeAfterRun?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'explore-explore-long-text-x130',
    path: '/dev/screens/explore/exploreLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'office-slug-run-run-plan-long-text-x130',
    path: '/dev/screens/office-slug-run/runPlanLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'u-handle-user-long-text-x130',
    path: '/dev/screens/u-handle/userLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'dev-safety-report-choosing-post-x130',
    path: '/dev/screens/dev-safety/reportChoosingPost?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'office-slug-office-long-name-x130',
    path: '/dev/screens/office-slug/officeLongName?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'settings-about-about-m1-x130',
    path: '/dev/screens/settings-about/aboutM1?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'create-create-long-text-x130',
    path: '/dev/screens/create/createLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'p-id-post-long-text-x130',
    path: '/dev/screens/p-id/postLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-inbox-long-text-x130',
    path: '/dev/screens/messages/inboxLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-long-text-x130',
    path: '/dev/screens/messages-requests/requestsLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-room-long-text-x130',
    path: '/dev/screens/messages-room/roomLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-chosen-x130',
    path: '/dev/screens/messages-new/newChatChosen?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-group-x130',
    path: '/dev/screens/messages-group/group?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-long-text-x130',
    path: '/dev/screens/messages-id/threadLongText?textScale=1.3',
    auth: 'none',
  },
  {
    id: 'messages-split-inbox-expanded-x130',
    path: '/dev/screens/messages-split/inboxExpanded?textScale=1.3',
    auth: 'none',
  },
  // The social screens.
  // SCR-create: how a post begins, its slides, the details, and every refusal before upload.
  { id: 'create-create-start', path: '/dev/screens/create/createStart', auth: 'none' },
  { id: 'create-create-start-dialog', path: '/dev/screens/create/createStartDialog', auth: 'none' },
  {
    id: 'create-create-start-dragging',
    path: '/dev/screens/create/createStartDragging',
    auth: 'none',
  },
  { id: 'create-create-picking', path: '/dev/screens/create/createPicking', auth: 'none' },
  { id: 'create-create-text-new', path: '/dev/screens/create/createTextNew', auth: 'none' },
  { id: 'create-create-text-idle', path: '/dev/screens/create/createTextIdle', auth: 'none' },
  {
    id: 'create-create-text-selected',
    path: '/dev/screens/create/createTextSelected',
    auth: 'none',
  },
  { id: 'create-create-text-typing', path: '/dev/screens/create/createTextTyping', auth: 'none' },
  { id: 'create-create-text-snapped', path: '/dev/screens/create/createTextSnapped', auth: 'none' },
  { id: 'create-create-turning', path: '/dev/screens/create/createTurning', auth: 'none' },
  { id: 'create-create-bin', path: '/dev/screens/create/createBin', auth: 'none' },
  { id: 'create-create-stickers', path: '/dev/screens/create/createStickers', auth: 'none' },
  {
    id: 'create-create-sticker-selected',
    path: '/dev/screens/create/createStickerSelected',
    auth: 'none',
  },
  {
    id: 'create-create-sticker-tray',
    path: '/dev/screens/create/createStickerTray',
    auth: 'none',
  },
  {
    id: 'create-create-text-position',
    path: '/dev/screens/create/createTextPosition',
    auth: 'none',
  },
  { id: 'create-create-text-long', path: '/dev/screens/create/createTextLong', auth: 'none' },
  { id: 'create-create-text-edge', path: '/dev/screens/create/createTextEdge', auth: 'none' },
  { id: 'create-create-text-full', path: '/dev/screens/create/createTextFull', auth: 'none' },
  { id: 'create-create-box-limit', path: '/dev/screens/create/createBoxLimit', auth: 'none' },
  {
    id: 'create-create-empty-slide-notice',
    path: '/dev/screens/create/createEmptySlideNotice',
    auth: 'none',
  },
  {
    id: 'create-create-text-removed-toast',
    path: '/dev/screens/create/createTextRemovedToast',
    auth: 'none',
  },
  { id: 'create-create-photo-one', path: '/dev/screens/create/createPhotoOne', auth: 'none' },
  { id: 'create-create-photo-many', path: '/dev/screens/create/createPhotoMany', auth: 'none' },
  {
    id: 'create-create-strip-dragging',
    path: '/dev/screens/create/createStripDragging',
    auth: 'none',
  },
  { id: 'create-create-strip-full', path: '/dev/screens/create/createStripFull', auth: 'none' },
  { id: 'create-create-photo-text', path: '/dev/screens/create/createPhotoText', auth: 'none' },
  { id: 'create-create-square', path: '/dev/screens/create/createSquare', auth: 'none' },
  { id: 'create-create-preparing', path: '/dev/screens/create/createPreparing', auth: 'none' },
  { id: 'create-create-details', path: '/dev/screens/create/createDetails', auth: 'none' },
  {
    id: 'create-create-details-video',
    path: '/dev/screens/create/createDetailsVideo',
    auth: 'none',
  },
  { id: 'create-create-details-tags', path: '/dev/screens/create/createDetailsTags', auth: 'none' },
  { id: 'create-create-tag-picker', path: '/dev/screens/create/createTagPicker', auth: 'none' },
  {
    id: 'create-create-tag-picker-people',
    path: '/dev/screens/create/createTagPickerPeople',
    auth: 'none',
  },
  {
    id: 'create-create-tag-picker-person-chosen',
    path: '/dev/screens/create/createTagPickerPersonChosen',
    auth: 'none',
  },
  {
    id: 'create-create-tag-picker-loading',
    path: '/dev/screens/create/createTagPickerLoading',
    auth: 'none',
  },
  {
    id: 'create-create-tag-picker-empty',
    path: '/dev/screens/create/createTagPickerEmpty',
    auth: 'none',
  },
  { id: 'create-create-tag-limit', path: '/dev/screens/create/createTagLimit', auth: 'none' },
  { id: 'create-create-all-unknown', path: '/dev/screens/create/createAllUnknown', auth: 'none' },
  { id: 'create-create-long-text', path: '/dev/screens/create/createLongText', auth: 'none' },
  {
    id: 'create-create-details-long-caption',
    path: '/dev/screens/create/createDetailsLongCaption',
    auth: 'none',
  },
  { id: 'create-create-paused', path: '/dev/screens/create/createPaused', auth: 'none' },
  {
    id: 'create-create-web-video-paused',
    path: '/dev/screens/create/createWebVideoPaused',
    auth: 'none',
  },
  { id: 'create-create-upload-busy', path: '/dev/screens/create/createUploadBusy', auth: 'none' },
  { id: 'create-create-discard', path: '/dev/screens/create/createDiscard', auth: 'none' },
  {
    id: 'create-create-dialog-details',
    path: '/dev/screens/create/createDialogDetails',
    auth: 'none',
  },
  {
    id: 'create-create-failed-too-many-photos',
    path: '/dev/screens/create/createFailedTooManyPhotos',
    auth: 'none',
  },
  {
    id: 'create-create-failed-photos-or-video',
    path: '/dev/screens/create/createFailedPhotosOrVideo',
    auth: 'none',
  },
  {
    id: 'create-create-failed-photos-blocked',
    path: '/dev/screens/create/createFailedPhotosBlocked',
    auth: 'none',
  },
  {
    id: 'create-create-failed-camera-denied',
    path: '/dev/screens/create/createFailedCameraDenied',
    auth: 'none',
  },
  {
    id: 'create-create-failed-camera-blocked',
    path: '/dev/screens/create/createFailedCameraBlocked',
    auth: 'none',
  },
  {
    id: 'create-create-failed-camera-failed',
    path: '/dev/screens/create/createFailedCameraFailed',
    auth: 'none',
  },
  {
    id: 'create-create-failed-unsupported-format',
    path: '/dev/screens/create/createFailedUnsupportedFormat',
    auth: 'none',
  },
  {
    id: 'create-create-failed-photo-too-large',
    path: '/dev/screens/create/createFailedPhotoTooLarge',
    auth: 'none',
  },
  {
    id: 'create-create-failed-video-too-long',
    path: '/dev/screens/create/createFailedVideoTooLong',
    auth: 'none',
  },
  {
    id: 'create-create-failed-prepare-failed',
    path: '/dev/screens/create/createFailedPrepareFailed',
    auth: 'none',
  },
  {
    id: 'create-create-failed-links-not-allowed',
    path: '/dev/screens/create/createFailedLinksNotAllowed',
    auth: 'none',
  },
  {
    id: 'create-create-failed-account-suspended',
    path: '/dev/screens/create/createFailedAccountSuspended',
    auth: 'none',
  },
  // Home's upload row and the viewer's new posts.
  { id: 'home-upload-preparing', path: '/dev/screens/home/uploadPreparing', auth: 'none' },
  { id: 'home-upload-progress', path: '/dev/screens/home/uploadProgress', auth: 'none' },
  { id: 'home-upload-finishing', path: '/dev/screens/home/uploadFinishing', auth: 'none' },
  { id: 'home-upload-failed', path: '/dev/screens/home/uploadFailed', auth: 'none' },
  { id: 'home-upload-refused', path: '/dev/screens/home/uploadRefused', auth: 'none' },
  { id: 'home-post-processing', path: '/dev/screens/home/postProcessing', auth: 'none' },
  { id: 'home-post-held', path: '/dev/screens/home/postHeld', auth: 'none' },
  { id: 'home-post-failed', path: '/dev/screens/home/postFailed', auth: 'none' },
  {
    id: 'home-home-messages-unread',
    path: '/dev/screens/home/homeMessagesUnread',
    auth: 'none',
  },
  {
    id: 'home-home-messages-unread-capped',
    path: '/dev/screens/home/homeMessagesUnreadCapped',
    auth: 'none',
  },
  {
    id: 'home-home-reposted-by-viewer',
    path: '/dev/screens/home/homeRepostedByViewer',
    auth: 'none',
  },
  {
    id: 'home-home-repost-dialog',
    path: '/dev/screens/home/homeRepostDialog',
    auth: 'none',
  },
  {
    id: 'home-home-repost-dialog-sending',
    path: '/dev/screens/home/homeRepostDialogSending',
    auth: 'none',
  },
  {
    id: 'home-home-repost-dialog-error',
    path: '/dev/screens/home/homeRepostDialogError',
    auth: 'none',
  },
  {
    id: 'home-home-office-share-dialog',
    path: '/dev/screens/home/homeOfficeShareDialog',
    auth: 'none',
  },
  {
    id: 'home-home-share-menu-post',
    path: '/dev/screens/home/homeShareMenuPost',
    auth: 'none',
  },
  {
    id: 'home-home-share-menu-office',
    path: '/dev/screens/home/homeShareMenuOffice',
    auth: 'none',
  },
  {
    id: 'home-home-feed-office-suggestion',
    path: '/dev/screens/home/homeFeedOfficeSuggestion',
    auth: 'none',
  },
  {
    id: 'home-home-expanded-aside-office',
    path: '/dev/screens/home/homeExpandedAsideOffice',
    auth: 'none',
  },
  // SCR-p-id: the post page, its dialog form and its overlays.
  { id: 'p-id-post-loading', path: '/dev/screens/p-id/postLoading', auth: 'none' },
  { id: 'p-id-post-photo', path: '/dev/screens/p-id/postPhoto', auth: 'none' },
  { id: 'p-id-post-carousel', path: '/dev/screens/p-id/postCarousel', auth: 'none' },
  { id: 'p-id-post-video', path: '/dev/screens/p-id/postVideo', auth: 'none' },
  { id: 'p-id-post-square', path: '/dev/screens/p-id/postSquare', auth: 'none' },
  { id: 'p-id-post-processing', path: '/dev/screens/p-id/postProcessing', auth: 'none' },
  { id: 'p-id-post-held', path: '/dev/screens/p-id/postHeld', auth: 'none' },
  { id: 'p-id-post-removed', path: '/dev/screens/p-id/postRemoved', auth: 'none' },
  { id: 'p-id-post-failed', path: '/dev/screens/p-id/postFailed', auth: 'none' },
  { id: 'p-id-post-no-comments', path: '/dev/screens/p-id/postNoComments', auth: 'none' },
  { id: 'p-id-post-comments', path: '/dev/screens/p-id/postComments', auth: 'none' },
  { id: 'p-id-post-replies', path: '/dev/screens/p-id/postReplies', auth: 'none' },
  { id: 'p-id-post-comment-pending', path: '/dev/screens/p-id/postCommentPending', auth: 'none' },
  { id: 'p-id-post-comment-held', path: '/dev/screens/p-id/postCommentHeld', auth: 'none' },
  { id: 'p-id-post-composer-error', path: '/dev/screens/p-id/postComposerError', auth: 'none' },
  { id: 'p-id-post-replying', path: '/dev/screens/p-id/postReplying', auth: 'none' },
  { id: 'p-id-post-signed-out', path: '/dev/screens/p-id/postSignedOut', auth: 'none' },
  { id: 'p-id-post-dialog', path: '/dev/screens/p-id/postDialog', auth: 'none' },
  { id: 'p-id-post-not-found', path: '/dev/screens/p-id/postNotFound', auth: 'none' },
  { id: 'p-id-post-error', path: '/dev/screens/p-id/postError', auth: 'none' },
  { id: 'p-id-post-offline', path: '/dev/screens/p-id/postOffline', auth: 'none' },
  { id: 'p-id-post-stale', path: '/dev/screens/p-id/postStale', auth: 'none' },
  { id: 'p-id-post-report-sheet', path: '/dev/screens/p-id/postReportSheet', auth: 'none' },
  { id: 'p-id-post-report-sent', path: '/dev/screens/p-id/postReportSent', auth: 'none' },
  { id: 'p-id-post-block-dialog', path: '/dev/screens/p-id/postBlockDialog', auth: 'none' },
  { id: 'p-id-post-delete-confirm', path: '/dev/screens/p-id/postDeleteConfirm', auth: 'none' },
  { id: 'p-id-post-share-menu', path: '/dev/screens/p-id/postShareMenu', auth: 'none' },
  {
    id: 'p-id-post-repost-dialog',
    path: '/dev/screens/p-id/postRepostDialog',
    auth: 'none',
  },
  {
    id: 'p-id-post-reposted',
    path: '/dev/screens/p-id/postReposted',
    auth: 'none',
  },
  {
    id: 'p-id-post-repost-error',
    path: '/dev/screens/p-id/postRepostError',
    auth: 'none',
  },
  { id: 'p-id-post-long-caption', path: '/dev/screens/p-id/postLongCaption', auth: 'none' },
  { id: 'p-id-post-long-text', path: '/dev/screens/p-id/postLongText', auth: 'none' },
  // Every state of the share window over a plain page, and what was shared where it is read.
  { id: 'dev-share-office', path: '/dev/screens/dev-share/shareOffice', auth: 'none' },
  { id: 'dev-share-person', path: '/dev/screens/dev-share/sharePerson', auth: 'none' },
  { id: 'dev-share-vote', path: '/dev/screens/dev-share/shareVote', auth: 'none' },
  { id: 'dev-share-money', path: '/dev/screens/dev-share/shareMoney', auth: 'none' },
  { id: 'dev-share-with-words', path: '/dev/screens/dev-share/shareWithWords', auth: 'none' },
  { id: 'dev-share-sending', path: '/dev/screens/dev-share/shareSending', auth: 'none' },
  { id: 'dev-share-earlier', path: '/dev/screens/dev-share/shareEarlier', auth: 'none' },
  { id: 'dev-share-replaces', path: '/dev/screens/dev-share/shareReplaces', auth: 'none' },
  { id: 'dev-share-other-words', path: '/dev/screens/dev-share/shareOtherWords', auth: 'none' },
  { id: 'dev-share-long-words', path: '/dev/screens/dev-share/shareLongWords', auth: 'none' },
  { id: 'dev-share-under-review', path: '/dev/screens/dev-share/shareUnderReview', auth: 'none' },
  { id: 'dev-share-not-shareable', path: '/dev/screens/dev-share/shareNotShareable', auth: 'none' },
  { id: 'dev-share-not-found', path: '/dev/screens/dev-share/shareNotFound', auth: 'none' },
  { id: 'dev-share-paused', path: '/dev/screens/dev-share/sharePaused', auth: 'none' },
  { id: 'dev-share-offline', path: '/dev/screens/dev-share/shareOffline', auth: 'none' },
  { id: 'dev-share-unknown', path: '/dev/screens/dev-share/shareUnknown', auth: 'none' },
  { id: 'dev-share-failed', path: '/dev/screens/dev-share/shareFailed', auth: 'none' },
  { id: 'dev-share-loading', path: '/dev/screens/dev-share/shareLoading', auth: 'none' },
  { id: 'dev-share-card-failed', path: '/dev/screens/dev-share/shareCardFailed', auth: 'none' },
  { id: 'dev-share-visitor', path: '/dev/screens/dev-share/shareVisitor', auth: 'none' },
  { id: 'dev-share-account', path: '/dev/screens/dev-share/shareAccount', auth: 'none' },
  { id: 'dev-share-closed', path: '/dev/screens/dev-share/shareClosed', auth: 'none' },
  { id: 'dev-share-phone-app', path: '/dev/screens/dev-share/sharePhoneApp', auth: 'none' },
  {
    id: 'dev-share-replaces-x130',
    path: '/dev/screens/dev-share/shareReplaces?textScale=1.3',
    auth: 'none',
  },
  { id: 'home-home-shares', path: '/dev/screens/home/homeShares', auth: 'none' },
  { id: 'p-id-post-shared', path: '/dev/screens/p-id/postShared', auth: 'none' },
  { id: 'p-id-post-shared-held', path: '/dev/screens/p-id/postSharedHeld', auth: 'none' },
  { id: 'u-handle-user-shares', path: '/dev/screens/u-handle/userShares', auth: 'none' },
  { id: 'messages-id-thread-shares', path: '/dev/screens/messages-id/threadShares', auth: 'none' },
  // The report sheet, the block dialog and the share menu, one state of a flow in each.
  { id: 'dev-safety-report-closed', path: '/dev/screens/dev-safety/reportClosed', auth: 'none' },
  {
    id: 'dev-safety-report-choosing-post',
    path: '/dev/screens/dev-safety/reportChoosingPost',
    auth: 'none',
  },
  {
    id: 'dev-safety-report-choosing-comment',
    path: '/dev/screens/dev-safety/reportChoosingComment',
    auth: 'none',
  },
  {
    id: 'dev-safety-report-choosing-user',
    path: '/dev/screens/dev-safety/reportChoosingUser',
    auth: 'none',
  },
  {
    id: 'dev-safety-report-choosing-person',
    path: '/dev/screens/dev-safety/reportChoosingPerson',
    auth: 'none',
  },
  {
    id: 'dev-safety-report-choosing-declaration',
    path: '/dev/screens/dev-safety/reportChoosingDeclaration',
    auth: 'none',
  },
  { id: 'dev-safety-report-sending', path: '/dev/screens/dev-safety/reportSending', auth: 'none' },
  { id: 'dev-safety-report-sent', path: '/dev/screens/dev-safety/reportSent', auth: 'none' },
  { id: 'dev-safety-report-error', path: '/dev/screens/dev-safety/reportError', auth: 'none' },
  {
    id: 'dev-safety-report-rate-limited',
    path: '/dev/screens/dev-safety/reportRateLimited',
    auth: 'none',
  },
  { id: 'dev-safety-block-closed', path: '/dev/screens/dev-safety/blockClosed', auth: 'none' },
  { id: 'dev-safety-block-open', path: '/dev/screens/dev-safety/blockOpen', auth: 'none' },
  { id: 'dev-safety-block-sending', path: '/dev/screens/dev-safety/blockSending', auth: 'none' },
  { id: 'dev-safety-block-error', path: '/dev/screens/dev-safety/blockError', auth: 'none' },
  { id: 'dev-safety-block-done', path: '/dev/screens/dev-safety/blockDone', auth: 'none' },
  { id: 'dev-safety-share-closed', path: '/dev/screens/dev-safety/shareClosed', auth: 'none' },
  {
    id: 'dev-safety-share-open-phone',
    path: '/dev/screens/dev-safety/shareOpenPhone',
    auth: 'none',
  },
  { id: 'dev-safety-share-open-web', path: '/dev/screens/dev-safety/shareOpenWeb', auth: 'none' },
  {
    id: 'dev-safety-share-open-copy-only',
    path: '/dev/screens/dev-safety/shareOpenCopyOnly',
    auth: 'none',
  },
  { id: 'dev-safety-share-copied', path: '/dev/screens/dev-safety/shareCopied', auth: 'none' },
  { id: 'dev-safety-share-failed', path: '/dev/screens/dev-safety/shareFailed', auth: 'none' },
  // SCR-u-handle: another user's profile, its lists and its overlays.
  { id: 'u-handle-user-loading', path: '/dev/screens/u-handle/userLoading', auth: 'none' },
  { id: 'u-handle-user-default', path: '/dev/screens/u-handle/userDefault', auth: 'none' },
  { id: 'u-handle-user-running', path: '/dev/screens/u-handle/userRunning', auth: 'none' },
  {
    id: 'u-handle-user-all-unknown',
    path: '/dev/screens/u-handle/userAllUnknown',
    auth: 'none',
  },
  { id: 'u-handle-user-own', path: '/dev/screens/u-handle/userOwn', auth: 'none' },
  { id: 'u-handle-user-blocked', path: '/dev/screens/u-handle/userBlocked', auth: 'none' },
  { id: 'u-handle-user-no-posts', path: '/dev/screens/u-handle/userNoPosts', auth: 'none' },
  { id: 'u-handle-user-not-found', path: '/dev/screens/u-handle/userNotFound', auth: 'none' },
  { id: 'u-handle-user-followers', path: '/dev/screens/u-handle/userFollowers', auth: 'none' },
  {
    id: 'u-handle-user-followers-capped',
    path: '/dev/screens/u-handle/userFollowersCapped',
    auth: 'none',
  },
  {
    id: 'u-handle-user-followers-empty',
    path: '/dev/screens/u-handle/userFollowersEmpty',
    auth: 'none',
  },
  { id: 'u-handle-user-following', path: '/dev/screens/u-handle/userFollowing', auth: 'none' },
  {
    id: 'u-handle-user-following-owner',
    path: '/dev/screens/u-handle/userFollowingOwner',
    auth: 'none',
  },
  { id: 'u-handle-user-signed-out', path: '/dev/screens/u-handle/userSignedOut', auth: 'none' },
  { id: 'u-handle-user-logged-out', path: '/dev/screens/u-handle/userLoggedOut', auth: 'none' },
  { id: 'u-handle-user-report-open', path: '/dev/screens/u-handle/userReportOpen', auth: 'none' },
  {
    id: 'u-handle-user-report-sending',
    path: '/dev/screens/u-handle/userReportSending',
    auth: 'none',
  },
  { id: 'u-handle-user-report-sent', path: '/dev/screens/u-handle/userReportSent', auth: 'none' },
  {
    id: 'u-handle-user-report-rate-limited',
    path: '/dev/screens/u-handle/userReportRateLimited',
    auth: 'none',
  },
  { id: 'u-handle-user-block-open', path: '/dev/screens/u-handle/userBlockOpen', auth: 'none' },
  {
    id: 'u-handle-user-block-sending',
    path: '/dev/screens/u-handle/userBlockSending',
    auth: 'none',
  },
  { id: 'u-handle-user-block-error', path: '/dev/screens/u-handle/userBlockError', auth: 'none' },
  { id: 'u-handle-user-share-menu', path: '/dev/screens/u-handle/userShareMenu', auth: 'none' },
  {
    id: 'u-handle-user-can-message',
    path: '/dev/screens/u-handle/userCanMessage',
    auth: 'none',
  },
  { id: 'u-handle-user-error', path: '/dev/screens/u-handle/userError', auth: 'none' },
  { id: 'u-handle-user-offline', path: '/dev/screens/u-handle/userOffline', auth: 'none' },
  { id: 'u-handle-user-stale', path: '/dev/screens/u-handle/userStale', auth: 'none' },
  { id: 'u-handle-user-long-text', path: '/dev/screens/u-handle/userLongText', auth: 'none' },
  // The viewer's own profile with posts.
  { id: 'profile-own-profile-posts', path: '/dev/screens/profile/ownProfilePosts', auth: 'none' },
  {
    id: 'profile-own-profile-posts-empty',
    path: '/dev/screens/profile/ownProfilePostsEmpty',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-bio-held',
    path: '/dev/screens/profile/ownProfileBioHeld',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-followers',
    path: '/dev/screens/profile/ownProfileFollowers',
    auth: 'none',
  },
  // An officeholder's posts and overlays.
  { id: 'c-slug-person-posts', path: '/dev/screens/c-slug/personPosts', auth: 'none' },
  { id: 'c-slug-person-no-posts', path: '/dev/screens/c-slug/personNoPosts', auth: 'none' },
  { id: 'c-slug-person-report-sheet', path: '/dev/screens/c-slug/personReportSheet', auth: 'none' },
  { id: 'c-slug-person-share-menu', path: '/dev/screens/c-slug/personShareMenu', auth: 'none' },
  // The Message slot of the actions.
  { id: 'c-slug-person-message', path: '/dev/screens/c-slug/personMessage', auth: 'none' },
  // Blocked accounts.
  {
    id: 'settings-blocked-blocked-list',
    path: '/dev/screens/settings-blocked/blockedList',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-long-text',
    path: '/dev/screens/settings-blocked/blockedLongText',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-empty',
    path: '/dev/screens/settings-blocked/blockedEmpty',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-unblocking',
    path: '/dev/screens/settings-blocked/blockedUnblocking',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-loading',
    path: '/dev/screens/settings-blocked/blockedLoading',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-error',
    path: '/dev/screens/settings-blocked/blockedError',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-offline',
    path: '/dev/screens/settings-blocked/blockedOffline',
    auth: 'none',
  },
  {
    id: 'settings-blocked-blocked-stale',
    path: '/dev/screens/settings-blocked/blockedStale',
    auth: 'none',
  },
  // Who can tag me.
  {
    id: 'settings-privacy-privacy-tags',
    path: '/dev/screens/settings-privacy/privacyTags',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-tags-saving',
    path: '/dev/screens/settings-privacy/privacyTagsSaving',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-save-failed',
    path: '/dev/screens/settings-privacy/privacySaveFailed',
    auth: 'none',
  },
  // Personalize my feed.
  {
    id: 'settings-privacy-privacy-personalize-off',
    path: '/dev/screens/settings-privacy/privacyPersonalizeOff',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-personalize-saving',
    path: '/dev/screens/settings-privacy/privacyPersonalizeSaving',
    auth: 'none',
  },
  // Who can message me, with every control.
  {
    id: 'settings-privacy-privacy-all',
    path: '/dev/screens/settings-privacy/privacyAll',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-dm-following',
    path: '/dev/screens/settings-privacy/privacyDmFollowing',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-dm-saving',
    path: '/dev/screens/settings-privacy/privacyDmSaving',
    auth: 'none',
  },
  // A candidate's page: unclaimed, claimed, the owner's and the claim dialog.
  { id: 'c-slug-person-unclaimed', path: '/dev/screens/c-slug/personUnclaimed', auth: 'none' },
  { id: 'c-slug-person-logged-out', path: '/dev/screens/c-slug/personLoggedOut', auth: 'none' },
  { id: 'c-slug-person-claimed', path: '/dev/screens/c-slug/personClaimed', auth: 'none' },
  {
    id: 'c-slug-person-claimed-offered',
    path: '/dev/screens/c-slug/personClaimedOffered',
    auth: 'none',
  },
  { id: 'c-slug-person-help-error', path: '/dev/screens/c-slug/personHelpError', auth: 'none' },
  { id: 'c-slug-person-own', path: '/dev/screens/c-slug/personOwn', auth: 'none' },
  {
    id: 'c-slug-person-own-photo-pending',
    path: '/dev/screens/c-slug/personOwnPhotoPending',
    auth: 'none',
  },
  {
    id: 'c-slug-person-own-photo-uploading',
    path: '/dev/screens/c-slug/personOwnPhotoUploading',
    auth: 'none',
  },
  {
    id: 'c-slug-person-own-photo-failed',
    path: '/dev/screens/c-slug/personOwnPhotoFailed',
    auth: 'none',
  },
  {
    id: 'c-slug-person-own-links-saving',
    path: '/dev/screens/c-slug/personOwnLinksSaving',
    auth: 'none',
  },
  {
    id: 'c-slug-person-own-links-error',
    path: '/dev/screens/c-slug/personOwnLinksError',
    auth: 'none',
  },
  { id: 'c-slug-person-claim-form', path: '/dev/screens/c-slug/personClaimForm', auth: 'none' },
  {
    id: 'c-slug-person-claim-sending',
    path: '/dev/screens/c-slug/personClaimSending',
    auth: 'none',
  },
  {
    id: 'c-slug-person-claim-mismatch',
    path: '/dev/screens/c-slug/personClaimMismatch',
    auth: 'none',
  },
  { id: 'c-slug-person-claim-sent', path: '/dev/screens/c-slug/personClaimSent', auth: 'none' },
  { id: 'c-slug-person-claim-error', path: '/dev/screens/c-slug/personClaimError', auth: 'none' },
  {
    id: 'c-slug-person-claim-pending',
    path: '/dev/screens/c-slug/personClaimPending',
    auth: 'none',
  },
  {
    id: 'c-slug-person-claim-rejected',
    path: '/dev/screens/c-slug/personClaimRejected',
    auth: 'none',
  },
  {
    id: 'c-slug-person-committee-only',
    path: '/dev/screens/c-slug/personCommitteeOnly',
    auth: 'none',
  },
  { id: 'c-slug-person-tools-off', path: '/dev/screens/c-slug/personToolsOff', auth: 'none' },
  // The person page in depth: party tags, term ends and the facts group.
  {
    id: 'c-slug-person-party-known',
    path: '/dev/screens/c-slug/personPartyKnown',
    auth: 'none',
  },
  {
    id: 'c-slug-person-party-conflict',
    path: '/dev/screens/c-slug/personPartyConflict',
    auth: 'none',
  },
  {
    id: 'c-slug-person-nonpartisan-judge',
    path: '/dev/screens/c-slug/personNonpartisanJudge',
    auth: 'none',
  },
  {
    id: 'c-slug-person-fusion',
    path: '/dev/screens/c-slug/personFusion',
    auth: 'none',
  },
  {
    id: 'c-slug-person-term-ends',
    path: '/dev/screens/c-slug/personTermEnds',
    auth: 'none',
  },
  {
    id: 'c-slug-person-president',
    path: '/dev/screens/c-slug/personPresident',
    auth: 'none',
  },
  // On your issues and the campaign's own links.
  {
    id: 'c-slug-person-positions',
    path: '/dev/screens/c-slug/personPositions',
    auth: 'none',
  },
  {
    id: 'c-slug-person-positions-none',
    path: '/dev/screens/c-slug/personPositionsNone',
    auth: 'none',
  },
  {
    id: 'c-slug-person-support-links',
    path: '/dev/screens/c-slug/personSupportLinks',
    auth: 'none',
  },
  {
    id: 'c-slug-person-track-record',
    path: '/dev/screens/c-slug/personTrackRecord',
    auth: 'none',
  },
  {
    id: 'c-slug-person-track-record-state',
    path: '/dev/screens/c-slug/personTrackRecordState',
    auth: 'none',
  },
  {
    id: 'c-slug-person-track-record-not-known',
    path: '/dev/screens/c-slug/personTrackRecordNotKnown',
    auth: 'none',
  },
  // "I'll help" on a user's profile.
  { id: 'u-handle-user-help', path: '/dev/screens/u-handle/userHelp', auth: 'none' },
  { id: 'u-handle-user-help-offered', path: '/dev/screens/u-handle/userHelpOffered', auth: 'none' },
  { id: 'u-handle-user-help-error', path: '/dev/screens/u-handle/userHelpError', auth: 'none' },
  // The own profile of a candidate: the claimed state and the people who offered to help.
  {
    id: 'profile-own-profile-claimed',
    path: '/dev/screens/profile/ownProfileClaimed',
    auth: 'none',
  },
  {
    id: 'profile-own-profile-supporters',
    path: '/dev/screens/profile/ownProfileSupporters',
    auth: 'none',
  },
  // The help switch.
  {
    id: 'settings-privacy-privacy-help-off',
    path: '/dev/screens/settings-privacy/privacyHelpOff',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-saving-help',
    path: '/dev/screens/settings-privacy/privacySavingHelp',
    auth: 'none',
  },
  {
    id: 'settings-privacy-privacy-no-help-switch',
    path: '/dev/screens/settings-privacy/privacyNoHelpSwitch',
    auth: 'none',
  },
  // The profile form's refusals.
  {
    id: 'settings-profile-profile-edit-bio-held',
    path: '/dev/screens/settings-profile/profileEditBioHeld',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-text-not-allowed',
    path: '/dev/screens/settings-profile/profileEditTextNotAllowed',
    auth: 'none',
  },
  {
    id: 'settings-profile-profile-edit-link-not-allowed-yet',
    path: '/dev/screens/settings-profile/profileEditLinkNotAllowedYet',
    auth: 'none',
  },
  // SCR-system-suspended, by reason, and with no appeal while no support address exists.
  {
    id: 'system-suspended-suspended-content-policy',
    path: '/dev/screens/system-suspended/suspendedContentPolicy',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-spam',
    path: '/dev/screens/system-suspended/suspendedSpam',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-impersonation',
    path: '/dev/screens/system-suspended/suspendedImpersonation',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-copyright',
    path: '/dev/screens/system-suspended/suspendedCopyright',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-under18',
    path: '/dev/screens/system-suspended/suspendedUnder18',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-legal',
    path: '/dev/screens/system-suspended/suspendedLegal',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-other',
    path: '/dev/screens/system-suspended/suspendedOther',
    auth: 'none',
  },
  {
    id: 'system-suspended-suspended-no-appeal',
    path: '/dev/screens/system-suspended/suspendedNoAppeal',
    auth: 'none',
  },
  // The suspended screen in the navigator's place, then the shell's banner.
  {
    id: 'root-layout-root-suspended',
    path: '/dev/screens/root-layout/rootSuspended',
    auth: 'none',
  },
  {
    id: 'root-layout-root-suspended-banner',
    path: '/dev/screens/root-layout/rootSuspendedBanner',
    auth: 'none',
  },
  {
    id: 'onboarding-handle-handle-not-allowed',
    path: '/dev/screens/onboarding-handle/handleNotAllowed',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-banned',
    path: '/dev/screens/sign-in/signInMethodsBanned',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-signups-closed',
    path: '/dev/screens/sign-in/signInMethodsSignupsClosed',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-for-campaigns',
    path: '/dev/screens/sign-in/signInForCampaigns',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-for-discussion',
    path: '/dev/screens/sign-in/signInForDiscussion',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-for-discuss',
    path: '/dev/screens/sign-in/signInForDiscuss',
    auth: 'none',
  },
  {
    id: 'sign-in-sign-in-methods-no-apple',
    path: '/dev/screens/sign-in/signInMethodsNoApple',
    auth: 'none',
  },
  { id: 'explore-explore-grid-posts', path: '/dev/screens/explore/exploreGridPosts', auth: 'none' },
  {
    id: 'explore-explore-grid-candidate-unknown',
    path: '/dev/screens/explore/exploreGridCandidateUnknown',
    auth: 'none',
  },
  {
    id: 'explore-explore-search-accounts',
    path: '/dev/screens/explore/exploreSearchAccounts',
    auth: 'none',
  },
  {
    id: 'explore-explore-search-people-only',
    path: '/dev/screens/explore/exploreSearchPeopleOnly',
    auth: 'none',
  },
  // The orders of the sort menu, and the seats known to be open.
  {
    id: 'explore-explore-sort-easiest',
    path: '/dev/screens/explore/exploreSortEasiest',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-impact',
    path: '/dev/screens/explore/exploreSortImpact',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-pay',
    path: '/dev/screens/explore/exploreSortPay',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-impact-no-issues',
    path: '/dev/screens/explore/exploreSortImpactNoIssues',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-overall',
    path: '/dev/screens/explore/exploreSortOverall',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-pay-term',
    path: '/dev/screens/explore/exploreSortPayTerm',
    auth: 'none',
  },
  {
    id: 'explore-explore-sort-pay-hourly',
    path: '/dev/screens/explore/exploreSortPayHourly',
    auth: 'none',
  },
  {
    id: 'explore-explore-open-seats',
    path: '/dev/screens/explore/exploreOpenSeats',
    auth: 'none',
  },
  {
    id: 'explore-explore-filters-open-seat',
    path: '/dev/screens/explore/exploreFiltersOpenSeat',
    auth: 'none',
  },
  {
    id: 'explore-explore-next-votes',
    path: '/dev/screens/explore/exploreNextVotes',
    auth: 'none',
  },
  {
    id: 'explore-explore-filters-next-vote',
    path: '/dev/screens/explore/exploreFiltersNextVote',
    auth: 'none',
  },
  { id: 'activity-activity-social', path: '/dev/screens/activity/activitySocial', auth: 'none' },
  {
    id: 'activity-activity-follow-back',
    path: '/dev/screens/activity/activityFollowBack',
    auth: 'none',
  },
  {
    id: 'activity-activity-account-notices',
    path: '/dev/screens/activity/activityAccountNotices',
    auth: 'none',
  },
  {
    id: 'activity-activity-government-ends',
    path: '/dev/screens/activity/activityGovernmentEnds',
    auth: 'none',
  },
  { id: 'activity-activity-alerts', path: '/dev/screens/activity/activityAlerts', auth: 'none' },
  {
    id: 'activity-activity-office-news',
    path: '/dev/screens/activity/activityOfficeNews',
    auth: 'none',
  },
  {
    id: 'activity-activity-reposts',
    path: '/dev/screens/activity/activityReposts',
    auth: 'none',
  },
  {
    id: 'activity-activity-candidates',
    path: '/dev/screens/activity/activityCandidates',
    auth: 'none',
  },
  {
    id: 'activity-activity-claim-sent',
    path: '/dev/screens/activity/activityClaimSent',
    auth: 'none',
  },
  { id: 'office-slug-office-posts', path: '/dev/screens/office-slug/officePosts', auth: 'none' },
  {
    id: 'office-slug-office-share-dialog',
    path: '/dev/screens/office-slug/officeShareDialog',
    auth: 'none',
  },
  {
    id: 'office-slug-office-share-menu',
    path: '/dev/screens/office-slug/officeShareMenu',
    auth: 'none',
  },
  // The office page in depth: party, term ends, pay up to, results, judges, the national offices.
  {
    id: 'office-slug-office-depth-ready',
    path: '/dev/screens/office-slug/officeDepthReady',
    auth: 'none',
  },
  {
    id: 'office-slug-office-pay-years',
    path: '/dev/screens/office-slug/officePayYears',
    auth: 'none',
  },
  {
    id: 'office-slug-office-pay-years-open',
    path: '/dev/screens/office-slug/officePayYears',
    auth: 'none',
    prepare: openPayYears,
  },
  {
    id: 'office-slug-office-pay-up-to',
    path: '/dev/screens/office-slug/officePayUpTo',
    auth: 'none',
  },
  {
    id: 'office-slug-office-pay-at-least',
    path: '/dev/screens/office-slug/officePayAtLeast',
    auth: 'none',
  },
  {
    id: 'office-slug-office-party-conflict',
    path: '/dev/screens/office-slug/officePartyConflict',
    auth: 'none',
  },
  {
    id: 'office-slug-office-fusion',
    path: '/dev/screens/office-slug/officeFusion',
    auth: 'none',
  },
  {
    id: 'office-slug-office-derived-facts',
    path: '/dev/screens/office-slug/officeDerivedFacts',
    auth: 'none',
  },
  {
    id: 'office-slug-office-term-limited',
    path: '/dev/screens/office-slug/officeTermLimited',
    auth: 'none',
  },
  {
    id: 'office-slug-office-disputed-pay',
    path: '/dev/screens/office-slug/officeDisputedPay',
    auth: 'none',
  },
  {
    id: 'office-slug-office-retention',
    path: '/dev/screens/office-slug/officeRetention',
    auth: 'none',
  },
  {
    id: 'office-slug-office-judge-partisan',
    path: '/dev/screens/office-slug/officeJudgePartisan',
    auth: 'none',
  },
  {
    id: 'office-slug-office-turnout-adults',
    path: '/dev/screens/office-slug/officeTurnoutAdults',
    auth: 'none',
  },
  {
    id: 'office-slug-office-turnout-conflict',
    path: '/dev/screens/office-slug/officeTurnoutConflict',
    auth: 'none',
  },
  {
    id: 'office-slug-office-filing-in-words',
    path: '/dev/screens/office-slug/officeFilingInWords',
    auth: 'none',
  },
  {
    id: 'office-slug-office-election-office',
    path: '/dev/screens/office-slug/officeElectionOffice',
    auth: 'none',
  },
  {
    id: 'office-slug-office-president',
    path: '/dev/screens/office-slug/officePresident',
    auth: 'none',
  },
  {
    id: 'office-slug-office-president-next-vote',
    path: '/dev/screens/office-slug/officePresidentNextVote',
    auth: 'none',
  },
  {
    id: 'office-slug-office-president-states-not-known',
    path: '/dev/screens/office-slug/officePresidentStatesNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-vice-president',
    path: '/dev/screens/office-slug/officeVicePresident',
    auth: 'none',
  },
  {
    id: 'office-slug-office-precinct-seat',
    path: '/dev/screens/office-slug/officePrecinctSeat',
    auth: 'none',
  },
  {
    id: 'office-slug-office-stale-facts',
    path: '/dev/screens/office-slug/officeStaleFacts',
    auth: 'none',
  },
  {
    id: 'office-slug-office-depth-text-scale',
    path: '/dev/screens/office-slug/officeDepthTextScale',
    auth: 'none',
  },
  // What it takes to win, the listed people's positions and links, and how to run.
  {
    id: 'office-slug-office-win-all-known',
    path: '/dev/screens/office-slug/officeWinAllKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-win-some-unknown',
    path: '/dev/screens/office-slug/officeWinSomeUnknown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-win-switched-off',
    path: '/dev/screens/office-slug/officeWinSwitchedOff',
    auth: 'none',
  },
  {
    id: 'office-slug-office-win-stale',
    path: '/dev/screens/office-slug/officeWinStale',
    auth: 'none',
  },
  {
    id: 'office-slug-office-positions-model',
    path: '/dev/screens/office-slug/officePositionsModel',
    auth: 'none',
  },
  {
    id: 'office-slug-office-positions-template',
    path: '/dev/screens/office-slug/officePositionsTemplate',
    auth: 'none',
  },
  {
    id: 'office-slug-office-run-steps',
    path: '/dev/screens/office-slug/officeRunSteps',
    auth: 'none',
  },
  {
    id: 'office-slug-office-run-no-obligations',
    path: '/dev/screens/office-slug/officeRunNoObligations',
    auth: 'none',
  },
  {
    id: 'office-slug-office-support-links',
    path: '/dev/screens/office-slug/officeSupportLinks',
    auth: 'none',
  },
  {
    id: 'office-slug-office-win-text-scale',
    path: '/dev/screens/office-slug/officeWinTextScale',
    auth: 'none',
  },
  // What a holder does inside the body, and who held the office before: closed, then open.
  {
    id: 'office-slug-office-roles',
    path: '/dev/screens/office-slug/officeRoles',
    auth: 'none',
  },
  {
    id: 'office-slug-office-roles-stale',
    path: '/dev/screens/office-slug/officeRolesStale',
    auth: 'none',
  },
  {
    id: 'office-slug-office-past',
    path: '/dev/screens/office-slug/officePast',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-past-all',
    path: '/dev/screens/office-slug/officePastAll',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-past-loading',
    path: '/dev/screens/office-slug/officePastLoading',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-past-failed',
    path: '/dev/screens/office-slug/officePastFailed',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-past-listed',
    path: '/dev/screens/office-slug/officePastListed',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-past-alone',
    path: '/dev/screens/office-slug/officePastAlone',
    auth: 'none',
    prepare: openPastHolders,
  },
  {
    id: 'office-slug-office-report-sheet',
    path: '/dev/screens/office-slug/officeReportSheet',
    auth: 'none',
  },
  {
    id: 'office-slug-office-track-records',
    path: '/dev/screens/office-slug/officeTrackRecords',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-money',
    path: '/dev/screens/office-slug/officeRaceMoney',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-money-mixed',
    path: '/dev/screens/office-slug/officeRaceMoneyMixed',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-money-not-known',
    path: '/dev/screens/office-slug/officeRaceMoneyNotKnown',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-outside',
    path: '/dev/screens/office-slug/officeRaceOutside',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-outside-many',
    path: '/dev/screens/office-slug/officeRaceOutsideMany',
    auth: 'none',
  },
  {
    id: 'office-slug-office-race-outside-not-known',
    path: '/dev/screens/office-slug/officeRaceOutsideNotKnown',
    auth: 'none',
  },
  // Messages: the inbox and Requests, in the app's shell with Messages active.
  { id: 'messages-inbox-loading', path: '/dev/screens/messages/inboxLoading', auth: 'none' },
  { id: 'messages-inbox-ready', path: '/dev/screens/messages/inboxReady', auth: 'none' },
  { id: 'messages-inbox-empty', path: '/dev/screens/messages/inboxEmpty', auth: 'none' },
  { id: 'messages-inbox-dms', path: '/dev/screens/messages/inboxDms', auth: 'none' },
  {
    id: 'messages-inbox-groups-empty',
    path: '/dev/screens/messages/inboxGroupsEmpty',
    auth: 'none',
  },
  {
    id: 'messages-inbox-discussions-empty',
    path: '/dev/screens/messages/inboxDiscussionsEmpty',
    auth: 'none',
  },
  {
    id: 'messages-inbox-filter-loading',
    path: '/dev/screens/messages/inboxFilterLoading',
    auth: 'none',
  },
  {
    id: 'messages-inbox-filter-failed',
    path: '/dev/screens/messages/inboxFilterFailed',
    auth: 'none',
  },
  { id: 'messages-inbox-added', path: '/dev/screens/messages/inboxAdded', auth: 'none' },
  { id: 'messages-inbox-paused', path: '/dev/screens/messages/inboxPaused', auth: 'none' },
  { id: 'messages-inbox-soon', path: '/dev/screens/messages/inboxSoon', auth: 'none' },
  { id: 'messages-inbox-soon-empty', path: '/dev/screens/messages/inboxSoonEmpty', auth: 'none' },
  { id: 'messages-inbox-soon-groups', path: '/dev/screens/messages/inboxSoonGroups', auth: 'none' },
  {
    id: 'messages-inbox-soon-discussions',
    path: '/dev/screens/messages/inboxSoonDiscussions',
    auth: 'none',
  },
  {
    id: 'messages-inbox-joins-paused',
    path: '/dev/screens/messages/inboxJoinsPaused',
    auth: 'none',
  },
  { id: 'messages-inbox-long-names', path: '/dev/screens/messages/inboxLongNames', auth: 'none' },
  { id: 'messages-inbox-long-text', path: '/dev/screens/messages/inboxLongText', auth: 'none' },
  { id: 'messages-inbox-error', path: '/dev/screens/messages/inboxError', auth: 'none' },
  { id: 'messages-inbox-offline', path: '/dev/screens/messages/inboxOffline', auth: 'none' },
  { id: 'messages-inbox-stale', path: '/dev/screens/messages/inboxStale', auth: 'none' },
  {
    id: 'messages-inbox-help-thread',
    path: '/dev/screens/messages/inboxHelpThread',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-loading',
    path: '/dev/screens/messages-requests/requestsLoading',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-ready',
    path: '/dev/screens/messages-requests/requestsReady',
    auth: 'none',
  },
  {
    id: 'messages-requests-invited',
    path: '/dev/screens/messages-requests/requestsInvited',
    auth: 'none',
  },
  {
    id: 'messages-requests-invited-only',
    path: '/dev/screens/messages-requests/requestsInvitedOnly',
    auth: 'none',
  },
  {
    id: 'messages-requests-invited-loading',
    path: '/dev/screens/messages-requests/requestsInvitedLoading',
    auth: 'none',
  },
  {
    id: 'messages-requests-invited-failed',
    path: '/dev/screens/messages-requests/requestsInvitedFailed',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-empty',
    path: '/dev/screens/messages-requests/requestsEmpty',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-long-text',
    path: '/dev/screens/messages-requests/requestsLongText',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-error',
    path: '/dev/screens/messages-requests/requestsError',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-offline',
    path: '/dev/screens/messages-requests/requestsOffline',
    auth: 'none',
  },
  {
    id: 'messages-requests-requests-stale',
    path: '/dev/screens/messages-requests/requestsStale',
    auth: 'none',
  },
  // A thread, each state of it; on a wide screen beside the list of conversations.
  {
    id: 'messages-id-thread-loading',
    path: '/dev/screens/messages-id/threadLoading',
    auth: 'none',
  },
  { id: 'messages-id-thread-active', path: '/dev/screens/messages-id/threadActive', auth: 'none' },
  {
    id: 'messages-id-thread-all-unknown',
    path: '/dev/screens/messages-id/threadAllUnknown',
    auth: 'none',
  },
  { id: 'messages-id-thread-new', path: '/dev/screens/messages-id/threadNew', auth: 'none' },
  {
    id: 'messages-id-thread-new-active',
    path: '/dev/screens/messages-id/threadNewActive',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-request-incoming',
    path: '/dev/screens/messages-id/threadRequestIncoming',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-request-outgoing',
    path: '/dev/screens/messages-id/threadRequestOutgoing',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-awaiting-reply',
    path: '/dev/screens/messages-id/threadAwaitingReply',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-blocked',
    path: '/dev/screens/messages-id/threadBlocked',
    auth: 'none',
  },
  { id: 'messages-id-thread-paused', path: '/dev/screens/messages-id/threadPaused', auth: 'none' },
  {
    id: 'messages-id-thread-suspended',
    path: '/dev/screens/messages-id/threadSuspended',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-pending',
    path: '/dev/screens/messages-id/threadPending',
    auth: 'none',
  },
  { id: 'messages-id-thread-failed', path: '/dev/screens/messages-id/threadFailed', auth: 'none' },
  {
    id: 'messages-id-thread-photo-processing',
    path: '/dev/screens/messages-id/threadPhotoProcessing',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-photo-blocked',
    path: '/dev/screens/messages-id/threadPhotoBlocked',
    auth: 'none',
  },
  { id: 'messages-id-thread-photo', path: '/dev/screens/messages-id/threadPhoto', auth: 'none' },
  { id: 'messages-id-thread-files', path: '/dev/screens/messages-id/threadFiles', auth: 'none' },
  {
    id: 'messages-id-thread-removed',
    path: '/dev/screens/messages-id/threadRemoved',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-collapsed',
    path: '/dev/screens/messages-id/threadCollapsed',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-revealed',
    path: '/dev/screens/messages-id/threadRevealed',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-shared-kinds',
    path: '/dev/screens/messages-id/threadSharedKinds',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-shared-unavailable',
    path: '/dev/screens/messages-id/threadSharedUnavailable',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-sharing',
    path: '/dev/screens/messages-id/threadSharing',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-attachment',
    path: '/dev/screens/messages-id/threadAttachment',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-attachment-words',
    path: '/dev/screens/messages-id/threadAttachmentWords',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-draft',
    path: '/dev/screens/messages-id/threadDraft',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-long-draft',
    path: '/dev/screens/messages-id/threadLongDraft',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-many',
    path: '/dev/screens/messages-id/threadMany',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-attachment-uploading',
    path: '/dev/screens/messages-id/threadAttachmentUploading',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-attachment-failed',
    path: '/dev/screens/messages-id/threadAttachmentFailed',
    auth: 'none',
  },
  { id: 'messages-id-thread-links', path: '/dev/screens/messages-id/threadLinks', auth: 'none' },
  { id: 'messages-id-thread-muted', path: '/dev/screens/messages-id/threadMuted', auth: 'none' },
  {
    id: 'messages-id-thread-older-loading',
    path: '/dev/screens/messages-id/threadOlderLoading',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-older-failed',
    path: '/dev/screens/messages-id/threadOlderFailed',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-long-text',
    path: '/dev/screens/messages-id/threadLongText',
    auth: 'none',
  },
  {
    id: 'messages-room-discussion',
    path: '/dev/screens/messages-room/roomDiscussion',
    auth: 'none',
  },
  { id: 'messages-room-many', path: '/dev/screens/messages-room/roomMany', auth: 'none' },
  {
    id: 'messages-room-messages',
    path: '/dev/screens/messages-room/roomMessages',
    auth: 'none',
  },
  {
    id: 'messages-room-new',
    path: '/dev/screens/messages-room/roomNew',
    auth: 'none',
  },
  {
    id: 'messages-room-empty',
    path: '/dev/screens/messages-room/roomEmpty',
    auth: 'none',
  },
  {
    id: 'messages-room-group',
    path: '/dev/screens/messages-room/roomGroup',
    auth: 'none',
  },
  {
    id: 'messages-room-group-files',
    path: '/dev/screens/messages-room/roomGroupFiles',
    auth: 'none',
  },
  { id: 'messages-room-file', path: '/dev/screens/messages-room/roomFile', auth: 'none' },
  { id: 'messages-room-video', path: '/dev/screens/messages-room/roomVideo', auth: 'none' },
  { id: 'messages-room-preparing', path: '/dev/screens/messages-room/roomPreparing', auth: 'none' },
  {
    id: 'messages-room-photos-only',
    path: '/dev/screens/messages-room/roomPhotosOnly',
    auth: 'none',
  },
  { id: 'messages-room-uploading', path: '/dev/screens/messages-room/roomUploading', auth: 'none' },
  { id: 'messages-room-waiting', path: '/dev/screens/messages-room/roomWaiting', auth: 'none' },
  { id: 'messages-room-stopped', path: '/dev/screens/messages-room/roomStopped', auth: 'none' },
  {
    id: 'messages-room-not-uploaded',
    path: '/dev/screens/messages-room/roomNotUploaded',
    auth: 'none',
  },
  { id: 'messages-room-refused', path: '/dev/screens/messages-room/roomRefused', auth: 'none' },
  { id: 'messages-room-blocked', path: '/dev/screens/messages-room/roomBlocked', auth: 'none' },
  {
    id: 'messages-room-muted',
    path: '/dev/screens/messages-room/roomMuted',
    auth: 'none',
  },
  {
    id: 'messages-room-replying',
    path: '/dev/screens/messages-room/roomReplying',
    auth: 'none',
  },
  {
    id: 'messages-room-older-loading',
    path: '/dev/screens/messages-room/roomOlderLoading',
    auth: 'none',
  },
  {
    id: 'messages-room-older-failed',
    path: '/dev/screens/messages-room/roomOlderFailed',
    auth: 'none',
  },
  {
    id: 'messages-room-newer-failed',
    path: '/dev/screens/messages-room/roomNewerFailed',
    auth: 'none',
  },
  {
    id: 'messages-room-slow',
    path: '/dev/screens/messages-room/roomSlow',
    auth: 'none',
  },
  {
    id: 'messages-room-paused',
    path: '/dev/screens/messages-room/roomPaused',
    auth: 'none',
  },
  {
    id: 'messages-room-read-only',
    path: '/dev/screens/messages-room/roomReadOnly',
    auth: 'none',
  },
  {
    id: 'messages-room-archived',
    path: '/dev/screens/messages-room/roomArchived',
    auth: 'none',
  },
  {
    id: 'messages-room-restricted',
    path: '/dev/screens/messages-room/roomRestricted',
    auth: 'none',
  },
  {
    id: 'messages-room-suspended',
    path: '/dev/screens/messages-room/roomSuspended',
    auth: 'none',
  },
  {
    id: 'messages-room-moved',
    path: '/dev/screens/messages-room/roomMoved',
    auth: 'none',
  },
  {
    id: 'messages-room-long-text',
    path: '/dev/screens/messages-room/roomLongText',
    auth: 'none',
  },
  {
    id: 'messages-room-outside',
    path: '/dev/screens/messages-room/roomOutside',
    auth: 'none',
  },
  {
    id: 'messages-room-left',
    path: '/dev/screens/messages-room/roomLeft',
    auth: 'none',
  },
  {
    id: 'messages-room-just-left',
    path: '/dev/screens/messages-room/roomJustLeft',
    auth: 'none',
  },
  {
    id: 'messages-room-pending',
    path: '/dev/screens/messages-room/roomPending',
    auth: 'none',
  },
  {
    id: 'messages-room-full',
    path: '/dev/screens/messages-room/roomFull',
    auth: 'none',
  },
  {
    id: 'messages-room-chat-limit',
    path: '/dev/screens/messages-room/roomChatLimit',
    auth: 'none',
  },
  {
    id: 'messages-room-joins-paused',
    path: '/dev/screens/messages-room/roomJoinsPaused',
    auth: 'none',
  },
  {
    id: 'messages-room-closed',
    path: '/dev/screens/messages-room/roomClosed',
    auth: 'none',
  },
  {
    id: 'messages-room-unavailable',
    path: '/dev/screens/messages-room/roomUnavailable',
    auth: 'none',
  },
  {
    id: 'messages-room-stale',
    path: '/dev/screens/messages-room/roomStale',
    auth: 'none',
  },
  {
    id: 'messages-room-loading',
    path: '/dev/screens/messages-room/roomLoading',
    auth: 'none',
  },
  {
    id: 'messages-room-offline',
    path: '/dev/screens/messages-room/roomOffline',
    auth: 'none',
  },
  {
    id: 'messages-room-error',
    path: '/dev/screens/messages-room/roomError',
    auth: 'none',
  },
  {
    id: 'messages-room-not-found',
    path: '/dev/screens/messages-room/roomNotFound',
    auth: 'none',
  },
  { id: 'messages-new-new-chat', path: '/dev/screens/messages-new/newChat', auth: 'none' },
  {
    id: 'messages-new-new-chat-paused',
    path: '/dev/screens/messages-new/newChatPaused',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-alone',
    path: '/dev/screens/messages-new/newChatAlone',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-nothing',
    path: '/dev/screens/messages-new/newChatNothing',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-direct',
    path: '/dev/screens/messages-new/newChatDirect',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-found',
    path: '/dev/screens/messages-new/newChatFound',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-searching',
    path: '/dev/screens/messages-new/newChatSearching',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-nobody',
    path: '/dev/screens/messages-new/newChatNobody',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-sharing',
    path: '/dev/screens/messages-new/newChatSharing',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-people',
    path: '/dev/screens/messages-new/newChatPeople',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-chosen',
    path: '/dev/screens/messages-new/newChatChosen',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-refused',
    path: '/dev/screens/messages-new/newChatRefused',
    auth: 'none',
  },
  { id: 'messages-new-new-chat-full', path: '/dev/screens/messages-new/newChatFull', auth: 'none' },
  { id: 'messages-new-new-chat-name', path: '/dev/screens/messages-new/newChatName', auth: 'none' },
  {
    id: 'messages-new-new-chat-name-refused',
    path: '/dev/screens/messages-new/newChatNameRefused',
    auth: 'none',
  },
  {
    id: 'messages-new-new-chat-creating',
    path: '/dev/screens/messages-new/newChatCreating',
    auth: 'none',
  },
  { id: 'messages-group', path: '/dev/screens/messages-group/group', auth: 'none' },
  {
    id: 'messages-group-as-member',
    path: '/dev/screens/messages-group/groupAsMember',
    auth: 'none',
  },
  { id: 'messages-group-loading', path: '/dev/screens/messages-group/groupLoading', auth: 'none' },
  { id: 'messages-group-failed', path: '/dev/screens/messages-group/groupFailed', auth: 'none' },
  { id: 'messages-group-person', path: '/dev/screens/messages-group/groupPerson', auth: 'none' },
  { id: 'messages-group-admin', path: '/dev/screens/messages-group/groupAdmin', auth: 'none' },
  { id: 'messages-group-remove', path: '/dev/screens/messages-group/groupRemove', auth: 'none' },
  {
    id: 'messages-group-new-owner',
    path: '/dev/screens/messages-group/groupNewOwner',
    auth: 'none',
  },
  {
    id: 'messages-group-hand-over',
    path: '/dev/screens/messages-group/groupHandOver',
    auth: 'none',
  },
  {
    id: 'messages-group-successor',
    path: '/dev/screens/messages-group/groupSuccessor',
    auth: 'none',
  },
  { id: 'messages-group-invite', path: '/dev/screens/messages-group/groupInvite', auth: 'none' },
  { id: 'messages-group-rename', path: '/dev/screens/messages-group/groupRename', auth: 'none' },
  {
    id: 'messages-id-thread-not-found',
    path: '/dev/screens/messages-id/threadNotFound',
    auth: 'none',
  },
  { id: 'messages-id-thread-error', path: '/dev/screens/messages-id/threadError', auth: 'none' },
  {
    id: 'messages-id-thread-offline',
    path: '/dev/screens/messages-id/threadOffline',
    auth: 'none',
  },
  { id: 'messages-id-thread-stale', path: '/dev/screens/messages-id/threadStale', auth: 'none' },
  {
    id: 'messages-id-thread-help-waiting',
    path: '/dev/screens/messages-id/threadHelpWaiting',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-help-replied',
    path: '/dev/screens/messages-id/threadHelpReplied',
    auth: 'none',
  },
  {
    id: 'messages-id-thread-help-candidate',
    path: '/dev/screens/messages-id/threadHelpCandidate',
    auth: 'none',
  },
  // The two panes of a wide screen with a thread open.
  {
    id: 'messages-split-inbox-expanded',
    path: '/dev/screens/messages-split/inboxExpanded',
    auth: 'none',
  },
  { id: 'dev-spike-card', path: '/dev/spikes/card', auth: 'none', prepare: waitForCardSpike },
  // The art contact sheet: every drawing the app holds, for the art review.
  { id: 'dev-art', path: '/dev/art', auth: 'none' },
  { id: 'legal-privacy', path: '/privacy', auth: 'none' },
  { id: 'legal-terms', path: '/terms', auth: 'none' },
  { id: 'legal-content-policy', path: '/content-policy', auth: 'none' },
  // The other pages the server writes, in the order their footer lists them.
  { id: 'doc-child-safety', path: '/child-safety', auth: 'none' },
  { id: 'doc-delete-account', path: '/delete-account', auth: 'none' },
  { id: 'doc-dmca', path: '/dmca', auth: 'none' },
  { id: 'doc-support', path: '/support', auth: 'none' },
  { id: 'doc-report-intimate-image', path: '/report-intimate-image', auth: 'none' },
  { id: 'doc-credits', path: '/credits', auth: 'none' },
  { id: 'doc-unsubscribe-invalid', path: '/unsubscribe?token=invalid', auth: 'none' },
  // The public pages' summaries, as a visitor sees them before the app takes over.
  heroEntry('public-hero-office', 'office', () => `/office/${readSeedFacts().officeWithDeadline}`),
  heroEntry(
    'public-hero-candidate',
    'candidate',
    () => `/c/${readSeedFacts().claimedPerson ?? 'null'}`,
  ),
  heroEntry('public-hero-user', 'user', () => '/u/seed_user_02'),
  heroEntry('public-hero-post', 'post', seededPostPath),
  // The landing page a visitor with no session sees on the web.
  { id: 'landing-landing-sample', path: '/dev/screens/landing/landingSample', auth: 'none' },
  { id: 'landing-landing-no-sample', path: '/dev/screens/landing/landingNoSample', auth: 'none' },
  {
    id: 'landing-landing-loading',
    path: '/dev/screens/landing/landingLoading',
    auth: 'none',
  },
  {
    id: 'landing-landing-thin',
    path: '/dev/screens/landing/landingThin',
    auth: 'none',
  },
  {
    id: 'landing-landing-signed-in',
    path: '/dev/screens/landing/landingSignedIn',
    auth: 'none',
  },
  {
    id: 'landing-landing-zip-invalid',
    path: '/dev/screens/landing/landingZipInvalid',
    auth: 'none',
  },
  {
    id: 'landing-landing-zip-looking',
    path: '/dev/screens/landing/landingZipLooking',
    auth: 'none',
  },
  {
    id: 'landing-landing-zip-failed',
    path: '/dev/screens/landing/landingZipFailed',
    auth: 'none',
  },
  { id: 'landing-landing-next', path: '/dev/screens/landing/landingNext', auth: 'none' },
  {
    id: 'landing-landing-all-unknown',
    path: '/dev/screens/landing/landingAllUnknown',
    auth: 'none',
  },
  {
    id: 'landing-landing-long-text',
    path: '/dev/screens/landing/landingLongText',
    auth: 'none',
  },
  {
    id: 'landing-landing-fonts-pending',
    path: '/dev/screens/landing/landingFontsPending',
    auth: 'none',
  },
  // The get-the-app pieces, each alone.
  { id: 'nudges-nudge-after-run', path: '/dev/screens/nudges/nudgeAfterRun', auth: 'none' },
  {
    id: 'nudges-nudge-after-follow-office',
    path: '/dev/screens/nudges/nudgeAfterFollowOffice',
    auth: 'none',
  },
  {
    id: 'nudges-nudge-messages-inbox',
    path: '/dev/screens/nudges/nudgeMessagesInbox',
    auth: 'none',
  },
  { id: 'nudges-nudge-after-post', path: '/dev/screens/nudges/nudgeAfterPost', auth: 'none' },
  {
    id: 'nudges-nudge-activity-empty',
    path: '/dev/screens/nudges/nudgeActivityEmpty',
    auth: 'none',
  },
  { id: 'nudges-nudge-public-page', path: '/dev/screens/nudges/nudgePublicPage', auth: 'none' },
  { id: 'nudges-nudge-right-rail', path: '/dev/screens/nudges/nudgeRightRail', auth: 'none' },
  { id: 'nudges-nudge-held-by-bar', path: '/dev/screens/nudges/nudgeHeldByBar', auth: 'none' },
  { id: 'nudges-nudge-dismissed', path: '/dev/screens/nudges/nudgeDismissed', auth: 'none' },
  { id: 'nudges-nudge-qr-open', path: '/dev/screens/nudges/nudgeQrOpen', auth: 'none' },
  { id: 'nudges-nudge-phone-browser', path: '/dev/screens/nudges/nudgePhoneBrowser', auth: 'none' },
  { id: 'nudges-get-app-bar-showing', path: '/dev/screens/nudges/getAppBarShowing', auth: 'none' },
  { id: 'nudges-get-app-bar-qr-open', path: '/dev/screens/nudges/getAppBarQrOpen', auth: 'none' },
  { id: 'nudges-get-app-bar-narrow', path: '/dev/screens/nudges/getAppBarNarrow', auth: 'none' },
  {
    id: 'nudges-get-app-bar-reserved-slot',
    path: '/dev/screens/nudges/getAppBarReservedSlot',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-ready',
    path: '/dev/screens/campaigns/campaignsReady',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-all-kinds',
    path: '/dev/screens/campaigns/campaignsAllKinds',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-people',
    path: '/dev/screens/campaigns/campaignsPeople',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-nothing-followed',
    path: '/dev/screens/campaigns/campaignsNothingFollowed',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-no-match',
    path: '/dev/screens/campaigns/campaignsNoMatch',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-empty-filter',
    path: '/dev/screens/campaigns/campaignsEmptyFilter',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-unavailable',
    path: '/dev/screens/campaigns/campaignsUnavailable',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-more-failed',
    path: '/dev/screens/campaigns/campaignsMoreFailed',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-stale',
    path: '/dev/screens/campaigns/campaignsStale',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-loading',
    path: '/dev/screens/campaigns/campaignsLoading',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-error',
    path: '/dev/screens/campaigns/campaignsError',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-offline',
    path: '/dev/screens/campaigns/campaignsOffline',
    auth: 'none',
  },
  {
    id: 'campaigns-campaigns-all-kinds-x130',
    path: '/dev/screens/campaigns/campaignsAllKinds?textScale=1.3',
    auth: 'none',
  },
  // The landing page live from the seeded sample, with the announcement bar and the footer.
  { id: 'landing-live', path: '/', auth: 'none' },
  // The announcement bar above the signed-in shell.
  { id: 'app-bar-home-live', path: '/', auth: 'user' },
  // The nudges in their slots, the get-app card and Home's keys, on the live pages. They change what
  // the signed-in account follows and runs for, so they stay after every other entry.
  {
    id: 'nudge-slot-after-follow-office',
    path: '/',
    auth: 'user',
    prepare: nudgeAfterFollowOffice,
  },
  { id: 'nudge-slot-after-run', path: '/', auth: 'user', prepare: nudgeAfterRun },
  { id: 'nudge-slot-messages-inbox', path: '/messages', auth: 'user', prepare: nudgeMessagesInbox },
  { id: 'nudge-slot-activity-empty', path: '/activity', auth: 'user', prepare: nudgeActivityEmpty },
  { id: 'home-get-app-card', path: '/', auth: 'user', prepare: homeGetAppCard },
  { id: 'home-keyboard-focus', path: '/', auth: 'user', prepare: homeKeyboardFocus },
  { id: 'home-shortcuts-dialog', path: '/', auth: 'user', prepare: homeShortcutsDialog },
];

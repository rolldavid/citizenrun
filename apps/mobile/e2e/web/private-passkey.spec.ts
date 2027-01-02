/// <reference lib="dom" />
// It runs after private-chats.spec.ts: from the first chats a passkey keeps, the server lets passkeys keep them for good.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { MeSchema } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, CDPSession, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { readCode } from './helpers/mailbox.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// A passkey keeps the private chats: it is made, the browser loses everything, and the same passkey brings
// them back. The browser's own stand-in for a passkey gives a secret as a real one does. The chats are
// encrypted by the files the app ships, on the real server.

const { auth, messages, profile, sealed, settings, unlock } = SELECTORS;

const ROOT = resolve(import.meta.dirname, '../../../..');
/** The server keeps its switches for 30 seconds. */
const SWITCHED_MS = 60_000;
/** The first time a browser makes its keys. */
const OPENED_MS = 40_000;
/** What somebody else does is here without a reload. */
const LIVE_MS = 30_000;
/** A question that may not come. */
const ASKED_MS = 8_000;
/** What was written goes into the sealed copy by itself, a little later. */
const COPIED_MS = 10_000;
/** A closed browser looks every half a minute whether somebody has said yes. */
const ASKS_AGAIN_MS = 60_000;
/** Texts are written within one second, or further apart: both come back in their order. */
const APART_MS = 1_500;
const JOURNEY_MS = 300_000;

const FIRST = 'First words.';
const ANSWER = 'An answer.';
const SECOND = 'Second words.';
const BETWEEN = 'Sent to the lost phone.';
const BEFORE = [FIRST, ANSWER, SECOND];

type Person = { handle: string; email: string; context: BrowserContext; page: Page };
type Passkeys = { client: CDPSession; authenticatorId: string };

const seen = (page: Page, id: string): Locator => page.getByTestId(id).filter({ visible: true });
const bubble = (page: Page, text: string): Locator =>
  seen(page, messages.bubble).filter({ hasText: text });

function switches(...args: readonly string[]): void {
  const done = spawnSync('pnpm', ['exec', 'tsx', 'scripts/e2e-protected-chats.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  expect(done.status, `${done.stdout}${done.stderr}`).toBe(0);
}

/** What the person sees now, for the report. */
async function picture(page: Page, name: string): Promise<void> {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/** How often the list of a person's devices has changed: each change stays on it. */
async function listChanges(page: Page): Promise<number> {
  const headers = await apiHeaders(page);
  const answer = await page.request.get(operationPath('listChatDevices'), { headers });
  if (!answer.ok()) return 0;
  const { entries, packagesLeft } = (await answer.json()) as {
    entries: unknown[];
    packagesLeft: number;
  };
  return packagesLeft === 0 ? 0 : entries.length;
}

/** The switches as the server has them for this person now. */
async function switchesOf(page: Page): Promise<Me['flags']> {
  const headers = await apiHeaders(page);
  const answer = await page.request.get(operationPath('getMe'), { headers });
  return MeSchema.parse(await answer.json()).flags;
}

/**
 * Somebody new whose private chats have begun by themselves, with nothing pressed, on a page beside them.
 * `isKept`: whether the server lets a passkey keep them.
 */
async function somebody(browser: Browser, name: string, isKept = true): Promise<Person> {
  const runId = newRunId();
  const handle = `${name}${runId}`;
  const email = `${handle}@example.test`;
  const address = clientAddress(runId);
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-real-ip': address },
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  await signUpThroughApi(context, { email, handle, address });
  const page = context.pages()[0] ?? (await context.newPage());
  await expect
    .poll(
      async () => {
        const { protectedChats, protectedRecovery } = await switchesOf(page);
        return protectedChats.enabled && protectedRecovery.enabled === isKept;
      },
      { timeout: SWITCHED_MS },
    )
    .toBe(true);
  await page.goto('/settings');
  await expect.poll(() => listChanges(page), { timeout: OPENED_MS }).toBe(1);
  return { handle, email, context, page };
}

async function passkeysOf(page: Page): Promise<Passkeys> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: true,
    },
  });
  return { client, authenticatorId };
}

/** Keeps what a passkey gives the chats, for `sharePasskey`. It is a secret of this test's own browser. */
function keepOutput(): void {
  const { prototype } = PublicKeyCredential;
  const read = Reflect.get(prototype, 'getClientExtensionResults');
  prototype.getClientExtensionResults = function keep(this: PublicKeyCredential) {
    const results = read.call(this);
    const first = results.prf?.results?.first;
    const bytes = first instanceof ArrayBuffer ? [...new Uint8Array(first)] : [];
    // The app wipes what it has read, and may look at the same answer once more.
    if (bytes.some((byte) => byte !== 0)) sessionStorage.setItem('output', JSON.stringify(bytes));
    return results;
  };
}

/** Gives the output of the passkey where it was made, as a passkey that is shared between browsers does. */
function giveOutput(output: readonly number[]): void {
  const { prototype } = PublicKeyCredential;
  const read = Reflect.get(prototype, 'getClientExtensionResults');
  prototype.getClientExtensionResults = function give(this: PublicKeyCredential) {
    // The copy in the second browser has no secret of its own, and some password managers give none at all.
    if (sessionStorage.getItem('givesNone') !== null) return read.call(this);
    return { ...read.call(this), prf: { results: { first: new Uint8Array(output).buffer } } };
  };
}

/** The person closes the system's window the next time it opens, and no other time. */
function closeTheNextWindow(): void {
  const { credentials } = navigator;
  const open = credentials.get.bind(credentials);
  credentials.get = () => {
    credentials.get = open;
    return Promise.reject(new DOMException('closed', 'NotAllowedError'));
  };
}

/** The same passkey in a second browser, as a password manager has it in every one. */
async function sharePasskey(from: Page, { client, authenticatorId }: Passkeys, to: Page) {
  const output = await from.evaluate(() => sessionStorage.getItem('output'));
  expect(output, 'the passkey gave the chats a secret').not.toBeNull();
  const { credentials } = await client.send('WebAuthn.getCredentials', { authenticatorId });
  const second = await passkeysOf(to);
  for (const credential of credentials) {
    await second.client.send('WebAuthn.addCredential', {
      authenticatorId: second.authenticatorId,
      credential,
    });
  }
  await to.addInitScript(giveOutput, JSON.parse(output ?? '[]') as number[]);
}

/**
 * The first browser counts on from what the second one used. A passkey that is shared counts nothing, and
 * the one of this browser does: the server takes none that has fallen behind.
 */
async function countOn(page: Page, { client, authenticatorId }: Passkeys): Promise<void> {
  const output = await page.evaluate(() => sessionStorage.getItem('output'));
  const { credentials } = await client.send('WebAuthn.getCredentials', { authenticatorId });
  for (const credential of credentials) {
    const { credentialId, signCount } = credential;
    await client.send('WebAuthn.removeCredential', { authenticatorId, credentialId });
    await client.send('WebAuthn.addCredential', {
      authenticatorId,
      credential: { ...credential, signCount: signCount + 10 },
    });
  }
  await page.evaluate(giveOutput, JSON.parse(output ?? '[]') as number[]);
}

async function countOf({ client, authenticatorId }: Passkeys): Promise<number> {
  const { credentials } = await client.send('WebAuthn.getCredentials', { authenticatorId });
  return credentials.length;
}

async function say(page: Page, text: string): Promise<void> {
  await seen(page, messages.composer).fill(text);
  await seen(page, messages.send).click();
}

/** The chat reads from the top as it was written. */
async function expectInOrder(page: Page, texts: readonly string[]): Promise<void> {
  for (const text of texts) await expect(bubble(page, text)).toBeVisible({ timeout: LIVE_MS });
  await expect
    .poll(async () => {
      const tops = await Promise.all(
        texts.map(async (text) => (await bubble(page, text).boundingBox())?.y ?? -1),
      );
      return texts.toSorted(
        (one, two) => (tops[texts.indexOf(one)] ?? 0) - (tops[texts.indexOf(two)] ?? 0),
      );
    })
    .toEqual(texts);
}

/**
 * Two people with three texts between them. `keeps`: what the first answers in the sheet of a first chat.
 * `apartMs`: how long each waits before the next text.
 */
async function twoPeople(
  browser: Browser,
  keeps: boolean,
  apartMs = 0,
): Promise<{ ann: Person; ben: Person; passkeys: Passkeys }> {
  const ben = await somebody(browser, 'pkben');
  const ann = await somebody(browser, 'pkann');
  const passkeys = await passkeysOf(ann.page);
  await ann.page.addInitScript(keepOutput);
  await test.step('the first private chat', async () => {
    await ann.page.goto(`/u/${ben.handle}`);
    await seen(ann.page, profile.messageButton).click();
    await say(ann.page, FIRST);
    await expect(seen(ann.page, unlock.continue)).toBeVisible({ timeout: OPENED_MS });
    await picture(ann.page, 'first-chat');
    await seen(ann.page, keeps ? unlock.continue : unlock.notNow).click();
    await expect(bubble(ann.page, FIRST)).toBeVisible({ timeout: OPENED_MS });
    await expect.poll(() => countOf(passkeys)).toBe(keeps ? 1 : 0);
  });
  await test.step('the other one accepts, and both write', async () => {
    await ben.page.goto('/chats');
    await seen(ben.page, messages.row).first().click({ timeout: OPENED_MS });
    await expect(bubble(ben.page, FIRST)).toBeVisible({ timeout: LIVE_MS });
    await seen(ben.page, messages.requestAccept).click();
    await seen(ben.page, unlock.notNow).click({ timeout: OPENED_MS });
    await ben.page.waitForTimeout(apartMs);
    await say(ben.page, ANSWER);
    await expect(bubble(ann.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
    await ann.page.waitForTimeout(apartMs);
    await say(ann.page, SECOND);
    await expect(bubble(ben.page, SECOND)).toBeVisible({ timeout: LIVE_MS });
    await picture(ann.page, 'both-write');
  });
  return { ann, ben, passkeys };
}

/** Nothing of the site is left in the browser. The passkey stays with the system. */
async function loseEverything({ page, context }: Person, { client }: Passkeys): Promise<void> {
  await page.waitForTimeout(COPIED_MS);
  const { origin } = new URL(page.url());
  await page.goto('about:blank');
  await context.clearCookies();
  await client.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
}

/** Signs in with the passkey: the same touch opens the chats, and both write on. */
async function comeBack({ page }: Person, ben: Person, between?: string): Promise<void> {
  await test.step('the passkey signs in and opens the chats', async () => {
    await page.goto('/sign-in?next=/chats');
    await page.getByTestId(auth.passkeyButton).click();
    await expect(page).toHaveURL((url) => url.pathname === '/chats', { timeout: OPENED_MS });
    await seen(page, sealed.stillDone).waitFor({ timeout: OPENED_MS });
    await picture(page, 'still-yours');
    await seen(page, sealed.stillDone).click();
    await expect(seen(page, messages.row)).toHaveCount(1);
    await picture(page, 'list-back');
  });
  await test.step('every text is there, and both write on', async () => {
    await seen(page, messages.row).first().click();
    await expectInOrder(page, BEFORE);
    await picture(page, 'chat-back');
    // The one who came back writes first: nobody has to write to them before.
    await say(page, 'I am back.');
    await expect(bubble(ben.page, 'I am back.')).toBeVisible({ timeout: LIVE_MS });
    await say(ben.page, 'Good to have you.');
    await expect(bubble(page, 'Good to have you.')).toBeVisible({ timeout: LIVE_MS });
    if (between !== undefined) {
      // It comes by itself, once, and stands where it was written.
      await expectInOrder(page, [...BEFORE, between, 'I am back.', 'Good to have you.']);
      await expect(bubble(page, between)).toHaveCount(1);
    }
    await picture(page, 'writes-on');
  });
}

/** Signs in with a code from a mail, which opens no private chats by itself. */
async function signInByEmail(page: Page, email: string, next: string): Promise<void> {
  await page.goto(`/sign-in?next=${next}`);
  await page.getByTestId(auth.emailOpen).click();
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await expect(page).toHaveURL((url) => url.pathname === next, { timeout: OPENED_MS });
}

/** The same passkey in another browser, as a password manager brings it there. Its secret for the chats stays behind. */
async function handOver(from: Passkeys, to: Passkeys): Promise<void> {
  const { authenticatorId } = from;
  const { credentials } = await from.client.send('WebAuthn.getCredentials', { authenticatorId });
  for (const credential of credentials) {
    await to.client.send('WebAuthn.addCredential', {
      authenticatorId: to.authenticatorId,
      credential: { ...credential, signCount: credential.signCount + 100 },
    });
  }
}

test.use({ actionTimeout: OPENED_MS });
test.beforeEach(() => {
  test.setTimeout(JOURNEY_MS);
});
test.afterAll(() => {
  switches();
});

/** What the app says of a passkey and private chats, wherever it says it. */
async function expectNoWord(page: Page): Promise<void> {
  const said = [unlock.continue, unlock.open, unlock.locked, unlock.card, settings.accountNotKept];
  for (const id of said) await expect(seen(page, id)).toHaveCount(0);
}

test.describe('before the server lets a passkey keep private chats', () => {
  test.beforeAll(() => {
    switches();
  });

  test('everything is as without one, and an open page takes the change up', async ({
    browser,
  }) => {
    const ben = await somebody(browser, 'pxben', false);
    const ann = await somebody(browser, 'pxann', false);
    const passkeys = await passkeysOf(ann.page);
    await test.step('a passkey is added in the settings, with no word about the chats', async () => {
      await ann.page.goto('/settings/account');
      await seen(ann.page, settings.accountAddPasskey).click();
      await expect(seen(ann.page, settings.accountPasskey)).toHaveCount(1, { timeout: OPENED_MS });
      await ann.page.waitForTimeout(ASKED_MS);
      await expectNoWord(ann.page);
      await picture(ann.page, 'closed-added');
      expect(await countOf(passkeys)).toBe(1);
    });
    await test.step('the first private chat goes with no step between, for both', async () => {
      await ann.page.goto(`/u/${ben.handle}`);
      await seen(ann.page, profile.messageButton).click();
      await say(ann.page, FIRST);
      await expect(bubble(ann.page, FIRST)).toBeVisible({ timeout: OPENED_MS });
      await ben.page.goto('/chats');
      await seen(ben.page, messages.row).first().click({ timeout: OPENED_MS });
      await expect(bubble(ben.page, FIRST)).toBeVisible({ timeout: LIVE_MS });
      await seen(ben.page, messages.requestAccept).click();
      await say(ben.page, ANSWER);
      await expect(bubble(ann.page, ANSWER)).toBeVisible({ timeout: LIVE_MS });
      for (const { page } of [ann, ben]) await expectNoWord(page);
      await picture(ann.page, 'closed-first-chat');
      expect(await countOf(passkeys)).toBe(1);
    });
    await test.step('the settings take the chats off this browser alone', async () => {
      await ben.page.goto('/settings');
      await expect(seen(ben.page, settings.removeChats)).toBeVisible({ timeout: OPENED_MS });
      await expect(seen(ben.page, settings.rowPrivateChats)).toHaveCount(0);
      await picture(ben.page, 'closed-settings');
    });
    await test.step('the passkey signs in elsewhere, and the page says what it says without one', async () => {
      await loseEverything(ann, passkeys);
      await ann.page.goto('/sign-in?next=/chats');
      await ann.page.getByTestId(auth.passkeyButton).click();
      await expect(ann.page).toHaveURL((url) => url.pathname === '/chats', { timeout: OPENED_MS });
      await ann.page.waitForTimeout(ASKED_MS);
      await expectNoWord(ann.page);
      await expect(ann.page.getByText(/passkey/i)).toHaveCount(0);
      const card = seen(ann.page, sealed.card);
      await expect(card).toContainText(t('sealed:card.notHere'));
      await expect(card.getByRole('button', { name: t('unlock:startOver') })).toBeVisible();
      await picture(ann.page, 'closed-elsewhere');
    });
    await test.step('the page that stayed open offers it once the server does', async () => {
      const cara = await somebody(browser, 'pxcara', false);
      const own = await passkeysOf(cara.page);
      await cara.page.goto(`/u/${ben.handle}`);
      await expect(seen(cara.page, profile.messageButton)).toBeVisible();
      await cara.page.evaluate(() => {
        document.documentElement.dataset['stayed'] = 'yes';
      });
      switches('--passkeys');
      await expect
        .poll(() => switchesOf(cara.page).then((now) => now.protectedRecovery.enabled), {
          timeout: SWITCHED_MS,
        })
        .toBe(true);
      // The person comes back to the page.
      await cara.page.evaluate(() => {
        window.dispatchEvent(new Event('visibilitychange'));
      });
      await cara.page.waitForLoadState('networkidle');
      await seen(cara.page, profile.messageButton).click();
      await say(cara.page, FIRST);
      await seen(cara.page, unlock.continue).click({ timeout: OPENED_MS });
      await expect(bubble(cara.page, FIRST)).toBeVisible({ timeout: OPENED_MS });
      await expect.poll(() => countOf(own)).toBe(1);
      expect(await cara.page.evaluate(() => document.documentElement.dataset['stayed'])).toBe(
        'yes',
      );
      await picture(cara.page, 'taken-up');
      await cara.context.close();
    });
    await Promise.all([ann.context.close(), ben.context.close()]);
  });
});

test.describe('once the server lets a passkey keep private chats', () => {
  test.beforeAll(() => {
    switches('--passkeys');
  });

  test('a passkey made at the first private chat brings the chats back', async ({ browser }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, true);
    await loseEverything(ann, passkeys);
    await comeBack(ann, ben);
    await Promise.all([ann.context.close(), ben.context.close()]);
  });

  test('a passkey added later in the settings brings them back as well', async ({ browser }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, false);
    await test.step('adds one to the ways to sign in', async () => {
      await ann.page.goto('/settings/account');
      await seen(ann.page, settings.accountAddPasskey).click();
      await expect(seen(ann.page, settings.accountPasskey)).toHaveCount(1, { timeout: OPENED_MS });
      await expect(seen(ann.page, settings.accountNotKept)).toHaveCount(0);
      expect(await countOf(passkeys)).toBe(1);
      await picture(ann.page, 'added');
    });
    await loseEverything(ann, passkeys);
    await comeBack(ann, ben);
    await Promise.all([ann.context.close(), ben.context.close()]);
  });

  test('a lost phone: what was written in between arrives by itself', async ({ browser }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, true, APART_MS);
    await loseEverything(ann, passkeys);
    await say(ben.page, BETWEEN);
    await expect(bubble(ben.page, BETWEEN)).toBeVisible();
    await comeBack(ann, ben, BETWEEN);
    await expect(bubble(ben.page, BETWEEN)).toHaveCount(1);
    await expect(ben.page.getByText(t('sealed:sending.maybeUnread'))).toHaveCount(0);
    await picture(ben.page, 'the-other-side');
    await Promise.all([ann.context.close(), ben.context.close()]);
  });

  test('a place that is not theirs goes at once with the passkey, also after a first No', async ({
    browser,
  }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, true);
    await ann.page.waitForTimeout(COPIED_MS);
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-real-ip': clientAddress(newRunId()) },
    });
    const page = await other.newPage();
    await test.step('the chats are opened in a second browser', async () => {
      await sharePasskey(ann.page, passkeys, page);
      await page.goto('/sign-in?next=/chats');
      await page.getByTestId(auth.passkeyButton).click();
      await expect(page).toHaveURL((url) => url.pathname === '/chats', { timeout: OPENED_MS });
      await seen(page, sealed.stillDone).click({ timeout: OPENED_MS });
      await expect(seen(page, messages.row)).toHaveCount(1);
      // This browser, the passkey, and the browser that it opened.
      expect(await listChanges(ann.page)).toBe(3);
    });
    await test.step('the first one says No, and the touch is not given', async () => {
      await ann.page.goto('/chats');
      await ann.page.evaluate(closeTheNextWindow);
      await seen(ann.page, sealed.cardNo).click({ timeout: LIVE_MS });
      await seen(ann.page, sealed.removeConfirm).click();
      await expect(seen(ann.page, sealed.cardLeaving)).toBeVisible({ timeout: OPENED_MS });
      await picture(ann.page, 'being-removed');
      expect(await listChanges(ann.page)).toBe(3);
    });
    await test.step('one press and a touch take it off', async () => {
      await countOn(ann.page, passkeys);
      await seen(ann.page, sealed.cardNow).click();
      await expect(seen(ann.page, sealed.cardLeaving)).toHaveCount(0, { timeout: OPENED_MS });
      await expect.poll(() => listChanges(ann.page), { timeout: LIVE_MS }).toBe(4);
      await picture(ann.page, 'removed');
      await expect(seen(page, messages.row)).toHaveCount(0, { timeout: LIVE_MS });
    });
    await Promise.all([ann.context.close(), ben.context.close(), other.close()]);
  });

  test('who came back stays while another browser logs the others out, until a passkey is touched', async ({
    browser,
  }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, true);
    await loseEverything(ann, passkeys);
    const { page } = ann;
    const contexts = [await browser.newContext(), await browser.newContext()];
    const [lost, third] = [await contexts[0]?.newPage(), await contexts[1]?.newPage()];
    if (lost === undefined || third === undefined) throw new Error('There are two more browsers.');
    await test.step('two more browsers sign in with an email', async () => {
      await signInByEmail(lost, ann.email, '/settings/account');
      await signInByEmail(third, ann.email, '/settings');
    });
    await comeBack(ann, ben);

    const press = async (): Promise<void> => {
      await seen(lost, settings.accountRemovePasskey).click();
      await seen(lost, auth.reauthLogoutOthers).click();
    };
    await test.step('one of them logs the others out: who came back stays, with the chats open', async () => {
      await press();
      await expect(third).toHaveURL(/\/sign-in/u, { timeout: LIVE_MS });
      const said = seen(lost, settings.accountStays);
      await expect(said).toContainText('One device is still logged in.');
      await picture(lost, 'one-stays');
      await say(ben.page, 'Still there?');
      await expect(bubble(page, 'Still there?')).toBeVisible({ timeout: LIVE_MS });
      await say(page, 'Still here.');
      await expect(bubble(ben.page, 'Still here.')).toBeVisible({ timeout: LIVE_MS });
    });
    await test.step('pressed again, it still does', async () => {
      await press();
      await expect(seen(lost, settings.accountStays)).toBeVisible();
      await page.reload();
      await expectInOrder(page, BEFORE);
      await picture(page, 'still-open');
    });
    await test.step('with the touch of the passkey it is logged out as well', async () => {
      const own = await passkeysOf(lost);
      await handOver(passkeys, own);
      await seen(lost, settings.accountStaysPasskey).click();
      await expect(seen(lost, settings.accountStays)).toHaveCount(0);
      await expect(page).toHaveURL(/\/sign-in/u, { timeout: LIVE_MS });
      await expect(bubble(page, FIRST)).toHaveCount(0);
      await picture(lost, 'all-out');
      await picture(page, 'logged-out');
    });
    for (const context of [ann.context, ben.context, ...contexts]) await context.close();
  });

  test('chats stay closed in a browser that was logged out, until the person opens them', async ({
    browser,
  }) => {
    const { ann, ben, passkeys } = await twoPeople(browser, true);
    await ann.page.waitForTimeout(COPIED_MS);
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-real-ip': clientAddress(newRunId()) },
    });
    const page = await other.newPage();
    const withPasskey = async (there: Page, givesSecret = true): Promise<void> => {
      await there.goto('/sign-in?next=/chats');
      await there.evaluate((gives) => {
        if (gives) sessionStorage.removeItem('givesNone');
        else sessionStorage.setItem('givesNone', 'yes');
      }, givesSecret);
      await there.getByTestId(auth.passkeyButton).click();
      await expect(there).toHaveURL((url) => url.pathname === '/chats', { timeout: OPENED_MS });
    };
    const everywhere = async (): Promise<void> => {
      await ann.page.goto('/settings/account');
      await seen(ann.page, settings.logoutAll).click();
      await seen(ann.page, settings.logoutAllConfirm).click();
      await expect(ann.page).toHaveURL((url) => url.pathname === '/', { timeout: OPENED_MS });
    };
    await test.step('a second browser has them, also after logging out and in again', async () => {
      await sharePasskey(ann.page, passkeys, page);
      await withPasskey(page);
      await seen(page, sealed.stillDone).click({ timeout: OPENED_MS });
      await expect(seen(page, messages.row)).toHaveCount(1);
      await page.goto('/settings');
      await page.getByTestId(settings.logout).click();
      await expect(page).toHaveURL((url) => url.pathname === '/');
      await signInByEmail(page, ann.email, '/chats');
      await expect(seen(page, messages.row)).toContainText(SECOND, { timeout: OPENED_MS });
      await expect(seen(page, unlock.locked)).toHaveCount(0);
    });
    await test.step('logged out everywhere, the one where it was pressed has them as before', async () => {
      await everywhere();
      await signInByEmail(ann.page, ann.email, '/chats');
      await expect(seen(ann.page, messages.row)).toContainText(SECOND, { timeout: OPENED_MS });
    });
    await test.step('the other one keeps them locked, and the first is asked', async () => {
      await withPasskey(page, false);
      await expect(seen(page, unlock.locked)).toBeVisible({ timeout: OPENED_MS });
      await expect(seen(page, messages.row)).toHaveCount(0);
      await picture(page, 'closed-here');
      await ann.page.goto('/chats');
      await expect(seen(ann.page, sealed.cardYes)).toBeVisible({ timeout: OPENED_MS });
      await picture(ann.page, 'asks');
    });
    await test.step('after a no that one login is logged out, and the next one is a new question', async () => {
      await seen(ann.page, sealed.cardNo).click();
      await picture(ann.page, 'after-no');
      await seen(ann.page, sealed.cardLogOut).click();
      await expect(seen(ann.page, sealed.cardLogOut)).toHaveCount(0);
      await page.goto('/chats');
      await expect(page).toHaveURL(/\/sign-in/u, { timeout: OPENED_MS });
      await withPasskey(page, false);
      await expect(seen(page, unlock.locked)).toBeVisible({ timeout: OPENED_MS });
      await ann.page.goto('/chats');
      await expect(seen(ann.page, sealed.cardYes)).toBeVisible({ timeout: OPENED_MS });
    });
    await test.step('with the yes they open by themselves, with what came meanwhile', async () => {
      await say(ben.page, BETWEEN);
      await seen(ann.page, sealed.cardYes).click();
      await expect(seen(ann.page, sealed.cardYes)).toHaveCount(0);
      await page.bringToFront();
      await expect(seen(page, messages.row)).toContainText(BETWEEN, { timeout: ASKS_AGAIN_MS });
      await seen(page, messages.row).click();
      await expectInOrder(page, [...BEFORE, BETWEEN]);
    });
    await test.step('closed once more, the touch that signs in opens them', async () => {
      await everywhere();
      await withPasskey(page);
      await expect(seen(page, messages.row)).toContainText(BETWEEN, { timeout: OPENED_MS });
      await expect(seen(page, unlock.locked)).toHaveCount(0);
      await picture(page, 'open-again');
    });
    await Promise.all([ann.context.close(), ben.context.close(), other.close()]);
  });

  test('starting in one browser takes the place of nothing that another has begun since', async ({
    browser,
  }) => {
    const ann = await somebody(browser, 'pktwo');
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-real-ip': clientAddress(newRunId()) },
    });
    const page = await other.newPage();
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST') sent.push(new URL(request.url()).pathname);
    });
    // The second browser still hears that the account has a passkey and no list.
    const list = (url: URL): boolean => url.pathname === operationPath('listChatDevices');
    await page.route(list, async (route) => {
      const answer = await route.fetch();
      const said = (await answer.json()) as Record<string, unknown>;
      const json = answer.ok() ? { ...said, entries: [], devices: [], hasRecoveryKey: true } : said;
      await route.fulfill({ response: answer, json });
    });
    await test.step('the second browser shows that they may be somewhere, and begins none', async () => {
      await page.goto('/sign-in?next=/chats');
      await page.getByTestId(auth.emailOpen).click();
      await page.getByTestId(auth.emailField).fill(ann.email);
      await page.getByTestId(auth.emailContinue).click();
      await expect(page.getByTestId(auth.codeField)).toBeVisible();
      await page.getByTestId(auth.codeField).fill(await readCode(page.request, ann.email));
      await expect(seen(page, unlock.startOver)).toBeVisible({ timeout: OPENED_MS });
      await picture(page, 'locked');
    });
    await test.step('a press replaces nothing', async () => {
      await seen(page, unlock.startOver).click();
      await page.unroute(list);
      await seen(page, unlock.startOverConfirm).click();
      await expect(seen(page, unlock.startOverConfirm)).toHaveCount(0, { timeout: OPENED_MS });
      await picture(page, 'nothing-replaced');
      expect(
        sent.filter((path) => path.startsWith(`${operationPath('listChatDevices')}/`)),
      ).toEqual([]);
      expect(await listChanges(ann.page)).toBe(1);
    });
    await Promise.all([ann.context.close(), other.close()]);
  });
});

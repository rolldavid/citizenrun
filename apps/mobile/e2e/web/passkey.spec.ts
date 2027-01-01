import { generateKeyPairSync } from 'node:crypto';

import { MeSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { readCode } from './helpers/mailbox.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { finishSignUp } from './helpers/sign-up.ts';

// Signing up and in with a passkey, with a made-up authenticator that also gives a secret when asked:
// one press where the browser knows of a passkey, two buttons where it does not.

const { auth, onboarding, settings } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 120_000;

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(newRunId()) });
});

async function authenticator(page: Page): Promise<{ client: CDPSession; authenticatorId: string }> {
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

/** The account of the page's session, and how many passkeys it has. */
async function account(page: Page): Promise<{ id: string; passkeyCount: number }> {
  const response = await page.request.get(operationPath('getMe'), {
    headers: await apiHeaders(page),
  });
  expect(response.status()).toBe(200);
  const { id, passkeyCount } = MeSchema.parse(await response.json());
  return { id, passkeyCount };
}

test('a person makes an account with a passkey, and signs in again with one press', async ({
  page,
}) => {
  await watchCsp(page);
  const sent: string[] = [];
  page.on('request', (request) => sent.push(request.postData() ?? ''));
  const { client, authenticatorId } = await authenticator(page);

  await page.goto('/sign-in');
  await expect(page.getByTestId(auth.passkeyButton)).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByTestId(auth.passkeyButton).click();
  // Nothing is found, and none is made before the person says so.
  await expect(page.getByTestId(auth.passkeyCreate)).toHaveText('Create account');
  await expect(page.getByTestId(auth.passkeySignIn)).toHaveText('Sign in');
  expect((await client.send('WebAuthn.getCredentials', { authenticatorId })).credentials).toEqual(
    [],
  );
  await expectNoA11yViolations(page);
  await page.getByTestId(auth.passkeyCreate).click();
  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
  const made = await account(page);
  expect(made.passkeyCount).toBe(1);
  await expectNoCspViolations(page, 'signing up with a passkey');

  // The session is gone, as after a sign-out; what this browser knows of its passkey is not.
  await page.context().clearCookies();
  await page.goto('/sign-in');
  await page.getByTestId(auth.passkeyButton).click();
  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
  expect(await account(page)).toEqual(made);
  // The field's name in quotes: a random key can hold the same three letters.
  expect(sent.join('\n')).not.toMatch(/"(?:prf|clientExtensionResults)\\?"/i);
});

test('a passkey that no account knows leads on to a new account', async ({ page }) => {
  const { client, authenticatorId } = await authenticator(page);
  await page.goto('/sign-in');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  await client.send('WebAuthn.addCredential', {
    authenticatorId,
    credential: {
      credentialId: Buffer.from(newRunId()).toString('base64'),
      isResidentCredential: true,
      rpId: new URL(page.url()).hostname,
      privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      userHandle: Buffer.from('nobody').toString('base64'),
      signCount: 0,
    },
  });
  await page.getByTestId(auth.passkeyButton).click();
  const alert = page.getByRole('alert').filter({ visible: true });
  const signIn = page.getByTestId(auth.passkeySignIn);
  await expect(signIn).toBeVisible();
  // A browser that looks for a passkey by itself has found this one already.
  if (!(await alert.isVisible())) await signIn.click();
  await expect(alert).toHaveText('That passkey has no account here.');
  await page.getByTestId(auth.passkeyCreate).click();
  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
});

test('a way in goes with a sign-in by an older one alone', async ({ context, page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const email = `ways_${runId}@example.test`;
  await signUpThroughApi(context, { email, handle: `ways${runId}`, address: clientAddress(runId) });
  await authenticator(page);
  await page.goto('/settings/account');
  await page.getByTestId(settings.accountAddPasskey).click();
  await expect(page.getByTestId(settings.accountPasskey)).toBeVisible();

  // The passkey is minutes old and the address older: it cannot take the address off.
  await page.getByTestId(settings.accountRemoveEmail).click();
  await expect(page.getByTestId(auth.reauthSheet)).toContainText('Remove');
  await page.getByTestId(auth.reauthSheet).getByTestId(auth.passkeyButton).click();
  await expect(page.getByText(/^You can do this from /)).toBeVisible();
  await expect(page.getByTestId(auth.reauthSheet)).toBeHidden();
  await expect(page.getByTestId(settings.accountRemoveEmail)).toBeVisible();
  await expectNoA11yViolations(page);

  // Nor does it add another.
  await page.getByTestId(settings.accountAddPasskey).click();
  await expect(page.getByTestId(auth.reauthSheet)).toContainText(
    /Sign in with an older way, or wait until \w+/,
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(auth.reauthSheet)).toBeHidden();

  await page.getByTestId(settings.accountRemovePasskey).click();
  await page.getByTestId(auth.reauthEmail).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await expect(page.getByText(/ removed\.$/)).toBeVisible();
  await expect(page.getByTestId(settings.accountPasskey)).toHaveCount(0);
  // It is the last way in now.
  await expect(page.getByTestId(settings.accountRemoveEmail)).toHaveCount(0);
});

test('a new way in is asked for without the passkey, and ended from another device', async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const own = await authenticator(page);
  await page.goto('/sign-in');
  await page.getByTestId(auth.passkeyButton).click();
  await page.getByTestId(auth.passkeyCreate).click();
  await finishSignUp(page, `lost${runId}`);
  await expect(page).not.toHaveURL(/onboarding|sign-in/);

  const elsewhere = await browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'x-real-ip': clientAddress(newRunId()) },
  });
  try {
    // The same passkey on another device, as a password manager brings it there.
    const other = await elsewhere.newPage();
    const { credentials } = await own.client.send('WebAuthn.getCredentials', {
      authenticatorId: own.authenticatorId,
    });
    const synced = await authenticator(other);
    for (const credential of credentials) {
      await synced.client.send('WebAuthn.addCredential', {
        authenticatorId: synced.authenticatorId,
        credential,
      });
    }
    await other.goto('/sign-in');
    await other.getByTestId(auth.passkeyButton).click();
    const signIn = other.getByTestId(auth.passkeySignIn);
    const isIn = expect(other).not.toHaveURL(/sign-in/);
    await Promise.race([isIn, signIn.click().catch(() => undefined)]);
    await isIn;

    await page.goto('/settings/delete-account');
    await page.getByTestId(settings.deleteAction).click();
    await page.getByTestId(settings.deleteConfirm).click();
    await page.getByTestId(auth.reauthLost).click();
    await expectNoA11yViolations(page);
    await page.getByTestId(auth.lostEmail).click();
    const email = `lost_${runId}@example.test`;
    await page.getByTestId(auth.emailField).fill(email);
    await page.getByTestId(auth.emailContinue).click();
    await expect(page.getByTestId(auth.codeField)).toBeVisible();
    await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
    await expect(page.getByTestId(auth.reauthSheet)).toBeHidden();
    await page.goto('/settings/account');
    await expect(page.getByTestId(settings.accountWaiting)).toContainText('Works from');
    await expect(page.getByTestId(settings.accountWaitingCancel)).toBeVisible();
    await expect(page.getByTestId(auth.wayInRequested)).toHaveCount(0);
    await expectNoA11yViolations(page);

    await other.goto('/settings/account');
    await expect(other.getByRole('dialog', { name: t('auth:requested.title') })).toBeVisible();
    await expectNoA11yViolations(other);
    await other.getByTestId(auth.wayInRequestedSignIn).click();
    await other.getByTestId(auth.reauthSheet).getByTestId(auth.passkeyButton).click();
    await expect(other.getByTestId(settings.accountPasskey)).toBeVisible();
    await expect(other.getByTestId(settings.accountWaiting)).toHaveCount(0);
    // The device that asked for it is signed out.
    await expect(page).toHaveURL(/\/sign-in/);
  } finally {
    await elsewhere.close();
  }
});

import { generateKeyPairSync } from 'node:crypto';

import { MeSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// Signing up and in with a passkey, with a made-up authenticator that also gives a secret when asked:
// one press where the browser knows of a passkey, two buttons where it does not.

const { auth, onboarding } = SELECTORS;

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
  expect(sent.join('\n')).not.toMatch(/prf|clientExtensionResults/i);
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

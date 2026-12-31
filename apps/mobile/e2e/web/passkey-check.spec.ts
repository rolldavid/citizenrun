import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// The page that tries a browser's passkeys by hand, with a made-up authenticator that gives a secret
// and one that does not.

async function authenticator(client: CDPSession, hasPrf: boolean): Promise<void> {
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf,
    },
  });
}

async function threeSteps(page: Page): Promise<string> {
  const status = page.getByRole('status');
  await page.goto('/passkey-check');
  await page.getByRole('button', { name: 'Make a passkey' }).click();
  await expect(status).toHaveText('A passkey was made. Go on with step 2.');
  await page.getByRole('button', { name: 'Ask for the secret' }).click();
  await expect(status).toHaveText('It answered. Go on with step 3.');
  await page.getByRole('button', { name: 'Load the page again' }).click();
  await page.getByRole('button', { name: 'Ask once more' }).click();
  await expect(status).toHaveText('It answered. All is measured.');
  return page.locator('#result').innerText();
}

test('says when a passkey gives its secret, and that it is the same each time', async ({
  page,
}) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') sent.push(request.url());
  });
  await authenticator(await page.context().newCDPSession(page), true);
  const result = await threeSteps(page);
  expect(result).toContain('Passkey made: yes');
  expect(result).toContain('Algorithm: ES256 (-7)');
  expect(result).toMatch(/Touches until the secret is there: (one|two)/);
  expect(result).toContain('Same secret each time: yes');
  const codes = new Set(result.match(/[0-9A-F]{4} [0-9A-F]{4}/g));
  expect(codes.size).toBe(1);
  expect(sent).toEqual([]);
  await expectNoA11yViolations(page);
});

test('says that a passkey gives no secret', async ({ page }) => {
  await authenticator(await page.context().newCDPSession(page), false);
  const result = await threeSteps(page);
  expect(result).toContain('Secret when asked: no');
  expect(result).toContain('Touches until the secret is there: it gives none');
  expect(result).not.toMatch(/[0-9A-F]{4} [0-9A-F]{4}/);
});

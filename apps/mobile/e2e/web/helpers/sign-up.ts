import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';
import { t } from './catalog.ts';
import { readCode } from './mailbox.ts';

const { auth, onboarding } = SELECTORS;
const PICKS = ['rent-housing', 'climate', 'schools'] as const;

/**
 * Signs up on the page, as a person does whose press asked for an account: from the prompt over the
 * page or from sign-in to the last step. `onStep` runs at each step before it is answered.
 */
export async function signUpAfterPress(
  page: Page,
  { email, handle }: { email: string; handle: string },
  onStep: (
    step: 'email' | 'code' | 'terms' | 'photo' | 'handle' | 'issues' | 'location',
  ) => Promise<void>,
): Promise<void> {
  // In place where the page opens the prompt, whose email choice leads straight to the email field,
  // and at sign-in elsewhere.
  const inPlace = page.getByRole('dialog').getByRole('button', { name: t('auth:methods.email') });
  const field = page.getByTestId(auth.emailField);
  await expect(inPlace.or(field)).toBeVisible();
  if (await inPlace.isVisible()) {
    await inPlace.click();
    await expect(field).toBeFocused();
  }
  await onStep('email');
  await field.fill(email);
  await page.keyboard.press('Enter');

  await expect(page.getByTestId(auth.codeField)).toBeFocused();
  await onStep('code');
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));

  const agree = page.getByTestId(onboarding.termsAgree);
  await expect(agree).toBeVisible();
  await onStep('terms');
  await agree.press('Space');
  await page.getByTestId(onboarding.termsContinue).click();

  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
  await onStep('photo');
  await page.getByTestId(onboarding.photoSkip).click();

  await expect(page.getByTestId(onboarding.handleField)).toBeVisible();
  await onStep('handle');
  await page.getByTestId(onboarding.handleField).fill(handle);
  await page.getByTestId(onboarding.handleContinue).click();

  await page.getByTestId(onboarding.issuesShowAll).click();
  await onStep('issues');
  for (const pick of PICKS) {
    await page.getByTestId(onboarding.issue.id(pick)).click();
  }
  await page.getByTestId(onboarding.issuesContinue).click();

  await expect(page.getByTestId(onboarding.locationSkip)).toBeVisible();
  await onStep('location');
  await page.getByTestId(onboarding.locationSkip).click();
}

/** The step on screen shows the kept press, under `lead` and in the words of what it is about. */
export async function expectKeptPress(
  page: Page,
  words: string,
  lead: string = t('common:ui.pending.next'),
): Promise<void> {
  // The step before stays mounted, out of sight.
  const row = page.getByTestId(auth.waiting).filter({ visible: true });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(lead);
  await expect(row).toContainText(words);
}

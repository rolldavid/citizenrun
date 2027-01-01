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
  onStep: (step: 'email' | 'code' | 'photo' | 'handle' | 'issues' | 'location') => Promise<void>,
): Promise<void> {
  // In place where the page opens the prompt, and at sign-in elsewhere: either way the email choice leads
  // straight to the email field.
  const inPlace = page.getByRole('dialog').getByRole('button', { name: t('auth:methods.email') });
  const choice = inPlace.or(page.getByTestId(auth.emailOpen));
  await expect(choice).toBeVisible();
  await choice.click();
  const field = page.getByTestId(auth.emailField);
  await expect(field).toBeFocused();
  await onStep('email');
  await field.fill(email);
  await page.keyboard.press('Enter');

  await expect(page.getByTestId(auth.codeField)).toBeFocused();
  await onStep('code');
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));

  await finishSignUp(page, handle, onStep);
}

/** The steps after an account is made, from the photo to the place, each answered as shortly as it can be. */
export async function finishSignUp(
  page: Page,
  handle: string,
  onStep: (step: 'photo' | 'handle' | 'issues' | 'location') => Promise<void> = () =>
    Promise.resolve(),
): Promise<void> {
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

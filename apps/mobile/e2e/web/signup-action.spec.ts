import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { t } from './helpers/catalog.ts';
import { readCode } from './helpers/mailbox.ts';
import { sayYes } from './helpers/nudges.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';

// D-1090: what a visitor pressed is kept in sight through the whole of sign-up and done at its end.

const { auth, office, onboarding, run } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 120_000;
const PICKS = ['rent-housing', 'climate', 'schools'] as const;

/** The step on screen shows the kept press, by the name of what it is about. */
async function waits(page: Page, title: string): Promise<void> {
  // The step before stays mounted, out of sight.
  const row = page.getByTestId(auth.waiting).filter({ visible: true });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(t('common:ui.pending.next'));
  await expect(row).toContainText(t('common:ui.pending.run', { office: title }));
}

test('Run, pressed by a visitor, is asked once when they have signed up', async ({
  page,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const email = `e2e_action_${testInfo.project.name}_${runId}@example.test`;
  const { officeWithDeadline: slug } = readSeedFacts();
  await page.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(runId) });

  // The press asks for an account: in place where its page opens the prompt, whose email choice leads
  // straight to the email field, and at sign-in elsewhere.
  await page.goto(`/office/${slug}`);
  const title = await page.getByRole('heading', { level: 1 }).innerText();
  await page.getByTestId(office.runButton).click();
  const inPlace = page.getByRole('dialog').getByRole('button', { name: t('auth:methods.email') });
  const field = page.getByTestId(auth.emailField);
  await expect(inPlace.or(field)).toBeVisible();
  if (await inPlace.isVisible()) {
    await inPlace.click();
    await expect(field).toBeFocused();
  }
  await waits(page, title);
  await expectNoA11yViolations(page);
  await page.getByTestId(auth.emailField).fill(email);
  await page.keyboard.press('Enter');

  await expect(page.getByTestId(auth.codeField)).toBeFocused();
  await waits(page, title);
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));

  const agree = page.getByTestId(onboarding.termsAgree);
  await expect(agree).toBeVisible();
  await waits(page, title);
  await agree.press('Space');
  await page.getByTestId(onboarding.termsContinue).click();

  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
  await waits(page, title);
  await page.getByTestId(onboarding.photoSkip).click();

  await expect(page.getByTestId(onboarding.handleField)).toBeVisible();
  await waits(page, title);
  await page.getByTestId(onboarding.handleField).fill(`act${runId}`);
  await page.getByTestId(onboarding.handleContinue).click();

  await page.getByTestId(onboarding.issuesShowAll).click();
  await waits(page, title);
  for (const pick of PICKS) {
    await page.getByTestId(onboarding.issue.id(pick)).click();
  }
  await page.getByTestId(onboarding.issuesContinue).click();

  await expect(page.getByTestId(onboarding.locationSkip)).toBeVisible();
  await waits(page, title);
  await page.getByTestId(onboarding.locationSkip).click();

  // The office stands again under the question the press leads to, and nothing runs without a yes.
  await expect(page).toHaveURL(new RegExp(`/office/${slug}$`));
  const question = page.getByTestId(run.question);
  await expect(question).toBeVisible();
  await expect(question).toContainText(title);
  await expectNoA11yViolations(page);
  await sayYes(page);
  await expect(page.getByTestId(run.celebration)).toContainText(title);

  // The run plan of that office opens, and nothing else says what was done.
  await expect(page).toHaveURL(new RegExp(`/office/${slug}/run$`));
  await expect(page.getByTestId(auth.actionFinished)).toHaveCount(0);
  await expect(page.getByTestId(auth.waiting)).toHaveCount(0);

  // It was done once: the page opened again does nothing.
  await page.goto(`/office/${slug}`);
  await expect(page.getByTestId(office.runButton)).toHaveAccessibleName(
    new RegExp(`^${t('common:ui.actions.running')}`),
  );
  await expect(page.getByTestId(run.question)).toHaveCount(0);
  await expect(page.getByTestId(auth.actionFinished)).toHaveCount(0);
});

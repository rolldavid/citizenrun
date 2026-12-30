import { expect, test } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { t } from './helpers/catalog.ts';
import { sayYes } from './helpers/nudges.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { expectKeptPress, signUpAfterPress } from './helpers/sign-up.ts';

// D-1090: what a visitor pressed is kept in sight through the whole of sign-up and done at its end.

const { auth, campaigns, office, run } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 120_000;

test('Run, pressed by a visitor, is asked once when they have signed up', async ({
  page,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const email = `e2e_action_${testInfo.project.name}_${runId}@example.test`;
  const { officeWithDeadline: slug } = readSeedFacts();
  await page.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(runId) });

  await page.goto(`/office/${slug}`);
  const title = await page.getByRole('heading', { level: 1 }).innerText();
  await page.getByTestId(office.runButton).click();
  await signUpAfterPress(page, { email, handle: `act${runId}` }, async (step) => {
    await expectKeptPress(page, t('common:ui.pending.run', { office: title }));
    if (step === 'email') await expectNoA11yViolations(page);
  });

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

test('Follow, pressed by a visitor, is done once when they have signed up', async ({
  page,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const email = `e2e_follow_${testInfo.project.name}_${runId}@example.test`;
  const { officeWithDeadline: slug } = readSeedFacts();
  await page.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(runId) });
  const follows: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'POST' && /^\/v1\/offices\/[^/]+\/follow$/.test(pathname)) {
      follows.push(pathname);
    }
  });

  await page.goto(`/office/${slug}`);
  const title = await page.getByRole('heading', { level: 1 }).innerText();
  const follow = page.getByTestId(office.followButton).filter({ visible: true });
  await follow.click();
  await signUpAfterPress(page, { email, handle: `fol${runId}` }, () =>
    expectKeptPress(page, t('common:ui.pending.followOffice', { office: title })),
  );

  // Back where it was pressed, the office is followed and the page says so.
  await expect(page).toHaveURL(new RegExp(`/office/${slug}$`));
  await expect(follow).toHaveText(t('common:ui.actions.following'));
  await expect(page.getByTestId(auth.actionFinished)).toContainText(title);
  await expect(page.getByTestId(auth.waiting)).toHaveCount(0);
  await expectNoA11yViolations(page);

  // It was done once, and it is kept: the office stands in Campaigns.
  await page.goto(`/office/${slug}`);
  await expect(follow).toHaveText(t('common:ui.actions.following'));
  await expect(page.getByTestId(auth.actionFinished)).toHaveCount(0);
  await page.goto('/campaigns');
  await expect(page.getByTestId(campaigns.row)).toHaveCount(1);
  await expect(page.getByTestId(campaigns.row)).toContainText(title);
  expect(follows).toHaveLength(1);
});

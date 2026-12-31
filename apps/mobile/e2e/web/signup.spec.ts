/// <reference lib="dom" />
import { LocationResultSchema, MeSchema, formatNumber } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page, Response } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import { readCode } from './helpers/mailbox.ts';
import { waitForMapReady } from './helpers/map.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';
import { shot, steadyText } from './helpers/shot.ts';

// TEST-e2e-signup: a first-time sign-up from the start to Explore, in all four projects, with
// BUD-signup-time's guard on the machine time from the first press on the sign-in screen to Explore.

const { auth, explore, landing, onboarding } = SELECTORS;

/** BUD-signup-time's regression guard: the machine time of steps 2 to 9. */
const SIGNUP_BUDGET_MS = 15_000;
const JOURNEY_TIMEOUT_MS = 120_000;
/** A handle the seed holds, so the check answers that it is taken. */
const TAKEN_HANDLE = 'seed_user_01';
const PICKS = ['rent-housing', 'climate', 'schools'] as const;
const STARRED = 'rent-housing';
/** A ZIP code of Durham, NC, whose centre the sample bundle holds. */
const ZIP = '27701';
/** One no table of ZIP codes holds. */
const UNKNOWN_ZIP = '00000';
/** The locale every project runs in, which the reveal writes its counts in. */
const LOCALE = 'en-US';
/** Whether a response answers the method and the API path given. */
function answers(method: string, path: string): (response: Response) => boolean {
  return (response) =>
    response.request().method() === method && new URL(response.url()).pathname === path;
}

/** `GET /v1/me` as the page's session: its status, and the account when it answers 200. */
async function readMe(page: Page): Promise<{ status: number; me: Me | null }> {
  const response = await page.request.get(operationPath('getMe'), {
    headers: await apiHeaders(page),
  });
  if (response.status() !== 200) {
    return { status: response.status(), me: null };
  }
  return { status: 200, me: MeSchema.parse(await response.json()) };
}

/** The account behind the page's session; fails when there is none. */
async function signedInMe(page: Page): Promise<Me> {
  const { status, me } = await readMe(page);
  expect(status, 'GET /v1/me answers 200').toBe(200);
  if (me === null) {
    throw new Error('GET /v1/me answered no account');
  }
  return me;
}

/** What a capture draws in place of the run id: as many characters as the id has, the same every run. */
const STEADY_RUN_ID = 'mx0run0000000000';

test('a new person signs up and reaches Explore', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const email = `e2e_${testInfo.project.name}_${runId}@example.test`;
  const handle = `e2e${runId}`;
  if (baseURL === undefined) {
    throw new Error('The project has no base URL');
  }
  await page.setExtraHTTPHeaders({ 'x-real-ip': clientAddress(runId) });
  await freezeClock(page);

  // Step 1: a visitor with no session starts on the landing. "Sign in" opens the sign-in screen,
  // which offers both ways in.
  await page.goto('/');
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  const logIn = page.getByTestId(landing.signIn);
  await expect(logIn).toBeVisible();
  await expectNoA11yViolations(page);
  await shot(page, 'signup-welcome');
  await logIn.click();
  await expect(page.getByTestId(auth.signIn)).toBeVisible();

  // Step 2: email, the address, continue. The machine time starts at the first press.
  const startedAt = Date.now();
  // The checks' own scans and captures are the test's work, not the app's: their time is kept out
  // of the machine time, so the guard measures the journey and not how busy the machine is.
  let toolingMs = 0;
  const untimed = async (work: () => Promise<void>): Promise<void> => {
    const at = Date.now();
    try {
      await work();
    } finally {
      toolingMs += Date.now() - at;
    }
  };
  await page.getByTestId(auth.emailOpen).click();
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  const url = page.url();
  const urlHoldsEmail = url.includes(email) || url.includes(encodeURIComponent(email));
  expect(urlHoldsEmail, 'the URL holds no email').toBe(false);
  await untimed(() => expectNoA11yViolations(page));
  // The sentence names the email, whose run id would move its line breaks from run to run.
  await untimed(() => steadyText(page, runId, STEADY_RUN_ID.slice(0, runId.length)));
  await untimed(() => shot(page, 'signup-code'));

  // Step 3: the code from the dev mailbox; the field sends it at the sixth digit. The web has no
  // store signal and sign-up asks no age (D-897), so the account is made at once and its first step
  // follows: no box and no stage stands between (D-1220). No session exists before the code.
  expect((await readMe(page)).status, 'no session before the code').toBe(401);
  const code = await readCode(page.request, email);
  await page.getByTestId(auth.codeField).fill(code);
  await expect(page.getByTestId(onboarding.photoSkip)).toBeVisible();
  await expect(page.locator('[data-testid^="onboarding.age"]'), 'no age is asked').toHaveCount(0);
  await expect(page.getByRole('checkbox'), 'nothing to tick').toHaveCount(0);

  // Step 4: the three documents are recorded with the account (D-351).
  await expect(page.locator('[data-testid*="ai-consent"]'), 'no AI question').toHaveCount(0);
  const consented = await signedInMe(page);
  for (const agreement of [
    consented.consents.terms,
    consented.consents.contentPolicy,
    consented.consents.privacyPolicy,
  ]) {
    expect(agreement.agreedVersion).not.toBeNull();
    expect(agreement.agreedVersion).toBe(agreement.currentVersion);
  }
  expect(consented.consents.needed).toEqual([]);
  expect(consented.consents, 'no AI-screening answer is held').not.toHaveProperty('aiScreening');
  // The account records that no age signal came, and claims no result.
  expect(consented.age?.method).toBe('none');
  expect(consented.age?.sourceTier).toBeNull();
  await untimed(() => expectNoA11yViolations(page));

  // Step 6: choosing is the step's one action, and skipping stands right under it.
  await untimed(() => shot(page, 'signup-photo'));
  const skip = page.getByTestId(onboarding.photoSkip);
  const choose = page.getByTestId(onboarding.photoChoose);
  await expect(page.getByTestId(onboarding.photoContinue), 'nothing to send yet').toHaveCount(0);
  await expect(skip).toBeEnabled();
  await expect(skip).toBeInViewport();
  await expect(choose).toBeEnabled();
  await expect(choose).toBeInViewport();
  await untimed(() => expectNoA11yViolations(page));

  // Step 6b: skip the photo.
  await skip.click();
  await expect(page.getByTestId(onboarding.handleField)).toBeVisible();
  await untimed(() => expectNoA11yViolations(page));

  // Step 7: a taken handle, then a free one; the field's description is the check's answer.
  const handleField = page.getByTestId(onboarding.handleField);
  await handleField.fill(TAKEN_HANDLE);
  await expect(page.getByTestId(onboarding.handleStatus)).toHaveAccessibleDescription(
    t('onboarding:handle.taken'),
  );
  await handleField.fill(handle);
  await expect(page.getByTestId(onboarding.handleStatus)).toHaveAccessibleDescription(
    t('onboarding:handle.freeNamed', { handle }),
  );
  await untimed(() => expectNoA11yViolations(page));
  await untimed(() => shot(page, 'signup-handle'));
  await page.getByTestId(onboarding.handleContinue).click();

  // Step 8: two picks are not enough.
  const [first, second, third] = PICKS;
  await page.getByTestId(onboarding.issuesShowAll).click();
  await page.getByTestId(onboarding.issue.id(first)).click();
  await page.getByTestId(onboarding.issue.id(second)).click();
  await expect(page.getByTestId(onboarding.issuesContinue)).toBeDisabled();
  await untimed(() => expectNoA11yViolations(page));

  // Step 8b: a third pick and one star.
  await page.getByTestId(onboarding.issue.id(third)).click();
  const star = page.getByTestId(onboarding.issueStar.id(STARRED));
  await star.click();
  await expect(page.getByTestId(onboarding.issuesContinue)).toBeEnabled();
  await expect(star).toHaveAttribute('aria-checked', 'true');
  await untimed(() => expectNoA11yViolations(page));
  await untimed(() => shot(page, 'signup-issues'));

  // Step 8c: on to the location step.
  await page.getByTestId(onboarding.issuesContinue).click();
  await expect(page.getByTestId(onboarding.locationSkip)).toBeVisible();
  await untimed(() => expectNoA11yViolations(page));

  // Step 9: a ZIP code finds the districts, the reveal shows them with the counts of the
  // answer it renders, and sign-up ends in Explore with their offices. The machine time stops when the
  // first office card is visible.
  let elapsedMs = 0;
  await test.step("ends sign-up in Explore with the offices of the person's districts", async () => {
    const requested: string[] = [];
    const onRequest = (request: { url(): string }): void => {
      requested.push(request.url());
    };
    page.on('request', onRequest);
    // One field, one way on and one way past: no address, no list and no question to the device.
    const zip = page.getByTestId(onboarding.locationZip);
    const find = page.getByTestId(onboarding.locationFind);
    await expect(zip).toBeVisible();
    await expect(page.getByTestId(onboarding.locationSkip)).toBeVisible();
    await expect(page.getByRole('combobox')).toHaveCount(0);

    // Too short, then one we do not know: each is said on the field and leaves the person there.
    await zip.fill('277');
    await find.click();
    await expect(zip).toHaveAccessibleDescription(t('common:ui.zip.invalid'));
    await zip.fill(UNKNOWN_ZIP);
    await find.click();
    await expect(zip).toHaveAccessibleDescription(t('onboarding:location.unknownZip'));
    await untimed(() => expectNoA11yViolations(page));

    const located = page.waitForResponse(answers('PUT', operationPath('setLocation')));
    await zip.fill(ZIP);
    await find.click();

    const answer = await located;
    expect(answer.status(), 'PUT /v1/me/location answers 200').toBe(200);
    const result = LocationResultSchema.parse(await answer.json());
    expect(result.outcome).toBe('matched');
    expect(answer.request().postDataJSON(), 'the ZIP code is all that is sent').toEqual({
      address: ZIP,
    });
    expect(new URL(answer.url()).search, 'the ZIP code travels only in the body').toBe('');
    // A ZIP code says for certain only what covers the whole state; the rest may include the person.
    expect(result.exactDistrictCount, 'at least the state').toBeGreaterThanOrEqual(1);
    expect(result.districts.filter((district) => district.approximate)).not.toEqual([]);

    // The reveal shows the counts of the answer it renders.
    const summary = page.getByTestId(onboarding.revealSummary);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(formatNumber(result.exactDistrictCount, LOCALE));
    await expect(summary).toContainText(formatNumber(result.officeCount, LOCALE));
    await expect(page.getByTestId(onboarding.revealMayInclude)).toBeVisible();
    const outlined = result.districts.some(
      (district) => !district.approximate && district.outline !== null,
    );
    if (outlined) {
      await expect(page.getByTestId(onboarding.revealMap)).toBeVisible();
    }
    const proceed = page.getByTestId(onboarding.revealContinue);
    await expect(proceed).toBeEnabled();
    await untimed(() => expectNoA11yViolations(page));
    await untimed(() => shot(page, 'signup-reveal'));

    await proceed.click();
    await expect(page).toHaveURL(new URL('/explore', baseURL).href);
    await expect(page.locator(`[data-testid^="${explore.gridList}-"]`).first()).toBeVisible();
    elapsedMs = Date.now() - startedAt - toolingMs;
    await untimed(async () => {
      // A wide window has the map beside the list.
      if (testInfo.project.name.startsWith('desktop')) await waitForMapReady(page);
      await shot(page, 'signup-explore');
    });

    const done = await signedInMe(page);
    expect(done.onboardingStep).toBe('done');
    expect(done.handle === handle, 'the account holds the handle typed').toBe(true);
    expect(done.issues).toHaveLength(PICKS.length);
    expect(done.issues).toEqual(
      expect.arrayContaining(PICKS.map((issueId) => ({ issueId, starred: issueId === STARRED }))),
    );
    expect(done.location.isSet, 'the account holds the districts found').toBe(true);
    expect(done.location.precision).toBe('approx');
    await untimed(() => expectNoA11yViolations(page));

    // No ZIP code reached a URL while the step ran (INV-40).
    page.off('request', onRequest);
    expect(
      requested.filter((url) => url.includes(ZIP) || url.includes(UNKNOWN_ZIP)),
      'no request URL holds the ZIP code',
    ).toEqual([]);
  });

  await testInfo.attach('signup-machine-ms', {
    body: String(elapsedMs),
    contentType: 'text/plain',
  });
  await testInfo.attach('signup-checks-ms', {
    body: String(toolingMs),
    contentType: 'text/plain',
  });
  expect(elapsedMs, 'sign-up takes under 15 seconds of machine time').toBeLessThan(
    SIGNUP_BUDGET_MS,
  );
});

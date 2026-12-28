/// <reference lib="dom" />
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  DeclarationDetailSchema,
  DeclarationViewPageSchema,
  EmailStartResultSchema,
  LIMITS,
  MeSchema,
  OfficeListPageSchema,
  RUN_STEP_IDS,
  formatDate,
  localDateTimeIn,
} from '@citizenrun/shared';
import type {
  RunPlan,
  StartEmailSignInBody,
  UpdateDeclarationBody,
  VerifyEmailSignInBody,
} from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, Page, Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import {
  bringRunnersIntoView,
  expectNoA11yViolations,
  expectNoA11yViolationsAtRunners,
} from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { closeAppBar } from './helpers/app-bar.ts';
import { common, t } from './helpers/catalog.ts';
import { E2E_NOW, freezeClock } from './helpers/clock.ts';
import { readCode } from './helpers/mailbox.ts';
import {
  nudge,
  pressRun,
  pressRunAndSayYes,
  sayYes,
  withdrawInPlace,
  withdrawRun,
} from './helpers/nudges.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-run: Run on a partisan office, the plan's deadlines following the chosen ballot line,
// every dated step's source and caution, the public listing, the calendar file and the nudge that
// follows Run once a visit, as seed user 05 in all four projects. The projects run one after
// another on one database, so the journey leaves the user as it found them: not public, not
// running.

const { appbar, office, run, shell } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 180_000;
/** The seed user every step is signed in as, and the one client address it sends (TC-26). */
const SEED_USER = { handle: 'seed_user_05', email: 'seed_user_05@example.test' } as const;
const SEED_USER_ADDRESS = '198.51.100.105';
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** The saved session of the seed user, shared with the form journey; git-ignored. */
const STATE_FILE = resolve(MOBILE_DIR, `e2e/.auth/${SEED_USER.handle}.json`);
/** The step rows' flags change with the date, inside rows whose ids are not live. */
const STEP_DEADLINES = `[data-testid="${run.stepDeadline}"]`;
/** A source line's confidence, in its own words. */
const CONFIDENCE = /(High|Medium|Low) confidence/;
const CALENDAR_LINE = /^DTSTART;VALUE=DATE:/m;

const SeedFactsSchema = z.object({ partisanOffice: z.string().min(1) });

/** The seed facts; a missing file or key, or no partisan office in the sample, fails the journey. */
function seedFacts(): z.infer<typeof SeedFactsSchema> {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

/** Whether the saved session still answers as the seed user: a reseeded stack ends it. */
async function stateIsValid(browser: Browser, baseURL: string): Promise<boolean> {
  if (!existsSync(STATE_FILE)) {
    return false;
  }
  const context = await browser.newContext({
    baseURL,
    storageState: STATE_FILE,
    extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  });
  try {
    const page = await context.newPage();
    const response = await context.request.get(operationPath('getMe'), {
      headers: await apiHeaders(page),
    });
    if (response.status() !== 200) {
      return false;
    }
    return MeSchema.parse(await response.json()).handle === SEED_USER.handle;
  } finally {
    await context.close();
  }
}

/**
 * The seed user's saved session, signed in once for the four projects through the real email-code
 * routes, the code read from the dev mailbox. Nothing typed is printed.
 */
async function seedUserState(browser: Browser, baseURL: string | undefined): Promise<string> {
  if (baseURL === undefined) {
    throw new Error('The project has no base URL');
  }
  if (await stateIsValid(browser, baseURL)) {
    return STATE_FILE;
  }
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  });
  try {
    const page = await context.newPage();
    const headers = await apiHeaders(page);
    const { request } = context;
    const startBody: StartEmailSignInBody = { email: SEED_USER.email };
    const started = await request.post(operationPath('startEmailSignIn'), {
      headers,
      data: startBody,
    });
    expect(started.status(), 'E-AUTH-01 starts the sign-in').toBe(200);
    const { pendingToken } = EmailStartResultSchema.parse(await started.json());
    const code = await readCode(request, SEED_USER.email);
    const verifyBody: VerifyEmailSignInBody = { pendingToken, code, intent: 'sign_in' };
    const verified = await request.post(operationPath('verifyEmailSignIn'), {
      headers,
      data: verifyBody,
    });
    expect(verified.status(), 'E-AUTH-02 signs the seed user in').toBe(200);
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    await context.storageState({ path: STATE_FILE });
  } finally {
    await context.close();
  }
  return STATE_FILE;
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': SEED_USER_ADDRESS },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await seedUserState(browser, baseURL));
  },
});

/** An operation's path with its one path parameter filled in. */
function pathOf(operationId: string, value: string): string {
  return operationPath(operationId).replace(/\{[^}]+\}/, encodeURIComponent(value));
}

/** Whether an answer is to `method` on exactly `path`. */
function answers(response: Response, method: string, path: string): boolean {
  return response.request().method() === method && new URL(response.url()).pathname === path;
}

/** The pathname pattern of E-RUN-01 (any office) and of E-RUN-03 (any declaration). */
const RUN_PATH = new RegExp(`^${operationPath('runForOffice').replace(/\{[^}]+\}/, '[^/]+')}$`);
const DECLARATION_PATH = new RegExp(
  `^${operationPath('getDeclaration').replace(/\{[^}]+\}/, '[^/]+')}$`,
);

/** The answer that opens the plan: E-RUN-01 after a press on Run, E-RUN-03 after one on Running. */
function opensPlan(response: Response, running: boolean): boolean {
  const { pathname } = new URL(response.url());
  const method = response.request().method();
  return running
    ? method === 'GET' && DECLARATION_PATH.test(pathname)
    : method === 'POST' && RUN_PATH.test(pathname);
}

/**
 * The closing date the deadline block shows for a plan, as presentDeadlineBlock writes it: with
 * its weekday in the browser's current year, with its year otherwise; null when the plan has none.
 */
function closingDateOf(plan: RunPlan): string | null {
  const closesOn =
    plan.track === null ? (plan.election?.filingDeadline?.date ?? null) : plan.track.closesOn;
  if (closesOn === null) {
    return null;
  }
  const thisYear = localDateTimeIn(plan.track?.timezone ?? null, E2E_NOW).date.slice(0, 4);
  return formatDate(
    closesOn,
    'en-US',
    closesOn.slice(0, 4) === thisYear ? 'weekdayShort' : 'medium',
  );
}

/** The deadline block shows the plan's closing date, or says it is not known yet. */
async function expectDeadlineOf(page: Page, plan: RunPlan): Promise<void> {
  const date = closingDateOf(plan);
  const block = page.getByTestId(run.deadline);
  if (date === null) {
    await expect(block).toContainText(common.notKnownYet, { ignoreCase: true });
  } else {
    await expect(block).toContainText(date);
  }
}

/** Chooses a ballot line and waits for its E-RUN-04 answer; the plan it answers with. */
async function chooseLine(page: Page, declarationId: string, option: string): Promise<RunPlan> {
  const [response] = await Promise.all([
    page.waitForResponse((each) =>
      answers(each, 'PATCH', pathOf('updateDeclaration', declarationId)),
    ),
    page.getByTestId(option).click(),
  ]);
  expect(response.status(), `E-RUN-04 answers the choice of ${option}`).toBe(200);
  return DeclarationDetailSchema.parse(await response.json()).plan;
}

/** Whether a switch or a radio is on. */
async function isOn(page: Page, testID: string): Promise<boolean> {
  return (await page.getByTestId(testID).getAttribute('aria-checked')) === 'true';
}

/**
 * Leaves the plan for the office page: the sheet's close control on a phone, the plan's own back
 * control on a desktop, where the office page under it keeps a back control of its own.
 */
async function closePlan(page: Page, projectName: string): Promise<void> {
  if (projectName.startsWith('phone')) {
    await page.getByTestId(run.close).click();
    return;
  }
  await page.getByTestId(run.sheet).getByTestId(shell.appBarBack).click();
}

/** Turns the declaration private through the plan's switch when it is public. */
async function turnPublicOff(page: Page, declarationId: string): Promise<void> {
  if (!(await isOn(page, run.publicToggle))) {
    return;
  }
  const [response] = await Promise.all([
    page.waitForResponse((each) =>
      answers(each, 'PATCH', pathOf('updateDeclaration', declarationId)),
    ),
    page.getByTestId(run.publicToggle).click(),
  ]);
  expect(response.status(), 'E-RUN-04 turns the declaration private').toBe(200);
  await expect(page.getByTestId(run.publicToggle)).not.toBeChecked();
}

/** Leaves the user as the journey found them, through the API: private, then withdrawn. */
async function resetThroughApi(page: Page, declarationId: string): Promise<void> {
  const { request } = page.context();
  const headers = await apiHeaders(page);
  const body: UpdateDeclarationBody = { isPublic: false };
  await request.patch(pathOf('updateDeclaration', declarationId), { headers, data: body });
  await request.delete(pathOf('withdrawDeclaration', declarationId), { headers });
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await freezeClock(page);
});

test('the run journey: plan, deadlines, sources, public listing and calendar', async ({
  page,
}, testInfo) => {
  const { partisanOffice } = seedFacts();
  const officePath = `/office/${partisanOffice}`;
  let declarationId: string | null = null;
  let reset = false;
  try {
    // Step 1: Run opens the plan. The user starts not running, so the press declares, and the nudge
    // that follows it stands in the plan once the announcement bar is closed (D-552).
    let plan: RunPlan;
    {
      await withdrawRun(page, partisanOffice);
      await page.goto(officePath);
      const runButton = page.getByTestId(office.runButton);
      await expect(runButton).toBeEnabled();
      await expect(page.getByTestId(appbar.close)).toBeVisible();
      await closeAppBar(page);
      const name = (await runButton.getAttribute('aria-label')) ?? '';
      const running = name.startsWith(common.ui.actions.running);
      // The press asks first, and "Not now" leaves everything as it was.
      if (!running) {
        // The page is read with the question over it, and keeps its place behind it.
        await bringRunnersIntoView(page);
        await runButton.click();
        await expect(page.getByTestId(run.question)).toBeVisible();
        await expectNoA11yViolations(page);
        await page.getByTestId(run.questionPart.id('no')).click();
        await expect(page.getByTestId(run.question)).toHaveCount(0);
        await expect(runButton).toBeFocused();
        await expect(page).toHaveURL(new RegExp(`${officePath}$`));
      }
      const [response] = await Promise.all([
        page.waitForResponse((each) => opensPlan(each, running)),
        pressRunAndSayYes(page, running),
      ]);
      // An open declaration answers 200 and a new one 201.
      expect([200, 201], 'the plan is answered').toContain(response.status());
      const detail = DeclarationDetailSchema.parse(await response.json());
      declarationId = detail.declaration.id;
      plan = detail.plan;
      await expect(page).toHaveURL(new RegExp(`${officePath}/run$`));
      await expect(page.getByTestId(run.sheet)).toBeVisible();
      await expect(nudge(page, 'after_run')).toBeVisible();
      await expectNoA11yViolations(page);
      await shot(page, 'run-sheet');
    }

    // Step 2: the party's primary, then independent; the deadline follows the chosen line.
    {
      const party = page.locator(`[data-testid^="${run.ballotLine.id('party-')}"]`).first();
      await expect(party).toBeVisible();
      const partyID = await party.getAttribute('data-testid');
      if (partyID === null) {
        throw new Error('The party option has no test id');
      }
      if (!(await isOn(page, partyID))) {
        plan = await chooseLine(page, declarationId, partyID);
      }
      expect(plan.ballotLine, 'the party line is chosen').toMatch(/^party:/);
      await expectDeadlineOf(page, plan);

      plan = await chooseLine(page, declarationId, run.ballotLine.id('independent'));
      expect(plan.ballotLine, 'the independent line is chosen').toBe('independent');
      await expectDeadlineOf(page, plan);
      await expect(page.getByTestId(run.ballotLine.id('independent'))).toBeChecked();
      await expectNoA11yViolations(page);
      await shot(page, 'run-plan', { mask: [STEP_DEADLINES] });
    }

    // Step 3: every dated step's sheet shows its source, its confidence and the caution (D-356).
    {
      let dated = 0;
      for (const stepId of RUN_STEP_IDS) {
        const row = page.getByTestId(run.step.id(stepId));
        if ((await row.count()) === 0 || (await row.getByTestId(run.stepDeadline).count()) === 0) {
          continue;
        }
        dated += 1;
        await row.click();
        const sheet = page.getByTestId(run.stepSheet);
        await expect(sheet, stepId).toBeVisible();
        const source = sheet.getByTestId(run.stepSource);
        if ((await source.count()) > 0) {
          await expect(source, `${stepId}: its source and confidence`).toHaveText(CONFIDENCE);
        } else {
          // A date whose proof is missing says so in place of the source row.
          await expect(sheet, `${stepId}: no source`).toContainText(t('run:steps.sourceNotKnown'));
        }
        await expect(sheet, `${stepId}: the caution`).toContainText(common.confirmBeforeFiling);
        await page.keyboard.press('Escape');
        await expect(sheet, stepId).toBeHidden();
      }
      expect(dated, 'the plan has a dated step').toBeGreaterThan(0);
      await expectNoA11yViolations(page);
    }

    // Step 4: in public, the office page lists the user as not verified.
    {
      const toggle = page.getByTestId(run.publicToggle);
      if (!(await isOn(page, run.publicToggle))) {
        await toggle.click();
        const dialog = page.getByTestId(run.publicDialog);
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(t('run:public.confirmTitle'));
        const [response] = await Promise.all([
          page.waitForResponse((each) =>
            answers(each, 'PATCH', pathOf('updateDeclaration', declarationId ?? '')),
          ),
          page.getByTestId(run.publicConfirm).click(),
        ]);
        expect(response.status(), 'E-RUN-04 makes the declaration public').toBe(200);
      }
      await expect(toggle).toBeChecked();
      await closePlan(page, testInfo.project.name);
      await expect(page).toHaveURL(new RegExp(`${officePath}$`));
      const declared = page.getByTestId(office.declaredRunners);
      await expect(declared).toContainText(SEED_USER.handle);
      await expect(declared).toContainText(t('office:running.declared'));
      await declared.scrollIntoViewIfNeeded();
      await expectNoA11yViolationsAtRunners(page);
      await shot(page, 'run-public');
    }

    // Step 5: the calendar file downloads as text/calendar with all-day dates (D-172).
    {
      await page.goto(`${officePath}/run`);
      await expect(page.getByTestId(run.sheet)).toBeVisible();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId(run.calendarDownload).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/\.ics$/);
      const text = readFileSync(await download.path(), 'utf8');
      expect(text).toContain('BEGIN:VCALENDAR');
      expect(text).toMatch(CALENDAR_LINE);
      // The context's session cookie authorizes E-CAL-01, which needs no client header.
      const again = await page.request.get(download.url());
      expect(again.status(), 'E-CAL-01 answers').toBe(200);
      expect(again.headers()['content-type'] ?? '').toMatch(/^text\/calendar/);
      await expectNoA11yViolations(page);
    }

    // Step 6: Run asks for its nudge again, and it shows once in a visit. The calendar step loaded
    // the page anew, so the first press here is a new visit's first.
    {
      const runAgain = async (): Promise<void> => {
        await closePlan(page, testInfo.project.name);
        await expect(page).toHaveURL(new RegExp(`${officePath}$`));
        await withdrawInPlace(page, partisanOffice);
        const answered = page.waitForResponse((each) => opensPlan(each, false));
        await pressRun(page);
        declarationId = DeclarationDetailSchema.parse(await (await answered).json()).declaration.id;
      };
      await runAgain();
      await expect(nudge(page, 'after_run')).toBeVisible();
      await expectNoA11yViolations(page);
      await runAgain();
      await page.waitForLoadState('networkidle');
      await expect(nudge(page, 'after_run')).toHaveCount(0);
      await expectNoA11yViolations(page);
    }

    // Reset: private, then withdrawn, so the next project starts as this one did.
    {
      await turnPublicOff(page, declarationId);
      await page.getByTestId(run.withdraw).click();
      const [response] = await Promise.all([
        page.waitForResponse((each) =>
          answers(each, 'DELETE', pathOf('withdrawDeclaration', declarationId ?? '')),
        ),
        page.getByTestId(run.withdrawConfirm).click(),
      ]);
      expect(response.ok(), 'E-RUN-05 withdraws the declaration').toBe(true);
      reset = true;
      await expect(page).toHaveURL(new RegExp(`${officePath}$`));
      await expect(page.getByTestId(office.runButton)).toHaveAccessibleName(
        common.ui.actions.runLong,
      );
    }
  } finally {
    // A journey that stopped half way still leaves the user as it found them.
    if (!reset && declarationId !== null) {
      await resetThroughApi(page, declarationId);
    }
  }
});

test('with three runs open, Run offers to drop one and starts the new one', async ({ page }) => {
  const { request } = page.context();
  const headers = await apiHeaders(page);
  const openRuns = async () => {
    const read = await request.get(operationPath('listMyDeclarations'), {
      headers,
      params: { status: 'open', limit: '50' },
    });
    expect(read.status(), 'E-RUN-02 lists the open declarations').toBe(200);
    return DeclarationViewPageSchema.parse(await read.json()).items;
  };
  const before = new Set((await openRuns()).map((item) => item.id));
  try {
    const listed = await request.get(operationPath('listOffices'), {
      headers,
      params: { scope: 'nation' },
    });
    expect(listed.status(), 'E-EXP-01 lists offices').toBe(200);
    const offices = OfficeListPageSchema.parse(await listed.json()).items.filter(
      (item) => !item.placeholder && !item.viewer.running,
    );
    for (const each of offices.splice(0, LIMITS.openRunsAtOnce - before.size)) {
      const made = await request.post(pathOf('runForOffice', each.id), { headers, data: {} });
      expect(made.status(), 'E-RUN-01 starts a run below the limit').toBe(201);
    }
    const three = await openRuns();
    expect(three).toHaveLength(LIMITS.openRunsAtOnce);
    const dropped = three.find((item) => !before.has(item.id));
    const wanted = offices[0];
    if (dropped === undefined || wanted === undefined) {
      throw new Error('The seed has too few offices to run for');
    }

    // The first press shows the three, the second chooses, the third drops and runs.
    await page.goto(`/office/${wanted.slug}`);
    await page.getByTestId(office.runButton).click();
    await expect(page.getByTestId(run.question)).toContainText(wanted.title);
    for (const item of three) {
      await expect(page.getByTestId(run.questionPart.id(`row-${item.id}`))).not.toBeChecked();
    }
    await expect(page.getByTestId(run.questionPart.id('yes'))).toBeDisabled();
    await expectNoA11yViolations(page);
    await page.getByTestId(run.questionPart.id(`row-${dropped.id}`)).click();
    await expect(page.getByTestId(run.questionPart.id('ends'))).toContainText(dropped.office.title);
    await sayYes(page);
    await expect(page.getByTestId(run.celebration)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/office/${wanted.slug}/run$`));
    await expect(page.getByTestId(run.sheet)).toBeVisible();

    const after = await openRuns();
    expect(after).toHaveLength(LIMITS.openRunsAtOnce);
    expect(after.map((item) => item.id)).not.toContain(dropped.id);
    expect(after.map((item) => item.office.id)).toContain(wanted.id);
  } finally {
    for (const item of (await openRuns()).filter((each) => !before.has(each.id))) {
      await request.delete(pathOf('withdrawDeclaration', item.id), { headers });
    }
  }
});

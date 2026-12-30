/// <reference lib="dom" />
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  DeclarationDetailSchema,
  EmailStartResultSchema,
  FormViewPageSchema,
  MeSchema,
} from '@citizenrun/shared';
import type {
  FormView,
  StartEmailSignInBody,
  UpdateDeclarationBody,
  VerifyEmailSignInBody,
} from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, Page, Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { common } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import { readCode } from './helpers/mailbox.ts';
import { pressRunAndSayYes } from './helpers/nudges.ts';

// INV-11: what a runner types into an official form stays in the browser. Every request the page
// makes is recorded from before the first navigation; a marker typed into the form sheet must reach
// no request, no header and no storage, and the blank form is fetched once with nothing sent. A form
// that is no longer the one that was checked is not filled in: the way to the official one is. As
// seed user 05, in all four projects; the user is left as the journey found them, not running.

const { office, run } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 180_000;
/** How long making the filled document may take. */
const FILL_TIMEOUT_MS = 20_000;
/** The seed user every step is signed in as, and the one client address it sends (TC-26). */
const SEED_USER = { handle: 'seed_user_05', email: 'seed_user_05@example.test' } as const;
const SEED_USER_ADDRESS = '198.51.100.105';
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** The saved session of the seed user, shared with the run journey; git-ignored. */
const STATE_FILE = resolve(MOBILE_DIR, `e2e/.auth/${SEED_USER.handle}.json`);
const PDF_MAGIC = '%PDF-';

const SeedFactsSchema = z.object({
  partisanOffice: z.string().min(1),
  // Null while the sample carries no fillable form (OI-local-fetches).
  fillableFormOffice: z
    .object({
      slug: z.string().min(1),
      ballotLine: z.string().min(1).nullable(),
      state: z.string().min(1),
      formId: z.string().min(1),
    })
    .nullable(),
});

/** One request the page made, as the browser sent it. */
type Recorded = {
  url: string;
  method: string;
  body: string | null;
  headers: Record<string, string>;
};

/** The seed facts; a missing file or key fails the journey. */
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

/** An operation's pathname as a pattern, its one path parameter any segment. */
function pathPattern(operationId: string): RegExp {
  return new RegExp(`^${operationPath(operationId).replace(/\{[^}]+\}/, '[^/]+')}$`);
}

const RUN_PATH = pathPattern('runForOffice');
const DECLARATION_PATH = pathPattern('getDeclaration');
const FORMS_PATH = pathPattern('listDeclarationForms');

/** Whether an answer is to `method` on exactly `path`. */
function answers(response: Response, method: string, path: string): boolean {
  return response.request().method() === method && new URL(response.url()).pathname === path;
}

/** The answer that opens the plan: E-RUN-01 after a press on Run, E-RUN-03 after one on Running. */
function opensPlan(response: Response, running: boolean): boolean {
  const { pathname } = new URL(response.url());
  const method = response.request().method();
  return running
    ? method === 'GET' && DECLARATION_PATH.test(pathname)
    : method === 'POST' && RUN_PATH.test(pathname);
}

/**
 * The value of a ballot line's option, as the plan's radio group writes it: no line is
 * `nonpartisan`, a party's line `party-<party>`, and `_` is written `-`.
 */
function lineOptionValue(line: string | null): string {
  if (line === null) {
    return 'nonpartisan';
  }
  return line.replace(/^party:/, 'party-').replace(/_/g, '-');
}

/** Presses Run (or Running) on an office page and waits for the plan; the declaration's id. */
async function openPlan(page: Page, slug: string): Promise<string> {
  await page.goto(`/office/${slug}`);
  const runButton = page.getByTestId(office.runButton);
  await expect(runButton).toBeEnabled();
  const running = ((await runButton.getAttribute('aria-label')) ?? '').startsWith(
    common.ui.actions.running,
  );
  const [response] = await Promise.all([
    page.waitForResponse((each) => opensPlan(each, running)),
    pressRunAndSayYes(page, running),
  ]);
  // An open declaration answers 200 and a new one 201.
  expect([200, 201], 'the plan is answered').toContain(response.status());
  await expect(page.getByTestId(run.sheet)).toBeVisible();
  return DeclarationDetailSchema.parse(await response.json()).declaration.id;
}

/** Withdraws the declaration from the plan's own controls and expects the office page with Run. */
async function withdraw(page: Page, declarationId: string): Promise<void> {
  await page.getByTestId(run.withdraw).click();
  const [response] = await Promise.all([
    page.waitForResponse((each) =>
      answers(each, 'DELETE', pathOf('withdrawDeclaration', declarationId)),
    ),
    page.getByTestId(run.withdrawConfirm).click(),
  ]);
  expect(response.ok(), 'E-RUN-05 withdraws the declaration').toBe(true);
  await expect(page.getByTestId(office.runButton)).toHaveAccessibleName(common.ui.actions.runLong);
}

/** Leaves the user as the journey found them, through the API: private, then withdrawn. */
async function resetThroughApi(page: Page, declarationId: string): Promise<void> {
  const { request } = page.context();
  const headers = await apiHeaders(page);
  const body: UpdateDeclarationBody = { isPublic: false };
  await request.patch(pathOf('updateDeclaration', declarationId), { headers, data: body });
  await request.delete(pathOf('withdrawDeclaration', declarationId), { headers });
}

/** The recorded requests whose URL, body or any header value holds the marker. */
function carrying(requests: readonly Recorded[], marker: string): string[] {
  return requests
    .filter(
      (request) =>
        request.url.includes(marker) ||
        (request.body ?? '').includes(marker) ||
        Object.values(request.headers).some((value) => value.includes(marker)),
    )
    .map((request) => `${request.method} ${new URL(request.url).pathname}`);
}

/**
 * Where in the browser's storage the marker is: a key or value of local or session storage, an
 * IndexedDB database's name, or a value of any of its stores. Empty when it is nowhere.
 */
function storedMarker(page: Page, marker: string): Promise<string[]> {
  return page.evaluate(async (needle) => {
    const found: string[] = [];
    for (const [name, storage] of [
      ['localStorage', window.localStorage],
      ['sessionStorage', window.sessionStorage],
    ] as const) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index) ?? '';
        if (key.includes(needle) || (storage.getItem(key) ?? '').includes(needle)) {
          found.push(`${name} ${key}`);
        }
      }
    }
    const request = <T>(asked: IDBRequest<T>): Promise<T> =>
      new Promise((resolveRequest, rejectRequest) => {
        asked.onsuccess = () => {
          resolveRequest(asked.result);
        };
        asked.onerror = () => {
          rejectRequest(asked.error ?? new Error('IndexedDB request failed'));
        };
      });
    for (const { name } of await indexedDB.databases()) {
      if (name === undefined) {
        continue;
      }
      if (name.includes(needle)) {
        found.push(`indexedDB ${name}`);
      }
      const database = await request(indexedDB.open(name));
      try {
        for (const store of Array.from(database.objectStoreNames)) {
          const values = await request(
            database.transaction(store, 'readonly').objectStore(store).getAll(),
          );
          if (JSON.stringify(values).includes(needle)) {
            found.push(`indexedDB ${name} ${store}`);
          }
        }
      } finally {
        database.close();
      }
    }
    return found;
  }, marker);
}

/** A form's title and status, for a failure message. */
function describeForms(forms: readonly FormView[]): string {
  return forms.map((form) => `${form.title} (${form.status})`).join('; ') || 'no forms';
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await freezeClock(page);
});

/** Opens the steps one after another until one offers to fill the form, and presses that. */
async function openFormOfStep(page: Page, formId: string): Promise<void> {
  const fill = page.getByTestId(run.formFill.id(formId));
  // The rows alone: the box that marks a step as done has an id with the same start.
  const steps = page.getByRole('button').and(page.locator(`[data-testid^="${run.step.id('')}"]`));
  for (let index = 0; index < (await steps.count()); index += 1) {
    await steps.nth(index).click();
    const sheet = page.getByTestId(run.stepSheet);
    await expect(sheet).toBeVisible();
    if ((await fill.count()) > 0) {
      await fill.click();
      return;
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  }
  throw new Error(`No step of the plan offers the form ${formId}`);
}

/** The same form after its office has put out another: nothing is made of it, and the official one opens. */
async function expectChangedFormRefused(page: Page, form: FormView, name: string): Promise<void> {
  const context = page.context();
  const blank = new URL(form.file.url, page.url()).href;
  await context.route(blank, (route) =>
    route.fulfill({ contentType: 'application/pdf', body: `${PDF_MAGIC}1.7 another edition` }),
  );
  await context.route(form.sourceUrl, (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'The official form' }),
  );
  await openFormOfStep(page, form.id);
  await page.getByTestId(run.fillField.id('name')).fill(name);
  await page.getByTestId(run.fillSubmit).click();
  await expect(page.getByTestId('run.fill-failure')).toContainText(common.device.pdf.formChanged);
  await expect(page.getByTestId(run.fillSubmit)).toBeDisabled();
  await expect(page.getByTestId(run.fillDownload)).toHaveCount(0);
  await expectNoA11yViolations(page);
  const [official] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('run.fill-official').click(),
  ]);
  await expect.poll(() => official.url()).toBe(form.sourceUrl);
  await official.close();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(run.fillSheet)).toBeHidden();
}

test('no request body during form filling contains the typed marker', async ({ page }) => {
  // Recorded from before the first navigation, so nothing the page sends is missed.
  const requests: Recorded[] = [];
  page.on('request', (request) => {
    requests.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
      headers: request.headers(),
    });
  });
  // Every E-FORM-01 answer, in the order the page received them.
  const formAnswers: Response[] = [];
  page.on('response', (response) => {
    if (
      response.request().method() === 'GET' &&
      FORMS_PATH.test(new URL(response.url()).pathname)
    ) {
      formAnswers.push(response);
    }
  });
  const marker = `zzmarker${randomBytes(4).toString('hex')}`;
  const { partisanOffice, fillableFormOffice } = seedFacts();
  let declarationId: string | null = null;
  let reset = false;

  /** The forms of the newest E-FORM-01 answer after the first `after` answers. */
  const formsAfter = async (after: number): Promise<FormView[]> => {
    await expect
      .poll(() => formAnswers.length, { message: 'E-FORM-01 answers the plan' })
      .toBeGreaterThan(after);
    const last = formAnswers[formAnswers.length - 1];
    if (last === undefined) {
      throw new Error('No E-FORM-01 answer');
    }
    expect(last.status(), 'E-FORM-01 answers').toBe(200);
    return FormViewPageSchema.parse(await last.json()).items;
  };

  try {
    if (fillableFormOffice === null) {
      // The sample carries no fillable form: the plan offers none, and nothing was typed.
      declarationId = await openPlan(page, partisanOffice);
      const forms = await formsAfter(0);
      expect(
        forms.filter((form) => form.status === 'fillable').map((form) => form.title),
        'no form is fillable',
      ).toEqual([]);
      expect(carrying(requests, marker)).toEqual([]);
      test.info().annotations.push({
        type: 'owner-check',
        description: 'form filling waits on a fillable form in the sample (OI-local-fetches)',
      });
      await expectNoA11yViolations(page);
      await withdraw(page, declarationId);
      reset = true;
      return;
    }

    const { slug, ballotLine, formId } = fillableFormOffice;
    declarationId = await openPlan(page, slug);
    // The forms of the plan's line as it opened, then those of the fact's line once it is chosen.
    let forms = await formsAfter(0);
    if (ballotLine !== null) {
      const option = run.ballotLine.id(lineOptionValue(ballotLine));
      if ((await page.getByTestId(option).getAttribute('aria-checked')) !== 'true') {
        const before = formAnswers.length;
        const [response] = await Promise.all([
          page.waitForResponse((each) =>
            answers(each, 'PATCH', pathOf('updateDeclaration', declarationId ?? '')),
          ),
          page.getByTestId(option).click(),
        ]);
        expect(response.status(), 'E-RUN-04 answers the choice of line').toBe(200);
        forms = await formsAfter(before);
      }
    }
    const form = forms.find((each) => each.id === formId);
    const sources = form?.fieldMap?.fields.map((field) => field.source) ?? [];
    if (form?.status !== 'fillable' || !sources.includes('name')) {
      throw new Error(
        `The plan of ${slug} on the line ${String(ballotLine)} offers no fillable form ${formId} ` +
          `with a name field: ${describeForms(forms)}`,
      );
    }

    // The marker reaches the fields only by typing.
    await openFormOfStep(page, formId);
    const sheet = page.getByTestId(run.fillSheet);
    await expect(sheet).toBeVisible();
    await page.getByTestId(run.fillField.id('name')).pressSequentially(marker);
    if (sources.includes('address')) {
      await page.getByTestId(run.fillField.id('address')).pressSequentially(marker);
    }
    await page.getByTestId(run.fillSubmit).click();
    // The web's outputs are preview, print and download (D-174).
    const downloadButton = page.getByTestId(run.fillDownload);
    await expect(downloadButton).toBeVisible({ timeout: FILL_TIMEOUT_MS });
    await expect(page.getByTestId(run.fillPreview)).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
    const bytes = readFileSync(await download.path());
    expect(bytes.subarray(0, PDF_MAGIC.length).toString('latin1')).toBe(PDF_MAGIC);

    // Nothing typed left the page, and the blank was fetched once with nothing sent.
    expect(carrying(requests, marker), 'requests that carry the marker').toEqual([]);
    const blank = new URL(form.file.url, page.url()).href;
    const fetches = requests.filter((request) => request.url === blank);
    expect(
      fetches.map((request) => ({ method: request.method, body: request.body })),
      'the blank form is fetched once',
    ).toEqual([{ method: 'GET', body: null }]);
    expect(await storedMarker(page, marker), 'storage that holds the marker').toEqual([]);
    await expectNoA11yViolations(page);

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expectChangedFormRefused(page, form, marker);
    await withdraw(page, declarationId);
    reset = true;
  } finally {
    // A journey that stopped half way still leaves the user as it found them.
    if (!reset && declarationId !== null) {
      await resetThroughApi(page, declarationId);
    }
  }
});

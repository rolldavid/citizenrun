/// <reference lib="dom" />
import type { Page, Response } from '@playwright/test';

import { operationPath } from './api.ts';

/** Whether a response is the first page of Explore's own list, of all issues. */
export function isFirstPage(response: Response): boolean {
  const { pathname, searchParams } = new URL(response.url());
  return (
    response.request().method() === 'GET' &&
    pathname === operationPath('listExplore') &&
    searchParams.get('allIssues') === 'true' &&
    !searchParams.has('issue') &&
    !searchParams.has('cursor')
  );
}

/**
 * Opens Explore and gives the first page of the person's own list as the app got it: written into the page,
 * and then asked for by nobody, or, where the server could not read it in time, from the app's own question.
 */
export async function openExplore(page: Page): Promise<unknown> {
  const answers: Response[] = [];
  const hear = (response: Response): void => {
    if (isFirstPage(response)) answers.push(response);
  };
  page.on('response', hear);
  const document = await page.goto('/explore');
  const [, written] =
    /<script type="application\/json" id="os-page-data">([^<]*)<\/script>/.exec(
      (await document?.text()) ?? '',
    ) ?? [];
  if (written !== undefined) {
    page.off('response', hear);
    return (JSON.parse(written) as { data: unknown }).data;
  }
  const answer = answers[0] ?? (await page.waitForResponse(isFirstPage));
  page.off('response', hear);
  if (!answer.ok()) throw new Error(`The list answered ${String(answer.status())}`);
  return answer.json();
}

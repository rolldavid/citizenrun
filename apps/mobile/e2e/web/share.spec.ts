/// <reference lib="dom" />
import { PersonDetailSchema, PersonVoteRowPageSchema } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, pathOf } from './helpers/api.ts';
import { memberFor } from './helpers/messages.ts';
import type { Member } from './helpers/messages.ts';
import { readRecordFacts, setSampleVotes } from './helpers/record.ts';
import { readSeedFacts } from './helpers/seed-facts.ts';
import { shot } from './helpers/shot.ts';

// The share window over a vote shows the vote's card and copies the link to its page; over an office it
// also leads on to a message that carries the office.

const { messages, office, share, votes } = SELECTORS;
const SHARER = 'seed_user_05';
/** How long the server may keep the switch it read before. */
const SWITCH_WAIT_MS = 45_000;
const SWITCH_EVERY_MS = 3_000;

/** Holds the code of the share window back until it is let go, as a slow connection does. */
async function holdWindowCode(page: Page): Promise<() => void> {
  let letGo = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(/\/share-window-[0-9a-f]+\.js$/u, async (route) => {
    await gate;
    await route.continue();
  });
  return letGo;
}

/** Whether the member's votes can be read, which has a switch and a wait of its own. */
async function votesAreShown(member: Member, personId: string): Promise<boolean> {
  const answer = await member.context.request.get(pathOf('getPerson', personId), {
    headers: await apiHeaders(member.page),
  });
  return PersonDetailSchema.parse(await answer.json()).trackRecord.votes.status === 'known';
}

test('a vote is shared as its link', async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const desktop = testInfo.project.name.startsWith('desktop');
  // The committed sample holds no records: the journey then makes the votes it shares.
  const seeded = readRecordFacts().recordDirected;
  const person = seeded ?? setSampleVotes('on');
  const sharer = await memberFor(browser, SHARER);
  try {
    await expect
      .poll(() => votesAreShown(sharer, person.id), {
        intervals: [SWITCH_EVERY_MS],
        timeout: SWITCH_WAIT_MS,
      })
      .toBe(true);
    const page = sharer.page;
    const letWindowCome = await holdWindowCode(page);
    const listed = page.waitForResponse(
      (answer) =>
        answer.url().includes(`/v1/people/${person.id}/`) && answer.url().includes('votes'),
    );
    await page.goto(`/c/${person.slug}/record/votes`);
    const rows = PersonVoteRowPageSchema.parse(await (await listed).json()).items;
    // A vote that is checked, and that the record names: any other cannot be shared.
    const [index = -1, other = -1] = rows.flatMap((row, i) =>
      !row.underReview &&
      row.option !== null &&
      row.voteBasis !== 'tally_derived' &&
      row.reportTargets.some((target) => target.targetType === 'member_vote')
        ? [i]
        : [],
    );
    expect(other, 'the list has two votes that can be shared').toBeGreaterThan(0);
    const at = String(index);

    // While the window is on its way the pressed control says so, and an open vote stays open.
    // The first press: the icon of the row under the pointer, and on a phone the open vote's button.
    const receipt = page.getByTestId(votes.rowReceipt.id(at));
    if (desktop) {
      // Of two presses while the window is on its way the last one counts.
      for (const row of [String(other), at]) {
        await page.getByTestId(votes.rowReceipt.id(row)).hover();
        const icon = page.getByTestId(votes.rowShare.id(row));
        await expect(page.getByTestId(votes.rowSharePlace.id(row))).toHaveCSS('opacity', '1');
        await icon.click();
        await expect(icon).toHaveAttribute('aria-busy', 'true');
      }
      letWindowCome();
    } else {
      await receipt.click();
      await expect(page.getByTestId(votes.detail)).toBeVisible();
      await shot(page, 'share-detail');
      const button = page.getByTestId(votes.detailShare.id('share'));
      await button.click();
      await expect(button).toHaveAttribute('aria-busy', 'true');
      // Escape closes the vote and ends the wait, so the same press can be made again.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(votes.detail)).toBeHidden();
      await receipt.click();
      await button.click();
      await expect(button).toHaveAttribute('aria-busy', 'true');
      letWindowCome();
      await expect(page.getByTestId(votes.detail)).toBeHidden();
    }
    await expect(page.getByTestId(share.sheet)).toBeVisible();
    await expect(page.getByTestId(share.card)).toBeVisible();
    await expectNoA11yViolations(page);
    await shot(page, 'share-window');
    // A message carries an office, a person or an account, never a vote.
    await expect(page.getByTestId(share.message)).toHaveCount(0);

    // The link is the vote's own page, and the window goes once it is copied.
    await sharer.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId(share.copy).click();
    await expect(page.getByTestId(share.sheet)).toBeHidden();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // A build of this machine has no site of its own: its links begin at the path.
    expect(new URL(copied, page.url()).pathname).toMatch(
      new RegExp(`^/c/${person.slug}(/|$)`, 'u'),
    );
  } finally {
    if (seeded === null) setSampleVotes('off');
    await sharer.context.close();
  }
});

test('an office is shared in a message', async ({ browser }) => {
  const sharer = await memberFor(browser, SHARER);
  try {
    const { page } = sharer;
    await page.goto(`/office/${readSeedFacts().officeWithDeadline}`);
    await page.getByTestId(office.share).filter({ visible: true }).click();
    await expect(page.getByTestId(share.card)).toBeVisible();
    // The next page asks who gets it.
    await page.getByTestId(share.message).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/chats' && url.searchParams.has('share'),
    );
    // The address is there before the window: it fades in once its page is, and names who can get it.
    await expect(page.getByTestId(messages.pickerRow).first()).toBeVisible();
    await expectNoA11yViolations(page);
  } finally {
    await sharer.context.close();
  }
});

test('Share pressed before the page knows who is here opens the window all the same', async ({
  browser,
}) => {
  const sharer = await memberFor(browser, SHARER);
  try {
    const { page } = sharer;
    let answer = (): void => undefined;
    const known = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route('**/v1/me', async (route) => {
      await known;
      await route.continue();
    });
    await page.goto(`/office/${readSeedFacts().officeWithDeadline}`);
    await expect(page.locator('#os-hero')).toHaveCount(0);
    await page.getByTestId(office.share).filter({ visible: true }).click();
    answer();
    await expect(page.getByTestId(share.card)).toBeVisible();
    await expect(page.getByTestId(share.message)).toBeVisible();
    await expectNoA11yViolations(page);
  } finally {
    await sharer.context.close();
  }
});

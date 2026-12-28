/// <reference lib="dom" />
import { MeSchema, PersonDetailSchema, PersonVoteRowPageSchema } from '@citizenrun/shared';
import type { FeedItem } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import { findInSnapshot, nextFeedPage, refreshUntil, scrollToFeedItem } from './helpers/feed.ts';
import { memberFor } from './helpers/messages.ts';
import type { Member } from './helpers/messages.ts';
import { readRecordFacts, setSampleVotes, setSharing } from './helpers/record.ts';
import { shot } from './helpers/shot.ts';

// A person shares a vote in two presses, and somebody who follows them reads it in their feed. The
// switch is off in the seed; the journey opens it for itself and closes it again.

const { share, votes } = SELECTORS;
const SHARER = 'seed_user_05';
/** The follower of each project: the feed may be read so many times a minute by one account. */
const FOLLOWERS: Readonly<Record<string, string>> = {
  'phone-light': 'seed_user_06',
  'phone-dark': 'seed_user_13',
  'desktop-light': 'seed_user_14',
  'desktop-dark': 'seed_user_15',
};
/** How long the server may keep the switch it read before. */
const SWITCH_WAIT_MS = 45_000;
const SWITCH_EVERY_MS = 3_000;
/** The pages of the follower's feed that are read for the share: a whole snapshot. */
const SNAPSHOT_PAGES = 25;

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

async function sharingIsOpen(member: Member): Promise<boolean> {
  const answer = await member.context.request.get(operationPath('getMe'), {
    headers: await apiHeaders(member.page),
  });
  return MeSchema.parse(await answer.json()).flags.sharesOpen.enabled;
}

/** Whether the member's votes can be read, which has a switch and a wait of its own. */
async function votesAreShown(member: Member, personId: string): Promise<boolean> {
  const answer = await member.context.request.get(pathOf('getPerson', personId), {
    headers: await apiHeaders(member.page),
  });
  return PersonDetailSchema.parse(await answer.json()).trackRecord.votes.status === 'known';
}

test('a vote is shared in two presses and read in the feed', async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const project = testInfo.project.name;
  const desktop = project.startsWith('desktop');
  const followedBy = FOLLOWERS[project];
  if (followedBy === undefined) throw new Error(`${project} has no follower`);
  // The committed sample holds no records: the journey then makes the votes it shares.
  const seeded = readRecordFacts().recordDirected;
  const person = seeded ?? setSampleVotes('on');
  setSharing('on');
  const sharer = await memberFor(browser, SHARER);
  const follower = await memberFor(browser, followedBy);
  let postId: string | null = null;
  try {
    await expect
      .poll(() => sharingIsOpen(sharer), { intervals: [SWITCH_EVERY_MS], timeout: SWITCH_WAIT_MS })
      .toBe(true);
    await expect
      .poll(() => votesAreShown(sharer, person.id), {
        intervals: [SWITCH_EVERY_MS],
        timeout: SWITCH_WAIT_MS,
      })
      .toBe(true);
    // The sharer keeps the real clock: the app makes the share's id from the time.
    await freezeClock(follower.page);
    const followed = await follower.context.request.post(pathOf('followUser', sharer.id), {
      headers: await apiHeaders(follower.page),
    });
    expect(followed.ok()).toBe(true);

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
        await expect(icon.locator('xpath=..')).toHaveCSS('opacity', '1');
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

    // The second press shares it.
    const sent = page.waitForResponse(
      (answer) =>
        new URL(answer.url()).pathname === '/v1/shares' && answer.request().method() === 'POST',
    );
    await page.getByTestId(share.main).click();
    expect((await sent).ok()).toBe(true);
    await expect(page.getByTestId(share.sheet)).toBeHidden();
    await shot(page, 'share-done');
    await page.getByTestId(share.see).click();
    await page.waitForURL(/\/p\/[0-9a-f-]+$/u);
    postId = new URL(page.url()).pathname.split('/').at(-1) ?? null;
    if (postId === null) throw new Error('the share has no page');
    await expectNoA11yViolations(page);

    // Somebody who follows them finds it in their feed.
    const id = postId;
    const isShare = (item: FeedItem): boolean => item.type === 'share' && item.post.id === id;
    const opening = nextFeedPage(follower.page, { cursor: false });
    await follower.page.goto('/');
    await opening;
    await refreshUntil(follower.page, (found) => found !== null, isShare);
    // Its place is read from the feed the page shows now, however far down that is.
    const reopening = nextFeedPage(follower.page, { cursor: false });
    await follower.page.reload();
    const shown = await reopening;
    const item = await findInSnapshot(follower.page, shown, isShare, SNAPSHOT_PAGES);
    if (item === null) {
      throw new Error(`The feed the page shows (${shown.snapshotId}) does not hold the share`);
    }
    testInfo.annotations.push({ type: 'position in the feed', description: String(item.position) });
    const card = await scrollToFeedItem(follower.page, item.position);
    await expect(card).toContainText(SHARER);
    await expect(card).toContainText(rows[index]?.measure.identifier ?? '');
    await expectNoA11yViolations(follower.page);
    await shot(follower.page, 'share-in-feed');
  } finally {
    if (postId !== null) {
      await sharer.context.request.delete(pathOf('deletePost', postId), {
        headers: await apiHeaders(sharer.page),
      });
    }
    setSharing('off');
    if (seeded === null) setSampleVotes('off');
    await sharer.context.close();
    await follower.context.close();
  }
});

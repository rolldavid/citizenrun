/// <reference lib="dom" />
import type { Page } from '@playwright/test';

import { drawnRingShows } from '../drawn-ring.ts';
import { parseAriaLine } from './aria-line.ts';
import { standsRound } from './frame-place.ts';
import type { Box } from './frame-place.ts';

export { parseAriaLine };

// The Tab walk of the fixture audit: every stop the keyboard reaches on a page, in order, with its
// accessible name and whether its focus ring shows. It marks the page it walks, so it is an audit
// tool and never part of a comparison.

export type FocusStop = {
  index: number;
  testId: string | null;
  role: string;
  name: string;
  box: Box | null;
  ringVisible: boolean;
  tabIndex: number;
};

/**
 * testIDs of the maps, whose keyboard ring is a view drawn inside the map's edge (MAP-input). The
 * canvas in the map takes the focus and has no testID of its own; the ring's is the map's with
 * `-focus-ring` after it.
 */
export const RING_DRAWN_INSIDE: readonly string[] = ['explore.map', 'onboarding.reveal-map'];

/**
 * Controls of the post studio that show the focus without a ring, and the view that shows it: the
 * box that is chosen has a frame, and the slides of the post a line inside the picture's edge. The
 * caption has no box by rule, and its caret says where typing goes: it has no view of its own.
 */
const SHOWN_BY: readonly (readonly [RegExp, string | null])[] = [
  [/^post\.canvas-box-\d+$/, 'post.canvas-frame'],
  [/^post\.details-preview-slides$/, 'post.details-preview-slides-focus-ring'],
  [/^post\.caption-field$/, null],
];

/** Whether a control without a ring shows its focus as SHOWN_BY says, in the place it stands in. */
async function isShownOtherwise(
  page: Page,
  testId: string | null,
  box: Box | null,
): Promise<boolean> {
  const shown = SHOWN_BY.find(([control]) => control.test(testId ?? ''));
  if (shown === undefined) return false;
  if (shown[1] === null) return true;
  const view = page.getByTestId(shown[1]);
  return (
    (await view.isVisible()) &&
    standsRound(await view.boundingBox({ timeout: READ_TIMEOUT_MS }), box)
  );
}

/** The attribute a visited stop carries, with its index. */
const STOP_ATTRIBUTE = 'data-audit-stop';
/** The focus ring's width in points (rule.focus): a thinner outline is not the app's ring. */
const RING_WIDTH = 2;
/** A stop is in the page already; one that left it is an error, not something to wait for. */
const READ_TIMEOUT_MS = 5000;

/**
 * Puts the keyboard at the top of the page. Blurring alone leaves the next Tab after the control
 * that had the focus, so a page that focuses a field on load would hide the stops before it. A
 * modal keeps the focus inside it and is walked round from where it is.
 */
async function startAtTop(page: Page): Promise<void> {
  await page.evaluate((attribute) => {
    for (const visited of document.querySelectorAll(`[${attribute}]`)) {
      visited.removeAttribute(attribute);
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    if (document.querySelector('[aria-modal="true"]') !== null) {
      return;
    }
    // The keyboard starts again from where a removed element stood.
    const start = document.createElement('span');
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus({ preventScroll: true });
    start.remove();
  }, STOP_ATTRIBUTE);
}

/**
 * Presses Tab from the top of the page until focus reaches the body, returns to a stop already
 * visited, or maxStops is reached. The first time it reaches the body it goes round once more: a
 * stop with a positive tabIndex, and one before the place a modal had the focus, come only then.
 */
export async function walkTabOrder(page: Page, maxStops: number): Promise<readonly FocusStop[]> {
  await startAtTop(page);
  const stops: FocusStop[] = [];
  let wrapped = false;
  while (stops.length < maxStops) {
    const index = stops.length;
    await page.keyboard.press('Tab');
    const read = await page.evaluate(
      async ({ attribute, stop, ringWidth, maps }) => {
        // A control draws its ring in the frame after it takes the focus.
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
        const active = document.activeElement;
        if (active === null || active === document.body) {
          return 'body';
        }
        if (active.hasAttribute(attribute)) {
          return 'visited';
        }
        active.setAttribute(attribute, String(stop));
        const ringed = (element: Element): boolean => {
          const style = getComputedStyle(element);
          return (
            style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= ringWidth
          );
        };
        // A typed field and a table leave the ring to the frame around them, and the code field to
        // the box of the next digit, which stands beside its input.
        let ring = false;
        for (let at: Element | null = active; at !== null && !ring; at = at.parentElement) {
          ring = ringed(at);
        }
        if (!ring && active.matches('input, textarea')) {
          ring = Array.from(active.parentElement?.querySelectorAll('*') ?? []).some(ringed);
        }
        // A slider draws it round its thumb.
        if (!ring && active.matches('[role="slider"]')) {
          ring = Array.from(active.querySelectorAll('*')).some(ringed);
        }
        const map = active.matches('canvas')
          ? active.closest('[data-testid]')?.getAttribute('data-testid')
          : null;
        if (!ring && typeof map === 'string' && maps.includes(map)) {
          const drawn = document.querySelector(`[data-testid="${map}-focus-ring"]`);
          ring =
            drawn !== null &&
            Number.parseFloat(getComputedStyle(drawn).borderTopWidth) >= ringWidth;
        }
        return {
          testId: active.getAttribute('data-testid'),
          // Browsers name a summary by its label or its text; an aria snapshot gives it no name.
          summaryName: active.matches('summary')
            ? (active.getAttribute('aria-label') ?? active.textContent)
            : '',
          ring,
          tabIndex:
            active instanceof HTMLElement || active instanceof SVGElement ? active.tabIndex : 0,
        };
      },
      { attribute: STOP_ATTRIBUTE, stop: index, ringWidth: RING_WIDTH, maps: RING_DRAWN_INSIDE },
    );
    if (read === 'body' && !wrapped) {
      wrapped = true;
      continue;
    }
    if (read === 'body' || read === 'visited') {
      break;
    }
    const element = page.locator(`[${STOP_ATTRIBUTE}="${String(index)}"]`);
    const { role, name } = parseAriaLine(await element.ariaSnapshot({ timeout: READ_TIMEOUT_MS }));
    const box = await element.boundingBox({ timeout: READ_TIMEOUT_MS });
    const ringVisible =
      read.ring || (await drawnRingShows(page)) || (await isShownOtherwise(page, read.testId, box));
    stops.push({
      index,
      testId: read.testId,
      role,
      name: name === '' ? read.summaryName : name,
      box,
      ringVisible,
      tabIndex: read.tabIndex,
    });
  }
  return stops;
}

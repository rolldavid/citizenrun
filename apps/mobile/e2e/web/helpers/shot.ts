/// <reference lib="dom" />
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/** What a shot masks beside the `-live` elements: other elements whose look changes with the date,
 *  such as a flag inside a row that is not itself live, by CSS selector or by locator. */
export type ShotOptions = { mask?: readonly (string | Locator)[] };

/** Set on an element a person sees nothing of, so no mask is drawn for it. */
const OUT_OF_SIGHT = 'data-shot-out-of-sight';

/**
 * Marks each element of which a person sees nothing in the window: at every point of its box an
 * opaque element that is no part of it stands in front, or the box is cut off or not drawn there. A
 * scrim is not opaque, so what stands beside a dialog under its scrim is in sight. An element wholly
 * outside the window is left as it is, since the picture is of the whole page.
 */
function markOutOfSight(elements: Element[], attribute: string): void {
  const STEP_PX = 6;
  // Hit testing passes over what is inert and what takes no pointer, and both are drawn. They are
  // hit while this runs, and it ends before the page draws or handles anything.
  const inert = [...document.querySelectorAll('[inert]')];
  const everyElement = new CSSStyleSheet();
  everyElement.replaceSync('* { pointer-events: auto !important; }');
  // A copy: the page's own list changes with what is set.
  const sheets = [...document.adoptedStyleSheets];
  document.adoptedStyleSheets = [...sheets, everyElement];
  inert.forEach((element) => {
    element.removeAttribute('inert');
  });

  const isOpaque = (element: Element): boolean => {
    const { backgroundColor } = getComputedStyle(element);
    // A computed color names its alpha only where it is under 1.
    return !backgroundColor.startsWith('rgba(') && !backgroundColor.includes('/');
  };
  const isInSightAt = (element: Element, x: number, y: number): boolean => {
    for (const hit of document.elementsFromPoint(x, y)) {
      if (element.contains(hit)) return true;
      if (!hit.contains(element) && isOpaque(hit)) return false;
    }
    return false;
  };
  const isInSight = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    const left = Math.max(box.left, 0);
    const top = Math.max(box.top, 0);
    const right = Math.min(box.right, window.innerWidth);
    const bottom = Math.min(box.bottom, window.innerHeight);
    if (right <= left || bottom <= top) return true;
    // From half a pixel inside each edge, so the last row and column of the box are read too.
    for (let y = top + 0.5; ; y = Math.min(y + STEP_PX, bottom - 0.5)) {
      for (let x = left + 0.5; ; x = Math.min(x + STEP_PX, right - 0.5)) {
        if (isInSightAt(element, x, y)) return true;
        if (x >= right - 0.5) break;
      }
      if (y >= bottom - 0.5) break;
    }
    return false;
  };

  try {
    for (const element of elements) {
      element.toggleAttribute(attribute, !isInSight(element));
    }
  } finally {
    inert.forEach((element) => {
      element.setAttribute('inert', '');
    });
    document.adoptedStyleSheets = sheets;
  }
}

/** The words of a map's credit, which fold after five seconds in view. */
const CREDIT_WORDS = '[data-testid$="-credit-openmaptiles"]';
const CREDIT_FOLDS_MS = 8_000;

/** The `-live` elements and the shot's own masks, less what is out of sight. */
async function masksInSight(
  page: Page,
  more: NonNullable<ShotOptions['mask']>,
): Promise<Locator[]> {
  const masks = ['[data-testid$="-live"]', ...more].map((mask) =>
    typeof mask === 'string' ? page.locator(mask) : mask,
  );
  for (const mask of masks) {
    await mask.evaluateAll(markOutOfSight, OUT_OF_SIGHT);
  }
  return masks.map((mask) => mask.and(page.locator(`:not([${OUT_OF_SIGHT}])`)));
}

/**
 * Compares the whole page with its baseline once the fonts have loaded. Text that depends on the
 * current time carries a testID ending in `-live` and is masked, with any selector `options.mask`
 * adds, where a person can see it: what an open sheet, a dialog or another screen covers keeps no
 * mask, which would hide what stands in front of it. The pointer leaves the page first, so the
 * control a step last clicked is drawn at rest, not in its hover state. A map's credit is drawn
 * folded, as it is left after its first seconds. The tolerance, the animation
 * setting and the snapshot path come from the configuration.
 *
 * The comparison is soft (D-1039): a differing or missing picture is recorded as a failure and the
 * journey runs on, so every later step still checks behaviour. CI's verdict
 * (scripts/ci-timing/e2e-verdict.ts) forgives a test whose only errors are screenshot comparisons
 * and fails any other error.
 */
export async function shot(page: Page, name: string, options: ShotOptions = {}): Promise<void> {
  await page.mouse.move(-1, -1);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // One under the window's edge never folds, and is the same in every picture: only one in sight is
  // waited for.
  const folds = await page.locator(CREDIT_WORDS).evaluateAll((all) =>
    all.some((words) => {
      const { top, bottom, height } = words.getBoundingClientRect();
      return height > 0 && top >= 0 && bottom <= window.innerHeight;
    }),
  );
  if (folds) {
    await expect(page.locator(CREDIT_WORDS))
      .toHaveCount(0, { timeout: CREDIT_FOLDS_MS })
      .catch(() => undefined);
  }
  await expect.soft(page).toHaveScreenshot(`${name}.png`, {
    fullPage: true,
    mask: await masksInSight(page, options.mask ?? []),
  });
}

/**
 * Draws `from` as `to` in the page's text, so a capture does not depend on a value that changes
 * with every run (a run's id inside an email address changes where a sentence wraps). Only the
 * drawn text changes; nothing the app holds does.
 */
export async function steadyText(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    ({ from: needle, to: replacement }) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.nodeValue?.includes(needle) === true) {
          node.nodeValue = node.nodeValue.split(needle).join(replacement);
        }
      }
    },
    { from, to },
  );
}

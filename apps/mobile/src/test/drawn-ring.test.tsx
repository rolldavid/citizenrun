import { color, rule } from '@citizenrun/shared';
import type { Page } from '@playwright/test';
import { afterEach, describe, expect, it } from 'vitest';

import { drawnRingShows } from '../../e2e/drawn-ring';

// What the look at a drawn ring counts as seen. The page is a document with no layout, so each box
// is given its place here, and the ring is on top wherever it is.

type Place = { left: number; width: number };

/** The look runs in the page: here that is this document. */
const PAGE = {
  evaluate: (look: (given: unknown) => unknown, given: unknown) => Promise.resolve(look(given)),
} as unknown as Page;

function placed(element: HTMLElement, { left, width }: Place): void {
  element.getBoundingClientRect = () => new DOMRect(left, 100, width, 56);
}

/** A focused row with its ring, in a box that scrolls sideways. */
function rowIn(row: Place, port: Place): void {
  document.body.innerHTML =
    '<div style="overflow-x: auto"><button>Row<i style="position: absolute"></i></button></div>';
  const [box, button, ring] = ['div', 'button', 'i'].map((name) => document.querySelector(name));
  if (
    !(box instanceof HTMLElement) ||
    !(button instanceof HTMLElement) ||
    !(ring instanceof HTMLElement)
  ) {
    throw new Error('the row is not drawn');
  }
  ring.style.border = `${String(rule.focus)}px solid ${color.light.focusRing}`;
  ring.checkVisibility = () => true;
  placed(box, port);
  placed(button, row);
  placed(ring, row);
  document.elementsFromPoint = () => [ring, button, box];
  button.focus();
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('drawnRingShows', () => {
  it('counts what a sideways scroller shows of a row wider than itself', async () => {
    rowIn({ left: 20, width: 700 }, { left: 20, width: 320 });
    expect(await drawnRingShows(PAGE)).toBe(true);
  });

  it('is not shown where the scroller shows no part of the ring that is looked at', async () => {
    // So wide a row that every point of its ring that is looked at stands outside the box.
    rowIn({ left: -400, width: 9000 }, { left: 20, width: 320 });
    expect(await drawnRingShows(PAGE)).toBe(false);
  });
});

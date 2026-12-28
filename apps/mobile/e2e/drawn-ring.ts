/// <reference lib="dom" />
import { color, rule } from '@citizenrun/shared';
import type { Page } from '@playwright/test';

// The focus ring a control draws itself (C-Pressable's `ringInside`): its last child, over what it
// holds. An outline is the browser's own and is read from the control; this one can be covered or
// cut, so it is looked for on the screen.

const RING = {
  width: rule.focus,
  colors: [color.light, color.dark].flatMap(({ focusRing, focusRingOnHero }) => [
    focusRing,
    focusRingOnHero,
  ]),
};

/**
 * Whether the control that has the focus shows a ring of its own, whole, and no other control on
 * the page does. It counts as a ring only as the last child of the control, drawn over its whole box
 * in the ring's width and color; and as shown only where each side and corner of it is what the
 * screen has on top, in the window and cut by nothing. Of a row wider than the box it scrolls
 * sideways in, what the box shows of the ring counts, and it has to show some of it.
 */
export async function drawnRingShows(page: Page): Promise<boolean> {
  return page.evaluate(({ width, colors }) => {
    const swatch = document.createElement('i');
    const written = colors.map((value) => {
      swatch.style.color = value;
      return swatch.style.color;
    });
    const isRing = (element: Element | null | undefined): element is HTMLElement => {
      if (!(element instanceof HTMLElement) || element.childElementCount > 0) return false;
      const style = getComputedStyle(element);
      return (
        style.position === 'absolute' &&
        [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth].every(
          (side) => side === style.borderLeftWidth,
        ) &&
        Number.parseFloat(style.borderLeftWidth) === width &&
        [
          style.borderTopStyle,
          style.borderRightStyle,
          style.borderBottomStyle,
          style.borderLeftStyle,
        ].every((side) => side === 'solid') &&
        written.includes(style.borderTopColor) &&
        [style.borderRightColor, style.borderBottomColor, style.borderLeftColor].every(
          (side) => side === style.borderTopColor,
        )
      );
    };
    const active = document.activeElement;
    const ring = active?.lastElementChild;
    if (active === null || !isRing(ring)) return false;
    // A ring that stays on a control the focus has left tells the keyboard's place wrongly.
    const controls = document.querySelectorAll(
      'a, button, [role="button"], [role="link"], [tabindex]',
    );
    for (const control of controls) {
      if (control !== active && isRing(control.lastElementChild)) return false;
    }

    const box = ring.getBoundingClientRect();
    const held = active.getBoundingClientRect();
    const meets = (a: number, b: number): boolean => Math.abs(a - b) <= 1;
    if (
      !meets(box.left, held.left) ||
      !meets(box.top, held.top) ||
      !meets(box.right, held.right) ||
      !meets(box.bottom, held.bottom)
    ) {
      return false;
    }
    if (!ring.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    for (let at: Element | null = ring; at !== null; at = at.parentElement) {
      if (Number.parseFloat(getComputedStyle(at).opacity) < 1) return false;
    }

    // The ring's own line, at its outer and its inner edge: on the straight of each side and, in its
    // curve, at each corner.
    const curve = Math.min(
      Number.parseFloat(getComputedStyle(ring).borderTopLeftRadius) || 0,
      box.width / 2,
      box.height / 2,
    );
    const points: (readonly [number, number])[] = [];
    // The browser looks at whole points, and rounds: the outermost one of a far side is a little
    // further in than that of a near one, or it would be the first outside the window.
    for (const [near, far] of [
      [0.25, 0.75],
      [width - 0.5, width - 0.5],
    ] as const) {
      const curved = (line: number): number =>
        curve > line ? curve - (curve - line) * Math.SQRT1_2 : line;
      for (const y of [box.top + curved(near), box.bottom - curved(far)]) {
        points.push([box.left + curved(near), y], [box.right - curved(far), y]);
      }
      for (const share of [0.25, 0.5, 0.75]) {
        const x = box.left + curve + (box.width - 2 * curve) * share;
        const y = box.top + curve + (box.height - 2 * curve) * share;
        points.push([x, box.top + near], [x, box.bottom - far]);
        points.push([box.left + near, y], [box.right - far, y]);
      }
    }
    let port: DOMRect | null = null;
    for (let at = active.parentElement; at !== null && port === null; at = at.parentElement) {
      const across = getComputedStyle(at).overflowX;
      const edges = at.getBoundingClientRect();
      if ((across === 'auto' || across === 'scroll') && box.width > edges.width + 1) port = edges;
    }
    // A box that ends on a part of a point may end past the window by that part.
    const within = (at: number, end: number): number => (at > end - 1 && at <= end ? end - 1 : at);
    const seen = points
      .filter(([x]) => port === null || (x > port.left && x < port.right))
      .map(([x, y]) => [within(x, innerWidth), within(y, innerHeight)] as const);
    // What stands right beside the control shares the point its edge falls on, and hides nothing.
    const isBeside = (element: Element): boolean => {
      const other = element.getBoundingClientRect();
      return (
        other.left > box.right - 1 ||
        other.right < box.left + 1 ||
        other.top > box.bottom - 1 ||
        other.bottom < box.top + 1
      );
    };
    const paints = (element: Element): boolean => {
      const style = getComputedStyle(element);
      return (
        element.matches('img, video, canvas, svg, svg *') ||
        style.backgroundImage !== 'none' ||
        !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor)
      );
    };
    // The ring takes no press, and neither may what lies over it: for this look everything does. The
    // id is no element's; it puts the rule above a class that says otherwise.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('*:not(#ring-look) { pointer-events: auto !important; }');
    const before = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [...before, sheet];
    try {
      return (
        seen.length > 0 &&
        seen.every(([x, y]) => {
          const stack = document.elementsFromPoint(x, y);
          const depth = stack.indexOf(ring);
          return (
            depth !== -1 && !stack.slice(0, depth).some((over) => paints(over) && !isBeside(over))
          );
        })
      );
    } finally {
      document.adoptedStyleSheets = before;
    }
  }, RING);
}

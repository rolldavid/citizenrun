/// <reference lib="dom" />
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../../selectors.ts';

// TEST-e2e-transition's probe: what the page did during a shared transition, written down from
// inside the page as it happens. Elements are found by `data-testid` alone.

const TransitionLogEntrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('vt-call'), named: z.array(z.string()) }),
  z.object({ kind: z.literal('vt-updated'), named: z.array(z.string()) }),
  z.object({ kind: z.literal('overlay-added') }),
  z.object({
    kind: z.literal('opacity'),
    testId: z.string(),
    value: z.number(),
    ms: z.number(),
  }),
]);
const TransitionLogSchema = z.array(TransitionLogEntrySchema);

export type TransitionLogEntry =
  /** The ids of every element with an inline view-transition-name when startViewTransition was called. */
  | { kind: 'vt-call'; named: string[] }
  /** The same after the update callback resolved. */
  | { kind: 'vt-updated'; named: string[] }
  /** The overlay entered the document. */
  | { kind: 'overlay-added' }
  /** The element's effective opacity, sampled each frame, with the time since sampling began. */
  | { kind: 'opacity'; testId: string; value: number; ms: number };

/** The window properties the init script stores its log and its functions on. */
const PROBE = {
  log: '__transitionLog',
  named: '__transitionNamed',
  sample: '__sampleOpacity',
} as const;

type ProbeArgs = {
  probe: typeof PROBE;
  overlayId: string;
  removeViewTransitions: boolean;
};

/** Runs in the page before any of its scripts. It is sent as text, so it uses nothing outside itself. */
function probeInit({ probe, overlayId, removeViewTransitions }: ProbeArgs): void {
  const log: unknown[] = [];
  Reflect.set(window, probe.log, log);

  const named = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('[data-testid]')]
      .filter((element) => element.style.getPropertyValue('view-transition-name') !== '')
      .map((element) => element.getAttribute('data-testid') ?? '');
  Reflect.set(window, probe.named, named);

  if (removeViewTransitions) {
    // The function lives on the prototype: deleting the document's own property alone leaves it.
    Reflect.deleteProperty(Document.prototype, 'startViewTransition');
    Reflect.deleteProperty(document, 'startViewTransition');
  } else {
    const original: unknown = Reflect.get(Document.prototype, 'startViewTransition');
    if (typeof original === 'function') {
      const watched = (update: unknown): unknown =>
        typeof update === 'function'
          ? async (): Promise<unknown> => {
              const result: unknown = await Reflect.apply(update, undefined, []);
              log.push({ kind: 'vt-updated', named: named() });
              return result;
            }
          : update;
      Reflect.set(
        Document.prototype,
        'startViewTransition',
        function startViewTransition(this: Document, argument?: unknown): unknown {
          log.push({ kind: 'vt-call', named: named() });
          const passed =
            typeof argument === 'object' && argument !== null
              ? { ...argument, update: watched(Reflect.get(argument, 'update')) }
              : watched(argument);
          return Reflect.apply(original, this, [passed]);
        },
      );
    }
  }

  const overlay = `[data-testid="${overlayId}"]`;
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(overlay) || node.querySelector(overlay) !== null) {
          log.push({ kind: 'overlay-added' });
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  Reflect.set(window, probe.sample, (testId: string, durationMs: number): void => {
    const start = performance.now();
    const step = (): void => {
      const ms = performance.now() - start;
      const element = [...document.querySelectorAll(`[data-testid="${testId}"]`)].at(-1);
      if (element !== undefined) {
        let value = 1;
        for (let at: Element | null = element; at !== null; at = at.parentElement) {
          value *= Number(getComputedStyle(at).opacity);
        }
        log.push({ kind: 'opacity', testId, value, ms });
      }
      if (ms < durationMs) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * Installs the probe, before any page script: it writes down each View Transition with the
 * elements that share a name, and each overlay. With `removeViewTransitions` the browser has no
 * View Transitions. Call it before the page's first navigation.
 */
export async function installTransitionProbe(
  page: Page,
  options: { removeViewTransitions: boolean },
): Promise<void> {
  await page.addInitScript(probeInit, {
    probe: PROBE,
    overlayId: SELECTORS.transition.overlay,
    removeViewTransitions: options.removeViewTransitions,
  });
}

/** What the current document's probe has written down since it loaded or was last cleared. */
export async function readTransitionLog(page: Page): Promise<TransitionLogEntry[]> {
  const stored: unknown = await page.evaluate(
    (key: string): unknown => Reflect.get(window, key),
    PROBE.log,
  );
  return TransitionLogSchema.parse(stored);
}

export async function clearTransitionLog(page: Page): Promise<void> {
  await page.evaluate((key: string) => {
    const log: unknown = Reflect.get(window, key);
    if (Array.isArray(log)) log.length = 0;
  }, PROBE.log);
}

/**
 * Starts sampling the effective opacity of the last element with the id, on every frame for
 * `durationMs`, and returns at once. A frame with no such element is left out.
 */
export async function sampleEffectiveOpacity(
  page: Page,
  testId: string,
  durationMs: number,
): Promise<void> {
  await page.evaluate(
    ([key, id, duration]) => {
      const sample: unknown = Reflect.get(window, key);
      if (typeof sample !== 'function') throw new Error('The transition probe is not installed');
      Reflect.apply(sample, undefined, [id, duration]);
    },
    [PROBE.sample, testId, durationMs] as const,
  );
}

/** The ids of the elements that carry an inline view-transition-name now. */
export async function namedElements(page: Page): Promise<string[]> {
  const names: unknown = await page.evaluate((key: string): unknown => {
    const named: unknown = Reflect.get(window, key);
    return typeof named === 'function' ? Reflect.apply(named, undefined, []) : null;
  }, PROBE.named);
  return z.array(z.string()).parse(names);
}

/** How far the feed is scrolled: its own scroll container's offset, or the document's. */
export async function feedScrollOffset(page: Page): Promise<number> {
  return page.getByTestId(SELECTORS.feed.list).evaluate((list) => {
    const scroller = [list, ...list.querySelectorAll('*')].find(
      (element) =>
        element.scrollHeight - element.clientHeight > 1 &&
        ['auto', 'scroll'].includes(getComputedStyle(element).overflowY),
    );
    return (scroller ?? document.scrollingElement)?.scrollTop ?? 0;
  });
}

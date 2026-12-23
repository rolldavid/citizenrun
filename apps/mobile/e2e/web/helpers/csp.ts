/// <reference lib="dom" />
import { expect } from '@playwright/test';
import type { ConsoleMessage, Page } from '@playwright/test';
import { z } from 'zod';

// TEST-csp's listener: every `securitypolicyviolation` event a page's document raises, and every
// console message about the policy, which is how a violation inside a worker (the map's) shows.

/** One violation as a report names it. */
export type CspViolation = {
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
  documentURI: string;
  via: 'event' | 'console';
};

/** The window property the init script stores the events on. */
const STORE = '__cspViolations';
/** The words every browser message about the policy holds. */
const CONSOLE_MARK = 'Content Security Policy';
/** The directive a console message names, quoted after "directive". */
const CONSOLE_DIRECTIVE = /directive:?\s*["']([a-z-]+)/i;
/** The blocked URL a console message names, after "Refused to <verb> ... '"; inline otherwise. */
const CONSOLE_BLOCKED = /Refused to [a-z ]+?'([^']*)'/i;

const EventViolationSchema = z.object({
  effectiveDirective: z.string(),
  blockedURI: z.string(),
  sourceFile: z.string(),
  lineNumber: z.number(),
  documentURI: z.string(),
  via: z.literal('event'),
});
const EventViolationsSchema = z.array(EventViolationSchema);

/** The console's violations of each watched page, kept across its navigations. */
const consoleViolations = new WeakMap<Page, CspViolation[]>();

function fromConsole(page: Page, message: ConsoleMessage): CspViolation {
  const text = message.text();
  const location = message.location();
  return {
    effectiveDirective: CONSOLE_DIRECTIVE.exec(text)?.[1] ?? 'unknown',
    blockedURI: CONSOLE_BLOCKED.exec(text)?.[1] ?? 'inline',
    sourceFile: location.url,
    lineNumber: location.lineNumber,
    documentURI: page.url(),
    via: 'console',
  };
}

/**
 * Installs, before any page script, a securitypolicyviolation listener that stores each event, and
 * a console listener for "Content Security Policy" messages (violations raised inside a worker
 * reach the console, not the document). Call it before the page's first navigation.
 */
export async function watchCsp(page: Page): Promise<void> {
  if (!consoleViolations.has(page)) {
    const found: CspViolation[] = [];
    consoleViolations.set(page, found);
    page.on('console', (message) => {
      if (message.text().includes(CONSOLE_MARK)) {
        found.push(fromConsole(page, message));
      }
    });
  }
  await page.addInitScript((store: string) => {
    const events: unknown[] = [];
    Reflect.set(window, store, events);
    document.addEventListener('securitypolicyviolation', (event) => {
      events.push({
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        documentURI: event.documentURI,
        via: 'event',
      });
    });
  }, STORE);
}

/** The violations seen so far: the current document's events, then every console message. */
export async function cspViolations(page: Page): Promise<readonly CspViolation[]> {
  const stored: unknown = await page.evaluate(
    (store: string) => Reflect.get(window, store) ?? [],
    STORE,
  );
  return [...EventViolationsSchema.parse(stored), ...(consoleViolations.get(page) ?? [])];
}

/** Fails with the full list, so a report names the directive, the blocked URI and the source. */
export async function expectNoCspViolations(page: Page, where: string): Promise<void> {
  const violations = await cspViolations(page);
  expect(violations, `content security policy violations on ${where}`).toEqual([]);
}

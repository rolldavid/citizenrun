import { runInNewContext } from 'node:vm';
import { APP_BAR_CLOSED } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { pageHashes, sha256Source } from '../config/csp.ts';
import { appBar, APP_BAR_JS } from './app-bar.ts';
import { EARLY_PRESS } from './early-press.ts';
import { withAppBar } from './inject.ts';
import { pageTranslator } from './public-pages/context.ts';

const NOW = Date.parse('2027-03-10T12:00:00.000Z');
const DAY = 86_400_000;
const ctx = { t: pageTranslator('Fixture'), appName: 'Fixture', origin: 'x', appStoreId: null };

type Store = { getItem: (key: string) => string | null; setItem: (key: string, v: string) => void };

/** The bar after the script ran in a browser with this store, and what a press on a part of it does. */
function barWith(localStorage: Store | null) {
  let listener: ((event: object) => void) | null = null;
  const bar = {
    hidden: false,
    addEventListener: (_name: string, listen: (event: object) => void) => {
      listener = listen;
    },
  };
  class Clock extends Date {
    constructor(at: number = NOW) {
      super(at);
    }
    static override now(): number {
      return NOW;
    }
  }
  const context: Record<string, unknown> = {
    document: { currentScript: { parentNode: bar } },
    Date: Clock,
  };
  if (localStorage === null) {
    Object.defineProperty(context, 'localStorage', {
      get: () => {
        throw new Error('refused');
      },
    });
  } else {
    context['localStorage'] = localStorage;
  }
  runInNewContext(APP_BAR_JS, context);
  const press = (isClose: boolean): void => {
    listener?.({ target: { closest: () => (isClose ? {} : null) } });
  };
  return { bar, press };
}

/** A store that holds one text under the bar's key. */
function storeOf(text: string | null) {
  const kept = new Map<string, string>(text === null ? [] : [[APP_BAR_CLOSED.key, text]]);
  const store: Store = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
  };
  return { store, kept };
}

const isHiddenFor = (text: string | null): boolean => barWith(storeOf(text).store).bar.hidden;
const closedAgo = (ms: number): string => JSON.stringify(new Date(NOW - ms).toISOString());

describe('the announcement bar of a first view', () => {
  it('is away where it was closed within its days, and back after them', () => {
    expect(isHiddenFor(closedAgo(60_000))).toBe(true);
    expect(isHiddenFor(closedAgo(APP_BAR_CLOSED.days * DAY))).toBe(true);
    expect(isHiddenFor(closedAgo(APP_BAR_CLOSED.days * DAY + 1))).toBe(false);
  });

  it('stands where nothing, or no such instant, is kept, and where the browser keeps nothing', () => {
    const broken = ['', 'null', 'true', '{', '2027-03-10', '"2027-03-10"', String(NOW), '"soon"'];
    for (const text of [null, ...broken, '"2027-13-40T12:00:00.000Z"', '["a"]']) {
      expect(isHiddenFor(text), String(text)).toBe(false);
    }
    expect(barWith(null).bar.hidden).toBe(false);
  });

  it('is closed by its button at once and for later, and by nothing else on it', () => {
    const { store, kept } = storeOf(null);
    const { bar, press } = barWith(store);
    press(false);
    expect([bar.hidden, kept.size]).toEqual([false, 0]);
    press(true);
    expect(bar.hidden).toBe(true);
    expect([...kept]).toEqual([[APP_BAR_CLOSED.key, closedAgo(0)]]);
    expect(isHiddenFor(kept.get(APP_BAR_CLOSED.key) ?? null)).toBe(true);
    const refused = barWith(null);
    refused.press(true);
    expect(refused.bar.hidden).toBe(true);
  });

  it('has the words of the app, and a script the policy lets run before what it takes away', () => {
    const html = appBar(ctx);
    for (const key of ['nudges:bar.text', 'nudges:bar.textShort', 'nudges:bar.button'] as const) {
      expect(html).toContain(`>${ctx.t(key)}<`);
    }
    expect(html).toContain(`aria-label="${ctx.t('common:ui.close')}"`);
    expect(html).toContain('data-os-control="appbar.get-app"');
    expect(html.startsWith(`<div class="os-app-bar" data-os-app-bar><script>${APP_BAR_JS}`)).toBe(
      true,
    );
    expect(html.endsWith(`${EARLY_PRESS}</div>`)).toBe(true);
    expect(pageHashes.scripts).toContain(sha256Source(APP_BAR_JS));
    expect(APP_BAR_JS).not.toMatch(/fetch|Beacon|cookie|console|location|innerHTML/);
  });

  it('stands first in a page with a view, and in no other', () => {
    const page = '<div id="os-hero" class="a" data-nosnippet><h1>One</h1></div><script></script>';
    expect(withAppBar(page, '<b>$&</b>')).toBe(
      '<div id="os-hero" data-app-bar class="a" data-nosnippet><b>$&</b><h1>One</h1></div><script></script>',
    );
    expect(withAppBar('<script></script>', '<b></b>')).toBe('<script></script>');
  });
});

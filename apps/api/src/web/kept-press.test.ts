import { runInNewContext } from 'node:vm';
import { KEPT_PRESS_KEY } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { pageHashes, sha256Source } from '../config/csp.ts';
import { KEPT_PRESS, KEPT_PRESS_JS } from './kept-press.ts';

const DATA: Readonly<Record<string, string>> = {
  'data-title': 'Sign in to chat',
  'data-line': 'Anyone can join.',
  'data-focus': 'all',
};

/** As much of the view as the script reads and changes, after it ran. */
function viewWith(getItem: (key: string) => string | null) {
  const parts = {
    kept: { className: 'kept', hidden: true, getAttribute: (name: string) => DATA[name] ?? null },
    back: { hidden: true },
    title: { textContent: 'Sign up or sign in' },
    body: { hidden: true, textContent: '' },
    focus: 'wide',
  };
  const view = {
    className: 'view',
    querySelector: (selector: string) =>
      ({
        '.os-sign-in__kept': parts.kept,
        '.os-sign-in__back': parts.back,
        '.os-sign-in__body': parts.body,
        h1: parts.title,
        input: {
          setAttribute: (_name: string, value: string) => {
            parts.focus = value;
          },
        },
      })[selector] ?? null,
  };
  runInNewContext(KEPT_PRESS_JS, {
    document: { currentScript: { parentNode: view } },
    sessionStorage: { getItem },
  });
  return {
    view: view.className,
    kept: parts.kept.hidden ? null : parts.kept.className,
    back: !parts.back.hidden,
    title: parts.title.textContent,
    body: parts.body.hidden ? null : parts.body.textContent,
    focus: parts.focus,
  };
}
const kept =
  (kind: string) =>
  (key: string): string | null =>
    key === KEPT_PRESS_KEY ? JSON.stringify({ action: { kind, slug: 'a-slug' } }) : null;

const PLAIN = {
  view: 'view',
  kept: null,
  back: false,
  title: 'Sign up or sign in',
  body: null,
  focus: 'wide',
};
const CHAT = {
  view: 'view os-sign-in--asked',
  kept: 'kept',
  back: true,
  title: 'Sign in to chat',
  body: 'Anyone can join.',
  focus: 'all',
};

describe('KEPT_PRESS_JS', () => {
  it('holds the room of the row only where the tab keeps a press', () => {
    expect(viewWith(() => null)).toEqual(PLAIN);
    expect(viewWith(kept('follow_person'))).toEqual({ ...PLAIN, kept: 'kept' });
  });

  it('says what the app says where the press was Discuss, with a line more for an office', () => {
    expect(viewWith(kept('discuss_person'))).toEqual(CHAT);
    expect(viewWith(kept('discuss_office'))).toEqual({
      ...CHAT,
      kept: 'kept os-sign-in__kept--long',
    });
  });

  it('leaves the page as it is where the browser gives no store', () => {
    const closed = (): never => {
      throw new Error('closed');
    };
    expect(viewWith(closed)).toEqual(PLAIN);
  });

  it('writes and sends nothing, and the policy lets it run', () => {
    expect(KEPT_PRESS_JS).not.toMatch(/setItem|fetch|Beacon|cookie|console|location|innerHTML/);
    expect(KEPT_PRESS).toBe(`<script>${KEPT_PRESS_JS}</script>`);
    expect(pageHashes.scripts).toContain(sha256Source(KEPT_PRESS_JS));
  });
});

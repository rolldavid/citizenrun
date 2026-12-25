import { DOCUMENT_PAGE_CSS, createI18n } from '@citizenrun/shared';
import { loadKeyRing, signToken } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import {
  UNSUBSCRIBE_BODY_MAX_BYTES,
  UNSUBSCRIBE_KINDS,
  UNSUBSCRIBE_PAGE_JS,
  UNSUBSCRIBE_TOKEN_MAX,
  buildUnsubscribePage,
  readUnsubscribeToken,
} from './unsubscribe.ts';
import type { UnsubscribeKind } from './unsubscribe.ts';

// E-WEB-12 and E-WEB-13: the unsubscribe page's markup and the token reading.
const t = createI18n({ lng: 'en' }).getFixedT('en');
const APP_NAME = 'Fixture App';
// A token-shaped fixture with characters the URL encoding must change.
const TOKEN = 'eyJwIjoidW5zdWJzY3JpYmUifQ.a+b/c=d_e-f';
const SENTENCES: Readonly<Record<UnsubscribeKind, string>> = {
  deadline_reminder: 'This stops the filing deadline reminder emails.',
  deadline_changed: 'This stops the emails about changed filing details and governments that end.',
  account_notice: 'This stops the emails about your account.',
  all: 'This stops the deadline reminder, filing change and account emails.',
};
const DONE = "You're unsubscribed. You can turn these emails back on in Settings in the app.";
const INVALID = 'This link no longer works. You can change email settings in the app.';
// A fixture secret of 64 hex characters, never a real one.
const KEY_RING = loadKeyRing('ab'.repeat(32), null);
const NOW = new Date('2027-03-05T12:00:00.000Z');
const USER_ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const YEAR_SECONDS = 31_536_000;

function page(state: 'ask' | 'done', kind: UnsubscribeKind | null = 'deadline_changed'): string {
  return buildUnsubscribePage({
    state,
    kind,
    token: state === 'ask' ? TOKEN : null,
    appName: APP_NAME,
    t,
  });
}

function refusedPage(): string {
  return buildUnsubscribePage({ state: 'invalid', kind: null, token: null, appName: APP_NAME, t });
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

function scriptText(html: string): string | null {
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  return match?.[1] ?? null;
}

describe('the unsubscribe page', () => {
  it('the ask page', () => {
    const html = page('ask');
    expect(count(html, '<h1>')).toBe(1);
    expect(html).toContain('<h1>Unsubscribe from emails</h1>');
    expect(html).toContain('<title>Unsubscribe from emails | Fixture App</title>');
    expect(html).toContain('<p>Do you want to stop these emails?</p>');
    expect(html).toContain(`<p>${SENTENCES.deadline_changed}</p>`);
    expect(html).toContain(
      `<form id="os-unsub" method="post" action="/unsubscribe?token=${encodeURIComponent(TOKEN)}"><button type="submit">Unsubscribe</button></form>`,
    );
    expect(encodeURIComponent(TOKEN)).not.toBe(TOKEN);
    expect(html).toContain(
      '<p id="os-unsub-done" role="status" hidden>You&#39;re unsubscribed. You can turn these emails back on in Settings in the app.</p>',
    );
    expect(html).toContain(`<p id="os-unsub-failed" role="status" hidden>${INVALID}</p>`);
    expect(count(html, '<script>')).toBe(1);
    expect(scriptText(html)).toBe(UNSUBSCRIBE_PAGE_JS);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\sclass=/);
    expect(html.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
    // The script comes after the footer, at the end of the body.
    expect(html.indexOf('<script>')).toBeGreaterThan(html.indexOf('</footer>'));
    expect(html).toContain(
      '<footer><a href="/privacy">Privacy policy</a><a href="/terms">Terms of use</a><a href="/content-policy">Content policy</a></footer>',
    );
  });

  it('each kind has its sentence', () => {
    for (const kind of UNSUBSCRIBE_KINDS) {
      const html = page('ask', kind);
      expect(html, kind).toContain(`<p>${SENTENCES[kind]}</p>`);
      for (const other of UNSUBSCRIBE_KINDS.filter((name) => name !== kind)) {
        expect(html, `${kind} ${other}`).not.toContain(SENTENCES[other]);
      }
    }
  });

  it('the done and invalid pages have no form and no script', () => {
    const done = page('done');
    expect(done).toContain('<p role="status">You&#39;re unsubscribed.');
    expect(done).not.toContain(INVALID);
    const invalid = refusedPage();
    expect(invalid).toContain(`<p role="status">${INVALID}</p>`);
    expect(invalid).not.toContain(DONE.slice(0, 10));
    for (const html of [done, invalid]) {
      expect(html).not.toContain('<form');
      expect(html).not.toContain('<script');
      expect(html).not.toContain('Do you want to stop these emails?');
      expect(count(html, '<h1>')).toBe(1);
      expect(html).toContain('<h1>Unsubscribe from emails</h1>');
    }
  });

  it('an ask page without a kind or a token is the invalid page', () => {
    const noKind = buildUnsubscribePage({
      state: 'ask',
      kind: null,
      token: TOKEN,
      appName: APP_NAME,
      t,
    });
    const noToken = buildUnsubscribePage({
      state: 'ask',
      kind: 'all',
      token: null,
      appName: APP_NAME,
      t,
    });
    expect(noKind).toBe(refusedPage());
    expect(noToken).toBe(refusedPage());
  });

  it('text is escaped', () => {
    const html = buildUnsubscribePage({
      state: 'ask',
      kind: 'all',
      token: TOKEN,
      appName: 'Fixture <App>',
      t,
    });
    expect(html).toContain('<header><a href="/"><svg ');
    expect(html).toContain('</svg>Fixture &lt;App&gt;</a></header>');
    expect(html).toContain('<title>Unsubscribe from emails | Fixture &lt;App&gt;</title>');
    expect(html).not.toContain('Fixture <App>');
  });

  it('the stylesheet is written unchanged', () => {
    for (const html of [page('ask'), page('done'), refusedPage()]) {
      expect(html).toContain(`<style>${DOCUMENT_PAGE_CSS}</style>`);
    }
  });

  it('the script is one line with no text', () => {
    expect(UNSUBSCRIBE_PAGE_JS).toBe(UNSUBSCRIBE_PAGE_JS.trim());
    expect(UNSUBSCRIBE_PAGE_JS).not.toContain('\n');
    expect(UNSUBSCRIBE_PAGE_JS.startsWith('(function(){')).toBe(true);
    expect(UNSUBSCRIBE_PAGE_JS.endsWith('})();')).toBe(true);
    expect(UNSUBSCRIBE_PAGE_JS).toContain("credentials:'omit'");
    expect(UNSUBSCRIBE_PAGE_JS).not.toContain('unsubscribed');
  });

  it('the limits are 600 characters and 1,024 bytes', () => {
    expect(UNSUBSCRIBE_TOKEN_MAX).toBe(600);
    expect(UNSUBSCRIBE_BODY_MAX_BYTES).toBe(1024);
  });
});

describe('readUnsubscribeToken', () => {
  it('reads the user and the kind of a valid token', () => {
    for (const kind of UNSUBSCRIBE_KINDS) {
      const token = signToken(KEY_RING, 'unsubscribe', { u: USER_ID, t: kind }, YEAR_SECONDS, NOW);
      expect(readUnsubscribeToken(KEY_RING, token, NOW), kind).toEqual({ userId: USER_ID, kind });
    }
  });

  it('refuses an expired, tampered, foreign-purpose, wrong-kind or malformed token', () => {
    const valid = signToken(
      KEY_RING,
      'unsubscribe',
      { u: USER_ID, t: 'deadline_reminder' },
      YEAR_SECONDS,
      NOW,
    );
    const expiredAt = new Date(NOW.getTime() + (YEAR_SECONDS + 1) * 1000);
    expect(readUnsubscribeToken(KEY_RING, valid, expiredAt)).toBeNull();
    const last = valid.at(-1) === 'A' ? 'B' : 'A';
    expect(readUnsubscribeToken(KEY_RING, `${valid.slice(0, -1)}${last}`, NOW)).toBeNull();
    const search = signToken(KEY_RING, 'search', { u: USER_ID, t: 'all' }, YEAR_SECONDS, NOW);
    expect(readUnsubscribeToken(KEY_RING, search, NOW)).toBeNull();
    const like = signToken(KEY_RING, 'unsubscribe', { u: USER_ID, t: 'like' }, YEAR_SECONDS, NOW);
    expect(readUnsubscribeToken(KEY_RING, like, NOW)).toBeNull();
    const notUser = signToken(
      KEY_RING,
      'unsubscribe',
      { u: 'not-a-uuid', t: 'all' },
      YEAR_SECONDS,
      NOW,
    );
    expect(readUnsubscribeToken(KEY_RING, notUser, NOW)).toBeNull();
    const noKind = signToken(KEY_RING, 'unsubscribe', { u: USER_ID }, YEAR_SECONDS, NOW);
    expect(readUnsubscribeToken(KEY_RING, noKind, NOW)).toBeNull();
    for (const garbage of ['', 'x', 'a.b.c', '%%%.%%%', 'A'.repeat(5000)]) {
      expect(readUnsubscribeToken(KEY_RING, garbage, NOW), garbage.slice(0, 8)).toBeNull();
    }
  });
});

import {
  FIRST_VIEW,
  SIGN_IN_CONTROLS,
  SIGN_IN_HERO_CSS,
  signInPlaceOf,
  size,
  space,
  tokensCss,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import { KEPT_PRESS } from '../kept-press.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { signInHead, signInView } from './sign-in-view.ts';

const APP = 'Fixture & <App>';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const PLAIN = signInView({ place: null, otherWays: 0 }, CTX);
const CHATS = signInView({ place: 'chats', otherWays: 0 }, CTX);
/** The links that are shown. */
const linksOf = (html: string): string[] =>
  [...html.matchAll(/<a (?![^>]* hidden)[^>]*href="([^"]+)"/g)].map((match) => match[1] ?? '');

/** The sentence under the ways in, as the app draws it. */
const AGREE = 'By continuing, you agree to the Terms and the Privacy Policy.';

describe('sign-in as the server writes it', () => {
  it('has the field and the button of the app, and no form that would send the address by itself', () => {
    const controls = [...PLAIN.matchAll(/<(\w+) [^>]*data-os-control="([^"]+)"/g)].map((match) =>
      match.slice(1),
    );
    expect(controls).toEqual([
      ['input', SIGN_IN_CONTROLS.email],
      ['button', SIGN_IN_CONTROLS.go],
    ]);
    expect(PLAIN).toContain('autocomplete="email"');
    expect(PLAIN).not.toMatch(/<form| name="| action=| value=|\son\w+=| style=/);
    // Enter and the button are one press: the last of the two counts.
    expect(PLAIN.match(new RegExp(` ${FIRST_VIEW.group}="go"`, 'g'))).toHaveLength(2);
  });

  it('ends with the script that notes the presses, behind the field it gives the focus to', () => {
    expect(PLAIN.endsWith(`${EARLY_PRESS}</div>`)).toBe(true);
    expect(PLAIN.match(/<script/g)).toHaveLength(2);
  });

  it('holds a room over the heading for a press that is kept, which only the browser knows of', () => {
    expect(PLAIN).toMatch(/<div class="os-sign-in__kept" [^>]* hidden><\/div><h1>/);
    expect(PLAIN).toContain('data-title="Sign in to chat" data-line="Anyone signed in can join.');
    expect(PLAIN).toContain(`${KEPT_PRESS}${EARLY_PRESS}`);
    const [row, long] = [2 * space.rowPadding + size.avatar.sm, 2 * space.rowPadding + 50];
    expect(SIGN_IN_HERO_CSS).toContain(
      `.os-sign-in__kept{height:${String(row)}px;margin-bottom:${String(space.x6)}px;`,
    );
    expect(SIGN_IN_HERO_CSS).toContain(`.os-sign-in__kept--long{height:${String(long)}px}`);
  });

  it('says why a visitor was sent here and leads back, and holds nothing of the address', () => {
    expect(PLAIN).toContain('<h1>Sign up or sign in</h1>');
    // Where nobody was sent here there is no line, only the place a press on Discuss fills.
    expect(PLAIN).toContain('</h1><p class="os-sign-in__body" hidden></p>');
    expect(PLAIN).not.toContain('start here');
    expect(PLAIN).toContain('<a class="os-sign-in__back" hidden href=');
    expect(CHATS).toContain('<a class="os-sign-in__back" href=');
    expect(CHATS).toContain('Sign in to see your chats.');
    expect(linksOf(CHATS)[0]).toBe('/explore');
    const place = signInPlaceOf('/chats/discussion/secret-id?x="><script>');
    const discussion = signInView({ place, otherWays: 0 }, CTX);
    expect(discussion).toContain('<h1>Sign in to chat</h1>');
    expect(discussion).toContain('>Sign in to see this discussion.</p>');
    expect(discussion).not.toContain('secret-id');
  });

  it('gives the field the focus where the app does', () => {
    const focus = (html: string): string | undefined => / data-os-focus="([^"]+)"/.exec(html)?.[1];
    expect(focus(PLAIN)).toBe('(min-width:600px)');
    expect(focus(CHATS)).toBe('all');
    expect(focus(signInView({ place: 'chats', otherWays: 1 }, CTX))).toBe('(min-width:600px)');
  });

  it('keeps a place for each other way in the build offers', () => {
    const rooms = (otherWays: 0 | 1 | 2): number =>
      signInView({ place: null, otherWays }, CTX).split('os-sign-in__room').length - 1;
    expect([rooms(0), rooms(1), rooms(2)]).toEqual([0, 1, 2]);
  });

  it('says in every form, under the ways in, what going on agrees to', () => {
    for (const place of [null, 'chats', 'discussion', 'campaigns'] as const) {
      for (const otherWays of [0, 1, 2] as const) {
        const view = signInView({ place, otherWays }, CTX);
        const [, legal = ''] =
          /<p class="os-sign-in__legal">(.*?)<\/p><\/div><\/div><script/.exec(view) ?? [];
        expect(legal.replaceAll(/<[^>]+>/g, '')).toBe(AGREE);
        expect(legal.match(/<a /g)).toHaveLength(2);
        expect(view.indexOf('os-sign-in__legal')).toBeGreaterThan(
          Math.max(view.lastIndexOf('os-sign-in__go'), view.lastIndexOf('os-sign-in__room')),
        );
      }
    }
  });

  it('escapes the name, and links the terms only under a safe address', () => {
    expect(PLAIN).toContain('aria-label="Fixture &amp; &lt;App&gt;"');
    expect(signInHead(APP)).toContain('<title>Fixture &amp; &lt;App&gt;</title>');
    expect(linksOf(PLAIN)).toEqual([
      'https://app.example.test/terms',
      'https://app.example.test/privacy',
    ]);
    const local = signInView(
      { place: null, otherWays: 0 },
      { ...CTX, origin: 'http://localhost:8080' },
    );
    expect(linksOf(local)).toEqual([]);
    expect(local).toContain(`>${AGREE}</p>`);
  });

  it('has a rule for each of its classes, and declares each color it names', () => {
    const all = signInView({ place: 'chats', otherWays: 2 }, CTX);
    for (const [, name] of all.matchAll(/os-sign-in__([\w-]+)/g)) {
      expect(SIGN_IN_HERO_CSS, name).toContain(`.os-sign-in__${name ?? ''}`);
    }
    const rules = SIGN_IN_HERO_CSS.slice(tokensCss().length + 1);
    for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(SIGN_IN_HERO_CSS, name).toContain(`${name ?? ''}:`);
    }
  });
});

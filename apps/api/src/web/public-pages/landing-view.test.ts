import { MARK_BESIDE_NAME } from '@citizenrun/cards';
import { BRAND, LANDING_CONTROLS, LANDING_HERO_CSS, tokensCss } from '@citizenrun/shared';
import { landingWide } from '@citizenrun/shared/landing';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import { officeDetailFixture } from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { landingCard } from './explore-view.ts';
import { landingView } from './landing-view.ts';

const APP = 'Fixture & App';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const NOW = new Date('2026-11-15T12:00:00.000Z');
const ALL = { dms: true, rooms: true, activity: true };
const headings = (html: string): string[] =>
  [...html.matchAll(/<h([12])>([^<]+)<\/h\1>/g)].map(
    ([, level, text]) => `${level ?? ''} ${text ?? ''}`,
  );

/** What a reader is told: the page without its script and its tags. */
const wordsOf = (html: string): string =>
  html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');

describe('the landing the server writes', () => {
  it('says every step as a heading, under the one headline', () => {
    const html = landingView({ open: ALL, card: '' }, CTX);
    expect(headings(html)).toEqual([
      '1 See who represents you.',
      '2 Find the seat.',
      '2 See who holds it, and who’s running.',
      '2 Follow it in Campaigns.',
      '2 Talk it over in Chats.',
      '2 Know when something changes.',
      '2 Find your campaigns.',
    ]);
    // Its last two words stay on one line, as the app keeps them.
    expect(html).toContain(
      `${BRAND.displayName} is the most comprehensive source for public\u00a0offices.`,
    );
  });

  it('promises nothing that is closed', () => {
    const closed = landingView(
      { open: { dms: false, rooms: false, activity: false }, card: '' },
      CTX,
    );
    expect(closed).not.toMatch(/Talk it over|Know when|discussion|Message a neighbor/);
    const dms = landingView({ open: { dms: true, rooms: false, activity: false }, card: '' }, CTX);
    expect(dms).toContain('Message a neighbor.');
    expect(wordsOf(dms)).not.toMatch(/group|discussion/);
    const rooms = landingView(
      { open: { dms: false, rooms: true, activity: false }, card: '' },
      CTX,
    );
    expect(rooms).toContain('Start a group or join a community discussion.');
    expect(rooms).not.toContain('Message a neighbor');
  });

  it('takes a ZIP code and its press before the app is there, and sends it nowhere', () => {
    const html = landingView({ open: ALL, card: '' }, CTX);
    expect(html.match(/data-os-control="[^"]+"/g)).toEqual([
      `data-os-control="${LANDING_CONTROLS.zip}"`,
      `data-os-control="${LANDING_CONTROLS.zipGo}"`,
    ]);
    // Of Enter and the button only the last one counts.
    expect(html.match(/data-os-group="place"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="ZIP code"');
    expect(html.startsWith(`<div id="os-hero" class="os-landing">${EARLY_PRESS}`)).toBe(true);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toMatch(/<input[^>]* name=/);
  });

  it('has the logo of a wide window at the size the app gives it', () => {
    expect(landingWide.markSide).toBe(Math.round(landingWide.mark * MARK_BESIDE_NAME.side));
    expect(LANDING_HERO_CSS).toContain(
      `.os-landing__name svg{width:${String(landingWide.markSide)}px;height:${String(landingWide.markSide)}px}`,
    );
  });

  it('leads on without a script', () => {
    const html = landingView({ open: ALL, card: '' }, CTX);
    const links = [...html.matchAll(/ href="([^"]+)"/g)].map((match) => match[1]);
    expect(links).toEqual([
      '/sign-in',
      '/welcome',
      '/explore',
      // "Explore the map", at the top and at the end.
      '/explore?view=map',
      '/explore?view=map',
    ]);
    expect(html).not.toMatch(/<form|\son\w+=| style=/);
    // Only a script can use a ZIP code, so without one neither the field nor its line is there.
    expect(LANDING_HERO_CSS).toContain(
      '@media (scripting:none){.os-landing__or,.os-landing__zip{display:none}}',
    );
  });

  it('draws one office as a link that names it, escaped, and none where there is none', () => {
    const office = { ...officeDetailFixture, title: 'County <Treasurer>', slug: 'fixture-office' };
    const card = landingCard(office, CTX, NOW);
    expect(card).toContain('href="/office/fixture-office"');
    expect(card).toContain('&lt;Treasurer&gt;');
    expect(card).not.toContain('<Treasurer');
    expect(landingCard(null, CTX, NOW)).toBe('');
    // The link lies over the drawing, whose words are not in it and are told to no one.
    expect(card).toMatch(/^<div class="os-landing__card"><svg [^>]*aria-hidden="true"/);
    expect(card).toMatch(/<\/svg><a href="[^"]+" aria-label="[^"]+"><\/a><\/div>$/);
  });

  it('has a rule for each of its classes, and declares each color it names', () => {
    const html = landingView({ open: ALL, card: landingCard(officeDetailFixture, CTX, NOW) }, CTX);
    for (const [, names] of html.matchAll(/class="(os-landing[^"]*)"/g)) {
      for (const name of (names ?? '').split(' ').filter((one) => one !== 'os-landing')) {
        expect(LANDING_HERO_CSS, name).toContain(`.${name}`);
      }
    }
    for (const [, name] of html.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(LANDING_HERO_CSS, name).toContain(`${name ?? ''}:`);
    }
    const rules = LANDING_HERO_CSS.slice(tokensCss().length + 1);
    for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(LANDING_HERO_CSS, name).toContain(`${name ?? ''}:`);
    }
  });
});

import { LANDING_HERO_CSS, tokensCss } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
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
      '2 Find your offices.',
    ]);
    expect(html).toContain(
      'Fixture &amp; App is the most comprehensive source for public offices.',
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
    expect(dms).not.toMatch(/group|discussion/);
    const rooms = landingView(
      { open: { dms: false, rooms: true, activity: false }, card: '' },
      CTX,
    );
    expect(rooms).toContain('Start a group or join a community discussion.');
    expect(rooms).not.toContain('Message a neighbor');
  });

  it('leads on without a script, and reads no ZIP code before there is one', () => {
    const html = landingView({ open: ALL, card: '' }, CTX);
    const links = [...html.matchAll(/ href="([^"]+)"/g)].map((match) => match[1]);
    expect(links).toEqual(['/sign-in', '/welcome', '/explore', '/explore', '/explore']);
    expect(html).not.toMatch(/<input|<form|<script|\son\w+=| style=/);
    expect(html).toMatch(/class="os-landing__zip" aria-hidden="true"/);
  });

  it('draws one office as a link that names it, escaped, and none where there is none', () => {
    const office = { ...officeDetailFixture, title: 'County <Treasurer>', slug: 'fixture-office' };
    const card = landingCard(office, CTX, NOW);
    expect(card).toContain('href="/office/fixture-office"');
    expect(card).toContain('&lt;Treasurer&gt;');
    expect(card).not.toContain('<Treasurer');
    expect(landingCard(null, CTX, NOW)).toBe('');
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

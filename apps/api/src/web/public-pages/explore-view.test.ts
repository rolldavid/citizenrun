import { EXPLORE_HERO_CSS } from '@citizenrun/shared';
import type { CandidacyView, OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  candidateFixture,
  officeDetailFixture,
  personSummaryFixture,
} from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import type { ExploreFirstItem } from './explore-first.ts';
import { EXPLORE_VIEW_TILES, exploreCells, exploreView } from './explore-view.ts';

const APP = 'Fixture & App';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const NOW = new Date('2026-11-15T12:00:00.000Z');
const OFFICE: OfficeSummary = { ...officeDetailFixture, title: 'County <Treasurer> "A"' };
const office = (slug: string): ExploreFirstItem => ({
  kind: 'office',
  office: { ...OFFICE, id: slug, slug },
});
const candidate = (candidacy: CandidacyView): ExploreFirstItem => ({
  kind: 'candidate',
  candidacy,
  office: OFFICE,
});

function linksOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1] ?? '');
}

/** A document's own words, without the drawings in it. */
function wordsOf(html: string): string {
  return html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ');
}

describe('exploreCells', () => {
  it('draws the first cells as links that name their office, escaped', () => {
    const html = exploreCells([office('first-office'), office('second-office')], CTX, NOW);
    expect(linksOf(html)).toEqual(['/office/first-office', '/office/second-office']);
    expect(html.match(/<li /g)).toHaveLength(2);
    expect(html).toContain('&lt;Treasurer&gt; &quot;A&quot;');
    expect(html).not.toMatch(/<Treasurer|<script|javascript:|\son\w+=/);
    // Each drawing keeps the names of its own gradients.
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('says an open seat only where a source states it, never where it is only likely', () => {
    const drawn = (openSeat: OfficeSummary['openSeat']): string =>
      exploreCells([{ kind: 'office', office: { ...OFFICE, openSeat } }], CTX, NOW);
    expect(drawn('vacant')).toContain('Open seat');
    for (const guess of ['term_limited', 'not_running'] as const) {
      expect(drawn(guess)).toBe(drawn(null));
    }
  });

  it('leads a candidate to their page', () => {
    const person = { ...personSummaryFixture, slug: 'fixture-person' };
    const html = exploreCells([candidate(candidateFixture(person, 'filed'))], CTX, NOW);
    expect(linksOf(html)).toEqual(['/c/fixture-person']);
  });

  it('draws no more than one window shows, and blank cells for a list that is not there', () => {
    const many = Array.from({ length: 30 }, (_, index) => office(`office-${String(index)}`));
    expect(linksOf(exploreCells(many, CTX, NOW))).toHaveLength(EXPLORE_VIEW_TILES);
    const blank = exploreCells(null, CTX, NOW);
    expect(blank.match(/<li /g)).toHaveLength(EXPLORE_VIEW_TILES);
    expect(linksOf(blank)).toEqual([]);
  });

  it('takes every color from the stylesheet, which knows both themes', () => {
    const html = exploreCells([office('first-office')], CTX, NOW);
    expect(html.match(/#[0-9A-Fa-f]{6}\b/g)).toBeNull();
    const used = new Set([...html.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1] ?? ''));
    expect(used.size).toBeGreaterThan(3);
    for (const name of used) {
      expect(EXPLORE_HERO_CSS, name).toContain(`${name}:`);
    }
  });

  it('is light enough to come with the page', () => {
    const many = Array.from({ length: 30 }, (_, index) => office(`office-${String(index)}`));
    expect(exploreCells(many, CTX, NOW).length).toBeLessThan(120_000);
  });
});

describe('exploreView', () => {
  const cells = exploreCells([office('first-office')], CTX, NOW);

  it('gives a visitor the ways in, the heading and the list', () => {
    const html = exploreView({ viewer: 'visitor', cells }, CTX);
    expect(html.startsWith('<div id="os-hero" ')).toBe(true);
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Fixture &amp; App"');
    expect(html).toContain('/office/first-office');
    expect(linksOf(html)).toContain('/sign-in?next=%2Fexplore');
    // The private places are not offered to somebody who has none.
    for (const path of ['/campaigns', '/chats', '/activity', '/profile']) {
      expect(linksOf(html)).not.toContain(path);
    }
  });

  it('offers a visitor the one place that works without an account', () => {
    const html = exploreView({ viewer: 'visitor', cells: '' }, CTX);
    expect(linksOf(html)).toEqual([
      ...Array<string>(2).fill('/sign-in?next=%2Fexplore'),
      '/explore',
      ...Array<string>(3).fill('/sign-in?next=%2Fexplore'),
    ]);
  });

  it('draws the mark as the app does: beside the name, without a ground, under its own name', () => {
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells }, CTX);
      const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
      expect(new Set(ids).size).toBe(ids.length);
      const marks = [
        ...html.matchAll(/<svg width="(\d+)"[^>]*><defs><linearGradient id="([^"]+)"/g),
      ];
      // The bar of a phone, then the rail.
      expect(marks.map((match) => match[1])).toEqual(viewer === 'visitor' ? ['26', '30'] : ['30']);
      for (const [, , id] of marks) expect(html).toContain(`fill="url(#${id ?? ''})"`);
    }
  });

  it('gives an account the five places in their order, and no way in', () => {
    const html = exploreView({ viewer: 'account', cells: exploreCells(null, CTX, NOW) }, CTX);
    const five = ['/explore', '/campaigns', '/chats', '/activity', '/profile'];
    // The rail of a wide window, then the bar of a phone.
    expect(linksOf(html)).toEqual([...five, ...five]);
    expect(html).not.toContain('sign-in');
    expect(html.match(/<h1 /g)).toBeNull();
    expect(wordsOf(html)).not.toMatch(/\d/);
  });

  it('says nothing of a control that does not answer yet, and needs no script or style of its own', () => {
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells }, CTX);
      expect(html).toContain('<div class="os-explore__controls" aria-hidden="true">');
      expect(html).not.toMatch(/<button|<input|<script|<img|\sstyle=|tabindex/);
    }
  });

  it('has the topics in rows of their own under the controls, and tells only a visitor how they work', () => {
    const hint = CTX.t('explore:topics.hint');
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells }, CTX);
      const [, issues = ''] =
        /<div class="os-explore__issues" aria-hidden="true">(.*?)<div class="os-explore__panes">/.exec(
          html,
        ) ?? [];
      const order = [CTX.t('explore:topics.label'), 'os-explore__topics', 'All topics'];
      const places = order.map((part) => issues.indexOf(part));
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(places).not.toContain(-1);
      expect(html.indexOf('os-explore__controls')).toBeLessThan(html.indexOf(issues));
      // Whether a person with an account still needs it, the app alone knows.
      expect(issues.includes(hint)).toBe(viewer === 'visitor');
    }
  });

  it('every class it writes stands in the stylesheet', () => {
    const html =
      exploreView({ viewer: 'visitor', cells }, CTX) +
      exploreView({ viewer: 'account', cells }, CTX);
    const classes = new Set(
      [...html.matchAll(/ class="([^"]+)"/g)].flatMap((match) => (match[1] ?? '').split(' ')),
    );
    for (const name of [...classes].filter((one) => one !== 'os-explore')) {
      expect(EXPLORE_HERO_CSS, name).toContain(`.${name}`);
    }
  });
});

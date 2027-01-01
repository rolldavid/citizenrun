import {
  CandidacyStatusSchema,
  EXPLORE_CONTROLS,
  EXPLORE_HERO_CSS,
  ISSUE_IDS,
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  size,
  space,
  wordsFrom,
} from '@citizenrun/shared';
import type { CandidacyView, ExplorePhase, Issue, OfficeSummary } from '@citizenrun/shared';
import { candidateCardLines } from '@citizenrun/shared/pages/candidacy-line';
import { keepTogether } from '@citizenrun/shared/pages/keep-dates';
import { officeCardLines } from '@citizenrun/shared/pages/office-row';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml } from '../escape.ts';
import { SIGNED_OUT } from '../signed-out.ts';
import {
  candidateFixture,
  officeDetailFixture,
  personSummaryFixture,
} from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import type { ExploreFirstItem } from './explore-first.ts';
import { SERVER_ICONS } from './explore-icons.ts';
import {
  EXPLORE_VIEW_TILES,
  EXPLORE_VIEW_TOPICS,
  exploreCells,
  exploreParts,
  exploreTopics,
  exploreView,
} from './explore-view.ts';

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

/** The rows a narrow window shows, and the page without them: the tiles of every other window. */
const ROW = /<a class="os-explore__row"[\s\S]*?<\/a>/g;
const rowsOf = (html: string): string[] => html.match(ROW) ?? [];
const asTiles = (html: string): string => html.replace(ROW, '');

/** What each link holds. */
function heldByLinks(html: string): string[] {
  return [...html.matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)].map((match) => match[1] ?? '');
}

/** A document's own words, without the drawings and the script in it. */
function wordsOf(html: string): string {
  return html.replace(/<(svg|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ');
}

describe('exploreCells', () => {
  it('draws the first cells as links that name their office, escaped', () => {
    const html = exploreCells([office('first-office'), office('second-office')], CTX, NOW);
    expect(linksOf(asTiles(html))).toEqual(['/office/first-office', '/office/second-office']);
    expect(html.match(/<li /g)).toHaveLength(2);
    expect(html).toContain('&lt;Treasurer&gt; &quot;A&quot;');
    expect(html).not.toMatch(/<Treasurer|<script|javascript:|\son\w+=/);
    // Each drawing keeps the names of its own gradients.
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lays each link over its drawing, whose words are not in it and are told to no one', () => {
    const html = asTiles(exploreCells([office('first-office'), office('second-office')], CTX, NOW));
    expect(heldByLinks(html)).toEqual(['', '']);
    expect(html.match(/<li class="os-explore__cell"><svg [^>]*aria-hidden="true"/g)).toHaveLength(
      2,
    );
    expect(html.match(/<\/svg><a href="[^"]+" aria-label="[^"]+"><\/a><\/li>/g)).toHaveLength(2);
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
    expect(linksOf(asTiles(html))).toEqual(['/c/fixture-person']);
  });

  it('names a candidate by a filing only where there is one, over every status', () => {
    const person = { ...personSummaryFixture, slug: 'fixture-person' };
    for (const status of CandidacyStatusSchema.options) {
      const html = exploreCells([candidate(candidateFixture(person, status))], CTX, NOW);
      const noFiling = ['committee_registered', 'withdrawn', 'disqualified'].includes(status);
      expect(/\bfiled\b/iu.test(html), status).toBe(!noFiling);
    }
  });

  it('draws no more than one window shows, and blank cells for a list that is not there', () => {
    const many = Array.from({ length: 30 }, (_, index) => office(`office-${String(index)}`));
    const html = exploreCells(many, CTX, NOW);
    expect(linksOf(asTiles(html))).toHaveLength(EXPLORE_VIEW_TILES);
    expect(rowsOf(html)).toHaveLength(EXPLORE_VIEW_TILES);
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

describe('a cell as a row, for a window too narrow for two tiles', () => {
  const ctx = { locale: 'en', now: NOW };
  const rowOf = (item: ExploreFirstItem): string =>
    rowsOf(exploreCells([item], CTX, NOW))[0] ?? 'no row';
  const linesOf = (row: string): string[] =>
    [...row.matchAll(/<span>(.*?)<\/span>/g)].map((match) => match[1] ?? '');

  it('leads where its tile leads, and says the words of the row in the app', () => {
    const row = rowOf(office('first-office'));
    expect(linksOf(row)).toEqual(['/office/first-office']);
    expect(row).toContain('<b>County &lt;Treasurer&gt; &quot;A&quot;</b>');
    const lines = officeCardLines(OFFICE, CTX.t, ctx);
    expect(linesOf(row).slice(0, lines.length)).toEqual(
      lines.map((line) => escapeHtml(keepTogether(line))),
    );
    // The whole name, as the app gives it, where the breaks of the drawn lines are not told.
    expect(row).toContain(`aria-label="${escapeHtml([OFFICE.title, ...lines].join('. '))}"`);
  });

  it('keeps room for a second line where there is one alone', () => {
    const row = rowOf({
      kind: 'office',
      office: {
        ...OFFICE,
        filingStatus: 'dates_not_known',
        filingOpens: null,
        filingDeadline: null,
      },
    });
    expect(linesOf(row)).toHaveLength(2);
    expect(linesOf(row)[1]).toBe('&nbsp;');
  });

  it("begins with the office's sign on the tint of its family", () => {
    for (const [id, family] of Object.entries(OFFICE_FAMILY_TINT)) {
      const [type] = Object.entries(OFFICE_ILLUSTRATION_FAMILY).find(([, of]) => of === id) ?? [];
      expect(type, id).toBeDefined();
      expect(['tintBlue', 'tintViolet'], id).toContain(family);
    }
    expect(rowOf(office('first-office'))).toMatch(
      /<i class="os-explore__lead(?: os-explore__lead--violet)?" aria-hidden="true"><svg width="29"[^>]*>.*?fill="currentColor"/,
    );
  });

  it("begins with a candidate's picture, fetched only where the row is shown, or the initials", () => {
    const person = { ...personSummaryFixture, slug: 'fixture-person', name: 'Ada <B> Fixture' };
    const photo = { key: 'photos/one.jpg', url: 'https://elsewhere.example/one.jpg' };
    const rowFor = (picture: typeof photo | null): string =>
      rowOf(candidate(candidateFixture({ ...person, photo: picture } as typeof person, 'filed')));
    expect(rowFor(photo)).toContain('<img src="/m/photos/one.jpg" alt="" loading="lazy"');
    expect(rowFor(photo)).not.toContain('elsewhere');
    expect(rowFor(null)).toContain('os-explore__lead--person" aria-hidden="true">AF</i>');
    const { candidacy } = candidate(candidateFixture(person, 'filed')) as Extract<
      ExploreFirstItem,
      { kind: 'candidate' }
    >;
    expect(linesOf(rowFor(null))).toEqual(
      candidateCardLines(candidacy, CTX.t, ctx).map((line) => escapeHtml(line)),
    );
    expect(linksOf(rowFor(null))).toEqual(['/c/fixture-person']);
  });

  it('is shown under the width of two tiles alone, and the tile from it on', () => {
    // Two of the least tiles and the gap between them are the whole window.
    const from = 2 * size.canvasMinCell + space.pip;
    const narrow = EXPLORE_HERO_CSS.split('\n').find((line) =>
      line.includes('.os-explore__cell>:not('),
    );
    expect(narrow).toContain(`@media not all and (min-width:${String(from)}px){`);
    expect(EXPLORE_HERO_CSS).toContain('\n.os-explore__row{display:none}\n');
  });
});

/** Every topic of the catalog. */
const ISSUES: Issue[] = ISSUE_IDS.map((id, sort) => ({
  id,
  name: `Long <name> of ${id}`,
  icon: id,
  sort,
}));

describe('exploreTopics', () => {
  const html = exploreTopics(ISSUES, CTX);

  it('has every topic at once first and chosen, then each with its short name and its heart', () => {
    const controls = [...html.matchAll(/data-os-control="([^"]+)"/g)].map((match) => match[1]);
    const [first, second] = ISSUE_IDS;
    expect(controls.slice(0, 4)).toEqual([
      'explore.issue-chip-all',
      `explore.issue-chip-${first}`,
      `explore.issue-heart-${first}`,
      `explore.issue-chip-${second}`,
    ]);
    expect(controls).toHaveLength(1 + 2 * EXPLORE_VIEW_TOPICS);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html.indexOf('aria-checked="true"')).toBeLessThan(html.indexOf(`chip-${first}`));
    expect(html).toContain('aria-label="Filter by Rent"');
    expect(html).toContain('aria-label="Like Rent"');
    expect(html).not.toContain('Long');
  });

  it('is one stop of the Tab key, and only the last topic chosen counts', () => {
    const buttons = html.match(/<button [^>]*>/g) ?? [];
    expect(buttons.filter((button) => !button.includes('tabindex="-1"'))).toHaveLength(1);
    expect(buttons[0]).not.toContain('tabindex');
    for (const button of buttons) {
      expect(button.includes('data-os-group="topic"')).toBe(button.includes('issue-chip'));
    }
  });

  it('takes its colors from the stylesheet, draws no topic this build does not know, and is light', () => {
    for (const [, name = ''] of html.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(EXPLORE_HERO_CSS, name).toContain(`${name}:`);
    }
    expect(html).not.toMatch(/#[0-9A-Fa-f]{6}\b|\sstyle=/);
    const strange: Issue = { id: 'new-<topic>', name: 'New', icon: 'x', sort: 0 };
    expect(exploreTopics([strange], CTX)).toBe(exploreTopics([], CTX));
    expect(html.match(/id="os-heart"/g)).toHaveLength(1);
    expect(html.length).toBeLessThan(18_000);
  });
});

describe("a person's own list", () => {
  const at = (phase: ExplorePhase, slug: string): ExploreFirstItem => ({ ...office(slug), phase });
  const list = [at('mine', 'a'), at('mine', 'b'), at('state', 'c'), at('nation', 'd')];
  const viewOf = (items: ExploreFirstItem[], state?: string): string => {
    const { line, headings, asksPlace } = exploreParts({ items, state }, CTX);
    const cells = exploreCells(items, CTX, NOW, headings);
    return exploreView({ viewer: 'account', cells, topics: null, line, asksPlace }, CTX);
  };

  it('is named over each part that is not the whole country, as in the app', () => {
    expect(exploreParts({ items: list, state: 'TX' }, CTX)).toEqual({
      line: 'Offices in your districts',
      asksPlace: false,
      headings: [null, null, 'More offices in Texas', null],
    });
    expect(exploreParts({ items: list.slice(2), state: 'TX' }, CTX)).toEqual({
      line: 'Offices in Texas',
      asksPlace: false,
      headings: [null, null],
    });
    expect(exploreParts({ items: list.slice(3), state: null }, CTX).line).toBeNull();
    // A state nobody can name is said as the filter says it.
    expect(exploreParts({ items: list.slice(2), state: 'ZZ' }, CTX).line).toBe('My state');
  });

  it('has its line, its headings in their places and its offices in their order', () => {
    const html = asTiles(viewOf(list, 'TX'));
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toContain('<h1 class="os-explore__line">Offices in your districts</h1>');
    const [, grid = ''] = /<ul class="os-explore__grid">([\s\S]*?)<\/ul>/.exec(html) ?? [];
    expect(
      [...grid.matchAll(/<h2>([^<]+)|href="\/office\/([^"]+)"/g)].map((m) => m[1] ?? m[2]),
    ).toEqual(['a', 'b', 'More offices in Texas', 'c', 'd']);
    expect(viewOf(list.slice(3))).toContain('<h1 class="os-explore__title">');
  });

  it('asks a person who gave no place for it, and nobody else', () => {
    const notice = 'Add where you live to see your own offices.';
    const html = viewOf(list.slice(3));
    expect(html).toContain(notice);
    expect(linksOf(html)).toContain('/settings/location');
    expect(viewOf(list, 'TX')).not.toContain(notice);
    // Offices of the whole country alone, for a person whose place is known.
    expect(viewOf(list.slice(3), 'TX')).not.toContain(notice);
    for (const viewer of ['visitor', 'account'] as const) {
      expect(exploreView({ viewer, cells: '', topics: null }, CTX)).not.toContain(notice);
    }
  });

  it('is hidden in a browser that logged out before the server heard of it', () => {
    const html = viewOf(list, 'TX');
    // The script comes before anything of the list.
    expect(html.indexOf(SIGNED_OUT)).toBeGreaterThan(0);
    expect(html.indexOf(SIGNED_OUT)).toBeLessThan(html.indexOf('Offices in your districts'));
    expect(EXPLORE_HERO_CSS).toContain(
      '#os-hero[data-os-signed-out] :is(.os-explore__line,.os-explore__notice,.os-explore__grid){visibility:hidden}',
    );
    for (const viewer of ['visitor', 'account'] as const) {
      expect(exploreView({ viewer, cells: '', topics: null }, CTX)).not.toContain(SIGNED_OUT);
    }
  });
});

describe('exploreView', () => {
  const cells = exploreCells([office('first-office')], CTX, NOW);

  it('gives a visitor the ways in, the heading and the list', () => {
    const html = exploreView({ viewer: 'visitor', cells, topics: null }, CTX);
    expect(html.startsWith('<div id="os-hero" ')).toBe(true);
    expect(html.match(/<h1 /g)).toHaveLength(1);
    // The list is the whole country's: its heading is there for a screen reader alone.
    expect(html).toContain('<h1 class="os-explore__title">Offices across the country</h1>');
    expect(EXPLORE_HERO_CSS).toMatch(
      /\.os-explore__title\{position:absolute;width:1px;height:1px;overflow:hidden\}/,
    );
    expect(html).not.toContain('os-explore__line');
    expect(html).toContain('aria-label="Fixture &amp; App"');
    expect(html).toContain('/office/first-office');
    expect(linksOf(html)).toContain('/sign-in?next=%2Fexplore');
    // The private places are not offered to somebody who has none.
    for (const path of ['/campaigns', '/chats', '/activity', '/profile']) {
      expect(linksOf(html)).not.toContain(path);
    }
  });

  it('has the field for a ZIP code and Near me on one line, each with its whole name', () => {
    const html = exploreView({ viewer: 'visitor', cells: '', topics: null }, CTX);
    const [, ask = ''] = /<div class="os-explore__ask">(.*?)<ul /.exec(html) ?? [];
    expect(wordsOf(ask).trim().replace(/\s+/g, ' ')).toBe('ZIP code Show offices Near me');
    expect(ask).toMatch(/<input [^>]*aria-label="ZIP code"/);
    expect(ask).toMatch(/<button [^>]*aria-label="Show offices"/);
    expect(ask).toMatch(/<button [^>]*aria-label="Show offices near me"/);
    // One sign of a place, the button's.
    expect(ask.match(/<svg /g)).toHaveLength(2);
    expect(ask).not.toContain(SERVER_ICONS.pin);
  });

  it('offers a visitor the one place that works without an account', () => {
    const html = exploreView({ viewer: 'visitor', cells: '', topics: null }, CTX);
    expect(linksOf(html)).toEqual([
      ...Array<string>(2).fill('/sign-in?next=%2Fexplore'),
      '/explore',
      ...Array<string>(3).fill('/sign-in?next=%2Fexplore'),
    ]);
  });

  it('draws the mark as the app does: beside the name, without a ground, under its own name', () => {
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells, topics: null }, CTX);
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
    const html = exploreView(
      { viewer: 'account', cells: exploreCells(null, CTX, NOW), topics: null },
      CTX,
    );
    const five = ['/explore', '/campaigns', '/chats', '/activity', '/profile'];
    // The rail of a wide window, then the bar of a phone.
    expect(linksOf(html)).toEqual([...five, ...five]);
    expect(html).not.toContain('sign-in');
    expect(html.match(/<h1 /g)).toBeNull();
    expect(wordsOf(html)).not.toMatch(/\d/);
  });

  it("gives each control the test id of the app's own and a name, and notes a press from the start", () => {
    const { search, sort, filters, topics, grid, map } = EXPLORE_CONTROLS;
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells, topics: null }, CTX);
      const controls = [...html.matchAll(/<(?:button|input) [^>]*data-os-control="([^"]+)"/g)];
      // An account's frame has no line over the list yet: its place is the app's to say.
      expect(controls.map((match) => match[1]).sort()).toEqual(
        (viewer === 'visitor'
          ? Object.values(EXPLORE_CONTROLS)
          : [search, sort, filters, topics, grid, map]
        ).sort(),
      );
      expect(html.match(/<(?:button|input) /g)).toHaveLength(controls.length);
      for (const [, words = ''] of html.matchAll(/<button [^>]*>(.*?)<\/button>/g)) {
        expect(wordsOf(words).trim()).not.toBe('');
      }
      expect(html.match(/<input [^>]*aria-label="[^"]+"/g)).toHaveLength(
        viewer === 'visitor' ? 2 : 1,
      );
      // The script stands before the first control, and there is no other and no style of its own.
      expect(html.match(/<script/g)).toHaveLength(1);
      expect(html.startsWith(`<div id="os-hero" class="os-explore">${EARLY_PRESS}`)).toBe(true);
      expect(html).not.toMatch(/<form|<img|\sstyle=|tabindex|\son\w+=|\sname=/);
    }
  });

  it('has the topics in rows of their own under the controls', () => {
    for (const viewer of ['visitor', 'account'] as const) {
      const html = exploreView({ viewer, cells, topics: null }, CTX);
      const [, issues = ''] =
        /<div class="os-explore__issues">(.*?)<div class="os-explore__panes">/.exec(html) ?? [];
      // The switch between the grid and the map stands at the end of their heading.
      const order = [
        CTX.t('explore:topics.label'),
        'os-explore__topics',
        'All topics',
        'os-explore__views',
      ];
      const places = order.map((part) => issues.indexOf(part));
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(places).not.toContain(-1);
      expect(html.indexOf('os-explore__controls')).toBeLessThan(html.indexOf(issues));
    }
  });

  it('has empty places for topics it does not know yet, and none beside those it draws', () => {
    const topics = exploreTopics(ISSUES, CTX);
    const drawn = exploreView({ viewer: 'visitor', cells, topics }, CTX);
    expect(drawn).toContain(topics);
    expect(drawn).toContain('role="group" aria-label="Issues"');
    expect(drawn).not.toContain('<i></i>');
    expect(exploreView({ viewer: 'account', cells, topics: null }, CTX)).toContain('<i></i>');
  });

  it('names the two views on their buttons too, whose words a narrow window has no room for', () => {
    const html = exploreView({ viewer: 'visitor', cells: '', topics: null }, CTX);
    for (const word of ['Grid', 'Map']) {
      expect(html).toMatch(
        new RegExp(`<button [^>]*aria-label="${word}"[^>]*>.*?<span>${word}</span>`),
      );
    }
    expect(EXPLORE_HERO_CSS).toContain(
      `@media not all and (min-width:${String(wordsFrom.exploreModes)}px){.os-explore__view span{display:none}`,
    );
  });

  it('every class it writes stands in the stylesheet', () => {
    const html =
      exploreView({ viewer: 'visitor', cells, topics: exploreTopics(ISSUES, CTX) }, CTX) +
      exploreView({ viewer: 'account', cells, topics: null }, CTX);
    const classes = new Set(
      [...html.matchAll(/ class="([^"]+)"/g)].flatMap((match) => (match[1] ?? '').split(' ')),
    );
    for (const name of [...classes].filter((one) => one !== 'os-explore')) {
      expect(EXPLORE_HERO_CSS, name).toContain(`.${name}`);
    }
  });
});

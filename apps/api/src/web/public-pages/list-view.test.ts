import {
  CAMPAIGNS_CONTROLS,
  CHATS_CONTROLS,
  LIST_HERO_CSS,
  LIST_PANES_FROM,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { listHead, listViewAt } from './list-view.ts';

const APP = 'Fixture & App';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const viewAt = (path: string): string => {
  const view = listViewAt(path, CTX);
  if (view === null) throw new Error(`no view at ${path}`);
  return view;
};
/** A document's own words, without the drawings and the script in it. */
const wordsOf = (html: string): string =>
  html
    .replace(/<(svg|script)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const controlsOf = (html: string): string[] =>
  [...html.matchAll(/data-os-control="([^"]+)"/g)].map((match) => match[1] ?? '');

const PATHS = ['/campaigns', '/chats'] as const;

describe('the first view of a list', () => {
  it('stands at the two addresses alone', () => {
    const others = [
      '/campaigns/',
      '/chats/requests',
      '/chats/dm/0190a1b2',
      '/chats/group/0190a1b2',
      '/chats/discussion/0190a1b2',
      '/activity',
      '/profile',
      '/explore',
      '/',
    ];
    for (const path of others) {
      expect(listViewAt(path, CTX), path).toBeNull();
    }
  });

  it.each(PATHS)('%s has one heading, and marks its place in the tabs and in the rail', (path) => {
    const html = viewAt(path);
    expect(html.startsWith('<div id="os-hero" ')).toBe(true);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    const here = [...html.matchAll(/href="([^"]+)"[^>]* aria-current="page"/g)];
    expect(here.map((match) => match[1])).toEqual([path, path]);
    expect(html).toContain(EARLY_PRESS);
    expect(html).not.toMatch(/\son\w+=|\sstyle=|javascript:/);
  });

  // It is the same for everybody, so it can say nothing of anybody.
  it.each(PATHS)('%s holds no number and no word but those of the page', (path) => {
    const words = wordsOf(viewAt(path));
    expect(words).not.toMatch(/\d/);
    const places = 'Explore Campaigns Chats Activity Profile';
    expect(words).toBe(
      path === '/campaigns'
        ? `${places} Campaigns Explore map Search your campaigns All Offices Officeholders Recently followed ${places}`
        : `${places} Chats New chat All DMs Groups Discussions Choose a conversation New chat Campaigns ${places}`,
    );
  });

  it('has a control of the app behind every button and field, and links that lead by themselves', () => {
    expect(controlsOf(viewAt('/campaigns')).sort()).toEqual(
      Object.values(CAMPAIGNS_CONTROLS).sort(),
    );
    expect(controlsOf(viewAt('/chats')).sort()).toEqual(Object.values(CHATS_CONTROLS).sort());
    for (const path of PATHS) {
      const html = viewAt(path);
      for (const [tag] of html.matchAll(/<(?:button|input)\b[^>]*>/g)) {
        expect(tag, path).toContain('data-os-control="');
      }
    }
    expect(viewAt('/campaigns')).toContain('href="/explore?view=map" aria-label="Explore map"');
  });

  it('has the first choice in force, and only the last press of a kind counts', () => {
    for (const [path, block] of [
      ['/campaigns', 'kind'],
      ['/chats', 'filter'],
    ] as const) {
      const choices = [
        ...viewAt(path).matchAll(
          new RegExp(
            `data-os-control="([^"]+)" data-os-group="${block}" aria-pressed="(\\w+)"`,
            'g',
          ),
        ),
      ];
      expect(choices.length).toBeGreaterThan(2);
      expect(choices.map((match) => match[2])).toEqual(
        choices.map((_, index) => String(index === 0)),
      );
      expect(choices[0]?.[1]).toMatch(/filter-all$/);
    }
  });

  it('keeps the rows on their way out of a screen reader’s way', () => {
    expect(viewAt('/campaigns').match(/class="os-list__card"/g)).toHaveLength(4);
    expect(viewAt('/chats').match(/class="os-list__row"/g)).toHaveLength(6);
    for (const path of PATHS) {
      const [, rows = ''] = viewAt(path).split('<div aria-hidden="true">');
      expect(rows).toMatch(/^<div class="os-list__(card|rows)">/);
    }
  });

  it('is light, and its look is in its head', () => {
    expect(listHead(APP)).toBe(`<title>Fixture &amp; App</title><style>${LIST_HERO_CSS}</style>`);
    for (const path of PATHS) {
      expect(viewAt(path).length).toBeLessThan(16_000);
    }
    const named = new Set(
      PATHS.flatMap((path) => [...viewAt(path).matchAll(/class="([^"]+)"/g)])
        .flatMap((match) => (match[1] ?? '').split(' '))
        .filter((name) => name !== ''),
    );
    for (const name of named) {
      expect(LIST_HERO_CSS, name).toContain(`.${name}`);
    }
    // Two panes, from the window that leaves the second one room.
    expect(LIST_HERO_CSS).toContain(`@media (min-width:${String(LIST_PANES_FROM)}px){.os-list`);
  });
});

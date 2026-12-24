import { cleanup } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
import * as factTileFixtures from './fact-tile.fixtures';
import { FeaturedCard } from './featured-card';
import * as featuredCardFixtures from './featured-card.fixtures';
import { GroupCard } from './group-card';
import * as groupCardFixtures from './group-card.fixtures';
import { Hero } from './hero';
import * as heroFixtures from './hero.fixtures';
import { ProgressCard } from './progress-card';
import * as progressCardFixtures from './progress-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no asset is loaded here');
  },
}));

// A gradient surface stands in the page as a marked box, so the tree of a fixture can be walked.
vi.mock('./gradient-surface', () => ({
  GradientSurface: (props: { gradient: string; children: ReactNode }): ReactElement =>
    createElement('div', { 'data-gradient-surface': props.gradient }, props.children),
}));

const COMPACT = [390, 844] as const;

/** Renders a tree in place of whatever was drawn before. */
function draw(tree: ReactElement, theme: 'light' | 'dark'): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  return renderWithProviders(tree, { theme }).container;
}

/** The boxes above an element, up to the page. */
function above(element: Element, root: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (let at = element.parentElement; at !== null && at !== root; at = at.parentElement) {
    found.push(at);
  }
  return found;
}

describe('gradient surfaces in the fixtures', () => {
  it('a hero and a featured card never stand inside a card, or inside each other', () => {
    for (const theme of ['light', 'dark'] as const) {
      const cardShadows = [drawnShadow(theme, 'card'), drawnShadow(theme, 'raised')];
      const trees: [string, ReactElement][] = [
        ...Object.entries(heroFixtures.STATES).map(([state, props]): [string, ReactElement] => [
          `hero ${state}`,
          <Hero key={state} {...props} />,
        ]),
        ...Object.entries(featuredCardFixtures.STATES).map(
          ([state, props]): [string, ReactElement] => [
            `featured ${state}`,
            <FeaturedCard key={state} {...props} />,
          ],
        ),
      ];
      for (const [name, tree] of trees) {
        const page = draw(tree, theme);
        const surfaces = [...page.querySelectorAll('[data-gradient-surface]')];
        // Each draws exactly one gradient surface.
        expect(surfaces, name).toHaveLength(1);
        for (const surface of surfaces) {
          for (const box of above(surface, page)) {
            expect(cardShadows, name).not.toContain(box.style.boxShadow);
            expect(box.getAttribute('data-gradient-surface'), name).toBeNull();
          }
          // And nothing inside one is a card or another surface: tiles ride over a hero's edge
          // from outside it.
          expect(surface.querySelectorAll('[data-gradient-surface]'), name).toHaveLength(0);
          for (const part of surface.querySelectorAll<HTMLElement>('*')) {
            expect(part.style.boxShadow, name).not.toBe(drawnShadow(theme, 'card'));
          }
        }
      }
    }
  });

  it('no card of the design system holds a gradient surface', () => {
    const trees: [string, ReactElement][] = [
      ...Object.entries(groupCardFixtures.STATES).map(([state, props]): [string, ReactElement] => [
        `group ${state}`,
        <GroupCard key={state} {...props} />,
      ]),
      ...Object.entries(progressCardFixtures.STATES).map(
        ([state, props]): [string, ReactElement] => [
          `progress ${state}`,
          <ProgressCard key={state} {...props} />,
        ],
      ),
      ...Object.entries(factTileFixtures.STATES).map(([state, props]): [string, ReactElement] => [
        `tile ${state}`,
        <FactTiles key={state}>
          <FactTile {...props} />
        </FactTiles>,
      ]),
    ];
    for (const [name, tree] of trees) {
      expect(draw(tree, 'light').querySelectorAll('[data-gradient-surface]'), name).toHaveLength(0);
    }
  });
});

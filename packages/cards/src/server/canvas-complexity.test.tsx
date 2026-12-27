// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_CTX, RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import type { CanvasPage } from '../feed.ts';
import { altText } from '../model/run-against.ts';
import { COLORS, modelOf, t } from '../regions/testing/support.ts';
import { scanTags } from './testing/golden.ts';
import { CardCanvas } from '../templates/card-canvas.tsx';

// What a feed canvas costs a phone: how many elements it draws, and how often it is drawn.

const GOLDEN_DIR = join(import.meta.dirname, '../__golden__');

/**
 * The most elements a feed canvas of each template draws, over all its fixtures. A template that
 * needs more is slower to draw on every phone: raise a ceiling only for a line, a tile or a
 * ground the card gained, never for a wrapper.
 */
const CANVAS_ELEMENT_CEILING = {
  'run-against': 45,
  poster: 46, // five of them are the gradient of its ground, and one the plate under its picture
  deadline: 30,
  headline: 36,
} as const;

type FeedTemplate = keyof typeof CANVAS_ELEMENT_CEILING;

const TEMPLATES = Object.keys(CANVAS_ELEMENT_CEILING) as FeedTemplate[];

/** The markup of every fixture of a template. The golden tests hold each file equal to its render. */
function markupsOf(template: FeedTemplate): { name: string; markup: string }[] {
  return readdirSync(GOLDEN_DIR)
    .filter((name) => name.startsWith(`${template}.`) && name.endsWith('.svg'))
    .map((name) => ({ name, markup: readFileSync(join(GOLDEN_DIR, name), 'utf8') }));
}

describe('canvas complexity', () => {
  it.each(TEMPLATES)('feed canvases stay flat: %s', (template) => {
    const markups = markupsOf(template);
    expect(markups.length).toBeGreaterThan(0);
    const over = markups
      .map(({ name, markup }) => ({ name, elements: scanTags(markup).length }))
      .filter(({ elements }) => elements > CANVAS_ELEMENT_CEILING[template]);
    expect(over).toEqual([]);
  });

  // A generated drawing keeps one bare group round its shapes; it stands first in the placed group
  // that holds it, or right after the gradient it is filled with.
  it.each(TEMPLATES)('no empty group: %s', (template) => {
    for (const { name, markup } of markupsOf(template)) {
      const bare = markup.match(/<g>/g)?.length ?? 0;
      const drawings = markup.match(/<g transform="[^"]*">(?:<defs>.*?<\/defs>)?<g>/g)?.length ?? 0;
      expect(bare, name).toBe(drawings);
    }
  });
});

describe('a canvas is a still', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  afterEach(() => {
    act(() => {
      root.render(null);
    });
  });

  it('is not drawn again while its page, colors and width are the same', () => {
    const data = RUN_AGAINST_FIXTURES.known;
    let drawn = 0;
    const page: CanvasPage = {
      key: data.office.id,
      officeId: data.office.id,
      // Read once by each drawing, to find the template's canvas.
      get template(): 'run_against' {
        drawn += 1;
        return 'run_against';
      },
      model: modelOf(data),
      alt: altText(data, t, FIXTURE_CTX),
    };
    const show = (width: number): void => {
      act(() => {
        root.render(<CardCanvas page={page} colors={COLORS} width={width} />);
      });
    };
    show(360);
    expect(drawn).toBe(1);
    show(360);
    expect(drawn).toBe(1);
    show(430);
    expect(drawn).toBe(2);
    expect(host.querySelector('svg')?.getAttribute('width')).toBe('430');
  });
});

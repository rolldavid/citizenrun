import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size, space } from '@/ui/tokens';

import { MediaStrip } from './media-strip';
import type { MediaStripProps } from './media-strip';
import { GROUND, PREVIEW, STATES } from './media-strip.fixtures';

// The image library draws nothing in jsdom. The stand-in keeps the props each picture is drawn with.
const images = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-photo': props['recyclingKey'] });
  },
}));

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['one', 'many', 'full', 'longLabels'] as const;

const ALL: Readonly<Record<StateName, MediaStripProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one strip, in place of whatever was drawn before. */
function draw(props: MediaStripProps, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  images.props = [];
  renderWithProviders(<MediaStrip {...props} />, options);
}

/** The thumbnails of a strip, in the order they are drawn. */
function thumbnails(props: MediaStripProps): HTMLElement[] {
  return props.items.map((item) => screen.getByTestId(`${props.testID}-${item.id}`));
}

/** The square a press target holds. */
function cellOf(target: HTMLElement): HTMLElement {
  const cell = target.querySelector<HTMLElement>('[style*="width"]');
  if (cell === null) {
    throw new Error('the target holds no cell');
  }
  return cell;
}

/** The pictures arrive once the image library has loaded. */
async function pictures(count: number): Promise<void> {
  await waitFor(() => {
    expect(document.querySelectorAll('[data-photo]')).toHaveLength(count);
  });
}

afterEach(() => {
  images.props = [];
});

describe('MediaStrip', () => {
  it('renders every state', async () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          draw(props, { theme, textScale: scale });
          await pictures(props.items.length);
          const name = `${state} ${theme} ${String(scale)}`;
          const cells = thumbnails(props).map(cellOf);
          expect(cells, name).toHaveLength(props.items.length);
          for (const cell of cells) {
            // A square as high as the smallest target, with square corners, on the well.
            expect(cell.style.width, name).toBe(`${String(size.target)}px`);
            expect(cell.style.height, name).toBe(`${String(size.target)}px`);
            expect(cell.style.borderRadius, name).toBe(`${String(radius.small)}px`);
            expect(cell.style.backgroundColor, name).toBe(written(color[theme].well));
          }
          // The photos are drawn in the order chosen, each filling its square.
          expect(
            images.props.map((image) => image['recyclingKey']).slice(-cells.length),
            name,
          ).toEqual(props.items.map((item) => item.id));
          expect(images.props.at(-1)?.['contentFit'], name).toBe('cover');
          // They stand in one row, a step apart.
          const list = screen.getByRole('list');
          expect(list.style.flexDirection, name).toBe('row');
          expect(list.style.gap, name).toBe(`${String(space.x2)}px`);
          // The remove button is under the strip, at its left, a step away.
          const remove = screen.getByTestId(`${props.testID}-remove`);
          expect(remove.getAttribute('aria-label'), name).toBe(props.removeLabel);
          const holder = remove.closest<HTMLElement>('[style*="margin-top"]');
          expect(holder?.style.marginTop, name).toBe(`${String(space.x2)}px`);
          expect(holder?.style.alignItems, name).toBe('flex-start');
          expect(
            list.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.one.items.map((item) => item.label)).toEqual(['Photo 1 of 1']);
    expect(STATES.one.onAdd).toBeTypeOf('function');
    expect(STATES.many.items).toHaveLength(4);
    expect(STATES.many.selectedId).toBe(STATES.many.items[1]?.id);
    expect(STATES.many.removeLabel).toBe('Remove photo 2');
    expect(STATES.full.items).toHaveLength(10);
    expect(STATES.full.onAdd).toBeNull();
    expect(STATES.longLabels.removeLabel.length).toBeGreaterThan(60);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      const names = screen
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'));
      // Every thumbnail, then the add cell where there is one, then the remove button.
      expect(names, state).toEqual([
        ...props.items.map((item) => item.label),
        ...(props.onAdd === null ? [] : [props.addLabel]),
        props.removeLabel,
      ]);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.media-strip-${kebab(state)}`);
      for (const button of screen.getAllByRole('button')) {
        expect(button.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    draw(STATES.many);
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('data-testid')),
    ).toEqual([
      'gallery.media-strip-many-photo-1',
      'gallery.media-strip-many-photo-2',
      'gallery.media-strip-many-photo-3',
      'gallery.media-strip-many-photo-4',
      'gallery.media-strip-many-add',
      'gallery.media-strip-many-remove',
    ]);
  });

  it('respects reduced motion', () => {
    // The choice moves in one frame: the outline is drawn or it is not, and nothing fades.
    for (const reducedMotion of [true, false]) {
      draw(STATES.many, { reducedMotion });
      for (const target of thumbnails(STATES.many)) {
        for (const part of target.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transition).toBe('');
          expect(part.style.animationName).toBe('');
          expect(part.style.opacity).toBe('');
        }
      }
    }
  });

  it('thumbnails are buttons', () => {
    const onSelect = vi.fn();
    const props = { ...STATES.many, onSelect };
    draw(props);
    const targets = thumbnails(props);
    expect(targets.map((target) => target.getAttribute('role'))).toEqual(Array(4).fill('button'));
    expect(targets.map((target) => target.getAttribute('aria-label'))).toEqual([
      'Photo 1 of 4',
      'Photo 2 of 4',
      'Photo 3 of 4',
      'Photo 4 of 4',
    ]);
    // The second is the selected one, said as a pressed button and drawn with the brand outline inside.
    expect(targets.map((target) => target.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
      'false',
    ]);
    const outlines = targets.map((target) =>
      [...target.querySelectorAll<HTMLElement>('*')].filter(
        (part) => part.style.borderWidth === `${String(rule.focus)}px`,
      ),
    );
    expect(outlines.map((found) => found.length)).toEqual([0, 1, 0, 0]);
    const outline = outlines[1]?.[0];
    expect(outline?.style.borderColor).toBe(written(color.light.brand));
    expect(outline?.style.position).toBe('absolute');
    expect(window.getComputedStyle(outline ?? document.body).pointerEvents).toBe('none');
    expect(outline?.parentElement).toBe(cellOf(targets[1] ?? document.body));

    const third = targets[2];
    if (third === undefined) throw new Error('no third thumbnail');
    fireEvent.click(third);
    expect(onSelect.mock.calls).toEqual([[STATES.many.items[2]?.id]]);
  });

  it('remove the selected', () => {
    const onRemove = vi.fn();
    const onSelect = vi.fn();
    draw({ ...STATES.many, onRemove, onSelect });
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(onRemove.mock.calls).toEqual([[STATES.many.items[1]?.id]]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove photo 2' }).getAttribute('data-testid')).toBe(
      'gallery.media-strip-many-remove',
    );
  });

  it('add', () => {
    const onAdd = vi.fn();
    draw({ ...STATES.one, onAdd });
    const add = screen.getByRole('button', { name: STATES.one.addLabel });
    expect(add.getAttribute('data-testid')).toBe('gallery.media-strip-one-add');
    // A well square with the plus icon, after the last photo.
    const cell = cellOf(add);
    expect(cell.style.width).toBe(`${String(size.target)}px`);
    expect(cell.style.height).toBe(`${String(size.target)}px`);
    expect(cell.style.backgroundColor).toBe(written(color.light.well));
    expect(cell.querySelector('svg')).not.toBeNull();
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);

    // Ten photos: nothing more may be added, so there is no add cell.
    draw(STATES.full);
    expect(screen.queryByTestId('gallery.media-strip-full-add')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(11);
  });

  it('nothing over a photo', async () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      await pictures(props.items.length);
      for (const target of thumbnails(props)) {
        // No words, no badge and no control inside a thumbnail: the photo and, on one, its outline.
        expect(target.textContent, state).toBe('');
        expect(target.querySelector('svg, button, a, [role="button"]'), state).toBeNull();
        expect(target.querySelectorAll('[data-photo]'), state).toHaveLength(1);
        // The photo is for the eye: the button around it carries the name.
        expect(
          target.querySelector('[data-photo]')?.closest('[aria-hidden="true"]'),
          state,
        ).not.toBeNull();
      }
    }
  });

  it('a list of items', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      const lists = screen.getAllByRole('list');
      expect(lists, state).toHaveLength(1);
      const list = lists[0];
      if (list === undefined) throw new Error('no list');
      const items = within(list).getAllByRole('listitem');
      // One item for each thumbnail and one for the add cell, each a child of the list.
      expect(items, state).toHaveLength(props.items.length + (props.onAdd === null ? 0 : 1));
      for (const item of items) {
        expect(item.parentElement, state).toBe(list);
        expect(within(item).getAllByRole('button'), state).toHaveLength(1);
      }
      // The remove button is no part of the list.
      expect(list.contains(screen.getByTestId(`${props.testID}-remove`)), state).toBe(false);
    }
  });
});

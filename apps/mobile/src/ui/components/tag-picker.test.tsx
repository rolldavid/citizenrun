import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { TagPicker } from './tag-picker';
import type { TagPickerProps } from './tag-picker';
import { GROUND, PREVIEW, STATES } from './tag-picker.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon and a tile's drawing load no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing drawn here loads an asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'idle',
  'loading',
  'results',
  'chosenTwo',
  'full',
  'empty',
  'longTitles',
] as const;

const ALL: Readonly<Record<StateName, TagPickerProps>> = STATES;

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

/** Renders one picker, in place of whatever was drawn before. */
function draw(props: TagPickerProps, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(<TagPicker {...props} />, options);
}

function search(props: TagPickerProps): HTMLElement {
  return screen.getByTestId(`${props.testID}-search`);
}

/** The words a result row is said with. */
function nameOf(result: TagPickerProps['results'][number]): string {
  return result.subtitle === null ? result.title : `${result.title}. ${result.subtitle}`;
}

describe('TagPicker', () => {
  it("keeps a person's line on one line, and wraps it with larger text", () => {
    const props = ALL.longTitles;
    for (const scale of [1, 1.3]) {
      draw(props, { textScale: scale });
      for (const result of props.results) {
        const line = window.getComputedStyle(screen.getByText(result.subtitle ?? ''));
        expect(line.textOverflow === 'ellipsis', `${result.kind} ${String(scale)}`).toBe(
          result.kind === 'person' && scale === 1,
        );
      }
    }
  });

  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The chosen tags, then the search field, then what was found.
          const field = search(props);
          for (const tag of props.chosen) {
            const chip = screen.getByTestId(`${props.testID}-chosen-${tag.id}`);
            expect(within(chip).getByText(tag.label), name).toBeTruthy();
            expect(
              chip.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
          }
          const boxes = screen.queryAllByRole('checkbox');
          expect(boxes, name).toHaveLength(props.status === 'ready' ? props.results.length : 0);
          for (const [at, box] of boxes.entries()) {
            const result = props.results[at];
            if (result === undefined) throw new Error('a row without a result');
            expect(
              field.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
            // The title in label, the line under it in caption and secondary.
            const row = box.parentElement?.parentElement ?? document.body;
            const title = within(row).getByText(result.title);
            expect(title.style.fontFamily, name).toBe(typography.label.style.fontFamily);
            if (result.subtitle !== null) {
              const subtitle = within(row).getByText(result.subtitle);
              expect(subtitle.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
              expect(subtitle.style.color, name).toBe(written(color[theme].textSecondary));
            }
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.idle).toMatchObject({
      status: 'idle',
      searchLabel: 'Search offices and people',
      max: 5,
      chosen: [],
    });
    expect(STATES.results.results.map((result) => [result.kind, result.title])).toEqual([
      ['office', 'City Council, Ward 3'],
      ['person', 'Carol Wynn'],
      ['user', 'Renee Castillo'],
    ]);
    expect(STATES.results.results[2]?.subtitle).toBe('@renee.castillo');
    // The two chosen are the office and the person, by their result ids.
    expect(STATES.chosenTwo.chosen.map((tag) => tag.id)).toEqual([
      STATES.results.results[0]?.id,
      STATES.results.results[1]?.id,
    ]);
    expect(STATES.full.chosen).toHaveLength(STATES.full.max);
    expect(STATES.empty.emptyText).toBe('No matches.');
    expect(STATES.longTitles.results[0].title).toHaveLength(90);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(search(props).getAttribute('aria-label'), state).toBe(props.searchLabel);
      for (const [at, box] of screen.queryAllByRole('checkbox').entries()) {
        const result = props.results[at];
        if (result === undefined) throw new Error('a row without a result');
        expect(box.getAttribute('aria-label'), state).toBe(nameOf(result));
      }
      for (const tag of props.chosen) {
        expect(screen.getByRole('button', { name: `Remove ${tag.label}` }), state).toBeTruthy();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.tag-picker-${kebab(state)}`);
      expect(search(props).getAttribute('data-testid'), state).toMatch(TEST_ID);
      for (const control of document.querySelectorAll('[role="checkbox"], [role="button"]')) {
        expect(control.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // A chip appears and a row is ticked in one frame: nothing in the list slides or fades.
    for (const reducedMotion of [true, false]) {
      draw(STATES.chosenTwo, { reducedMotion });
      for (const box of screen.getAllByRole('checkbox')) {
        const row = box.parentElement?.parentElement ?? document.body;
        for (const part of row.querySelectorAll<HTMLElement>('*')) {
          if (box.contains(part)) continue;
          expect(part.style.transition).toBe('');
          expect(part.style.animationName).toBe('');
        }
      }
    }
  });

  it('results are checkbox rows', () => {
    const onToggle = vi.fn();
    const onLimit = vi.fn();
    const props = { ...STATES.results, onToggle, onLimit };
    draw(props);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((box) => box.getAttribute('data-testid'))).toEqual([
      'gallery.tag-picker-results-office',
      'gallery.tag-picker-results-person',
      'gallery.tag-picker-results-user',
    ]);
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual([
      'City Council, Ward 3. City of Alder',
      'Carol Wynn. Candidate for City Council, Ward 3',
      'Renee Castillo. @renee.castillo',
    ]);
    expect(boxes.map((box) => box.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
    ]);
    // The drawn words are for the eye, and a press on them falls through to the row.
    const words = screen.getByText('City Council, Ward 3');
    expect(words.closest('[aria-hidden="true"]')).not.toBeNull();
    // No line stands between two rows: each is told from the next by its own room.
    for (const box of boxes) {
      for (let part: HTMLElement | null = box; part !== null;) {
        expect(part.style.borderTopWidth).toBe('');
        expect(part.style.borderBottomWidth).toBe('');
        part = part.parentElement;
      }
    }

    const office = boxes[0];
    if (office === undefined) throw new Error('no office row');
    fireEvent.click(office);
    expect(onToggle.mock.calls).toEqual([[STATES.results.results[0]?.id]]);
    expect(onLimit).not.toHaveBeenCalled();
  });

  it('chosen tags are chips', () => {
    const onToggle = vi.fn();
    draw({ ...STATES.chosenTwo, onToggle });
    const ward = screen.getByRole('button', { name: 'Remove City Council, Ward 3' });
    const carol = screen.getByRole('button', { name: 'Remove Carol Wynn' });
    expect(screen.getAllByRole('button', { name: /^Remove / })).toEqual([ward, carol]);
    expect(ward.getAttribute('data-testid')).toBe(
      `gallery.tag-picker-chosen-two-chosen-${STATES.chosenTwo.chosen[0].id}-remove`,
    );
    // Their rows are ticked, and the third is not.
    expect(screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
    ]);
    fireEvent.click(carol);
    expect(onToggle.mock.calls).toEqual([[STATES.chosenTwo.chosen[1].id]]);
    // The chips wrap, a step apart, above the field.
    const chip = screen.getByTestId(
      `gallery.tag-picker-chosen-two-chosen-${STATES.chosenTwo.chosen[0].id}`,
    );
    const holder = chip.parentElement;
    expect(holder?.childElementCount).toBe(2);
    expect(holder?.style.flexWrap).toBe('wrap');
    expect(holder?.style.gap).toBe(`${String(space.x2)}px`);
    expect(holder?.style.marginBottom).toBe(`${String(space.x3)}px`);
    // With nothing chosen there is no such row.
    draw(STATES.results);
    expect(screen.queryAllByRole('button', { name: /^Remove / })).toHaveLength(0);
    expect(document.querySelector('[data-testid*="-chosen-"]')).toBeNull();
  });

  it('five is the most', () => {
    const onToggle = vi.fn();
    const onLimit = vi.fn();
    draw({ ...STATES.full, onToggle, onLimit });
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(5);
    const boxes = screen.getAllByRole('checkbox');
    const [office, , user] = boxes;
    if (office === undefined || user === undefined) throw new Error('rows are missing');
    // One more would be the sixth: the caller is told, and nothing is chosen.
    expect(user.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(user);
    expect(onLimit).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
    // A chosen one can still be let go, by its row or by its chip.
    fireEvent.click(office);
    expect(onToggle.mock.calls).toEqual([[STATES.full.chosen[0].id]]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Dana Okafor' }));
    expect(onToggle.mock.calls.at(-1)).toEqual(['person-dana-okafor']);
    expect(onLimit).toHaveBeenCalledTimes(1);

    // One under the most: the next is chosen as any other.
    draw({ ...STATES.full, chosen: STATES.full.chosen.slice(0, 4), onToggle, onLimit });
    const third = screen.getAllByRole('checkbox')[2];
    if (third === undefined) throw new Error('rows are missing');
    fireEvent.click(third);
    expect(onToggle.mock.calls.at(-1)).toEqual([STATES.results.results[2]?.id]);
    expect(onLimit).toHaveBeenCalledTimes(1);
  });

  it('loading and empty', () => {
    draw(STATES.loading);
    // Three row skeletons, and no row.
    const waiting = screen.getAllByRole('progressbar');
    expect(waiting).toHaveLength(3);
    for (const each of waiting) {
      expect(each.getAttribute('aria-label')).toBe('Loading');
    }
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);

    draw(STATES.empty);
    const none = screen.getByText('No matches.');
    expect(none.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(none.style.color).toBe(written(color.light.textSecondary));
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);

    // Before a search there is the field and nothing under it.
    draw(STATES.idle);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
    expect(screen.queryByText('No matches.')).toBeNull();
    // Results that are not ready are not drawn, whatever was found before.
    draw({ ...STATES.results, status: 'loading' });
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('the search field', () => {
    const onQueryChange = vi.fn();
    draw({ ...STATES.idle, onQueryChange });
    const field = search(STATES.idle);
    expect(field.getAttribute('data-testid')).toBe('gallery.tag-picker-idle-search');
    expect(field.getAttribute('aria-label')).toBe('Search offices and people');
    expect(field.getAttribute('placeholder')).toBe('Search offices and people');
    // The label is hidden: the words are drawn once, as the placeholder.
    expect(screen.queryByText('Search offices and people')).toBeNull();
    fireEvent.change(field, { target: { value: 'ward' } });
    expect(onQueryChange.mock.calls).toEqual([['ward']]);
    // What is typed is the caller's: the field shows what it is given.
    draw(STATES.results);
    expect((search(STATES.results) as HTMLInputElement).value).toBe('ward');
  });
});

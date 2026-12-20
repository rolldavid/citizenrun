import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';

import { MoneyRow } from './money-row';
import type { MoneyRowProps } from './money-row';
import { GROUND, PREVIEW, STATES } from './money-row.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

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

const STATE_NAMES = [
  'default',
  'withSideLine',
  'withNotes',
  'smallGroup',
  'underFloor',
  'underReview',
  'focused',
  'long',
  'stateRow',
  'stateIe',
  'matchedByName',
  'bundled',
  'bundledPeople',
  'bundledPeopleSmall',
] as const;

const ALL: Readonly<Record<StateName, MoneyRowProps>> = STATES;

function receiptName(state: StateName): string {
  return state === 'bundledPeopleSmall'
    ? 'Filings, for this row'
    : 'Filings · reports through Wednesday, September 30, 2026, for this row';
}

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const CHEVRON = 'M9.500 5l7 7-7 7';
// The three text styles a row may use, as family and size: body, caption and meta.
const BODY = ['PlusJakartaSans-Regular', 16] as const;
const CAPTION = ['PlusJakartaSans-Regular', 13] as const;
const META = ['PlusJakartaSans-SemiBold', 12] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row in place of whatever was drawn before, and gives back its root. */
function draw(
  props: MoneyRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <MoneyRow {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** A text's style as family and size. */
function styleOf(node: HTMLElement): readonly [string, number] {
  return [node.style.fontFamily, parseFloat(node.style.fontSize)];
}

/** The lines a row draws under its sentence, in order: the comparison, then the notes. */
function under(props: MoneyRowProps): string[] {
  return [...(props.sideLine === null ? [] : [props.sideLine]), ...props.notes];
}

/** The view that moves on press: the one with a transform. */
function mover(target: HTMLElement): HTMLElement | null {
  return target.querySelector<HTMLElement>('[style*="transform"]');
}

describe('MoneyRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const row = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(row.style.paddingTop, name).toBe(`${String(space.x3)}px`);
          expect(row.style.paddingBottom, name).toBe(`${String(space.x3)}px`);
          if (fixture.underReview) {
            continue;
          }
          // The sentence in body, in the text color.
          const line = screen.getByText(fixture.line);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(16 * scale);
          expect(line.style.color, name).toBe(written(color[theme].text));
          // The comparison and the notes under it, each a secondary caption, in the order given.
          const lines = words(row);
          expect(
            lines.slice(1, 1 + under(fixture).length).map((node) => node.textContent),
            name,
          ).toEqual(under(fixture));
          for (const node of lines.slice(1, 1 + under(fixture).length)) {
            expect(parseFloat(node.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(node.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // The receipt row closes it: a secondary meta line and a small chevron.
          const label = lines.at(-1) as HTMLElement;
          expect(label.textContent, name).toBe(fixture.receipt?.label);
          expect(parseFloat(label.style.fontSize), name).toBeCloseTo(12 * scale);
          expect(label.style.color, name).toBe(written(color[theme].textSecondary));
          const paths = [...row.querySelectorAll('path')];
          expect(paths, name).toHaveLength(1);
          expect(paths[0]?.getAttribute('d'), name).toBe(CHEVRON);
          expect(paths[0]?.getAttribute('stroke'), name).toBe(color[theme].textSecondary);
          expect(row.querySelector('svg')?.getAttribute('width'), name).toBe(
            String(size.icon.small),
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.money-row-${kebab(state)}`);
    }
    // The long state's line starts with a committee name of 120 characters.
    const committee = STATES.long.line.slice(0, STATES.long.line.indexOf(' gave '));
    expect(committee).toHaveLength(120);
    // A small group shows no amount and no count.
    expect(STATES.smallGroup.line).not.toMatch(/\$/);
    expect(STATES.smallGroup.sideLine).toBeNull();
    expect(STATES.underReview.receipt).toBeNull();
    expect(STATES.focused.focused).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      if (fixture.underReview) {
        expect(screen.queryByRole('group'), state).toBeNull();
        expect(screen.getByRole('status').textContent, state).toBe(fixture.line);
        continue;
      }
      // The row is a group named by its sentence, its comparison and its notes, one after another.
      const said = [fixture.line, ...under(fixture)].join(' ');
      expect(screen.getByRole('group', { name: said }), state).toBe(row);
      // Its one target is the receipt row, a button named in words.
      const receipt = screen.getByRole('button', {
        name: receiptName(state),
      });
      expect(row.contains(receipt), state).toBe(true);
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(1);
      // The chevron is hidden: the name says what the row opens.
      expect(receipt.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      if (fixture.receipt !== null) {
        expect(
          screen
            .getByRole('button', {
              name: receiptName(state),
            })
            .getAttribute('data-testid'),
          state,
        ).toBe(`${fixture.testID}-receipt`);
      }
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // The same press moves the receipt row where motion is allowed, and nothing else of the row.
    const row = draw(STATES.withSideLine, {}, { pressed: true });
    const receipt = screen.getByTestId(`${STATES.withSideLine.testID}-receipt`);
    expect(mover(receipt)?.style.transform).toBe(MOVED);
    expect(row.style.transform).toBe('');
    expect(screen.getByText(STATES.withSideLine.line).style.transform).toBe('');
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      if (fixture.receipt === null) {
        continue;
      }
      // The whole receipt row is the target, at least a target high, and reaches past the column
      // by the room its fill keeps at each side, so its words stay on the column's edge.
      const receipt = screen.getByTestId(`${fixture.testID}-receipt`);
      const frame = receipt.querySelector<HTMLElement>('[style*="min-height"]');
      expect(frame?.style.minHeight, state).toBe(`${String(size.target)}px`);
      expect(frame?.style.paddingLeft, state).toBe(`${String(space.x2)}px`);
      expect(receipt.parentElement?.style.marginLeft, state).toBe(`-${String(space.x2)}px`);
      expect(receipt.parentElement?.style.marginRight, state).toBe(`-${String(space.x2)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { textScale: 1.3 });
      for (const node of words(row)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      // The receipt row grows with its words: a least height, and no height of its own.
      for (const frame of row.querySelectorAll<HTMLElement>('[style*="min-height"]')) {
        expect(frame.style.height, state).toBe('');
      }
    }
  });

  it('under review shows nothing of the row', () => {
    for (const theme of ['light', 'dark'] as const) {
      // A held row sent with everything a row may carry still draws only the notice.
      const held: MoneyRowProps = {
        ...STATES.withNotes,
        line: 'Under review',
        underReview: true,
        testID: 'gallery.money-row-under-review',
      };
      for (const fixture of [STATES.underReview, held]) {
        const row = draw(fixture, { theme });
        expect(row.textContent, theme).toBe('Under review');
        expect(words(row), theme).toHaveLength(1);
        // The notice stands where the row stood, under the id every held item of the section has.
        const notice = screen.getByTestId('funding.under-review');
        expect(row.contains(notice), theme).toBe(true);
        expect(notice.querySelector('[role="status"]')?.textContent, theme).toBe('Under review');
        // No side line, no note, no receipt row and nothing to press.
        expect(screen.queryByTestId(`${fixture.testID}-receipt`), theme).toBeNull();
        expect(document.querySelectorAll(PRESSABLE), theme).toHaveLength(0);
        expect(row.getAttribute('aria-label'), theme).toBeNull();
      }
    }
  });

  it('matched by name is the last note', () => {
    const lines = words(draw(STATES.matchedByName));
    expect(lines.at(-2)?.textContent).toBe('Matched to this person by name, office and district.');
    expect(lines.at(-1)?.textContent).toBe(STATES.matchedByName.receipt.label);
  });

  it('a small Form 3L group shows no figure', () => {
    const text = draw(STATES.bundledPeopleSmall).textContent;
    const dates = 'Tuesday, July 1, 2025 to Wednesday, December 31, 2025';
    expect(text).toBe(
      `Fixture for Congress reported contributions bundled by fewer than 5 registered lobbyists, ${dates} (FEC Form 3L).Filings`,
    );
    expect(text).not.toContain('$');
    expect(text.replace(dates, '').replace('fewer than 5', '').replace('Form 3L', '')).not.toMatch(
      /\d/,
    );
  });

  it('plain type', () => {
    const allowed = [BODY, CAPTION, META].map((style) => style.join(' '));
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state]);
      for (const node of words(row)) {
        // Body, caption or meta: never the strong body weight, a numeral style or a big number.
        expect(allowed, `${state}: ${node.textContent}`).toContain(styleOf(node).join(' '));
        expect(node.style.fontFamily, state).not.toMatch(/-(?:Bold|ExtraBold)$/);
        // No part of a line is its own element: the amount stays inside its sentence.
        expect(node.children, state).toHaveLength(0);
      }
    }
  });

  it('amount is not set apart', () => {
    const row = draw(STATES.default);
    const line = screen.getByText(STATES.default.line);
    expect(line.textContent).toContain('$10,000');
    expect(styleOf(line)).toEqual(BODY);
    expect(row.querySelectorAll('strong, b, em')).toHaveLength(0);
  });

  it('nothing is colored, and no channel has a mark', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const row = draw(ALL[state], { theme });
        const marks = [color[theme].success, color[theme].danger].map(written);
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          expect(marks, state).not.toContain(part.style.color);
          expect(marks, state).not.toContain(part.style.backgroundColor);
          expect(marks, state).not.toContain(part.style.borderColor);
        }
        // The only drawing is the receipt row's chevron, or the notice's mark on a held row.
        expect(row.querySelectorAll('svg'), state).toHaveLength(1);
        expect(row.querySelectorAll('img'), state).toHaveLength(0);
      }
    }
  });

  it('the receipt row opens the detail', () => {
    const onPress = vi.fn<() => void>();
    draw({ ...STATES.default, receipt: { ...STATES.default.receipt, onPress } });
    fireEvent.click(screen.getByTestId(`${STATES.default.testID}-receipt`));
    expect(onPress).toHaveBeenCalledTimes(1);
    // The sentence is no target: a press on it opens nothing.
    fireEvent.click(screen.getByText(STATES.default.line));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('a row a deep link names takes the focus once', () => {
    const row = draw(STATES.focused);
    expect(document.activeElement).toBe(row);
    // It can hold the focus without joining the Tab order, and draws no ring of its own.
    expect(row.getAttribute('tabindex')).toBe('-1');
    expect(row.style.outlineWidth).toBe('0px');
    // A row that is not named takes none.
    const other = draw(STATES.default);
    expect(document.activeElement).not.toBe(other);
    expect(other.getAttribute('tabindex')).toBeNull();
  });
});

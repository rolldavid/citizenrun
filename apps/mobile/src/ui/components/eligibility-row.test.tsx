import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { EligibilityRow } from './eligibility-row';
import type { EligibilityRowProps } from './eligibility-row';
import { GROUND, PREVIEW, STATES } from './eligibility-row.fixtures';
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
  'meets',
  'check',
  'unknown',
  'longRequirement',
  'hovered',
  'pressed',
  'focused',
] as const;

const ALL: Readonly<Record<StateName, EligibilityRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const CHECK = 'M5 12.500 9.500 17 19 7.500';
const WARNING = 'M12 4.500 20.500 19h-17zM12 10v4.500M12 16.800v.010';
const CHEVRON = 'M9.500 5l7 7-7 7';
const UNKNOWN = 'not known yet';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row in place of whatever was drawn before, and gives back its press target. */
function draw(
  props: EligibilityRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <EligibilityRow {...props} />;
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

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  return draw(ALL[state], options, PREVIEW[state]);
}

/** The icons a row draws, as the path and the color of each. */
function iconsOf(row: HTMLElement): { d: string | null; stroke: string | null }[] {
  return [...row.querySelectorAll('path')].map((path) => ({
    d: path.getAttribute('d'),
    stroke: path.getAttribute('stroke'),
  }));
}

/** The view that moves on press and carries the fills: the one with a transform. */
function mover(target: HTMLElement): HTMLElement | null {
  return target.querySelector<HTMLElement>('[style*="transform"]');
}

describe('EligibilityRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const row = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          // The requirement in body and what the person said of it in a secondary caption, never cut.
          const requirement = screen.getByText(fixture.requirement);
          expect(parseFloat(requirement.style.fontSize), name).toBeCloseTo(16 * scale);
          expect(requirement.style.color, name).toBe(written(color[theme].text));
          expect(requirement.style.webkitLineClamp, name).toBeFalsy();
          const said = screen.getByText(fixture.statusLabel);
          expect(parseFloat(said.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(said.style.color, name).toBe(written(color[theme].textSecondary));
          // The row is a full target and ends in the chevron.
          const frame = requirement.closest<HTMLElement>('[style*="min-height"]');
          expect(frame?.style.minHeight, name).toBe(`${String(size.listRowMin)}px`);
          expect(iconsOf(row).at(-1), name).toEqual({
            d: CHEVRON,
            stroke: color[theme].textSecondary,
          });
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
      expect(ALL[state].testID, state).toBe(`gallery.eligibility-row-${kebab(state)}`);
    }
    expect(STATES.longRequirement.requirement).toHaveLength(180);
    expect(PREVIEW).toEqual({
      hovered: { hovered: true },
      pressed: { pressed: true },
      focused: { focused: true },
    });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const row = drawState(state);
      const fixture = ALL[state];
      const name =
        fixture.status === 'unknown'
          ? `${fixture.requirement}. Not known yet. ${fixture.statusLabel}`
          : `${fixture.requirement}. ${fixture.statusLabel}`;
      expect(screen.getByRole('button', { name }), state).toBe(row);
      expect(row.getAttribute('aria-label'), state).toBe(name);
      expect(document.querySelectorAll('[role="button"], a, button'), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const row = drawState(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], a, button')) {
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
    // The same press moves the row where motion is allowed.
    expect(mover(drawState('pressed'))?.style.transform).toBe(MOVED);
  });

  it('one target, named in words', () => {
    const row = drawState('meets');
    expect(
      screen.getByRole('button', {
        name: 'At least 18 years old on election day. You said you meet this',
      }),
    ).toBe(row);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // The requirement and its status are two parts of the row's text, a space between them, so
    // the text reads as the name does.
    expect(row.textContent).toBe('At least 18 years old on election day You said you meet this');
    // The icon is hidden: the words say the kind.
    const icons = row.querySelectorAll('svg');
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('the three looks', () => {
    for (const theme of ['light', 'dark'] as const) {
      // Meets it: the check, in the brand text color.
      const meets = iconsOf(drawState('meets', { theme }));
      expect(meets[0], theme).toEqual({ d: CHECK, stroke: color[theme].brandText });
      expect(meets, theme).toHaveLength(2);
      // Check this: the warning triangle in the text color, and nothing in the danger color.
      const check = drawState('check', { theme });
      expect(iconsOf(check)[0], theme).toEqual({ d: WARNING, stroke: color[theme].text });
      const danger = written(color[theme].danger);
      for (const part of [check, ...check.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.color, theme).not.toBe(danger);
        expect(part.style.backgroundColor, theme).not.toBe(danger);
        expect(part.style.borderColor, theme).not.toBe(danger);
      }
      for (const icon of iconsOf(check)) {
        expect(icon.stroke, theme).not.toBe(color[theme].danger);
      }
      // Not known yet: the words in the dashed tag, and no mark.
      const unknown = drawState('unknown', { theme });
      const words = screen.getByText(UNKNOWN);
      expect(words.style.color, theme).toBe(written(color[theme].text));
      expect(words.parentElement?.style.borderStyle, theme).toBe('dashed');
      expect(iconsOf(unknown), theme).toEqual([{ d: CHEVRON, stroke: color[theme].textSecondary }]);
      expect(unknown.getAttribute('aria-label'), theme).toBe(
        'Registered voter in the district. Not known yet. We could not find the rule. Ask your election office.',
      );
      // The requirement, the tag and the line under it are three parts of the row's text, as its
      // name says them: the tag's last word does not run into the line's first.
      expect(unknown.textContent, theme).toBe(
        `Registered voter in the district ${UNKNOWN} We could not find the rule. Ask your election office.`,
      );
    }
    // Only the unknown row says so.
    drawState('meets');
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    // The mark's column is kept where there is none, so every requirement starts on one edge.
    const edge = (state: StateName): string | undefined => {
      drawState(state);
      const column = screen.getByText(ALL[state].requirement).parentElement
        ?.previousElementSibling as HTMLElement | null;
      return column?.style.width;
    };
    expect(edge('unknown')).toBe(`${String(size.icon.medium)}px`);
    expect(edge('meets')).toBe(`${String(size.icon.medium)}px`);
  });

  it('opens its source', () => {
    const onPress = vi.fn();
    const row = draw({ ...STATES.meets, onPress });
    fireEvent.click(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws a line under itself, and none on the last row of its card', () => {
    const drawn = (last: boolean): number => {
      const row = draw({ ...STATES.meets, last });
      return row.parentElement?.parentElement?.childElementCount ?? 0;
    };
    expect(drawn(false)).toBe(2);
    expect(drawn(true)).toBe(1);
  });

  it('no verdict', () => {
    for (const state of STATE_NAMES) {
      const row = drawState(state);
      expect(document.body.textContent.toLowerCase(), state).not.toContain('eligible');
      expect((row.getAttribute('aria-label') ?? '').toLowerCase(), state).not.toContain('eligible');
    }
  });

  it('a pointer and a press fill the row, and focus rings it', () => {
    expect(mover(drawState('hovered'))?.style.backgroundColor).toBe(written(color.light.hoverBg));
    expect(mover(drawState('pressed'))?.style.backgroundColor).toBe(written(color.light.pressedBg));
    expect(drawState('focused').style.outlineStyle).toBe('solid');
    const resting = drawState('meets');
    expect(mover(resting)?.style.backgroundColor).toBe('');
    expect(resting.style.outlineStyle).toBe('');
  });
});

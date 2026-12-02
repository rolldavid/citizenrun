import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { ChecklistStep } from './checklist-step';
import type { ChecklistStepProps } from './checklist-step';
import { GROUND, PREVIEW, STATES } from './checklist-step.fixtures';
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
  'pending',
  'done',
  'current',
  'currentAmount',
  'dueSoon',
  'currentDueSoon',
  'doneDueSoon',
  'noDeadline',
  'deadlineUnknown',
  'routeStep',
  'notOpenable',
  'longTitle',
  'registryDeadlineId',
  'last',
  'hovered',
  'pressed',
  'focused',
] as const;

const ALL: Readonly<Record<StateName, ChecklistStepProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const DECLARATION = 'Prepare your declaration of candidacy';
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const CHECK = 'M5 12.500 9.500 17 19 7.500';
const CHEVRON = 'M9.500 5l7 7-7 7';
const TARGETS = '[role="checkbox"], [role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one step in place of whatever was drawn before, inside a preview when one is given. */
function draw(
  props: ChecklistStepProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): void {
  cleanup();
  const element = <ChecklistStep {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
}

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(state: StateName, options: RenderWithProvidersOptions = {}): void {
  draw(ALL[state], options, PREVIEW[state]);
}

/** The check zone of a state: the step's checkbox. */
function toggleOf(state: StateName): HTMLElement {
  return screen.getByTestId(`${ALL[state].testID}-toggle`);
}

/** The step disc: the one round box of the disc size inside the check zone. */
function discOf(toggle: HTMLElement): HTMLElement {
  const side = `${String(size.stepDot)}px`;
  const disc = [...toggle.querySelectorAll<HTMLElement>('*')].find(
    (part) => part.style.width === side && part.style.height === side,
  );
  if (disc === undefined) {
    throw new Error('the check zone draws no disc');
  }
  return disc;
}

/** The pieces of the track line beside a check zone: the absolute boxes of the line's width. */
function linesBeside(toggle: HTMLElement): HTMLElement[] {
  const column = toggle.parentElement;
  if (column === null) {
    throw new Error('the check zone stands in no column');
  }
  return [...column.children].filter(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && part.style.position === 'absolute' && part !== toggle,
  );
}

/** The view that moves on press: the one with a transform. */
function mover(target: HTMLElement): HTMLElement | null {
  return target.querySelector<HTMLElement>('[style*="transform"]');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ChecklistStep', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          const toggle = toggleOf(state);
          // The check zone is a full target, whatever the text size.
          const zone = discOf(toggle).closest<HTMLElement>(
            `[style*="width: ${String(size.target)}px"]`,
          );
          expect(zone?.style.height, name).toBe(`${String(size.target)}px`);
          // The disc: brand when done, the accent for the current step, an outlined surface else.
          const disc = discOf(toggle);
          const look = fixture.done ? 'done' : fixture.current ? 'current' : 'todo';
          const fill = { done: 'brand', current: 'accent', todo: 'surface' } as const;
          expect(disc.style.backgroundColor, name).toBe(written(color[theme][fill[look]]));
          expect(disc.style.borderColor, name).toBe(
            written(look === 'todo' ? color[theme].ruleSoft : color[theme][fill[look]]),
          );
          expect(disc.style.borderWidth, name).toBe('1.5px');
          if (look === 'done') {
            expect(disc.querySelector('path')?.getAttribute('d'), name).toBe(CHECK);
            expect(disc.querySelector('path')?.getAttribute('stroke'), name).toBe(
              color[theme].onBrand,
            );
            expect(disc.textContent, name).toBe('');
          } else {
            expect(disc.querySelector('svg'), name).toBeNull();
            expect(disc.textContent, name).toBe(String(fixture.number));
          }
          // The title: the label role at the text size in use, in the text color, never cut.
          const title = screen.getByText(fixture.title);
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(14 * scale);
          expect(title.style.color, name).toBe(written(color[theme].text));
          expect(title.style.webkitLineClamp, name).toBeFalsy();
          expect(toggle.getAttribute('aria-checked'), name).toBe(String(fixture.done));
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
      expect(ALL[state].testID, state).toBe(`gallery.checklist-step-${kebab(state)}`);
    }
    expect(STATES.longTitle.title).toHaveLength(120);
    expect(STATES.routeStep.href).toBe('/settings/notifications');
    expect(STATES.deadlineUnknown.deadline.text).toBe('filing deadline not known yet');
    expect(PREVIEW).toEqual({
      hovered: { hovered: true },
      pressed: { pressed: true },
      focused: { focused: true },
    });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      drawState(state);
      const fixture = ALL[state];
      // The disc is the step's checkbox, named from the catalog.
      expect(screen.getByRole('checkbox', { name: `Mark ${fixture.title} as done` }), state).toBe(
        toggleOf(state),
      );
      // Every other target is the row, a button or a link, and it has a name.
      for (const target of document.querySelectorAll<HTMLElement>(TARGETS)) {
        expect(target.getAttribute('aria-label') ?? '', state).not.toBe('');
        expect(['checkbox', 'button', 'link'], state).toContain(target.getAttribute('role'));
      }
      // The check, the number and the chevron are decoration.
      for (const icon of document.querySelectorAll('svg')) {
        expect(icon.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      drawState(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(screen.getByTestId(ALL[state].testID), state).toBeTruthy();
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll(TARGETS)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of document.body.querySelectorAll<HTMLElement>('*')) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // The same press moves the row where motion is allowed; the disc, the date and the flag never move.
    draw(STATES.dueSoon, {}, { pressed: true });
    expect(mover(screen.getByTestId(STATES.dueSoon.testID))?.style.transform).toBe(MOVED);
    const toggle = toggleOf('dueSoon');
    expect(mover(toggle)).toBeNull();
    for (const part of screen
      .getByTestId(`${STATES.dueSoon.testID}-deadline`)
      .querySelectorAll<HTMLElement>('*')) {
      expect(part.style.transform).toBe('');
      expect(part.style.transition).toBe('');
    }
  });

  it('two targets', () => {
    drawState('pending');
    const toggle = screen.getByRole('checkbox', { name: `Mark ${DECLARATION} as done` });
    expect(toggle.getAttribute('data-testid')).toBe('gallery.checklist-step-pending-toggle');
    const row = screen.getByRole('button', { name: `${DECLARATION}. closes Fri, Nov 27` });
    expect(row.getAttribute('data-testid')).toBe('gallery.checklist-step-pending');
    // Side by side: neither holds the other.
    expect(toggle.contains(row)).toBe(false);
    expect(row.contains(toggle)).toBe(false);
    expect(document.querySelectorAll(TARGETS)).toHaveLength(2);
    // The box comes first for the keyboard.
    expect(toggle.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the box toggles', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.advanceTimersByTime(1000);
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    draw({ ...STATES.pending, onToggle, onOpen });
    fireEvent.click(toggleOf('pending'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('the row opens', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.advanceTimersByTime(1000);
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    draw({ ...STATES.pending, onToggle, onOpen });
    fireEvent.click(screen.getByTestId(STATES.pending.testID));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
  });

  it('a route step is a link', () => {
    drawState('routeStep');
    const row = screen.getByRole('link', { name: STATES.routeStep.title });
    expect(row.getAttribute('data-testid')).toBe(STATES.routeStep.testID);
    expect(row.getAttribute('href')).toBe('/settings/notifications');
    expect(row.querySelector('path')?.getAttribute('d')).toBe(CHEVRON);
    // A detail that is not a route wins over the route.
    const onOpen = vi.fn();
    draw({ ...STATES.routeStep, onOpen });
    const button = screen.getByRole('button', { name: STATES.routeStep.title });
    expect(button.getAttribute('href')).toBeNull();
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('nothing to open', () => {
    drawState('notOpenable');
    const targets = document.querySelectorAll(TARGETS);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toBe(toggleOf('notOpenable'));
    // No chevron: a step still to do then draws no icon at all.
    expect(document.querySelector('svg')).toBeNull();
    // The words keep the row's id and are no target.
    const words = screen.getByTestId(STATES.notOpenable.testID);
    expect(words.getAttribute('role')).toBeNull();
    // The title and its date are two parts of the page's text, a space between them.
    expect(words.textContent).toBe(`${DECLARATION} closes Fri, Nov 27`);
  });

  it('the flag comes before its date', () => {
    drawState('dueSoon');
    const flag = screen.getByText('5 days to file');
    const date = screen.getByText('closes Fri, Nov 20');
    expect(flag.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: `${DECLARATION}. 5 days to file. closes Fri, Nov 20`,
      }),
    ).toBe(screen.getByTestId(STATES.dueSoon.testID));
    // The flag is the one coral block, with ink words, and its date is in the text color.
    expect(flag.parentElement?.style.backgroundColor).toBe(written(color.light.highlight));
    expect(flag.style.color).toBe(written(color.light.onHighlight));
    expect(date.style.color).toBe(written(color.light.text));
  });

  it('done changes only the box', () => {
    drawState('pending');
    const before = screen.getByText('closes Fri, Nov 27');
    const beforeTitle = screen.getByText(DECLARATION);
    const pending = {
      date: before.style.color,
      title: beforeTitle.style.color,
      size: before.style.fontSize,
    };
    expect(toggleOf('pending').getAttribute('aria-checked')).toBe('false');
    drawState('done');
    expect(toggleOf('done').getAttribute('aria-checked')).toBe('true');
    const date = screen.getByText('closes Fri, Nov 27');
    const title = screen.getByText(DECLARATION);
    for (const words of [date, title]) {
      expect(words.style.textDecorationLine).toBe('');
      expect(words.style.textDecoration).toBe('');
      expect(words.style.opacity).toBe('');
    }
    expect(date.style.color).toBe(pending.date);
    expect(date.style.fontSize).toBe(pending.size);
    expect(title.style.color).toBe(pending.title);
    // A done step that is due soon keeps its flag and its date.
    drawState('doneDueSoon');
    expect(screen.getByText('5 days to file')).toBeTruthy();
    expect(screen.getByText('closes Fri, Nov 20').style.textDecorationLine).toBe('');
  });

  it('the deadline id', () => {
    drawState('pending');
    expect(screen.getByTestId('gallery.checklist-step-pending-deadline').textContent).toBe(
      'closes Fri, Nov 27',
    );
    drawState('registryDeadlineId');
    expect(screen.getByTestId('gallery.checklist-step-deadline').textContent).toBe(
      'closes Fri, Nov 27',
    );
    expect(screen.queryByTestId('gallery.checklist-step-registry-deadline-id-deadline')).toBeNull();
    // No deadline, no line.
    drawState('noDeadline');
    expect(screen.queryByTestId('gallery.checklist-step-no-deadline-deadline')).toBeNull();
    // A date nobody knows is said in words, in the text color.
    drawState('deadlineUnknown');
    expect(screen.getByText('filing deadline not known yet').style.color).toBe(
      written(color.light.text),
    );
  });

  it('the accent is the current step alone', () => {
    const accent = written(color.light.accent);
    const halo = written(color.light.accentSoft);
    for (const state of STATE_NAMES) {
      drawState(state);
      const fixture = ALL[state];
      const isCurrent = fixture.current && !fixture.done;
      const painted = [...document.body.querySelectorAll<HTMLElement>('*')].filter(
        (part) => part.style.backgroundColor === accent,
      );
      const haloed = [...document.body.querySelectorAll<HTMLElement>('*')].filter(
        (part) => part.style.backgroundColor === halo,
      );
      // The disc, and the fill of the amount bar where the step has one.
      expect(painted, state).toHaveLength(isCurrent ? (fixture.amount ? 2 : 1) : 0);
      expect(haloed, state).toHaveLength(isCurrent ? 1 : 0);
      if (isCurrent) {
        const ring = haloed[0];
        const side = `${String(size.stepDot + size.stepHalo * 2)}px`;
        expect(ring?.style.width, state).toBe(side);
        expect(ring?.style.height, state).toBe(side);
        expect(discOf(toggleOf(state)).parentElement, state).toBe(ring);
      }
    }
    // A step that is done is never the current one, whatever it is told.
    draw({ ...STATES.current, done: true });
    expect(discOf(toggleOf('current')).style.backgroundColor).toBe(written(color.light.brand));
  });

  it('the amount bar of the current step', () => {
    drawState('currentAmount');
    const bar = screen.getByRole('progressbar', { name: '18 of 50 collected' });
    expect(bar.getAttribute('aria-valuenow')).toBe('18');
    expect(bar.getAttribute('aria-valuemax')).toBe('50');
    // The words stand under the bar, and the bar says them to a screen reader.
    expect(screen.getByText('18 of 50 collected').getAttribute('aria-hidden')).toBe('true');
    // The bar is no part of either target.
    expect(toggleOf('currentAmount').contains(bar)).toBe(false);
    expect(screen.getByTestId(STATES.currentAmount.testID).contains(bar)).toBe(false);
    // Only the current step draws its amount.
    draw({ ...STATES.currentAmount, current: false });
    expect(screen.queryByRole('progressbar')).toBeNull();
    draw({ ...STATES.currentAmount, done: true });
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('the track line joins one disc to the next', () => {
    const track = written(color.light.track);
    // A step in the middle: a piece above its disc and a piece below it.
    drawState('pending');
    const middle = linesBeside(toggleOf('pending'));
    expect(middle).toHaveLength(2);
    for (const piece of middle) {
      expect(piece.style.width).toBe('2px');
      expect(piece.style.backgroundColor).toBe(track);
    }
    expect(middle[0]?.style.top).toBe('0px');
    expect(middle[0]?.style.height).toBe('16px');
    expect(middle[1]?.style.top).toBe('44px');
    expect(middle[1]?.style.bottom).toBe('0px');
    // The first step: nothing comes down to its disc.
    drawState('done');
    const first = linesBeside(toggleOf('done'));
    expect(first).toHaveLength(1);
    expect(first[0]?.style.bottom).toBe('0px');
    // The last step: nothing runs on from its disc, and no rule is drawn under it.
    drawState('last');
    const last = linesBeside(toggleOf('last'));
    expect(last).toHaveLength(1);
    expect(last[0]?.style.top).toBe('0px');
    const soft = written(color.light.ruleSoft);
    const rules = (): HTMLElement[] =>
      [...document.body.querySelectorAll<HTMLElement>('*')].filter(
        (part) => part.style.height === '1px' && part.style.backgroundColor === soft,
      );
    expect(rules()).toHaveLength(0);
    drawState('pending');
    expect(rules()).toHaveLength(1);
    // The line stops at the halo of the current step.
    drawState('current');
    const current = linesBeside(toggleOf('current'));
    expect(current[0]?.style.height).toBe('11px');
    expect(current[1]?.style.top).toBe('49px');
  });

  it('a pointer and a press fill each target, and focus rings it', () => {
    drawState('hovered');
    expect(toggleOf('hovered').style.backgroundColor).toBe(written(color.light.hoverBg));
    expect(mover(screen.getByTestId(STATES.hovered.testID))?.style.backgroundColor).toBe(
      written(color.light.hoverBg),
    );
    drawState('pressed');
    expect(toggleOf('pressed').style.backgroundColor).toBe(written(color.light.pressedBg));
    drawState('focused');
    expect(toggleOf('focused').style.outlineStyle).toBe('solid');
    expect(screen.getByTestId(STATES.focused.testID).style.outlineStyle).toBe('solid');
    drawState('pending');
    expect(toggleOf('pending').style.backgroundColor).toBe('');
    expect(toggleOf('pending').style.outlineStyle).toBe('');
  });
});

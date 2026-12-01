import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { PetitionTracker } from './petition-tracker';
import type { PetitionTrackerProps } from './petition-tracker';
import { GROUND, PREVIEW, STATES } from './petition-tracker.fixtures';
import { InteractionPreview } from './pressable';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A bar loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a bar loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'partway',
  'none',
  'complete',
  'over',
  'about',
  'unknown',
  'noDueLine',
  'large',
] as const;

const ALL: Readonly<Record<StateName, PetitionTrackerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one tracker in place of whatever was drawn before, and gives back the element with its id. */
function draw(props: PetitionTrackerProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PetitionTracker {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The bar of a tracker: hidden behind the tracker's one name, so it is asked for by its role. */
function barOf(): HTMLElement | null {
  return screen.queryByRole('progressbar', { hidden: true });
}

describe('PetitionTracker', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          // The figure: the display numeral, the heaviest thing in the block, in the text color.
          const figure = screen.getByText(fixture.collected.toLocaleString('en'));
          expect(figure.style.fontFamily, name).toContain(
            String(typography.numeralDisplay.style.fontFamily),
          );
          expect(parseFloat(figure.style.fontSize), name).toBeCloseTo(40 * scale);
          expect(figure.style.color, name).toBe(written(color[theme].text));
          // Nothing else in the block is set in the numeral face.
          const heavy = [...root.querySelectorAll<HTMLElement>('*')].filter(
            (part) =>
              part.style.fontFamily !== '' &&
              part.style.fontFamily === figure.style.fontFamily &&
              part.textContent !== '',
          );
          expect(heavy, name).toEqual([figure]);
          // The edit button is there in every state.
          expect(
            screen.getByRole('button', { name: fixture.editLabel }).getAttribute('data-testid'),
            name,
          ).toBe(`${fixture.testID}-edit`);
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
      expect(ALL[state].testID, state).toBe(`gallery.petition-tracker-${kebab(state)}`);
      // The raw number is missing exactly when the words are.
      expect(ALL[state].neededCount === null, state).toBe(ALL[state].needed.text === null);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      draw(ALL[state]);
      const fixture = ALL[state];
      // The figure, its line and the bar are one element, named by the caller's sentence.
      expect(screen.getAllByRole('img', { name: fixture.label }), state).toHaveLength(1);
      // The one control is the edit button, named by its label.
      const controls = document.querySelectorAll('[role="button"], a, button');
      expect(controls, state).toHaveLength(1);
      expect(screen.getByRole('button', { name: fixture.editLabel }), state).toBe(controls[0]);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], a, button')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // The count and the bar never animate, with motion or without: a new value is drawn in one frame.
    for (const reducedMotion of [false, true]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { reducedMotion });
        const bar = barOf();
        const still = [
          screen.getByText(ALL[state].collected.toLocaleString('en')),
          ...(bar === null ? [] : [bar, ...bar.querySelectorAll<HTMLElement>('*')]),
        ];
        for (const part of still) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe('');
        }
        expect(root.querySelector('[style*="animation"]'), state).toBeNull();
      }
    }
    // Under reduced motion a press on the edit button moves nothing.
    cleanup();
    renderWithProviders(
      <InteractionPreview state={{ pressed: true }}>
        <PetitionTracker {...STATES.partway} />
      </InteractionPreview>,
      { reducedMotion: true },
    );
    const edit = screen.getByTestId('gallery.petition-tracker-partway-edit');
    for (const part of [edit, ...edit.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
  });

  it('shows not known yet', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.unknown, { theme });
      // The words, at full contrast, in the dashed tag: never a dash, a zero or a blank.
      const words = screen.getByText(UNKNOWN);
      expect(words.style.color, theme).toBe(written(color[theme].text));
      expect(words.parentElement?.style.borderStyle, theme).toBe('dashed');
      // The count stays the true figure over its plain line.
      expect(screen.getByText('61'), theme).toBeTruthy();
      expect(screen.getByText('signatures'), theme).toBeTruthy();
      expect(root.textContent, theme).toBe(`61signatures${UNKNOWN}Due Fri, Nov 27Update count`);
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.opacity, theme).toBe('');
      }
    }
    // An estimate says "about", in the line under the figure.
    draw(STATES.about);
    expect(screen.getByText('of about 150 signatures')).toBeTruthy();
    // A known need says neither.
    draw(STATES.partway);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(document.body.textContent).not.toContain('about');
  });

  it('the bar counts', () => {
    draw(STATES.partway);
    const bar = screen.getByRole('progressbar', { hidden: true });
    expect(bar.getAttribute('aria-valuenow')).toBe('61');
    expect(bar.getAttribute('aria-valuemax')).toBe('85');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(screen.getByText('61')).toBeTruthy();
    // The line under the figure, in the eyebrow's capitals.
    const line = screen.getByText('of 85 signatures');
    expect(line.style.textTransform).toBe('uppercase');
    // The figure, its line, then the bar.
    expect(line.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing collected: an empty bar, and the figure is a plain zero.
    draw(STATES.none);
    expect(barOf()?.getAttribute('aria-valuenow')).toBe('0');
    expect(screen.getByText('0')).toBeTruthy();
    // One signature needed is one signature.
    draw({ ...STATES.partway, collected: 0, needed: { text: '1', about: false }, neededCount: 1 });
    expect(screen.getByText('of 1 signature')).toBeTruthy();
    draw({ ...STATES.unknown, collected: 1 });
    expect(screen.getByText('signature')).toBeTruthy();
  });

  it('over the goal', () => {
    draw(STATES.over);
    const bar = screen.getByRole('progressbar', { hidden: true });
    expect(bar.getAttribute('aria-valuenow')).toBe('85');
    expect(bar.getAttribute('aria-valuemax')).toBe('85');
    // The figure stays the true count.
    expect(screen.getByText('92')).toBeTruthy();
    // The goal met is a full bar and nothing more.
    draw(STATES.complete);
    expect(barOf()?.getAttribute('aria-valuenow')).toBe('85');
    expect(screen.getByText('85')).toBeTruthy();
  });

  it('about and unknown', () => {
    draw(STATES.about);
    expect(screen.getByText('of about 150 signatures')).toBeTruthy();
    expect(barOf()?.getAttribute('aria-valuemax')).toBe('150');
    draw(STATES.unknown);
    expect(screen.getByText(UNKNOWN)).toBeTruthy();
    expect(screen.getByText('signatures')).toBeTruthy();
    expect(barOf()).toBeNull();
    // Words without their number draw no bar either.
    draw({ ...STATES.partway, neededCount: null });
    expect(barOf()).toBeNull();
    expect(screen.getByText(UNKNOWN)).toBeTruthy();
  });

  it('one sentence for screen readers', () => {
    const root = draw(STATES.partway);
    const name = '61 of 85 signatures collected. Due Fri, Nov 27.';
    const said = screen.getAllByRole('img', { name });
    expect(said).toHaveLength(1);
    // Its parts are hidden behind it.
    const group = said[0];
    expect(group?.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('progressbar')).toBeNull();
    // The edit button is separate: outside that element, with a name of its own.
    const edit = screen.getByRole('button', { name: 'Update count' });
    expect(group?.contains(edit)).toBe(false);
    expect(root.contains(edit)).toBe(true);
  });

  it('edit', () => {
    const onEdit = vi.fn();
    draw({ ...STATES.partway, onEdit });
    fireEvent.click(screen.getByTestId('gallery.petition-tracker-partway-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('numbers, not percentages', () => {
    draw(STATES.large);
    expect(screen.getByText('12,400')).toBeTruthy();
    expect(screen.getByText('of 15,000 signatures')).toBeTruthy();
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      expect(root.textContent, state).not.toContain('%');
      for (const named of root.querySelectorAll('[aria-label]')) {
        expect(named.getAttribute('aria-label'), state).not.toContain('%');
      }
    }
  });

  it('the date is in the text color', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.partway, { theme });
      const due = screen.getByText('Due Fri, Nov 27');
      expect(due.style.color, theme).toBe(written(color[theme].text));
      expect(parseFloat(due.style.fontSize), theme).toBeCloseTo(13);
    }
    // No date, no line.
    const root = draw(STATES.noDueLine);
    expect(root.textContent).toBe('61of 85 signaturesUpdate count');
  });
});

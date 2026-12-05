import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, size, space } from '@/ui/tokens';

import { FundingSection } from './funding-section';
import type { FundingSectionProps } from './funding-section';
import { GROUND, PREVIEW, STATES } from './funding-section.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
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

const STATE_NAMES = ['covered', 'notCovered', 'onePeriod', 'manyPeriods'] as const;

const ALL: Readonly<Record<StateName, FundingSectionProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE =
  '[role="button"], [role="link"], [role="radio"], [role="combobox"], [role="option"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

afterEach(() => {
  vi.useRealTimers();
});

// A haptic is dropped when it follows another too closely, and the last one is kept across cases,
// so each case that plays one starts its clock a minute after the last such case, in any order.
let clock = Date.UTC(2026, 0, 1);

/** Fakes the date a minute after the previous haptic case's. */
function freshClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one section in place of whatever was drawn before, and gives back its root. */
function draw(
  props: FundingSectionProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <FundingSection {...props} />;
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

/** A section held as a screen holds it, so the chosen period is drawn; the caller hears each choice. */
function Held({
  given,
  onSelectCycle,
}: {
  given: FundingSectionProps;
  onSelectCycle: (cycle: number) => void;
}): JSX.Element {
  const [cycle, setCycle] = useState(given.selectedCycle);
  return (
    <FundingSection
      {...given}
      selectedCycle={cycle}
      onSelectCycle={(next) => {
        onSelectCycle(next);
        setCycle(next);
      }}
    />
  );
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const drawn = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(drawn?.style.minHeight ?? '0') + slop;
}

/** The node of the section itself that says a change to a screen reader: its last child. */
function voiceOf(root: HTMLElement): HTMLElement {
  const voice = root.lastElementChild;
  if (!(voice instanceof HTMLElement) || voice.getAttribute('aria-live') !== 'polite') {
    throw new Error('the section ends in no status');
  }
  return voice;
}

describe('FundingSection', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          const inside = within(root);
          // One column, no wider than a column of long-form text.
          expect(root.style.maxWidth, name).toBe(`${String(size.longForm)}px`);
          expect(root.style.width, name).toBe('100%');
          // The heading is the eyebrow of every section of the page, with the method link beside it.
          const heading = inside.getByRole('heading', { level: 2 });
          expect(heading.textContent, name).toBe(fixture.title);
          expect(heading.style.textTransform, name).toBe('uppercase');
          const method = inside.getByTestId(fixture.partTestIDs.method);
          expect(heading.parentElement?.parentElement?.contains(method), name).toBe(true);
          // Then the coverage line in body, or the seat line in the secondary caption.
          let last: Element = method;
          if (fixture.coverageLine !== null) {
            const line = inside.getByText(fixture.coverageLine);
            expect(line.style.fontSize, name).toBe('16px');
            expect(line.style.color, name).toBe(written(color[theme].text));
            expect(line.parentElement?.style.marginTop, name).toBe(`${String(space.x3)}px`);
            last = line;
          } else if (fixture.seatLine !== null) {
            const line = inside.getByText(fixture.seatLine);
            expect(line.style.fontSize, name).toBe('13px');
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
            last = line;
          }
          // Then the period control, the period, the not-shown line and the footer.
          const control = inside.queryByTestId(fixture.partTestIDs.period);
          expect(control !== null, name).toBe(fixture.periods.length >= 2);
          if (control !== null) {
            expect(follows(last, control), name).toBe(true);
            last = control;
          }
          if (fixture.period !== null) {
            const body = inside.getByTestId(fixture.period.testID);
            expect(follows(last, body), name).toBe(true);
            expect(body.parentElement?.style.marginTop, name).toBe(`${String(space.x4)}px`);
            last = body;
          }
          if (fixture.notShown !== null) {
            const link = inside.getByTestId(fixture.partTestIDs.notShown);
            expect(follows(last, link), name).toBe(true);
            expect(link.parentElement?.style.fontSize, name).toBe('13px');
            last = link;
          }
          const footer = inside.getByTestId(fixture.partTestIDs.footer);
          expect(follows(last, footer), name).toBe(true);
          expect(footer.textContent, name).toBe(`${fixture.footer}${fixture.newerLines ?? ''}`);
          const line = footer.firstElementChild as HTMLElement;
          expect(line.style.height, name).toBe(`${String(rule.hairline)}px`);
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
      const fixture = ALL[state];
      expect(fixture.testID, state).toBe(`gallery.funding-section-${kebab(state)}`);
      expect(fixture.headingLevel, state).toBe(2);
      expect(Object.keys(fixture.partTestIDs), state).toEqual([
        'method',
        'period',
        'notShown',
        'footer',
      ]);
      // The periods stand newest first.
      const cycles = fixture.periods.map((period) => period.cycle);
      expect(cycles, state).toEqual([...cycles].sort((a, b) => b - a));
    }
    expect(STATES.covered.periods).toHaveLength(2);
    expect(STATES.notCovered.periods).toHaveLength(0);
    expect(STATES.notCovered.period).toBeNull();
    expect(STATES.onePeriod.periods).toHaveLength(1);
    expect(STATES.manyPeriods.periods).toHaveLength(5);
    // No id stands twice on a page that draws every state, but the one every held item shares.
    setViewport(...COMPACT);
    const ids = STATE_NAMES.flatMap((state) =>
      [draw(ALL[state]), ...draw(ALL[state]).querySelectorAll('[data-testid]')].map(
        (part) => part.getAttribute('data-testid') ?? '',
      ),
    ).filter((id) => id !== 'funding.under-review');
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(TEST_ID);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const inside = within(root);
      // The whole section is a region named by its heading.
      expect(screen.getByRole('region', { name: fixture.title }), state).toBe(root);
      expect(inside.getByRole('heading', { level: 2, name: fixture.title }), state).toBeDefined();
      // The method link is a link named by its words.
      const method = inside.getByRole('link', { name: fixture.method.label });
      expect(method.getAttribute('href'), state).toBe(fixture.method.href);
      if (fixture.periods.length >= 2 && fixture.periods.length <= 4) {
        // Two to four periods: cells side by side, each a radio named by its period.
        const group = inside.getByRole('radiogroup', { name: fixture.periodsLabel });
        const cells = within(group).getAllByRole('radio');
        expect(
          cells.map((cell) => cell.getAttribute('aria-label')),
          state,
        ).toEqual(fixture.periods.map((period) => period.label));
        expect(
          cells.map((cell) => cell.getAttribute('aria-checked')),
          state,
        ).toEqual(fixture.periods.map((period) => String(period.cycle === fixture.selectedCycle)));
        expect(inside.queryByRole('combobox'), state).toBeNull();
      } else if (fixture.periods.length >= 5) {
        // Five or more: a list that opens, named the same, showing the chosen period.
        const control = inside.getByRole('combobox', { name: fixture.periodsLabel });
        const chosen = fixture.periods.find((period) => period.cycle === fixture.selectedCycle);
        expect(within(control).getByText(chosen?.label ?? ''), state).toBeDefined();
        expect(inside.queryByRole('radiogroup'), state).toBeNull();
      } else {
        // One period or none: no control.
        expect(inside.queryByRole('radiogroup'), state).toBeNull();
        expect(inside.queryByRole('combobox'), state).toBeNull();
      }
      if (fixture.notShown !== null) {
        const link = inside.getByRole('link', { name: fixture.notShown.text });
        expect(link.getAttribute('href'), state).toBe(fixture.notShown.href);
      }
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const inside = within(root);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      // The parts take the ids they are given, and a period cell an id built on the control's.
      expect(inside.getByTestId(fixture.partTestIDs.method), state).toBeDefined();
      expect(inside.getByTestId(fixture.partTestIDs.footer), state).toBeDefined();
      if (fixture.periods.length >= 2 && fixture.periods.length <= 4) {
        for (const period of fixture.periods) {
          const cell = inside.getByTestId(`${fixture.partTestIDs.period}-${String(period.cycle)}`);
          expect(cell.getAttribute('role'), state).toBe('radio');
        }
      }
      // Everything a person can press carries an id.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    // With the ids the Funding page gives, the cells are the page's `funding.period-<cycle>`.
    const page = draw({
      ...STATES.covered,
      partTestIDs: {
        method: 'funding.method-link',
        period: 'funding.period',
        notShown: 'funding.not-shown',
        footer: 'funding.footer',
      },
      testID: 'funding.section',
    });
    for (const id of [
      'funding.method-link',
      'funding.period',
      'funding.period-2026',
      'funding.period-2024',
      'funding.not-shown',
      'funding.footer',
    ]) {
      expect(within(page).getByTestId(id), id).toBeDefined();
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // Under reduced motion a choice of period is a cut with no slide: the mark is on the new cell
    // at once, and nothing is in between.
    const onSelectCycle = vi.fn<(cycle: number) => void>();
    cleanup();
    renderWithProviders(<Held given={STATES.covered} onSelectCycle={onSelectCycle} />, {
      reducedMotion: true,
    });
    fireEvent.click(screen.getByTestId(`${STATES.covered.partTestIDs.period}-2024`));
    const root = screen.getByTestId(STATES.covered.testID);
    for (const part of root.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.transition).toBe('');
      expect(part.style.animationName).toBe('');
    }
    expect(
      screen.getByTestId(`${STATES.covered.partTestIDs.period}-2024`).getAttribute('aria-checked'),
    ).toBe('true');
    // Nothing moves by itself when the section is first drawn.
    const still = draw(STATES.covered);
    for (const part of still.querySelectorAll<HTMLElement>('*')) {
      expect(AT_REST).toContain(part.style.transform);
      expect(part.style.animationName).toBe('');
    }
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const inside = within(root);
      // The method link, each period cell and the list's control are pressed a target high.
      const controls = [
        inside.getByTestId(fixture.partTestIDs.method),
        ...inside.queryAllByRole('radio'),
        ...inside.queryAllByRole('combobox'),
      ];
      for (const control of controls) {
        expect(
          targetHeight(control),
          `${state} ${control.getAttribute('data-testid') ?? ''}`,
        ).toBeGreaterThanOrEqual(size.target);
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture, { textScale: 1.3 });
      // The words the section draws itself: not a button's label or a control's.
      const own = words(root).filter(
        (node) => node.closest('[aria-busy], [role="radio"], [role="combobox"]') === null,
      );
      for (const node of own) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      expect(parseFloat(within(root).getByText(fixture.footer).style.fontSize), state).toBeCloseTo(
        13 * 1.3,
      );
    }
  });

  it('choosing a period tells the caller, plays the selection haptic, says it and moves no focus', () => {
    setViewport(...COMPACT);
    freshClock();
    const onSelectCycle = vi.fn<(cycle: number) => void>();
    cleanup();
    renderWithProviders(<Held given={STATES.covered} onSelectCycle={onSelectCycle} />);
    const root = screen.getByTestId(STATES.covered.testID);
    const voice = voiceOf(root);
    // A polite status, hidden from the eye, that says nothing until a period is chosen.
    expect(voice.getAttribute('role')).toBe('status');
    expect(voice.style.overflow).toBe('hidden');
    expect(voice.textContent).toBe('');
    const focused = document.activeElement;

    fireEvent.click(screen.getByTestId(`${STATES.covered.partTestIDs.period}-2024`));
    expect(onSelectCycle).toHaveBeenCalledTimes(1);
    expect(onSelectCycle).toHaveBeenLastCalledWith(2024);
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    expect(voice.textContent).toBe('2023-24');
    // The focus stays where it was: it is not sent to the heading or into the period.
    expect(document.activeElement).toBe(focused);

    // The chosen cell pressed again is no choice.
    fireEvent.click(screen.getByTestId(`${STATES.covered.partTestIDs.period}-2024`));
    expect(onSelectCycle).toHaveBeenCalledTimes(1);
  });

  it('five periods open as a list, with the same haptic and the same status', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    clock += 60_000;
    vi.setSystemTime(clock);
    const onSelectCycle = vi.fn<(cycle: number) => void>();
    cleanup();
    renderWithProviders(<Held given={STATES.manyPeriods} onSelectCycle={onSelectCycle} />);
    const root = screen.getByTestId(STATES.manyPeriods.testID);
    const period = STATES.manyPeriods.partTestIDs.period;
    const control = screen.getByTestId(period);
    expect(within(control).getByText('2025-26')).toBeDefined();

    fireEvent.click(control);
    // On a phone the list is a sheet of radio rows, one for each period, newest first.
    const rows = within(screen.getByTestId(`${period}-sheet`)).getAllByRole('radio');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(
      STATES.manyPeriods.periods.map((each) => each.label),
    );
    fireEvent.click(screen.getByTestId(`${period}-options-2022`));
    expect(onSelectCycle).toHaveBeenCalledTimes(1);
    expect(onSelectCycle).toHaveBeenLastCalledWith(2022);
    // One haptic for the one choice.
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    expect(voiceOf(root).textContent).toBe('2021-22');
    act(() => {
      vi.advanceTimersByTime(Math.max(motion.duration.sheet, motion.duration.fade) + 100);
    });
    expect(screen.queryByTestId(`${period}-sheet`)).toBeNull();
    expect(within(control).getByText('2021-22')).toBeDefined();
  });

  it('no covered period: the one line and the footer, and nothing between them', () => {
    setViewport(...COMPACT);
    const root = draw(STATES.notCovered);
    expect(words(root).map((node) => node.textContent)).toEqual([
      'Funding',
      'How this is counted',
      'Funding for this office is not covered yet.',
      STATES.notCovered.footer,
    ]);
    // The method link is the only thing to press.
    expect(root.querySelectorAll(PRESSABLE)).toHaveLength(1);
    // A coverage line stands in place of the seat line, never beside it.
    const both = draw({ ...STATES.notCovered, seatLine: "This seat's next election is in 2030." });
    expect(within(both).queryByText("This seat's next election is in 2030.")).toBeNull();
  });

  it('has no total of its own', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const body = fixture.period === null ? null : within(root).getByTestId(fixture.period.testID);
      const allowed = new Set<string | null>([
        fixture.title,
        fixture.method.label,
        fixture.coverageLine,
        fixture.seatLine,
        fixture.periodsLabel,
        ...fixture.periods.map((period) => period.label),
        fixture.notShown?.text ?? null,
        fixture.footer,
        fixture.newerLines,
      ]);
      // Outside the period, every word is one the section was given.
      for (const node of words(root)) {
        if (body?.contains(node) === true) {
          continue;
        }
        expect(allowed.has(node.textContent), `${state}: ${node.textContent}`).toBe(true);
      }
      // Nothing is sticky, and there is no aside.
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(['sticky', 'fixed'], state).not.toContain(part.style.position);
      }
      expect(root.querySelectorAll('aside, [role="complementary"]'), state).toHaveLength(0);
    }
  });
});

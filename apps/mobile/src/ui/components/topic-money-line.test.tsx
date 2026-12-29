import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { TopicMoneyLine } from './topic-money-line';
import type { TopicMoneyLineProps } from './topic-money-line';
import { GROUND, PREVIEW, STATES } from './topic-money-line.fixtures';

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

const STATE_NAMES = [
  'names',
  'none',
  'noneUnchecked',
  'underReview',
  'noLink',
  'windowGap',
  'racePending',
] as const;

const ALL: Readonly<Record<StateName, TopicMoneyLineProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const OFFLINE = 'Needs a connection';
const CAPTION_LINE = typography.caption.style.lineHeight ?? 0;
/** A sum of money, as a sentence would write one. */
const CURRENCY = /[$€£]\s?\d|\d\s?(dollars|USD)\b/;
/** The floor a "none" sentence states: the one sum any line holds, and it is no contribution. */
const FLOOR = /\$200 or more/g;

afterEach(() => {
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one line in place of whatever was drawn before, and gives back everything it drew. */
function draw(
  props: TopicMoneyLineProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <TopicMoneyLine {...props} />;
  return renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  ).container;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement, drawn?: number): number {
  const frame = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return (drawn ?? parseFloat(frame?.style.minHeight ?? '0')) + slop;
}

/** A press and release of Escape, as a key press sends them to the page. */
function pressEscape(): void {
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
}

/** Lets an overlay finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(Math.max(motion.duration.sheet, motion.duration.fade) + 1);
  });
}

/** Whether the line itself can be pressed. */
function leads(fixture: TopicMoneyLineProps): boolean {
  return (
    !fixture.underReview &&
    (fixture.href !== null || fixture.onPress !== null || fixture.unchecked !== null)
  );
}

describe('TopicMoneyLine', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The sentence as given, its footer, then the controls: nothing else is written.
          expect(
            words(root).map((node) => node.textContent),
            name,
          ).toEqual([
            fixture.line,
            fixture.footer,
            ...(fixture.list === null ? [] : [fixture.list.label]),
            ...(fixture.report === null ? [] : [fixture.report.label]),
          ]);
          const footer = screen.getByText(fixture.footer);
          expect(parseFloat(footer.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(footer.style.color, name).toBe(written(color[theme].textSecondary));
          if (!fixture.underReview) {
            const line = screen.getByText(fixture.line);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
            // A name inside the sentence is plain text: no part of the line is set apart.
            expect(line.children, name).toHaveLength(0);
          }
          // What could not be checked stays closed until the line is pressed.
          expect(screen.queryByTestId(`${fixture.testID}-detail`), name).toBeNull();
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
      expect(fixture.testID, state).toBe(`gallery.topic-money-line-${kebab(state)}`);
      expect(fixture.onPress, state).toBeNull();
      expect(fixture.footer, state).toBe(STATES.names.footer);
    }
    // A line that names committees leads to those rows, and the list is a control of its own.
    expect(STATES.names.href).toContain('/funding?cycle=2026&committees=');
    expect(STATES.names.list.href).toBe('/how-we-count#topic-topic-a');
    // A "none" line leads to the list itself.
    expect(STATES.none.href).toBe(STATES.names.list.href);
    expect(STATES.none.list).toBeNull();
    // With committees that could not be checked, the line opens their names.
    expect(STATES.noneUnchecked.href).toBeNull();
    expect(STATES.noneUnchecked.unchecked.names).toHaveLength(4);
    expect(STATES.underReview.underReview).toBe(true);
    for (const state of ['underReview', 'noLink', 'windowGap', 'racePending'] as const) {
      expect(leads(ALL[state]), state).toBe(false);
      expect(ALL[state].list, state).toBeNull();
      expect(ALL[state].report, state).toBeNull();
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      if (fixture.underReview) {
        expect(within(root).getByRole('status').textContent, state).toBe(fixture.line);
        continue;
      }
      const line = screen.getByTestId(fixture.testID);
      if (fixture.href !== null) {
        // The whole sentence is one link, named by the sentence.
        expect(line.getAttribute('role'), state).toBe('link');
        expect(line.getAttribute('href'), state).toBe(fixture.href);
        expect(line.getAttribute('aria-label'), state).toBe(fixture.line);
        expect(line.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      } else if (fixture.unchecked !== null) {
        // The sentence opens what it names, and says that it is closed.
        expect(line.getAttribute('role'), state).toBe('button');
        expect(line.getAttribute('aria-expanded'), state).toBe('false');
        expect(line.getAttribute('aria-label'), state).toBe(fixture.line);
      } else {
        // A sentence that leads nowhere is text: no role, no mark after it.
        expect(line.getAttribute('role'), state).toBeNull();
        expect(root.querySelectorAll('svg'), state).toHaveLength(0);
      }
      if (fixture.list !== null) {
        const list = within(root).getByRole('link', { name: fixture.list.label });
        expect(list.getAttribute('href'), state).toBe(fixture.list.href);
      }
      if (fixture.report !== null) {
        expect(within(root).getByRole('button', { name: fixture.report.label }), state).toBe(
          screen.getByTestId(`${fixture.testID}-report`),
        );
      }
    }
    // The line's own press, where it is no link.
    const onPress = vi.fn();
    draw({ ...STATES.noLink, onPress });
    const pressed = screen.getByTestId(STATES.noLink.testID);
    expect(pressed.getAttribute('role')).toBe('link');
    fireEvent.click(pressed);
    expect(onPress).toHaveBeenCalledTimes(1);
    // For a reader with no session the report control is a link to the correction form.
    const signedOut = draw({
      ...STATES.names,
      report: { label: 'Report a problem with the correction form', href: '/support' },
    });
    expect(
      within(signedOut)
        .getByRole('link', { name: 'Report a problem with the correction form' })
        .getAttribute('href'),
    ).toBe('/support');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(screen.getByTestId(fixture.testID), state).toBeDefined();
      expect(screen.queryByTestId(`${fixture.testID}-list`) !== null, state).toBe(
        fixture.list !== null,
      );
      expect(screen.queryByTestId(`${fixture.testID}-report`) !== null, state).toBe(
        fixture.report !== null,
      );
      // Everything a person can press carries the line's id or one built on it.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id === fixture.testID || id.startsWith(`${fixture.testID}-`), state).toBe(true);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of root.querySelectorAll<HTMLElement>('*')) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // Under reduced motion the sheet of names fades and does not rise.
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const fixture = STATES.noneUnchecked;
    draw(fixture, { reducedMotion: true });
    fireEvent.click(screen.getByTestId(fixture.testID));
    const sheet = screen.getByTestId(`${fixture.testID}-detail`);
    expect(sheet.style.transform).toBe('');
    settle();
    expect(sheet.style.opacity).toBe('1');
    expect(sheet.style.transform).toBe('');
  });

  it('44-point targets', () => {
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        if (leads(fixture)) {
          // The line draws at least one line of text and is pressed past it, up to a target.
          expect(
            targetHeight(screen.getByTestId(fixture.testID), CAPTION_LINE),
            name,
          ).toBeGreaterThanOrEqual(size.target);
        }
        for (const part of ['list', 'report']) {
          const control = screen.queryByTestId(`${fixture.testID}-${part}`);
          if (control !== null) {
            expect(targetHeight(control), `${name} ${part}`).toBeGreaterThanOrEqual(size.target);
          }
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture, { textScale: 1.3 });
      // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
      for (const text of [fixture.line, fixture.footer]) {
        const node = within(root).getByText(text);
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      if (leads(fixture)) {
        expect(screen.getByTestId(fixture.testID).style.height, state).toBe('');
      }
    }
  });

  it('no amount', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // The component writes what it was given and adds no value of its own.
      const given = [
        fixture.line,
        fixture.footer,
        fixture.list?.label ?? '',
        fixture.report?.label ?? '',
      ].join('');
      expect(root.textContent, state).toBe(given);
      // No sum of money: the floor a "none" sentence states is the only one, and it was sent.
      const text = root.textContent.replace(FLOOR, '');
      expect(text, state).not.toMatch(CURRENCY);
      if (state !== 'none' && state !== 'noneUnchecked') {
        expect(root.textContent, state).not.toMatch(CURRENCY);
      }
      // No count of contributions, no figure set apart and nothing quoted.
      expect(text, state).not.toMatch(/\d+ (contributions?|gifts?|donations?)/);
      expect(
        root.querySelectorAll('[role="progressbar"], [role="meter"], img'),
        state,
      ).toHaveLength(0);
    }
  });

  it('the footer always follows', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme });
        const name = `${state} ${theme}`;
        // The footer is the very next words after the line, on the page and for a screen reader.
        const texts = words(root).map((node) => node.textContent);
        expect(texts.indexOf(fixture.footer), name).toBe(texts.indexOf(fixture.line) + 1);
        const line = within(root).getByText(fixture.line);
        const footer = within(root).getByText(fixture.footer);
        expect(
          line.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
          name,
        ).toBeTruthy();
        // It is read with the line: nothing hides it and nothing folds it away.
        expect(footer.closest('[aria-hidden="true"]'), name).toBeNull();
        expect(footer.closest(PRESSABLE), name).toBeNull();
      }
    }
  });

  it('unchecked names behind the tap', () => {
    vi.useFakeTimers();
    const fixture = STATES.noneUnchecked;
    const { unchecked } = fixture;
    const detail = `${fixture.testID}-detail`;
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const name = String(viewport[0]);
      draw(fixture);
      // Until the line is pressed no committee is named on the page.
      for (const committee of unchecked.names) {
        expect(screen.queryByText(committee), name).toBeNull();
      }
      expect(screen.queryByRole('dialog'), name).toBeNull();
      const line = screen.getByTestId(fixture.testID);
      act(() => {
        line.focus();
      });
      fireEvent.click(line);
      settle();
      const overlay = screen.getByTestId(detail);
      expect(screen.getByRole('dialog', { name: unchecked.title }), name).toBe(overlay);
      expect(line.getAttribute('aria-expanded'), name).toBe('true');
      // Each name on a line of its own, in the order given, as plain text.
      const named = unchecked.names.map((committee) => within(overlay).getByText(committee));
      for (const [index, node] of named.entries()) {
        expect(node.style.fontSize, name).toBe('16px');
        expect(node.closest(PRESSABLE), name).toBeNull();
        const next = named[index + 1];
        if (next !== undefined) {
          expect(
            node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBeTruthy();
        }
      }
      // The one way on is the topic's list.
      const links = within(overlay).getAllByRole('link');
      expect(links, name).toHaveLength(1);
      expect(links[0]?.getAttribute('href'), name).toBe(unchecked.list.href);
      expect(links[0], name).toBe(screen.getByTestId(`${fixture.testID}-detail-list`));
      // A sheet on a phone, and a popover by the line on a wider window.
      const phone = viewport === COMPACT;
      expect(screen.queryByTestId(`${detail}-scrim`) !== null, name).toBe(phone);
      expect(screen.queryByTestId(`${detail}-backdrop`) !== null, name).toBe(!phone);
      expect(overlay.contains(document.activeElement), name).toBe(true);
      // Escape closes it, and focus goes back to the line that opened it.
      pressEscape();
      settle();
      expect(screen.queryByTestId(detail), name).toBeNull();
      expect(line.getAttribute('aria-expanded'), name).toBe('false');
      expect(document.activeElement, name).toBe(line);
    }
  });

  it('held line has no tap', () => {
    for (const theme of ['light', 'dark'] as const) {
      // A held line sent with a link, a list and a control still draws the notice and the footer.
      const full: TopicMoneyLineProps = {
        ...STATES.names,
        line: 'Under review',
        underReview: true,
        testID: 'gallery.topic-money-line-under-review',
      };
      for (const fixture of [STATES.underReview, full]) {
        const root = draw(fixture, { theme });
        expect(
          words(root).map((node) => node.textContent),
          theme,
        ).toEqual(['Under review', fixture.footer]);
        expect(within(root).getByRole('status').textContent, theme).toBe('Under review');
        expect(root.querySelectorAll(PRESSABLE), theme).toHaveLength(0);
        expect(screen.queryByTestId(`${fixture.testID}-list`), theme).toBeNull();
        expect(screen.queryByTestId(`${fixture.testID}-report`), theme).toBeNull();
      }
    }
  });

  it('offline form is disabled', () => {
    const root = draw({ ...STATES.names, report: { label: OFFLINE, disabled: true } });
    const control = screen.getByTestId(`${STATES.names.testID}-report`);
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('href')).toBeNull();
    expect(control.textContent).toBe(OFFLINE);
    // Reading stays: the line still leads to the rows, and the list is still a link.
    expect(screen.getByTestId(STATES.names.testID).getAttribute('href')).toBe(STATES.names.href);
    expect(within(root).getByRole('link', { name: STATES.names.list.label })).toBeDefined();
  });
});

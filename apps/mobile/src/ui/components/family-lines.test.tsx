import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FamilyLines } from './family-lines';
import type { FamilyLinesProps } from './family-lines';
import { GROUND, PREVIEW, STATES } from './family-lines.fixtures';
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

const STATE_NAMES = [
  'oneDirection',
  'twoDirections',
  'withCategory',
  'tooFew',
  'oneOrTwo',
  'listedOnly',
  'sponsorship',
  'underReview',
  'withBody',
] as const;

const ALL: Readonly<Record<StateName, FamilyLinesProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const OFFLINE = 'Needs a connection';
const RULE_LABEL = 'How a vote is placed on this side';
const CAPTION_LINE = typography.caption.style.lineHeight ?? 0;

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

/** Renders one family in place of whatever was drawn before, and gives back its root. */
function draw(
  props: FamilyLinesProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <FamilyLines {...props} />;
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
  // The space that keeps two boxes' words apart in the page's text draws nothing.
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.textContent.trim() !== '',
  );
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

describe('FamilyLines', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The body's name where there is one, the sentences in the order given, then the control.
          expect(
            words(root).map((node) => node.textContent),
            name,
          ).toEqual([
            ...(fixture.body === null ? [] : [fixture.body]),
            ...(fixture.figure === null ? [] : [fixture.figure.text]),
            ...fixture.lines,
            ...(fixture.report === null ? [] : [fixture.report.label]),
          ]);
          if (fixture.body !== null) {
            // A body's name leads its counts.
            const body = screen.getByText(fixture.body);
            expect(parseFloat(body.style.fontSize), name).toBeCloseTo(14 * scale);
            expect(body.style.color, name).toBe(written(color[theme].text));
          }
          // Every sentence in the secondary caption, all alike.
          for (const text of fixture.underReview ? [] : fixture.lines) {
            const line = screen.getByText(text);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // The rule stays closed until its line is pressed.
          expect(screen.queryByTestId(`${fixture.testID}-side-rule-detail`), name).toBeNull();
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
      expect(fixture.testID, state).toBe(`gallery.family-lines-${kebab(state)}`);
      // The side rule points at the line that starts "Taken together".
      if (fixture.sideRule !== null) {
        expect(fixture.lines[fixture.sideRule.index], state).toMatch(/^Taken together: /);
      } else {
        expect(fixture.lines.join(' '), state).not.toContain('Taken together');
      }
    }
    expect(STATES.twoDirections.lines).toHaveLength(4);
    expect(STATES.withCategory.lines.at(-1)).toBe('Votes: mostly for fixture program A.');
    expect(STATES.withBody.lines.at(-1)).toBe('Votes: mostly against fixture program A.');
    expect(STATES.tooFew.lines.at(-1)).toBe('Too few counted votes for a category.');
    expect(STATES.underReview.underReview).toBe(true);
    expect(STATES.underReview.lines).toEqual(['Under review']);
    expect(STATES.withBody.body).toBe('Fixture House');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const side = fixture.sideRule === null ? null : fixture.lines[fixture.sideRule.index];
      // The name is the line, then what it opens: it holds the visible text.
      const rule = within(root).queryByRole('button', { name: `${side ?? ''} ${RULE_LABEL}` });
      expect(rule === null, state).toBe(fixture.sideRule === null);
      if (rule !== null && fixture.sideRule !== null) {
        // The side line is a button that says what it opens and that it is closed.
        expect(rule.getAttribute('aria-expanded'), state).toBe('false');
        expect(rule.textContent, state).toBe(fixture.lines[fixture.sideRule.index]);
        // Its mark is hidden: the name says what the line opens.
        expect(rule.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
      if (fixture.underReview) {
        expect(within(root).getByRole('status').textContent, state).toBe(fixture.lines[0]);
      }
      if (fixture.report !== null) {
        expect(within(root).getByRole('button', { name: fixture.report.label }), state).toBe(
          screen.getByTestId(`${fixture.testID}-report`),
        );
      }
    }
    // For a reader with no session the report control is a link to the correction form.
    const signedOut = draw({
      ...STATES.oneDirection,
      report: { label: 'Report a problem with the correction form', href: '/support' },
    });
    const form = within(signedOut).getByRole('link', {
      name: 'Report a problem with the correction form',
    });
    expect(form.getAttribute('href')).toBe('/support');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(screen.queryByTestId(`${fixture.testID}-side-rule`) !== null, state).toBe(
        fixture.sideRule !== null,
      );
      expect(screen.queryByTestId(`${fixture.testID}-report`) !== null, state).toBe(
        fixture.report !== null,
      );
      // Everything a person can press carries an id built on the family's.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id.startsWith(`${fixture.testID}-`), state).toBe(true);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // Under reduced motion the rule's sheet fades and does not rise.
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(STATES.oneDirection, { reducedMotion: true });
    fireEvent.click(screen.getByTestId(`${STATES.oneDirection.testID}-side-rule`));
    const sheet = screen.getByTestId(`${STATES.oneDirection.testID}-side-rule-detail`);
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
        // The side line draws one line of text and is pressed past it, up to a target's height.
        const rule = screen.queryByTestId(`${fixture.testID}-side-rule`);
        if (rule !== null) {
          expect(targetHeight(rule, CAPTION_LINE), name).toBeGreaterThanOrEqual(size.target);
        }
        const report = screen.queryByTestId(`${fixture.testID}-report`);
        if (report !== null) {
          expect(targetHeight(report), name).toBeGreaterThanOrEqual(size.target);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
      const sentences = words(root).filter(
        (node) => node.closest(`[data-testid="${ALL[state].testID}-report"]`) === null,
      );
      expect(sentences.length, state).toBeGreaterThanOrEqual(ALL[state].lines.length);
      for (const node of sentences) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      const rule = screen.queryByTestId(`${ALL[state].testID}-side-rule`);
      if (rule !== null) {
        expect(rule.style.height, state).toBe('');
      }
    }
  });

  it('offline form is disabled', () => {
    const root = draw({ ...STATES.oneDirection, report: { label: OFFLINE, disabled: true } });
    // The control keeps its id and says why it cannot be used; no press reaches anything.
    const control = screen.getByTestId(`${STATES.oneDirection.testID}-report`);
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('href')).toBeNull();
    expect(control.textContent).toBe(OFFLINE);
    fireEvent.click(control);
    expect(within(root).queryByRole('link')).toBeNull();
    // The sentences stay as they were, and the rule can still be read.
    expect(
      words(root)
        .map((node) => node.textContent)
        .slice(0, 1 + STATES.oneDirection.lines.length),
    ).toEqual([STATES.oneDirection.figure.text, ...STATES.oneDirection.lines]);
    expect(
      screen.getByTestId(`${STATES.oneDirection.testID}-side-rule`).getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  it('category is a sentence', () => {
    for (const theme of ['light', 'dark'] as const) {
      const styles: string[] = [];
      for (const state of ['withCategory', 'withBody', 'tooFew'] as const) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme });
        const category = screen.getByText(fixture.lines.at(-1) ?? '');
        // The last sentence, in the type and ink of the sentence before the side line.
        const first = screen.getByText(fixture.lines[0] ?? '');
        expect(category.style.cssText, state).toBe(first.style.cssText);
        expect(category.children, state).toHaveLength(0);
        expect(category.closest(PRESSABLE), state).toBeNull();
        expect(category.parentElement?.style.backgroundColor ?? '', state).toBe('');
        expect(category.parentElement?.style.borderColor ?? '', state).toBe('');
        styles.push(category.style.cssText);
        // No bar, no meter and no picture beside the side line's mark.
        expect(root.querySelectorAll('svg'), state).toHaveLength(1);
        expect(
          root.querySelectorAll('img, [role="progressbar"], [role="meter"]'),
          state,
        ).toHaveLength(0);
        // No color says for or against.
        const marks = [color[theme].success, color[theme].danger].map(written);
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(marks, state).not.toContain(part.style.color);
          expect(marks, state).not.toContain(part.style.backgroundColor);
          expect(marks, state).not.toContain(part.style.borderColor);
        }
      }
      // "Mostly for", "mostly against" and "too few" look alike.
      expect(new Set(styles).size, theme).toBe(1);
    }
  });

  it('the counts lead in one ink, whichever way they fall', () => {
    for (const theme of ['light', 'dark'] as const) {
      const inks = new Set<string>();
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme });
        const holder = within(root).queryByTestId(`${fixture.testID}-figure`);
        expect(holder !== null, state).toBe(fixture.figure !== null);
        if (holder === null || fixture.figure === null) continue;
        const figure = within(holder).getByText(fixture.figure.text);
        const track = holder.querySelector<HTMLElement>(
          '[aria-hidden="true"][style*="height: 4px"]',
        );
        const fill = track?.firstElementChild as HTMLElement;
        expect(track?.style.backgroundColor, state).toBe(written(color[theme].track));
        expect(parseFloat(fill.style.width), state).toBeCloseTo(fixture.figure.share * 100);
        inks.add(`${figure.style.cssText} ${fill.style.backgroundColor}`);
        expect(fill.style.backgroundColor, state).toBe(written(color[theme].text));
      }
      expect(inks.size, theme).toBe(1);
    }
  });

  it('side rule behind a tap', () => {
    vi.useFakeTimers();
    const fixture = STATES.oneDirection;
    const detail = `${fixture.testID}-side-rule-detail`;
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const name = String(viewport[0]);
      draw(fixture);
      // Until the line is pressed the rule is not on the page.
      expect(screen.queryByText(fixture.sideRule.text), name).toBeNull();
      expect(screen.queryByRole('dialog'), name).toBeNull();
      const row = screen.getByTestId(`${fixture.testID}-side-rule`);
      act(() => {
        row.focus();
      });
      fireEvent.click(row);
      settle();
      // It opens named by what the row said it opens, and holds the rule in body.
      const overlay = screen.getByTestId(detail);
      expect(screen.getByRole('dialog', { name: RULE_LABEL }), name).toBe(overlay);
      const rule = within(overlay).getByText(fixture.sideRule.text);
      expect(rule.style.fontSize, name).toBe('16px');
      expect(row.getAttribute('aria-expanded'), name).toBe('true');
      // A sheet on a phone, and a popover by the line on a wider window.
      const phone = viewport === COMPACT;
      expect(screen.queryByTestId(`${detail}-scrim`) !== null, name).toBe(phone);
      expect(screen.queryByTestId(`${detail}-backdrop`) !== null, name).toBe(!phone);
      expect(overlay.contains(document.activeElement), name).toBe(true);
      // Escape closes it, and focus goes back to the line that opened it.
      pressEscape();
      settle();
      expect(screen.queryByTestId(detail), name).toBeNull();
      expect(screen.queryByText(fixture.sideRule.text), name).toBeNull();
      expect(row.getAttribute('aria-expanded'), name).toBe('false');
      expect(document.activeElement, name).toBe(row);
    }
    // A family with no side line has nothing to open.
    setViewport(...COMPACT);
    draw(STATES.oneOrTwo);
    expect(screen.queryByTestId(`${STATES.oneOrTwo.testID}-side-rule`)).toBeNull();
    // A rule that points past the lines opens nothing either.
    draw({ ...fixture, sideRule: { ...fixture.sideRule, index: 9 } });
    expect(screen.queryByTestId(`${fixture.testID}-side-rule`)).toBeNull();
    expect(words(screen.getByTestId(fixture.testID)).map((node) => node.textContent)).toEqual([
      fixture.figure.text,
      ...fixture.lines,
      fixture.report.label,
    ]);
  });

  it('held family', () => {
    for (const theme of ['light', 'dark'] as const) {
      // A held family sent with a rule and a control still draws only the notice.
      const full: FamilyLinesProps = {
        ...STATES.oneDirection,
        lines: ['Under review'],
        sideRule: { index: 0, text: 'A rule', label: RULE_LABEL },
        underReview: true,
        testID: 'gallery.family-lines-under-review',
      };
      for (const fixture of [STATES.underReview, full]) {
        const root = draw(fixture, { theme });
        expect(root.textContent, theme).toBe('Under review');
        expect(words(root), theme).toHaveLength(1);
        expect(within(root).getByRole('status').textContent, theme).toBe('Under review');
        // No sentence, no rule to open and nothing to press.
        expect(root.querySelectorAll(PRESSABLE), theme).toHaveLength(0);
        expect(screen.queryByTestId(`${fixture.testID}-side-rule`), theme).toBeNull();
        expect(screen.queryByTestId(`${fixture.testID}-report`), theme).toBeNull();
      }
      // The body's name stays over the notice, so a reader knows whose lines are held.
      const named = draw({ ...STATES.underReview, body: 'Fixture House' }, { theme });
      expect(
        words(named).map((node) => node.textContent),
        theme,
      ).toEqual(['Fixture House', 'Under review']);
    }
  });
});

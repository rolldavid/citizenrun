import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, size, space } from '@/ui/tokens';

import { BasisSheet } from './basis-sheet';
import type { BasisSheetProps } from './basis-sheet';
import { GROUND, PREVIEW, STATES } from './basis-sheet.fixtures';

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
  'name',
  'ownStatement',
  'connectedOrg',
  'underReview',
  'loggedOut',
  'closed',
] as const;
/** The states that draw a sheet. */
const OPEN_STATES = STATE_NAMES.filter((state) => state !== 'closed');

const ALL: Readonly<Record<StateName, BasisSheetProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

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

/** Renders one sheet in place of whatever was drawn before, and gives back its frame. */
function draw(props: BasisSheetProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<BasisSheet {...props} />, options);
  return screen.getByTestId(props.testID);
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

/** The lines the sheet draws itself: not its title and not a button's label. */
function ownWords(frame: HTMLElement): HTMLElement[] {
  return [...frame.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.closest('[aria-busy], [role="heading"], [role="button"]') === null,
  );
}

describe('BasisSheet', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of OPEN_STATES) {
          const fixture = ALL[state];
          const frame = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          const inside = within(frame);
          // The committee names the sheet; the topic's name stands under it, in the label role.
          expect(inside.getByRole('heading', { name: fixture.title }), name).toBeDefined();
          const topic = inside.getByText(fixture.topic);
          expect(topic.style.fontSize, name).toBe('14px');
          expect(topic.style.color, name).toBe(written(color[theme].text));
          let last: Element = topic;
          if (fixture.underReview === null) {
            // The basis in body, then the day it was reviewed in the secondary meta line.
            for (const [words, sizeOf, tone] of [
              [fixture.basis, '16px', color[theme].text],
              [fixture.reviewedOn, '12px', color[theme].textSecondary],
            ] as const) {
              if (words === null) {
                throw new Error(`${name}: the fixture has no basis or no review date`);
              }
              const node = inside.getByText(words);
              expect(node.style.fontSize, name).toBe(sizeOf);
              expect(node.style.color, name).toBe(written(tone));
              expect(follows(last, node), name).toBe(true);
              last = node;
            }
          } else {
            const held = inside.getByRole('status');
            expect(held.textContent, name).toBe(fixture.underReview);
            expect(follows(last, held), name).toBe(true);
            last = held;
          }
          // Then the committee's page, and the report control at the foot.
          const page = inside.getByTestId(`${fixture.testID}-committee`);
          expect(follows(last, page), name).toBe(true);
          const control = inside.getByTestId(`${fixture.testID}-report`);
          expect(follows(page, control), name).toBe(true);
          // Nothing stands for the committee or the topic but words.
          expect(frame.querySelectorAll('img, canvas, iframe'), name).toHaveLength(0);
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
      expect(ALL[state].testID, state).toBe(`gallery.basis-sheet-${kebab(state)}`);
      expect(ALL[state].open, state).toBe(state !== 'closed');
      expect(ALL[state].committee.href, state).toMatch(/^\/committees\/C\d{8}$/);
    }
    // One state per kind of basis, a held placement, and a reader with no session.
    expect(STATES.name.basis).toContain('its name includes');
    expect(STATES.ownStatement.basis).toContain('its own description says');
    expect(STATES.connectedOrg.basis).toContain('as its connected organization');
    expect(STATES.underReview.basis).toBeNull();
    expect(STATES.underReview.reviewedOn).toBeNull();
    expect('href' in STATES.loggedOut.report).toBe(true);
    // The own statement quotes the longest quotation a basis may carry.
    const quote = /says: '(.*)' \(/u.exec(STATES.ownStatement.basis)?.[1] ?? '';
    expect(quote).toHaveLength(300);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of OPEN_STATES) {
        const fixture = ALL[state];
        const frame = draw(fixture);
        const name = `${state} ${String(viewport[0])}`;
        // A dialog named by the committee.
        expect(screen.getByRole('dialog', { name: fixture.title }), name).toBe(frame);
        expect(frame.getAttribute('aria-modal'), name).toBe('true');
        const inside = within(frame);
        // The committee's page is a link inside the app, named by the committee.
        const page = inside.getByRole('link', { name: fixture.committee.label });
        expect(page.getAttribute('href'), name).toBe(fixture.committee.href);
        expect(page.getAttribute('target'), name).toBeNull();
        // The report control is a button, or for a reader with no session a link to the form.
        if (fixture.report !== null && 'href' in fixture.report) {
          const form = inside.getByRole('link', { name: fixture.report.label });
          expect(form.getAttribute('href'), name).toBe(fixture.report.href);
        } else if (fixture.report !== null) {
          expect(inside.getByRole('button', { name: fixture.report.label }), name).toBeDefined();
        }
      }
    }
  });

  it('has a testID', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of OPEN_STATES) {
        const fixture = ALL[state];
        const frame = draw(fixture);
        const name = `${state} ${String(viewport[0])}`;
        expect(fixture.testID, name).toMatch(TEST_ID);
        expect(frame.getAttribute('data-testid'), name).toBe(fixture.testID);
        expect(within(frame).getByTestId(`${fixture.testID}-committee`), name).toBeDefined();
        expect(within(frame).getByTestId(`${fixture.testID}-report`), name).toBeDefined();
        // Everything a person can press carries an id built on the sheet's.
        for (const element of frame.querySelectorAll(PRESSABLE)) {
          const id = element.getAttribute('data-testid') ?? '';
          expect(id, name).toMatch(TEST_ID);
          expect(id.startsWith(`${fixture.testID}-`), name).toBe(true);
        }
      }
    }
    // The screen's own id gives the ids its journeys read.
    setViewport(...COMPACT);
    const named = draw({ ...STATES.name, testID: 'method.basis-sheet' });
    expect(within(named).getByTestId('method.basis-sheet-committee')).toBeDefined();
    expect(within(named).getByTestId('method.basis-sheet-report')).toBeDefined();
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // Under reduced motion the sheet fades and does not rise.
    cleanup();
    const view = renderWithProviders(<BasisSheet {...STATES.name} />, { reducedMotion: true });
    const frame = screen.getByTestId(STATES.name.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    view.rerender(<BasisSheet {...STATES.name} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<BasisSheet {...STATES.name} />);
    expect(screen.getByTestId(STATES.name.testID).style.transform).toContain('translateY');
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    for (const state of OPEN_STATES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      const inside = within(frame);
      // The small button at the foot is pressed past its drawing, up to a target's height.
      const control = inside.getByTestId(`${fixture.testID}-report`);
      expect(targetHeight(control), state).toBeGreaterThanOrEqual(size.target);
      // The committee's link is a target high, all of it inside the link.
      const room = inside
        .getByTestId(`${fixture.testID}-committee`)
        .querySelector<HTMLElement>('[style*="min-height"]');
      expect(room?.style.minHeight, state).toBe(`${String(size.target)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(360, 740);
    const fixture = STATES.ownStatement;
    const frame = draw(fixture, { textScale: 1.3 });
    // The longest quotation is drawn whole: no line of the sheet is cut or clamped.
    const basis = within(frame).getByText(fixture.basis);
    expect(parseFloat(basis.style.fontSize)).toBeCloseTo(16 * 1.3);
    expect(basis.textContent).toBe(fixture.basis);
    const own = ownWords(frame);
    expect(own.length).toBeGreaterThanOrEqual(4);
    for (const node of own) {
      expect(node.style.height).toBe('');
      expect(node.style.maxHeight).toBe('');
      expect(node.style.overflow).not.toBe('hidden');
      expect(node.style.cssText).not.toContain('line-clamp');
      expect(node.style.textOverflow).toBe('');
    }
  });

  it('under review hides the basis', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.underReview);
    expect(within(frame).getByRole('status').textContent).toBe('Under review');
    expect(frame.textContent).not.toContain("On this topic's list");
    expect(frame.textContent).not.toContain('Reviewed');
    // Even when a caller passes a basis and a review date with the held line, neither is drawn.
    const both = draw({
      ...STATES.underReview,
      basis: STATES.name.basis,
      reviewedOn: STATES.name.reviewedOn,
    });
    expect(within(both).getByRole('status')).toBeDefined();
    expect(both.textContent).not.toContain(STATES.name.basis);
    expect(both.textContent).not.toContain(STATES.name.reviewedOn);
    // The committee stays named, with the way to its page.
    expect(within(both).getByTestId(`${STATES.underReview.testID}-committee`).textContent).toBe(
      STATES.underReview.committee.label,
    );
  });

  it('logged out is a link', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({ ...STATES.loggedOut, onClose });
    const control = within(frame).getByTestId(`${STATES.loggedOut.testID}-report`);
    expect(control.getAttribute('role')).toBe('link');
    expect(control.getAttribute('href')).toBe(STATES.loggedOut.report.href);
    expect(control.textContent).toBe('Report a problem with the correction form');
    expect(within(frame).queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });

  it('offline form is disabled', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({
      ...STATES.name,
      onClose,
      report: { label: 'Needs a connection', disabled: true },
    });
    // The control keeps its id, says why it cannot be used, and takes no press.
    const control = within(frame).getByTestId(`${STATES.name.testID}-report`);
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('href')).toBeNull();
    expect(control.textContent).toBe('Needs a connection');
    expect(() => {
      fireEvent.click(control);
    }).not.toThrow();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the report control reaches the caller, and no control draws no foot', () => {
    setViewport(...COMPACT);
    const onReport = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.name, onClose, report: { label: 'Report a problem', onPress: onReport } });
    // Its words stand on the edge of the words above them, not a button's side room further in.
    const row = screen
      .getByTestId(`${STATES.name.testID}-report`)
      .closest<HTMLElement>('[style*="margin"]');
    expect(row?.style.marginLeft).toBe(`${String(-(space.x2 + rule.hairline))}px`);
    fireEvent.click(screen.getByTestId(`${STATES.name.testID}-report`));
    expect(onReport).toHaveBeenCalledTimes(1);
    // The sheet closes nothing itself: its caller decides what a report does to it.
    expect(onClose).not.toHaveBeenCalled();
    const bare = draw({ ...STATES.name, report: null });
    expect(within(bare).queryByTestId(`${STATES.name.testID}-report`)).toBeNull();
  });

  it('closed draws nothing', () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(<BasisSheet {...STATES.closed} />);
    expect(screen.queryByTestId(STATES.closed.testID)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(STATES.closed.basis)).toBeNull();
  });
});

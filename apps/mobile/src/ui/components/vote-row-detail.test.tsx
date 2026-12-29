import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, size, space } from '@/ui/tokens';

import { VoteRowDetail } from './vote-row-detail';
import type { VoteRowDetailProps } from './vote-row-detail';
import { GROUND, PREVIEW, STATES } from './vote-row-detail.fixtures';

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

const STATE_NAMES = ['full'] as const;

const ALL: Readonly<Record<StateName, VoteRowDetailProps>> = STATES;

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

/** Renders one detail in place of whatever was drawn before, and gives back its frame. */
function draw(props: VoteRowDetailProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<VoteRowDetail {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** Keeps the test page where it is while `press` follows links: the page under test has nowhere to go. */
function withoutLeaving(press: () => void): void {
  const stay = (event: Event): void => {
    event.preventDefault();
  };
  window.addEventListener('click', stay, true);
  press();
  window.removeEventListener('click', stay, true);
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

describe('VoteRowDetail', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const frame = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          const inside = within(frame);
          // The measure's identifier names the sheet.
          const heading = inside.getByRole('heading', { name: fixture.title });
          let last: Element = heading;
          // Then the links in the order given, and the share at the foot.
          for (const link of fixture.links) {
            const drawn = inside.getByTestId(`${fixture.testID}-${link.id}`);
            expect(follows(last, drawn), name).toBe(true);
            last = drawn;
          }
          // Nothing on it says how the row was made, and nothing asks for a report.
          expect(frame.textContent, name).not.toMatch(/AI model|checked|report a problem/i);
          expect(follows(last, inside.getByTestId(`${fixture.testID}-share`)), name).toBe(true);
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
      expect(ALL[state].testID, state).toBe(`gallery.vote-row-detail-${kebab(state)}`);
      expect(ALL[state].open, state).toBe(true);
      // The official page, then the measure's page.
      expect(
        ALL[state].links.map((link) => link.id),
        state,
      ).toEqual(['source', 'measure']);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const frame = draw(fixture);
        const name = `${state} ${String(viewport[0])}`;
        // A dialog named by the measure's identifier.
        expect(screen.getByRole('dialog', { name: fixture.title }), name).toBe(frame);
        expect(frame.getAttribute('aria-modal'), name).toBe('true');
        const inside = within(frame);
        for (const link of fixture.links) {
          if (link.url !== null) {
            // The official page says what it opens and that it opens outside the app.
            const anchor = inside.getByRole('link', {
              name: `${link.label}, opens in your browser`,
            });
            expect(anchor.getAttribute('href'), name).toBe(link.url);
            expect(anchor.getAttribute('rel'), name).toBe('noopener noreferrer nofollow');
          } else {
            // The measure's page is a page of the app.
            const page = inside.getByRole('link', { name: link.label });
            expect(page.getAttribute('href'), name).toBe(link.href);
            expect(page.getAttribute('target'), name).toBeNull();
          }
        }
        expect(inside.getByRole('button', { name: 'Copy link' }), name).toBeDefined();
      }
    }
  });

  it('has a testID', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const frame = draw(fixture);
        const name = `${state} ${String(viewport[0])}`;
        expect(fixture.testID, name).toMatch(TEST_ID);
        expect(frame.getAttribute('data-testid'), name).toBe(fixture.testID);
        // Everything a person can press carries an id built on the sheet's.
        for (const element of frame.querySelectorAll(PRESSABLE)) {
          const id = element.getAttribute('data-testid') ?? '';
          expect(id, name).toMatch(TEST_ID);
          expect(id.startsWith(`${fixture.testID}-`), name).toBe(true);
        }
      }
    }
  });

  it('the frame of its main share stands on the edge of the words, where the quiet ones move out to it', () => {
    const share = { label: 'Share', onPress: vi.fn<() => void>(), main: true };
    draw({ ...STATES.full, share });
    const framed = screen
      .getByTestId(`${STATES.full.testID}-share`)
      .closest<HTMLElement>('[style*="margin"]');
    const inset = `${String(space.x2 + rule.hairline)}px`;
    expect(framed?.style.marginLeft).toBe(inset);
    expect(framed?.parentElement?.style.marginLeft).toBe(`-${inset}`);
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // Under reduced motion the sheet fades and does not rise.
    cleanup();
    const view = renderWithProviders(<VoteRowDetail {...STATES.full} />, {
      reducedMotion: true,
    });
    const frame = screen.getByTestId(STATES.full.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    view.rerender(<VoteRowDetail {...STATES.full} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<VoteRowDetail {...STATES.full} />);
    expect(screen.getByTestId(STATES.full.testID).style.transform).toContain('translateY');
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      const inside = within(frame);
      // The small button at the foot is pressed past its drawing, up to a target's height.
      expect(
        targetHeight(inside.getByTestId(`${fixture.testID}-share`)),
        state,
      ).toBeGreaterThanOrEqual(size.target);
      for (const link of fixture.links) {
        const drawn = inside.getByTestId(`${fixture.testID}-${link.id}`);
        if (link.url === null) {
          // The measure's page is a full row.
          expect(targetHeight(drawn), state).toBeGreaterThanOrEqual(size.target);
        } else {
          // The official page keeps a target's height to itself.
          const room = drawn.closest<HTMLElement>('[style*="min-height"]');
          expect(room?.style.minHeight, state).toBe(`${String(size.target)}px`);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture, { textScale: 1.3 });
      const inside = within(frame);
      // Every label wraps and grows: nothing cuts it.
      for (const { label } of fixture.links) {
        const node = inside.getByText(label);
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('closed draws nothing', () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(<VoteRowDetail {...STATES.full} open={false} />);
    expect(screen.queryByTestId(STATES.full.testID)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the share reaches the caller, and without one the sheet has no foot', () => {
    setViewport(...COMPACT);
    const onShare = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.full, onClose, share: { label: 'Copy link', onPress: onShare } });
    // Its words stand on the edge of the words above them, not a button's side room further in.
    const row = screen
      .getByTestId(`${STATES.full.testID}-share`)
      .closest<HTMLElement>('[style*="margin"]');
    expect(row?.style.marginLeft).toBe(`${String(-(space.x2 + rule.hairline))}px`);
    fireEvent.click(screen.getByTestId(`${STATES.full.testID}-share`));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    const bare = draw({ ...STATES.full, share: null });
    expect(within(bare).queryByTestId(`${STATES.full.testID}-share`)).toBeNull();
    expect(within(bare).queryByRole('button', { name: 'Copy link' })).toBeNull();
  });

  it("following the measure's page closes the sheet", () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.full, onClose });
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId(`${STATES.full.testID}-measure`));
      expect(onClose).toHaveBeenCalledTimes(1);
      // The official page leaves the sheet as it is.
      fireEvent.click(screen.getByTestId(`${STATES.full.testID}-source`));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('lists no member, holds no picture and reads nothing from a link', () => {
    setViewport(...COMPACT);
    const fetched = vi.spyOn(globalThis, 'fetch');
    for (const state of STATE_NAMES) {
      const frame = draw(ALL[state]);
      expect(frame.querySelectorAll('img, iframe, canvas'), state).toHaveLength(0);
      // No vote and no count is repeated here: the sheet leads to the vote's own pages.
      expect(frame.textContent, state).not.toMatch(/Voted|\d+ yes|\d+ no/);
    }
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});

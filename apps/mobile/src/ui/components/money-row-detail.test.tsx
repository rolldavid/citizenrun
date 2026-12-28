import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, size, space } from '@/ui/tokens';

import { MoneyRowDetail } from './money-row-detail';
import type { MoneyRowDetailProps } from './money-row-detail';
import { GROUND, PREVIEW, STATES } from './money-row-detail.fixtures';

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

const STATE_NAMES = ['raw', 'bulk', 'smallGroup', 'noPage', 'loggedOut'] as const;

const ALL: Readonly<Record<StateName, MoneyRowDetailProps>> = STATES;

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
function draw(props: MoneyRowDetailProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MoneyRowDetail {...props} />, options);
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

/** The lines the detail draws itself: not the sheet's title, a button's label or the page row's. */
function ownWords(frame: HTMLElement, props: MoneyRowDetailProps): HTMLElement[] {
  return [...frame.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) =>
      node.closest('[aria-busy], [role="heading"]') === null &&
      node.closest(`[data-testid="${props.testID}-committee"]`) === null,
  );
}

describe('MoneyRowDetail', () => {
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
          // The committee names the sheet; the row's sentence is repeated in body.
          expect(inside.getByRole('heading', { name: fixture.title }), name).toBeDefined();
          const line = inside.getByText(fixture.line);
          expect(line.style.fontSize, name).toBe('16px');
          expect(line.style.color, name).toBe(written(color[theme].text));
          // The name as filed stands over the sentence, in the secondary meta line.
          if (fixture.nameAsFiled !== null) {
            const filed = inside.getByText(fixture.nameAsFiled.label);
            expect(filed.style.fontSize, name).toBe('12px');
            expect(filed.style.color, name).toBe(written(color[theme].textSecondary));
            expect(follows(filed, line), name).toBe(true);
          }
          // The dated lines follow the sentence, each a secondary caption.
          let last: Element = line;
          for (const dated of [fixture.filerAsOf, fixture.through]) {
            if (dated === null) {
              continue;
            }
            const node = inside.getByText(dated);
            expect(node.style.fontSize, name).toBe('13px');
            expect(node.style.color, name).toBe(written(color[theme].textSecondary));
            expect(follows(last, node), name).toBe(true);
            last = node;
          }
          // Then the links, the committee's page, and the controls at the foot.
          const links = fixture.links.links.map((_, index) =>
            inside.getByTestId(`${fixture.testID}-link-${String(index)}`),
          );
          expect(links, name).toHaveLength(fixture.links.links.length);
          for (const link of links) {
            expect(follows(last, link), name).toBe(true);
            last = link;
          }
          const page = inside.queryByTestId(`${fixture.testID}-committee`);
          expect(page === null, name).toBe(fixture.committee === null);
          if (page !== null) {
            expect(follows(last, page), name).toBe(true);
            last = page;
          }
          for (const part of ['report', 'share']) {
            const control = inside.getByTestId(`${fixture.testID}-${part}`);
            expect(follows(last, control), name).toBe(true);
          }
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
      expect(ALL[state].testID, state).toBe(`gallery.money-row-detail-${kebab(state)}`);
      expect(ALL[state].links.testID, state).toBe(`${ALL[state].testID}-link`);
      expect(ALL[state].open, state).toBe(true);
    }
    // Read from the committee's own filings: no dated itemisation line. Built from bulk data: one.
    expect(STATES.raw.filerAsOf).toBeNull();
    expect(STATES.bulk.filerAsOf).not.toBeNull();
    // A small group has one link, to the committee's page on the FEC's site.
    expect(STATES.smallGroup.links.links).toHaveLength(1);
    expect(STATES.smallGroup.links.links[0].url).toBe(
      'https://www.fec.gov/data/committee/C00000001/',
    );
    expect(STATES.smallGroup.line).not.toMatch(/\$/);
    expect(STATES.noPage.committee).toBeNull();
    expect('href' in STATES.loggedOut.report).toBe(true);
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
        // A dialog named by the committee.
        expect(screen.getByRole('dialog', { name: fixture.title }), name).toBe(frame);
        expect(frame.getAttribute('aria-modal'), name).toBe('true');
        const inside = within(frame);
        // Each link says what it opens and that it opens outside the app.
        for (const link of fixture.links.links) {
          const anchor = inside.getByRole('link', {
            name: `${link.label}, opens in your browser`,
          });
          expect(anchor.getAttribute('href'), name).toBe(link.url);
          expect(anchor.getAttribute('rel'), name).toBe('noopener noreferrer nofollow');
        }
        if (fixture.committee !== null) {
          const page = inside.getByRole('link', { name: fixture.committee.label });
          expect(page.getAttribute('href'), name).toBe(fixture.committee.href);
          expect(page.getAttribute('target'), name).toBeNull();
        }
        // The report control is a button, or for a reader with no session a link to the form.
        if (fixture.report !== null && 'href' in fixture.report) {
          const form = inside.getByRole('link', { name: fixture.report.label });
          expect(form.getAttribute('href'), name).toBe(fixture.report.href);
        } else if (fixture.report !== null) {
          expect(inside.getByRole('button', { name: fixture.report.label }), name).toBeDefined();
        }
        if (fixture.share !== null) {
          expect(inside.getByRole('button', { name: fixture.share.label }), name).toBeDefined();
        }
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

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // Under reduced motion the sheet fades and does not rise.
    cleanup();
    const view = renderWithProviders(<MoneyRowDetail {...STATES.raw} />, { reducedMotion: true });
    const frame = screen.getByTestId(STATES.raw.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    view.rerender(<MoneyRowDetail {...STATES.raw} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<MoneyRowDetail {...STATES.raw} />);
    expect(screen.getByTestId(STATES.raw.testID).style.transform).toContain('translateY');
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      const inside = within(frame);
      // The small buttons at the foot are pressed past their drawing, up to a target's height.
      for (const part of ['report', 'share']) {
        const control = inside.getByTestId(`${fixture.testID}-${part}`);
        expect(targetHeight(control), `${state} ${part}`).toBeGreaterThanOrEqual(size.target);
      }
      // The committee's page is a full row, and each link keeps a target's height to itself.
      const page = inside.queryByTestId(`${fixture.testID}-committee`);
      if (page !== null) {
        expect(targetHeight(page), state).toBeGreaterThanOrEqual(size.target);
      }
      fixture.links.links.forEach((_, index) => {
        const room = inside
          .getByTestId(`${fixture.testID}-link-${String(index)}`)
          .closest<HTMLElement>('[style*="min-height"]');
        expect(room?.style.minHeight, state).toBe(`${String(size.target)}px`);
      });
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture, { textScale: 1.3 });
      const own = ownWords(frame, fixture);
      expect(own.length, state).toBeGreaterThanOrEqual(2);
      for (const node of own) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      expect(parseFloat(within(frame).getByText(fixture.line).style.fontSize), state).toBeCloseTo(
        16 * 1.3,
      );
    }
  });

  it('name as filed one tap away', () => {
    setViewport(...COMPACT);
    // Where the name as filed differs from the display name, the sheet words it once.
    const raw = draw(STATES.raw);
    expect(within(raw).getByText(STATES.raw.nameAsFiled.label)).toBeDefined();
    expect(raw.textContent.split(STATES.raw.nameAsFiled.text)).toHaveLength(2);
    // Where they are equal, nothing is drawn for it.
    const bulk = draw(STATES.bulk);
    expect(bulk.textContent).not.toContain('Name as filed');
  });

  it('closed draws nothing', () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(<MoneyRowDetail {...STATES.raw} open={false} />);
    expect(screen.queryByTestId(STATES.raw.testID)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(STATES.raw.line)).toBeNull();
  });

  it('the controls at the foot reach the caller', () => {
    setViewport(...COMPACT);
    const onReport = vi.fn<() => void>();
    const onShare = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({
      ...STATES.raw,
      onClose,
      report: { label: 'Report a problem', onPress: onReport },
      share: { label: 'Copy link', onPress: onShare },
    });
    // Its words stand on the edge of the words above them, not a button's side room further in.
    const row = screen
      .getByTestId(`${STATES.raw.testID}-report`)
      .closest<HTMLElement>('[style*="margin"]');
    expect(row?.style.marginLeft).toBe(`${String(-(space.x2 + rule.hairline))}px`);
    fireEvent.click(screen.getByTestId(`${STATES.raw.testID}-report`));
    expect(onReport).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${STATES.raw.testID}-share`));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // With neither control the sheet has no foot.
    const bare = draw({ ...STATES.raw, report: null, share: null });
    expect(within(bare).queryByTestId(`${STATES.raw.testID}-report`)).toBeNull();
    expect(within(bare).queryByTestId(`${STATES.raw.testID}-share`)).toBeNull();
  });

  it('offline form is disabled', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({
      ...STATES.raw,
      onClose,
      report: { label: 'Needs a connection', disabled: true },
    });
    // The control keeps its id, says why it cannot be used, and takes no press.
    const control = within(frame).getByTestId(`${STATES.raw.testID}-report`);
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('href')).toBeNull();
    expect(control.textContent).toBe('Needs a connection');
    fireEvent.click(control);
    expect(onClose).not.toHaveBeenCalled();
    // The row's own link is still shared.
    expect(
      within(frame).getByTestId(`${STATES.raw.testID}-share`).getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  it('following the committee page or the correction form closes the sheet', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.loggedOut, onClose });
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-committee`));
      expect(onClose).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-report`));
      expect(onClose).toHaveBeenCalledTimes(2);
      // An outside link leaves the sheet as it is.
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-link-0`));
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  it('holds no picture and reads nothing from a link', () => {
    setViewport(...COMPACT);
    const fetched = vi.spyOn(globalThis, 'fetch');
    const onOpen = vi.fn<(url: string) => void>();
    for (const state of STATE_NAMES) {
      const frame = draw({ ...ALL[state], links: { ...ALL[state].links, onOpen } });
      expect(frame.querySelectorAll('img, iframe, canvas'), state).toHaveLength(0);
    }
    expect(fetched).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});

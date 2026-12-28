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

const STATE_NAMES = ['tagged', 'audited', 'noLabel', 'workedOut', 'loggedOut'] as const;

const ALL: Readonly<Record<StateName, VoteRowDetailProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
const OFFLINE = 'Needs a connection';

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
          // The quote in body with where it is from under it, in the secondary meta line.
          const block = inside.queryByTestId(`${fixture.testID}-quote`);
          expect(block === null, name).toBe(fixture.quote === null);
          if (fixture.quote !== null) {
            const quote = inside.getByText(fixture.quote.text);
            expect(quote.style.fontSize, name).toBe('16px');
            expect(quote.style.color, name).toBe(written(color[theme].text));
            const source = inside.getByText(fixture.quote.source);
            expect(source.style.fontSize, name).toBe('12px');
            expect(source.style.color, name).toBe(written(color[theme].textSecondary));
            expect(follows(last, quote), name).toBe(true);
            expect(follows(quote, source), name).toBe(true);
            last = source;
          }
          // The line that says a model made the label, then whether a person has checked it.
          if (fixture.confidenceLine !== null) {
            const line = inside.getByText(fixture.confidenceLine);
            expect(line.style.fontSize, name).toBe('12px');
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
            expect(follows(last, line), name).toBe(true);
            last = line;
          }
          if (fixture.labelStatus !== null) {
            const status = inside.getByText(fixture.labelStatus);
            expect(status.style.fontSize, name).toBe('13px');
            expect(follows(last, status), name).toBe(true);
            last = status;
          }
          // Then the links in the order given, and the controls at the foot.
          for (const link of fixture.links) {
            const drawn = inside.getByTestId(`${fixture.testID}-${link.id}`);
            expect(follows(last, drawn), name).toBe(true);
            last = drawn;
          }
          for (const report of fixture.reports) {
            const control = inside.getByTestId(`${fixture.testID}-${report.id}`);
            expect(follows(last, control), name).toBe(true);
            last = control;
          }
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
    expect(STATES.tagged.labelStatus).not.toBe(STATES.audited.labelStatus);
    // A row with no label has no quote, no model line, no status and nothing of a label to report.
    expect(STATES.noLabel.quote).toBeNull();
    expect(STATES.workedOut.quote).toBeNull();
    expect(STATES.noLabel.confidenceLine).toBeNull();
    expect(STATES.noLabel.labelStatus).toBeNull();
    expect(STATES.noLabel.reports.map((report) => report.id)).toEqual(['report-vote']);
    expect(STATES.tagged.reports.map((report) => report.id)).toEqual([
      'report-vote',
      'report-label',
    ]);
    // A reader with no session has one link to the correction form.
    expect(STATES.loggedOut.reports).toHaveLength(1);
    expect('href' in STATES.loggedOut.reports[0]).toBe(true);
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
        // A report control is a button, or for a reader with no session a link to the form.
        for (const report of fixture.reports) {
          if ('href' in report) {
            const form = inside.getByRole('link', { name: report.label });
            expect(form.getAttribute('href'), name).toBe(report.href);
          } else {
            expect(inside.getByRole('button', { name: report.label }), name).toBeDefined();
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
    draw({ ...STATES.tagged, share });
    const framed = screen
      .getByTestId(`${STATES.tagged.testID}-share`)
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
    const view = renderWithProviders(<VoteRowDetail {...STATES.tagged} />, {
      reducedMotion: true,
    });
    const frame = screen.getByTestId(STATES.tagged.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    view.rerender(<VoteRowDetail {...STATES.tagged} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<VoteRowDetail {...STATES.tagged} />);
    expect(screen.getByTestId(STATES.tagged.testID).style.transform).toContain('translateY');
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      const inside = within(frame);
      // The small buttons at the foot are pressed past their drawing, up to a target's height.
      for (const part of [...fixture.reports.map((report) => report.id), 'share']) {
        const control = inside.getByTestId(`${fixture.testID}-${part}`);
        expect(targetHeight(control), `${state} ${part}`).toBeGreaterThanOrEqual(size.target);
      }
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
      // The quote, its source, the model line and the status wrap and grow: nothing cuts them.
      const own = [
        fixture.quote?.text,
        fixture.quote?.source,
        fixture.confidenceLine,
        fixture.labelStatus,
      ].flatMap((text) => (typeof text === 'string' ? [inside.getByText(text)] : []));
      for (const node of own) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      if (fixture.quote !== null) {
        expect(parseFloat(inside.getByText(fixture.quote.text).style.fontSize), state).toBeCloseTo(
          16 * 1.3,
        );
      }
    }
  });

  it('offline form is disabled', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({
      ...STATES.tagged,
      onClose,
      reports: [
        { id: 'report-vote', label: OFFLINE, disabled: true },
        { id: 'report-label', label: OFFLINE, disabled: true },
      ],
    });
    const inside = within(frame);
    for (const id of ['report-vote', 'report-label']) {
      // The control keeps its id and says why it cannot be used; no press reaches anything.
      const control = inside.getByTestId(`${STATES.tagged.testID}-${id}`);
      expect(control.getAttribute('role'), id).toBe('button');
      expect(control.getAttribute('aria-disabled'), id).toBe('true');
      expect(control.getAttribute('href'), id).toBeNull();
      expect(control.textContent, id).toBe(OFFLINE);
      fireEvent.click(control);
    }
    expect(onClose).not.toHaveBeenCalled();
    // The row's own link is still shared: it needs no connection to be copied.
    expect(
      inside.getByTestId(`${STATES.tagged.testID}-share`).getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  it('a row with no label shows the links only', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.noLabel);
    const inside = within(frame);
    expect(inside.queryByTestId(`${STATES.noLabel.testID}-quote`)).toBeNull();
    expect(frame.textContent).not.toContain('AI model');
    expect(frame.textContent).not.toContain('checked');
    expect(inside.getByTestId(`${STATES.noLabel.testID}-source`)).toBeDefined();
    expect(inside.getByTestId(`${STATES.noLabel.testID}-measure`)).toBeDefined();
    // Nothing of a label is offered to report.
    expect(inside.queryByTestId(`${STATES.noLabel.testID}-report-label`)).toBeNull();
    expect(inside.getByTestId(`${STATES.noLabel.testID}-report-vote`)).toBeDefined();
  });

  it('closed draws nothing', () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(<VoteRowDetail {...STATES.tagged} open={false} />);
    expect(screen.queryByTestId(STATES.tagged.testID)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(STATES.tagged.quote.text)).toBeNull();
  });

  it('the controls at the foot reach the caller', () => {
    setViewport(...COMPACT);
    const onVote = vi.fn<() => void>();
    const onLabel = vi.fn<() => void>();
    const onShare = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({
      ...STATES.tagged,
      onClose,
      reports: [
        { id: 'report-vote', label: 'This vote is recorded wrongly', onPress: onVote },
        {
          id: 'report-label',
          label: 'The topic or direction of this measure is wrong',
          onPress: onLabel,
        },
      ],
      share: { label: 'Copy link', onPress: onShare },
    });
    // Its words stand on the edge of the words above them, not a button's side room further in.
    const row = screen
      .getByTestId(`${STATES.tagged.testID}-report-vote`)
      .closest<HTMLElement>('[style*="margin"]');
    expect(row?.style.marginLeft).toBe(`${String(-(space.x2 + rule.hairline))}px`);
    fireEvent.click(screen.getByTestId(`${STATES.tagged.testID}-report-vote`));
    expect(onVote).toHaveBeenCalledTimes(1);
    expect(onLabel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${STATES.tagged.testID}-report-label`));
    expect(onLabel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${STATES.tagged.testID}-share`));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // With neither a report nor a share the sheet has no foot.
    const bare = draw({ ...STATES.tagged, reports: [], share: null });
    expect(within(bare).queryByTestId(`${STATES.tagged.testID}-report-vote`)).toBeNull();
    expect(within(bare).queryByTestId(`${STATES.tagged.testID}-share`)).toBeNull();
  });

  it("following the measure's page or the correction form closes the sheet", () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.loggedOut, onClose });
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-measure`));
      expect(onClose).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-report-vote`));
      expect(onClose).toHaveBeenCalledTimes(2);
      // The official page leaves the sheet as it is.
      fireEvent.click(screen.getByTestId(`${STATES.loggedOut.testID}-source`));
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  it('lists no member, holds no picture and reads nothing from a link', () => {
    setViewport(...COMPACT);
    const fetched = vi.spyOn(globalThis, 'fetch');
    const onOpen = vi.fn<(url: string) => void>();
    for (const state of STATE_NAMES) {
      const frame = draw({ ...ALL[state], onOpen });
      expect(frame.querySelectorAll('img, iframe, canvas'), state).toHaveLength(0);
      // No vote and no count is repeated here: the sheet is about the label and its sources.
      expect(frame.textContent, state).not.toMatch(/Voted|\d+ yes|\d+ no/);
    }
    expect(fetched).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    fetched.mockRestore();
  });

  it("a vote read from the minutes shows the minutes' own words above the links", () => {
    setViewport(...COMPACT);
    const quote = '"Ordinance FX 2026-0117 passed on a vote of four to three."';
    for (const theme of ['light', 'dark'] as const) {
      const props: VoteRowDetailProps = {
        ...STATES.noLabel,
        minutes: { label: 'In the minutes', quote },
      };
      const frame = draw(props, { theme });
      const block = within(frame).getByTestId(`${props.testID}-minutes`);
      const label = within(block).getByText('In the minutes');
      expect(label.style.color).toBe(written(color[theme].textSecondary));
      const words = within(block).getByText(quote);
      expect(words.style.fontSize).toBe('16px');
      expect(words.style.color).toBe(written(color[theme].text));
      expect(follows(label, words)).toBe(true);
      // The official page, which is the minutes themselves, follows.
      expect(follows(block, within(frame).getByTestId(`${props.testID}-source`))).toBe(true);
    }
    // With a label, the minutes stand after it.
    const labelled = draw({ ...STATES.tagged, minutes: { label: 'In the minutes', quote } });
    expect(
      follows(
        within(labelled).getByText(STATES.tagged.labelStatus),
        within(labelled).getByTestId(`${STATES.tagged.testID}-minutes`),
      ),
    ).toBe(true);
    // A row from a vote source has no such block.
    for (const state of STATE_NAMES) {
      const frame = draw(ALL[state]);
      expect(within(frame).queryByTestId(`${ALL[state].testID}-minutes`), state).toBeNull();
    }
  });
});

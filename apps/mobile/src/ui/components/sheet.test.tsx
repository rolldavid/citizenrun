import { act, cleanup, createEvent, fireEvent, screen, within } from '@testing-library/react';
import type { JSX, ReactElement } from 'react';
import { TextInput } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { useShortcut } from '@/ui/shortcuts';
import type { KeyEventLike } from '@/ui/shortcuts';
import { color, gutter, radius, rule, size, space } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { fakeKeyboard, windowRoot } from './__fixtures__/on-screen-keyboard';
import type { InteractionPreviewState } from './pressable';
import { Sheet } from './sheet';
import type { SheetProps } from './sheet';
import { GROUND, PREVIEW, STATES } from './sheet.fixtures';
import { useSheetDrag } from './use-sheet-drag';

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

const STATE_NAMES = ['open', 'openNoTitle', 'withFooter', 'notDismissible', 'half'] as const;

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one sheet, in place of whatever was drawn before, and gives back its frame. */
function draw(props: SheetProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Sheet {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** A press and release of Escape, as a key press sends them to the page. */
function pressEscape(): void {
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
}

function keyEvent(key: string): KeyEventLike {
  return {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    inTextField: false,
    preventDefault: () => undefined,
  };
}

function emit(event: KeyEventLike): void {
  act(() => {
    linksFake.emitKey(event);
  });
}

function Shortcut({ onKey }: { onKey: () => void }): null {
  useShortcut({ key: 'j', description: 'fixture j', handler: onKey });
  return null;
}

/** The scrim of a sheet on a phone: the layer after its frame. */
function scrimOf(frame: HTMLElement): HTMLElement {
  const scrim = frame.nextElementSibling;
  if (!(scrim instanceof HTMLElement)) {
    throw new Error('the sheet has no scrim');
  }
  return scrim;
}

/** The grabber's bar: the one drawing in the frame that is the grabber's size. */
function barOf(frame: HTMLElement): HTMLElement {
  const bar = [...frame.querySelectorAll<HTMLElement>('*')].find(
    (part) =>
      part.style.width === `${String(size.sheetGrabber.width)}px` &&
      part.style.height === `${String(size.sheetGrabber.height)}px` &&
      part.style.backgroundColor !== '',
  );
  if (bar === undefined) {
    throw new Error('the sheet has no grabber');
  }
  return bar;
}

describe('Sheet', () => {
  it('a phone sheet is one fill with no border, rounded at its top corners under the overlay shadow', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const frame = draw(STATES.open, { theme });
      // A border on the filled box leaves the fill short of the other edges on Android.
      expect(frame.style.borderTopWidth).toBe('');
      expect(frame.style.borderWidth).toBe('');
      expect(frame.style.backgroundColor).toBe(written(color[theme].surface));
      expect(frame.style.paddingTop).toBe('');
      // The top corners at the card radius and the foot square; no rule on its top edge.
      expect(frame.style.borderTopLeftRadius).toBe(`${String(radius.card)}px`);
      expect(frame.style.borderTopRightRadius).toBe(`${String(radius.card)}px`);
      expect(frame.style.borderBottomLeftRadius).toBe('');
      expect(frame.style.borderBottomRightRadius).toBe('');
      expect(frame.style.boxShadow).toBe(drawnShadow(theme, 'overlay'));
      expect((frame.firstElementChild as HTMLElement).style.position).toBe('');
    }
  });

  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      // A phone: the frame of the sheet, with its rounded top corners and the grabber.
      setViewport(...COMPACT);
      for (const state of STATE_NAMES) {
        const frame = draw(STATES[state], { theme });
        const name = `${state} ${theme} compact`;
        expect(frame.style.backgroundColor, name).toBe(written(color[theme].surface));
        expect(frame.style.borderTopLeftRadius, name).toBe(`${String(radius.card)}px`);
        expect(frame.style.boxShadow, name).toBe(drawnShadow(theme, 'overlay'));
        expect(frame.style.paddingLeft, name).toBe(`${String(gutter.regular)}px`);
        expect(frame.style.paddingRight, name).toBe(`${String(gutter.regular)}px`);
        expect(frame.style.paddingBottom, name).toBe(`${String(space.x6)}px`);
        const bar = barOf(frame);
        expect(bar.style.backgroundColor, name).toBe(written(color[theme].rule));
        expect(bar.style.borderRadius, name).toBe('9999px');
      }
      // A window: the same content in the dialog's frame, with no grabber.
      setViewport(...EXPANDED);
      for (const state of STATE_NAMES) {
        const frame = draw(STATES[state], { theme });
        const name = `${state} ${theme} expanded`;
        expect(frame.style.backgroundColor, name).toBe(written(color[theme].surface));
        expect(frame.style.borderWidth, name).toBe('');
        expect(frame.style.borderRadius, name).toBe(`${String(radius.card)}px`);
        expect(frame.style.boxShadow, name).toBe(drawnShadow(theme, 'overlay'));
        expect(frame.style.maxWidth, name).toBe(`${String(size.dialogMax)}px`);
        // No taller than the window: a long sheet scrolls inside the frame and keeps its footer.
        expect(frame.style.maxHeight, name).toBe('100%');
        expect(screen.queryByTestId(`${STATES[state].testID}-grabber`), name).toBeNull();
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    const preview: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;
    expect(preview).toEqual({});
    expect(GROUND).toEqual({});
    for (const state of STATE_NAMES) {
      const fixture: SheetProps = STATES[state];
      expect(fixture.open, state).toBe(true);
      expect(fixture.testID, state).toMatch(TEST_ID);
    }
    expect(STATES.half.detents).toEqual(['half', 'full']);
    expect(STATES.notDismissible.dismissible).toBe(false);
    expect('title' in STATES.openNoTitle).toBe(false);
  });

  it('is a dialog with its title at medium and expanded', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const frame = draw(STATES.open);
      expect(screen.getByRole('dialog', { name: 'Not interested?' })).toBe(frame);
      expect(frame.getAttribute('aria-modal')).toBe('true');
      // The title is the dialog's heading, and the footer follows the content.
      const heading = within(frame).getByRole('heading', { name: 'Not interested?' });
      const labelledBy = frame.getAttribute('aria-labelledby');
      expect(document.getElementById(labelledBy ?? '')?.contains(heading)).toBe(true);
      const content = within(frame).getByText('We will show fewer school board cards.');
      const footer = within(frame).getByTestId('gallery.sheet-open-show-fewer');
      expect(
        content.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        heading.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // Without a title the frame draws no heading of its own: the first child carries one.
    setViewport(...MEDIUM);
    const untitled = draw(STATES.openNoTitle);
    expect(untitled.getAttribute('aria-labelledby')).toBeNull();
    expect(within(untitled).getAllByRole('heading')).toHaveLength(1);
    expect(within(untitled).getByRole('heading', { name: 'Sources' })).toBeDefined();
  });

  it('is a dialog at medium and expanded', () => {
    // The first state of the fixtures: every one of them is open.
    const first = STATES.open;
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const frame = draw(first);
      expect(screen.getByRole('dialog', { name: first.title }), String(viewport[0])).toBe(frame);
      // The grabber and its name belong to the phone's sheet alone. The scrim behind the frame
      // carries the same word, so the frame is where the name is looked for.
      expect(screen.queryByTestId(`${first.testID}-grabber`), String(viewport[0])).toBeNull();
      expect(
        within(frame).queryByRole('button', { name: 'Close' }),
        String(viewport[0]),
      ).toBeNull();
    }
  });

  it('is a dialog with its title on a phone', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.open);
    expect(screen.getByRole('dialog', { name: 'Not interested?' })).toBe(frame);
    expect(frame.getAttribute('aria-modal')).toBe('true');
    const heading = within(frame).getByRole('heading', { name: 'Not interested?' });
    expect(within(frame).getByText('We will show fewer school board cards.')).toBeDefined();
    expect(within(frame).getByTestId('gallery.sheet-open-show-fewer')).toBeDefined();
    // The grabber, then the title, then the content.
    const grabber = screen.getByTestId('gallery.sheet-open-grabber');
    expect(
      grabber.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const untitled = draw(STATES.openNoTitle);
    expect(untitled.getAttribute('aria-labelledby')).toBeNull();
    expect(within(untitled).getAllByRole('heading')).toHaveLength(1);
  });

  it('keeps its form and its content when the window passes the compact width', () => {
    setViewport(...COMPACT);
    const drawn = (open: boolean): ReactElement => (
      <Sheet open={open} onClose={vi.fn<() => void>()} title="Fixture" testID="fixture.sheet">
        <TextInput testID="fixture.field" />
      </Sheet>
    );
    const view = renderWithProviders(drawn(true));
    const field = screen.getByTestId<HTMLInputElement>('fixture.field');
    fireEvent.change(field, { target: { value: 'half a word' } });
    // A phone browser turned on its side, and turned back.
    act(() => {
      setViewport(740, 360);
    });
    expect(screen.getByTestId('fixture.field')).toBe(field);
    expect(field.value).toBe('half a word');
    expect(screen.getByTestId('fixture.sheet-grabber')).toBeDefined();
    // The next opening takes the form of the window.
    view.rerender(drawn(false));
    view.rerender(drawn(true));
    expect(screen.queryByTestId('fixture.sheet-grabber')).toBeNull();
    expect(screen.getByTestId('fixture.field')).not.toBe(field);
  });

  it('the grabber is named Close and closes the sheet at compact', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({ ...STATES.open, onClose });
    const grabber = screen.getByTestId('gallery.sheet-open-grabber');
    expect(within(frame).getByRole('button', { name: 'Close' })).toBe(grabber);
    expect(grabber.contains(barOf(frame))).toBe(true);
    // Centered, a little under the top edge.
    expect(grabber.closest<HTMLElement>('[style*="align-items: center"]')?.style.paddingTop).toBe(
      `${String(space.x2)}px`,
    );
    fireEvent.click(grabber);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pulled down by its grabber it goes, and a short pull lets it back', async () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    function Pulled(props: SheetProps): JSX.Element {
      return <Sheet {...props} pull={useSheetDrag(props)} />;
    }
    cleanup();
    renderWithProviders(<Pulled {...STATES.open} onClose={onClose} />);
    const grabber = screen.getByTestId('gallery.sheet-open-grabber');
    const pull = (steps: readonly number[], wait: number): void => {
      let timeStamp = 1000;
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number): void => {
        timeStamp += wait;
        const touch = { identifier: 1, target: grabber, pageX: 200, pageY: y, clientX: 200 };
        const touches = type === 'touchEnd' ? [] : [touch];
        const event = createEvent[type](grabber, { touches, changedTouches: [touch] });
        Object.defineProperty(event, 'timeStamp', { value: timeStamp });
        fireEvent(grabber, event);
      };
      send('touchStart', 300);
      for (const y of steps) send('touchMove', 300 + y);
      send('touchEnd', 300 + (steps.at(-1) ?? 0));
    };
    // What a mouse presses keeps it, however fast it leaves; a finger is the page's own to follow.
    const kept = vi.fn<(id: number) => void>();
    Object.defineProperty(grabber, 'setPointerCapture', { value: kept });
    fireEvent.pointerDown(grabber, { pointerId: 7, pointerType: 'touch' });
    expect(kept).not.toHaveBeenCalled();
    fireEvent.pointerDown(grabber, { pointerId: 7, pointerType: 'mouse' });
    expect(kept).toHaveBeenCalledExactlyOnceWith(7);
    // Up it does not move, and the press a browser makes of the release is no press on Close.
    pull([-10, -40], 100);
    fireEvent.click(grabber);
    expect(onClose).not.toHaveBeenCalled();
    // Let go a little further down it comes back.
    pull([10, 40, 60], 200);
    expect(onClose).not.toHaveBeenCalled();
    // A flick, however short.
    pull([10, 60], 16);
    expect(onClose).toHaveBeenCalledTimes(1);
    // And as far as a hand goes, however slowly.
    pull([60, 120, 200], 200);
    expect(onClose).toHaveBeenCalledTimes(2);
    // Its owner kept it both times, so it comes back up: until it stands.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 700));
    });
  });

  it('a sheet that is not dismissible has a grabber that takes no press', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({ ...STATES.notDismissible, onClose });
    expect(screen.queryByTestId('gallery.sheet-not-dismissible-grabber')).toBeNull();
    expect(within(frame).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(barOf(frame).isConnected).toBe(true);
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the scrim closes it on a phone when dismissible, and never otherwise', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.open, onClose });
    // Tab never lands on the scrim: focus stays on the controls inside the frame.
    expect(screen.getByTestId('gallery.sheet-open-scrim').getAttribute('tabindex')).toBe('-1');
    fireEvent.click(screen.getByTestId('gallery.sheet-open-scrim'));
    expect(onClose).toHaveBeenCalledTimes(1);
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(2);

    // A sheet that must be answered has no scrim to press and does not hear Escape.
    const stays = vi.fn<() => void>();
    const frame = draw({ ...STATES.notDismissible, onClose: stays });
    expect(screen.queryByTestId('gallery.sheet-not-dismissible-scrim')).toBeNull();
    pressEscape();
    expect(stays).not.toHaveBeenCalled();
    expect(frame.isConnected).toBe(true);
    expect(screen.getByTestId('gallery.sheet-not-dismissible-allow')).toBeDefined();
  });

  it('on a phone the scrim is the scrim token and the one dialog is named by the title', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const frame = draw(STATES.open, { theme });
      const scrim = scrimOf(frame);
      expect(scrim.style.backgroundColor, theme).toBe(written(color[theme].scrim));
      expect(scrim.style.position, theme).toBe('absolute');
      for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
        expect(scrim.style[edge], `${theme} ${edge}`).toBe('0px');
      }
      // The frame stands over the scrim, and it is the only dialog with a name.
      expect(Number(frame.style.zIndex), theme).toBeGreaterThan(Number(scrim.style.zIndex));
      expect(screen.getAllByRole('dialog', { name: /./ }), theme).toEqual([frame]);
      expect(document.querySelectorAll('dialog'), theme).toHaveLength(0);
      expect(screen.queryByLabelText('Bottom sheet'), theme).toBeNull();
    }
    // Without a title the sheet takes no name from anywhere else.
    const untitled = draw(STATES.openNoTitle);
    expect(untitled.getAttribute('aria-label')).toBeNull();
    expect(screen.queryAllByRole('dialog', { name: /./ })).toEqual([]);
  });

  it('stands on the bottom edge as wide as the window, with its content clear of every inset', () => {
    setViewport(...COMPACT);
    const insets = { top: 59, right: 84, bottom: 34, left: 0 };
    cleanup();
    renderWithProviders(
      <SafeAreaInsetsContext.Provider value={insets}>
        <Sheet {...STATES.open} />
      </SafeAreaInsetsContext.Provider>,
    );
    const frame = screen.getByTestId('gallery.sheet-open');
    const window = frame.parentElement;
    // The frame is the last thing in a column that fills the window under the top inset.
    expect(window?.style.justifyContent).toBe('flex-end');
    expect(window?.style.paddingTop).toBe('59px');
    expect(window?.style.paddingLeft ?? '').toBe('');
    expect(window?.style.paddingRight ?? '').toBe('');
    expect(frame.style.marginLeft).toBe('');
    expect(frame.style.marginRight).toBe('');
    expect(frame.style.maxHeight).toBe('100%');
    // The content keeps clear of the side inset and of the home indicator.
    expect(frame.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(frame.style.paddingRight).toBe(`${String(gutter.regular + 84)}px`);
    expect(frame.style.paddingBottom).toBe(`${String(space.x6 + 34)}px`);
    // The grabber's row reaches back over the inset, so the bar is centered on the sheet.
    const row = barOf(frame).closest<HTMLElement>('[style*="align-items: center"]');
    expect(row?.parentElement).toBe(frame);
    expect(row?.style.marginLeft).toBe('0px');
    expect(row?.style.marginRight).toBe('-84px');
  });

  it('rests at the tallest of its detents', () => {
    setViewport(...COMPACT);
    // Nothing moves a sheet between its detents yet, so it takes the most room it is given.
    expect(draw(STATES.half).style.height).toBe('100%');
    expect(draw({ ...STATES.half, detents: ['full', 'half'] }).style.height).toBe('100%');
    expect(draw({ ...STATES.half, detents: ['half'] }).style.height).toBe('50%');
    expect(draw({ ...STATES.half, detents: ['content', 'half'] }).style.height).toBe('50%');
    expect(draw({ ...STATES.half, detents: ['full'] }).style.height).toBe('100%');
    const fitted = draw(STATES.open);
    expect(fitted.style.height).toBe('');
    expect(fitted.style.maxHeight).toBe('100%');
    // A sheet with a height of its own keeps its footer at its foot.
    const tall = draw({ ...STATES.withFooter, detents: ['full'] });
    let box: HTMLElement | null = within(tall).getByText('Soonest filing deadline first.');
    while (box !== null && box.parentElement !== tall) {
      box = box.parentElement;
    }
    expect(box?.style.flexGrow).toBe('1');
    const foot = within(tall).getByTestId('gallery.sheet-with-footer-apply');
    expect(
      (box?.compareDocumentPosition(foot) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('stands at once where it takes the place of another', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      cleanup();
      renderWithProviders(<Sheet {...STATES.open} takesOver={true} />);
      const frame = screen.getByTestId('gallery.sheet-open');
      expect(frame.style.transform).not.toBe('translateY(100%)');
      expect(frame.style.opacity).not.toBe('0');
      expect(scrimOf(frame).style.opacity).toBe('1');
    }
  });

  it('rises from under the bottom edge, and stays until it has gone back', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    cleanup();
    const view = renderWithProviders(<Sheet {...STATES.open} open={false} />);
    expect(screen.queryByTestId('gallery.sheet-open')).toBeNull();

    view.rerender(<Sheet {...STATES.open} />);
    const frame = screen.getByTestId('gallery.sheet-open');
    // Laid out its own height down, which is just under the bottom edge, and the scrim clear.
    expect(frame.style.transform).toBe('translateY(100%)');
    expect(frame.style.opacity).toBe('');
    expect(scrimOf(frame).style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.transform).toBe('translateY(0%)');
    expect(frame.style.opacity).toBe('');
    expect(scrimOf(frame).style.opacity).toBe('1');

    // It leaves by its own height, and is gone when that has run.
    view.rerender(<Sheet {...STATES.open} open={false} />);
    expect(frame.style.transform).toBe('translateY(100%)');
    expect(scrimOf(frame).style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet - 1);
    });
    expect(screen.queryByTestId('gallery.sheet-open')).toBe(frame);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId('gallery.sheet-open')).toBeNull();
    vi.useRealTimers();
  });

  it('under reduced motion it fades and does not rise', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    cleanup();
    const view = renderWithProviders(<Sheet {...STATES.open} />, { reducedMotion: true });
    const frame = screen.getByTestId('gallery.sheet-open');
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    view.rerender(<Sheet {...STATES.open} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    vi.useRealTimers();
  });

  it('a phone sheet with no control to reach holds the focus itself and shows the ring inside its edge', async () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const frame = draw(
        { ...STATES.openNoTitle, title: 'Saving', dismissible: false, children: null },
        { theme },
      );
      expect(frame.querySelector('a[href], button, input, [tabindex]'), theme).toBeNull();
      // The modal keeps the focus of a window with no control on its own box, and hands it on.
      await act(async () => {
        await Promise.resolve();
      });
      expect(document.activeElement, theme).toBe(frame);
      expect(frame.style.outlineStyle, theme).toBe('solid');
      expect(frame.style.outlineColor, theme).toBe(written(color[theme].focusRing));
      expect(Number.parseFloat(frame.style.outlineOffset), theme).toBeLessThanOrEqual(-rule.focus);
      expect(frame.style.borderTopLeftRadius, theme).toBe(`${String(radius.card)}px`);
      act(() => {
        frame.blur();
      });
      expect(frame.style.outlineStyle, theme).toBe('');
    }
  });

  it('Escape closes it when dismissible', () => {
    setViewport(...MEDIUM);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.open, onClose });
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('gallery.sheet-open-scrim'));
    expect(onClose).toHaveBeenCalledTimes(2);

    const stays = vi.fn<() => void>();
    draw({ ...STATES.notDismissible, onClose: stays });
    pressEscape();
    expect(stays).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gallery.sheet-not-dismissible-scrim')).toBeNull();
  });

  it('a second sheet closes the first', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const closeFirst = vi.fn<() => void>();
      const closeSecond = vi.fn<() => void>();
      function Two({ second }: { second: boolean }): JSX.Element {
        return (
          <>
            <Sheet {...STATES.open} onClose={closeFirst} />
            <Sheet {...STATES.withFooter} open={second} onClose={closeSecond} />
          </>
        );
      }
      cleanup();
      const view = renderWithProviders(<Two second={false} />);
      expect(closeFirst, String(viewport[0])).not.toHaveBeenCalled();
      view.rerender(<Two second={true} />);
      expect(closeFirst, String(viewport[0])).toHaveBeenCalledTimes(1);
      expect(closeSecond, String(viewport[0])).not.toHaveBeenCalled();
    }
  });

  it('single-key shortcuts wait while it is open', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const onKey = vi.fn<() => void>();
      function Page({ open }: { open: boolean }): JSX.Element {
        return (
          <>
            <Shortcut onKey={onKey} />
            <Sheet {...STATES.open} open={open} />
          </>
        );
      }
      cleanup();
      const view = renderWithProviders(<Page open={true} />);
      emit(keyEvent('j'));
      expect(onKey, String(viewport[0])).not.toHaveBeenCalled();
      view.rerender(<Page open={false} />);
      emit(keyEvent('j'));
      expect(onKey, String(viewport[0])).toHaveBeenCalledTimes(1);
    }
  });
});

describe('over the on-screen keyboard', () => {
  const keyboard = fakeKeyboard();
  beforeEach(keyboard.install);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const px = (value: number): string => `${String(value)}px`;

  it('a phone sheet stands on the keyboard, and on the bottom edge again when it goes', () => {
    setViewport(320, 640);
    const insets = { top: 20, right: 0, bottom: 34, left: 0 };
    cleanup();
    renderWithProviders(
      <SafeAreaInsetsContext.Provider value={insets}>
        <Sheet {...STATES.withFooter} />
      </SafeAreaInsetsContext.Provider>,
    );
    const frame = screen.getByTestId(STATES.withFooter.testID);
    const root = windowRoot(frame, 640);
    expect(root.style.paddingBottom).toBe('');
    expect(frame.style.paddingBottom).toBe(px(space.x6 + 34));
    keyboard.tell('keyboardWillShow', 357, 283);
    expect(root.style.paddingBottom).toBe('283px');
    // The keyboard covers the bottom inset, so the sheet keeps no room for it.
    expect(frame.style.paddingBottom).toBe(px(space.x6));
    expect(frame.style.maxHeight).toBe('100%');
    // The scrim still covers the whole window.
    expect(scrimOf(frame).parentElement).toBe(root);
    keyboard.tell('keyboardWillHide', 640, 283);
    expect(root.style.paddingBottom).toBe('');
    expect(frame.style.paddingBottom).toBe(px(space.x6 + 34));
  });

  it('a half sheet keeps its height where the keyboard leaves the room', () => {
    setViewport(360, 740);
    const frame = draw({ ...STATES.half, detents: ['half'] });
    windowRoot(frame, 740);
    keyboard.tell('keyboardWillShow', 440, 300);
    expect(frame.style.height).toBe('370px');
    expect(frame.style.maxHeight).toBe('100%');
  });

  it('a phone browser keeps the sheet over its keyboard too, and leaves a zoomed page alone', () => {
    setViewport(360, 740);
    // With its width too: the window's own size is read from the page view the first time it is asked.
    const inView = { width: 360, height: 740, offsetTop: 0, scale: 1 };
    const view = Object.assign(new EventTarget(), inView);
    vi.stubGlobal('visualViewport', view);
    const root = windowRoot(draw(STATES.open), 740);
    expect(root.style.paddingBottom).toBe('');
    act(() => {
      view.height = 440;
      view.dispatchEvent(new Event('resize'));
    });
    expect(root.style.paddingBottom).toBe('300px');
    act(() => {
      view.scale = 2;
      view.dispatchEvent(new Event('resize'));
    });
    expect(root.style.paddingBottom).toBe('');
  });

  it('listens only while it is open', () => {
    setViewport(...COMPACT);
    renderWithProviders(<Sheet {...STATES.open} open={false} />);
    expect(keyboard.listening()).toBe(0);
  });
});

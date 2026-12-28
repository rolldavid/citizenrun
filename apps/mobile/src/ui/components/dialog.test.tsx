import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { TextInput, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { useShortcut } from '@/ui/shortcuts';
import type { KeyEventLike } from '@/ui/shortcuts';
import { color, gutter, radius, rule, size, space, z } from '@/ui/tokens';
import { HeroSourceView, HeroTransitionProvider, useHeroSource } from '@/ui/transition';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { fakeKeyboard, windowRoot } from './__fixtures__/on-screen-keyboard';
import { Dialog } from './dialog';
import type { DialogProps } from './dialog';
import { RadioGroup } from './radio-group';
import { GROUND, PREVIEW, STATES } from './dialog.fixtures';
import { MEDIA_RATIO, MEDIA_SHARE } from './media-dialog';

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

const STATE_NAMES = [
  'confirm',
  'destructive',
  'withChildren',
  'large',
  'media',
  'notDismissible',
  'longTitle',
  'busy',
] as const;

const NARROW = [360, 740] as const;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.dialog';

afterEach(() => {
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one dialog, in place of whatever was drawn before, and gives back its frame. */
function draw(props: DialogProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Dialog {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** An open dialog under the probe id: a question with no action unless told otherwise. */
function probe(given: Partial<DialogProps> = {}): DialogProps {
  return {
    open: true,
    onClose: () => undefined,
    title: 'Leave this page?',
    testID: PROBE,
    ...given,
  };
}

/** The scrim: the view after the frame, which fills the window behind it. */
function scrimOf(frame: HTMLElement): HTMLElement {
  const scrim = frame.nextElementSibling;
  if (!(scrim instanceof HTMLElement)) {
    throw new Error('the dialog has no scrim');
  }
  return scrim;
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

/** The test ids of the action buttons, in the order they are drawn. */
function actionOrder(frame: HTMLElement): (string | null)[] {
  return within(frame)
    .getAllByRole('button')
    .map((button) => button.getAttribute('data-testid'));
}

describe('Dialog', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          const frame = draw(STATES[state], { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          // The surface at the card radius, with the overlay shadow and no rule.
          expect(frame.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(frame.style.borderWidth, name).toBe('');
          expect(frame.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          expect(frame.style.boxShadow, name).toBe(drawnShadow(theme, 'overlay'));
          expect(frame.style.zIndex, name).toBe(String(z.overlay));
          const scrim = scrimOf(frame);
          expect(scrim.style.backgroundColor, name).toBe(written(color[theme].scrim));
          expect(scrim.style.position, name).toBe('absolute');
          expect(scrim.style.zIndex, name).toBe(String(z.scrim));
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the eight states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
    for (const state of STATE_NAMES) {
      const fixture: DialogProps = STATES[state];
      expect(fixture.open, state).toBe(true);
      expect(fixture.testID, state).toMatch(TEST_ID);
      for (const action of fixture.actions ?? []) {
        expect(action.testID, state).toMatch(TEST_ID);
      }
    }
    expect(STATES.large.size).toBe('lg');
    expect(STATES.notDismissible.dismissible).toBe(false);
    expect(STATES.busy.actions.map((action) => ('busy' in action ? action.busy : false))).toEqual([
      false,
      true,
    ]);
  });

  it('fades in from its first frame, and stands at once where it takes the place of another', () => {
    const name = STATE_NAMES[0];
    expect(draw(STATES[name]).style.opacity).toBe('0');
    const frame = draw({ ...STATES[name], takesOver: true });
    expect(frame.style.opacity).toBe('1');
    expect(scrimOf(frame).style.opacity).toBe('1');
  });

  it('is a dialog labelled by its title', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.confirm);
    expect(screen.getByRole('dialog', { name: 'Make this run public?' })).toBe(frame);
    expect(frame.getAttribute('aria-modal')).toBe('true');
    const heading = within(frame).getByRole('heading', { name: 'Make this run public?' });
    const labelledBy = frame.getAttribute('aria-labelledby');
    expect(labelledBy).not.toBeNull();
    expect(document.getElementById(labelledBy ?? '')?.contains(heading)).toBe(true);
    expect(
      within(frame).getByText('Your name will show on the office page, marked Not verified.'),
    ).toBeDefined();
    // The large frame draws its children alone, and takes its name from the title.
    const large = draw(STATES.large);
    expect(screen.getByRole('dialog', { name: 'Post by Dana Okafor' })).toBe(large);
    expect(large.getAttribute('aria-labelledby')).toBeNull();
    expect(large.style.padding).toBe('');
    expect(large.style.maxWidth).toBe(`${String(size.profileColumn)}px`);
    expect(large.style.maxHeight).toBe('90%');
  });

  it('a dialog that holds no control draws the focus ring while it holds the focus', () => {
    for (const theme of ['light', 'dark'] as const) {
      const frame = draw(STATES.large, { theme });
      expect(
        frame.querySelector('a[href], button, input, select, textarea, [tabindex]'),
      ).toBeNull();
      expect(frame.style.outlineStyle, theme).toBe('');
      // Tab finds no control in the window, so the frame takes the focus and shows it.
      fireEvent.keyDown(frame, { key: 'Tab' });
      expect(document.activeElement, theme).toBe(frame);
      expect(frame.style.outlineStyle, theme).toBe('solid');
      expect(frame.style.outlineWidth, theme).toBe(`${String(rule.focus)}px`);
      expect(frame.style.outlineColor, theme).toBe(written(color[theme].focusRing));
      expect(frame.style.borderRadius, theme).toBe(`${String(radius.card)}px`);
      act(() => {
        frame.blur();
      });
      expect(frame.style.outlineStyle, theme).toBe('');
    }
  });

  it('the small frame is at most the dialog width, inside the gutter on a phone', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.confirm);
    expect(frame.style.maxWidth).toBe(`${String(size.dialogMax)}px`);
    expect(frame.style.padding).toBe(`${String(space.x6)}px`);
    // Never taller than the window inside its gutters: what it holds gives way, the buttons stay.
    expect(frame.style.maxHeight).toBe('100%');
    expect(frame.parentElement?.style.padding).toBe(`${String(gutter.regular)}px`);
    expect(frame.parentElement?.style.alignItems).toBe('center');
    expect(frame.parentElement?.style.justifyContent).toBe('center');
    setViewport(...NARROW);
    expect(draw(STATES.confirm).parentElement?.style.padding).toBe(`${String(gutter.narrow)}px`);
    // The large frame has no padding of its own, and never reaches the edges of the window: in
    // one narrower than the frame may be, the gutter stays clear at each side.
    for (const [viewport, clear] of [
      [NARROW, gutter.narrow],
      [COMPACT, gutter.regular],
      [MEDIUM, gutter.regular],
      [[size.profileColumn - 1, 900], gutter.regular],
      [EXPANDED, gutter.regular],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      const large = draw(STATES.large);
      const name = String(viewport[0]);
      expect(large.style.padding, name).toBe('');
      expect(large.style.maxWidth, name).toBe(`${String(size.profileColumn)}px`);
      expect(large.parentElement?.style.paddingLeft, name).toBe(`${String(clear)}px`);
      expect(large.parentElement?.style.paddingRight, name).toBe(`${String(clear)}px`);
      // Above and under it the frame keeps a twentieth of the window, as before.
      expect(large.parentElement?.style.paddingTop, name).toBe('');
      expect(large.style.maxHeight, name).toBe('90%');
    }
  });

  it('the media frame is a 4:5 picture at its full height and a pane beside it', () => {
    setViewport(...EXPANDED);
    const frame = draw(STATES.media);
    const tall = Math.round(EXPANDED[1] * MEDIA_SHARE);
    expect(frame.style.height).toBe(`${String(tall)}px`);
    expect(frame.style.width).toBe(
      `${String(Math.round(tall * MEDIA_RATIO) + size.messagesList)}px`,
    );
    // Stacked below that: one width, as tall as what it holds.
    setViewport(...MEDIUM);
    const stacked = draw(STATES.media);
    expect(stacked.style.width).toBe(`${String(size.studioMediumMax)}px`);
    expect(stacked.style.height).toBe('');
    expect(stacked.style.maxHeight).toBe(`${String(Math.round(MEDIUM[1] * MEDIA_SHARE))}px`);
  });

  it('is an alertdialog with a destructive action', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.destructive);
    expect(screen.getByRole('alertdialog', { name: 'Delete this post?' })).toBe(frame);
    expect(frame.getAttribute('aria-modal')).toBe('true');
    expect(draw(STATES.confirm).getAttribute('role')).toBe('dialog');
  });

  it('puts the primary or destructive action last', () => {
    setViewport(...COMPACT);
    const press = (): void => undefined;
    const given = draw(
      probe({
        actions: [
          { label: 'Save', variant: 'primary', onPress: press, testID: 'probe.save' },
          { label: 'Cancel', variant: 'quiet', onPress: press, testID: 'probe.cancel' },
          { label: 'Discard', variant: 'secondary', onPress: press, testID: 'probe.discard' },
        ],
      }),
    );
    expect(actionOrder(given)).toEqual(['probe.cancel', 'probe.discard', 'probe.save']);

    const destructive = draw(
      probe({
        actions: [
          { label: 'Delete', variant: 'destructive', onPress: press, testID: 'probe.delete' },
          { label: 'Cancel', variant: 'quiet', onPress: press, testID: 'probe.cancel' },
        ],
      }),
    );
    expect(actionOrder(destructive)).toEqual(['probe.cancel', 'probe.delete']);
    // Focus starts on the first action, which is never the destructive one.
    expect(document.activeElement).toBe(screen.getByTestId('probe.cancel'));

    const fixture = draw(STATES.destructive);
    expect(actionOrder(fixture)).toEqual([
      'gallery.dialog-destructive-cancel',
      'gallery.dialog-destructive-delete',
    ]);
    expect(document.activeElement).toBe(screen.getByTestId('gallery.dialog-destructive-cancel'));
    // The actions stand in a row at the end, under the text.
    const row = screen
      .getByTestId('gallery.dialog-destructive-cancel')
      .closest<HTMLElement>('[style*="justify-content: flex-end"]');
    expect(row?.style.flexDirection).toBe('row');
    expect(row?.style.gap).toBe(`${String(space.x2)}px`);
    expect(row?.style.marginTop).toBe(`${String(space.x6)}px`);
  });

  it('an action reaches its caller', () => {
    setViewport(...COMPACT);
    const onPress = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw(
      probe({
        onClose,
        actions: [{ label: 'Save', variant: 'primary', onPress, testID: 'probe.save' }],
      }),
    );
    fireEvent.click(screen.getByTestId('probe.save'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a busy action keeps its label and ignores presses', () => {
    setViewport(...COMPACT);
    const onPress = vi.fn<() => void>();
    const actions = (busy: boolean): NonNullable<DialogProps['actions']> => [
      { label: 'Cancel', variant: 'quiet', onPress: () => undefined, testID: 'probe.cancel' },
      { label: 'Repost', variant: 'primary', onPress, busy, testID: 'probe.save' },
    ];
    draw(probe({ actions: actions(true) }));
    const busy = screen.getByTestId('probe.save');
    expect(busy.textContent).toBe('Repost');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    fireEvent.keyDown(busy, { key: 'Enter' });
    fireEvent.keyUp(busy, { key: 'Enter' });
    expect(onPress).not.toHaveBeenCalled();
    // It stays last, where it was.
    const row = busy.closest<HTMLElement>('[style*="justify-content: flex-end"]');
    expect(
      within(row ?? document.body)
        .getAllByRole('button')
        .at(-1),
    ).toBe(busy);

    // The same action at rest takes the press.
    draw(probe({ actions: actions(false) }));
    const idle = screen.getByTestId('probe.save');
    expect(idle.getAttribute('aria-busy')).not.toBe('true');
    fireEvent.click(idle);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('a disabled action ignores presses', () => {
    setViewport(...COMPACT);
    const onPress = vi.fn<() => void>();
    draw(
      probe({
        actions: [
          { label: 'Cancel', variant: 'quiet', onPress, disabled: true, testID: 'probe.cancel' },
        ],
      }),
    );
    const cancel = screen.getByTestId('probe.cancel');
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(cancel.textContent).toBe('Cancel');
    fireEvent.click(cancel);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('Escape and the scrim close it when dismissible', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.confirm, onClose });
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    const scrim = screen.getByTestId('gallery.dialog-confirm-scrim');
    expect(screen.getByRole('button', { name: 'Close' })).toBe(scrim);
    // Tab never lands on it: focus stays on the controls inside the frame.
    expect(scrim.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(scrim);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('a pointer that presses the scrim leaves the focus where it is', () => {
    const leave = { label: 'Leave', variant: 'primary', testID: 'probe.leave' } as const;
    draw(probe({ actions: [{ ...leave, onPress: vi.fn<() => void>() }] }));
    const scrim = screen.getByTestId(`${PROBE}-scrim`);
    // A browser moves the focus unless the press says not to.
    expect(fireEvent.mouseDown(scrim)).toBe(false);
    expect(fireEvent.mouseDown(screen.getByTestId('probe.leave'))).toBe(true);
  });

  it('a press on the scrim can do another thing than Escape', () => {
    const onClose = vi.fn<() => void>();
    const onPressOutside = vi.fn<() => void>();
    draw(probe({ onClose, onPressOutside }));
    fireEvent.click(screen.getByTestId(`${PROBE}-scrim`));
    expect(onPressOutside).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPressOutside).toHaveBeenCalledTimes(1);
  });

  it('stays open when not dismissible', () => {
    setViewport(...COMPACT);
    const onClose = vi.fn<() => void>();
    const frame = draw({ ...STATES.notDismissible, onClose });
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gallery.dialog-not-dismissible-scrim')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    // The scrim is still drawn; it takes no press.
    expect(scrimOf(frame).style.backgroundColor).toBe(written(color.light.scrim));
    expect(frame.isConnected).toBe(true);
  });

  it('refuses a fourth action', () => {
    setViewport(...COMPACT);
    // React reports the error it rethrows; the report is not what this case is about.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const press = (): void => undefined;
    const four = ['one', 'two', 'three', 'four'].map((name) => ({
      label: name,
      variant: 'quiet' as const,
      onPress: press,
      testID: `probe.${name}`,
    }));
    cleanup();
    expect(() => renderWithProviders(<Dialog {...probe({ actions: four })} />)).toThrow(
      'A dialog has at most three actions',
    );
    cleanup();
    expect(draw(probe({ actions: four.slice(0, 3) })).isConnected).toBe(true);
  });

  it('opening a second dialog closes the first', () => {
    setViewport(...COMPACT);
    const closeFirst = vi.fn<() => void>();
    const closeSecond = vi.fn<() => void>();
    function Two({ second }: { second: boolean }): JSX.Element {
      return (
        <>
          <Dialog {...STATES.confirm} onClose={closeFirst} />
          <Dialog {...STATES.destructive} open={second} onClose={closeSecond} />
        </>
      );
    }
    cleanup();
    const view: RenderResult = renderWithProviders(<Two second={false} />);
    expect(closeFirst).not.toHaveBeenCalled();
    view.rerender(<Two second={true} />);
    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(closeSecond).not.toHaveBeenCalled();
  });

  it('single-key shortcuts wait while it is open', () => {
    setViewport(...COMPACT);
    const onKey = vi.fn<() => void>();
    function Page({ open }: { open: boolean }): JSX.Element {
      return (
        <>
          <Shortcut onKey={onKey} />
          <Dialog {...STATES.confirm} open={open} />
        </>
      );
    }
    cleanup();
    const view = renderWithProviders(<Page open={true} />);
    emit(keyEvent('j'));
    expect(onKey).not.toHaveBeenCalled();
    view.rerender(<Page open={false} />);
    emit(keyEvent('j'));
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('fades in, and stays until the fade out has run', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    cleanup();
    const view = renderWithProviders(<Dialog {...STATES.confirm} open={false} />);
    expect(screen.queryByTestId('gallery.dialog-confirm')).toBeNull();

    view.rerender(<Dialog {...STATES.confirm} />);
    const frame = screen.getByTestId('gallery.dialog-confirm');
    // Laid out clear, so the fade has somewhere to start.
    expect(frame.style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(frame.style.opacity).toBe('1');
    expect(scrimOf(frame).style.opacity).toBe('1');

    view.rerender(<Dialog {...STATES.confirm} open={false} />);
    expect(frame.style.opacity).toBe('0');
    expect(scrimOf(frame).style.opacity).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade - 1);
    });
    expect(screen.queryByTestId('gallery.dialog-confirm')).toBe(frame);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId('gallery.dialog-confirm')).toBeNull();
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    const frame = draw(STATES.confirm, { reducedMotion: true });
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    // The preset is the fade it already is: opacity alone, and nothing moves or grows.
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    expect(frame.style.animationName).toBe('');
    expect(scrimOf(frame).style.opacity).toBe('1');
    expect(scrimOf(frame).style.transform).toBe('');
  });

  describe('keeps the keyboard inside the frame', () => {
    const LEAVE = { label: 'Leave', variant: 'primary', testID: 'probe.leave' } as const;
    const STAY = { label: 'Stay', variant: 'quiet', testID: 'probe.stay' } as const;
    const never = (): void => undefined;

    /** Tab, or Shift+Tab, pressed on what has the focus; true when the page is left to move it. */
    function tab(backwards = false): boolean {
      const from = document.activeElement;
      if (!(from instanceof HTMLElement)) {
        throw new Error('nothing has the focus');
      }
      return fireEvent.keyDown(from, { key: 'Tab', shiftKey: backwards });
    }

    /** Gives the scrim the focus, as the modal under the frame does, and lets it hand it on. */
    async function focusScrim(): Promise<void> {
      await act(async () => {
        screen.getByTestId(`${PROBE}-scrim`).focus();
        await Promise.resolve();
      });
    }

    it('Tab from the last control goes to the first, and Shift+Tab from the first to the last', () => {
      for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
        setViewport(viewport[0], viewport[1]);
        draw(
          probe({
            actions: [
              { ...STAY, onPress: never },
              { ...LEAVE, onPress: never },
            ],
          }),
        );
        const stay = screen.getByTestId('probe.stay');
        const leave = screen.getByTestId('probe.leave');
        leave.focus();
        // The focus is moved here, and the page moves it no further.
        expect(tab()).toBe(false);
        expect(document.activeElement).toBe(stay);
        expect(tab(true)).toBe(false);
        expect(document.activeElement).toBe(leave);
        // Between two controls the page moves the focus itself.
        stay.focus();
        expect(tab()).toBe(true);
        expect(document.activeElement).toBe(stay);
      }
    });

    it('with one control, Tab and Shift+Tab leave the focus on it, never on the scrim', () => {
      draw(probe({ actions: [{ ...LEAVE, onPress: never }] }));
      const leave = screen.getByTestId('probe.leave');
      const scrim = screen.getByTestId(`${PROBE}-scrim`);
      leave.focus();
      for (const backwards of [false, true]) {
        expect(tab(backwards)).toBe(false);
        expect(document.activeElement).toBe(leave);
        expect(document.activeElement).not.toBe(scrim);
      }
    });

    it('wraps to the one stop of a group, not to its first option', () => {
      draw(
        probe({
          children: (
            <RadioGroup
              label="Reason"
              value="second"
              options={[
                { value: 'first', label: 'First' },
                { value: 'second', label: 'Second' },
              ]}
              onChange={never}
              testID="probe.reason"
            />
          ),
          actions: [{ ...LEAVE, onPress: never }],
        }),
      );
      const [first, second] = screen.getAllByRole('radio');
      // The group is one Tab stop: its chosen option. A script can focus the other, the keyboard
      // cannot.
      expect(first?.getAttribute('tabindex')).toBe('-1');
      expect(second?.getAttribute('tabindex')).toBe('0');
      screen.getByTestId('probe.leave').focus();
      expect(tab()).toBe(false);
      expect(document.activeElement).toBe(second);
      expect(tab(true)).toBe(false);
      expect(document.activeElement).toBe(screen.getByTestId('probe.leave'));
    });

    it('the scrim hands on a focus it is given: to the last control, or to the frame with none', async () => {
      draw(
        probe({
          actions: [
            { ...STAY, onPress: never },
            { ...LEAVE, onPress: never },
          ],
        }),
      );
      await focusScrim();
      expect(document.activeElement).toBe(screen.getByTestId('probe.leave'));
      // A dialog that holds no control yet keeps the focus on its frame, which names it; the frame
      // is no Tab stop.
      const frame = draw(probe());
      expect(frame.hasAttribute('tabindex')).toBe(false);
      await focusScrim();
      expect(document.activeElement).toBe(frame);
      expect(frame.getAttribute('tabindex')).toBe('-1');
      // Tab stays there while there is nothing to go to.
      expect(tab()).toBe(false);
      expect(tab(true)).toBe(false);
      expect(document.activeElement).toBe(frame);
      // Once the focus has left it, the frame takes none again.
      act(() => {
        frame.blur();
      });
      expect(frame.hasAttribute('tabindex')).toBe(false);
    });

    it('takes the focus the modal keeps on its own box when the dialog holds no control', async () => {
      const frame = draw(probe());
      const modal = frame.closest('[aria-modal="true"]:not([data-testid])')?.parentElement;
      if (!(modal instanceof HTMLElement)) throw new Error('no modal box');
      await act(async () => {
        modal.setAttribute('tabindex', '-1');
        modal.focus();
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(frame);
    });

    it('moves the focus from the frame to the first control that arrives after it opened', async () => {
      cleanup();
      const view = renderWithProviders(<Dialog {...probe()} />);
      const frame = screen.getByTestId(PROBE);
      await focusScrim();
      expect(document.activeElement).toBe(frame);
      await act(async () => {
        view.rerender(
          <Dialog
            {...probe({
              actions: [
                { ...STAY, onPress: never },
                { ...LEAVE, onPress: never },
              ],
            })}
          />,
        );
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(screen.getByTestId('probe.stay'));
      expect(frame.hasAttribute('tabindex')).toBe(false);
    });

    /** A dialog over one of two contents: the second takes the place of the first, control and all. */
    function openWith(content: 'first' | 'second'): JSX.Element {
      const name = `probe.${content}`;
      return (
        <Dialog
          {...probe({
            size: 'lg',
            children: (
              <View key={content}>
                <TextInput testID={name} accessibilityLabel={content} />
                <TextInput testID={`${name}-next`} accessibilityLabel={`${content}, next`} />
              </View>
            ),
          })}
        />
      );
    }

    /**
     * Lets the page tell of what changed, and no timer run: it does so before it draws again. `act`
     * would give the timers their turn.
     */
    async function settle(): Promise<void> {
      await Promise.resolve();
    }

    it('gives the focus to the first control when what held it left as the content arrived', async () => {
      cleanup();
      const view = renderWithProviders(openWith('first'));
      screen.getByTestId('probe.first').focus();
      view.rerender(openWith('second'));
      await settle();
      expect(document.activeElement).toBe(screen.getByTestId('probe.second'));
    });

    it('leaves the focus alone when content arrives and the person has put it elsewhere', async () => {
      cleanup();
      const view = renderWithProviders(openWith('first'));
      // A press on the bare dialog takes the focus from the field, which stays.
      const field = screen.getByTestId('probe.first');
      field.focus();
      field.blur();
      view.rerender(
        <Dialog
          {...probe({
            size: 'lg',
            children: (
              <View key="first">
                <TextInput testID="probe.first" accessibilityLabel="first" />
                <TextInput testID="probe.first-next" accessibilityLabel="first, next" />
                <TextInput testID="probe.late" accessibilityLabel="late" />
              </View>
            ),
          })}
        />,
      );
      await settle();
      expect(screen.getByTestId('probe.first')).toBe(field);
      expect(document.activeElement).toBe(document.body);
    });

    it('wraps from a text field, which lets no key press past it', () => {
      draw(
        probe({
          children: <TextInput testID="probe.field" accessibilityLabel="Note" />,
          actions: [{ ...LEAVE, onPress: never }],
        }),
      );
      const field = screen.getByTestId('probe.field');
      const leave = screen.getByTestId('probe.leave');
      // The field is the first stop and the button the last.
      field.focus();
      expect(tab(true)).toBe(false);
      expect(document.activeElement).toBe(leave);
      expect(tab()).toBe(false);
      expect(document.activeElement).toBe(field);
    });

    it('leaves the keys of a layer opened from inside it to that layer', () => {
      const outer = (innerOpen: boolean): JSX.Element => (
        <Dialog
          {...probe({
            children: (
              <Dialog
                {...probe({
                  open: innerOpen,
                  testID: 'probe.inner',
                  title: 'Inner',
                  actions: [
                    { label: 'Done', variant: 'primary', onPress: never, testID: 'probe.done' },
                  ],
                })}
              />
            ),
            actions: [{ ...LEAVE, onPress: never }],
          })}
        />
      );
      cleanup();
      const view = renderWithProviders(outer(false));
      view.rerender(outer(true));
      // A key pressed in the inner window reaches the outer dialog's handler through the tree. The
      // focus is not in the outer window, so the outer dialog moves nothing.
      const done = screen.getByTestId('probe.done');
      done.focus();
      expect(document.activeElement).toBe(done);
      tab();
      expect(document.activeElement).toBe(done);
      tab(true);
      expect(document.activeElement).toBe(done);
    });
  });
});

// The dialog as the place a shared transition's overlay is drawn while it is up (MO-grid-to-post).
// These cases run on the test's clock, which the page answers a measurement on.
describe('Dialog as the host of a shared transition', () => {
  /** Where the page draws the photo of a grid cell behind the dialog. */
  const CELL = { x: 24, y: 200, width: 240, height: 300 };
  const POST = '/p/fixture-post';

  const push = vi.fn<(href: string) => void>();
  const handles: { open: (() => boolean) | null } = { open: null };

  /** A grid cell that opens a post: a fixture, as plain as a source can be. */
  function Cell(): JSX.Element {
    const binding = useHeroSource({
      kind: 'gridToPost',
      href: POST,
      content: <View testID="fixture.photo" />,
      testID: 'fixture.cell-hero',
    });
    useEffect(() => {
      handles.open = () => binding.open();
    });
    return (
      <HeroSourceView binding={binding}>
        <View />
      </HeroSourceView>
    );
  }

  /** The app round the dialog: the transition's provider over a cell and the dialog. */
  function App({ dialog }: { dialog: DialogProps }): JSX.Element {
    return (
      <HeroTransitionProvider
        push={push}
        release={() => undefined}
        pathname="/explore"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        <Cell />
        <Dialog {...dialog} />
      </HeroTransitionProvider>
    );
  }

  /** Presses the cell where the page drew it, and lets the measurement come back. */
  function openFromCell(): void {
    screen.getByTestId('fixture.cell-hero').getBoundingClientRect = () =>
      new DOMRect(CELL.x, CELL.y, CELL.width, CELL.height);
    act(() => {
      handles.open?.();
    });
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  /** The window of a dialog: the view that holds its frame and its scrim. */
  function windowOf(frame: HTMLElement): HTMLElement {
    const root = frame.parentElement;
    if (root === null) throw new Error('the dialog stands in no window');
    return root;
  }

  beforeEach(() => {
    cleanup();
    setViewport(...EXPANDED);
    vi.useFakeTimers();
    push.mockReset();
    handles.open = null;
  });

  it('an open dialog hosts the overlay', () => {
    renderWithProviders(<App dialog={probe({ size: 'lg' })} />);
    const frame = screen.getByTestId(PROBE);
    const root = windowOf(frame);
    // The place is the last view of the dialog's window, over the whole of it, above the frame
    // and the scrim. It takes no press and reaches no screen reader.
    const host = root.lastElementChild;
    if (!(host instanceof HTMLElement)) throw new Error('the dialog holds no place for an overlay');
    expect(host).not.toBe(frame);
    expect(host).not.toBe(scrimOf(frame));
    expect(host.style.zIndex).toBe(String(z.transition));
    expect(z.transition).toBeGreaterThan(z.overlay);
    expect(window.getComputedStyle(host).position).toBe('absolute');
    expect(window.getComputedStyle(host).pointerEvents).toBe('none');
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.childElementCount).toBe(0);

    openFromCell();
    // The photo is drawn in the dialog's window, not under it, and outside the frame that fades.
    const overlay = screen.getByTestId('transition.overlay');
    expect(host.contains(overlay)).toBe(true);
    expect(frame.contains(overlay)).toBe(false);
    expect(within(overlay).getByTestId('fixture.photo')).toBeTruthy();
    expect(screen.getAllByTestId('transition.overlay')).toHaveLength(1);
  });

  it('a closed dialog hosts nothing', () => {
    const view = renderWithProviders(<App dialog={probe({ open: false })} />);
    expect(screen.queryByTestId(PROBE)).toBeNull();
    openFromCell();
    // No dialog is up: the overlay is drawn where the app draws it, over the navigator.
    const overlay = screen.getByTestId('transition.overlay');
    const appHost = overlay.parentElement;
    expect(appHost?.style.zIndex).toBe(String(z.transition));

    // A dialog that opens takes the overlay into its window, and gives it back when it has gone.
    view.rerender(<App dialog={probe()} />);
    const frame = screen.getByTestId(PROBE);
    const moved = screen.getByTestId('transition.overlay');
    expect(windowOf(frame).contains(moved)).toBe(true);
    expect(appHost?.childElementCount).toBe(0);
    view.rerender(<App dialog={probe({ open: false })} />);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(screen.queryByTestId(PROBE)).toBeNull();
    expect(appHost?.contains(screen.getByTestId('transition.overlay'))).toBe(true);
    expect(screen.getAllByTestId('transition.overlay')).toHaveLength(1);
  });

  it('focus, Esc and onRequestClose are unchanged', () => {
    const onClose = vi.fn<() => void>();
    const onPress = vi.fn<() => void>();
    renderWithProviders(
      <App
        dialog={probe({
          onClose,
          actions: [{ label: 'Leave', variant: 'primary', onPress, testID: 'probe.leave' }],
        })}
      />,
    );
    openFromCell();
    const frame = screen.getByTestId(PROBE);
    expect(windowOf(frame).contains(screen.getByTestId('transition.overlay'))).toBe(true);
    // The frame is still the first view of the window, so focus starts inside it, and the place
    // of the overlay holds nothing that takes focus.
    expect(windowOf(frame).firstElementChild).toBe(frame);
    const host = windowOf(frame).lastElementChild;
    expect(host?.querySelector('[tabindex], a, button, input')).toBeNull();
    // With an overlay over it the dialog closes as it always has: Escape, then the scrim.
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    const scrim = screen.getByTestId(`${PROBE}-scrim`);
    expect(scrim.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(scrim);
    expect(onClose).toHaveBeenCalledTimes(2);
    // And a press goes through the overlay's place to the control under it.
    fireEvent.click(screen.getByTestId('probe.leave'));
    expect(onPress).toHaveBeenCalledTimes(1);
    // A dialog that may not be dismissed still is not.
    cleanup();
    onClose.mockReset();
    renderWithProviders(<App dialog={probe({ onClose, dismissible: false })} />);
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('over the on-screen keyboard', () => {
  const keyboard = fakeKeyboard();
  beforeEach(keyboard.install);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const withField = (given: Partial<DialogProps> = {}): DialogProps =>
    probe({
      children: <TextInput testID="probe.field" />,
      actions: [
        { label: 'Leave', variant: 'primary', onPress: () => undefined, testID: 'probe.leave' },
      ],
      ...given,
    });

  it('stands in what the keyboard leaves of the window, and takes the window back', () => {
    setViewport(320, 640);
    const root = windowRoot(draw(withField()), 640);
    const usual = root.style.paddingBottom;
    keyboard.tell('keyboardWillShow', 357, 283);
    expect(root.style.paddingBottom).toBe(`${String(283 + gutter.narrow)}px`);
    // The scrim still covers the whole window.
    expect(scrimOf(screen.getByTestId(PROBE)).parentElement).toBe(root);
    keyboard.tell('keyboardWillHide', 640, 283);
    expect(root.style.paddingBottom).toBe(usual);
  });

  it('knows a keyboard that gives its height and no place', () => {
    setViewport(320, 640);
    const root = windowRoot(draw(withField()), 640);
    keyboard.tell('keyboardDidShow', 0, 283);
    expect(root.style.paddingBottom).toBe(`${String(283 + gutter.narrow)}px`);
  });

  it('keeps its buttons out of what scrolls on a phone', () => {
    setViewport(320, 640);
    const frame = draw(withField());
    const button = within(frame).getByTestId('probe.leave');
    const field = within(frame).getByTestId('probe.field');
    const scroller = [...frame.children].find((part) => part.contains(field));
    if (scroller === undefined) throw new Error('the frame does not hold the field');
    expect(getComputedStyle(scroller).overflowY).toBe('auto');
    expect(getComputedStyle(scroller).flexShrink).toBe('1');
    expect(scroller.contains(button)).toBe(false);
  });

  it('keeps what is written in it when the phone is turned', () => {
    setViewport(360, 740);
    const frame = draw(withField());
    const field = within(frame).getByTestId('probe.field');
    act(() => {
      setViewport(740, 360);
      window.dispatchEvent(new Event('resize'));
    });
    expect(within(screen.getByTestId(PROBE)).getByTestId('probe.field')).toBe(field);
  });

  it('leaves what scrolls by itself alone', () => {
    setViewport(320, 640);
    const frame = draw(withField({ ownScroll: true }));
    const field = within(frame).getByTestId('probe.field');
    const holder = [...frame.children].find((part) => part.contains(field));
    expect(holder === undefined ? '' : getComputedStyle(holder).overflowY).not.toBe('auto');
  });

  it('leaves room for the focus ring of the last field that scrolls', () => {
    setViewport(320, 640);
    const frame = draw(withField());
    const field = within(frame).getByTestId('probe.field');
    const scroller = [...frame.children].find((part) => part.contains(field));
    const scrolled = scroller?.firstElementChild;
    if (scroller === undefined || !scrolled) throw new Error('the frame does not hold the field');
    const room = Number.parseFloat(getComputedStyle(scrolled).paddingBottom);
    expect(room).toBeGreaterThanOrEqual(rule.focus + rule.focusGap);
    // The buttons keep their place: the box gives back the room it takes.
    expect(Number.parseFloat(getComputedStyle(scroller).marginBottom)).toBe(-room);
  });

  it('listens only while it is open', () => {
    renderWithProviders(<Dialog {...withField({ open: false })} />);
    expect(keyboard.listening()).toBe(0);
  });
});

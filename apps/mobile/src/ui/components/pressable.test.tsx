import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { cloneElement, createElement, createRef } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openerNow } from '@/lib/opener';
import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { KEYBOARD_FOCUS } from '@/ui/focus';
import { motion } from '@/ui/motion';
import { color } from '@/ui/tokens';

import { hitSlopFor, InteractionPreview, OnGradientSurface, Pressable } from './pressable';
import type { InteractionPreviewState, PressableProps } from './pressable';
import { GROUND, PREVIEW, STATES } from './pressable.fixtures';
import { Text } from './text';

// The props each native Pressable receives, so the cases below can read what a phone is told: the
// web drops those props before they reach the page.
const pressables = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Pressable: (props: ReactNative.PressableProps): ReactElement => {
      pressables.props.push({ ...props });
      return createElement(actual.Pressable, props);
    },
  };
});

// What happened to a pressed link, in order: a case's own notes, and each address the router followed.
const followed = vi.hoisted(() => {
  const state: { order: string[] } = { order: [] };
  return state;
});

/** As much of a press event as the router's link reads and calls. */
type Pressed = { defaultPrevented?: boolean; preventDefault?: () => void } | undefined;

// The router's link hands `href`, the link role, `target` and `rel` to its one child as plain
// props, and the web's press target reads the last two only from its own anchor prop. It also hands
// the child a press handler of its own, which runs after the child's: unless that one has prevented
// the event's default, it follows the address and keeps the browser from loading the page itself.
// This stand-in does what the router does, so the cases below see the anchor a browser would get
// and the order a press runs in.
vi.mock('expo-router', () => ({
  Link: (props: {
    href: string;
    target?: string;
    rel?: string;
    children: ReactElement<{ onPress?: (event: Pressed) => void }>;
  }): ReactElement =>
    cloneElement(props.children, {
      href: props.href,
      role: 'link',
      target: props.target,
      rel: props.rel,
      onPress: (event: Pressed) => {
        props.children.props.onPress?.(event);
        if (event?.defaultPrevented === true) return;
        event?.preventDefault?.();
        followed.order.push(`follow ${props.href}`);
      },
    } as Record<string, unknown>), // the child's props are not known to the stand-in
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'idle',
  'pressed',
  'pressedIcon',
  'hovered',
  'focused',
  'disabled',
  'fill',
  'fillPressed',
  'fillHovered',
  'small',
  'link',
  'linkCurrent',
] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.pressable';
/** A pressed control: the scale alone, and no translate beside it. */
const MOVED = 'scale(0.96)';
/** A pressed icon button gives further. */
const MOVED_ICON = 'scale(0.9)';
/** A transform that changes nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

const line = <Text role="body">Open the office</Text>;

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(
  state: StateName,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState | undefined = PREVIEW[state],
): HTMLElement {
  cleanup();
  pressables.props = [];
  const element = <Pressable {...STATES[state]} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(STATES[state].testID);
}

type ProbeProps = Partial<PressableProps> & { preview?: InteractionPreviewState };

/** Renders one C-Pressable under the probe id, a button holding one line unless told otherwise. */
function draw(given: ProbeProps = {}, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  pressables.props = [];
  const { preview, ...props } = given;
  const element = (
    <Pressable role="button" label="Open the office" testID={PROBE} {...props}>
      {props.children ?? line}
    </Pressable>
  );
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(PROBE);
}

/** The props C-Pressable gave the native Pressable. */
function nativeProps(): Record<string, unknown> {
  const found = pressables.props.at(-1);
  if (found === undefined) {
    throw new Error('no native Pressable was rendered');
  }
  return found;
}

/** The clear box that reaches past a small drawing to the full target; null when there is none. */
function reachOf(target: HTMLElement): HTMLElement | null {
  const first = target.firstElementChild;
  return first instanceof HTMLElement && first.style.position === 'absolute' ? first : null;
}

/** The view that moves on press: the one that carries a transform. */
function mover(target: HTMLElement): HTMLElement | null {
  return target.querySelector<HTMLElement>('[style*="transform"]');
}

/**
 * Presses a key on the focused element as a browser does. jsdom sends the key events and stops
 * there; a browser also clicks a focused native control: a button on Enter and on Space, an anchor
 * with an address on Enter. A key event the page has cancelled clicks nothing.
 */
function pressKey(element: HTMLElement, key: 'Enter' | ' '): void {
  act(() => {
    element.focus();
  });
  const allowed = fireEvent.keyDown(element, { key });
  const isButton = element.tagName === 'BUTTON';
  const isAnchor = element.tagName === 'A' && element.hasAttribute('href');
  if (allowed && (isButton || (isAnchor && key === 'Enter'))) {
    fireEvent.click(element);
  }
  fireEvent.keyUp(element, { key });
}

/** A mouse pointer entering or leaving the element, as the web's hover tracking hears it. */
function movePointer(element: HTMLElement, type: 'pointerenter' | 'pointerleave'): void {
  act(() => {
    element.dispatchEvent(new window.PointerEvent(type, { pointerType: 'mouse' }));
  });
}

afterEach(() => {
  vi.useRealTimers();
  followed.order = [];
});

describe('Pressable', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const element = drawState(state, { theme });
        expect(element.textContent, state).toBe('Open the office');
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the twelve states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({
      pressed: { pressed: true },
      pressedIcon: { pressed: true },
      hovered: { hovered: true },
      focused: { focused: true },
      fillPressed: { pressed: true },
      fillHovered: { hovered: true },
    });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const element = drawState(state);
      const { role, label } = STATES[state];
      expect(screen.getByRole(role, { name: label }), state).toBe(element);
      expect(element.getAttribute('role'), state).toBe(role);
      expect(element.getAttribute('aria-label'), state).toBe(label);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const element = drawState(state);
      expect(element.getAttribute('data-testid'), state).toMatch(TEST_ID);
      expect(element.getAttribute('data-testid'), state).toBe(`gallery.pressable-${kebab(state)}`);
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const element = drawState(state, { reducedMotion: true }, { pressed: true });
      for (const part of [element, ...element.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
    // The same press moves the content where motion is allowed.
    const moving = drawState('idle', {}, { pressed: true });
    expect(mover(moving)?.style.transform).toBe(MOVED);
  });

  it('a click presses once and plays the named haptic', () => {
    // The haptic module keeps the time of the last haptic, which another case may have set moments
    // ago in any order, so this case's clock starts at a fixed time of its own.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 0, 1));
    const onPress = vi.fn();
    const element = draw({ onPress, haptic: 'light' });
    fireEvent.click(element);
    expect(onPress).toHaveBeenCalledTimes(1);
    // The handler is given nothing: the press event goes to `onPressEvent` alone.
    expect(onPress.mock.calls[0]).toHaveLength(0);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);

    // Each haptic name reaches the platform module as its own call.
    vi.advanceTimersByTime(1000);
    fireEvent.click(draw({ onPress, haptic: 'success' }));
    expect(onPress).toHaveBeenCalledTimes(2);
    expect(hapticsFake.calls).toEqual([
      { method: 'impact', weight: 'light' },
      { method: 'notify', kind: 'success' },
    ]);
  });

  it('a press without a haptic plays none', () => {
    const onPress = vi.fn();
    fireEvent.click(draw({ onPress }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('disabled ignores presses, says so and leaves the Tab order', () => {
    const onPress = vi.fn();
    const element = draw({ onPress, haptic: 'light', disabled: true });
    fireEvent.click(element);
    pressKey(element, 'Enter');
    pressKey(element, ' ');
    expect(onPress).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    expect(element.getAttribute('aria-disabled')).toBe('true');
    expect(element.getAttribute('tabindex')).toBe('-1');
    expect(nativeProps().disabled).toBe(true);
    expect(element.style.cursor).toBe('');

    const enabled = draw({ onPress });
    expect(enabled.getAttribute('aria-disabled')).toBeNull();
    expect(enabled.getAttribute('tabindex')).toBe('0');
    expect(enabled.style.cursor).toBe('pointer');
  });

  it('a control that waits is inactive, and keeps its Tab stop and its focus (D-971)', () => {
    const onPress = vi.fn();
    const onLongPress = vi.fn();
    const element = draw({ onPress, onLongPress, haptic: 'light', state: { busy: true } });
    fireEvent.click(element);
    pressKey(element, 'Enter');
    pressKey(element, ' ');
    expect(onPress).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    expect(nativeProps().onLongPress).toBeUndefined();
    // It says it is disabled, and busy.
    expect(element.getAttribute('aria-busy')).toBe('true');
    expect(element.getAttribute('aria-disabled')).toBe('true');
    // The attribute alone: the element is not switched off, so it stays a Tab stop and holds focus.
    expect(element.hasAttribute('disabled')).toBe(false);
    expect(element.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(element);
    // A phone hears the same from the state, and its press target is not switched off either.
    expect(nativeProps()['aria-disabled']).toBe(true);
    expect(nativeProps().disabled).toBeUndefined();

    // Every role, an element that is no button among them.
    const row = draw({ role: 'switch', onPress, state: { checked: true, busy: true } });
    pressKey(row, ' ');
    expect(onPress).not.toHaveBeenCalled();
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.getAttribute('tabindex')).toBe('0');

    // A control that is not waiting says nothing of the kind, to the page or to a phone.
    const idle = draw({ onPress, state: { busy: false } });
    expect(idle.getAttribute('aria-disabled')).toBeNull();
    expect(nativeProps()['aria-disabled']).toBe(false);
    fireEvent.click(idle);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('the wait ends, and the control is active again', () => {
    cleanup();
    const onPress = vi.fn();
    const probe = (busy: boolean, disabled = false): ReactElement => (
      <Pressable
        role="button"
        label="Open the office"
        testID={PROBE}
        onPress={onPress}
        disabled={disabled}
        state={{ busy }}
      >
        {line}
      </Pressable>
    );
    const view = renderWithProviders(probe(true));
    const element = screen.getByTestId(PROBE);
    act(() => {
      element.focus();
    });
    expect(element.getAttribute('aria-disabled')).toBe('true');
    view.rerender(probe(false));
    // The same element, with the focus it had while it waited.
    expect(screen.getByTestId(PROBE)).toBe(element);
    expect(document.activeElement).toBe(element);
    expect(element.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(element);
    expect(onPress).toHaveBeenCalledTimes(1);

    // A control that waits and is disabled as well is disabled: it leaves the Tab order.
    view.rerender(probe(true, true));
    expect(element.getAttribute('aria-disabled')).toBe('true');
    expect(element.getAttribute('tabindex')).toBe('-1');
    // When it is no longer disabled it still waits, and says so.
    view.rerender(probe(true));
    expect(element.getAttribute('aria-disabled')).toBe('true');
    expect(element.getAttribute('tabindex')).toBe('0');
    view.rerender(probe(false));
    expect(element.getAttribute('aria-disabled')).toBeNull();
  });

  it('a link that waits is not followed', () => {
    const onPress = vi.fn();
    const link = draw({
      role: 'link',
      href: '/office/fixture-office',
      onPress,
      state: { busy: true },
    });
    expect(link.tagName).not.toBe('A');
    expect(link.getAttribute('href')).toBeNull();
    expect(link.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(link);
    pressKey(link, 'Enter');
    expect(onPress).not.toHaveBeenCalled();
  });

  it('Enter and Space press a button, once each', () => {
    const onPress = vi.fn();
    const button = draw({ onPress });
    // A native button: the browser clicks it for both keys, and the page must not cancel either.
    expect(button.tagName).toBe('BUTTON');
    pressKey(button, 'Enter');
    expect(onPress).toHaveBeenCalledTimes(1);
    pressKey(button, ' ');
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('Enter follows a link and Space does not press it', () => {
    const onPress = vi.fn();
    const link = draw({ role: 'link', href: '/office/fixture-office', onPress });
    expect(link.tagName).toBe('A');
    // The router follows an in-app path itself and keeps the browser from loading it.
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    pressKey(link, ' ');
    expect(onPress).not.toHaveBeenCalled();
    pressKey(link, 'Enter');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('Enter presses a link with no address once, and Space does not press it', () => {
    const onPress = vi.fn();
    const link = draw({ role: 'link', onPress });
    // No anchor: the browser follows nothing and clicks nothing for either key, so the page presses.
    expect(link.tagName).toBe('DIV');
    expect(link.getAttribute('role')).toBe('link');
    pressKey(link, ' ');
    expect(onPress).not.toHaveBeenCalled();
    pressKey(link, 'Enter');
    expect(onPress).toHaveBeenCalledTimes(1);
    // A held Enter presses once.
    fireEvent.keyDown(link, { key: 'Enter' });
    fireEvent.keyDown(link, { key: 'Enter', repeat: true });
    fireEvent.keyUp(link, { key: 'Enter' });
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('Enter does not press a disabled link with no address', () => {
    const onPress = vi.fn();
    const link = draw({ role: 'link', onPress, disabled: true });
    fireEvent.keyDown(link, { key: 'Enter' });
    fireEvent.keyUp(link, { key: 'Enter' });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('Enter and Space press every other role, once each', () => {
    for (const role of ['checkbox', 'radio', 'switch', 'tab', 'menuitem', 'option'] as const) {
      const onPress = vi.fn();
      const element = draw({ role, onPress });
      // Not a native control: no browser clicks it for a key, so the page does.
      expect(element.tagName, role).toBe('DIV');
      pressKey(element, 'Enter');
      expect(onPress, role).toHaveBeenCalledTimes(1);
      pressKey(element, ' ');
      expect(onPress, role).toHaveBeenCalledTimes(2);
    }
  });

  it('Space is cancelled where the page presses, so the page does not scroll', () => {
    const checkbox = draw({ role: 'checkbox', onPress: vi.fn() });
    expect(fireEvent.keyDown(checkbox, { key: ' ' })).toBe(false);
    // A native button keeps its own behaviour: nothing is cancelled.
    const button = draw({ onPress: vi.fn() });
    expect(fireEvent.keyDown(button, { key: ' ' })).toBe(true);
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  });

  it('a held Space presses once, and no other key presses', () => {
    const onPress = vi.fn();
    const checkbox = draw({ role: 'checkbox', onPress });
    fireEvent.keyDown(checkbox, { key: ' ' });
    fireEvent.keyDown(checkbox, { key: ' ', repeat: true });
    fireEvent.keyDown(checkbox, { key: ' ', repeat: true });
    fireEvent.keyUp(checkbox, { key: ' ' });
    expect(onPress).toHaveBeenCalledTimes(1);
    for (const key of ['a', 'Tab', 'Escape', 'ArrowDown']) {
      fireEvent.keyDown(checkbox, { key });
      fireEvent.keyUp(checkbox, { key });
    }
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('Space does not press a disabled control of another role', () => {
    const onPress = vi.fn();
    const checkbox = draw({ role: 'checkbox', onPress, disabled: true });
    fireEvent.keyDown(checkbox, { key: ' ' });
    fireEvent.keyUp(checkbox, { key: ' ' });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('a key press plays the haptic once', () => {
    const onPress = vi.fn();
    const checkbox = draw({ role: 'checkbox', onPress, haptic: 'selection' });
    pressKey(checkbox, ' ');
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('hitSlopFor brings a small drawing up to the 44-point target', () => {
    expect(hitSlopFor({ width: 36, height: 36 })).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    expect(hitSlopFor({ width: 120, height: 32 })).toEqual({
      top: 6,
      bottom: 6,
      left: 0,
      right: 0,
    });
    expect(hitSlopFor({ width: 44, height: 44 })).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(hitSlopFor({ width: 80, height: 56 })).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(hitSlopFor(undefined)).toBeUndefined();
  });

  it('a target never reaches past the room it is given, and takes what it lacks on the other side', () => {
    const line = { width: 60, height: 18 };
    // 26 points are missing: 13 on each side where there is room.
    expect(hitSlopFor(line)).toMatchObject({ top: 13, bottom: 13 });
    expect(hitSlopFor(line, { top: 20, bottom: 20 })).toMatchObject({ top: 13, bottom: 13 });
    expect(hitSlopFor(line, { top: 0 })).toMatchObject({ top: 0, bottom: 26 });
    expect(hitSlopFor(line, { bottom: 8 })).toMatchObject({ top: 18, bottom: 8 });
    // With no room for all of it on either side the target stays short, and overlaps nothing.
    expect(hitSlopFor(line, { top: 4, bottom: 8 })).toMatchObject({ top: 4, bottom: 8 });
    const reach = reachOf(draw({ drawn: line, room: { top: 0 } }));
    expect([reach?.style.top, reach?.style.bottom]).toEqual(['0px', '-26px']);
    expect(nativeProps().hitSlop).toMatchObject({ top: 0, bottom: 26 });
  });

  it('the drawn size reaches the press target as hit slop', () => {
    drawState('small');
    expect(nativeProps().hitSlop).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    drawState('idle');
    expect(nativeProps().hitSlop).toBeUndefined();
  });

  it('the target reaches past a small drawing on the page as well, where there is no hit slop', () => {
    // A 36-point square: 4 points on every side make the 44-point target.
    const small = reachOf(drawState('small'));
    expect(small?.style.top).toBe('-4px');
    expect(small?.style.bottom).toBe('-4px');
    expect(small?.style.left).toBe('-4px');
    expect(small?.style.right).toBe('-4px');
    // 120 by 32: 6 points above and below, and nothing at the sides.
    const wide = reachOf(draw({ drawn: { width: 120, height: 32 } }));
    expect(wide?.style.top).toBe('-6px');
    expect(wide?.style.bottom).toBe('-6px');
    expect(wide?.style.left).toBe('0px');
    expect(wide?.style.right).toBe('0px');
    // A drawing that meets the target, and one of no stated size, have nothing to add.
    expect(reachOf(draw({ drawn: { width: 44, height: 44 } }))).toBeNull();
    expect(reachOf(draw({ drawn: { width: 80, height: 56 } }))).toBeNull();
    expect(reachOf(drawState('idle'))).toBeNull();
    expect(drawState('idle').querySelector('[style*="position: absolute"]')).toBeNull();
  });

  it('what reaches past the drawing is part of the press target', () => {
    const onPress = vi.fn();
    const element = draw({ onPress, drawn: { width: 36, height: 36 } });
    const reach = reachOf(element);
    expect(reach).not.toBeNull();
    // It is clear and empty, it sits under the content, and nothing clips it.
    expect(reach?.textContent).toBe('');
    expect(reach?.style.backgroundColor).toBe('');
    expect(reach?.nextElementSibling?.textContent).toBe('Open the office');
    expect(element.style.overflow).toBe('');
    // It stays where it is when the content moves.
    expect(mover(element)?.contains(reach)).toBe(false);
    fireEvent.click(reach ?? document.body);
    expect(onPress).toHaveBeenCalledTimes(1);

    // A link is followed from it, and a disabled control ignores it.
    const followed = vi.fn();
    const link = draw({
      role: 'link',
      href: '/office/fixture-office',
      onPress: followed,
      drawn: { width: 36, height: 36 },
    });
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    expect(reachOf(link)?.parentElement?.tagName).toBe('A');
    fireEvent.click(reachOf(link) ?? document.body);
    expect(followed).toHaveBeenCalledTimes(1);

    const ignored = vi.fn();
    const disabled = draw({ onPress: ignored, disabled: true, drawn: { width: 36, height: 36 } });
    fireEvent.click(reachOf(disabled) ?? document.body);
    expect(ignored).not.toHaveBeenCalled();
  });

  it('a pointer over what reaches past the drawing is over the control', () => {
    const element = draw({ hover: 'fill', feedback: 'fill', drawn: { width: 36, height: 36 } });
    const reach = reachOf(element);
    expect(reach).not.toBeNull();
    // The reach is inside the target, so the target hears the pointer that enters it.
    expect(element.contains(reach)).toBe(true);
    movePointer(element, 'pointerenter');
    expect(element.style.backgroundColor).toBe(written('#E4E8F6'));
    // The fill stays on the drawing: the reach paints nothing.
    expect(reach?.style.backgroundColor).toBe('');
    movePointer(element, 'pointerleave');
    expect(element.style.backgroundColor).toBe('');
  });

  it('a pressed fill paints pressedBg', () => {
    expect(drawState('fillPressed').style.backgroundColor).toBe(written('#E4E8F6'));
    expect(drawState('fillPressed', { theme: 'dark' }).style.backgroundColor).toBe(
      written('#272C52'),
    );
    // Without a press, and for a control that only moves, nothing is painted.
    expect(drawState('fill').style.backgroundColor).toBe('');
    const moving = drawState('pressed');
    expect(moving.style.backgroundColor).toBe('');
    expect(mover(moving)?.style.backgroundColor).toBe('');
    expect(draw({ feedback: 'none', preview: { pressed: true } }).style.backgroundColor).toBe('');
  });

  it('content that moves carries the fill, so the fill stays inside the outline', () => {
    const pressed = draw({ feedback: 'moveAndFill', preview: { pressed: true } });
    expect(mover(pressed)?.style.backgroundColor).toBe(written('#E4E8F6'));
    expect(mover(pressed)?.style.borderRadius).toBe('16px');
    expect(mover(pressed)?.style.transform).toBe(MOVED);
    expect(pressed.style.backgroundColor).toBe('');

    for (const feedback of ['move', 'moveAndFill'] as const) {
      const hovered = draw({ feedback, hover: 'fill', preview: { hovered: true } });
      expect(mover(hovered)?.style.backgroundColor, feedback).toBe(written('#E4E8F6'));
      expect(hovered.style.backgroundColor, feedback).toBe('');
    }
    const dark = draw(
      { feedback: 'moveAndFill', radius: 0, preview: { pressed: true } },
      { theme: 'dark' },
    );
    expect(mover(dark)?.style.backgroundColor).toBe(written('#272C52'));
    expect(mover(dark)?.style.borderRadius).toBe('0px');
    // At rest the moving view paints nothing.
    expect(mover(draw({ feedback: 'moveAndFill', hover: 'fill' }))?.style.backgroundColor).toBe('');
  });

  it('a hover fill paints hoverBg under a pointer', () => {
    expect(drawState('fillHovered').style.backgroundColor).toBe(written('#E4E8F6'));
    expect(drawState('fillHovered', { theme: 'dark' }).style.backgroundColor).toBe(
      written('#272C52'),
    );
    // A real pointer does the same, and the fill goes when it leaves.
    const element = drawState('fill');
    movePointer(element, 'pointerenter');
    expect(element.style.backgroundColor).toBe(written('#E4E8F6'));
    movePointer(element, 'pointerleave');
    expect(element.style.backgroundColor).toBe('');
    // hover is 'none' unless asked.
    expect(drawState('hovered').style.backgroundColor).toBe('');
  });

  it('focus draws the ring outside the control, following its radius', () => {
    const forced = drawState('focused');
    expect(forced.style.outlineStyle).toBe('solid');
    expect(forced.style.outlineWidth).toBe('3px');
    expect(forced.style.outlineColor).toBe(written('#7A3FF2'));
    expect(forced.style.outlineOffset).toBe('2px');
    expect(forced.style.borderRadius).toBe('16px');
    expect(drawState('focused', { theme: 'dark' }).style.outlineColor).toBe(written('#A48BFF'));

    // At the window's edge the whole ring stands inside the control.
    cleanup();
    renderWithProviders(
      <InteractionPreview state={{ focused: true }}>
        <Pressable role="button" label="At the edge" ringInside={true} testID="probe.edge" />
      </InteractionPreview>,
    );
    const atEdge = screen.getByTestId('probe.edge');
    expect(atEdge.style.outlineWidth).toBe('0px');
    const inside = atEdge.lastElementChild as HTMLElement;
    expect(inside.style.borderTopWidth).toBe('3px');
    expect(inside.style.borderTopColor).toBe(written('#7A3FF2'));

    // Real focus draws the same ring, and it goes with the focus.
    const element = drawState('idle');
    expect(element.style.outlineStyle).toBe('');
    act(() => {
      element.focus();
    });
    expect(element.style.outlineStyle).toBe('solid');
    expect(element.style.outlineWidth).toBe('3px');
    expect(element.style.outlineOffset).toBe('2px');
    act(() => {
      element.blur();
    });
    expect(element.style.outlineStyle).toBe('');
  });

  it('a ring inside the control lies over what the control holds, for the keyboard alone', () => {
    const target = draw({ ringInside: true, radius: 8, children: line });
    const matches = target.matches.bind(target);
    let byKeyboard = false;
    vi.spyOn(target, 'matches').mockImplementation((selector: string) =>
      selector === KEYBOARD_FOCUS ? byKeyboard : matches(selector),
    );
    const held = target.childElementCount;
    act(() => {
      target.focus();
    });
    // A press left the focus here.
    expect(target.childElementCount).toBe(held);
    act(() => {
      target.blur();
    });
    byKeyboard = true;
    act(() => {
      target.focus();
    });
    // The last thing drawn: a ground of the content, however solid, lies under it.
    expect(target.childElementCount).toBe(held + 1);
    const ring = target.lastElementChild as HTMLElement;
    expect(ring.style.position).toBe('absolute');
    expect([ring.style.top, ring.style.right, ring.style.bottom, ring.style.left]).toEqual([
      '0px',
      '0px',
      '0px',
      '0px',
    ]);
    expect(ring.style.borderTopWidth).toBe('3px');
    expect(ring.style.borderRadius).toBe('8px');
    expect(ring.getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(ring).pointerEvents).toBe('none');
    // The browser draws none of its own beside it.
    expect(target.style.outlineWidth).toBe('0px');
    act(() => {
      target.blur();
    });
    expect(target.childElementCount).toBe(held);
  });

  it('the radius is the corner of the box, the fills and the ring', () => {
    expect(draw().style.borderRadius).toBe('16px');
    const square = draw({ radius: 0, preview: { focused: true } });
    expect(square.style.borderRadius).toBe('0px');
    expect(square.style.outlineStyle).toBe('solid');
    expect(draw({ radius: 9999 }).style.borderRadius).toBe('9999px');
  });

  it('tells its content of a focus the keyboard gave, and of no other', () => {
    const seen: boolean[] = [];
    const children: PressableProps['children'] = (state) => {
      seen.push(state.focused);
      return line;
    };
    const target = draw({ children });
    const matches = target.matches.bind(target);
    let byKeyboard = false;
    vi.spyOn(target, 'matches').mockImplementation((selector: string) =>
      selector === KEYBOARD_FOCUS ? byKeyboard : matches(selector),
    );
    act(() => {
      target.focus();
    });
    // A press left the focus here: the words it holds are not marked.
    expect(seen.at(-1)).toBe(false);
    act(() => {
      target.blur();
    });
    byKeyboard = true;
    act(() => {
      target.focus();
    });
    expect(seen.at(-1)).toBe(true);
    act(() => {
      target.blur();
    });
    expect(seen.at(-1)).toBe(false);
  });

  it('a fill can reach past the content at its sides, which stays where it is', () => {
    const outset = { outset: 8, hover: 'fill', preview: { hovered: true } } as const;
    const filled = draw({ ...outset, feedback: 'fill' });
    expect(filled.style.marginLeft).toBe('-8px');
    expect(filled.style.marginRight).toBe('-8px');
    expect(filled.style.paddingLeft).toBe('8px');
    expect(filled.style.paddingRight).toBe('8px');
    expect(filled.style.borderRadius).toBe('16px');
    // Content that moves carries the fill, and with it the room.
    const moving = draw({ ...outset, feedback: 'moveAndFill' });
    expect(moving.style.marginLeft).toBe('-8px');
    expect(moving.style.paddingLeft).toBe('');
    expect(mover(moving)?.style.paddingLeft).toBe('8px');
    expect(mover(moving)?.style.borderRadius).toBe('16px');
    // Without it the box is the content's own.
    expect(draw({ hover: 'fill' }).style.marginLeft).toBe('');
  });

  it('a pressed control moves its content, and a filled one does not', () => {
    expect(mover(drawState('pressed'))?.style.transform).toBe(MOVED);
    expect(
      mover(draw({ feedback: 'moveAndFill', preview: { pressed: true } }))?.style.transform,
    ).toBe(MOVED);
    expect(mover(drawState('idle'))?.style.transform).toBe('scale(1)');
    // 'fill' and 'none' hold the content still: no moving view is drawn at all.
    expect(mover(drawState('fillPressed'))).toBeNull();
    expect(mover(draw({ feedback: 'none', preview: { pressed: true } }))).toBeNull();
  });

  it('the press is a scale and never a move, and an icon button scales further', () => {
    const control = mover(drawState('pressed'));
    expect(control?.style.transform).toBe(MOVED);
    expect(control?.style.transform).toBe(`scale(${String(motion.scale.press)})`);
    const icon = mover(drawState('pressedIcon'));
    expect(icon?.style.transform).toBe(MOVED_ICON);
    expect(icon?.style.transform).toBe(`scale(${String(motion.scale.pressIcon)})`);
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const element = drawState(state, { theme }, { pressed: true });
        for (const part of [element, ...element.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).not.toContain('translate');
        }
      }
    }
    // At rest the icon button is at its size.
    expect(mover(draw({ pressScale: 'icon' }))?.style.transform).toBe('scale(1)');
    // Under reduced motion neither kind scales.
    const still = draw({ pressScale: 'icon', preview: { pressed: true } }, { reducedMotion: true });
    expect(mover(still)?.style.transform).toBe('scale(1)');
  });

  it('on a gradient surface the ring is drawn in the color that shows there', () => {
    for (const theme of ['light', 'dark'] as const) {
      cleanup();
      renderWithProviders(
        <OnGradientSurface>
          <InteractionPreview state={{ focused: true }}>
            <Pressable role="button" label="Open the office" testID={PROBE}>
              {line}
            </Pressable>
          </InteractionPreview>
        </OnGradientSurface>,
        { theme },
      );
      const onSurface = screen.getByTestId(PROBE);
      expect(onSurface.style.outlineStyle, theme).toBe('solid');
      expect(onSurface.style.outlineWidth, theme).toBe('3px');
      expect(onSurface.style.outlineOffset, theme).toBe('2px');
      expect(onSurface.style.outlineColor, theme).toBe(written(color[theme].focusRingOnHero));
      expect(onSurface.style.outlineColor, theme).toBe(written('#FFFFFF'));
    }
    // Off a surface it stays the focus ring's own color.
    expect(draw({ preview: { focused: true } }).style.outlineColor).toBe(written('#7A3FF2'));
  });

  it('under reduced motion a press does not move and tells the control to swap its fill', () => {
    const seen: { pressed: boolean; swapsFill: boolean }[] = [];
    const children: PressableProps['children'] = (state) => {
      seen.push({ pressed: state.pressed, swapsFill: state.swapsFill });
      return line;
    };
    const reduced = draw({ children, preview: { pressed: true } }, { reducedMotion: true });
    expect(mover(reduced)?.style.transform).toBe('scale(1)');
    expect(seen.at(-1)).toEqual({ pressed: true, swapsFill: true });

    const moving = draw({ children, preview: { pressed: true } });
    expect(mover(moving)?.style.transform).toBe(MOVED);
    expect(seen.at(-1)).toEqual({ pressed: true, swapsFill: false });

    draw({ children }, { reducedMotion: true });
    expect(seen.at(-1)).toEqual({ pressed: false, swapsFill: false });
  });

  it('a real press moves the content and lets go of it', () => {
    const seen: boolean[] = [];
    const element = draw({
      role: 'checkbox',
      onPress: vi.fn(),
      children: (state) => {
        seen.push(state.pressed);
        return line;
      },
    });
    fireEvent.keyDown(element, { key: 'Enter' });
    expect(mover(element)?.style.transform).toBe(MOVED);
    expect(seen.at(-1)).toBe(true);
    fireEvent.keyUp(element, { key: 'Enter' });
    expect(mover(element)?.style.transform).toBe('scale(1)');
    expect(seen.at(-1)).toBe(false);
  });

  it('the children function reads hover and focus, forced or real', () => {
    const seen: { hovered: boolean; focused: boolean }[] = [];
    const children: PressableProps['children'] = (state) => {
      seen.push({ hovered: state.hovered, focused: state.focused });
      return line;
    };
    draw({ children, preview: { hovered: true } });
    expect(seen.at(-1)).toEqual({ hovered: true, focused: false });
    draw({ children, preview: { focused: true } });
    expect(seen.at(-1)).toEqual({ hovered: false, focused: true });

    const element = draw({ children });
    expect(seen.at(-1)).toEqual({ hovered: false, focused: false });
    movePointer(element, 'pointerenter');
    expect(seen.at(-1)).toEqual({ hovered: true, focused: false });
    act(() => {
      element.focus();
    });
    expect(seen.at(-1)).toEqual({ hovered: true, focused: true });
    movePointer(element, 'pointerleave');
    act(() => {
      element.blur();
    });
    expect(seen.at(-1)).toEqual({ hovered: false, focused: false });
  });

  it('a link notes itself as what the next screen is opened from', () => {
    const link = draw({ role: 'link', href: '/office/fixture-office' });
    act(() => {
      link.focus();
    });
    fireEvent.click(link);
    // The page under the next screen goes out of reach, and its focus is lost, before that screen is drawn.
    act(() => {
      link.blur();
    });
    expect(openerNow()).toBe(link);
  });

  it('calls onPress then follows href', () => {
    const address = '/office/fixture-office';
    const link = draw({
      role: 'link',
      href: address,
      onPress: () => {
        followed.order.push('onPress');
      },
    });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe(address);
    // The control's own handler first, then the address, exactly once each. The page loads
    // nothing: the router keeps the browser from following the anchor itself.
    expect(fireEvent.click(link)).toBe(false);
    expect(followed.order).toEqual(['onPress', `follow ${address}`]);
    // The handler never keeps the link from being followed, and a haptic changes nothing of it.
    followed.order = [];
    const felt = draw({
      role: 'link',
      href: address,
      haptic: 'light',
      onPress: () => {
        followed.order.push('onPress');
      },
    });
    fireEvent.click(felt);
    expect(followed.order).toEqual(['onPress', `follow ${address}`]);
    // A link with an address and no handler is followed as before.
    followed.order = [];
    const plain = draw({ role: 'link', href: address });
    fireEvent.click(plain);
    expect(followed.order).toEqual([`follow ${address}`]);
    // A link that waits, and a disabled one, run neither.
    followed.order = [];
    for (const off of [{ state: { busy: true } }, { disabled: true }]) {
      const still = draw({
        role: 'link',
        href: address,
        onPress: () => {
          followed.order.push('onPress');
        },
        ...off,
      });
      fireEvent.click(still);
    }
    expect(followed.order).toEqual([]);
  });

  it('onPressEvent receives the press event', () => {
    const seen: { metaKey: unknown; type: unknown }[] = [];
    const read = (event: { type?: unknown; nativeEvent: object }): void => {
      const native: { metaKey?: unknown } = event.nativeEvent;
      seen.push({ metaKey: native.metaKey, type: event.type });
    };
    // A click with the key that opens a link in a new tab: the handler reads the key from the event.
    fireEvent.click(draw({ onPressEvent: read }), { metaKey: true });
    fireEvent.click(draw({ onPressEvent: read }));
    expect(seen).toEqual([
      { metaKey: true, type: 'click' },
      { metaKey: false, type: 'click' },
    ]);
    // A link's handler is given the same event the link is followed by.
    seen.length = 0;
    const link = draw({ role: 'link', href: '/office/fixture-office', onPressEvent: read });
    fireEvent.click(link, { metaKey: true });
    expect(seen).toEqual([{ metaKey: true, type: 'click' }]);
    // A key press is a press too: Space on a role the page presses by a click of its own.
    seen.length = 0;
    pressKey(draw({ role: 'checkbox', onPressEvent: read }), ' ');
    expect(seen).toEqual([{ metaKey: false, type: 'click' }]);
  });

  it('onPress is called with nothing, however the control is pressed', () => {
    // A function a caller handed over may take a value of its own first: it is never the event.
    const onPress = vi.fn();
    fireEvent.click(draw({ onPress }), { metaKey: true });
    pressKey(draw({ role: 'checkbox', onPress }), ' ');
    fireEvent.click(draw({ role: 'link', href: '/office/fixture-office', onPress }));
    // A screen reader's activation of an option outside the Tab order.
    draw({ role: 'option', focusable: false, onPress });
    const activate = nativeProps().onAccessibilityAction;
    if (typeof activate !== 'function') throw new Error('Missing activation handler');
    activate({ nativeEvent: { actionName: 'activate' } });
    expect(onPress.mock.calls).toEqual([[], [], [], []]);
  });

  it('the event handler runs before the plain one, and both hear one press', () => {
    const order: string[] = [];
    const element = draw({
      onPressEvent: (event) => {
        order.push(`event ${String(event.type)}`);
      },
      onPress: (...given: unknown[]) => {
        order.push(`plain ${String(given.length)}`);
      },
    });
    fireEvent.click(element);
    expect(order).toEqual(['event click', 'plain 0']);
    // A control that waits tells neither.
    order.length = 0;
    fireEvent.click(
      draw({
        state: { busy: true },
        onPressEvent: () => order.push('event'),
        onPress: () => order.push('plain'),
      }),
    );
    expect(order).toEqual([]);
  });

  it('a prevented press does not follow the link', () => {
    const address = '/office/fixture-office';
    const taken = draw({
      role: 'link',
      href: address,
      haptic: 'light',
      onPressEvent: (event) => {
        followed.order.push('onPressEvent');
        event.preventDefault();
      },
    });
    // The handler took the press: it ran once, the haptic played, and the address was not followed.
    const browserFollows = fireEvent.click(taken);
    expect(followed.order).toEqual(['onPressEvent']);
    expect(hapticsFake.calls).toHaveLength(1);
    // The browser does not load the anchor's address either: the click itself is cancelled.
    expect(browserFollows).toBe(false);

    // A handler that prevents nothing leaves the link to be followed, after it.
    followed.order = [];
    const left = draw({
      role: 'link',
      href: address,
      onPress: () => {
        followed.order.push('onPress');
      },
    });
    fireEvent.click(left);
    expect(followed.order).toEqual(['onPress', `follow ${address}`]);
  });

  it('an in-app address renders an anchor in the same tab', () => {
    const link = drawState('link');
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/dev/gallery');
    expect(link.getAttribute('target')).toBeNull();
    expect(link.getAttribute('rel')).toBeNull();
    // Without an address there is no anchor.
    expect(drawState('idle').tagName).toBe('BUTTON');
    expect(drawState('idle').getAttribute('href')).toBeNull();
  });

  it('an outside link opens in a new tab and tells the other site nothing', () => {
    const link = draw({ role: 'link', href: 'https://www.example.test/a', external: true });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('https://www.example.test/a');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  });

  it('a disabled link cannot be followed', () => {
    const onPress = vi.fn();
    const link = draw({ role: 'link', href: '/office/fixture-office', disabled: true, onPress });
    expect(link.tagName).not.toBe('A');
    expect(link.getAttribute('href')).toBeNull();
    expect(link.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(link);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('a long press waits 500 ms and reaches the caller, with nothing', () => {
    const onLongPress = vi.fn();
    draw({ onLongPress });
    expect(nativeProps().delayLongPress).toBe(500);
    // The press target hands its handler the event of the long press: the caller is given none.
    const held = nativeProps().onLongPress;
    if (typeof held !== 'function') throw new Error('Missing long press handler');
    held({ nativeEvent: { pageX: 1, pageY: 1 } });
    expect(onLongPress.mock.calls).toEqual([[]]);
    draw();
    expect(nativeProps().onLongPress).toBeUndefined();
  });

  it('the hint and the state reach screen readers', () => {
    const element = draw({
      role: 'tab',
      hint: 'Shows the filing steps',
      state: { selected: true, expanded: false, busy: true },
    });
    expect(nativeProps().accessibilityHint).toBe('Shows the filing steps');
    expect(element.getAttribute('aria-selected')).toBe('true');
    expect(element.getAttribute('aria-expanded')).toBe('false');
    expect(element.getAttribute('aria-busy')).toBe('true');
    expect(element.getAttribute('aria-checked')).toBeNull();

    expect(draw({ role: 'checkbox', state: { checked: true } }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const plain = draw();
    for (const name of ['aria-selected', 'aria-checked', 'aria-expanded', 'aria-busy']) {
      expect(plain.getAttribute(name), name).toBeNull();
    }
  });

  it('marks the current link with aria-current and never aria-selected', () => {
    const current = drawState('linkCurrent');
    expect(current.tagName).toBe('A');
    expect(current.getAttribute('role')).toBe('link');
    expect(current.getAttribute('aria-current')).toBe('page');
    // A link may not carry aria-selected: the selected state a phone reads stays off the page.
    expect(current.hasAttribute('aria-selected')).toBe(false);

    // Whatever state comes with it, the current item never writes aria-selected.
    for (const selected of [true, false]) {
      const stated = draw({
        role: 'link',
        href: '/dev/gallery',
        current: true,
        state: { selected },
      });
      expect(stated.getAttribute('aria-current'), String(selected)).toBe('page');
      expect(stated.hasAttribute('aria-selected'), String(selected)).toBe(false);
    }

    // A link that is not the current one has neither attribute.
    const other = drawState('link');
    expect(other.hasAttribute('aria-current')).toBe(false);
    expect(other.hasAttribute('aria-selected')).toBe(false);
    expect(
      draw({ role: 'link', href: '/dev/gallery', current: false }).hasAttribute('aria-current'),
    ).toBe(false);
  });

  it('gives the current link the selected state on phones', () => {
    // A phone has no aria-current: its screen reader announces the selected state.
    drawState('linkCurrent');
    expect(nativeProps().accessibilityState).toEqual({ selected: true });
    expect(nativeProps()['aria-current']).toBe('page');
    // A phone lets aria-selected win over the selected state, so it is undefined, never false.
    expect(nativeProps()['aria-selected']).toBeUndefined();
    draw({ role: 'link', href: '/dev/gallery', current: true, state: { selected: false } });
    expect(nativeProps().accessibilityState).toEqual({ selected: true });
    expect(nativeProps()['aria-selected']).toBeUndefined();

    // The same link when it is not the current one is not selected.
    for (const props of [{}, { current: false }]) {
      draw({ role: 'link', href: '/dev/gallery', ...props });
      expect(nativeProps().accessibilityState).toBeUndefined();
      expect(nativeProps()['aria-current']).toBeUndefined();
      expect(nativeProps()['aria-selected']).toBeUndefined();
    }

    // The roles that take a selected state still get it from `state`, on the page and on a phone.
    const tab = draw({ role: 'tab', state: { selected: true } });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(nativeProps()['aria-selected']).toBe(true);
    expect(nativeProps().accessibilityState).toBeUndefined();
  });

  it('a toggle button is pressed on the page and selected on a phone, and never aria-selected', () => {
    for (const selected of [true, false]) {
      const toggle = draw({ state: { selected } });
      expect(toggle.getAttribute('role'), String(selected)).toBe('button');
      // ARIA does not allow aria-selected on a button: the page says pressed.
      expect(toggle.hasAttribute('aria-selected'), String(selected)).toBe(false);
      expect(toggle.getAttribute('aria-pressed'), String(selected)).toBe(String(selected));
      // A phone has no pressed state: its screen reader announces the selected one.
      expect(nativeProps().accessibilityState, String(selected)).toEqual({ selected });
      expect(nativeProps()['aria-selected'], String(selected)).toBeUndefined();
    }

    // A button that is no toggle says neither.
    const plain = draw();
    expect(plain.hasAttribute('aria-pressed')).toBe(false);
    expect(plain.hasAttribute('aria-selected')).toBe(false);
    expect(nativeProps().accessibilityState).toBeUndefined();

    // The other roles that may not carry aria-selected say nothing on the page, and a phone still
    // reads the selected state.
    for (const role of ['link', 'checkbox', 'radio', 'switch', 'menuitem'] as const) {
      const element = draw({ role, state: { selected: true } });
      expect(element.hasAttribute('aria-selected'), role).toBe(false);
      expect(element.hasAttribute('aria-pressed'), role).toBe(false);
      expect(nativeProps().accessibilityState, role).toEqual({ selected: true });
      expect(nativeProps()['aria-selected'], role).toBeUndefined();
    }

    // A tab and an option keep aria-selected, and never say pressed.
    for (const role of ['tab', 'option'] as const) {
      const element = draw({ role, state: { selected: true } });
      expect(element.getAttribute('aria-selected'), role).toBe('true');
      expect(element.hasAttribute('aria-pressed'), role).toBe(false);
      expect(nativeProps().accessibilityState, role).toBeUndefined();
    }
  });

  it('an empty label leaves the name to the text inside', () => {
    const element = draw({ role: 'link', href: '/dev/gallery', label: '' });
    expect(element.hasAttribute('aria-label')).toBe(false);
    expect(screen.getByRole('link', { name: 'Open the office' })).toBe(element);
  });

  it('not focusable still presses', () => {
    for (const role of ['button', 'radio', 'option'] as const) {
      const onPress = vi.fn();
      const element = draw({ role, focusable: false, onPress });
      // Out of the Tab order on the page, and a phone is told the same.
      expect(element.getAttribute('tabindex'), role).toBe('-1');
      expect(nativeProps().focusable, role).toBe(false);
      // It is no disabled control: it says nothing of the kind and a press reaches the caller.
      expect(element.getAttribute('aria-disabled'), role).toBeNull();
      expect(element.style.cursor, role).toBe('pointer');
      fireEvent.click(element);
      pressKey(element, 'Enter');
      expect(onPress, role).toHaveBeenCalledTimes(2);
    }
    // Without the prop a control keeps its place in the Tab order, and a phone is told nothing.
    expect(draw({ role: 'radio' }).getAttribute('tabindex')).toBe('0');
    expect(nativeProps().focusable).toBeUndefined();
    expect(draw({ role: 'radio', focusable: true }).getAttribute('tabindex')).toBe('0');
  });

  it('keeps an activation action on enabled options outside the Tab order', () => {
    for (const role of ['radio', 'menuitem', 'option', 'tab', 'checkbox'] as const) {
      const presses: string[] = [];
      const props = {
        ...STATES.idle,
        testID: PROBE,
        role,
        focusable: false,
        onPress: () => presses.push(role),
      };
      const target = draw(props);
      expect(target.getAttribute('tabindex')).toBe('-1');
      expect(nativeProps().accessibilityActions).toEqual([{ name: 'activate' }]);
      const dispatch = nativeProps().onAccessibilityAction;
      if (typeof dispatch !== 'function') throw new Error('Missing activation handler');
      dispatch({ nativeEvent: { actionName: 'increment' } });
      expect(presses).toEqual([]);
      dispatch({ nativeEvent: { actionName: 'activate' } });
      expect(presses).toEqual([role]);
      for (const state of [{ disabled: true }, { state: { busy: true } }, { focusable: true }]) {
        draw({ ...props, ...state });
        expect(nativeProps().accessibilityActions).toBeUndefined();
        expect(nativeProps().onAccessibilityAction).toBeUndefined();
      }
    }
  });

  it('a control that takes no touch is opened by a screen reader through its own action', () => {
    const onPress = vi.fn();
    for (const focusable of [true, false]) {
      onPress.mockClear();
      draw({ role: 'button', untouched: true, focusable, onPress });
      // iPhone: without a handler the double tap would be a touch on whatever lies under the control.
      const tap = nativeProps().onAccessibilityTap;
      if (typeof tap !== 'function') throw new Error('Missing tap handler');
      tap();
      expect(onPress).toHaveBeenCalledTimes(1);
      // Android: the click of the control, in or out of the Tab order.
      expect(nativeProps().accessibilityActions).toEqual([{ name: 'activate' }]);
      const act = nativeProps().onAccessibilityAction;
      if (typeof act !== 'function') throw new Error('Missing activation handler');
      act({ nativeEvent: { actionName: 'activate' } });
      expect(onPress).toHaveBeenCalledTimes(2);
    }
    draw({ role: 'button', untouched: true, disabled: true, onPress });
    expect(nativeProps().onAccessibilityTap).toBeUndefined();
    draw({ role: 'button', onPress });
    expect(nativeProps().onAccessibilityTap).toBeUndefined();
  });

  it('ref focuses', () => {
    const ref = createRef<ReactNative.ViewInstance>();
    const element = draw({ role: 'option', focusable: false, ref });
    expect(document.activeElement).not.toBe(element);
    act(() => {
      ref.current?.focus();
    });
    // A control out of the Tab order still takes focus from code, and draws its ring.
    expect(document.activeElement).toBe(element);
    expect(element.style.outlineStyle).toBe('solid');

    const inOrder = createRef<ReactNative.ViewInstance>();
    const button = draw({ ref: inOrder });
    act(() => {
      inOrder.current?.focus();
    });
    expect(document.activeElement).toBe(button);
  });

  it('combobox role', () => {
    const closed = draw({ role: 'combobox', state: { expanded: false } });
    expect(closed.getAttribute('role')).toBe('combobox');
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('combobox', { name: 'Open the office' })).toBe(closed);
    expect(
      draw({ role: 'combobox', state: { expanded: true } }).getAttribute('aria-expanded'),
    ).toBe('true');
    // Without the state it says nothing of being open or closed, and is never said to be selected.
    const plain = draw({ role: 'combobox', state: { selected: true } });
    expect(plain.getAttribute('aria-expanded')).toBeNull();
    expect(plain.getAttribute('aria-selected')).toBeNull();
    // Enter and Space press it, as they press every role that is no native control.
    const onPress = vi.fn();
    const combobox = draw({ role: 'combobox', onPress });
    expect(combobox.tagName).toBe('DIV');
    pressKey(combobox, 'Enter');
    pressKey(combobox, ' ');
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('reports focus changes', () => {
    const onFocusChange = vi.fn();
    const element = draw({ onFocusChange });
    expect(onFocusChange).not.toHaveBeenCalled();
    act(() => {
      element.focus();
    });
    expect(onFocusChange.mock.calls).toEqual([[true]]);
    act(() => {
      element.blur();
    });
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
    // A control that is given no callback takes and loses focus as before.
    const plain = draw();
    act(() => {
      plain.focus();
      plain.blur();
    });
    expect(onFocusChange).toHaveBeenCalledTimes(2);
  });

  it('a picture lies under the target, out of its text and of a screen reader', () => {
    const onPress = vi.fn();
    renderWithProviders(
      <Pressable
        role="button"
        label="Add text in Bold"
        picture={<Text role="label">Aa</Text>}
        onPress={onPress}
        testID="picture"
      />,
    );
    const target = screen.getByTestId('picture');
    const drawn = screen.getByText('Aa');
    expect(target.textContent).toBe('');
    expect(target.contains(drawn)).toBe(false);
    expect(drawn.closest('[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(target);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

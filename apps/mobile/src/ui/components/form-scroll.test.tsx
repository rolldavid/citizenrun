import { act, cleanup, screen } from '@testing-library/react';
import { createRef } from 'react';
import { TextInput, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as motionModule from '@/ui/motion';
import { space } from '@/ui/tokens';
import { renderWithProviders } from '@/test/render';

import { fakeKeyboard } from './__fixtures__/on-screen-keyboard';
import { FormScroll, keepFocusHere } from './form-scroll';

const ROOM = space.x6;
const keyboard = fakeKeyboard();

/** The page as a phone lays it out: 700 of glass from 100 on, of which a keyboard takes 400. */
const page = { height: 700, scrolled: 0, fields: new Map<string, { top: number; tall: number }>() };
let moves: { y: number; animated: boolean }[] = [];

function layout(name: string): void {
  const element = screen.getByTestId(name);
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') throw new Error('the area reports no layout');
  act(() => {
    Reflect.apply(handler, element, [
      { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: page.height } } },
    ]);
  });
}

function opens(): void {
  keyboard.tell('keyboardWillShow', 400, 400);
  page.height = 300;
  layout('form');
  settle();
  keyboard.tell('keyboardDidShow', 400, 400);
  settle();
}

/** The measures of a layout come a moment after it. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(50);
  });
}

function boxes(): void {
  const box = (top: number, tall: number): DOMRect => new DOMRect(0, top, 320, tall);
  const area = screen.getByTestId('form');
  const inner = area.firstElementChild;
  if (inner === null) throw new Error('the area has no content');
  vi.spyOn(area, 'getBoundingClientRect').mockImplementation(() => box(100, page.height));
  vi.spyOn(inner, 'getBoundingClientRect').mockImplementation(() => box(100 - page.scrolled, 2000));
  for (const name of page.fields.keys()) {
    vi.spyOn(screen.getByTestId(name), 'getBoundingClientRect').mockImplementation(() => {
      const { top, tall } = page.fields.get(name) ?? { top: 0, tall: 0 };
      return box(100 - page.scrolled + top, tall);
    });
  }
  if (scroller.current === null) throw new Error('the area gives no handle');
  vi.spyOn(scroller.current, 'scrollTo').mockImplementation((to) => {
    if (typeof to !== 'object') throw new Error('the area is told no place');
    page.scrolled = to.y ?? 0;
    moves.push({ y: page.scrolled, animated: to.animated ?? true });
  });
}

const scroller = createRef<ScrollViewInstance>();

/** The person moves the page with a finger. */
function drag(): void {
  const responder: unknown = scroller.current?.getScrollResponder();
  const heard: unknown =
    typeof responder === 'object' && responder !== null
      ? Reflect.get(responder, 'scrollResponderHandleScrollBeginDrag')
      : null;
  if (typeof heard !== 'function') throw new Error('the area hears no drag');
  act(() => {
    Reflect.apply(heard, responder, [{}]);
  });
}

function draw(): void {
  renderWithProviders(
    <FormScroll ref={scroller} testID="form">
      <TextInput testID="high" />
      <TextInput testID="low" />
      <TextInput testID="lower" />
      <View onFocus={keepFocusHere}>
        <TextInput testID="in-a-layer" />
      </View>
    </FormScroll>,
  );
  boxes();
}

const focus = (name: string): void => {
  act(() => {
    screen.getByTestId(name).focus();
  });
  settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  keyboard.install();
  page.height = 700;
  page.scrolled = 0;
  page.fields = new Map([
    ['high', { top: 40, tall: 44 }],
    ['low', { top: 500, tall: 44 }],
    ['lower', { top: 900, tall: 44 }],
    ['in-a-layer', { top: 900, tall: 44 }],
  ]);
  moves = [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('FormScroll', () => {
  it('brings the field with the focus over the keyboard as it opens, with room under it, once', () => {
    draw();
    focus('low');
    expect(moves).toEqual([]);
    opens();
    expect(moves).toEqual([{ y: 544 + ROOM - 300, animated: true }]);
  });

  it('follows the focus to another field while the keyboard is up', () => {
    draw();
    focus('low');
    opens();
    focus('lower');
    expect(moves.at(-1)?.y).toBe(944 + ROOM - 300);
    focus('high');
    expect(moves.at(-1)?.y).toBe(40 - ROOM);
    expect(moves).toHaveLength(3);
  });

  it('leaves a field that is in view where it is', () => {
    draw();
    focus('high');
    opens();
    expect(moves).toEqual([]);
  });

  it('keeps the end of a field in view as it grows with its text', () => {
    draw();
    focus('low');
    opens();
    const grow = (tall: number): void => {
      page.fields.set('low', { top: 500, tall });
      const inner = screen.getByTestId('form').firstElementChild;
      const handler: unknown = inner === null ? null : Reflect.get(inner, '__reactLayoutHandler');
      if (typeof handler !== 'function') throw new Error('the content reports no layout');
      act(() => {
        Reflect.apply(handler, inner, [
          { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 2000 + tall } } },
        ]);
      });
      settle();
    };
    grow(110);
    expect(moves.at(-1)?.y).toBe(610 + ROOM - 300);
    // Taller than the room over the keyboard: what is typed last is what shows.
    grow(400);
    expect(moves.at(-1)?.y).toBe(900 + ROOM - 300);
  });

  it('shows the start of a field too tall for the room when it takes the focus', () => {
    page.fields.set('low', { top: 500, tall: 400 });
    draw();
    focus('low');
    opens();
    expect(moves).toEqual([{ y: 500 - ROOM, animated: true }]);
  });

  it('leaves a field that fills the room where it was tapped', () => {
    page.fields.set('low', { top: 0, tall: 900 });
    page.scrolled = 200;
    draw();
    focus('low');
    opens();
    expect(moves).toEqual([]);
  });

  it('leaves a page a person has scrolled since, until the focus moves', () => {
    draw();
    focus('low');
    opens();
    page.scrolled = 0;
    drag();
    layout('form');
    settle();
    expect(moves).toHaveLength(1);
    focus('lower');
    expect(moves).toHaveLength(2);
  });

  it('moves without animation under reduced motion', () => {
    vi.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    draw();
    focus('low');
    opens();
    expect(moves).toEqual([{ y: 544 + ROOM - 300, animated: false }]);
  });

  it('does not move for a field in a layer over the page, nor once the keyboard is down', () => {
    draw();
    focus('in-a-layer');
    opens();
    expect(moves).toEqual([]);
    keyboard.tell('keyboardWillHide', 800, 0);
    focus('low');
    expect(moves).toEqual([]);
  });

  it('leaves it to a system that tells of its keyboard only afterwards, as Android does', () => {
    draw();
    focus('low');
    page.height = 300;
    layout('form');
    keyboard.tell('keyboardDidShow', 400, 400);
    settle();
    expect(moves).toEqual([]);
  });
});

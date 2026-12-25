import { act } from '@testing-library/react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent, KeyboardEventName } from 'react-native';
import { vi } from 'vitest';

type Listener = (event: KeyboardEvent) => void;

/** A phone's keyboard for a test: call `install` before each case and `vi.restoreAllMocks` after. */
export function fakeKeyboard(): {
  install: () => void;
  /** The phone tells of its keyboard: how far down the window its upper edge is. */
  tell: (name: KeyboardEventName, screenY: number, height: number) => void;
  listening: () => number;
} {
  const listeners = new Map<KeyboardEventName, Set<Listener>>();
  return {
    install: () => {
      listeners.clear();
      vi.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
        const named = listeners.get(name) ?? new Set<Listener>();
        named.add(listener);
        listeners.set(name, named);
        const remove = (): void => {
          named.delete(listener);
        };
        return { remove };
      });
    },
    tell: (name, screenY, height) => {
      const event: KeyboardEvent = {
        duration: 0,
        easing: 'keyboard',
        startCoordinates: { screenX: 0, screenY: 0, width: 0, height: 0 },
        endCoordinates: { screenX: 0, screenY, width: 320, height },
        isEventFromThisApp: true,
      };
      act(() => {
        for (const listener of listeners.get(name) ?? []) listener(event);
      });
    },
    listening: () => [...listeners.values()].reduce((sum, named) => sum + named.size, 0),
  };
}

/** The view a frame stands in, told its height as the first layout does. */
export function windowRoot(frame: HTMLElement, height: number): HTMLElement {
  const root = frame.parentElement;
  if (root === null) throw new Error('the frame stands in no view');
  const handler: unknown = Reflect.get(root, '__reactLayoutHandler');
  if (typeof handler !== 'function') throw new Error('the view reports no layout');
  act(() => {
    Reflect.apply(handler, root, [{ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }]);
  });
  return root;
}

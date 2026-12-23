import { afterEach, describe, expect, it } from 'vitest';

import { attachPinchZoom, wheelDeltaForPinch } from './pinch-zoom';

type Pinch = { scale?: number; clientX?: number; clientY?: number };

function gesture(type: string, values: Pinch = {}): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, values);
  return event;
}

function touch(type: string, count: number): Event {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { touches: { length: count } });
  return event;
}

function setUp(): {
  host: HTMLElement;
  canvas: HTMLElement;
  wheels: WheelEvent[];
  release: () => void;
} {
  const host = document.createElement('div');
  const target = document.createElement('div');
  const canvas = document.createElement('canvas');
  target.append(canvas);
  host.append(target);
  document.body.append(host);
  const wheels: WheelEvent[] = [];
  target.addEventListener('wheel', (event) => {
    wheels.push(event);
  });
  const release = attachPinchZoom(host, target);
  return { host, canvas, wheels, release };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('wheelDeltaForPinch', () => {
  it('a doubling of the scale is one zoom level in, a halving one level out', () => {
    // The library zooms a trackpad travel d by about d / (200 ln 2) levels.
    expect(wheelDeltaForPinch(1, 2) / (200 * Math.LN2)).toBeCloseTo(-1, 10);
    expect(wheelDeltaForPinch(1, 0.5) / (200 * Math.LN2)).toBeCloseTo(1, 10);
  });

  it('steps add up to the whole pinch', () => {
    const whole = wheelDeltaForPinch(1, 1.5);
    const parts =
      wheelDeltaForPinch(1, 1.1) + wheelDeltaForPinch(1.1, 1.3) + wheelDeltaForPinch(1.3, 1.5);
    expect(parts).toBeCloseTo(whole, 10);
  });

  it('no change, and a scale no pinch has, give 0', () => {
    expect(Object.is(wheelDeltaForPinch(1, 1), 0)).toBe(true);
    for (const [before, after] of [
      [0, 1],
      [1, 0],
      [-1, 1],
      [1, Number.NaN],
      [Number.POSITIVE_INFINITY, 1],
    ] as const) {
      expect(wheelDeltaForPinch(before, after)).toBe(0);
    }
  });
});

describe('attachPinchZoom', () => {
  it('each step of a pinch becomes a wheel event with the control key down, at the pointer', () => {
    const { canvas, wheels } = setUp();
    const start = gesture('gesturestart', { scale: 1, clientX: 120, clientY: 80 });
    canvas.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(true);
    expect(wheels).toHaveLength(0);

    const first = gesture('gesturechange', { scale: 1.2, clientX: 120, clientY: 80 });
    canvas.dispatchEvent(first);
    const second = gesture('gesturechange', { scale: 1.5, clientX: 124, clientY: 82 });
    canvas.dispatchEvent(second);
    expect(first.defaultPrevented).toBe(true);
    expect(second.defaultPrevented).toBe(true);

    expect(wheels).toHaveLength(2);
    expect(wheels[0]?.ctrlKey).toBe(true);
    expect(wheels[0]?.deltaY).toBeCloseTo(wheelDeltaForPinch(1, 1.2), 10);
    expect(wheels[0]?.clientX).toBe(120);
    expect(wheels[0]?.clientY).toBe(80);
    expect(wheels[1]?.deltaY).toBeCloseTo(wheelDeltaForPinch(1.2, 1.5), 10);
    expect(wheels[1]?.clientX).toBe(124);
    expect(wheels[1]?.cancelable).toBe(true);
    // Zooming in is a negative travel, as a pinch in another browser sends it.
    expect(wheels[0]?.deltaY).toBeLessThan(0);
  });

  it('a pinch that closes zooms out', () => {
    const { canvas, wheels } = setUp();
    canvas.dispatchEvent(gesture('gesturestart', { scale: 1 }));
    canvas.dispatchEvent(gesture('gesturechange', { scale: 0.8 }));
    expect(wheels[0]?.deltaY).toBeGreaterThan(0);
  });

  it('the end of a pinch is kept from the page, and a change with no start is left alone', () => {
    const { canvas, wheels } = setUp();
    const stray = gesture('gesturechange', { scale: 2 });
    canvas.dispatchEvent(stray);
    expect(stray.defaultPrevented).toBe(false);
    expect(wheels).toHaveLength(0);

    canvas.dispatchEvent(gesture('gesturestart', { scale: 1 }));
    const end = gesture('gestureend', { scale: 1.4 });
    canvas.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
    canvas.dispatchEvent(gesture('gesturechange', { scale: 2 }));
    expect(wheels).toHaveLength(0);
  });

  it('a step that changes nothing sends no wheel event', () => {
    const { canvas, wheels } = setUp();
    canvas.dispatchEvent(gesture('gesturestart', { scale: 1 }));
    canvas.dispatchEvent(gesture('gesturechange', { scale: 1 }));
    canvas.dispatchEvent(gesture('gesturechange', {}));
    expect(wheels).toHaveLength(0);
  });

  it('a pinch of two fingers on the screen is left to the library', () => {
    const { canvas, wheels } = setUp();
    canvas.dispatchEvent(touch('touchstart', 2));
    const start = gesture('gesturestart', { scale: 1 });
    canvas.dispatchEvent(start);
    canvas.dispatchEvent(gesture('gesturechange', { scale: 1.5 }));
    expect(start.defaultPrevented).toBe(false);
    expect(wheels).toHaveLength(0);

    // Once the fingers are off, a trackpad pinch is read again.
    canvas.dispatchEvent(touch('touchend', 0));
    canvas.dispatchEvent(gesture('gesturestart', { scale: 1 }));
    canvas.dispatchEvent(gesture('gesturechange', { scale: 1.5 }));
    expect(wheels).toHaveLength(1);
  });

  it('stops listening when released', () => {
    const { canvas, wheels, release } = setUp();
    release();
    const start = gesture('gesturestart', { scale: 1 });
    canvas.dispatchEvent(start);
    canvas.dispatchEvent(gesture('gesturechange', { scale: 1.5 }));
    expect(start.defaultPrevented).toBe(false);
    expect(wheels).toHaveLength(0);
  });
});

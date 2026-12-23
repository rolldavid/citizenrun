// A trackpad pinch in Safari. Other browsers send a pinch as wheel events with the control key
// down, which the map library zooms by; Safari on a Mac sends its own gesture events instead, which
// the library does not listen to, and zooms the page. This turns each step of such a pinch into the
// wheel event another browser would have sent, so the library zooms at the pointer exactly as it
// does there, and the page stays as it is.

/** What Safari's gesture events carry beside a plain event. */
type PinchEvent = Event & { scale?: unknown; clientX?: unknown; clientY?: unknown };

/**
 * The wheel travel that zooms the library's map by a pinch's change of scale. The library turns a
 * trackpad travel `d` into a zoom of about `d / (200 * ln 2)` levels (its rate of 1/100 through its
 * sigmoid), and a scale ratio `r` is `log2(r)` levels.
 */
const WHEEL_PER_LOG_SCALE = 200;

/** The wheel `deltaY` for a pinch that went from scale `before` to `after`: negative zooms in. 0 for values no pinch has. */
export function wheelDeltaForPinch(before: number, after: number): number {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before <= 0 || after <= 0) return 0;
  const delta = -WHEEL_PER_LOG_SCALE * Math.log(after / before);
  // The library reads 0 with the control key as nothing; -0 is kept out of the event.
  return delta === 0 ? 0 : delta;
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Listens for Safari's pinch on `host` and sends each step to `target` as a wheel event with the
 * control key down. Nothing is done while a finger is on the screen: the library's own two-finger
 * zoom has a touch pinch. Returns the function that stops listening.
 */
export function attachPinchZoom(host: HTMLElement, target: HTMLElement): () => void {
  let scale: number | null = null;
  let touches = 0;

  const onTouch = (event: Event): void => {
    const list = (event as Event & { touches?: { length: number } }).touches;
    touches = list?.length ?? 0;
  };
  const onStart = (event: Event): void => {
    if (touches > 0) return;
    event.preventDefault();
    scale = numberOf((event as PinchEvent).scale) ?? 1;
  };
  const onChange = (event: Event): void => {
    if (touches > 0 || scale === null) return;
    event.preventDefault();
    const pinch = event as PinchEvent;
    const next = numberOf(pinch.scale);
    if (next === null || next <= 0) return;
    const deltaY = wheelDeltaForPinch(scale, next);
    scale = next;
    if (deltaY === 0) return;
    target.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY,
        deltaMode: 0,
        ctrlKey: true,
        clientX: numberOf(pinch.clientX) ?? 0,
        clientY: numberOf(pinch.clientY) ?? 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  const onEnd = (event: Event): void => {
    if (scale === null) return;
    event.preventDefault();
    scale = null;
  };

  const touchEvents = ['touchstart', 'touchend', 'touchcancel'] as const;
  for (const type of touchEvents) host.addEventListener(type, onTouch, { passive: true });
  host.addEventListener('gesturestart', onStart);
  host.addEventListener('gesturechange', onChange);
  host.addEventListener('gestureend', onEnd);
  return () => {
    for (const type of touchEvents) host.removeEventListener(type, onTouch);
    host.removeEventListener('gesturestart', onStart);
    host.removeEventListener('gesturechange', onChange);
    host.removeEventListener('gestureend', onEnd);
  };
}

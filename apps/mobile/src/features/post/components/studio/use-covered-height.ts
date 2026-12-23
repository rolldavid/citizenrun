import { useEffect, useState } from 'react';

/** What a browser says of the part of the page that is in view; a phone's app has no such thing. */
type PageView = {
  height: number;
  offsetTop: number;
  addEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
  removeEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
};

function pageView(): { view: PageView; page: () => number } | null {
  const host: unknown = globalThis;
  if (typeof host !== 'object' || host === null) return null;
  if (!('visualViewport' in host) || !('innerHeight' in host)) return null;
  const { visualViewport } = host;
  if (typeof visualViewport !== 'object' || visualViewport === null) return null;
  return {
    view: visualViewport as PageView, // the DOM's own type of it
    page: () => (typeof host.innerHeight === 'number' ? host.innerHeight : 0),
  };
}

/**
 * How much of the foot of the page a browser's keyboard covers. An app's own keyboard is made room
 * for by the screen, and this stays 0 there.
 */
export function useCoveredHeight(on: boolean): number {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const found = on ? pageView() : null;
    if (found === null) return undefined;
    const { view, page } = found;
    const measure = (): void => {
      setCovered(Math.max(Math.round(page() - view.height - view.offsetTop), 0));
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, [on]);
  return on ? covered : 0;
}

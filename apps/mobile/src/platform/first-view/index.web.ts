import { APP_BAR_VIEW } from '@citizenrun/shared';

import type { FirstView } from './types';

/** The part a person reads ends under the first share of the window and starts over the second. */
const READ = { ends: 0.2, starts: 0.5 } as const;

export const firstView: FirstView = {
  partRead: () => {
    const hero = document.getElementById('os-hero');
    if (hero === null || hero.scrollTop <= 0) return null;
    const parts = [...hero.querySelectorAll<HTMLElement>('[data-part]')];
    const height = hero.clientHeight;
    const read = parts.find((part) => part.getBoundingClientRect().bottom > height * READ.ends);
    if (read === undefined || read.getBoundingClientRect().top > height * READ.starts) return null;
    return read.dataset['part'] ?? null;
  },
  onBarClosed: (closed) => {
    const bar = document.querySelector<HTMLElement>(`#os-hero [${APP_BAR_VIEW.box}]`);
    if (bar === null) return () => undefined;
    // The page's own script hides the bar at a press; it listens first.
    const check = (): void => {
      if (!bar.hidden) return;
      stop();
      closed();
    };
    const stop = (): void => {
      bar.removeEventListener('click', check);
    };
    bar.addEventListener('click', check);
    check();
    return stop;
  },
};

export type * from './types';

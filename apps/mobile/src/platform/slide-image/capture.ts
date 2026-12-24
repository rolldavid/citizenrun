import type { SlideDesign } from '@citizenrun/shared/slide';

import { RENDER_TIMEOUT_MS } from './constants';

// PM-slide-image on phones: the queue between `render` and the mounted Host. One slide is drawn at
// a time.

export type CaptureJob = {
  id: number;
  design: SlideDesign;
  photoUri: string | null;
  /** The drawn slide as base64 PNG, or null when it could not be drawn. */
  done: (png: string | null) => void;
};

export type CaptureQueue = {
  current: () => CaptureJob | null;
  subscribe: (listener: () => void) => () => void;
  /** Null at once while no Host is mounted, and after RENDER_TIMEOUT_MS. */
  draw: (design: SlideDesign, photoUri: string | null) => Promise<string | null>;
};

export function createCaptureQueue(): CaptureQueue {
  let job: CaptureJob | null = null;
  let serial = 0;
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  function set(next: CaptureJob | null): void {
    job = next;
    for (const listener of [...listeners]) listener();
  }

  function run(design: SlideDesign, photoUri: string | null): Promise<string | null> {
    if (listeners.size === 0) return Promise.resolve(null);
    return new Promise((resolve) => {
      serial += 1;
      const id = serial;
      const done = (png: string | null): void => {
        if (job?.id !== id) return;
        clearTimeout(timer);
        set(null);
        resolve(png);
      };
      const timer = setTimeout(() => {
        done(null);
      }, RENDER_TIMEOUT_MS);
      set({ id, design, photoUri, done });
    });
  }

  return {
    current: () => job,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        // The screen that drew it is gone.
        if (listeners.size === 0) job?.done(null);
      };
    },
    draw: (design, photoUri) => {
      const next = last.then(() => run(design, photoUri));
      last = next;
      return next;
    },
  };
}

/**
 * What to do with one capture. Neither phone says when a photo is on the canvas (Android's image
 * sends no load event), so the words are captured first without it: a capture that differs from
 * those holds the photo, which is opaque.
 */
export function readCapture(
  png: string,
  state: { photo: boolean; words: string | null },
): 'retry' | 'addPhoto' | 'done' {
  if (png === '') return 'retry';
  if (!state.photo) return 'done';
  if (state.words === null) return 'addPhoto';
  return png === state.words ? 'retry' : 'done';
}

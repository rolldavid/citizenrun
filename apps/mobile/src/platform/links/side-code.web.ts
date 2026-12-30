// Read by the app's first file before anything of the app has run, so it takes only the tokens with it.
import type { ComponentType } from 'react';

import type { RailProps } from '@/ui/shells/rail';
import { breakpoints } from '@/ui/tokens';

type State = { Rail: ComponentType<RailProps> | null; failed: boolean };

let state: State = { Rail: null, failed: false };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export const readSide = (): State => state;

export function listenToSide(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function become(next: State): void {
  state = next;
  listeners.forEach((listener) => {
    listener();
  });
}

/** Whether the window is one that has the navigation at its side. */
export const isWide = (): boolean => window.innerWidth >= breakpoints.medium;

export function askForSide(): void {
  if (state.Rail !== null) return;
  loading ??= import('@/ui/shells/rail')
    .then(
      ({ Rail }) => {
        become({ Rail, failed: false });
      },
      () => {
        become({ Rail: null, failed: true });
      },
    )
    .finally(() => {
      loading = null;
    });
}

/** Asks for the code of the side navigation, where the window is one that has it. */
export function loadSideNavigation(): void {
  if (isWide()) askForSide();
}

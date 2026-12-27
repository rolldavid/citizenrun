import { useSyncExternalStore } from 'react';

// CARD-place-locator: the shapes of the states, held apart from the cards. The app loads them with
// the first card that draws a place in its state, so no page's first load carries them; the server
// draws in one go and hands them over before it does.

type StatePaths = Readonly<Record<string, string>>;

let paths: StatePaths | null = null;
let loading = false;
const listeners = new Set<() => void>();

/** Hands the shapes over at once: the server's renderer and the tests call it before they draw. */
export function provideStatePaths(given: StatePaths): void {
  paths = given;
  for (const listener of listeners) listener();
}

async function load(): Promise<void> {
  if (paths !== null || loading) return;
  loading = true;
  try {
    const { STATE_PATHS } = await import('./state-paths.ts');
    provideStatePaths(STATE_PATHS);
  } catch {
    // Offline, or an old file after a new release: what asked keeps what it shows in their place, and
    // the next picture that needs them asks again.
  } finally {
    loading = false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

/** The shape of a state by its postal code; null until the shapes are here, and when they could not be loaded. */
export function useStatePath(state: string): string | null {
  const read = (): string | null => paths?.[state] ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

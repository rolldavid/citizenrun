import { useSyncExternalStore } from 'react';

// CARD-place-locator: the shapes of the states, held apart from the cards. The app loads them with
// the first card that draws a place in its state, or with a map that shows the whole country, so no
// page's first load carries them; the server draws in one go and hands them over before it does.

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

function watchNothing(): () => void {
  return () => undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

/** The shapes of all the states, loaded once they are wanted; null until they are here. */
export function useStatePaths(wanted: boolean): StatePaths | null {
  const read = (): StatePaths | null => (wanted ? paths : null);
  return useSyncExternalStore(wanted ? subscribe : watchNothing, read, read);
}

/** The shape of a state by its postal code; null until the shapes are here, and when they could not be loaded. */
export function useStatePath(state: string): string | null {
  const read = (): string | null => paths?.[state] ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

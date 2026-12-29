import { useEffect, useSyncExternalStore } from 'react';

// CARD-place-locator: the shapes of the states, held apart from the cards. The app loads them with
// the first card that draws a place in its state, or with a map that shows the whole country, so no
// page's first load carries them; the server draws in one go and hands them over before it does.

type StatePaths = Readonly<Record<string, string>>;

let paths: StatePaths | null = null;
let loading = false;
let again: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

/** Hands the shapes over at once: the server's renderer and the tests call it before they draw. */
export function provideStatePaths(given: StatePaths): void {
  paths = given;
  for (const listener of listeners) listener();
}

/** How long after a failure the shapes are asked for again, as long as something waits for them. */
const AGAIN_MS = 5000;

function askNoMore(): void {
  if (again !== null) clearTimeout(again);
  again = null;
}

async function load(): Promise<void> {
  if (paths !== null || loading) return;
  askNoMore();
  loading = true;
  try {
    const { STATE_PATHS } = await import('./state-paths.ts');
    provideStatePaths(STATE_PATHS);
  } catch {
    // Offline, or an old file after a new release: what asked keeps what it shows in their place. They
    // are asked for again after a while, and at once with the next picture that needs them.
    if (listeners.size > 0) again = setTimeout(() => void load(), AGAIN_MS);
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
    if (listeners.size === 0) askNoMore();
  };
}

/**
 * The shapes of all the states, loaded once they are wanted; null until they are here. `isOffline`:
 * what the app knows of the network. Shapes still missing are asked for as soon as it is back.
 */
export function useStatePaths(wanted: boolean, isOffline = false): StatePaths | null {
  const read = (): StatePaths | null => (wanted ? paths : null);
  useEffect(() => {
    if (wanted && !isOffline) void load();
  }, [wanted, isOffline]);
  return useSyncExternalStore(wanted ? subscribe : watchNothing, read, read);
}

/** The shape of a state by its postal code; null until the shapes are here, and when they could not be loaded. */
export function useStatePath(state: string): string | null {
  const read = (): string | null => paths?.[state] ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

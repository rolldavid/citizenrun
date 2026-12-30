import type * as LiveUpdatesModule from './live-updates';

let loading: Promise<typeof LiveUpdatesModule> | null = null;

/**
 * The code of the live connection. Whoever asks first starts the one request, which on a page written
 * for an account is the app's first file as it begins to run; one that fails is forgotten.
 */
export function loadLiveUpdates(): Promise<typeof LiveUpdatesModule> {
  loading ??= import('./live-updates').catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

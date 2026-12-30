import { useLiveUpdates } from './use-live-updates';

/** The one live connection of a signed-in client, for as long as it is mounted (L-realtime-client). */
export function LiveUpdates(): null {
  useLiveUpdates();
  return null;
}

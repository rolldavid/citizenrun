// PIPE-money-lobbying-state: the registered state lobbying adapters, Washington's first. Two
// entries for one state fail at load.
import { createWaPdcLobbyAdapter } from '../../sources/states/wa-pdc-lobby.ts';
import type { StateLobbyingAdapterEntry } from './types.ts';

/** Two adapters registered for one state, or two entries with one id. */
export class DuplicateLobbyingAdapterError extends Error {
  override readonly name = 'DuplicateLobbyingAdapterError';
}

/** Throws when two entries share a state or an id; returns the list unchanged otherwise. */
export function checkLobbyingAdapters(
  entries: readonly StateLobbyingAdapterEntry[],
): readonly StateLobbyingAdapterEntry[] {
  const states = new Set<string>();
  const ids = new Set<string>();
  for (const entry of entries) {
    if (states.has(entry.state)) {
      throw new DuplicateLobbyingAdapterError(`two lobbying adapters for ${entry.state}`);
    }
    if (ids.has(entry.id)) {
      throw new DuplicateLobbyingAdapterError(`two lobbying adapters named ${entry.id}`);
    }
    states.add(entry.state);
    ids.add(entry.id);
  }
  return entries;
}

export const STATE_LOBBYING_ADAPTERS: readonly StateLobbyingAdapterEntry[] = checkLobbyingAdapters([
  { id: 'wa-pdc-lobby', state: 'WA', create: () => createWaPdcLobbyAdapter() },
]);

/** The state's registered entry, or null. */
export function lobbyingAdapterFor(
  state: string,
  entries: readonly StateLobbyingAdapterEntry[] = STATE_LOBBYING_ADAPTERS,
): StateLobbyingAdapterEntry | null {
  return entries.find((entry) => entry.state === state) ?? null;
}

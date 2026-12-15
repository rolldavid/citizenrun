// The registry of state funding adapters (PIPE-money-state): one entry per adapter, in the order
// wa-pdc, tx-tec, va-elect, nc-sbe-cf, la-ethics. Two entries for one state fail at load.
import { laEthicsEntry } from '../../sources/states/la-ethics.ts';
import { ncSbeCfEntry } from '../../sources/states/nc-sbe-cf.ts';
import { txTecEntry } from '../../sources/states/tx-tec.ts';
import { vaElectEntry } from '../../sources/states/va-elect.ts';
import { waPdcEntry } from '../../sources/states/wa-pdc.ts';
import type { StateAdapterEntry } from './types.ts';

/** Two registry entries name one state. */
export class DuplicateStateAdapterError extends Error {
  override readonly name = 'DuplicateStateAdapterError';
  readonly reason = 'duplicate_state_adapter';

  constructor(state: string) {
    super(`duplicate_state_adapter: ${state}`);
  }
}

/** Throws DuplicateStateAdapterError when two entries name one state. */
export function assertOneAdapterPerState(adapters: readonly StateAdapterEntry[]): void {
  const seen = new Set<string>();
  for (const entry of adapters) {
    if (seen.has(entry.state)) {
      throw new DuplicateStateAdapterError(entry.state);
    }
    seen.add(entry.state);
  }
}

/** Registered in this order: wa-pdc, then tx-tec, va-elect, nc-sbe-cf, la-ethics. */
export const STATE_ADAPTERS: readonly StateAdapterEntry[] = [
  waPdcEntry,
  txTecEntry,
  vaElectEntry,
  ncSbeCfEntry,
  laEthicsEntry,
];

assertOneAdapterPerState(STATE_ADAPTERS);

/** The state's registered adapter, or null when it has none. */
export function stateAdapterFor(
  state: string,
  adapters: readonly StateAdapterEntry[] = STATE_ADAPTERS,
): StateAdapterEntry | null {
  assertOneAdapterPerState(adapters);
  return adapters.find((entry) => entry.state === state) ?? null;
}

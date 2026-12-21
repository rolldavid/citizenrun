// The registry of state funding adapters (PIPE-money-state): one entry per adapter, the pilots in
// the order wa-pdc, tx-tec, va-elect, nc-sbe-cf, la-ethics, then every later state adapter in
// ascending order of state code. Two entries for one state, or an entry whose id is not
// `<st>-<agency>` for its own state, fail at load.
import { arSosEntry } from '../../sources/states/ar-sos.ts';
import { azSosEntry } from '../../sources/states/az-sos.ts';
import { caCalaccessEntry } from '../../sources/states/ca-calaccess.ts';
import { iaEcdbEntry } from '../../sources/states/ia-ecdb.ts';
import { ksSosEntry } from '../../sources/states/ks-sos.ts';
import { kyKrefEntry } from '../../sources/states/ky-kref.ts';
import { laEthicsEntry } from '../../sources/states/la-ethics.ts';
import { maOcpfEntry } from '../../sources/states/ma-ocpf.ts';
import { mnCfbEntry } from '../../sources/states/mn-cfb.ts';
import { ncSbeCfEntry } from '../../sources/states/nc-sbe-cf.ts';
import { ndSosEntry } from '../../sources/states/nd-sos.ts';
import { nyBoeEntry } from '../../sources/states/ny-boe.ts';
import { paDosEntry } from '../../sources/states/pa-dos.ts';
import { txTecEntry } from '../../sources/states/tx-tec.ts';
import { utLtgovEntry } from '../../sources/states/ut-ltgov.ts';
import { vaElectEntry } from '../../sources/states/va-elect.ts';
import { vtSosEntry } from '../../sources/states/vt-sos.ts';
import { waPdcEntry } from '../../sources/states/wa-pdc.ts';
import { wiEthicsEntry } from '../../sources/states/wi-ethics.ts';
import { wySosEntry } from '../../sources/states/wy-sos.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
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

/** A registry entry whose id is not `<st>-<agency>` with its own state's code in lower case. */
export class BadStateAdapterIdError extends Error {
  override readonly name = 'BadStateAdapterIdError';
  readonly reason = 'bad_adapter_id';

  constructor(state: string) {
    super(`bad_adapter_id: ${state}`);
  }
}

/**
 * Throws BadStateAdapterIdError for an entry whose id fails STATE_ADAPTER_ID_PATTERN or whose first
 * two letters are not its state in lower case, and DuplicateStateAdapterError for two entries of
 * one state.
 */
export function assertAdapterRegistry(adapters: readonly StateAdapterEntry[]): void {
  for (const entry of adapters) {
    if (
      !STATE_ADAPTER_ID_PATTERN.test(entry.id) ||
      entry.id.slice(0, 2) !== entry.state.toLowerCase()
    ) {
      throw new BadStateAdapterIdError(entry.state);
    }
  }
  assertOneAdapterPerState(adapters);
}

/**
 * Registered in this order: wa-pdc, then tx-tec, va-elect, nc-sbe-cf, la-ethics, then every later
 * state adapter in ascending order of state code.
 */
export const STATE_ADAPTERS: readonly StateAdapterEntry[] = [
  waPdcEntry,
  txTecEntry,
  vaElectEntry,
  ncSbeCfEntry,
  laEthicsEntry,
  arSosEntry,
  azSosEntry,
  caCalaccessEntry,
  iaEcdbEntry,
  ksSosEntry,
  kyKrefEntry,
  maOcpfEntry,
  mnCfbEntry,
  ndSosEntry,
  nyBoeEntry,
  paDosEntry,
  utLtgovEntry,
  vtSosEntry,
  wiEthicsEntry,
  wySosEntry,
];

assertAdapterRegistry(STATE_ADAPTERS);

/** The state's registered adapter, or null when it has none. */
export function stateAdapterFor(
  state: string,
  adapters: readonly StateAdapterEntry[] = STATE_ADAPTERS,
): StateAdapterEntry | null {
  assertOneAdapterPerState(adapters);
  return adapters.find((entry) => entry.state === state) ?? null;
}

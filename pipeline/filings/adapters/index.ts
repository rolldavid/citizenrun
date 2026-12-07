// The registered filing adapters, sorted by id in byte order. A source is registered once its
// adapter has been built and tested on a real list; a source left with no list is not.
import { txTecRegistrationsAdapter } from '../../sources/tx-tec.ts';
import type { FilingAdapter } from '../types.ts';
import { caSos } from './ca-sos/adapter.ts';
import { coSos } from './co-sos/adapter.ts';
import { fecAdapter } from './fec/adapter.ts';
import { laSos } from './la-sos/adapter.ts';
import { ncSbe } from './nc-sbe/adapter.ts';
import { neSos } from './ne-sos/adapter.ts';
import { tnSos } from './tn-sos/adapter.ts';
import { txSos } from './tx-sos/adapter.ts';
import { utLtgov } from './ut-ltgov/adapter.ts';
import { vaElections } from './va-elections/adapter.ts';
import { waSos } from './wa-sos/adapter.ts';

export const FILING_ADAPTERS: readonly FilingAdapter[] = [
  caSos,
  coSos,
  fecAdapter,
  laSos,
  ncSbe,
  neSos,
  tnSos,
  txSos,
  txTecRegistrationsAdapter,
  utLtgov,
  vaElections,
  waSos,
];

/** The registered adapter with this id, or null. */
export function adapterById(id: string): FilingAdapter | null {
  return FILING_ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}

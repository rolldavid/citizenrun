// The registered state finance adapters (PIPE-state-finance, D-324): each with the resolver that
// turns its office text into an office slug of the state's offices, state-level or local (a local
// office through the state's jurisdictions), and the function that gives the stored edition of its
// dataset. Sorted by adapter id; stage 7 runs every entry of a state together, so a state with two
// entries has two sources for its holders' cash.
import type { ContestJurisdiction, ContestOffice } from '../filings/types.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  azSosFinance,
  ensureAzFinanceEdition,
  resolveAzFinanceOffice,
} from './finance/az-summary.ts';
import {
  caCalaccessFinance,
  ensureCaCalaccessEdition,
  resolveCaCalaccessOffice,
} from './ca-calaccess.ts';
import type { FinanceAdapter, FinanceEdition } from './finance.ts';
import {
  ensureGaFinanceEdition,
  gaEthicsFinance,
  resolveGaFinanceOffice,
} from './finance/ga-summary.ts';
import {
  ensureIdFinanceEdition,
  idSosFinance,
  resolveIdFinanceOffice,
} from './finance/id-summary.ts';
import {
  ensureMdFinanceEdition,
  mdSbeFinance,
  resolveMdFinanceOffice,
} from './finance/md-summary.ts';
import {
  ensureMeFinanceEdition,
  meEthicsFinance,
  resolveMeFinanceOffice,
} from './finance/me-summary.ts';
import {
  ensureNeFinanceEdition,
  neNadcFinance,
  resolveNeFinanceOffice,
} from './finance/ne-summary.ts';
import {
  ensureSdFinanceEdition,
  resolveSdFinanceOffice,
  sdSosFinance,
} from './finance/sd-summary.ts';
import {
  ensureVtFinanceEdition,
  resolveVtFinanceOffice,
  vtSosFinance,
} from './finance/vt-summary.ts';
import {
  ensureWvFinanceEdition,
  resolveWvFinanceOffice,
  wvSosFinance,
} from './finance/wv-summary.ts';
import { ensureMaOcpfEdition, maOcpfFinance, resolveMaOcpfOffice } from './ma-ocpf.ts';
import { ensureTxTecEdition, resolveTxTecOffice, txTecFinance } from './tx-tec.ts';
import { ensureWaPdcEdition, resolveWaPdcOffice, waPdcFinance } from './wa-pdc.ts';

export type RegisteredFinanceAdapter = {
  readonly adapter: FinanceAdapter;
  /** The slug of the one office the text names among `offices`, a local one through `jurisdictions`; else null. */
  readonly resolveOffice: (
    officeText: string,
    offices: readonly ContestOffice[],
    jurisdictions: readonly ContestJurisdiction[],
  ) => string | null;
  /** The stored edition of the adapter's dataset, downloaded when stale; null when there is none. */
  readonly ensureEdition: (ctx: RunContext) => Promise<FinanceEdition | null>;
};

export const FINANCE_ADAPTERS: readonly RegisteredFinanceAdapter[] = [
  {
    adapter: azSosFinance,
    resolveOffice: resolveAzFinanceOffice,
    ensureEdition: ensureAzFinanceEdition,
  },
  {
    adapter: caCalaccessFinance,
    resolveOffice: resolveCaCalaccessOffice,
    ensureEdition: ensureCaCalaccessEdition,
  },
  {
    adapter: gaEthicsFinance,
    resolveOffice: resolveGaFinanceOffice,
    ensureEdition: ensureGaFinanceEdition,
  },
  {
    adapter: idSosFinance,
    resolveOffice: resolveIdFinanceOffice,
    ensureEdition: ensureIdFinanceEdition,
  },
  {
    adapter: maOcpfFinance,
    resolveOffice: resolveMaOcpfOffice,
    ensureEdition: ensureMaOcpfEdition,
  },
  {
    adapter: mdSbeFinance,
    resolveOffice: resolveMdFinanceOffice,
    ensureEdition: ensureMdFinanceEdition,
  },
  {
    adapter: meEthicsFinance,
    resolveOffice: resolveMeFinanceOffice,
    ensureEdition: ensureMeFinanceEdition,
  },
  {
    adapter: neNadcFinance,
    resolveOffice: resolveNeFinanceOffice,
    ensureEdition: ensureNeFinanceEdition,
  },
  {
    adapter: sdSosFinance,
    resolveOffice: resolveSdFinanceOffice,
    ensureEdition: ensureSdFinanceEdition,
  },
  { adapter: txTecFinance, resolveOffice: resolveTxTecOffice, ensureEdition: ensureTxTecEdition },
  {
    adapter: vtSosFinance,
    resolveOffice: resolveVtFinanceOffice,
    ensureEdition: ensureVtFinanceEdition,
  },
  { adapter: waPdcFinance, resolveOffice: resolveWaPdcOffice, ensureEdition: ensureWaPdcEdition },
  {
    adapter: wvSosFinance,
    resolveOffice: resolveWvFinanceOffice,
    ensureEdition: ensureWvFinanceEdition,
  },
];

/** The registered adapters of `state`, in registry order. */
export function financeAdaptersOf(
  state: string,
  adapters: readonly RegisteredFinanceAdapter[] = FINANCE_ADAPTERS,
): readonly RegisteredFinanceAdapter[] {
  return adapters.filter((entry) => entry.adapter.state === state);
}

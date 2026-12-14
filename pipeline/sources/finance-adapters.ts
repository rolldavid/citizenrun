// The registered state finance adapters (PIPE-state-finance, D-324): each with the resolver that
// turns its office text into an office slug of the state's offices, and the function that gives the
// stored edition of its dataset.
import type { ContestOffice } from '../filings/types.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  caCalaccessFinance,
  ensureCaCalaccessEdition,
  resolveCaCalaccessOffice,
} from './ca-calaccess.ts';
import type { FinanceAdapter } from './finance.ts';
import { ensureMaOcpfEdition, maOcpfFinance, resolveMaOcpfOffice } from './ma-ocpf.ts';
import { ensureTxTecEdition, resolveTxTecOffice, txTecFinance } from './tx-tec.ts';

export type RegisteredFinanceAdapter = {
  readonly adapter: FinanceAdapter;
  readonly resolveOffice: (officeText: string, offices: readonly ContestOffice[]) => string | null;
  /** The stored edition of the adapter's dataset, downloaded when stale; null when there is none. */
  readonly ensureEdition: (ctx: RunContext) => ReturnType<typeof ensureTxTecEdition>;
};

export const FINANCE_ADAPTERS: readonly RegisteredFinanceAdapter[] = [
  {
    adapter: caCalaccessFinance,
    resolveOffice: resolveCaCalaccessOffice,
    ensureEdition: ensureCaCalaccessEdition,
  },
  {
    adapter: maOcpfFinance,
    resolveOffice: resolveMaOcpfOffice,
    ensureEdition: ensureMaOcpfEdition,
  },
  { adapter: txTecFinance, resolveOffice: resolveTxTecOffice, ensureEdition: ensureTxTecEdition },
];

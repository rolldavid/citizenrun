// The registered state finance adapters (PIPE-state-finance, D-324): each with the resolver that
// turns its office text into an office slug of the state's offices.
import type { ContestOffice } from '../filings/types.ts';
import type { FinanceAdapter } from './finance.ts';
import { resolveTxTecOffice, txTecFinance } from './tx-tec.ts';

export type RegisteredFinanceAdapter = {
  readonly adapter: FinanceAdapter;
  readonly resolveOffice: (officeText: string, offices: readonly ContestOffice[]) => string | null;
};

export const FINANCE_ADAPTERS: readonly RegisteredFinanceAdapter[] = [
  { adapter: txTecFinance, resolveOffice: resolveTxTecOffice },
];

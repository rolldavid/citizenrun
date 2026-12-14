// New Jersey's campaign-finance reports stay unknown (PIPE-finance-reports): the Legislature's
// statutes database is a script application the fetcher cannot read, and the Election Law
// Enforcement Commission's site answered with a bot challenge, so neither the statute nor the
// calendar was read. Every report of a New Jersey office reads "not known yet".
import type { FinanceReportRule } from '../types.ts';

export const FINANCE_RULES: readonly FinanceReportRule[] | null = null;

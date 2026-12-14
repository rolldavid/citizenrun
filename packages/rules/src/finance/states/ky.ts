// Kentucky's campaign-finance reports stay unknown (PIPE-finance-reports). KRS 121.180, read on the
// Legislature's site, makes each report due within seven business days after its period ends, and
// the Registry of Election Finance's 2026 and 2027 reporting dates follow that count. A due date
// counted in business days is not a form a finance rule can state, so the module stays null and
// every report of a Kentucky office reads "not known yet".
import type { FinanceReportRule } from '../types.ts';

export const FINANCE_RULES: readonly FinanceReportRule[] | null = null;

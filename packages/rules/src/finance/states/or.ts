// Oregon's campaign finance (PIPE-finance-reports): ORS 260.057, read on oregonlegislature.gov,
// sets no periodic report. A candidate files a statement of each contribution and expenditure
// within 30 calendar days of it, or within seven calendar days from the 42nd day before a primary
// or general election through election day (ORS 260.057(2), (3)(a)), so no report falls on a date
// of its own and the module has no rule.
import type { FinanceReportRule } from '../types.ts';

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [];

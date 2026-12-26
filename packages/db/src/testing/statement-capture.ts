import pg from 'pg';

// The SQL capture of the no-ranking suites (CTL-109): every statement the `pg` client sends
// while a call is in flight, the API's and an in-process job's alike.

/** The tables of the records and money feature, as the capture names them. */
export const FEATURE_TABLES: readonly string[] = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'record_reports',
  'record_holds',
  'record_overrides',
  'label_changes',
  'record_notices',
  'money_records_rows',
  // The record tables, and the money tables that place committees on topics.
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'position_claims',
  'position_claim_evidence',
  'record_body_members',
  'entity_topic_links',
  'issue_money_lists',
  'state_lobbying_rows',
  'donor_categories',
  'money_category_breakdowns',
  'money_win_benchmarks',
  'money_spending_lines',
  'money_spending_payees',
  'money_reports',
  'money_seat_cycles',
  'person_quotes',
  'person_replies',
  'record_scope_rules',
  'position_summaries',
];

/**
 * The comment that opens the card path's one record statement (`recordsLiveOfficeIds`,
 * L-office-summary step 8); the capture admits that statement where a caller allows it.
 */
export const RECORDS_LIVE_MARKER = '/* records-live-office-ids */';

type Submit = (this: { text?: unknown }, ...args: unknown[]) => unknown;

/**
 * Runs `fn` and returns its result with the text of every statement the `pg` client sent
 * meanwhile, in order. It wraps the step where every `pg.Client` query is sent
 * (`Query.prototype.submit`), so a client whose `query` was bound or wrapped before the call (the
 * API test app's counting pool binds each client's at connect) is captured as well. The original is
 * restored in `finally`.
 */
export async function captureStatements<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; statements: string[] }> {
  const prototype = pg.Query.prototype as unknown as { submit: Submit };
  const original = prototype.submit;
  const statements: string[] = [];
  prototype.submit = function capture(this: { text?: unknown }, ...args: unknown[]): unknown {
    if (typeof this.text === 'string') {
      statements.push(this.text);
    }
    return original.apply(this, args);
  };
  try {
    const result = await fn();
    return { result, statements };
  } finally {
    prototype.submit = original;
  }
}

const TABLE_PATTERNS = FEATURE_TABLES.map(
  (table) => [table, new RegExp(`(?<![A-Za-z0-9_])${table}(?![A-Za-z0-9_])`, 'i')] as const,
);

/**
 * The statements that name a feature table as a whole word, in any case. With
 * `allowRecordsLiveOfficeIds`, a statement whose text starts with RECORDS_LIVE_MARKER (leading
 * white space aside) is left out: the card path's one allowed read.
 */
export function statementsNamingFeatureTables(
  statements: readonly string[],
  opts: { allowRecordsLiveOfficeIds?: boolean } = {},
): string[] {
  return statements.filter((statement) => {
    if (opts.allowRecordsLiveOfficeIds === true && isRecordsLiveStatement(statement)) {
      return false;
    }
    return TABLE_PATTERNS.some(([, pattern]) => pattern.test(statement));
  });
}

/** Whether the statement is the card path's marked read. */
export function isRecordsLiveStatement(statement: string): boolean {
  return statement.trimStart().startsWith(RECORDS_LIVE_MARKER);
}

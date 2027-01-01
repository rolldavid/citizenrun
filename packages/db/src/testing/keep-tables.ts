/** Tables with rows from the start, most of them a migration's, which resetDb() never truncates. */
export const KEEP_TABLES: readonly string[] = [
  'issues',
  'powers',
  'issue_powers',
  'office_types',
  'state_rules',
  'app_flags',
  'record_scope_rules',
  // One row, which resetDb() writes anew.
  'restore_mark',
];

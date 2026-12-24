const MAX_CAUSE_DEPTH = 5;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/** SQLSTATE query_canceled: the statement timeout fired. */
export const STATEMENT_TIMEOUT_SQLSTATE = '57014';

/**
 * The SQLSTATE of a database error, looked for through the causes the query builder wraps it in;
 * null when there is none or a field cannot be read.
 */
export function sqlStateOf(error: unknown): string | null {
  try {
    let current: unknown = error;
    for (
      let depth = 0;
      depth < MAX_CAUSE_DEPTH && typeof current === 'object' && current !== null;
      depth += 1
    ) {
      const code: unknown = (current as { code?: unknown }).code; // pg's DatabaseError carries the SQLSTATE as code
      if (typeof code === 'string' && SQLSTATE_PATTERN.test(code)) {
        return code;
      }
      current = (current as { cause?: unknown }).cause; // the wrapped error, if any
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * True when the database could not answer in time or at all, whatever the statement was: the
 * statement timeout, a lost connection (class 08), no connection left (53300), or a server that is
 * stopping or starting (57P01 to 57P03).
 */
export function isDatabaseBusy(error: unknown): boolean {
  const state = sqlStateOf(error);
  return (
    state !== null &&
    (state === STATEMENT_TIMEOUT_SQLSTATE ||
      state === '53300' ||
      state.startsWith('08') ||
      /^57P0[1-3]$/.test(state))
  );
}

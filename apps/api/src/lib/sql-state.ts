const MAX_CAUSE_DEPTH = 5;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/** SQLSTATE query_canceled: the statement timeout fired. */
export const STATEMENT_TIMEOUT_SQLSTATE = '57014';

/** SQLSTATE lock_not_available: the lock timeout fired. */
const LOCK_TIMEOUT_SQLSTATE = '55P03';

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

// What the driver and the socket under it say when a connection is refused, lost or not made in
// time. No statement was answered, so there is no SQLSTATE.
const LOST_CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
]);
const LOST_CONNECTION_MESSAGE =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

function lostConnection(error: unknown): boolean {
  try {
    let current: unknown = error;
    for (
      let depth = 0;
      depth < MAX_CAUSE_DEPTH && typeof current === 'object' && current !== null;
      depth += 1
    ) {
      const { code, message } = current as { code?: unknown; message?: unknown };
      if (typeof code === 'string' && LOST_CONNECTION_CODES.has(code)) {
        return true;
      }
      if (typeof message === 'string' && LOST_CONNECTION_MESSAGE.test(message)) {
        return true;
      }
      current = (current as { cause?: unknown }).cause;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * True when the database could not answer in time or at all, whatever the statement was: the
 * statement timeout, the lock timeout, a lost or refused connection (class 08, or an error of the socket or the
 * driver), no connection left (53300), or a server that is stopping or starting (57P01 to 57P03).
 */
export function isDatabaseBusy(error: unknown): boolean {
  const state = sqlStateOf(error);
  return (
    state === STATEMENT_TIMEOUT_SQLSTATE ||
    state === LOCK_TIMEOUT_SQLSTATE ||
    state === '53300' ||
    (state !== null && (state.startsWith('08') || /^57P0[1-3]$/.test(state))) ||
    lostConnection(error)
  );
}

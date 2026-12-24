// How long a notice a bundle raised can live (D-1115): J-notify.event waits by these numbers, and a
// bundle loaded again keeps what its waiting notices read for as long.

/** A notice a money or records load raised is first looked at this long after the load. */
export const NOTICE_DELAY_SECONDS = 1800;
/** A notice whose bundle has not settled is dropped this long after its own first wait. */
export const NOTICE_WAIT_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
/** From the load that raised a notice to the last moment it can still be waiting. */
export const NOTICE_LIFE_MS = NOTICE_DELAY_SECONDS * 1000 + NOTICE_WAIT_LIMIT_MS;

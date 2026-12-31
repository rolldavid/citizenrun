// Signing in with a passkey (D-1231).

/** Days a removed passkey stays, to open what was sealed to it; it signs in nowhere. */
export const REMOVED_PASSKEY_KEEP_DAYS = 30;

/** How long a challenge for a passkey can be answered. */
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** How long the touch of a passkey counts in its session. */
export const PASSKEY_PROOF_MS = 5 * 60 * 1000;

/**
 * How old a way to sign in is before it may take off one that is older, and how long a new one waits
 * that was asked for without a sign-in (D-1235).
 */
export const WAY_IN_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

/** The most passkeys an account signs in with. */
export const PASSKEYS_MAX = 10;

/** The algorithms a passkey may use, the one asked for first in front: ES256, RS256. */
export const PASSKEY_ALGORITHMS = [-7, -257] as const;

// Where the web app finds the files that encrypt private messages. They run in a worker with a policy of
// their own, so they are four files beside the bundle and no part of it.

/** The first characters of the checksum of `vendor/protected-core-web/SHA256SUMS`: new files, new folder. */
const PROTECTED_CORE_VERSION = 'b2227403740723f0';

/** The folder of the four files on the app's own address. */
export const PROTECTED_CORE_URL_BASE = `/protected-core/${PROTECTED_CORE_VERSION}`;

/** The worker; it loads the others from beside it. */
export const PROTECTED_CORE_WORKER_URL = `${PROTECTED_CORE_URL_BASE}/worker.mjs`;

export const PROTECTED_CORE_FILES = [
  'browser.mjs',
  'protected_core_web.js',
  'protected_core_web_bg.wasm',
  'worker.mjs',
] as const;

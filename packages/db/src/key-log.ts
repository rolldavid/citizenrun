/** The name of the key log's database, on the same server as the application's. */
export const KEY_LOG_DATABASE = 'keylog';

/** A secret of the key log: 32 bytes in base64, written in the one way there is. */
export const KEY_LOG_SECRET_PATTERN = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

/** A public key that signs the log's states: the 1,312 bytes of ML-DSA-44 in base64, in the one way there is. */
export const KEY_LOG_SIGNER_PATTERN = /^[A-Za-z0-9+/]{1749}[AQgw]==$/;

/** The login of whoever writes the log, which nobody else can become (packages/db/sql/key-log.sql). */
export const KEY_LOG_WRITER = 'keylog_writer';

/** The password of that login: 32 bytes in base64url, so it stands in a URL as it is. */
export const KEY_LOG_PASSWORD_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The key log's database beside the application's, or null when that is no URL. With a password it is
 * opened as the log's writer, without one as whoever the application's URL names.
 */
export function keyLogDatabaseUrl(databaseUrl: string, password?: string): string | null {
  if (!URL.canParse(databaseUrl)) {
    return null;
  }
  const url = new URL(databaseUrl);
  url.pathname = `/${KEY_LOG_DATABASE}`;
  if (password !== undefined) {
    url.username = KEY_LOG_WRITER;
    url.password = password;
  }
  return url.href;
}

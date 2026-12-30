/** The name of the key log's database, on the same server as the application's. */
export const KEY_LOG_DATABASE = 'keylog';

/** A secret of the key log: 32 bytes in base64, written in the one way there is. */
export const KEY_LOG_SECRET_PATTERN = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

/** The key log's database beside the application's, or null when that is no URL. */
export function keyLogDatabaseUrl(databaseUrl: string): string | null {
  if (!URL.canParse(databaseUrl)) {
    return null;
  }
  const url = new URL(databaseUrl);
  url.pathname = `/${KEY_LOG_DATABASE}`;
  return url.href;
}

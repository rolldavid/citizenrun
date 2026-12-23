import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The identity of a deleted account that an open child-safety report keeps (D-1079). It stays in
// `users.email` and `auth_identities.subject`, where the legal hold's snapshot reads it, behind a
// prefix no address or provider subject has: no lookup by address or subject finds it, nothing can
// be sent to it, and the unique keys leave the real values free for a new account.

function heldPrefix(userId: string): string {
  return `held:${userId}:`;
}

/** The held form of an address or subject; a value already held is returned as it is. */
export function heldIdentity(userId: string, value: string): string {
  const prefix = heldPrefix(userId);
  return value.startsWith(prefix) ? value : `${prefix}${value}`;
}

/** The address or subject as it was, from its held form or from the plain value. */
export function plainIdentity(userId: string, value: string): string {
  const prefix = heldPrefix(userId);
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** Whether a stored address or subject is held. */
export function isHeldIdentity(userId: string, value: string): boolean {
  return value.startsWith(heldPrefix(userId));
}

/** isHeldIdentity in SQL, for the row of the user `userId`. */
export function isHeldIdentitySql(userId: SQL, value: SQL): SQL {
  return sql`starts_with(${value}::text, 'held:' || ${userId}::text || ':')`;
}

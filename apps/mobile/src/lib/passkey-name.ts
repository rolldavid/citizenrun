import type { Me } from '@citizenrun/shared';

import { passkey } from '@/platform/passkey';
import type { PasskeyOwner } from '@/platform/passkey';

/** Whose passkey was made or touched in this page, and the name it was last given. Memory only. */
let known: { person: string; owner: PasskeyOwner; name: string | null } | null = null;

export function notePasskeyOwner(person: string, owner: PasskeyOwner): void {
  known = { person, owner, name: null };
}

/**
 * A passkey is made before its person has a username, so the password manager lists it under the app's
 * name. It is told the username as soon as there is one, and each later one.
 */
export function followPasskeyName({ id, handle }: Pick<Me, 'id' | 'handle'>): void {
  if (known?.person !== id || handle === null || known.name === handle) return;
  known.name = handle;
  passkey.nameIs(known.owner, handle);
}

/** Restores the module's default. Called by tests. */
export function resetPasskeyName(): void {
  known = null;
}

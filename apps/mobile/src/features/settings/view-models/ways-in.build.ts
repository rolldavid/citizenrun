import type { Me } from '@citizenrun/shared';

export type Removable = { passkey: boolean; email: boolean; google: boolean };

/**
 * Which ways in can be taken off, as the server has it: the last one stays, and so does the address
 * while Google or Apple is connected, whose next sign-in would bring it back (D-1231).
 */
export function removableWays(me: Pick<Me, 'email' | 'signInMethods' | 'passkeyCount'>): Removable {
  const hasGoogle = me.signInMethods.includes('google');
  const hasApple = me.signInMethods.includes('apple');
  const hasPasskey = me.passkeyCount > 0;
  const hasEmail = me.email !== null;
  return {
    passkey: me.passkeyCount > 1 || (hasPasskey && (hasEmail || hasGoogle || hasApple)),
    email: hasEmail && hasPasskey && !hasGoogle && !hasApple,
    google: hasGoogle && (hasPasskey || hasEmail || hasApple),
  };
}

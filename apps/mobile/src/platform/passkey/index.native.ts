import { phonePasskey } from './phone';

// The phone apps do not offer passkeys yet: the module that opens the windows comes with a later version.
export const passkey = phonePasskey(null);

export type * from './types';

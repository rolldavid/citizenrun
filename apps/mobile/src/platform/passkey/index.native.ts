import { phoneModule } from '@/platform/private-core/on-phone';

import { phonePasskey } from './phone';

// The module of the encryption opens the system's windows. An app without it offers no passkeys.
export const passkey = phonePasskey(phoneModule);

export type * from './types';

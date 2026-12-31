import { noop } from '@/lib/view-models/__fixtures__/common';

import type { KeepCard } from './unlock.types';

// The two cards over the list of chats.

export const keepChats: KeepCard = { kind: 'chats', onGo: noop, onClose: noop };
export const keepEmail: KeepCard = { kind: 'email', onGo: noop, onClose: noop };

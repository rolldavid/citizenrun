import type { RestoreKey } from './types';

const unsupported = () => Promise.resolve({ kind: 'unsupported' } as const);

export const restoreKey: RestoreKey = {
  supported: false,
  probe: unsupported,
  create: unsupported,
  get: unsupported,
  clear: unsupported,
  isRegistered: () => false,
  setRegistered: () => undefined,
  isClearPending: () => false,
  isGivenUp: () => false,
  setGivenUp: () => undefined,
};

export type * from './types';

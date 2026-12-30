import type { FirstView } from './types';

export const firstView: FirstView = {
  partRead: () => null,
  onBarClosed: () => () => undefined,
};

export type * from './types';

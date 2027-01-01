import type { SystemUpdateViewModel } from './system-update.types';

export const updateWithStore: SystemUpdateViewModel = {
  storeSupported: true,
  onOpenStore: () => undefined,
  onLoadAgain: null,
};

export const updateNoStore: SystemUpdateViewModel = {
  storeSupported: false,
  onOpenStore: () => undefined,
  onLoadAgain: null,
};

/** The website: its page loads the new version. */
export const updateOnWeb: SystemUpdateViewModel = {
  ...updateNoStore,
  onLoadAgain: () => undefined,
};

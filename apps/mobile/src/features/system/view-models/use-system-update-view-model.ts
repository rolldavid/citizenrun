import { safeInternalPath } from '@citizenrun/shared';

import { currentPath } from '@/lib/current-path';
import { links } from '@/platform/links';

import type { SystemUpdateViewModel } from './system-update.types';

function loadAgain(): void {
  links.loadAgain(safeInternalPath(currentPath()));
}

/** The update screen's values: whether this build can open its store listing or load its page anew, and the actions. */
export function useSystemUpdateViewModel(): SystemUpdateViewModel {
  return {
    onLoadAgain: links.loadAgainSupported ? loadAgain : null,
    storeSupported: links.storeListingSupported,
    onOpenStore: () => {
      void links.openStoreListing();
    },
  };
}

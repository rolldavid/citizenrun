import { createContext, useContext } from 'react';

import type { AppBarProps } from '@/ui/shells/app-bar';

/**
 * The bar every state of Explore draws: none in the app's own tabs. An office's map opened from a
 * page stands over that page, so it has the bar with the way back to it.
 */
export const ExploreAppBarContext = createContext<AppBarProps | null>(null);

export function useExploreAppBar(): AppBarProps | null {
  return useContext(ExploreAppBarContext);
}

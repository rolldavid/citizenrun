import { createContext, useContext } from 'react';

/** Whether the tabs around a screen were opened over a page, by a link from it, and stand on it. */
export const StackedTabsContext = createContext(false);

export function useStackedTabs(): boolean {
  return useContext(StackedTabsContext);
}

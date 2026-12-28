import { createContext, useContext } from 'react';

/** Whether the C-Sheet round a control is open: false while it leaves with all it holds still drawn. */
export const SheetOpenContext = createContext(true);

/** True outside a sheet. */
export function useSheetOpen(): boolean {
  return useContext(SheetOpenContext);
}

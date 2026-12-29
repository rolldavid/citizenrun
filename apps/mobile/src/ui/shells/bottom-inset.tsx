import { createContext, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

/** The window's own bottom inset, where a bar under the page has taken it; else null. */
const WindowBottomContext = createContext<number | null>(null);

/**
 * The room the system keeps at the bottom of the window, for what is drawn over the whole window: a
 * sheet, a popover. A page reads the safe-area insets themselves, which the bar under it has used.
 */
export function useWindowBottomInset(): number {
  const { bottom } = useSafeAreaInsets();
  return useContext(WindowBottomContext) ?? bottom;
}

/**
 * Gives what stands over a bar at the bottom an inset of 0 there while `taken` is true: the bar
 * reaches the window's edge and has kept its room. It draws the same elements either way, so nothing
 * under it mounts again, and one inside another keeps what the outer one has taken.
 */
export function BottomInsetTaken({
  taken,
  children,
}: {
  taken: boolean;
  children: ReactNode;
}): JSX.Element {
  const around = useContext(WindowBottomContext);
  const { top, right, bottom, left } = useSafeAreaInsets();
  const given = useMemo(
    () => ({ top, right, bottom: taken ? 0 : bottom, left }),
    [taken, top, right, bottom, left],
  );
  return (
    <WindowBottomContext.Provider value={around ?? (taken ? bottom : null)}>
      <SafeAreaInsetsContext.Provider value={given}>{children}</SafeAreaInsetsContext.Provider>
    </WindowBottomContext.Provider>
  );
}

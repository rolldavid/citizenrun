import { createContext, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

/** The window's own top inset, where the shell has taken it for a bar of its own; else null. */
const WindowTopContext = createContext<number | null>(null);

/**
 * The room the system keeps at the top of the window, for what is drawn over the whole window: a
 * sheet, a popover. A screen reads the safe-area insets themselves, which the shell's bar has used.
 */
export function useWindowTopInset(): number {
  const { top } = useSafeAreaInsets();
  return useContext(WindowTopContext) ?? top;
}

/**
 * Gives the screens under a bar of the shell a top inset of 0 while `taken` is true: the bar stands
 * under the status bar and has kept its room. It draws the same elements either way, so nothing
 * under it mounts again, and one inside another keeps what the outer one has taken.
 */
export function TopInsetTaken({
  taken,
  children,
}: {
  taken: boolean;
  children: ReactNode;
}): JSX.Element {
  const insets = useSafeAreaInsets();
  const around = useContext(WindowTopContext);
  const { top, right, bottom, left } = insets;
  const given = useMemo(
    () => ({ top: taken ? 0 : top, right, bottom, left }),
    [taken, top, right, bottom, left],
  );
  return (
    <WindowTopContext.Provider value={around ?? (taken ? top : null)}>
      <SafeAreaInsetsContext.Provider value={given}>{children}</SafeAreaInsetsContext.Provider>
    </WindowTopContext.Provider>
  );
}
